import {
  ANNOUNCE_MODE_MULTIPLIER,
  DEFAULT_CLUSTER_OPTIONS,
  JoinClusterTracker,
  effectiveJoinThreshold,
  findJoinClusters,
  parseDurationMinutes,
  setAnnounceMode,
  announceModeUntil,
  announcementModeOffMessage,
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
import { fullInviteHint } from './invite-permissions.js';
import {
  accountAgeDays,
  isBelowMinimumAccountAge,
  isLockdownExpired,
  isRaidThresholdReached,
  RaidJoinWindow,
  type RaidSettings,
  NewAccountAlertBatch,
  mutateWithRollback,
  persistSnapshotsBeforeMutation,
  formatRaidStatus,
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
import { isSpanishLocale, replyInfo, replyOk, replyWarn } from './reply.js';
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

type LockableChannel = Extract<
  GuildBasedChannel,
  {
    type:
      | ChannelType.GuildText
      | ChannelType.GuildAnnouncement
      | ChannelType.GuildForum
      | ChannelType.GuildMedia
      | ChannelType.GuildVoice
      | ChannelType.GuildStageVoice;
  }
>;
function isVoice(channel: GuildBasedChannel) {
  return channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice;
}
/** Every channel members can write in, including the text chat of voice channels. */
function writable(channel: GuildBasedChannel): channel is LockableChannel {
  return (
    channel.type === ChannelType.GuildText ||
    channel.type === ChannelType.GuildAnnouncement ||
    channel.type === ChannelType.GuildForum ||
    channel.type === ChannelType.GuildMedia ||
    isVoice(channel)
  );
}

/** What a lockdown denies to @everyone. Threads have their own permissions in Discord. */
const LOCKDOWN_DENIES = [
  'SendMessages',
  'SendMessagesInThreads',
  'CreatePublicThreads',
  'CreatePrivateThreads',
] as const;
const LOCKDOWN_BITS = LOCKDOWN_DENIES.reduce((bits, name) => bits | PermissionFlagsBits[name], 0n);
/** Discord only lets a bot deny permissions it holds itself. */
function lockdownDenies(guild: Guild) {
  const own = guild.members?.me?.permissions;
  return LOCKDOWN_DENIES.filter(
    (name) => name === 'SendMessages' || own?.has(PermissionFlagsBits[name]),
  );
}
/** Only the lockdown's own bits differ, so restoring cannot undo someone else's change. */
export function isLockdownOf(
  current: { allow: bigint; deny: bigint },
  snapshot: Pick<RaidOverwriteSnapshot, 'allow' | 'deny'>,
) {
  const allow = BigInt(snapshot.allow);
  const deny = BigInt(snapshot.deny);
  return (
    ((current.allow ^ allow) & ~LOCKDOWN_BITS) === 0n &&
    ((current.deny ^ deny) & ~LOCKDOWN_BITS) === 0n &&
    (current.deny & PermissionFlagsBits.SendMessages) !== 0n &&
    // Each lockdown bit is either untouched or denied by the lockdown.
    ((current.allow & ~allow) | (deny & ~current.deny)) === 0n &&
    (allow & ~current.allow & ~current.deny) === 0n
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
  currentDeny = 0n,
): Partial<Record<keyof typeof PermissionFlagsBits, boolean | null>> {
  const options: Partial<Record<keyof typeof PermissionFlagsBits, boolean | null>> = {
    SendMessages: null,
  };
  for (const name of LOCKDOWN_DENIES)
    if ((currentDeny & PermissionFlagsBits[name]) !== 0n) options[name] = null;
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
      if (allow.toString() === snapshot.allow && deny.toString() === snapshot.deny) continue;
      if (!isLockdownOf({ allow, deny }, snapshot)) {
        failures.push(snapshot.channelId + ': permissions changed after the playbook');
        continue;
      }
    }
    try {
      if (snapshot.existed) {
        await channel.permissionOverwrites.edit(
          guild.roles.everyone,
          previousOverwriteOptions(snapshot, current?.deny.bitfield),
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
  const denies = lockdownDenies(guild);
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
          Object.fromEntries(denies.map((name) => [name, false])),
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
        { cause: 'partial-rollback' },
      );
    }
    throw error;
  }
}

/** Channels a lockdown can cover and Hexguard may edit. */
export function isLockableChannel(channel: GuildBasedChannel, me: GuildMember) {
  if (!writable(channel)) return false;
  const permissions = channel.permissionsFor(me);
  return (
    canLockChannel(permissions) &&
    (!isVoice(channel) || permissions.has(PermissionFlagsBits.Connect))
  );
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
const UNLOCK_RETRY_MS = 60_000;
const MAX_UNLOCK_RETRIES = 10;
function scheduleUnlock(client: Client, record: RaidLockdownRecord, retry = 0) {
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
        // Channels already restored are left alone, so trying again is safe.
        if (retry < MAX_UNLOCK_RETRIES && !unlockTimers.has(guild.id))
          scheduleUnlock(client, record, retry + 1);
      }
    },
    retry ? UNLOCK_RETRY_MS * retry : Math.max(0, Date.parse(record.expiresAt) - Date.now()),
  );
  timer.unref();
  unlockTimers.set(record.guildId, timer);
}
type LockdownSkipReason =
  | 'log-or-staff'
  | 'already-blocked'
  | 'unsupported-type'
  | 'missing-view'
  | 'missing-manage-channels'
  | 'missing-manage-roles'
  | 'missing-send-messages'
  | 'missing-connect';

type LockdownSkippedChannel = { channelId: string; reason: LockdownSkipReason };
type LockdownPlan = { snapshots: RaidOverwriteSnapshot[]; skipped: LockdownSkippedChannel[] };
type AppliedLockdown = RaidLockdownRecord & {
  skippedChannelIds: string[];
  skippedChannels: LockdownSkippedChannel[];
  invitePauseError: string | null;
  invitePauseManageServerMissing: boolean;
};
type PendingLockdownPreview = {
  guildId: string;
  actorId: string;
  durationMs: number;
  createdAt: number;
  plan: LockdownPlan;
};
const LOCKDOWN_PREVIEW_TTL_MS = 60_000;
const pendingLockdownPreviews = new Map<string, PendingLockdownPreview>();
const pendingLockdownPreviewTimers = new Map<string, ReturnType<typeof setTimeout>>();
const lockdownOperationsInFlight = new Set<string>();

function clearPendingLockdownPreview(token: string) {
  pendingLockdownPreviews.delete(token);
  const timer = pendingLockdownPreviewTimers.get(token);
  if (timer) clearTimeout(timer);
  pendingLockdownPreviewTimers.delete(token);
}

export class LockdownStaleError extends Error {
  constructor(
    message = 'Channel permissions changed after the preview. Preview the lockdown again.',
  ) {
    super(message);
    this.name = 'LockdownStaleError';
  }
}

const LOCKDOWN_SKIP_LABELS: Record<LockdownSkipReason, [string, string]> = {
  'log-or-staff': ['Log/staff channel', 'Canal de logs/staff'],
  'already-blocked': ['Already blocked', 'Ya bloqueado'],
  'unsupported-type': ['Unsupported channel type', 'Tipo de canal no compatible'],
  'missing-view': ['Missing View Channel', 'Falta Ver canal'],
  'missing-manage-channels': ['Missing Manage Channels', 'Falta Gestionar canales'],
  'missing-manage-roles': ['Missing Manage Roles', 'Falta Gestionar roles'],
  'missing-send-messages': ['Missing Send Messages', 'Falta Enviar mensajes'],
  'missing-connect': ['Missing Connect', 'Falta Conectar'],
};

function groupedSkippedChannels(skipped: LockdownSkippedChannel[], spanish: boolean): string[] {
  const groups = new Map<LockdownSkipReason, string[]>();
  for (const item of skipped) {
    const ids = groups.get(item.reason) ?? [];
    ids.push(item.channelId);
    groups.set(item.reason, ids);
  }

  const lines: string[] = [];
  for (const [reason, ids] of groups) {
    const label = LOCKDOWN_SKIP_LABELS[reason][spanish ? 1 : 0];
    const shown = ids
      .slice(0, 8)
      .map((id) => '<#' + id + '>')
      .join(', ');
    let suffix = '';
    if (ids.length > 8) {
      const remaining = ids.length - 8;
      suffix = (spanish ? ' y ' : ' and ') + remaining + (spanish ? ' más' : ' more');
    }
    lines.push('• ' + label + ' (' + ids.length + '): ' + shown + suffix);
  }
  return lines;
}

function skippedChannelCount(skipped: LockdownSkippedChannel[]): number {
  return new Set(skipped.map((item) => item.channelId)).size;
}

export function formatLockdownPreview(plan: LockdownPlan, spanish: boolean): string {
  const lines = [
    spanish ? '**Vista previa del bloqueo**' : '**Lockdown preview**',
    spanish
      ? 'Se bloquearán: ' + plan.snapshots.length + ' canal(es).'
      : 'Will block: ' + plan.snapshots.length + ' channel(s).',
    spanish
      ? 'Se omitirán: ' + skippedChannelCount(plan.skipped) + ' canal(es).'
      : 'Will skip: ' + skippedChannelCount(plan.skipped) + ' channel(s).',
  ];
  lines.push(...groupedSkippedChannels(plan.skipped, spanish));
  lines.push(
    spanish
      ? 'Confirma en un máximo de 60 segundos. Todavía no se ha cambiado nada.'
      : 'Confirm within 60 seconds. Nothing has been changed yet.',
  );
  return lines.join('\n').slice(0, 1900);
}

export function formatRaidMessageProtection(settings: RaidSettings, spanish: boolean): string {
  const webhook =
    settings.webhookSpamAction === 'alert_only'
      ? spanish
        ? 'solo alerta'
        : 'alert only'
      : spanish
        ? 'borrar webhook'
        : 'delete webhook';
  return spanish
    ? 'flood ' +
        (settings.messageFloodEnabled ? 'activado' : 'desactivado') +
        '; ' +
        settings.messageFloodThreshold +
        '/' +
        settings.messageFloodWindowSeconds +
        's; repeticiones ' +
        settings.repeatedMessageThreshold +
        '/' +
        settings.repeatedMessageWindowSeconds +
        's; aislamiento ' +
        settings.timeoutMinutes +
        'm; acción de webhook ' +
        webhook +
        '.'
    : 'flood ' +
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
        webhook +
        '.';
}

export function formatLockdownExpired(spanish: boolean): string {
  return spanish
    ? 'La vista previa ha caducado; no se ha cambiado nada.'
    : 'Expired, nothing changed.';
}

export function formatLockdownCancelled(spanish: boolean): string {
  return spanish
    ? 'Bloqueo cancelado. No se ha cambiado nada.'
    : 'Lockdown cancelled. Nothing was changed.';
}

export function formatLockdownApplied(
  blockedCount: number,
  skipped: LockdownSkippedChannel[],
  durationMs: number,
  invitePauseError: string | null,
  invitesWereDisabled: boolean,
  spanish: boolean,
  invitePauseManageServerMissing = false,
): string {
  const minutes = Math.round(durationMs / 60_000);
  const lines: string[] = [];
  if (spanish) {
    lines.push(
      'Lockdown activado durante ' +
        minutes +
        ' minutos. Bloqueados: ' +
        blockedCount +
        ' canal(es).',
      'Omitidos: ' + skippedChannelCount(skipped) + ' canal(es).',
    );
  } else {
    lines.push(
      'Lockdown enabled for ' + minutes + ' minutes. Blocked: ' + blockedCount + ' channel(s).',
      'Skipped: ' + skippedChannelCount(skipped) + ' channel(s).',
    );
  }
  lines.push(...groupedSkippedChannels(skipped, spanish));
  if (invitePauseError) {
    const displayError = invitePauseManageServerMissing
      ? spanish
        ? 'Falta el permiso Gestionar servidor'
        : 'Missing Manage Server permission'
      : invitePauseError;
    lines.push(
      spanish
        ? '\nNo se pudieron pausar las invitaciones (' +
            displayError +
            '); el bloqueo de canales sí está activo.' +
            (invitePauseManageServerMissing ? fullInviteHint(true) : '')
        : '\nInvites could not be paused (' +
            displayError +
            '); the channel lockdown is active.' +
            (invitePauseManageServerMissing ? fullInviteHint(false) : ''),
    );
  } else if (invitesWereDisabled) {
    lines.push(
      spanish ? '\nLas invitaciones ya estaban pausadas.' : '\nInvites were already paused.',
    );
  } else {
    lines.push(
      spanish
        ? '\nLas invitaciones están pausadas hasta que termine el bloqueo.'
        : '\nInvites are paused until the lockdown ends.',
    );
  }
  return lines.join('\n').slice(0, 1900);
}

export function formatLockdownAlreadyActive(spanish: boolean): string {
  return spanish
    ? 'Ya hay un lockdown activo en este servidor.'
    : 'A lockdown is already active in this server.';
}

export function formatLockdownActorOnly(spanish: boolean): string {
  return spanish
    ? 'Solo quien activó este lockdown puede deshacerlo.'
    : 'Only the moderator who enabled this lockdown can undo it.';
}

export function formatLockdownWrongActor(spanish: boolean): string {
  return spanish
    ? 'Esta vista previa pertenece a otro moderador.'
    : 'This preview belongs to another moderator.';
}

export function formatLockdownPermissionDenied(spanish: boolean): string {
  return spanish
    ? 'Necesitas Gestionar servidor para confirmar el bloqueo. No se ha cambiado nada.'
    : 'Manage Server is required to confirm the lockdown. Nothing was changed.';
}

export function formatLockdownPreviewStale(spanish: boolean): string {
  if (spanish) {
    return (
      'Los permisos de los canales han cambiado desde la vista previa. ' +
      'Vuelve a ejecutar /lockdown on. No se ha cambiado nada.'
    );
  }
  return 'Channel permissions changed after the preview. Run /lockdown on again. Nothing was changed.';
}

export function formatLockdownUndoFailure(error: unknown, spanish: boolean): string {
  const prefix = spanish ? 'No se pudo deshacer el bloqueo: ' : 'Could not undo the lockdown: ';
  return prefix + describeDiscordError(error);
}

export function formatLockdownApplyFailure(error: unknown, spanish: boolean): string {
  const prefix = spanish ? 'No se pudo aplicar el bloqueo: ' : 'Could not apply the lockdown: ';
  return prefix + describeDiscordError(error);
}

export function lockdownButtonLabels(spanish: boolean) {
  if (spanish) return { confirm: 'Confirmar bloqueo', cancel: 'Cancelar', undo: 'Deshacer' };
  return { confirm: 'Confirm lockdown', cancel: 'Cancel', undo: 'Undo' };
}

export function formatLockdownUndo(restored: boolean, spanish: boolean): string {
  if (restored) {
    return spanish
      ? 'Lockdown deshecho; se restauraron los overwrites y el estado previo de las invitaciones.'
      : 'Lockdown undone; previous overwrites and invite state were restored.';
  }
  return spanish ? 'No hay ningún lockdown activo.' : 'There is no active lockdown.';
}

export async function buildLockdownPlan(guild: Guild, bot: GuildMember): Promise<LockdownPlan> {
  const channels = await guild.channels.fetch();
  const settings = await getRaidSettings(guild.id);
  const keepOpenId = settings.logChannelId ?? guild.systemChannelId;
  const keepOpen = new Set(keepOpenId ? [keepOpenId] : []);
  const snapshots: RaidOverwriteSnapshot[] = [];
  const skipped: LockdownSkippedChannel[] = [];
  for (const channel of channels.values()) {
    if (!channel) continue;
    if (!writable(channel)) continue;
    if (keepOpen.has(channel.id)) {
      skipped.push({ channelId: channel.id, reason: 'log-or-staff' });
      continue;
    }
    const previous = channel.permissionOverwrites.cache.get(guild.roles.everyone.id);
    if (previous?.deny.has(PermissionFlagsBits.SendMessages)) {
      skipped.push({ channelId: channel.id, reason: 'already-blocked' });
      continue;
    }
    const permissions = channel.permissionsFor(bot);
    const required: [bigint, LockdownSkipReason][] = [
      [PermissionFlagsBits.ViewChannel, 'missing-view'],
      [PermissionFlagsBits.ManageChannels, 'missing-manage-channels'],
      [PermissionFlagsBits.ManageRoles, 'missing-manage-roles'],
      [PermissionFlagsBits.SendMessages, 'missing-send-messages'],
    ];
    // Discord hides voice channels a bot cannot connect to from permission edits.
    if (isVoice(channel)) required.push([PermissionFlagsBits.Connect, 'missing-connect']);
    const missing = required.filter(([permission]) => !permissions?.has(permission));
    if (missing.length || !canLockChannel(permissions)) {
      for (const [, reason] of missing) skipped.push({ channelId: channel.id, reason });
      if (!missing.length)
        skipped.push({ channelId: channel.id, reason: 'missing-manage-channels' });
      continue;
    }
    snapshots.push({
      channelId: channel.id,
      existed: Boolean(previous),
      allow: previous?.allow.bitfield.toString() ?? '0',
      deny: previous?.deny.bitfield.toString() ?? '0',
    });
  }
  return { snapshots, skipped };
}

function sameLockdownPlan(left: LockdownPlan, right: LockdownPlan): boolean {
  const signature = (plan: LockdownPlan) =>
    JSON.stringify({
      snapshots: [...plan.snapshots].sort((a, b) => a.channelId.localeCompare(b.channelId)),
      skipped: [...plan.skipped].sort(
        (a, b) => a.channelId.localeCompare(b.channelId) || a.reason.localeCompare(b.reason),
      ),
    });
  return signature(left) === signature(right);
}

async function applyLockdown(
  guild: Guild,
  actorId: string,
  durationMs = LOCKDOWN_MS,
  expectedPlan?: LockdownPlan,
): Promise<AppliedLockdown> {
  const existing = await getActiveRaidLockdown(guild.id);
  if (existing && !isLockdownExpired(existing.expiresAt)) {
    if (expectedPlan)
      throw new LockdownStaleError(
        'A lockdown became active after the preview. Preview the lockdown again.',
      );
    return {
      ...existing,
      skippedChannelIds: [],
      skippedChannels: [],
      invitePauseError: null,
      invitePauseManageServerMissing: false,
    };
  }
  if (existing) await restoreLockdown(guild, 'expired-before-relock');
  const bot = guild.members.me ?? (await guild.members.fetchMe());
  // Manage Server is optional: without it the channel lockdown still applies and the
  // invite pause is reported as skipped. Hexguard never requires Administrator.
  if (!bot.permissions.has(PermissionFlagsBits.ManageChannels))
    throw new Error('Hexguard needs Manage Channels to apply a reversible lockdown.');
  const plan = await buildLockdownPlan(guild, bot);
  if (expectedPlan && !sameLockdownPlan(expectedPlan, plan)) {
    throw new LockdownStaleError();
  }
  const snapshots = plan.snapshots;
  const skippedChannels = plan.skipped;
  const skippedChannelIds = [...new Set(skippedChannels.map((item) => item.channelId))];
  const invitesWereDisabled = await isInvitePaused(guild);
  let invitePauseError: string | null = null;
  let invitePauseManageServerMissing = !bot.permissions.has(PermissionFlagsBits.ManageGuild);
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
            if (invitePauseManageServerMissing) {
              invitePauseError = 'Missing Manage Server permission';
            } else {
              try {
                await pauseInvites(guild, new Date(Date.now() + durationMs));
              } catch (error) {
                invitePauseError = describeDiscordError(error);
                const errorCode =
                  error && typeof error === 'object' && 'code' in error
                    ? Number(error.code)
                    : error && typeof error === 'object' && 'rawError' in error
                      ? Number((error.rawError as { code?: unknown }).code)
                      : undefined;
                invitePauseManageServerMissing = errorCode === 50013;
              }
            }
            if (invitePauseError) {
              record.invitesWereDisabled = true;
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
      skippedReasons: skippedChannels,
      invitePauseError,
      invitesDisabledByHexguard: !invitesWereDisabled,
    },
    actorId,
  );
  if (invitePauseError) await saveRaidLockdown(record).catch(() => undefined);
  return {
    ...record,
    skippedChannelIds,
    skippedChannels,
    invitePauseError,
    invitePauseManageServerMissing,
  };
}
export function formatAppliedLockdown(
  record: Pick<
    AppliedLockdown,
    | 'overwrites'
    | 'skippedChannels'
    | 'invitePauseError'
    | 'invitesWereDisabled'
    | 'invitePauseManageServerMissing'
  >,
  durationMs: number,
  spanish: boolean,
): string {
  return formatLockdownApplied(
    record.overwrites.length,
    record.skippedChannels,
    durationMs,
    record.invitePauseError,
    record.invitesWereDisabled,
    spanish,
    record.invitePauseManageServerMissing,
  );
}

async function finishManualLockdown(
  interaction: ChatInputCommandInteraction | ButtonInteraction,
  guild: Guild,
  actorId: string,
  username: string,
  durationMs: number,
  record: AppliedLockdown,
  spanish: boolean,
) {
  scheduleUnlock(interaction.client, record);
  const content = formatAppliedLockdown(record, durationMs, spanish);
  await recordDashboardChange(
    guild.id,
    { id: actorId, username },
    'raid.lockdown.enabled',
    'Raid lockdown enabled',
    { expiresAt: record.expiresAt, channels: record.overwrites.length },
  ).catch((error) => console.warn('Lockdown dashboard history could not be saved:', error));
  try {
    await sendLog(
      guild,
      await getRaidSettings(guild.id),
      'Hexguard · Raid lockdown enabled',
      'A moderator (<@' + actorId + '>) enabled a temporary lockdown.\n' + content,
    );
  } catch (error) {
    console.warn('Lockdown log could not be sent:', error);
  }
  const labels = lockdownButtonLabels(spanish);
  const undo = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('lockdown:undo:' + guild.id + ':' + actorId + ':' + Date.parse(record.expiresAt))
      .setLabel(labels.undo)
      .setStyle(ButtonStyle.Secondary),
  );
  try {
    await interaction.editReply({ content, components: [undo] });
  } catch (error) {
    console.warn('Lockdown result could not be edited:', error);
    await interaction
      .followUp({ content, components: [undo], flags: MessageFlags.Ephemeral })
      .catch((followUpError) =>
        console.warn('Lockdown result follow-up could not be sent:', followUpError),
      );
  }
}

export async function handleLockdownButton(i: ButtonInteraction) {
  const [, action, id, actorIdFromId, lockdownId] = i.customId.split(':');
  const spanish = isSpanishLocale(i.locale);
  const guild = i.guild;
  if (action === 'undo') {
    if (!guild || guild.id !== id || i.user.id !== actorIdFromId) {
      await i.reply({ content: formatLockdownActorOnly(spanish), flags: MessageFlags.Ephemeral });
      return;
    }
    if (lockdownOperationsInFlight.has(guild.id)) {
      await i.reply({
        content: formatLockdownAlreadyActive(spanish),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    lockdownOperationsInFlight.add(guild.id);
    try {
      await i.deferUpdate();
      const record = await getActiveRaidLockdown(guild.id);
      if (
        !record ||
        record.createdBy !== actorIdFromId ||
        Date.parse(record.expiresAt) !== Number(lockdownId)
      ) {
        await i.editReply({ content: formatLockdownUndo(false, spanish), components: [] });
        return;
      }
      const restored = await restoreLockdown(guild, i.user.id);
      if (restored) {
        await recordDashboardChange(
          guild.id,
          { id: i.user.id, username: i.user.username },
          'raid.lockdown.disabled',
          'Raid lockdown reverted',
          {},
        ).catch((error) => console.warn('Lockdown dashboard history could not be saved:', error));
        try {
          await sendLog(
            guild,
            await getRaidSettings(guild.id),
            'Hexguard · Raid lockdown lifted',
            'A moderator (<@' +
              i.user.id +
              '>) lifted the lockdown. Previous channel permissions and invite state were restored.',
            0x2ecc71,
          );
        } catch (error) {
          console.warn('Lockdown log could not be sent:', error);
        }
      }
      await i.editReply({ content: formatLockdownUndo(restored, spanish), components: [] });
    } catch (error) {
      await i
        .editReply({ content: formatLockdownUndoFailure(error, spanish), components: [] })
        .catch((editError) => console.warn('Lockdown Undo response failed:', editError));
    } finally {
      lockdownOperationsInFlight.delete(guild.id);
    }
    return;
  }
  const token = id;
  const pending = pendingLockdownPreviews.get(token ?? '');
  if (
    !pending ||
    !guild ||
    pending.guildId !== guild.id ||
    Date.now() - pending.createdAt > LOCKDOWN_PREVIEW_TTL_MS
  ) {
    if (token) clearPendingLockdownPreview(token);
    await i.update({ content: formatLockdownExpired(spanish), components: [] });
    return;
  }
  if (pending.actorId !== i.user.id) {
    await i.reply({ content: formatLockdownWrongActor(spanish), flags: MessageFlags.Ephemeral });
    return;
  }
  if (action === 'cancel') {
    clearPendingLockdownPreview(token!);
    await i.update({ content: formatLockdownCancelled(spanish), components: [] });
    return;
  }
  if (action !== 'confirm') return;
  // Claim the preview synchronously before the first await.
  clearPendingLockdownPreview(token!);
  if (lockdownOperationsInFlight.has(guild.id)) {
    await i.update({ content: formatLockdownAlreadyActive(spanish), components: [] });
    return;
  }
  lockdownOperationsInFlight.add(guild.id);
  const authorized =
    i.user.id === guild.ownerId ||
    Boolean(i.memberPermissions?.has(PermissionFlagsBits.ManageGuild));
  if (!authorized) {
    try {
      await i.update({ content: formatLockdownPermissionDenied(spanish), components: [] });
    } finally {
      lockdownOperationsInFlight.delete(guild.id);
    }
    return;
  }
  let record: AppliedLockdown;
  try {
    await i.deferUpdate();
    record = await applyLockdown(guild, i.user.id, pending.durationMs, pending.plan);
  } catch (error) {
    await i
      .editReply({
        content:
          error instanceof LockdownStaleError
            ? formatLockdownPreviewStale(spanish)
            : formatLockdownApplyFailure(error, spanish),
        components: [],
      })
      .catch((editError) => console.warn('Lockdown failure response failed:', editError));
    lockdownOperationsInFlight.delete(guild.id);
    return;
  }
  try {
    await finishManualLockdown(
      i,
      guild,
      i.user.id,
      i.user.username,
      pending.durationMs,
      record,
      spanish,
    );
  } finally {
    lockdownOperationsInFlight.delete(guild.id);
  }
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
  const es = isSpanishLocale(i.locale);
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
              RaidSettings['newAccountAction'] | null) ?? current.newAccountAction,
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
        const configOptions = [
          'mention_protection_enabled',
          'mention_limit',
          'message_flood_enabled',
          'message_threshold',
          'message_window',
          'repeat_threshold',
          'repeat_window',
          'timeout_minutes',
          'webhook_threshold',
          'webhook_window',
          'webhook_action',
        ];
        if (configOptions.every((name) => i.options.get(name) === null)) {
          await i.editReply(formatRaidMessageProtection(current, es));
          return true;
        }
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
          (es ? 'Protección de mensajes guardada. ' : 'Message protection saved. ') +
            formatRaidMessageProtection(settings, es),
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
      await i.editReply(formatRaidStatus(current, active?.expiresAt ?? null, es));
      return true;
    }
    if (i.options.getSubcommand() === 'on') {
      const active = await getActiveRaidLockdown(guild.id);
      if (active && !isLockdownExpired(active.expiresAt)) {
        await i.editReply(formatLockdownAlreadyActive(es));
        return true;
      }
      const levelOption = i.options.getString('level');
      const level = isPanicLevel(levelOption) ? levelOption : null;
      const minutes = level ? panicPolicy(level, 'other').revertMinutes : LOCKDOWN_MS / 60000;
      const durationMs = Math.max(15, minutes) * 60_000;
      const bot = guild.members.me ?? (await guild.members.fetchMe());
      if (!bot.permissions.has(PermissionFlagsBits.ManageChannels))
        throw new Error('Hexguard needs Manage Channels to apply a reversible lockdown.');
      const plan = await buildLockdownPlan(guild, bot);
      const now = Date.now();
      for (const [token, pending] of pendingLockdownPreviews)
        if (now - pending.createdAt > LOCKDOWN_PREVIEW_TTL_MS) clearPendingLockdownPreview(token);
      pendingLockdownPreviews.set(i.id, {
        guildId: guild.id,
        actorId: i.user.id,
        durationMs,
        createdAt: now,
        plan,
      });
      const previewTimer = setTimeout(() => {
        pendingLockdownPreviews.delete(i.id);
        pendingLockdownPreviewTimers.delete(i.id);
        void i
          .editReply({ content: formatLockdownExpired(es), components: [] })
          .catch(() => undefined);
      }, LOCKDOWN_PREVIEW_TTL_MS);
      previewTimer.unref();
      pendingLockdownPreviewTimers.set(i.id, previewTimer);
      const labels = lockdownButtonLabels(es);
      const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId('lockdown:confirm:' + i.id)
          .setLabel(labels.confirm)
          .setStyle(ButtonStyle.Danger)
          .setDisabled(plan.snapshots.length === 0),
        new ButtonBuilder()
          .setCustomId('lockdown:cancel:' + i.id)
          .setLabel(labels.cancel)
          .setStyle(ButtonStyle.Secondary),
      );
      await i.editReply({
        content: formatLockdownPreview(plan, es),
        components: [buttons],
      });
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
  const entry = newAccountAlertBatches.get(guild.id);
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
    const wasActive = announceModeUntil(guild.id) !== null;
    setAnnounceMode(guild.id, 0);
    const messages = {
      en: announcementModeOffMessage(wasActive, false),
      es: announcementModeOffMessage(wasActive, true),
    };
    if (wasActive) await replyOk(i, messages);
    else await replyInfo(i, messages);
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
