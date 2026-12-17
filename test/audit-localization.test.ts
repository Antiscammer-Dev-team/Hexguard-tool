import { describe, expect, it } from 'vitest';
import { runAudit, DEFAULT_AUDIT_MODULES } from '../src/audit.js';
import { formatScoreSummary } from '../src/audit-localization.js';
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
    expect(spanish).toContain('Puntuación de configuración');
    expect(spanish).toContain('críticos');
    expect(spanish).not.toContain('warnings');
    expect(english).toContain('Configuration score');
    expect(english).toContain('warnings');
    expect(english).not.toContain('Puntuación');
  });
});
