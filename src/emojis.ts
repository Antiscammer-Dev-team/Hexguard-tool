import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Client } from 'discord.js';

/**
 * Hexguard's own emoji set.
 *
 * The PNG files live in assets/emojis/ (name = file name without .png). On start-up the
 * bot uploads any missing file as an *application emoji*: emojis owned by the Hexguard
 * app itself, usable by the bot in every server without the Use External Emojis
 * permission. Until an emoji is synced (or if the upload fails), every helper falls back
 * to a plain Unicode emoji, so messages never break.
 */
export const EMOJI = {
  ok: { name: 'hg_ok', fallback: '✅' },
  no: { name: 'hg_no', fallback: '❌' },
  warning: { name: 'hg_warning', fallback: '⚠️' },
  critical: { name: 'hg_critical', fallback: '🔴' },
  info: { name: 'hg_info', fallback: 'ℹ️' },
  audit: { name: 'hg_scan', fallback: '🔍' },
  shieldOk: { name: 'hg_shield_ok', fallback: '🛡️' },
  shieldBroken: { name: 'hg_shield_broken', fallback: '🚧' },
  score100: { name: 'hg_score100', fallback: '💯' },
  lock: { name: 'hg_lock', fallback: '🔒' },
  unlock: { name: 'hg_unlock', fallback: '🔓' },
  key: { name: 'hg_key', fallback: '🔑' },
  twoFactor: { name: 'hg_2fa', fallback: '🔐' },
  undo: { name: 'hg_undo', fallback: '↩️' },
  snapshot: { name: 'hg_snapshot', fallback: '📸' },
  restore: { name: 'hg_restore', fallback: '♻️' },
  raid: { name: 'hg_raid', fallback: '🚨' },
  siren: { name: 'hg_siren', fallback: '🚨' },
  nuke: { name: 'hg_nuke', fallback: '☢️' },
  quarantine: { name: 'hg_quarantine', fallback: '🧪' },
  verified: { name: 'hg_verified', fallback: '☑️' },
  bot: { name: 'hg_bot', fallback: '🤖' },
  webhook: { name: 'hg_webhook', fallback: '🪝' },
  invite: { name: 'hg_invite', fallback: '✉️' },
  ban: { name: 'hg_banhammer', fallback: '🔨' },
  kick: { name: 'hg_kick', fallback: '👢' },
  mute: { name: 'hg_mute', fallback: '🔇' },
  firewall: { name: 'hg_firewall', fallback: '🧱' },
  bug: { name: 'hg_bug', fallback: '🐛' },
  patch: { name: 'hg_patch', fallback: '🩹' },
  ping: { name: 'hg_ping', fallback: '🏓' },
  terminal: { name: 'hg_terminal', fallback: '💻' },
  owner: { name: 'hg_owner', fallback: '👑' },
  salute: { name: 'hg_salute', fallback: '🫡' },
  happy: { name: 'hg_happy', fallback: '😄' },
  think: { name: 'hg_think', fallback: '🤔' },
  partner: { name: 'hg_partner', fallback: '🤝' },
  ticket: { name: 'hg_ticket', fallback: '🎫' },
} as const;

export type EmojiKey = keyof typeof EMOJI;

const appEmojiIds = new Map<string, string>();

/** Registers application emoji IDs by emoji name (used by the sync and by tests). */
export function setAppEmojiIds(entries: Iterable<[string, string]>): void {
  for (const [name, id] of entries) if (name && /^\d{5,25}$/.test(id)) appEmojiIds.set(name, id);
}

export function clearAppEmojiIds(): void {
  appEmojiIds.clear();
}

/** Inline emoji for message content, embed descriptions, titles and field text. */
export function emoji(key: EmojiKey): string {
  const entry = EMOJI[key];
  const id = appEmojiIds.get(entry.name);
  return id ? '<:' + entry.name + ':' + id + '>' : entry.fallback;
}

/**
 * Inline emoji by its application-emoji name (e.g. `hg_nuke`), for any file in
 * assets/emojis/ including ones without an EMOJI key. Returns null until it is synced.
 */
export function emojiByName(name: string): string | null {
  const id = appEmojiIds.get(name);
  return id ? '<:' + name + ':' + id + '>' : null;
}

/** Emoji object for buttons and select menus. */
export function buttonEmoji(key: EmojiKey): { id: string; name: string } | { name: string } {
  const entry = EMOJI[key];
  const id = appEmojiIds.get(entry.name);
  return id ? { id, name: entry.name } : { name: entry.fallback };
}

export function defaultEmojiDir(): string {
  return path.resolve(process.cwd(), 'assets', 'emojis');
}

const EMOJI_FILE = /^(hg_[a-z0-9_]{1,29})\.png$/;
const MAX_UPLOADS_PER_START = 60;

export interface AppEmojiSyncResult {
  known: number;
  created: string[];
  failed: string[];
  skipped?: string;
}

/**
 * Makes sure every assets/emojis/hg_*.png exists as an application emoji and loads the
 * name→ID map. Idempotent: existing emojis are only read, never edited or deleted.
 * Set APP_EMOJI_SYNC=false to skip uploads (existing app emojis are still used).
 */
export async function syncAppEmojis(
  client: Client,
  dir: string = defaultEmojiDir(),
): Promise<AppEmojiSyncResult> {
  const application = client.application;
  if (!application) return { known: 0, created: [], failed: [], skipped: 'no application' };
  const existing = await application.emojis.fetch();
  setAppEmojiIds([...existing.values()].map((e) => [e.name ?? '', e.id] as [string, string]));
  const result: AppEmojiSyncResult = { known: appEmojiIds.size, created: [], failed: [] };
  if (process.env.APP_EMOJI_SYNC === 'false') return { ...result, skipped: 'disabled' };
  let files: string[];
  try {
    files = await readdir(dir);
  } catch {
    return { ...result, skipped: 'no assets folder' };
  }
  const missing = files
    .map((file) => EMOJI_FILE.exec(file)?.[1])
    .filter((name): name is string => !!name && !appEmojiIds.has(name))
    .sort()
    .slice(0, MAX_UPLOADS_PER_START);
  for (const name of missing) {
    try {
      const attachment = await readFile(path.join(dir, name + '.png'));
      const created = await application.emojis.create({ attachment, name });
      setAppEmojiIds([[name, created.id]]);
      result.created.push(name);
    } catch (error) {
      result.failed.push(name);
      console.error('Application emoji upload failed for ' + name + ':', error);
    }
  }
  result.known = appEmojiIds.size;
  return result;
}
