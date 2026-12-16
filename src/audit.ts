import { INVITE_LINKS } from './invites.js';
import type { Finding, GuildSnapshot, Rule, AuditCategory } from './types.js';
import { RULES, CATEGORY_BY_RULE } from './rules/index.js';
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
export function calculateScore(findings: Finding[]): number {
  const penalties: Record<AuditCategory, number> = {
    roles: 0,
    channels: 0,
    settings: 0,
    bots: 0,
    webhooks: 0,
  };
  for (const f of findings) {
    if (f.severity !== 'critical' && f.severity !== 'warning') continue;
    const category = f.category ?? CATEGORY_BY_RULE[f.rule] ?? 'settings';
    const weight = Math.min(MAX_WEIGHT, Math.max(1, Math.trunc(f.weight ?? 1)));
    penalties[category] += f.severity === 'critical' ? 12 * weight : 4 * weight;
  }
  const total = (Object.keys(penalties) as AuditCategory[]).reduce(
    (sum, category) => sum + Math.min(CATEGORY_CAPS[category], penalties[category]),
    0,
  );
  return Math.max(0, Math.min(100, Math.round(100 - total)));
}
export function runAudit(g: GuildSnapshot, rules: Rule[] = RULES): AuditResult {
  const findings: Finding[] = [];
  for (const r of rules) {
    try {
      findings.push(
        ...r
          .run(g)
          .map((f) => ({ ...f, category: f.category ?? CATEGORY_BY_RULE[f.rule] ?? 'settings' })),
      );
    } catch (e) {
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
  const unique = new Map<string, Finding>();
  for (const f of findings) {
    const key = f.title.trim().toLocaleLowerCase();
    if (!unique.has(key)) unique.set(key, f);
  }
  const result = [...unique.values()];
  return { score: calculateScore(result), findings: result };
}
export function filterFindings(findings: Finding[], category: AuditCategory) {
  return findings.filter((f) => f.category === category);
}
