import { EmbedBuilder } from 'discord.js';
import type { AuditResult } from './audit.js';
import type { AuditCategory, Finding } from './types.js';
import { emoji } from './emojis.js';
const CATEGORY_ORDER: AuditCategory[] = ['roles', 'channels', 'settings', 'bots', 'webhooks'];
const categoryName = (category: AuditCategory, es: boolean) =>
  ({
    roles: es ? 'Roles' : 'Roles',
    channels: es ? 'Canales' : 'Channels',
    settings: es ? 'Ajustes' : 'Settings',
    bots: es ? 'Bots' : 'Bots',
    webhooks: es ? 'Webhooks' : 'Webhooks',
  })[category];
const severityName = (severity: Finding['severity'], es: boolean) =>
  ({
    critical: es ? 'CRÍTICO' : 'CRITICAL',
    warning: es ? 'AVISO' : 'WARNING',
    info: es ? 'INFORMACIÓN' : 'INFO',
    ok: es ? 'CORRECTO' : 'OK',
  })[severity];
const severityEmoji = (severity: Finding['severity']) =>
  emoji(
    severity === 'critical'
      ? 'critical'
      : severity === 'warning'
        ? 'warning'
        : severity === 'info'
          ? 'info'
          : 'ok',
  );
const scoreEmoji = (score: number) =>
  emoji(
    score >= 100 ? 'score100' : score >= 80 ? 'shieldOk' : score >= 50 ? 'warning' : 'shieldBroken',
  );
const detail = (finding: Finding) =>
  [finding.detail, finding.fixHint ? '↳ ' + finding.fixHint : ''].filter(Boolean).join('\n') || '—';
function makeEmbed(title: string, description: string, color: number) {
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(color)
    .setFooter({ text: 'Hexguard v1.0.0 • /audit' })
    .setTimestamp();
  if (description) embed.setDescription(description);
  return embed;
}
export function buildAuditPages(
  name: string,
  result: AuditResult,
  spanish = false,
): EmbedBuilder[] {
  const counts = { critical: 0, warning: 0, info: 0, ok: 0 };
  for (const finding of result.findings) counts[finding.severity]++;
  const summary = makeEmbed(
    emoji('audit') + (spanish ? ' Auditoría: ' : ' Audit: ') + name,
    scoreEmoji(result.score) +
      (spanish ? ' **Nota: ' : ' **Score: ') +
      result.score +
      '/100**\n' +
      (spanish ? 'Solo lectura: no se ha cambiado nada.' : 'Read-only: no changes have been made.'),
    result.score >= 80 ? 0x2ecc71 : result.score >= 50 ? 0xf1c40f : 0xe74c3c,
  );
  summary.addFields(
    {
      name: spanish ? 'Críticos' : 'Critical',
      value: emoji('critical') + ' ' + counts.critical,
      inline: true,
    },
    {
      name: spanish ? 'Avisos' : 'Warnings',
      value: emoji('warning') + ' ' + counts.warning,
      inline: true,
    },
    {
      name: spanish ? 'Información' : 'Info',
      value: emoji('info') + ' ' + counts.info,
      inline: true,
    },
    { name: spanish ? 'Correctos' : 'OK', value: emoji('ok') + ' ' + counts.ok, inline: true },
  );
  for (const category of CATEGORY_ORDER) {
    const count = result.findings.filter((f) => f.category === category).length;
    summary.addFields({
      name: categoryName(category, spanish),
      value: String(count),
      inline: true,
    });
  }
  const pages: EmbedBuilder[] = [summary];
  for (const category of CATEGORY_ORDER) {
    const findings = result.findings.filter((f) => f.category === category);
    if (!findings.length) continue;
    let page = makeEmbed(
      (spanish ? 'Auditoría · ' : 'Audit · ') + categoryName(category, spanish),
      (spanish ? 'Hallazgos de la categoría ' : 'Findings in category ') +
        categoryName(category, spanish) +
        '.',
      0x172b3a,
    );
    let fields = 0,
      chars = page.data.description?.length ?? 0;
    const pushPage = () => {
      pages.push(page);
      page = makeEmbed(
        (spanish ? 'Auditoría · ' : 'Audit · ') +
          categoryName(category, spanish) +
          ' · ' +
          (spanish ? 'continuación' : 'continued'),
        '',
        0x172b3a,
      );
      fields = 0;
      chars = 0;
    };
    for (const finding of findings) {
      const value = detail(finding);
      const chunks = value.match(/[\s\S]{1,1000}/g) ?? ['—'];
      for (let index = 0; index < chunks.length; index++) {
        const label =
          severityEmoji(finding.severity) +
          ' [' +
          severityName(finding.severity, spanish) +
          '] ' +
          finding.title +
          (index ? ' · ' + (spanish ? 'continuación' : 'continued') : '');
        if (fields >= 25 || chars + label.length + chunks[index].length > 5700) pushPage();
        page.addFields({ name: label.slice(0, 256), value: chunks[index] || '—' });
        fields++;
        chars += label.length + chunks[index].length;
      }
    }
    pages.push(page);
  }
  pages.forEach((page, index) =>
    page.setFooter({ text: 'Hexguard • /audit • ' + (index + 1) + '/' + pages.length }),
  );
  return pages;
}
