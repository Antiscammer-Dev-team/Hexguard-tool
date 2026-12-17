import path from 'node:path';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function curatedCaption(key) {
  try {
    const all = JSON.parse(
      readFileSync(new URL('./social-captions.json', import.meta.url), 'utf8'),
    );
    return all[key] ?? null;
  } catch {
    return null;
  }
}

const approvedV020Caption =
  "🛡️ Hexguard v0.2: security posture management for Discord.\n\nMost Discord servers are not hacked through exploits. They're compromised through misconfiguration: dangerous permissions on @everyone, admin roles handed out freely, stale invites and unmonitored webhooks.\n\nHexguard audits your server against 31 security checks and gives you a clear risk score, with findings ranked by severity. Every fix follows a controlled change process: preview, explicit confirmation, full audit log and one-click rollback. Nothing changes without your approval.\n\nNew in v0.2: a web dashboard with score history, and an AI assistant in your DMs that turns plain requests into reviewed fix plans.\n\nFree. Open source. Least privilege by design.\n\n🇪🇸 La mayoría de servidores no caen por un hackeo, sino por una mala configuración. Hexguard revisa 31 puntos de seguridad, te da una puntuación de riesgo y arregla con vista previa, confirmación y deshacer.\n\n🔗 Link in bio · /audit\n\n#discord #discordbot #cybersecurity #opensource";

const HASHTAGS = '#discord #discordbot #cybersecurity #discordsecurity #opensource';
const CTA = 'Free · Link in bio';

/** Turn one release-note bullet into a short plain-English phrase (never cut mid-word). */
export function shortenNote(line, maxLength = 70) {
  let text = String(line ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\(#\d+(?:,\s*#\d+)*\)/g, '')
    .replace(/#\d+/g, '')
    .replace(/`/g, '')
    .replace(/^\s*[-*+•]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  text = text.replace(/^(Add|Adds|Added)\s+/i, '');
  text = text.split(/[;:.(,]| — | - /)[0].trim();
  text = text.replace(/,\s*(with|including|plus)\b.*$/i, '').trim();
  if (text.length > maxLength) {
    const words = text.split(' ');
    let out = '';
    for (const word of words) {
      if ((out + ' ' + word).trim().length > maxLength) break;
      out = (out + ' ' + word).trim();
    }
    text = out
      .replace(/[,;:]$/, '')
      .replace(/\b(and|or|with|for|the|a|an|of|to)$/i, '')
      .trim();
  }
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

export function buildCaption({ title, tag, notes = '', hook, bullets }) {
  const version = String(tag || '').replace(/^v/, '');
  if (version === '0.2.0') return approvedV020Caption;

  const picked = (
    Array.isArray(bullets) && bullets.length
      ? bullets
      : String(notes ?? '')
          .split(/\r?\n/)
          .filter((line) => /^\s*[-*+•]\s+/.test(line))
          .filter((line) => !/^\s*[-*+•]\s*\d{4}-\d{2}-\d{2}\s*$/.test(line))
          .map((line) => shortenNote(line))
  )
    .filter(Boolean)
    .slice(0, 3);

  const lines = [
    hook ||
      `🛡️ Hexguard ${tag || title || ''} is out: stronger protection for your Discord server.`.replace(
        /\s+/g,
        ' ',
      ),
  ];
  if (picked.length) lines.push(picked.map((item) => `• ${item}`).join('\n'));
  lines.push(CTA, HASHTAGS);
  return lines.join('\n\n');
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
    hook: process.env.CAPTION_HOOK,
    bullets: process.env.CAPTION_BULLETS ? process.env.CAPTION_BULLETS.split('|') : undefined,
    title: process.env.RELEASE_TITLE,
    tag: process.env.RELEASE_TAG,
    notes: process.env.RELEASE_NOTES,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const context = await releaseContext();
  const curated = curatedCaption(process.env.CAPTION_KEY || context.tag);
  if (!curated && process.env.REQUIRE_CURATED_CAPTION === 'true') {
    console.error(
      'No curated caption in scripts/social-captions.json for ' +
        (process.env.CAPTION_KEY || context.tag),
    );
    process.exit(1);
  }
  process.stdout.write(buildCaption({ ...context, ...(curated ?? {}) }));
}
