/**
 * Automatic release announcements.
 *
 * When a GitHub Release is published on the Hexguard repo, the bot itself posts a branded
 * embed in the official server's announcements channel and publishes it to followers.
 * The bot (not a webhook) posts it so the embed can use Hexguard's application emojis.
 *
 * How it works, with no secrets involved:
 * - The bot polls the public GitHub Releases API every 10 minutes (ETag-cached).
 * - Only published, non-draft, non-prerelease releases newer than RELEASE_ANNOUNCE_SINCE
 *   are announced, so older releases (v1.0.0 and before) are never re-posted.
 * - Before posting, the bot reads its own recent messages in the channel and skips any
 *   release whose tag is already in an embed footer, so restarts never duplicate a post.
 * - RELEASE_ANNOUNCE=off disables it. The owner can preview with /announce preview.
 */
import {
  AttachmentBuilder,
  ChannelType,
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type Client,
  type Message,
} from 'discord.js';
import { emoji, emojiByName, type EmojiKey } from './emojis.js';

export const RELEASE_POLL_INTERVAL_MS = 10 * 60 * 1000;
export const DEFAULT_RELEASE_REPO = 'HexDrifter0/Hexguard-Discord-Bot';
export const DEFAULT_ANNOUNCE_GUILD_ID = '1582433462713847818';
export const DEFAULT_ANNOUNCE_CHANNEL_ID = '1582434705641443450';
/** Releases published before this moment are never auto-announced (v1.0.0 was manual). */
export const DEFAULT_ANNOUNCE_SINCE = '2026-12-18T00:00:00Z';
/** Releases older than this are ignored even if newer than the cutoff (stale catch-up). */
export const MAX_RELEASE_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const BRAND_COLOR = 0x00e5ff;
export const FOOTER_PREFIX = 'Hexguard · ';
export const MAX_BULLETS = 8;
export const MAX_BULLET_LENGTH = 220;
const DESCRIPTION_LIMIT = 4096;
const TITLE_LIMIT = 256;
const REQUEST_TIMEOUT_MS = 15_000;

export const LINKS = {
  trust: 'https://hexguard.pages.dev/trust',
  vote: 'https://discordbotlist.com/bots/hexguard',
  support: 'https://discord.gg/MTAwtMN7Fz',
} as const;

export interface ReleaseAsset {
  name: string;
  size: number;
  content_type: string;
  browser_download_url: string;
}

export interface GitHubRelease {
  id: number;
  tag_name: string;
  name: string | null;
  body: string | null;
  html_url: string;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  assets?: ReleaseAsset[];
}

export interface AnnouncerConfig {
  enabled: boolean;
  repo: string;
  guildId: string;
  channelId: string;
  since: number;
}

export function readAnnouncerConfig(
  env: Record<string, string | undefined> = process.env,
): AnnouncerConfig {
  const flag = (env.RELEASE_ANNOUNCE ?? '').trim().toLowerCase();
  const sinceRaw = env.RELEASE_ANNOUNCE_SINCE?.trim() || DEFAULT_ANNOUNCE_SINCE;
  const since = Date.parse(sinceRaw);
  const snowflake = (value: string | undefined, fallback: string) =>
    value && /^\d{17,20}$/.test(value.trim()) ? value.trim() : fallback;
  const repo = env.RELEASE_ANNOUNCE_REPO?.trim();
  return {
    enabled: !['off', 'false', '0', 'disabled'].includes(flag),
    repo: repo && /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : DEFAULT_RELEASE_REPO,
    guildId: snowflake(
      env.RELEASE_ANNOUNCE_GUILD_ID ?? env.COMMUNITY_GUILD_ID,
      DEFAULT_ANNOUNCE_GUILD_ID,
    ),
    channelId: snowflake(env.RELEASE_ANNOUNCE_CHANNEL_ID, DEFAULT_ANNOUNCE_CHANNEL_ID),
    since: Number.isFinite(since) ? since : Date.parse(DEFAULT_ANNOUNCE_SINCE),
  };
}

/** Releases that should be announced now, oldest first. */
export function selectNewReleases(
  releases: GitHubRelease[],
  options: { since: number; now: number; alreadyAnnounced: ReadonlySet<string> },
): GitHubRelease[] {
  return releases
    .filter((r) => !r.draft && !r.prerelease && !!r.published_at && !!r.tag_name)
    .filter((r) => {
      const at = Date.parse(r.published_at as string);
      return (
        Number.isFinite(at) &&
        at >= options.since &&
        options.now - at <= MAX_RELEASE_AGE_MS &&
        !options.alreadyAnnounced.has(r.tag_name)
      );
    })
    .sort((a, b) => Date.parse(a.published_at as string) - Date.parse(b.published_at as string));
}

export function footerFor(tag: string): string {
  return FOOTER_PREFIX + tag;
}

export const EMBED_AUTHOR = 'HEXGUARD · RELEASE NOTES';

/**
 * Tags already announced in the channel, read from release embeds posted by the bot or by
 * the manual webhook fallback (same author line and footer), so neither path duplicates.
 */
export function announcedTagsFromMessages(
  messages: Iterable<Pick<Message, 'author' | 'embeds' | 'webhookId'>>,
  botId: string,
): Set<string> {
  const tags = new Set<string>();
  for (const message of messages) {
    if (message.author?.id !== botId && !message.webhookId) continue;
    for (const embed of message.embeds) {
      const text = embed.footer?.text ?? '';
      if (embed.author?.name === EMBED_AUTHOR && text.startsWith(FOOTER_PREFIX))
        tags.add(text.slice(FOOTER_PREFIX.length).trim());
    }
  }
  return tags;
}

// --- Release notes → embed --------------------------------------------------------------

const SECTION_EMOJI: Record<string, EmojiKey> = {
  added: 'ok',
  new: 'ok',
  features: 'ok',
  fixed: 'patch',
  fixes: 'patch',
  changed: 'terminal',
  improved: 'terminal',
  security: 'lock',
  removed: 'no',
  deprecated: 'warning',
};

/** Keyword → emoji, first match wins. "Similar, not exact" by design. */
const KEYWORD_EMOJI: Array<[RegExp, EmojiKey]> = [
  [/\bundo\b/i, 'undo'],
  [/rollback|restor/i, 'restore'],
  [/snapshot/i, 'snapshot'],
  [/anti-?nuke|\bnuke/i, 'nuke'],
  [/\braid|flood|spam/i, 'raid'],
  [/lockdown|\block\b/i, 'lock'],
  [/quarantin/i, 'quarantine'],
  [/webhook/i, 'webhook'],
  [/invite/i, 'invite'],
  [/\bban\b/i, 'ban'],
  [/\bkick/i, 'kick'],
  [/partner/i, 'partner'],
  [/ticket|support/i, 'ticket'],
  [/trust|audit|scan/i, 'audit'],
  [/privacy|consent|policy|gdpr|lopdgdd/i, 'key'],
  [/dashboard|session|preset/i, 'terminal'],
  [/\bbot\b|screening/i, 'bot'],
  [/verif/i, 'verified'],
  [/\bfix|bug/i, 'patch'],
];

export interface ParsedBullet {
  section: string;
  text: string;
  emoji: string;
}

const emojiOf = (key: EmojiKey) => emoji(key);

/** Replaces `:hg_name:` tokens with application emojis (or removes unknown ones). */
export function renderEmojiTokens(text: string): string {
  return text
    .replace(/:(hg_[a-z0-9_]{1,29}):/g, (_m, name: string) => emojiByName(name) ?? '')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/**
 * Removes HTML comments (multi-line too) and any stray comment markers. Loops until stable
 * so nested or overlapping markers cannot survive a single pass.
 */
export function stripHtmlComments(text: string): string {
  let out = text;
  for (;;) {
    const start = out.indexOf('<!--');
    if (start === -1) break;
    const ends = ['-->', '--!>']
      .map((marker) => {
        const at = out.indexOf(marker, start + 4);
        return at === -1 ? -1 : at + marker.length;
      })
      .filter((at) => at !== -1);
    out = out.slice(0, start) + (ends.length ? out.slice(Math.min(...ends)) : '');
  }
  return out.split('-->').join('').split('--!>').join('');
}

function cleanMarkdown(line: string): string {
  return line
    .replace(/\s*\((?:#\d+(?:,\s*)?)+\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const sentence = text.match(/^(.{40,}?[.;:])\s/);
  if (sentence && sentence[1].length <= max) return sentence[1].replace(/[;:]$/, '.');
  return text.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
}

function pickEmoji(text: string, section: string): string {
  const explicit = text.match(/^:(hg_[a-z0-9_]{1,29}):/);
  if (explicit) {
    const found = emojiByName(explicit[1]);
    if (found) return found;
  }
  for (const [pattern, key] of KEYWORD_EMOJI) if (pattern.test(text)) return emojiOf(key);
  return emojiOf(SECTION_EMOJI[section] ?? 'info');
}

/** Parses Keep-a-Changelog style release notes into short emoji bullets. */
export function parseReleaseNotes(body: string | null | undefined): ParsedBullet[] {
  const bullets: ParsedBullet[] = [];
  let section = '';
  for (const raw of stripHtmlComments(body ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')) {
    const heading = raw.match(/^#{1,6}\s+(.+?)\s*$/);
    if (heading) {
      section = heading[1].toLowerCase().replace(/[^a-z]/g, '');
      continue;
    }
    const item = raw.match(/^\s{0,1}[-*+]\s+(.+)$/);
    if (!item) continue;
    const source = cleanMarkdown(item[1]);
    if (!source) continue;
    const icon = pickEmoji(source, section);
    const text = shorten(
      renderEmojiTokens(source.replace(/^:hg_[a-z0-9_]{1,29}:\s*/, '')),
      MAX_BULLET_LENGTH,
    );
    if (text) bullets.push({ section, text, emoji: icon });
  }
  return bullets;
}

export function pickReleaseAttachment(release: GitHubRelease): ReleaseAsset | null {
  const assets = release.assets ?? [];
  const ok = (a: ReleaseAsset) =>
    a.size > 0 &&
    a.size <= MAX_ATTACHMENT_BYTES &&
    /^https:\/\/github\.com\//.test(a.browser_download_url) &&
    /^[\w.-]{1,100}$/.test(a.name);
  return (
    assets.find((a) => ok(a) && /^video\/mp4$/.test(a.content_type)) ??
    assets.find((a) => ok(a) && /^image\/(png|jpeg|gif|webp)$/.test(a.content_type)) ??
    null
  );
}

export function buildReleaseEmbed(release: GitHubRelease): EmbedBuilder {
  const rawName = (release.name || '').trim() || release.tag_name;
  const name = /hexguard/i.test(rawName) ? rawName : 'Hexguard ' + rawName;
  const title = shorten(emojiOf('shieldOk') + ' ' + name + ' is live', TITLE_LIMIT);
  const bullets = parseReleaseNotes(release.body);
  const shown = bullets.slice(0, MAX_BULLETS);
  const lines = shown.map((b) => b.emoji + ' ' + b.text);
  if (bullets.length > shown.length) {
    lines.push(
      emojiOf('info') +
        ' …and ' +
        (bullets.length - shown.length) +
        ' more in the [full release notes](' +
        release.html_url +
        ')',
    );
  }
  if (!lines.length) lines.push(emojiOf('info') + ' A new Hexguard release is available.');
  const links = [
    emojiOf('audit') + ' Why trust Hexguard? <' + LINKS.trust + '>',
    emojiOf('verified') + ' Vote / review: <' + LINKS.vote + '>',
    emojiOf('ticket') + ' Feedback and bug reports: <' + LINKS.support + '>',
  ];
  let description = lines.join('\n') + '\n\n' + links.join('\n');
  if (description.length > DESCRIPTION_LIMIT) {
    const tail = '\n\n[Full release notes](' + release.html_url + ')';
    description = description.slice(0, DESCRIPTION_LIMIT - tail.length - 1) + '…' + tail;
  }
  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setAuthor({ name: EMBED_AUTHOR })
    .setTitle(title)
    .setURL(release.html_url)
    .setDescription(description)
    .setFooter({ text: footerFor(release.tag_name) });
  const at = release.published_at ? Date.parse(release.published_at) : NaN;
  if (Number.isFinite(at)) embed.setTimestamp(at);
  return embed;
}

// --- GitHub API ---------------------------------------------------------------------------

export type FetchLike = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

let cachedEtag: string | null = null;
let cachedReleases: GitHubRelease[] = [];

export function resetReleaseCache(): void {
  cachedEtag = null;
  cachedReleases = [];
}

export async function fetchReleases(
  repo: string,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): Promise<GitHubRelease[]> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Hexguard-Release-Announcer',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  // Optional read-only token: Render's shared outbound IPs can exhaust GitHub's anonymous
  // rate limit. Never logged. 304 (ETag) responses do not count against the limit.
  const token = process.env.RELEASE_ANNOUNCE_GITHUB_TOKEN?.trim();
  if (token) headers.Authorization = 'Bearer ' + token;
  if (cachedEtag) headers['If-None-Match'] = cachedEtag;
  const response = await fetchImpl(
    'https://api.github.com/repos/' + repo + '/releases?per_page=10',
    { headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
  );
  if (response.status === 304) return cachedReleases;
  if (!response.ok) throw new Error('GitHub releases request failed (' + response.status + ')');
  const data = await response.json();
  if (!Array.isArray(data)) throw new Error('GitHub returned an unexpected releases payload');
  cachedReleases = data as GitHubRelease[];
  cachedEtag = response.headers.get('etag');
  return cachedReleases;
}

async function downloadAttachment(
  asset: ReleaseAsset,
  fetchImpl: FetchLike,
): Promise<AttachmentBuilder | null> {
  try {
    const response = await fetchImpl(asset.browser_download_url, {
      headers: { 'User-Agent': 'Hexguard-Release-Announcer' },
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > MAX_ATTACHMENT_BYTES) return null;
    return new AttachmentBuilder(buffer, { name: asset.name });
  } catch {
    return null;
  }
}

// --- Posting ------------------------------------------------------------------------------

const announcedThisProcess = new Set<string>();
let running = false;

export interface AnnounceRunResult {
  posted: string[];
  skipped?: string;
}

/** One poll: posts any new releases. Never throws. */
export async function announceNewReleases(
  client: Client,
  options: {
    config?: AnnouncerConfig;
    fetchImpl?: FetchLike;
    now?: number;
  } = {},
): Promise<AnnounceRunResult> {
  const config = options.config ?? readAnnouncerConfig();
  if (!config.enabled) return { posted: [], skipped: 'disabled' };
  if (running) return { posted: [], skipped: 'busy' };
  running = true;
  try {
    const fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike);
    const channel = await client.channels.fetch(config.channelId).catch(() => null);
    if (
      !channel ||
      (channel.type !== ChannelType.GuildAnnouncement && channel.type !== ChannelType.GuildText) ||
      channel.guildId !== config.guildId
    )
      return { posted: [], skipped: 'channel unavailable' };
    const releases = await fetchReleases(config.repo, fetchImpl);
    const candidates = selectNewReleases(releases, {
      since: config.since,
      now: options.now ?? Date.now(),
      alreadyAnnounced: announcedThisProcess,
    });
    if (!candidates.length) return { posted: [] };
    const recent = await channel.messages.fetch({ limit: 50 });
    const already = announcedTagsFromMessages(recent.values(), client.user?.id ?? '');
    const posted: string[] = [];
    for (const release of candidates) {
      if (already.has(release.tag_name)) {
        announcedThisProcess.add(release.tag_name);
        continue;
      }
      const asset = pickReleaseAttachment(release);
      const file = asset ? await downloadAttachment(asset, fetchImpl) : null;
      const embed = buildReleaseEmbed(release);
      if (file && asset && asset.content_type.startsWith('image/'))
        embed.setImage('attachment://' + asset.name);
      const message = await channel.send({
        embeds: [embed],
        files: file ? [file] : [],
        allowedMentions: { parse: [] },
      });
      announcedThisProcess.add(release.tag_name);
      posted.push(release.tag_name);
      if (channel.type === ChannelType.GuildAnnouncement && message.crosspostable) {
        await message.crosspost().catch((error) => {
          console.warn('Release announcement crosspost failed for ' + release.tag_name, error);
        });
      }
    }
    return { posted };
  } catch (error) {
    console.error('Release announcer failed:', error instanceof Error ? error.message : error);
    return { posted: [], skipped: 'error' };
  } finally {
    running = false;
  }
}

export function startReleaseAnnouncer(client: Client): void {
  const config = readAnnouncerConfig();
  if (!config.enabled) {
    console.log('Release announcer disabled (RELEASE_ANNOUNCE=off).');
    return;
  }
  const run = () => {
    void announceNewReleases(client, { config }).then((result) => {
      if (result.posted.length) console.log('Release announced: ' + result.posted.join(', '));
    });
  };
  setTimeout(run, 2 * 60 * 1000).unref();
  setInterval(run, RELEASE_POLL_INTERVAL_MS).unref();
}

// --- /announce (owner-only, official server only) ----------------------------------------

export const announceGuildCommand = new SlashCommandBuilder()
  .setName('announce')
  .setDescription('Hexguard owner: release announcements')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('preview')
      .setDescription('Privately preview the announcement embed for a release')
      .addStringOption((o) =>
        o
          .setName('tag')
          .setDescription('Release tag, e.g. v1.1.0 (default: latest release)')
          .setMaxLength(50),
      ),
  );

/**
 * Registers /announce only in the official server. Discord's create endpoint upserts by
 * name, so other guild commands are left untouched.
 */
export async function registerAnnounceCommand(client: Client): Promise<void> {
  const config = readAnnouncerConfig();
  const guild = await client.guilds.fetch(config.guildId).catch(() => null);
  if (!guild) return;
  await guild.commands.create(announceGuildCommand.toJSON());
}

export async function isAppOwner(client: Client, userId: string): Promise<boolean> {
  const application = client.application?.owner
    ? client.application
    : await client.application?.fetch();
  const owner = application?.owner;
  if (!owner) return false;
  if ('members' in owner) return owner.members.has(userId);
  return owner.id === userId;
}

export async function handleAnnounceCommand(
  i: ChatInputCommandInteraction,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): Promise<void> {
  if (!(await isAppOwner(i.client, i.user.id))) {
    await i.reply({
      content: 'Only the Hexguard owner can use this.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const config = readAnnouncerConfig();
  try {
    const tag = i.options.getString('tag')?.trim();
    const releases = await fetchReleases(config.repo, fetchImpl);
    const published = releases.filter((r) => !r.draft);
    const release = tag ? published.find((r) => r.tag_name === tag) : published[0];
    if (!release) {
      await i.editReply(tag ? 'No published release with tag ' + tag + '.' : 'No releases yet.');
      return;
    }
    const asset = pickReleaseAttachment(release);
    const auto =
      config.enabled &&
      selectNewReleases([release], {
        since: config.since,
        now: Date.now(),
        alreadyAnnounced: new Set(),
      }).length > 0;
    const note =
      '**Preview only** — nothing was posted.\n' +
      (asset
        ? 'Attachment: `' + asset.name + '` (' + Math.ceil(asset.size / 1024) + ' KB)\n'
        : '') +
      (auto
        ? 'This release is eligible: it will be posted automatically in <#' +
          config.channelId +
          '>.'
        : 'Not auto-posted (older than the cutoff, a prerelease, or announcements are off).');
    await i.editReply({ content: note, embeds: [buildReleaseEmbed(release)] });
  } catch (error) {
    await i.editReply(
      'Preview failed: ' + (error instanceof Error ? error.message : 'unknown error'),
    );
  }
}
