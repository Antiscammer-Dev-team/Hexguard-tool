import { describe, it, expect } from 'vitest';
import { buildAuditPages } from '../src/embed.js';
import { BUILD_INFO } from '../src/build-info.js';
import { scoreCommand } from '../src/commands/audit.js';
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
    expect(pages[1].data.fields?.filter((field) => field.name.includes('Finding '))).toHaveLength(
      5,
    );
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
    expect(spanish.data.description).toContain(
      'distinta de la puntuación de configuración de protección',
    );
  });

  it('labels /score as the audit score and puts the package version in the footer', () => {
    expect(scoreCommand.toJSON().description).toBe('Show the server security audit score');
    const page = buildAuditPages('Test server', { score: 90, findings: [] })[0];
    expect(page.data.footer?.text).toBe('Hexguard v' + BUILD_INFO.version + ' • /audit • 1/1');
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
      'critical',
      'critical',
      'critical',
      'critical',
      'critical',
      'critical',
      'warning',
      'info',
      'ok',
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

  it('hard-caps unbroken audit titles and field values to Discord limits', () => {
    const pages = buildAuditPages('Long title fixture', {
      score: 70,
      findings: [
        {
          rule: 'fixture',
          severity: 'warning',
          title: 'WebhookRoleNameWithoutAnySpaces'.repeat(20),
          detail: 'https://example.com/' + 'x'.repeat(1500),
          category: 'roles',
        },
      ],
    });
    const field = pages.find((page) => page.data.title?.includes('Roles'))?.data.fields?.[0];

    expect(field).toBeDefined();
    expect(field?.name.length).toBeLessThanOrEqual(256);
    expect(field?.value.length).toBeLessThanOrEqual(1024);
    expect(field?.name.endsWith('…')).toBe(true);
    expect(field?.value.endsWith('…')).toBe(true);
  });

  it('keeps long role and 2FA finding details on word boundaries in English and Spanish', () => {
    const details = [
      'Role Kaos has sensitive permissions. Permissions: Kick Members, Ban Members, Administrator, Manage Channels. Assigned members: 0. Its current reach is limited, so it is informational rather than a critical risk.',
      '2FA is not required for moderation. The server does not require two-factor authentication for administrative actions. Roles that should be protected: Kaos (Kick Members, Ban Members, Administrator, Manage Channels, Manage Messages).',
      'El rol Kaos tiene permisos sensibles. Permisos: Expulsar miembros, Banear miembros, Administrador, Gestionar canales. Miembros asignados: 0. Su alcance actual es reducido; por eso se muestra como información y no como riesgo crítico.',
      '2FA no es obligatorio para moderación. El servidor no exige autenticación en dos factores para acciones administrativas. Roles que deberían estar protegidos: Kaos (Expulsar miembros, Banear miembros, Administrador, Gestionar canales, Gestionar mensajes).',
    ];

    for (const detail of details) {
      const pages = buildAuditPages('Finding detail', {
        score: 70,
        findings: [
          {
            rule: 'fixture',
            severity: 'warning',
            title: 'Finding detail',
            detail,
            category: 'roles',
          },
        ],
      });
      const value =
        pages.find((page) => page.data.title?.includes('Roles'))?.data.fields?.[0]?.value ?? '';
      expect(value.endsWith('…')).toBe(true);
      const prefix = value.slice(0, -1);
      expect(prefix.length).toBeGreaterThan(0);
      expect(detail.startsWith(prefix)).toBe(true);
      expect(detail[prefix.length]).toBe(' ');
    }
  });

  it('keeps displayed list entries whole and reports omitted entries', () => {
    const items = [
      'Role alpha with a complete long descriptive name and permissions',
      'Role beta with another complete long descriptive name and permissions',
      'Role gamma with a third complete long descriptive name and permissions',
      'Role delta with a fourth complete long descriptive name and permissions',
      'Role epsilon with a fifth complete long descriptive name and permissions',
      'Role zeta with a sixth complete long descriptive name and permissions',
    ];
    const pages = buildAuditPages('Whole list', {
      score: 70,
      findings: [
        {
          rule: 'fixture',
          severity: 'warning',
          title: 'List',
          detail: 'Review these roles.',
          category: 'roles',
          items,
        },
      ],
    });
    const value =
      pages.find((page) => page.data.title?.includes('Roles'))?.data.fields?.[0]?.value ?? '';
    expect(value).toContain(items[0]);
    expect(value).toContain(items[4]);
    expect(value).toContain('+1 more');
    expect(value).not.toContain(
      'Role zeta with a sixth complete long descriptive name and permissions',
    );
  });

  it('preserves webhook reason suffixes when long names are truncated', () => {
    const pages = buildAuditPages('Long webhook', {
      score: 70,
      findings: [
        {
          rule: 'webhooks',
          severity: 'warning',
          title: 'Webhook review',
          detail: 'Review the webhook.',
          category: 'webhooks',
          webhookItems: [
            {
              name: 'Very long webhook name '.repeat(12),
              channelName: 'general',
              prefix: '⚠ ',
              suffix: ' (member-made; @everyone can post here)',
            },
          ],
        },
      ],
    });
    const category = pages.find((page) => page.data.title?.includes('Webhooks'));
    const value = category?.data.fields?.[0]?.value ?? '';
    expect(value).toContain('Very long webhook name '.repeat(12));
    expect(value).toContain('(member-made; @everyone can post here)');
    expect(value).toContain(' → #general');
    expect(value.length).toBeLessThan(900);
  });
});
