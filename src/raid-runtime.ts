import {
  ANNOUNCE_MODE_MULTIPLIER,
  DEFAULT_CLUSTER_OPTIONS,
  JoinClusterTracker,
  effectiveJoinThreshold,
  findJoinClusters,
  parseDurationMinutes,
  setAnnounceMode,
} from './join-clusters.js';
import { isPanicLevel, panicPolicy, type PanicPolicy } from './panic-tiers.js';
import { isInvitePaused, pauseInvites, resumeInvites } from './invite-pause.js';
import { formatSecurityTactic, type SecurityTactic } from './tactics.js';
import {
  ChannelType,
  EmbedBuilder,
  Events,
  PermissionFlagsBits,
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  type ButtonInteraction,
} from 'discord.js';
import {
  accountAgeDays,
  DEFAULT_RAID_SETTINGS,
  isBelowMinimumAccountAge,
  isLockdownExpired,
  isRaidThresholdReached,
  RaidJoinWindow,
  type RaidSettings,
  NewAccountAlertBatch,
  mutateWithRollback,
  persistSnapshotsBeforeMutation,
} from './raid.js';
import {
  getActiveRaidLockdown,
  getRaidSettings,
  markRaidLockdownRestored,
  recordRaidEvent,
  saveRaidLockdown,
  saveRaidSettings,
  type RaidLockdownRecord,
  type RaidOverwriteSnapshot,
} from './raid-store.js';
import { recordDashboardChange } from './dashboard-api.js';
import { emoji } from './emojis.js';
import { replyOk, replyWarn } from './reply.js';
const LOCKDOWN_MS = 30 * 60 * 1000,
  NEW_ACCOUNT_TIMEOUT_MS = 10 * 60 * 1000;
const clusterTracker = new JoinClusterTracker(),
  clusterAlerted = new Map<string, number>();
const joinWindow = new RaidJoinWindow(),
  alertCooldowns = new Map<string, number>(),
  unlockTimers = new Map<string, ReturnType<typeof setTimeout>>(),
  newAccountAlertBatches = new Map<
    string,
    { batch: NewAccountAlertBatch; timer: ReturnType<typeof setTimeout> }
  >();
const LOCKDOWN_CHANNEL_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.SendMessages,
];

/** Hexguard can only change an overwrite in channels it can see and manage (else Discord says Missing Access). */
export function canLockChannel(
  permissions: { has(permission: bigint): boolean } | null | undefined,
): boolean {
  return Boolean(permissions && LOCKDOWN_CHANNEL_PERMISSIONS.every((p) => permissions.has(p)));
}

export function describeDiscordError(error: unknown): string {
  const e = error as { code?: number | string; status?: number; message?: string };
  return (
    (e?.code !== undefined ? 'code ' + e.code + ': ' : '') +
    (e?.message ?? String(error)) +
    (e?.status ? ' (HTTP ' + e.status + ')' : '')
  );
}

function writable(channel: GuildBasedChannel) {
  return (
    channel.type === ChannelType.GuildText ||
    channel.type === ChannelType.GuildAnnouncement ||
    channel.type === ChannelType.GuildForum
  );
}
/** The channel raid/lockdown logs go to (kept writable during lockdowns). */
export async function raidLogChannelId(guild: Guild) {
  return (await getRaidSettings(guild.id)).logChannelId ?? guild.systemChannelId ?? null;
}

export async function postRaidLog(
  guild: Guild,
  title: string,
  description: string,
  color?: number,
) {
  return sendLog(guild, await getRaidSettings(guild.id), title, description, color).catch(
    () => false,
  );
}

async function sendLog(
  guild: Guild,
  settings: RaidSettings,
  title: string,
  description: string,
  color = 0xe67e22,
  tactic?: SecurityTactic,
  components: ActionRowBuilder<ButtonBuilder>[] = [],
) {
  const id = settings.logChannelId ?? guild.systemChannelId;
  const channel = id ? await guild.channels.fetch(id).catch(() => null) : null;
  if (!channel || !channel.isTextBased() || !('send' in channel)) {
    console.warn('Raid log channel unavailable for guild ' + guild.id);
    return false;
  }
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(description.slice(0, 3900))
    .setTimestamp();
  if (tactic) {
    embed.addFields({
      name: guild.preferredLocale.toLowerCase().startsWith('es') ? 'Táctica' : 'Tactic',
      value: formatSecurityTactic(
        tactic,
        guild.preferredLocale.toLowerCase().startsWith('es') ? 'es' : 'en',
      ),
      inline: true,
    });
  }
  try {
    await channel.send({
      embeds: [embed],
      components,
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    // Logging must never turn a successful action into a failure.
    console.warn('Raid log send failed for ' + guild.id + ': ' + describeDiscordError(error));
    return false;
  }
  return true;
}
function previousOverwriteOptions(
  snapshot: RaidOverwriteSnapshot,
): Partial<Record<keyof typeof PermissionFlagsBits, boolean | null>> {
  const options: Partial<Record<keyof typeof PermissionFlagsBits, boolean | null>> = {
    SendMessages: null,
  };
  for (const permission of new PermissionsBitField(BigInt(snapshot.allow)).toArray())
    options[permission] = true;
  for (const permission of new PermissionsBitField(BigInt(snapshot.deny)).toArray())
    options[permission] = false;
  return options;
}
async function safeRecordRaidEvent(
  guildId: string,
  eventType: string,
  details: Record<string, unknown>,
  actorId: string | null = null,
) {
  try {
    await recordRaidEvent(guildId, eventType, details, actorId);
  } catch (error) {
    console.error(
      'Could not persist Raid Mode event ' + eventType + ' for guild ' + guildId,
      error,
    );
  }
}
async function restoreSnapshots(
  guild: Guild,
  snapshots: RaidOverwriteSnapshot[],
  strict = false,
  reason = 'Hexguard Raid Mode: restore previous @everyone overwrite',
) {
  const failures: string[] = [];
  for (const snapshot of snapshots) {
    const channel = await guild.channels.fetch(snapshot.channelId).catch(() => null);
    if (!channel || !writable(channel)) {
      if (strict) failures.push(snapshot.channelId + ': channel unavailable');
      continue;
    }
    const current = channel.permissionOverwrites.cache.get(guild.roles.everyone.id);
    if (strict) {
      const allow = current?.allow.bitfield ?? 0n;
      const deny = current?.deny.bitfield ?? 0n;
      const currentAllow = allow.toString();
      const currentDeny = deny.toString();
      if (currentAllow === snapshot.allow && currentDeny === snapshot.deny) continue;
      const expectedAllow = (
        BigInt(snapshot.allow) & ~BigInt(PermissionFlagsBits.SendMessages)
      ).toString();
      const expectedDeny = (
        BigInt(snapshot.deny) | BigInt(PermissionFlagsBits.SendMessages)
      ).toString();
      if (currentAllow !== expectedAllow || currentDeny !== expectedDeny) {
        failures.push(snapshot.channelId + ': permissions changed after the playbook');
        continue;
      }
    }
    try {
      if (snapshot.existed) {
        await channel.permissionOverwrites.edit(
          guild.roles.everyone,
          previousOverwriteOptions(snapshot),
          { reason },
        );
      } else if (current) {
        await channel.permissionOverwrites.delete(guild.roles.everyone, reason);
      }
    } catch (error) {
      failures.push(
        snapshot.channelId + ': ' + (error instanceof Error ? error.message : 'unknown error'),
      );
    }
  }
  return failures;
}

export async function applyChannelLockdownSnapshots(
  guild: Guild,
  snapshots: RaidOverwriteSnapshot[],
  reason: string,
) {
  try {
    for (const snapshot of snapshots) {
      const channel = await guild.channels.fetch(snapshot.channelId).catch(() => null);
      if (!channel || !writable(channel)) {
        throw new Error('A channel in the lockdown snapshot is unavailable: ' + snapshot.channelId);
      }
      const current = channel.permissionOverwrites.cache.get(guild.roles.everyone.id);
      const allow = current?.allow.bitfield ?? 0n;
      const deny = current?.deny.bitfield ?? 0n;
      if (allow.toString() !== snapshot.allow || deny.toString() !== snapshot.deny) {
        throw new Error('Channel permissions changed after the preview: ' + snapshot.channelId);
      }
      try {
        await channel.permissionOverwrites.edit(
          guild.roles.everyone,
          { SendMessages: false },
          { reason },
        );
      } catch (error) {
        throw new Error(
          'Lockdown step failed on <#' + snapshot.channelId + '>: ' + describeDiscordError(error),
        );
      }
    }
  } catch (error) {
    const failures = await restoreSnapshots(guild, snapshots, true, reason + ': rollback');
    if (failures.length) {
      throw new Error(
        (error instanceof Error ? error.message : 'Lockdown failed') +
          '; partial rollback failed: ' +
          failures.join('; '),
      );
    }
    throw error;
  }
}

export async function restoreChannelLockdownSnapshots(
  guild: Guild,
  snapshots: RaidOverwriteSnapshot[],
  reason: string,
) {
  const failures = await restoreSnapshots(guild, snapshots, true, reason);
  if (failures.length) throw new Error('Lockdown restoration incomplete: ' + failures.join('; '));
}

async function restoreLockdown(guild: Guild, actor: string) {
  const record = await getActiveRaidLockdown(guild.id);
  if (!record) return false;
  const failures = await restoreSnapshots(guild, record.overwrites);
  if (!record.invitesWereDisabled) {
    try {
      await resumeInvites(guild);
    } catch (error) {
      failures.push('invites: ' + (error instanceof Error ? error.message : 'unknown error'));
    }
  }
  if (failures.length) throw new Error('Restoration incomplete: ' + failures.join('; '));
  await markRaidLockdownRestored(guild.id);
  const timer = unlockTimers.get(guild.id);
  if (timer) clearTimeout(timer);
  unlockTimers.delete(guild.id);
  await safeRecordRaidEvent(guild.id, 'lockdown.unlocked', {
    actor,
    restoredOverwrites: record.overwrites.length,
  });
  return true;
}
function scheduleUnlock(client: Client, record: RaidLockdownRecord) {
  const old = unlockTimers.get(record.guildId);
  if (old) clearTimeout(old);
  const timer = setTimeout(
    async () => {
      unlockTimers.delete(record.guildId);
      const guild = client.guilds.cache.get(record.guildId);
      if (!guild) return;
      try {
        const restored = await restoreLockdown(guild, 'automatic-expiry');
        if (restored) {
          const settings = await getRaidSettings(guild.id);
          await sendLog(
            guild,
            settings,
            'Hexguard · Raid lockdown lifted',
            'The lockdown expired. The exact previous @everyone overwrites and invite state were restored.',
            0x2ecc71,
          );
          await safeRecordRaidEvent(guild.id, 'lockdown.auto_unlocked', {
            expiresAt: record.expiresAt,
          });
        }
      } catch (error) {
        console.error('Raid auto-unlock failed for ' + guild.id, error);
      }
    },
    Math.max(0, Date.parse(record.expiresAt) - Date.now()),
  );
  timer.unref();
  unlockTimers.set(record.guildId, timer);
}
async function applyLockdown(guild: Guild, actorId: string, durationMs = LOCKDOWN_MS) {
  const existing = await getActiveRaidLockdown(guild.id);
  if (existing && !isLockdownExpired(existing.expiresAt)) return existing;
  if (existing) await restoreLockdown(guild, 'expired-before-relock');
  const bot = guild.members.me ?? (await guild.members.fetchMe());
  // Manage Server is optional: without it the channel lockdown still applies and the
  // invite pause is reported as skipped. Hexguard never requires Administrator.
  if (!bot.permissions.has(PermissionFlagsBits.ManageChannels))
    throw new Error('Hexguard needs Manage Channels to apply a reversible lockdown.');
  const channels = await guild.channels.fetch();
  // Keep the log channel writable for Hexguard: denying Send to @everyone there
  // would also block the bot's own lockdown log (Discord 50013).
  const keepOpen = new Set(
    [(await getRaidSettings(guild.id)).logChannelId ?? guild.systemChannelId].filter(
      (id): id is string => Boolean(id),
    ),
  );
  const invitesWereDisabled = await isInvitePaused(guild);
  const snapshots: RaidOverwriteSnapshot[] = [];
  const skippedChannelIds: string[] = [];
  for (const channel of channels.values()) {
    if (!channel || !writable(channel)) continue;
    if (keepOpen.has(channel.id)) continue;
    if (!canLockChannel(channel.permissionsFor(bot))) {
      skippedChannelIds.push(channel.id);
      continue;
    }
    const previous = channel.permissionOverwrites.cache.get(guild.roles.everyone.id);
    snapshots.push({
      channelId: channel.id,
      existed: Boolean(previous),
      allow: previous?.allow.bitfield.toString() ?? '0',
      deny: previous?.deny.bitfield.toString() ?? '0',
    });
  }
  let invitePauseError: string | null = null;
  const record: RaidLockdownRecord = {
    guildId: guild.id,
    expiresAt: new Date(Date.now() + durationMs).toISOString(),
    overwrites: snapshots,
    invitesWereDisabled,
    active: true,
    createdBy: actorId,
  };
  await persistSnapshotsBeforeMutation(
    () => saveRaidLockdown(record),
    () =>
      mutateWithRollback(
        async () => {
          await applyChannelLockdownSnapshots(
            guild,
            snapshots,
            'Hexguard: temporary ' + Math.round(durationMs / 60000) + '-minute lockdown',
          );
          if (!invitesWereDisabled) {
            try {
              await pauseInvites(guild, new Date(Date.now() + durationMs));
            } catch (error) {
              // Pausing invites is best-effort: channel lockdown still applies.
              invitePauseError = describeDiscordError(error);
              record.invitesWereDisabled = true; // nothing to restore for invites
              console.warn(
                'Raid lockdown: invite pause failed for ' + guild.id + ': ' + invitePauseError,
              );
            }
          }
        },
        async () => {
          const failures = await restoreSnapshots(guild, snapshots);
          if (!invitesWereDisabled)
            await resumeInvites(guild).catch((e) =>
              failures.push('invites: ' + (e instanceof Error ? e.message : 'unknown error')),
            );
          if (!failures.length) await markRaidLockdownRestored(guild.id);
          return failures;
        },
      ),
  );
  await safeRecordRaidEvent(
    guild.id,
    'lockdown.applied',
    {
      expiresAt: record.expiresAt,
      channels: snapshots.length,
      skippedChannels: skippedChannelIds.length,
      invitePauseError,
      invitesDisabledByHexguard: !invitesWereDisabled,
    },
    actorId,
  );
  if (invitePauseError) await saveRaidLockdown(record).catch(() => undefined);
  return { ...record, skippedChannelIds, invitePauseError };
}
function restoreOnStartup(client: Client, guild: Guild) {
  void getActiveRaidLockdown(guild.id)
    .then(async (record) => {
      if (!record) return;
      if (isLockdownExpired(record.expiresAt)) {
        const restored = await restoreLockdown(guild, 'startup-expiry');
        if (restored)
          await sendLog(
            guild,
            await getRaidSettings(guild.id),
            'Hexguard · Raid lockdown lifted',
            'An expired lockdown was restored after the bot restarted.',
            0x2ecc71,
          );
      } else scheduleUnlock(client, record);
    })
    .catch((error) => console.error('Raid startup recovery failed for ' + guild.id, error));
}
function bounded(value: number | null, fallback: number, min: number, max: number) {
  return value === null ? fallback : Math.min(max, Math.max(min, Math.trunc(value)));
}

/**
 * Tiered panic lockdown: applies the reversible lockdown with the level's auto-revert time.
 * Previous @everyone overwrites are snapshotted and restored exactly on expiry or /lockdown off.
 */
export async function applyPanicLockdown(
  client: Client,
  guild: Guild,
  policy: PanicPolicy,
  actorId: string,
) {
  if (policy.lockdown === 'none' || policy.revertMinutes <= 0) return null;
  const record = await applyLockdown(guild, actorId, policy.revertMinutes * 60_000);
  scheduleUnlock(client, record);
  await safeRecordRaidEvent(guild.id, 'panic.lockdown', {
    level: policy.level,
    revertMinutes: policy.revertMinutes,
    channels: record.overwrites.length,
  });
  return record;
}
export async function handleRaidCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'raid' && i.commandName !== 'lockdown') return false;
  const guild = i.guild;
  if (!guild) return true;
  const es = i.locale.toLowerCase().startsWith('es');
  try {
    if (i.commandName === 'raid') {
      const sub = i.options.getSubcommand(),
        current = await getRaidSettings(guild.id);
      if (sub === 'on') {
        const requested = i.options.getChannel('log_channel');
        const selectedLog =
          requested ??
          (current.logChannelId
            ? await guild.channels.fetch(current.logChannelId).catch(() => null)
            : guild.systemChannel);
        const log = selectedLog
          ? await guild.channels.fetch(selectedLog.id).catch(() => null)
          : null;
        if (
          !log ||
          (log.type !== ChannelType.GuildText && log.type !== ChannelType.GuildAnnouncement)
        ) {
          await i.editReply(
            es
              ? 'Selecciona un canal de texto para alertas o configura el canal del sistema.'
              : 'Select a text alert channel or configure the server system channel.',
          );
          return true;
        }
        const botMember = guild.members.me ?? (await guild.members.fetchMe());
        const logPermissions = log.permissionsFor(botMember);
        if (
          !logPermissions?.has([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.EmbedLinks,
          ])
        ) {
          await i.editReply(
            es
              ? 'Hexguard necesita Ver canal, Enviar mensajes e Insertar enlaces en el canal de alertas.'
              : 'Hexguard needs View Channel, Send Messages and Embed Links in the alert channel.',
          );
          return true;
        }
        const settings: RaidSettings = {
          ...current,
          enabled: true,
          joinThreshold: bounded(
            i.options.getInteger('join_threshold'),
            current.joinThreshold,
            2,
            50,
          ),
          windowSeconds: bounded(
            i.options.getInteger('window_seconds'),
            current.windowSeconds,
            5,
            60,
          ),
          minAccountAgeDays: bounded(
            i.options.getInteger('min_account_age_days'),
            current.minAccountAgeDays,
            0,
            365,
          ),
          autoLockdown: i.options.getBoolean('auto_lockdown') ?? current.autoLockdown,
          newAccountAction:
            (i.options.getString('new_account_action') as
              | RaidSettings['newAccountAction']
              | null) ?? current.newAccountAction,
          logChannelId: log.id,
        };
        await saveRaidSettings(guild.id, settings, i.user.id);
        await recordDashboardChange(
          guild.id,
          { id: i.user.id, username: i.user.username },
          'raid.enabled',
          'Raid Mode enabled',
          {
            logChannelId: settings.logChannelId,
            joinThreshold: settings.joinThreshold,
            windowSeconds: settings.windowSeconds,
          },
        );
        await sendLog(
          guild,
          settings,
          'Hexguard · Raid Mode enabled',
          'Monitoring enabled: ' +
            settings.joinThreshold +
            ' joins/' +
            settings.windowSeconds +
            ' s; minimum account age ' +
            settings.minAccountAgeDays +
            ' days. Default response is alerts only unless an action was explicitly selected.',
          0x2ecc71,
        );
        await safeRecordRaidEvent(
          guild.id,
          'raid.enabled',
          settings as unknown as Record<string, unknown>,
          i.user.id,
        );
        await i.editReply(
          es
            ? 'Raid Mode activado: ' +
                settings.joinThreshold +
                ' entradas/' +
                settings.windowSeconds +
                ' s; edad mínima ' +
                settings.minAccountAgeDays +
                ' días; registro <#' +
                log.id +
                '>.' +
                (settings.autoLockdown
                  ? ' Lockdown automático activado.'
                  : ' Solo alertas por defecto.')
            : 'Raid Mode enabled: ' +
                settings.joinThreshold +
                ' joins/' +
                settings.windowSeconds +
                ' s; minimum age ' +
                settings.minAccountAgeDays +
                ' days; log <#' +
                log.id +
                '>.' +
                (settings.autoLockdown
                  ? ' Automatic lockdown enabled.'
                  : ' Alerts only by default.'),
        );
        return true;
      }
      if (sub === 'config') {
        const settings: RaidSettings = {
          ...current,
          mentionRaidProtectionEnabled:
            i.options.getBoolean('mention_protection_enabled') ??
            current.mentionRaidProtectionEnabled,
          mentionTotalLimit: bounded(
            i.options.getInteger('mention_limit'),
            current.mentionTotalLimit,
            1,
            50,
          ),
          messageFloodEnabled:
            i.options.getBoolean('message_flood_enabled') ?? current.messageFloodEnabled,
          messageFloodThreshold: bounded(
            i.options.getInteger('message_threshold'),
            current.messageFloodThreshold,
            2,
            30,
          ),
          messageFloodWindowSeconds: bounded(
            i.options.getInteger('message_window'),
            current.messageFloodWindowSeconds,
            2,
            60,
          ),
          repeatedMessageThreshold: bounded(
            i.options.getInteger('repeat_threshold'),
            current.repeatedMessageThreshold,
            2,
            20,
          ),
          repeatedMessageWindowSeconds: bounded(
            i.options.getInteger('repeat_window'),
            current.repeatedMessageWindowSeconds,
            2,
            60,
          ),
          timeoutMinutes: bounded(
            i.options.getInteger('timeout_minutes'),
            current.timeoutMinutes,
            0,
            1440,
          ),
          webhookSpamThreshold: bounded(
            i.options.getInteger('webhook_threshold'),
            current.webhookSpamThreshold,
            2,
            30,
          ),
          webhookSpamWindowSeconds: bounded(
            i.options.getInteger('webhook_window'),
            current.webhookSpamWindowSeconds,
            2,
            60,
          ),
          webhookSpamAction:
            (i.options.getString('webhook_action') as RaidSettings['webhookSpamAction'] | null) ??
            current.webhookSpamAction,
        };
        await saveRaidSettings(guild.id, settings, i.user.id);
        await recordDashboardChange(
          guild.id,
          { id: i.user.id, username: i.user.username },
          'raid.message_protection.updated',
          'Raid message protection settings updated',
          settings as unknown as Record<string, unknown>,
        );
        await i.editReply(
          'Message protection saved: flood ' +
            (settings.messageFloodEnabled ? 'enabled' : 'disabled') +
            '; ' +
            settings.messageFloodThreshold +
            '/' +
            settings.messageFloodWindowSeconds +
            's; repeats ' +
            settings.repeatedMessageThreshold +
            '/' +
            settings.repeatedMessageWindowSeconds +
            's; timeout ' +
            settings.timeoutMinutes +
            'm; webhook action ' +
            settings.webhookSpamAction +
            '.',
        );
        return true;
      }
      if (sub === 'off') {
        await saveRaidSettings(guild.id, { ...current, enabled: false }, i.user.id);
        await recordDashboardChange(
          guild.id,
          { id: i.user.id, username: i.user.username },
          'raid.disabled',
          'Raid Mode disabled',
          {},
        );
        await sendLog(
          guild,
          current,
          'Hexguard · Raid Mode disabled',
          'Join monitoring has been disabled.',
          0x7289da,
        );
        await safeRecordRaidEvent(guild.id, 'raid.disabled', {}, i.user.id);
        await i.editReply(es ? 'Raid Mode desactivado.' : 'Raid Mode disabled.');
        return true;
      }
      const active = await getActiveRaidLockdown(guild.id);
      await i.editReply(
        '**Raid Mode status**\nEnabled: ' +
          current.enabled +
          '\nJoin threshold: ' +
          current.joinThreshold +
          ' / ' +
          current.windowSeconds +
          ' s\nMinimum account age: ' +
          current.minAccountAgeDays +
          ' days\nNew-account action: ' +
          current.newAccountAction +
          '\nAutomatic lockdown: ' +
          current.autoLockdown +
          '\nLog channel: ' +
          (current.logChannelId ? '<#' + current.logChannelId + '>' : 'not set') +
          '\nLockdown: ' +
          (active ? 'active until ' + active.expiresAt : 'inactive'),
      );
      return true;
    }
    if (i.options.getSubcommand() === 'on') {
      const levelOption = i.options.getString('level');
      const level = isPanicLevel(levelOption) ? levelOption : null;
      const minutes = level ? panicPolicy(level, 'other').revertMinutes : LOCKDOWN_MS / 60000;
      const record = await applyLockdown(guild, i.user.id, Math.max(15, minutes) * 60_000);
      scheduleUnlock(i.client, record);
      await recordDashboardChange(
        guild.id,
        { id: i.user.id, username: i.user.username },
        'raid.lockdown.enabled',
        'Raid lockdown enabled',
        { expiresAt: record.expiresAt, channels: record.overwrites.length },
      );
      const skipped = 'skippedChannelIds' in record ? record.skippedChannelIds : [];
      const inviteNote =
        'invitePauseError' in record && record.invitePauseError
          ? es
            ? '\n' +
              emoji('warning') +
              ' No se pudieron pausar las invitaciones (' +
              record.invitePauseError +
              '); el bloqueo de canales sí está activo.'
            : '\n' +
              emoji('warning') +
              ' Invites could not be paused (' +
              record.invitePauseError +
              '); the channel lockdown is active.'
          : record.invitesWereDisabled
            ? es
              ? '\n' + emoji('ok') + ' Las invitaciones ya estaban pausadas.'
              : '\n' + emoji('ok') + ' Invites were already paused.'
            : es
              ? '\n' + emoji('ok') + ' Invitaciones pausadas hasta que termine el bloqueo.'
              : '\n' + emoji('ok') + ' Invites paused until the lockdown ends.';
      const skippedNote = skipped.length
        ? (es
            ? '\n' +
              emoji('warning') +
              ' Omitidos ' +
              skipped.length +
              ' canal(es) donde Hexguard no tiene acceso o permisos (Ver canal, Gestionar canales/roles, Enviar mensajes): '
            : '\n' +
              emoji('warning') +
              ' Skipped ' +
              skipped.length +
              ' channel(s) Hexguard cannot access or manage (View Channel, Manage Channels/Roles, Send Messages): ') +
          skipped
            .slice(0, 10)
            .map((id) => '<#' + id + '>')
            .join(', ')
        : '';
      await sendLog(
        guild,
        await getRaidSettings(guild.id),
        'Hexguard · Raid lockdown enabled',
        'A moderator (<@' +
          i.user.id +
          '>) enabled a temporary 30-minute lockdown. Writing is blocked in ' +
          record.overwrites.length +
          ' channel(s). ' +
          ('invitePauseError' in record && record.invitePauseError
            ? 'Invites could NOT be paused: ' + record.invitePauseError + '.'
            : record.invitesWereDisabled
              ? 'Invites were already paused.'
              : 'Invites are paused until the lockdown ends.') +
          (skipped.length
            ? ' Skipped ' + skipped.length + ' channel(s) Hexguard cannot manage.'
            : ''),
      );
      await i.editReply(
        es
          ? 'Lockdown activado durante 30 minutos (' +
              record.overwrites.length +
              ' canales). Se restaurarán los overwrites anteriores y el estado previo de las invitaciones.' +
              skippedNote +
              inviteNote
          : 'Lockdown enabled for 30 minutes (' +
              record.overwrites.length +
              ' channels). Previous overwrites and invite state will be restored automatically.' +
              skippedNote +
              inviteNote,
      );
      return true;
    }
    const restored = await restoreLockdown(guild, i.user.id);
    if (restored) {
      await recordDashboardChange(
        guild.id,
        { id: i.user.id, username: i.user.username },
        'raid.lockdown.disabled',
        'Raid lockdown reverted',
        {},
      );
      await sendLog(
        guild,
        await getRaidSettings(guild.id),
        'Hexguard · Raid lockdown lifted',
        'A moderator (<@' +
          i.user.id +
          '>) lifted the lockdown. Previous channel permissions and invite state were restored.',
        0x2ecc71,
      );
    }
    await i.editReply(
      restored
        ? es
          ? 'Lockdown deshecho; se restauraron los overwrites y el estado previo de las invitaciones.'
          : 'Lockdown undone; previous overwrites and invite state were restored.'
        : es
          ? 'No hay ningún lockdown activo.'
          : 'There is no active lockdown.',
    );
    return true;
  } catch (error) {
    console.error('Raid command failed:', error);
    await i.editReply(
      (es ? 'No se pudo completar la operación: ' : 'Operation failed: ') +
        describeDiscordError(error),
    );
    return true;
  }
}

function queueNewAccountAlert(guild: Guild, settings: RaidSettings, memberId: string) {
  let entry = newAccountAlertBatches.get(guild.id);
  if (!entry) {
    const batch = new NewAccountAlertBatch();
    batch.add(memberId);
    const timer = setTimeout(() => {
      newAccountAlertBatches.delete(guild.id);
      const summary = batch.summary();
      const ids = summary.memberIds.map((id) => '`' + id + '`').join(', ');
      const omitted =
        summary.omittedCount > 0
          ? '\n… and ' + summary.omittedCount + ' more member ID(s) omitted.'
          : '';
      void sendLog(
        guild,
        settings,
        'Hexguard · New accounts detected (60s summary)',
        summary.count +
          ' account(s) below the configured minimum age were detected in the last 60 seconds.\nMember IDs (up to 20): ' +
          (ids || 'none') +
          omitted,
        settings.newAccountAction === 'timeout' ? 0xe67e22 : 0xf1c40f,
      ).catch((error) => console.error('Raid account summary failed for ' + guild.id, error));
    }, 60_000);
    timer.unref();
    newAccountAlertBatches.set(guild.id, { batch, timer });
    return;
  }
  entry.batch.add(memberId);
}

async function handleJoinClusters(member: GuildMember, settings: RaidSettings, now: number) {
  const samples = clusterTracker.record(
    member.guild.id,
    {
      userId: member.id,
      username: member.user.username,
      displayName: member.displayName,
      avatarHash: member.user.avatar,
      createdTimestamp: member.user.createdTimestamp,
      joinedTimestamp: now,
      bot: member.user.bot,
    },
    DEFAULT_CLUSTER_OPTIONS.windowSeconds,
  );
  const clusters = findJoinClusters(samples, {
    now,
    newAccountDays: Math.max(settings.minAccountAgeDays, 1),
  });
  for (const cluster of clusters) {
    const key = member.guild.id + ':' + cluster.key;
    const last = clusterAlerted.get(key) ?? 0;
    if (now - last < 120_000) continue;
    clusterAlerted.set(key, now);
    let timedOut = 0;
    if (settings.newAccountAction === 'timeout') {
      for (const id of cluster.memberIds) {
        const m = member.guild.members.cache.get(id);
        if (!m?.moderatable) continue;
        await m
          .timeout(NEW_ACCOUNT_TIMEOUT_MS, 'Hexguard Raid Mode: suspicious join cluster')
          .then(() => (timedOut += 1))
          .catch(() => undefined);
      }
    }
    await sendLog(
      member.guild,
      settings,
      'Hexguard · Suspicious join cluster',
      cluster.memberIds.length +
        ' recent joins look linked: ' +
        cluster.reasons.join(', ') +
        '.\nNew accounts: ' +
        cluster.newAccounts +
        '\nMembers: ' +
        cluster.memberIds
          .slice(0, 20)
          .map((id) => '<@' + id + '>')
          .join(' ') +
        (timedOut ? '\nTimed out: ' + timedOut + ' (10 min).' : '\nAlert only; no action taken.'),
      0xe67e22,
      'join-flood',
    );
    await safeRecordRaidEvent(member.guild.id, 'raid.join_cluster', {
      reasons: cluster.reasons,
      members: cluster.memberIds.length,
      newAccounts: cluster.newAccounts,
      timedOut,
    });
  }
}

export async function handleRaidModeCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'raidmode') return false;
  const guild = i.guild;
  if (!guild) return true;
  const sub = i.options.getSubcommand();
  if (sub === 'off') {
    setAnnounceMode(guild.id, 0);
    await replyOk(i, {
      en: 'Announcement mode is off. Normal join thresholds apply again.',
      es: 'El modo de anuncio está desactivado. Se vuelven a aplicar los umbrales normales de entradas.',
    });
    return true;
  }
  const minutes = parseDurationMinutes(i.options.getString('duration', true));
  if (!minutes) {
    await replyWarn(i, {
      en: 'Use a duration like `30m` or `2h` (max 24h).',
      es: 'Utiliza una duración como `30m` o `2h` (máximo 24h).',
    });
    return true;
  }
  const until = setAnnounceMode(guild.id, minutes)!;
  await i.editReply(
    'Announcement mode on until <t:' +
      Math.floor(until / 1000) +
      ':t>. The join-burst threshold is ×' +
      ANNOUNCE_MODE_MULTIPLIER +
      ', but similar-name clusters, shared avatars and new-account bursts are still detected.',
  );
  return true;
}

export function raidUnlockButton(guildId: string, es: boolean) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('raid:unlock:' + guildId)
      .setLabel(es ? 'Deshacer: reabrir ahora' : 'Undo: reopen now')
      .setStyle(ButtonStyle.Secondary),
  );
}

/** Undo for the join-surge lockdown: Manage Server required, restores exact overwrites. */
export async function handleRaidUnlockButton(i: ButtonInteraction) {
  const guildId = i.customId.split(':')[2];
  const es = i.locale.toLowerCase().startsWith('es');
  const guild = i.guild && i.guild.id === guildId ? i.guild : null;
  if (!guild || !i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await i.reply({
      content: es ? 'Necesitas Gestionar servidor.' : 'Manage Server is required.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const restored = await restoreLockdown(guild, i.user.id);
    if (restored)
      await sendLog(
        guild,
        await getRaidSettings(guild.id),
        es ? 'Hexguard · Bloqueo deshecho' : 'Hexguard · Lockdown undone',
        (es ? 'Reabierto por <@' : 'Reopened by <@') +
          i.user.id +
          (es
            ? '>. Permisos e invitaciones restaurados.'
            : '>. Channel permissions and invites restored.'),
        0x2ecc71,
      );
    await i.editReply(
      restored
        ? es
          ? 'Reabierto. Permisos restaurados.'
          : 'Reopened. Permissions restored.'
        : es
          ? 'No había ningún bloqueo activo.'
          : 'No lockdown was active.',
    );
  } catch (error) {
    await i.editReply(
      (es ? 'No se pudo restaurar del todo: ' : 'Could not fully restore: ') +
        (error instanceof Error ? error.message : 'unknown error'),
    );
  }
}

export function registerRaidProtection(client: Client) {
  client.on(Events.GuildMemberAdd, async (member: GuildMember) => {
    if (member.id === member.client.user?.id) return;
    try {
      const settings = await getRaidSettings(member.guild.id);
      if (!settings.enabled) return;
      const now = Date.now(),
        count = joinWindow.record(member.guild.id, now, settings.windowSeconds);
      const threshold = effectiveJoinThreshold(settings.joinThreshold, member.guild.id, now);
      if (!member.user.bot) await handleJoinClusters(member, settings, now);
      const nextAlert = alertCooldowns.get(member.guild.id) ?? 0;
      if (isRaidThresholdReached(count, threshold) && now >= nextAlert) {
        alertCooldowns.set(member.guild.id, now + 60_000);
        await sendLog(
          member.guild,
          settings,
          'Hexguard · Join raid detected',
          count +
            ' members joined within ' +
            settings.windowSeconds +
            ' seconds (threshold ' +
            threshold +
            (threshold !== settings.joinThreshold ? ', announcement mode' : '') +
            '). No punitive response is enabled by default.',
          0xe67e22,
          'join-flood',
        );
        await safeRecordRaidEvent(member.guild.id, 'raid.join_burst', {
          joins: count,
          threshold: settings.joinThreshold,
          windowSeconds: settings.windowSeconds,
          memberId: member.id,
        });
        if (settings.autoLockdown) {
          const record = await applyLockdown(member.guild, 'raid-auto');
          scheduleUnlock(client, record);
          const es = member.guild.preferredLocale?.toLowerCase().startsWith('es') ?? false;
          await sendLog(
            member.guild,
            settings,
            es ? 'Hexguard · Bloqueo por oleada de entradas' : 'Hexguard · Join-surge lockdown',
            es
              ? 'Han entrado ' +
                  count +
                  ' miembros en ' +
                  settings.windowSeconds +
                  ' s. Escritura bloqueada en ' +
                  record.overwrites.length +
                  ' canal(es) e invitaciones pausadas. Se reabre solo <t:' +
                  Math.floor(Date.parse(record.expiresAt) / 1000) +
                  ':R> con los permisos exactos de antes. Pulsa Deshacer para reabrir ya.'
              : count +
                  ' members joined in ' +
                  settings.windowSeconds +
                  ' s. Writing is blocked in ' +
                  record.overwrites.length +
                  ' channel(s) and invites are paused. Reopens on its own <t:' +
                  Math.floor(Date.parse(record.expiresAt) / 1000) +
                  ':R> with the exact previous permissions. Press Undo to reopen now.',
            0xe74c3c,
            'join-flood',
            [raidUnlockButton(member.guild.id, es)],
          );
        }
      }
      // Bots are added deliberately via OAuth by someone with Manage Server and are screened
      // separately; account-age alerts for them are noise.
      if (
        !member.user.bot &&
        isBelowMinimumAccountAge(member.user.createdTimestamp, settings.minAccountAgeDays, now)
      ) {
        const age = accountAgeDays(member.user.createdTimestamp, now);
        let action = 'alert_only';
        if (settings.newAccountAction === 'timeout') {
          if (member.moderatable) {
            await member.timeout(
              NEW_ACCOUNT_TIMEOUT_MS,
              'Hexguard Raid Mode: account below configured minimum age',
            );
            action = 'timeout_10m';
          } else action = 'timeout_blocked_hierarchy';
        }
        queueNewAccountAlert(member.guild, settings, member.id);
        await safeRecordRaidEvent(member.guild.id, 'raid.new_account', {
          memberId: member.id,
          accountAgeDays: age,
          minimumDays: settings.minAccountAgeDays,
          action,
        });
      }
    } catch (error) {
      console.error('Raid join handler failed for ' + member.guild.id, error);
    }
  });
  client.once(Events.ClientReady, (ready) => {
    for (const guild of ready.guilds.cache.values()) restoreOnStartup(client, guild);
  });
}
