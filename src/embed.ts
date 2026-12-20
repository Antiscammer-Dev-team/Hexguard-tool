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
  const severityRank: Record<Finding['severity'], number> = {
    critical: 0,
    warning: 1,
    info: 2,
    ok: 3,
  };
  const priority = result.findings
    .filter((finding) => finding.severity !== 'ok')
    .sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);
  const topIssues = priority.slice(0, 5).map((finding) => {
    const fix = finding.fixHint ? ' — ' + finding.fixHint.replace(/\s+/g, ' ').slice(0, 105) : '';
    return severityEmoji(finding.severity) + ' ' + finding.title.slice(0, 105) + fix;
  });
  const summaryDescription =
    scoreEmoji(result.score) +
    (spanish ? ' **Nota: ' : ' **Score: ') +
    result.score +
    '/100**\n' +
    (spanish ? 'Solo lectura: no se ha cambiado nada.' : 'Read-only: no changes have been made.') +
    '\n' +
    (spanish
      ? 'Puntuación de auditoría de seguridad: mide los hallazgos del servidor; distinta de la puntuación de configuración de protección de /security status.'
      : 'Server security audit score: measures server findings; different from the protection setup score in /security status.') +
    '\n\n' +
    (spanish ? '**Prioridades**' : '**Top issues**') +
    (topIssues.length
      ? '\n' + topIssues.join('\n')
      : '\n' + (spanish ? 'Sin problemas detectados.' : 'No issues detected.'));
  const summary = makeEmbed(
    emoji('audit') + (spanish ? ' Auditoría: ' : ' Audit: ') + name,
    summaryDescription.slice(0, 4000),
    result.score >= 80 ? 0x2ecc71 : result.score >= 50 ? 0xf1c40f : 0xe74c3c,
  );
  summary.addFields({
    name: spanish ? 'Resumen' : 'Summary',
    value: [
      emoji('critical') + ' ' + counts.critical,
      emoji('warning') + ' ' + counts.warning,
      emoji('info') + ' ' + counts.info,
      emoji('ok') + ' ' + counts.ok,
    ].join(' · '),
  });
  const pages: EmbedBuilder[] = [summary];
  for (const category of CATEGORY_ORDER) {
    const findings = result.findings
      .filter((f) => f.category === category)
      .sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);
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
    const visibleFindings = findings.slice(0, 5);
    for (const finding of visibleFindings) {
      const evidence = (finding.detail ?? '')
        .split('\n• ')[0]
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 180);
      const fix = finding.fixHint
        ? (spanish ? 'Arreglo: ' : 'Fix: ') + finding.fixHint.replace(/\s+/g, ' ').slice(0, 150)
        : '';
      const itemLines = finding.webhookItems
        ? finding.webhookItems
            .slice(0, 5)
            .map(
              (item) =>
                item.prefix + item.name.slice(0, 64) + ' → #' + item.channelName + item.suffix,
            )
        : (finding.items ?? []).slice(0, 5).map((item) => item.slice(0, 110));
      if ((finding.items?.length ?? 0) > 5)
        itemLines.push('+' + (finding.items!.length - 5) + (spanish ? ' más' : ' more'));
      const value = [evidence, fix, ...itemLines].filter(Boolean).join('\n').slice(0, 900) || '—';
      const label =
        severityEmoji(finding.severity) +
        ' [' +
        severityName(finding.severity, spanish) +
        '] ' +
        finding.title.slice(0, 190);
      if (fields >= 25 || chars + label.length + value.length > 5700) pushPage();
      page.addFields({ name: label.slice(0, 256), value });
      fields++;
      chars += label.length + value.length;
    }
    const hidden = findings.slice(5).filter((finding) => finding.severity !== 'ok');
    if (hidden.length) {
      const criticalHidden = hidden.filter((finding) => finding.severity === 'critical').length;
      const additionalValue = spanish
        ? '+' +
          hidden.length +
          ' más (' +
          criticalHidden +
          ' críticos) — usa /report export para la lista completa.'
        : '+' +
          hidden.length +
          ' more (' +
          criticalHidden +
          ' critical) — use /report export for the full list.';
      const additionalName = spanish ? 'Hallazgos adicionales' : 'Additional findings';
      if (fields >= 25 || chars + additionalName.length + additionalValue.length > 5700) pushPage();
      page.addFields({ name: additionalName, value: additionalValue });
      fields++;
      chars += additionalName.length + additionalValue.length;
    }
    pages.push(page);
  }
  pages.forEach((page, index) =>
    page.setFooter({ text: 'Hexguard • /audit • ' + (index + 1) + '/' + pages.length }),
  );
  return pages;
}
