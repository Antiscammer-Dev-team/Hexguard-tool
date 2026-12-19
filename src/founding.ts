import {
  EmbedBuilder,
  MessageFlags,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type Client,
  type TextBasedChannel,
} from 'discord.js';
import { emoji } from './emojis.js';
import { isAppOwner, readAnnouncerConfig } from './release-announcer.js';

/**
 * Founding 100: the first 100 servers that help shape Hexguard.
 *
 * Storage needs no migration: each founding server is one row in the existing
 * `community_counters` table (service_role only, RLS on), keyed `founding:<guildId>`,
 * with the grant time (unix seconds) as the value. Revoking deletes the row.
 * supabase/founding.sql drafts a dedicated table for later; it is NOT applied.
 */
export const FOUNDING_TOTAL = 100;
export const FOUNDING_KEY_PREFIX = 'founding:';
/** The public counter stays hidden until this many spots are taken (a visible 0/100 reads as empty). */
export const FOUNDING_COUNTER_MIN_TAKEN = 10;
export const DEFAULT_FOUNDING_CHANNEL_NAME = 'founding-servers';
const CACHE_MS = 60 * 1000;
const EMBED_TITLE = 'Founding 100';
const SNOWFLAKE = /^\d{17,20}$/;

export type FoundingRow = { counter_key: string; counter_value: number | string };
export type FoundingStatus = {
  total: number;
  taken: number;
  left: number;
  updatedAt: string;
  available: boolean;
};

export function isSnowflake(value: string): boolean {
  return SNOWFLAKE.test(value.trim());
}

export function foundingKey(guildId: string): string {
  return FOUNDING_KEY_PREFIX + guildId;
}

export function guildIdFromKey(key: string): string | null {
  if (!key.startsWith(FOUNDING_KEY_PREFIX)) return null;
  const id = key.slice(FOUNDING_KEY_PREFIX.length);
  return isSnowflake(id) ? id : null;
}

export function computeStatus(
  taken: number,
  now: Date = new Date(),
  available = true,
): FoundingStatus {
  const safe = Math.max(0, Math.min(FOUNDING_TOTAL, Math.floor(taken)));
  return {
    total: FOUNDING_TOTAL,
    taken: safe,
    left: FOUNDING_TOTAL - safe,
    updatedAt: now.toISOString(),
    available,
  };
}

type Fetcher = typeof fetch;

async function db(path: string, init: RequestInit = {}, fetcher: Fetcher = fetch) {
  const base = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Supabase is not configured');
  const response = await fetcher(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    ...init,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok) throw new Error('Founding storage request failed (' + response.status + ')');
  const body = await response.text();
  return body ? JSON.parse(body) : null;
}

export async function listFounding(
  fetcher: Fetcher = fetch,
): Promise<{ guildId: string; grantedAt: number }[]> {
  const rows = ((await db(
    'community_counters?counter_key=like.' +
      encodeURIComponent(FOUNDING_KEY_PREFIX + '*') +
      '&select=counter_key,counter_value&order=counter_value.asc',
    {},
    fetcher,
  )) ?? []) as FoundingRow[];
  return rows
    .map((row) => ({
      guildId: guildIdFromKey(row.counter_key),
      grantedAt: Number(row.counter_value),
    }))
    .filter((row): row is { guildId: string; grantedAt: number } => row.guildId !== null);
}

let cached: { status: FoundingStatus; expiresAt: number } | null = null;

export function resetFoundingCache() {
  cached = null;
}

/** Public counter. Never throws: on a storage error it reports available=false. */
export async function getFoundingStatus(fetcher: Fetcher = fetch): Promise<FoundingStatus> {
  const now = Date.now();
  if (cached && cached.expiresAt > now) return cached.status;
  let status: FoundingStatus;
  try {
    status = computeStatus((await listFounding(fetcher)).length);
  } catch (error) {
    console.warn('Founding counter unavailable:', error);
    return computeStatus(0, new Date(), false);
  }
  cached = { status, expiresAt: now + CACHE_MS };
  return status;
}

export type GrantResult = 'granted' | 'already' | 'full';

export async function grantFounding(
  guildId: string,
  fetcher: Fetcher = fetch,
): Promise<GrantResult> {
  const current = await listFounding(fetcher);
  if (current.some((row) => row.guildId === guildId)) return 'already';
  if (current.length >= FOUNDING_TOTAL) return 'full';
  await db(
    'community_counters?on_conflict=counter_key',
    {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({
        counter_key: foundingKey(guildId),
        counter_value: Math.floor(Date.now() / 1000),
      }),
    },
    fetcher,
  );
  resetFoundingCache();
  return 'granted';
}

export async function revokeFounding(guildId: string, fetcher: Fetcher = fetch): Promise<boolean> {
  const removed = (await db(
    'community_counters?counter_key=eq.' + encodeURIComponent(foundingKey(guildId)),
    { method: 'DELETE', headers: { Prefer: 'return=representation' } },
    fetcher,
  )) as FoundingRow[] | null;
  resetFoundingCache();
  return Array.isArray(removed) && removed.length > 0;
}

export const foundingGuildCommand = new SlashCommandBuilder()
  .setName('founding')
  .setDescription('Owner only: manage Founding 100 servers')
  .addSubcommand((s) =>
    s
      .setName('grant')
      .setDescription('Mark a server as a Founding Server')
      .addStringOption((o) =>
        o.setName('guild_id').setDescription('Server ID').setRequired(true).setMaxLength(20),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('revoke')
      .setDescription('Remove Founding status from a server')
      .addStringOption((o) =>
        o.setName('guild_id').setDescription('Server ID').setRequired(true).setMaxLength(20),
      ),
  )
  .addSubcommand((s) => s.setName('list').setDescription('List Founding Servers and spots left'))
  .addSubcommand((s) =>
    s.setName('refresh').setDescription('Refresh the counter post in #founding-servers'),
  );

export async function registerFoundingCommand(client: Client): Promise<void> {
  const guild = await client.guilds.fetch(readAnnouncerConfig().guildId).catch(() => null);
  if (!guild) return;
  await guild.commands.create(foundingGuildCommand.toJSON());
}

export function buildFoundingEmbed(status: FoundingStatus): EmbedBuilder {
  const bar = Math.round((status.taken / status.total) * 20);
  return new EmbedBuilder()
    .setTitle(EMBED_TITLE)
    .setColor(0x00e5ff)
    .setDescription(
      [
        ...(status.taken >= FOUNDING_COUNTER_MIN_TAKEN
          ? [
              emoji('shieldOk') +
                ' **' +
                status.left +
                '/' +
                status.total +
                ' spots left**  `' +
                '█'.repeat(bar) +
                '░'.repeat(20 - bar) +
                '`',
              '',
            ]
          : []),
        'The first 100 servers that run Hexguard and help shape it.',
        '',
        emoji('ok') + ' Free Premium for 1 year when paid tiers launch',
        emoji('verified') + ' "Founding Server" badge',
        emoji('key') + ' A vote on upcoming features',
        '',
        'Hexguard stays free and open source. Premium will only add extras on top.',
        'Spots are real: each one is a server running Hexguard. There is no deadline.',
        '',
        'How to join: open a ticket in #🛟┃support or see https://hexguard.pages.dev/founding',
      ].join('\n'),
    )
    .setFooter({ text: 'Hexguard · Founding 100' })
    .setTimestamp(new Date(status.updatedAt));
}

async function foundingChannel(client: Client): Promise<TextBasedChannel | null> {
  const guild = await client.guilds.fetch(readAnnouncerConfig().guildId).catch(() => null);
  if (!guild) return null;
  const id = process.env.FOUNDING_CHANNEL_ID;
  const channels = await guild.channels.fetch().catch(() => null);
  const channel = id
    ? channels?.get(id)
    : channels?.find((c) => !!c && c.name.includes(DEFAULT_FOUNDING_CHANNEL_NAME));
  return channel && channel.isTextBased() ? (channel as TextBasedChannel) : null;
}

/** Edits Hexguard's own counter post in #founding-servers, or posts it once. */
export async function refreshFoundingPost(client: Client): Promise<boolean> {
  const channel = await foundingChannel(client);
  if (!channel || !('send' in channel)) return false;
  const embed = buildFoundingEmbed(await getFoundingStatus());
  const recent = await channel.messages.fetch({ limit: 20 }).catch(() => null);
  const own = recent?.find(
    (m) => m.author.id === client.user?.id && m.embeds[0]?.title === EMBED_TITLE,
  );
  if (own) await own.edit({ embeds: [embed] });
  else await channel.send({ embeds: [embed] });
  return true;
}

export async function handleFoundingCommand(i: ChatInputCommandInteraction): Promise<void> {
  if (!(await isAppOwner(i.client, i.user.id))) {
    await i.reply({
      content: 'Only the Hexguard owner can use this.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const sub = i.options.getSubcommand();
  try {
    if (sub === 'list') {
      const rows = await listFounding();
      const lines = await Promise.all(
        rows.map(async (row, index) => {
          const guild = await i.client.guilds.fetch(row.guildId).catch(() => null);
          return (
            index +
            1 +
            '. ' +
            (guild?.name ?? 'Unknown server') +
            ' `' +
            row.guildId +
            '` <t:' +
            row.grantedAt +
            ':d>'
          );
        }),
      );
      await i.editReply(
        emoji('info') +
          ' **' +
          (FOUNDING_TOTAL - rows.length) +
          '/' +
          FOUNDING_TOTAL +
          ' spots left**\n' +
          (lines.join('\n').slice(0, 1800) || 'No Founding Servers yet.'),
      );
      return;
    }
    if (sub === 'refresh') {
      resetFoundingCache();
      const ok = await refreshFoundingPost(i.client);
      await i.editReply(
        ok
          ? emoji('ok') + ' Counter post refreshed.'
          : emoji('warning') + ' #founding-servers not found.',
      );
      return;
    }
    const guildId = i.options.getString('guild_id', true).trim();
    if (!isSnowflake(guildId)) {
      await i.editReply(emoji('no') + ' That is not a valid server ID.');
      return;
    }
    if (sub === 'grant') {
      if (!i.client.guilds.cache.has(guildId)) {
        await i.editReply(
          emoji('no') + ' Hexguard is not in that server, so it cannot be a Founding Server.',
        );
        return;
      }
      const result = await grantFounding(guildId);
      await i.editReply(
        result === 'granted'
          ? emoji('ok') + ' Founding status granted.'
          : result === 'already'
            ? emoji('info') + ' That server is already a Founding Server.'
            : emoji('warning') + ' All ' + FOUNDING_TOTAL + ' spots are taken.',
      );
    } else {
      const removed = await revokeFounding(guildId);
      await i.editReply(
        removed
          ? emoji('ok') + ' Founding status removed.'
          : emoji('info') + ' That server was not a Founding Server.',
      );
    }
    await refreshFoundingPost(i.client).catch((error) =>
      console.warn('Founding counter post could not be refreshed:', error),
    );
  } catch (error) {
    console.error('Founding command failed:', error);
    await i.editReply(emoji('no') + ' Could not reach founding storage. Try again later.');
  }
}
