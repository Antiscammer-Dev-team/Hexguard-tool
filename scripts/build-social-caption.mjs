import path from 'node:path';
import { pathToFileURL } from 'node:url';

const approvedV020Caption =
  "🛡️ Hexguard v0.2: security posture management for Discord.\n\nMost Discord servers are not hacked through exploits. They're compromised through misconfiguration: dangerous permissions on @everyone, admin roles handed out freely, stale invites and unmonitored webhooks.\n\nHexguard audits your server against 31 security checks and gives you a clear risk score, with findings ranked by severity. Every fix follows a controlled change process: preview, explicit confirmation, full audit log and one-click rollback. Nothing changes without your approval.\n\nNew in v0.2: a web dashboard with score history, and an AI assistant in your DMs that turns plain requests into reviewed fix plans.\n\nFree. Open source. Least privilege by design.\n\n🇪🇸 La mayoría de servidores no caen por un hackeo, sino por una mala configuración. Hexguard revisa 31 puntos de seguridad, te da una puntuación de riesgo y arregla con vista previa, confirmación y deshacer.\n\n🔗 Link in bio · /audit\n\n#discord #discordbot #cybersecurity #opensource";

export function buildCaption({ title, tag, notes = '' }) {
  const version = String(tag || '').replace(/^v/, '');

  if (version === '0.2.0') {
    return approvedV020Caption;
  }

  const clean = (value) =>
    String(value ?? '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\r/g, '')
      .replace(/^\s*#+\s*/gm, '')
      .replace(/^\s*[-*+]\s+/gm, '• ')
      .replace(/\s+/g, ' ')
      .trim();
  const heading = clean(title) || clean(tag) || 'Latest release';
  const detail = clean(notes);
  const summary = detail
    ? detail.slice(0, 420).replace(/\s+\S*$/, (match) => (match.length > 35 ? '' : match))
    : 'A new step forward in practical Discord server security.';

  return [
    `🛡️ Hexguard ${tag}: security posture management for Discord.`,
    summary,
    `New in ${tag}: ${detail || heading}`,
    'Free. Open source. Least privilege by design.',
    '🔗 Link in bio · /audit',
    '#discord #discordbot #cybersecurity #opensource',
  ].join('\n\n');
}

async function releaseContext() {
  if (process.env.GITHUB_EVENT_PATH) {
    const fs = await import('node:fs/promises');
    const event = JSON.parse(await fs.readFile(process.env.GITHUB_EVENT_PATH, 'utf8'));
    const release = event.release ?? {};

    return {
      title: release.name || release.tag_name || process.env.RELEASE_TAG,
      tag: release.tag_name || process.env.RELEASE_TAG,
      notes: release.body || '',
    };
  }

  return {
    title: process.env.RELEASE_TITLE,
    tag: process.env.RELEASE_TAG,
    notes: process.env.RELEASE_NOTES,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.stdout.write(buildCaption(await releaseContext()));
}
