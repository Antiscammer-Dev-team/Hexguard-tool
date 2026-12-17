import { INVITE_LINKS } from './invites.js';
import type { Finding, GuildSnapshot, Rule, AuditCategory } from './types.js';
import { RULES, CATEGORY_BY_RULE } from './rules/index.js';
import { localizeAuditFindings } from './audit-localization.js';
export interface AuditResult {
  score: number;
  findings: Finding[];
}
const CATEGORY_CAPS: Record<AuditCategory, number> = {
  roles: 35,
  channels: 20,
  settings: 20,
  bots: 15,
  webhooks: 10,
};
const MAX_WEIGHT = 3;
/** Extra, uncapped penalty per critical finding so every open critical lowers the score. */
export const CRITICAL_EXTRA_PENALTY = 3;
/** Any open critical caps the total at "needs attention". */
export const CRITICAL_SCORE_CEILING = 69;
export function calculateScore(findings: Finding[]): number {
  const penalties: Record<AuditCategory, number> = {
    roles: 0,
    channels: 0,
    settings: 0,
    bots: 0,
    webhooks: 0,
  };
  let criticalExtra = 0;
  let hasCritical = false;
  for (const f of findings) {
    if (f.severity !== 'critical' && f.severity !== 'warning') continue;
    const category = f.category ?? CATEGORY_BY_RULE[f.rule] ?? 'settings';
    const weight = Math.min(MAX_WEIGHT, Math.max(1, Math.trunc(f.weight ?? 1)));
    penalties[category] += f.severity === 'critical' ? 12 * weight : 4 * weight;
    if (f.severity === 'critical') {
      hasCritical = true;
      criticalExtra += CRITICAL_EXTRA_PENALTY * weight;
    }
  }
  const capped = (Object.keys(penalties) as AuditCategory[]).reduce(
    (sum, category) => sum + Math.min(CATEGORY_CAPS[category], penalties[category]),
    0,
  );
  const score = Math.max(0, Math.min(100, Math.round(100 - capped - criticalExtra)));
  return hasCritical ? Math.min(CRITICAL_SCORE_CEILING, score) : score;
}
export type AuditModules = Record<AuditCategory, boolean>;
export const DEFAULT_AUDIT_MODULES: AuditModules = {
  roles: true,
  channels: true,
  settings: true,
  bots: true,
  webhooks: true,
};
const MODULE_CATEGORIES: AuditCategory[] = ['roles', 'channels', 'settings', 'bots', 'webhooks'];
const MODULE_LABELS: Record<AuditCategory, { es: string; en: string }> = {
  roles: { es: 'Roles', en: 'Roles' },
  channels: { es: 'Canales', en: 'Channels' },
  settings: { es: 'Ajustes', en: 'Settings' },
  bots: { es: 'Bots', en: 'Bots' },
  webhooks: { es: 'Webhooks', en: 'Webhooks' },
};
export function runAudit(
  g: GuildSnapshot,
  rules: Rule[] = RULES,
  modules: AuditModules = DEFAULT_AUDIT_MODULES,
  locale?: 'es' | 'en',
): AuditResult {
  const findings: Finding[] = [];
  for (const r of rules) {
    const ruleCategory = CATEGORY_BY_RULE[r.id];
    if (ruleCategory && !modules[ruleCategory]) continue;
    try {
      findings.push(
        ...r
          .run(g)
          .map((f) => ({ ...f, category: f.category ?? CATEGORY_BY_RULE[f.rule] ?? 'settings' })),
      );
    } catch (e) {
      if (ruleCategory && !modules[ruleCategory]) continue;
      findings.push({
        rule: r.id,
        severity: 'info',
        title: 'No comprobado: ' + r.name,
        detail:
          'La comprobación no se pudo ejecutar. Revisa los permisos del bot y activa el nivel Revisión completa para ampliar la cobertura. [Invita a Revisión completa](' +
          INVITE_LINKS.fullReview +
          '). Detalle técnico: ' +
          (e instanceof Error ? e.message : String(e)),
      });
    }
  }
  const enabledFindings = findings.filter((finding) => {
    const category = finding.category ?? CATEGORY_BY_RULE[finding.rule] ?? 'settings';
    return modules[category];
  });
  for (const category of MODULE_CATEGORIES) {
    if (!modules[category]) {
      const labels = MODULE_LABELS[category];
      enabledFindings.push({
        rule: 'module-disabled-' + category,
        severity: 'info',
        title:
          'Módulo desactivado en el panel: ' +
          labels.es +
          ' / Module disabled in the dashboard: ' +
          labels.en,
        detail:
          'Se han omitido las comprobaciones de ' +
          labels.es +
          ' porque el módulo está desactivado en el panel. / ' +
          labels.en +
          ' checks were skipped because this module is disabled in the dashboard.',
      });
    }
  }
  const unique = new Map<string, Finding>();
  for (const f of enabledFindings) {
    const key = f.title.trim().toLocaleLowerCase();
    if (!unique.has(key)) unique.set(key, f);
  }
  const result = locale
    ? localizeAuditFindings([...unique.values()], locale)
    : [...unique.values()];
  return { score: calculateScore(result), findings: result };
}
export function filterFindings(findings: Finding[], category: AuditCategory) {
  return findings.filter(
    (finding) => finding.category === category || finding.rule === 'module-disabled-' + category,
  );
}
