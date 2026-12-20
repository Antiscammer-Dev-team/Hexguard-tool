import { describe, expect, it } from 'vitest';
import { runAudit, DEFAULT_AUDIT_MODULES } from '../src/audit.js';
import { formatScoreSummary, truncateAuditItem } from '../src/audit-localization.js';
import { messyGuild } from './fixtures.js';

describe('/audit locale selection', () => {
  it('renders English-only titles, findings and recommendations for English locales', () => {
    const result = runAudit(messyGuild(), undefined, DEFAULT_AUDIT_MODULES, 'en');
    const text = result.findings
      .map((finding) => [finding.title, finding.detail, finding.fixHint ?? ''].join(' '))
      .join('\n');

    expect(text).not.toMatch(
      /No comprobado|El rol |Verificación |Recomendación:|Todos los bots|Retira el permiso/,
    );
    expect(text).not.toContain(' / ');
    expect(result.findings.some((finding) => finding.title.includes('sensitive permissions'))).toBe(
      true,
    );
    expect(
      result.findings.some(
        (finding) => finding.fixHint?.includes('Review') || finding.fixHint?.includes('Verify'),
      ),
    ).toBe(true);
  });

  it('renders Spanish-only titles, findings and recommendations for es-ES', () => {
    const result = runAudit(messyGuild(), undefined, DEFAULT_AUDIT_MODULES, 'es');
    const text = result.findings
      .map((finding) => [finding.title, finding.detail, finding.fixHint ?? ''].join(' '))
      .join('\n');

    expect(text).not.toMatch(
      /Not checked|Recommendation:|Module disabled|All bots|Remove the permission/,
    );
    expect(text).not.toContain(' / ');
    expect(result.findings.some((finding) => finding.title.includes('permisos sensibles'))).toBe(
      true,
    );
    expect(result.findings.some((finding) => finding.fixHint?.includes('Comprueba'))).toBe(true);
  });

  it('localizes disabled-module findings without bilingual fragments', () => {
    const modules = { ...DEFAULT_AUDIT_MODULES, roles: false, webhooks: false };
    const english = runAudit(messyGuild(), undefined, modules, 'en');
    const spanish = runAudit(messyGuild(), undefined, modules, 'es');
    const enDisabled = english.findings.filter((finding) =>
      finding.rule.startsWith('module-disabled-'),
    );
    const esDisabled = spanish.findings.filter((finding) =>
      finding.rule.startsWith('module-disabled-'),
    );

    expect(enDisabled.every((finding) => finding.title.startsWith('Module disabled'))).toBe(true);
    expect(esDisabled.every((finding) => finding.title.startsWith('Módulo desactivado'))).toBe(
      true,
    );
    expect(enDisabled.every((finding) => !finding.title.includes(' / '))).toBe(true);
    expect(esDisabled.every((finding) => !finding.title.includes(' / '))).toBe(true);
  });
});

// Command locale selection treats only es-ES as Spanish.
describe('/score locale selection', () => {
  it('uses Spanish only for es-ES and English for every other locale', () => {
    const findings = [
      { severity: 'critical' as const },
      { severity: 'warning' as const },
      { severity: 'ok' as const },
    ];
    const spanish = formatScoreSummary(72, findings, 'es');
    const english = formatScoreSummary(72, findings, 'en');
    expect(spanish).toContain('Puntuación de auditoría de seguridad del servidor');
    expect(spanish).toContain('críticos');
    expect(spanish).not.toContain('warnings');
    expect(english).toContain('Server security audit score');
    expect(english).toContain('warnings');
    expect(english).not.toContain('Puntuación');
    expect(english).toContain('differs from the protection setup score in /security status');
    expect(spanish).toContain('distinta de la puntuación de configuración de protección de /security status');
  });
});

describe('audit finding truncation and coverage honesty', () => {
  it('keeps a long no-space token intact instead of cutting through it', () => {
    const token = 'webhook-with-a-very-long-unbroken-identifier';
    expect(truncateAuditItem(token, 16)).toBe(token + '…');
  });

  it('truncates at a word boundary while preserving the complete reason suffix', () => {
    const reason = ' (unknown creator; missing Manage Webhooks; public posting)';
    const value = '⚠ webhook-with-a-very-long-name-that-needs-to-be-shortened' + reason;
    const truncated = truncateAuditItem(value, 32);

    expect(truncated).toContain('…' + reason);
    expect(truncated).not.toContain('unknown crea…');
    expect(truncated.length).toBeGreaterThan(32);
  });

  it('keeps integration findings fully localized, including JSON export data', () => {
    const snapshot = messyGuild();
    snapshot.integrationNames = undefined;
    const english = runAudit(snapshot, undefined, DEFAULT_AUDIT_MODULES, 'en');
    const spanish = runAudit(snapshot, undefined, DEFAULT_AUDIT_MODULES, 'es');
    const en = JSON.stringify(english.findings.find((finding) => finding.rule === 'integrations'));
    const es = JSON.stringify(spanish.findings.find((finding) => finding.rule === 'integrations'));

    expect(en).toContain('Not checked: integrations');
    expect(en).not.toContain('No comprobado');
    expect(en).not.toContain('Gestionar servidor');
    expect(es).toContain('No comprobado: integraciones');
    expect(es).not.toContain('Not checked');
    expect(es).not.toContain('Manage Server');
  });

  it('does not claim permanent invites are absent when Hexguard lacks Manage Server', () => {
    const snapshot = messyGuild();
    snapshot.auditBotCanManageServer = false;
    snapshot.inviteCount = 0;
    snapshot.permanentInviteCount = 0;
    const result = runAudit(snapshot, undefined, DEFAULT_AUDIT_MODULES, 'en');
    const finding = result.findings.find((entry) => entry.rule === 'invite-hygiene');

    expect(finding?.title).toBe('Not checked: invites (needs Manage Server)');
    expect(finding?.title).not.toContain('No permanent invites');
    const spanish = runAudit(snapshot, undefined, DEFAULT_AUDIT_MODULES, 'es');
    expect(spanish.findings.find((entry) => entry.rule === 'invite-hygiene')?.title).toBe(
      'No comprobado: invitaciones (requiere Gestionar servidor)',
    );
  });
});
