import {
  ChannelType,
  OverwriteType,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
} from 'discord.js';
import { MAX_STORED_SNAPSHOT_BYTES, storedSnapshotByteSize } from './snapshot-codec.js';
import {
  createGuildSnapshot,
  getGuildSnapshotSettings,
  listGuildSnapshots,
  setGuildSnapshotEnabled,
  SNAPSHOT_RETENTION_COUNT,
} from './dashboard-api.js';

export { SNAPSHOT_RETENTION_COUNT };
export const MAX_SNAPSHOT_BYTES = MAX_STORED_SNAPSHOT_BYTES;

export class SnapshotTooLargeError extends Error {
  constructor(
    readonly byteSize: number,
    readonly limit: number,
  ) {
    super('Snapshot exceeds the configured size limit.');
    this.name = 'SnapshotTooLargeError';
  }
}

export function formatSnapshotTooLargeError(error: SnapshotTooLargeError, locale: string) {
  const spanish = locale.toLowerCase().startsWith('es');
  const size = Math.ceil(error.byteSize / 1024);
  const limit = error.limit / 1024;
  return spanish
    ? 'El snapshot ocupa ' +
        size +
        ' KiB; el límite por snapshot es ' +
        limit +
        ' KiB. No se ha guardado una captura parcial.'
    : 'The snapshot is ' +
        size +
        ' KiB; the per-snapshot limit is ' +
        limit +
        ' KiB. No partial snapshot was saved.';
}
export const DAILY_SNAPSHOT_INTERVAL_MS = 24 * 60 * 60 * 1000;

type SnapshotRole = {
  id: string;
  name: string;
  color: number;
  permissions: string;
  position: number;
  hoist: boolean;
  mentionable: boolean;
  /** Integration/bot roles are owned by Discord and must never be recreated as plain roles. */
  managed?: boolean;
};
type SnapshotOverwrite = { id: string; type: number; allow: string; deny: string };
type SnapshotChannel = {
  id: string;
  name: string;
  type: number;
  position: number;
  parent_id: string | null;
  topic: string | null;
  slowmode: number;
  nsfw: boolean;
  /** Voice and stage channels only. Absent in older snapshots. */
  bitrate?: number;
  user_limit?: number;
  /** Forum and media channels only. */
  tags?: SnapshotForumTag[];
  overwrites: SnapshotOverwrite[];
};
export type SnapshotForumTag = {
  name: string;
  moderated: boolean;
  emoji_id: string | null;
  emoji_name: string | null;
};
export type GuildStructureSnapshot = {
  schema_version: 1;
  captured_at: string;
  roles: SnapshotRole[];
  channels: SnapshotChannel[];
  settings: {
    name?: string;
    verification_level: number;
    default_message_notifications: number;
    explicit_content_filter: number;
    mfa_level: number;
    preferred_locale: string;
    afk_timeout: number;
    afk_channel_id: string | null;
    system_channel_id: string | null;
    rules_channel_id: string | null;
    public_updates_channel_id: string | null;
    safety_alerts_channel_id: string | null;
    nsfw_level: number;
    premium_tier: number;
    features: string[];
  };
};

/** Discord renders <t:…> in each viewer's own timezone. */
export function discordTime(iso: string) {
  return '<t:' + Math.floor(Date.parse(iso) / 1000) + ':f>';
}

/** `/snapshot list` text: numbers, incident marks, and the no-number restore default. */
export function formatSnapshotList(
  snapshots: { created_at: string; byte_size: number; origin?: string | null }[],
  spanish: boolean,
) {
  const header = spanish
    ? 'Sin número, /snapshot restore usa el último snapshot que no sea de incidente.'
    : 'With no number, /snapshot restore uses the latest non-incident snapshot.';
  const lines = snapshots.map(
    (snapshot, index) =>
      index +
      1 +
      '. ' +
      discordTime(snapshot.created_at) +
      ' · ' +
      Math.ceil(snapshot.byte_size / 1024) +
      ' KiB' +
      (snapshot.origin === 'incident'
        ? spanish
          ? ' · incidente (estado dañado)'
          : ' · auto (incident, after damage)'
        : ''),
  );
  return header + '\n' + lines.join('\n');
}

export function isRoleOverwrite(type: number) {
  return type === OverwriteType.Role;
}

export function snapshotByteSize(snapshot: unknown) {
  return storedSnapshotByteSize(snapshot as object);
}

/** Incident snapshots show the damaged server, so they never count as the daily backup. */
export function latestCleanSnapshot<T extends { origin?: string | null }>(snapshots: T[]) {
  return snapshots.find((snapshot) => snapshot.origin !== 'incident');
}

export function isDailySnapshotDue(latestCreatedAt: string | null, now = Date.now()): boolean {
  if (!latestCreatedAt) return true;
  const timestamp = Date.parse(latestCreatedAt);
  return !Number.isFinite(timestamp) || now - timestamp >= DAILY_SNAPSHOT_INTERVAL_MS;
}

export async function captureGuildStructure(guild: Guild): Promise<GuildStructureSnapshot> {
  const [roles, channels] = await Promise.all([guild.roles.fetch(), guild.channels.fetch()]);
  const roleList: SnapshotRole[] = [...roles.values()]
    .map((role) => ({
      id: role.id,
      name: role.name,
      color: role.color,
      permissions: role.permissions.bitfield.toString(),
      position: role.position,
      hoist: role.hoist,
      mentionable: role.mentionable,
      managed: role.managed,
    }))
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));

  const channelList: SnapshotChannel[] = [...channels.values()]
    .filter((channel): channel is NonNullable<typeof channel> => Boolean(channel))
    .filter((channel) => !channel.isThread())
    .filter((channel) =>
      [
        ChannelType.GuildCategory,
        ChannelType.GuildText,
        ChannelType.GuildAnnouncement,
        ChannelType.GuildVoice,
        ChannelType.GuildStageVoice,
        ChannelType.GuildForum,
        ChannelType.GuildMedia,
      ].includes(channel.type),
    )
    .map((channel) => ({
      id: channel.id,
      name: channel.name,
      type: channel.type,
      position: channel.position,
      parent_id: channel.parentId,
      topic: 'topic' in channel && typeof channel.topic === 'string' ? channel.topic : null,
      slowmode:
        'rateLimitPerUser' in channel && typeof channel.rateLimitPerUser === 'number'
          ? channel.rateLimitPerUser
          : 0,
      nsfw: 'nsfw' in channel && typeof channel.nsfw === 'boolean' ? channel.nsfw : false,
      ...('bitrate' in channel && typeof channel.bitrate === 'number'
        ? { bitrate: channel.bitrate, user_limit: channel.userLimit ?? 0 }
        : {}),
      ...('availableTags' in channel && channel.availableTags?.length
        ? {
            tags: channel.availableTags.map((tag) => ({
              name: tag.name,
              moderated: tag.moderated,
              emoji_id: tag.emoji?.id ?? null,
              emoji_name: tag.emoji?.name ?? null,
            })),
          }
        : {}),
      overwrites: [...channel.permissionOverwrites.cache.values()]
        .filter((overwrite) => isRoleOverwrite(overwrite.type))
        .map((overwrite) => ({
          id: overwrite.id,
          type: overwrite.type,
          allow: overwrite.allow.bitfield.toString(),
          deny: overwrite.deny.bitfield.toString(),
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    }))
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));

  return {
    schema_version: 1,
    captured_at: new Date().toISOString(),
    roles: roleList,
    channels: channelList,
    settings: {
      name: guild.name,
      verification_level: guild.verificationLevel,
      default_message_notifications: guild.defaultMessageNotifications,
      explicit_content_filter: guild.explicitContentFilter,
      mfa_level: guild.mfaLevel,
      preferred_locale: guild.preferredLocale,
      afk_timeout: guild.afkTimeout,
      afk_channel_id: guild.afkChannelId,
      system_channel_id: guild.systemChannelId,
      rules_channel_id: guild.rulesChannelId,
      public_updates_channel_id: guild.publicUpdatesChannelId,
      safety_alerts_channel_id: guild.safetyAlertsChannelId,
      nsfw_level: guild.nsfwLevel,
      premium_tier: guild.premiumTier,
      features: [...guild.features].sort(),
    },
  };
}

export async function saveSnapshot(guild: Guild) {
  const snapshot = await captureGuildStructure(guild);
  const byteSize = snapshotByteSize(snapshot);
  if (byteSize > MAX_SNAPSHOT_BYTES) {
    throw new SnapshotTooLargeError(byteSize, MAX_SNAPSHOT_BYTES);
  }
  return createGuildSnapshot(guild.id, snapshot, byteSize);
}

export async function handleSnapshotCommand(i: ChatInputCommandInteraction) {
  if (!i.guild) return;
  const subcommand = i.options.getSubcommand();
  const guild = i.guild;
  const spanish = i.locale.toLowerCase().startsWith('es');
  if (subcommand === 'enable') {
    await setGuildSnapshotEnabled(guild.id, true, i.user.id);
    try {
      const saved = await saveSnapshot(guild);
      await i.editReply(
        spanish
          ? 'Snapshots diarios activados. Primera captura guardada (' +
              Math.ceil(saved.byte_size / 1024) +
              ' KiB). Se conservarán como máximo 7.'
          : 'Daily snapshots enabled. First capture saved (' +
              Math.ceil(saved.byte_size / 1024) +
              ' KiB). At most 7 will be retained.',
      );
    } catch (error) {
      await setGuildSnapshotEnabled(guild.id, false, i.user.id);
      if (error instanceof SnapshotTooLargeError) {
        await i.editReply(formatSnapshotTooLargeError(error, i.locale));
        return;
      }
      throw error;
    }
    return;
  }
  if (subcommand === 'disable') {
    await setGuildSnapshotEnabled(guild.id, false, i.user.id);
    await i.editReply(
      spanish
        ? 'Snapshots diarios desactivados. Las capturas existentes se conservan hasta su borrado.'
        : 'Daily snapshots disabled. Existing snapshots are kept until deleted.',
    );
    return;
  }
  if (subcommand === 'now') {
    let saved: Awaited<ReturnType<typeof saveSnapshot>>;
    try {
      saved = await saveSnapshot(guild);
    } catch (error) {
      if (!(error instanceof SnapshotTooLargeError)) throw error;
      await i.editReply(formatSnapshotTooLargeError(error, i.locale));
      return;
    }
    await i.editReply(
      spanish
        ? 'Snapshot guardado: ' +
            discordTime(saved.created_at) +
            ' · ' +
            Math.ceil(saved.byte_size / 1024) +
            ' KiB · máximo 7 capturas.'
        : 'Snapshot saved: ' +
            discordTime(saved.created_at) +
            ' · ' +
            Math.ceil(saved.byte_size / 1024) +
            ' KiB · 7-snapshot limit.',
    );
    return;
  }
  if (subcommand === 'export') {
    const { handleSnapshotExport } = await import('./new-commands.js');
    await handleSnapshotExport(i);
    return;
  }
  if (subcommand === 'restore') {
    const { handleSnapshotRestoreCommand } = await import('./snapshot-restore.js');
    await handleSnapshotRestoreCommand(i);
    return;
  }
  if (subcommand === 'list') {
    const snapshots = await listGuildSnapshots(guild.id);
    if (!snapshots.length) {
      await i.editReply(spanish ? 'Todavía no hay snapshots.' : 'No snapshots yet.');
      return;
    }
    await i.editReply(formatSnapshotList(snapshots, spanish));
    return;
  }
  const [settings, snapshots] = await Promise.all([
    getGuildSnapshotSettings(guild.id),
    listGuildSnapshots(guild.id),
  ]);
  const latest = snapshots[0];
  await i.editReply(
    (spanish ? '**Snapshots diarios:** ' : '**Daily snapshots:** ') +
      (settings?.enabled ? (spanish ? 'ACTIVADOS' : 'ON') : spanish ? 'DESACTIVADOS' : 'OFF') +
      '\n' +
      (spanish ? 'Capturas guardadas: ' : 'Stored snapshots: ') +
      snapshots.length +
      '/' +
      SNAPSHOT_RETENTION_COUNT +
      '\n' +
      (spanish ? 'Última captura: ' : 'Latest snapshot: ') +
      (latest ? discordTime(latest.created_at) : spanish ? 'ninguna' : 'none') +
      '\n' +
      (spanish ? 'Límite por captura: ' : 'Per-snapshot limit: ') +
      MAX_SNAPSHOT_BYTES / 1024 +
      ' KiB.',
  );
}

export async function maintainDailySnapshots(client: Client) {
  for (const guild of client.guilds.cache.values()) {
    try {
      const settings = await getGuildSnapshotSettings(guild.id);
      if (!settings?.enabled) continue;
      const snapshots = await listGuildSnapshots(guild.id);
      if (!isDailySnapshotDue(latestCleanSnapshot(snapshots)?.created_at ?? null)) continue;
      await saveSnapshot(guild);
    } catch (error) {
      console.error('Daily structure snapshot failed for guild ' + guild.id + ':', error);
    }
  }
}
