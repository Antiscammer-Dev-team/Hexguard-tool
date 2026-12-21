import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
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
 * Storage: table `founding_guilds` (service_role only, RLS on), one row per server with the
 * owner ID and claim time (supabase/founding-claims.sql). Server owners claim with /founding-claim;
 * the Hexguard owner can still grant or revoke. Rows are deleted with the rest of a server's data.
 */
export const FOUNDING_TOTAL = 100;
/** The public counter stays hidden until this many spots are taken (a visible 0/100 reads as empty). */
export const FOUNDING_COUNTER_MIN_TAKEN = 10;
export const DEFAULT_FOUNDING_CHANNEL_NAME = 'founding-servers';
const CACHE_MS = 60 * 1000;
const EMBED_TITLE = 'Founding 100';
const SNOWFLAKE = /^\d{17,20}$/;

export type FoundingRow = { guild_id: string; owner_id?: string | null; claimed_at: string };
export type FoundingSource = 'claim' | 'grant';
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
    signal: AbortSignal.timeout(10_000),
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
    'founding_guilds?select=guild_id,claimed_at&order=claimed_at.asc',
    {},
    fetcher,
  )) ?? []) as FoundingRow[];
  return rows
    .filter((row) => isSnowflake(row.guild_id))
    .map((row) => ({
      guildId: row.guild_id,
      grantedAt: Math.floor((Date.parse(row.claimed_at) || 0) / 1000),
    }));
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
  ownerId: string | null = null,
  source: FoundingSource = 'grant',
): Promise<GrantResult> {
  const current = await listFounding(fetcher);
  if (current.some((row) => row.guildId === guildId)) return 'already';
  if (current.length >= FOUNDING_TOTAL) return 'full';
  const inserted = (await db(
    'founding_guilds?on_conflict=guild_id',
    {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=representation' },
      body: JSON.stringify({ guild_id: guildId, owner_id: ownerId, source }),
    },
    fetcher,
  )) as FoundingRow[] | null;
  resetFoundingCache();
  // A concurrent claim for the same server wins the primary key; this one is then a duplicate.
  return Array.isArray(inserted) && inserted.length === 0 ? 'already' : 'granted';
}

export async function revokeFounding(guildId: string, fetcher: Fetcher = fetch): Promise<boolean> {
  const removed = (await db(
    'founding_guilds?guild_id=eq.' + encodeURIComponent(guildId),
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
        'How to join: the server owner runs /founding-claim in their server. Details: https://hexguard.pages.dev/founding',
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

/** What a Founding Server gets: only what hexguard.pages.dev/founding lists. */
export function foundingPerks(es: boolean): string[] {
  return es
    ? [
        'Insignia de "Founding Server"',
        'Un voto en las próximas funciones',
        'Premium gratis 1 año cuando lleguen los planes de pago',
      ]
    : [
        '"Founding Server" badge',
        'A vote on upcoming features',
        'Free Premium for 1 year when paid tiers launch',
      ];
}

export type ClaimResult = GrantResult | 'not-owner' | 'unavailable';

/** /founding-claim: the server owner claims a spot for this server, once. */
export async function claimFounding(
  guild: { id: string; ownerId: string },
  userId: string,
  fetcher: Fetcher = fetch,
): Promise<ClaimResult> {
  if (userId !== guild.ownerId) return 'not-owner';
  try {
    return await grantFounding(guild.id, fetcher, userId, 'claim');
  } catch (error) {
    console.warn('Founding claim failed for ' + guild.id + ':', error);
    return 'unavailable';
  }
}

export async function handleFoundingClaimCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'founding-claim' || !i.guild) return false;
  const es = i.locale.toLowerCase().startsWith('es');
  if (i.user.id !== i.guild.ownerId) {
    const content = es
      ? emoji('no') + ' Solo el dueño del servidor puede reclamar la plaza.'
      : emoji('no') + ' Only the server owner can claim a spot.';
    if (i.deferred || i.replied) await i.editReply({ content });
    else await i.reply({ content, flags: MessageFlags.Ephemeral });
    return true;
  }

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('founding-claim:confirm')
      .setLabel(es ? 'Confirmar' : 'Confirm')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('founding-claim:cancel')
      .setLabel(es ? 'Cancelar' : 'Cancel')
      .setStyle(ButtonStyle.Secondary),
  );
  const embed = new EmbedBuilder()
    .setColor(0x00e5ff)
    .setTitle('Founding 100')
    .setDescription(
      es
        ? '**¿Quieres reclamar una plaza para este servidor?**\n\n' +
            foundingPerks(true)
              .map((perk) => '• ' + perk)
              .join('\n') +
            '\n\nSolo se guardará la plaza si pulsas **Confirmar**. Esta confirmación caduca en 60 segundos.'
        : '**Claim a Founding 100 spot for this server?**\n\n' +
            foundingPerks(false)
              .map((perk) => '• ' + perk)
              .join('\n') +
            '\n\nThe spot is only claimed if you press **Confirm**. This confirmation expires in 60 seconds.',
    );
  const payload = { embeds: [embed], components: [row] };
  const message =
    i.deferred || i.replied
      ? await i.editReply(payload)
      : await i.reply({ ...payload, flags: MessageFlags.Ephemeral, fetchReply: true });
  const collector = message.createMessageComponentCollector({ time: 60_000 });

  collector.on('collect', async (button) => {
    if (button.user.id !== i.guild!.ownerId) {
      await button.reply({
        content: es
          ? 'Solo el dueño del servidor puede confirmar esta acción.'
          : 'Only the server owner can confirm this action.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (button.customId === 'founding-claim:cancel') {
      await button.update({
        content: es
          ? 'Reclamación cancelada. No se ha reservado ninguna plaza.'
          : 'Claim cancelled. No spot was reserved.',
        embeds: [],
        components: [],
      });
      collector.stop('cancelled');
      return;
    }
    if (button.customId !== 'founding-claim:confirm') return;
    await button.deferUpdate();
    const result = await claimFounding(i.guild!, i.user.id);
    const perks = foundingPerks(es)
      .map((perk) => '• ' + perk)
      .join('\n');
    const text: Record<ClaimResult, string> = es
      ? {
          granted:
            emoji('ok') +
            ' **' +
            i.guild!.name +
            ' ya es un Founding Server.** Gracias por ayudar a dar forma a Hexguard.\n' +
            perks +
            '\nHexguard sigue siendo gratis y de código abierto.',
          already:
            emoji('info') + ' Este servidor ya es un Founding Server. Solo se reclama una vez.',
          full: emoji('warning') + ' Las ' + FOUNDING_TOTAL + ' plazas están ocupadas.',
          'not-owner': emoji('no') + ' Solo el dueño del servidor puede reclamar la plaza.',
          unavailable: emoji('warning') + ' No se pudo guardar ahora. Prueba en un rato.',
        }
      : {
          granted:
            emoji('ok') +
            ' **' +
            i.guild!.name +
            ' is now a Founding Server.** Thanks for helping shape Hexguard.\n' +
            perks +
            '\nHexguard stays free and open source.',
          already:
            emoji('info') + ' This server is already a Founding Server. It can claim only once.',
          full: emoji('warning') + ' All ' + FOUNDING_TOTAL + ' spots are taken.',
          'not-owner': emoji('no') + ' Only the server owner can claim a spot.',
          unavailable: emoji('warning') + ' Could not save it right now. Try again later.',
        };
    await button.editReply({
      content: text[result],
      embeds: [],
      components: [],
      allowedMentions: { parse: [] },
    });
    collector.stop('completed');
    if (result === 'granted')
      await refreshFoundingPost(i.client).catch((error) =>
        console.warn('Founding counter post could not be refreshed:', error),
      );
  });

  collector.on('end', (_collected, reason) => {
    if (reason === 'time') {
      const disabled = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId('founding-claim:confirm')
          .setLabel(es ? 'Confirmar' : 'Confirm')
          .setStyle(ButtonStyle.Success)
          .setDisabled(true),
        new ButtonBuilder()
          .setCustomId('founding-claim:cancel')
          .setLabel(es ? 'Cancelar' : 'Cancel')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true),
      );
      void message
        .edit({
          content: es
            ? 'La confirmación ha caducado. No se ha reservado ninguna plaza.'
            : 'Confirmation expired. No spot was reserved.',
          embeds: [],
          components: [disabled],
        })
        .catch(() => undefined);
    }
  });
  return true;
}
