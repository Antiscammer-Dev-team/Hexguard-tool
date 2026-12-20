import { describe, it, expect } from 'vitest';
import { buildAuditPages } from '../src/embed.js';
describe('audit pagination', () => {
  it('shows a compact priority summary and caps category findings with a remaining count', () => {
    const findings = Array.from({ length: 70 }, (_, index) => ({
      rule: 'fixture',
      severity: index % 2 ? ('warning' as const) : ('critical' as const),
      title: 'Finding ' + index,
      detail: 'Evidence '.repeat(80),
      category: 'roles' as const,
      fixHint: 'Apply the recommended fix.',
    }));
    const pages = buildAuditPages('Pagination fixture', { score: 62, findings });
    expect(pages).toHaveLength(2);
    expect(pages[0].data.title).toContain('Pagination fixture');
    expect(pages[0].data.description).toContain('Top issues');
    expect(pages[0].data.description).toContain('Finding 0');
    expect(pages[1].data.fields?.filter((field) => field.name.includes('Finding '))).toHaveLength(5);
    expect(pages[1].data.fields?.some((field) => field.name === 'Additional findings')).toBe(true);
    expect(pages[1].data.fields?.find((field) => field.name === 'Additional findings')?.value).toBe(
      '+65 more (30 critical) — use /report export for the full list.',
    );
  });

  it('explains that the audit score differs from the protection setup score', () => {
    const english = buildAuditPages('Test server', { score: 90, findings: [] })[0];
    const spanish = buildAuditPages('Servidor de prueba', { score: 90, findings: [] }, true)[0];
    expect(english.data.description).toContain('Server security audit score');
    expect(english.data.description).toContain('different from the protection setup score');
    expect(spanish.data.description).toContain('Puntuación de auditoría de seguridad');
    expect(spanish.data.description).toContain('distinta de la puntuación de configuración de protección');
  });

  it('localizes the compact summary and category labels in Spanish', () => {
    const pages = buildAuditPages(
      'Servidor de prueba',
      {
        score: 80,
        findings: [
          {
            rule: 'fixture',
            severity: 'critical',
            title: 'Permiso peligroso',
            detail: 'Evidencia breve',
            category: 'roles',
            fixHint: 'Retira el permiso innecesario.',
          },
        ],
      },
      true,
    );
    expect(pages[0].data.description).toContain('Prioridades');
    expect(pages[1].data.title).toContain('Auditoría');
    expect(pages[1].data.fields?.[0]?.value).toContain('Arreglo:');
  });

  it('orders category findings by severity and counts only hidden non-ok findings', () => {
    const findings = [
      'critical', 'critical', 'critical', 'critical', 'critical', 'critical', 'warning', 'info', 'ok',
    ].map((severity, index) => ({
      rule: 'fixture-' + index,
      severity: severity as 'critical' | 'warning' | 'info' | 'ok',
      title: 'Finding ' + index,
      detail: 'Evidence',
      category: 'webhooks' as const,
    }));
    const pages = buildAuditPages('Severity ordering', { score: 50, findings });
    const fields = pages.find((page) => page.data.title?.includes('Webhooks'))?.data.fields ?? [];
    expect(fields.slice(0, 5).map((field) => field.name)).toEqual([
      expect.stringContaining('CRITICAL'),
      expect.stringContaining('CRITICAL'),
      expect.stringContaining('CRITICAL'),
      expect.stringContaining('CRITICAL'),
      expect.stringContaining('CRITICAL'),
    ]);
    expect(fields.find((field) => field.name === 'Additional findings')?.value).toBe(
      '+3 more (1 critical) — use /report export for the full list.',
    );
  });

  it('preserves webhook reason suffixes when long names are truncated', () => {
    const pages = buildAuditPages('Long webhook', {
      score: 70,
      findings: [{
        rule: 'webhooks',
        severity: 'warning',
        title: 'Webhook review',
        detail: 'Review the webhook.',
        category: 'webhooks',
        webhookItems: [{
          name: 'Very long webhook name '.repeat(12),
          channelName: 'general',
          prefix: '⚠ ',
          suffix: ' (member-made; @everyone can post here)',
        }],
      }],
    });
    const category = pages.find((page) => page.data.title?.includes('Webhooks'));
    const value = category?.data.fields?.[0]?.value ?? '';
    expect(value).toContain('(member-made; @everyone can post here)');
    expect(value).toContain(' → #general');
    expect(value.length).toBeLessThan(250);
  });
});
