import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  Events,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
} from 'discord.js';
import type { AntiNukeSettings } from './antinuke.js';
import { getAntiNukeSettings, recordDashboardChange } from './dashboard-api.js';
import {
  applyChannelLockdownSnapshots,
  isLockableChannel,
  isLockdownOf,
  raidLogChannelId,
  restoreChannelLockdownSnapshots,
} from './raid-runtime.js';
import type { RaidOverwriteSnapshot } from './raid-store.js';
import { replyError } from './reply.js';
import { disableAllButtons } from './button-utils.js';

/**
 * Temporary guild-wide modes that always end on their own:
 * - panic: started by the owner or a trusted admin with /panic for 15, 30 or 60 minutes. Locks the
 *   chosen channels, sends every new member through the Join Gate and sets Anti-nuke to zero
 *   tolerance (one destructive action is enough).
 * - strict: started automatically for 60 minutes after Anti-nuke contains a burst. Halves the
 *   Anti-nuke limits so a second wave is stopped sooner.
 * State is persisted so a restart still restores the channels on time.
 */
export type TempModeKind = 'panic' | 'strict';
export type TempMode = {
  guildId: string;
  kind: TempModeKind;
  startedAt: number;
  expiresAt: number;
  createdBy: string;
  channels: RaidOverwriteSnapshot[];
  joinStrict: boolean;
  zeroTolerance: boolean;
  reason: string;
  /** The log post with the End button, disabled when the mode ends. */
  logMessage?: { channelId: string; messageId: string };
  /** Failed attempts to put the channels back (kept in memory only). */
  restoreAttempts?: number;
};

const MAX_RESTORE_ATTEMPTS = 5;
const RESTORE_RETRY_MS = 60_000;

export const PANIC_DURATIONS = [15, 30, 60] as const;
export const STRICT_MODE_MINUTES = 60;
export const PANIC_MAX_CHANNELS = 5;

const modes = new Map<string, TempMode>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const key = (guildId: string, kind: TempModeKind) => guildId + ':' + kind;

export function getTempMode(guildId: string, kind: TempModeKind, now = Date.now()) {
  const mode = modes.get(key(guildId, kind));
  return mode && mode.expiresAt > now ? mode : null;
}

/** 'zero' during panic, 'strict' during the post-burst window, otherwise null. */
export function antiNukeModeLevel(guildId: string, now = Date.now()): 'zero' | 'strict' | null {
  if (getTempMode(guildId, 'panic', now)?.zeroTolerance) return 'zero';
  if (getTempMode(guildId, 'strict', now)) return 'strict';
  return null;
}

const THRESHOLD_KEYS = [
  'channelDeleteThreshold',
  'channelCreateThreshold',
  'roleDeleteThreshold',
  'roleCreateThreshold',
  'banKickThreshold',
] as const;

/** Strict halves every per-kind limit (never below 1); zero tolerance sets them all to 1. */
export function tightenAntiNukeSettings(
  settings: AntiNukeSettings,
  level: 'zero' | 'strict' | null,
): AntiNukeSettings {
  if (!level) return settings;
  const next = { ...settings } as AntiNukeSettings & Record<string, unknown>;
  for (const name of THRESHOLD_KEYS) {
    const current = Number((settings as Record<string, unknown>)[name]);
    if (!Number.isFinite(current)) continue;
    next[name] = level === 'zero' ? 1 : Math.max(1, Math.ceil(current / 2));
  }
  return next;
}

export function applyTempModesToAntiNuke(settings: AntiNukeSettings, guildId: string) {
  return tightenAntiNukeSettings(settings, antiNukeModeLevel(guildId));
}

/** During panic every new member goes through the Join Gate, whatever its risk score. */
export function isJoinGateForcedStrict(guildId: string, now = Date.now()) {
  return Boolean(getTempMode(guildId, 'panic', now)?.joinStrict);
}

export function isPanicDuration(value: number): value is (typeof PANIC_DURATIONS)[number] {
  return (PANIC_DURATIONS as readonly number[]).includes(value);
}

/** Owner, Anti-nuke trusted users, or members holding an Anti-nuke trusted role. */
export function canControlPanic(input: {
  userId: string;
  ownerId: string;
  roleIds: string[];
  trustedUserIds: string[];
  trustedRoleIds: string[];
}) {
  return (
    input.userId === input.ownerId ||
    input.trustedUserIds.includes(input.userId) ||
    input.roleIds.some((id) => input.trustedRoleIds.includes(id))
  );
}

// ---------- storage ----------
type Row = {
  guild_id: string;
  kind: string;
  started_at: string;
  expires_at: string;
  created_by: string;
  state: {
    channels?: RaidOverwriteSnapshot[];
    joinStrict?: boolean;
    zeroTolerance?: boolean;
    reason?: string;
    logMessage?: { channelId: string; messageId: string };
  } | null;
};

function configured() {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL!;
  const keyValue = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  const response = await fetch(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    signal: AbortSignal.timeout(10_000),
    ...init,
    headers: {
      apikey: keyValue,
      Authorization: 'Bearer ' + keyValue,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok)
    throw new Error(
      'Temporary mode storage failed (' +
        response.status +
        '): ' +
        (await response.text()).slice(0, 200),
    );
  const body = await response.text();
  return body ? JSON.parse(body) : null;
}

export function rowToMode(row: Row): TempMode | null {
  if (row.kind !== 'panic' && row.kind !== 'strict') return null;
  const expiresAt = Date.parse(row.expires_at);
  if (!Number.isFinite(expiresAt)) return null;
  return {
    guildId: row.guild_id,
    kind: row.kind,
    startedAt: Date.parse(row.started_at) || Date.now(),
    expiresAt,
    createdBy: row.created_by,
    channels: Array.isArray(row.state?.channels) ? row.state!.channels! : [],
    joinStrict: row.state?.joinStrict === true,
    zeroTolerance: row.state?.zeroTolerance === true,
    reason: typeof row.state?.reason === 'string' ? row.state.reason : '',
    logMessage:
      row.state?.logMessage &&
      typeof row.state.logMessage.channelId === 'string' &&
      typeof row.state.logMessage.messageId === 'string'
        ? row.state.logMessage
        : undefined,
  };
}

async function persist(mode: TempMode) {
  if (!configured()) return false;
  await db('guild_temp_modes?on_conflict=guild_id,kind', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      guild_id: mode.guildId,
      kind: mode.kind,
      started_at: new Date(mode.startedAt).toISOString(),
      expires_at: new Date(mode.expiresAt).toISOString(),
      created_by: mode.createdBy,
      state: {
        channels: mode.channels,
        joinStrict: mode.joinStrict,
        zeroTolerance: mode.zeroTolerance,
        reason: mode.reason.slice(0, 200),
        ...(mode.logMessage ? { logMessage: mode.logMessage } : {}),
      },
    }),
  });
  return true;
}

async function forget(guildId: string, kind: TempModeKind) {
  if (!configured()) return;
  await db('guild_temp_modes?guild_id=eq.' + encodeURIComponent(guildId) + '&kind=eq.' + kind, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });
}

// ---------- logging ----------
function guildEs(guild: Guild) {
  return guild.preferredLocale?.toLowerCase().startsWith('es') ?? false;
}

export function endButton(guildId: string, kind: TempModeKind, es: boolean) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('tempmode:end:' + kind + ':' + guildId)
      .setLabel(
        kind === 'panic'
          ? es
            ? 'Terminar ya y deshacer'
            : 'End now and undo'
          : es
            ? 'Terminar modo estricto'
            : 'End strict mode',
      )
      .setStyle(ButtonStyle.Danger),
  );
}

export async function logChannel(guild: Guild) {
  const anti = await getAntiNukeSettings(guild.id).catch(() => null);
  const id = anti?.logChannelId ?? (await raidLogChannelId(guild).catch(() => null));
  const channel = id ? await guild.channels.fetch(id).catch(() => null) : null;
  return channel && channel.isTextBased() && 'send' in channel ? channel : null;
}

async function postLog(guild: Guild, embed: EmbedBuilder, withButton?: TempModeKind) {
  const channel = await logChannel(guild);
  if (!channel) return null;
  const sent = await channel
    .send({
      embeds: [embed],
      components: withButton ? [endButton(guild.id, withButton, guildEs(guild))] : [],
      allowedMentions: { parse: [] },
    })
    .catch(() => undefined);
  return sent ? { channelId: sent.channelId, messageId: sent.id } : null;
}

/** Disables the End button on the log post once the mode is over. */
async function disableLogButton(guild: Guild, ref: { channelId: string; messageId: string }) {
  const channel = await guild.channels.fetch(ref.channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) return;
  const message = await channel.messages.fetch(ref.messageId).catch(() => null);
  if (!message || !message.editable) return;
  await message.edit({ components: disableAllButtons(message.components) }).catch(() => undefined);
}

// ---------- lifecycle ----------
function schedule(client: Client, mode: TempMode, delay = mode.expiresAt - Date.now()) {
  const k = key(mode.guildId, mode.kind);
  const old = timers.get(k);
  if (old) clearTimeout(old);
  const timer = setTimeout(
    () => {
      timers.delete(k);
      const guild = client.guilds.cache.get(mode.guildId);
      if (!guild) return;
      void endTempMode(guild, mode.kind, 'automatic-expiry').catch((error) =>
        console.error('Temporary mode expiry failed for ' + mode.guildId, error),
      );
    },
    Math.max(0, delay),
  );
  timer.unref?.();
  timers.set(k, timer);
}

export async function startTempMode(client: Client, guild: Guild, mode: TempMode) {
  const existing = getTempMode(guild.id, mode.kind);
  if (existing && mode.kind === 'panic') {
    throw new Error('panic-active');
  }
  // Channels of an ended panic that could not be restored yet: keep their original permissions,
  // otherwise the locked state would be saved as the one to go back to.
  const unfinished = modes.get(key(guild.id, mode.kind));
  const originals = new Map(unfinished?.channels.map((c) => [c.channelId, c]));
  const toLock = mode.channels.filter((snap) => {
    const original = originals.get(snap.channelId);
    const current = { allow: BigInt(snap.allow), deny: BigInt(snap.deny) };
    if (original && isLockdownOf(current, original)) return false; // still locked
    originals.delete(snap.channelId);
    return true;
  });
  mode.channels = [...originals.values(), ...toLock];
  // Persist the snapshot BEFORE touching any channel, so a crash mid-way can still restore.
  let persisted = false;
  try {
    persisted = await persist(mode);
  } catch (error) {
    console.warn('Temporary mode could not be persisted for ' + guild.id + ':', error);
  }
  if (toLock.length) {
    try {
      await applyChannelLockdownSnapshots(
        guild,
        toLock,
        'Hexguard panic: ' + Math.round((mode.expiresAt - mode.startedAt) / 60000) + ' minutes',
      );
    } catch (error) {
      const left = error instanceof Error && error.cause === 'partial-rollback';
      if (left || originals.size) {
        // Some channels are still locked: end this mode now and keep trying to restore them.
        const pending = {
          ...mode,
          channels: left ? mode.channels : [...originals.values()],
          expiresAt: Date.now(),
        };
        modes.set(key(guild.id, mode.kind), pending);
        await persist(pending).catch(() => undefined);
        schedule(client, pending, RESTORE_RETRY_MS);
      } else {
        // Nothing changed, so a restart must not bring this mode back.
        await forget(guild.id, mode.kind).catch(() => undefined);
      }
      throw error;
    }
  }
  modes.set(key(guild.id, mode.kind), mode);
  schedule(client, mode);
  return { persisted };
}

/** Disables the End button on the ephemeral /panic reply, by guild. */
const panicReplyDisablers = new Map<string, () => Promise<void>>();

export async function endTempMode(guild: Guild, kind: TempModeKind, actor: string) {
  const k = key(guild.id, kind);
  const mode = modes.get(k);
  if (!mode) return null;
  let failures: string[] = [];
  if (mode.channels.length) {
    try {
      await restoreChannelLockdownSnapshots(guild, mode.channels, 'Hexguard: ' + kind + ' ended');
    } catch (error) {
      failures = [error instanceof Error ? error.message : 'restore failed'];
    }
  }
  const attempts = (mode.restoreAttempts ?? 0) + 1;
  const retrying = failures.length > 0 && attempts < MAX_RESTORE_ATTEMPTS;
  if (retrying) {
    // Keep the saved permissions (also in the database, for restarts) and try again. The mode
    // itself is over: expiresAt makes every other check treat it as inactive.
    const pending = {
      ...mode,
      expiresAt: Math.min(mode.expiresAt, Date.now()),
      restoreAttempts: attempts,
    };
    modes.set(k, pending);
    await persist(pending).catch(() => undefined);
    schedule(guild.client, pending, RESTORE_RETRY_MS * attempts);
    // Only the first failure is announced.
    if (attempts > 1) return { mode, failures, channelNames: '' };
  } else modes.delete(k);
  if (mode.logMessage) await disableLogButton(guild, mode.logMessage);
  if (kind === 'panic') {
    const disable = panicReplyDisablers.get(guild.id);
    panicReplyDisablers.delete(guild.id);
    await disable?.().catch(() => undefined);
  }
  if (!retrying) {
    const timer = timers.get(k);
    if (timer) clearTimeout(timer);
    timers.delete(k);
    await forget(guild.id, kind).catch((error) =>
      console.warn('Temporary mode row could not be removed for ' + guild.id + ':', error),
    );
  }
  const es = guildEs(guild);
  const who = actor === 'automatic-expiry' ? null : actor;
  const channelNames = mode.channels
    .map((c) => '<#' + c.channelId + '>')
    .slice(0, 15)
    .join(', ');
  await postLog(
    guild,
    new EmbedBuilder()
      .setColor(failures.length ? 0xe67e22 : 0x2ecc71)
      .setTitle(
        kind === 'panic'
          ? es
            ? 'Hexguard · Pánico terminado'
            : 'Hexguard · Panic ended'
          : es
            ? 'Hexguard · Modo estricto terminado'
            : 'Hexguard · Strict mode ended',
      )
      .setDescription(
        (who
          ? (es ? 'Terminado antes de tiempo por <@' : 'Ended early by <@') + who + '>. '
          : es
            ? 'Se acabó el tiempo. '
            : 'The timer ran out. ') +
          (kind === 'panic'
            ? es
              ? 'Canales (' +
                mode.channels.length +
                (channelNames ? ': ' + channelNames : '') +
                ') restaurados a sus permisos exactos, Join Gate y Anti-nuke vuelven a su configuración normal.'
              : 'Channels (' +
                mode.channels.length +
                (channelNames ? ': ' + channelNames : '') +
                ') restored to their exact previous permissions; Join Gate and Anti-nuke are back to normal.'
            : es
              ? 'Anti-nuke vuelve a sus límites normales.'
              : 'Anti-nuke is back to its normal limits.') +
          (failures.length
            ? (es ? '\nNo se pudo restaurar: ' : '\nCould not restore: ') +
              failures.join('; ') +
              (retrying ? (es ? '. Se reintentará.' : '. Hexguard will retry.') : '')
            : ''),
      )
      .setTimestamp(),
  );
  return { mode, failures, channelNames };
}

/** Called after Anti-nuke contains a burst: 60 minutes of halved limits. */
export async function startStrictMode(client: Client, guild: Guild, reason: string) {
  const now = Date.now();
  const existing = getTempMode(guild.id, 'strict', now);
  const mode: TempMode = {
    guildId: guild.id,
    kind: 'strict',
    startedAt: existing?.startedAt ?? now,
    expiresAt: now + STRICT_MODE_MINUTES * 60_000,
    createdBy: 'antinuke-auto',
    channels: [],
    joinStrict: false,
    zeroTolerance: false,
    reason,
  };
  await startTempMode(client, guild, mode);
  if (existing) return mode; // extended silently; one log per strict window
  const es = guildEs(guild);
  await postLog(
    guild,
    new EmbedBuilder()
      .setColor(0xe67e22)
      .setTitle(es ? 'Hexguard · Modo estricto (60 min)' : 'Hexguard · Strict mode (60 min)')
      .setDescription(
        (es
          ? 'Tras contener un ataque, los límites de Anti-nuke quedan a la mitad durante 60 minutos para frenar antes una segunda oleada. Termina solo <t:'
          : 'After containing an attack, Anti-nuke limits are halved for 60 minutes so a second wave is stopped sooner. Ends on its own <t:') +
          Math.floor(mode.expiresAt / 1000) +
          ':R>.\n' +
          (es ? 'Motivo: ' : 'Reason: ') +
          reason,
      )
      .setTimestamp(),
    'strict',
  );
  return mode;
}

function lockable(channel: GuildBasedChannel | null | undefined, guild: Guild) {
  const me = guild.members.me;
  if (!channel || !me) return false;
  return isLockableChannel(channel, me);
}

function snapshot(channel: GuildBasedChannel, guild: Guild): RaidOverwriteSnapshot {
  const previous =
    'permissionOverwrites' in channel
      ? channel.permissionOverwrites.cache.get(guild.roles.everyone.id)
      : undefined;
  return {
    channelId: channel.id,
    existed: Boolean(previous),
    allow: previous?.allow.bitfield.toString() ?? '0',
    deny: previous?.deny.bitfield.toString() ?? '0',
  };
}

async function memberCanControl(guild: Guild, member: GuildMember | null, userId: string) {
  const settings = await getAntiNukeSettings(guild.id);
  return canControlPanic({
    userId,
    ownerId: guild.ownerId,
    roleIds: member ? [...member.roles.cache.keys()] : [],
    trustedUserIds: settings.trustedUserIds ?? [],
    trustedRoleIds: settings.trustedRoleIds ?? [],
  });
}

export async function handlePanicCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'panic') return false;
  const guild = i.guild;
  const es = i.locale.toLowerCase().startsWith('es');
  if (!guild) return true;
  const member = await guild.members.fetch(i.user.id).catch(() => null);
  if (!(await memberCanControl(guild, member, i.user.id))) {
    await replyError(i, {
      en: 'Only the server owner or an Anti-nuke trusted admin can use /panic.',
      es: 'Solo el dueño del servidor o un admin de confianza de Anti-nuke puede usar /panic.',
    });
    return true;
  }
  const sub = i.options.getSubcommand();
  if (sub === 'status') {
    const panic = getTempMode(guild.id, 'panic');
    const strict = getTempMode(guild.id, 'strict');
    await i.editReply(
      (es ? 'Pánico: ' : 'Panic: ') +
        (panic
          ? (es ? 'activo hasta <t:' : 'active until <t:') +
            Math.floor(panic.expiresAt / 1000) +
            ':t> (' +
            panic.channels.length +
            (es ? ' canales bloqueados)' : ' channels locked)')
          : es
            ? 'inactivo'
            : 'inactive') +
        (es ? '\nModo estricto: ' : '\nStrict mode: ') +
        (strict
          ? (es ? 'activo hasta <t:' : 'active until <t:') +
            Math.floor(strict.expiresAt / 1000) +
            ':t>'
          : es
            ? 'inactivo'
            : 'inactive'),
    );
    return true;
  }
  if (sub === 'end') {
    const ended = await endTempMode(guild, 'panic', i.user.id);
    await i.editReply(
      ended
        ? es
          ? 'Pánico terminado. Todo restaurado' +
            (ended.failures.length ? ' salvo: ' + ended.failures.join('; ') : '.')
          : 'Panic ended. Everything restored' +
            (ended.failures.length ? ' except: ' + ended.failures.join('; ') : '.')
        : es
          ? 'No hay ningún pánico activo.'
          : 'No panic is active.',
    );
    return true;
  }
  // start
  const minutes = i.options.getInteger('minutes', true);
  if (!isPanicDuration(minutes)) {
    await replyError(i, { en: 'Choose 15, 30 or 60 minutes.', es: 'Elige 15, 30 o 60 minutos.' });
    return true;
  }
  if (getTempMode(guild.id, 'panic')) {
    await replyError(i, {
      en: 'Panic is already active. Use /panic end first.',
      es: 'Ya hay un pánico activo. Usa /panic end primero.',
    });
    return true;
  }
  const logId =
    (await getAntiNukeSettings(guild.id)).logChannelId ?? (await raidLogChannelId(guild));
  const picked: GuildBasedChannel[] = [];
  for (let n = 1; n <= PANIC_MAX_CHANNELS; n += 1) {
    const option = i.options.getChannel('channel_' + n);
    if (!option) continue;
    const channel = await guild.channels.fetch(option.id).catch(() => null);
    if (channel && !picked.some((c) => c.id === channel.id)) picked.push(channel);
  }
  const lockAll = !picked.length && i.options.getBoolean('lock_all') === true;
  const candidates = lockAll ? [...(await guild.channels.fetch()).values()] : picked;
  const skipped: string[] = [];
  const snapshots: RaidOverwriteSnapshot[] = [];
  for (const channel of candidates) {
    if (!channel || channel.id === logId) continue;
    if (!lockable(channel, guild)) {
      if (!lockAll) skipped.push(channel.id);
      continue;
    }
    snapshots.push(snapshot(channel, guild));
  }
  const joinStrict = i.options.getBoolean('join_gate_strict') ?? true;
  const zeroTolerance = i.options.getBoolean('zero_tolerance') ?? true;
  const now = Date.now();
  const mode: TempMode = {
    guildId: guild.id,
    kind: 'panic',
    startedAt: now,
    expiresAt: now + minutes * 60_000,
    createdBy: i.user.id,
    channels: snapshots,
    joinStrict,
    zeroTolerance,
    reason: 'manual /panic',
  };
  let persisted = false;
  try {
    ({ persisted } = await startTempMode(i.client, guild, mode));
  } catch (error) {
    await replyError(i, {
      en: 'Panic could not start: ' + (error instanceof Error ? error.message : 'unknown error'),
      es: 'No se pudo activar el pánico: ' + (error instanceof Error ? error.message : 'error'),
    });
    return true;
  }
  await recordDashboardChange(
    guild.id,
    { id: i.user.id, username: i.user.username },
    'panic.started',
    'Panic mode started',
    { minutes, channels: snapshots.length, joinStrict, zeroTolerance },
  ).catch(() => undefined);
  const until = Math.floor(mode.expiresAt / 1000);
  const named = snapshots.length
    ? ' (' + snapshots.map((snap) => '<#' + snap.channelId + '>').join(', ') + ')'
    : '';
  const lines = es
    ? [
        'Pánico activo hasta <t:' + until + ':t> (<t:' + until + ':R>). Todo se restaura solo.',
        '• Canales bloqueados: ' + snapshots.length + (lockAll ? ' (todos)' : named),
        '• Join Gate estricto: ' +
          (joinStrict ? 'sí, todos los nuevos pasan la verificación' : 'no'),
        '• Anti-nuke tolerancia cero: ' +
          (zeroTolerance ? 'sí, una acción destructiva basta' : 'no'),
      ]
    : [
        'Panic active until <t:' +
          until +
          ':t> (<t:' +
          until +
          ':R>). Everything restores on its own.',
        '• Channels locked: ' + snapshots.length + (lockAll ? ' (all)' : named),
        '• Join Gate strict: ' + (joinStrict ? 'yes, every new member is verified' : 'no'),
        '• Anti-nuke zero tolerance: ' +
          (zeroTolerance ? 'yes, one destructive action is enough' : 'no'),
      ];
  if (skipped.length)
    lines.push(
      (es ? '• Omitidos (sin permisos): ' : '• Skipped (no permission): ') +
        skipped.map((id) => '<#' + id + '>').join(', '),
    );
  if (!persisted)
    lines.push(
      es
        ? '⚠️ No se pudo guardar el estado: si el bot se reinicia antes, usa /panic end o revisa los canales.'
        : '⚠️ State could not be saved: if the bot restarts first, run /panic end or check the channels.',
    );
  const logRef = await postLog(
    guild,
    new EmbedBuilder()
      .setColor(0xe74c3c)
      .setTitle(es ? 'Hexguard · Pánico activado' : 'Hexguard · Panic activated')
      .setDescription(
        (es ? 'Activado por <@' : 'Started by <@') + i.user.id + '>.\n' + lines.join('\n'),
      )
      .setTimestamp(),
    'panic',
  );
  if (logRef) {
    mode.logMessage = logRef;
    await persist(mode).catch(() => undefined);
  }
  await i.editReply({
    content: lines.join('\n'),
    components: [endButton(guild.id, 'panic', es)],
  });
  // The ephemeral reply also carries the End button; its token is valid for 15 minutes.
  const expiresAt = Date.now() + 14 * 60_000;
  panicReplyDisablers.set(guild.id, async () => {
    if (Date.now() > expiresAt) return;
    const message = await i.fetchReply();
    await i.editReply({ components: disableAllButtons(message.components) });
  });
  return true;
}

export async function handleTempModeButton(i: ButtonInteraction) {
  const [, , kind, guildId] = i.customId.split(':');
  const es = i.locale.toLowerCase().startsWith('es');
  const guild = i.client.guilds.cache.get(guildId ?? '');
  if (!guild || (kind !== 'panic' && kind !== 'strict')) {
    await i.reply({
      content: es ? 'Servidor no disponible.' : 'Server unavailable.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const member = await guild.members.fetch(i.user.id).catch(() => null);
  const allowed =
    (await memberCanControl(guild, member, i.user.id)) ||
    (kind === 'strict' && Boolean(member?.permissions.has(PermissionFlagsBits.ManageGuild)));
  if (!allowed) {
    await i.reply({
      content: es
        ? 'Solo el dueño o un admin de confianza puede terminarlo.'
        : 'Only the owner or a trusted admin can end it.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  await i.deferUpdate();
  const ended = await endTempMode(guild, kind, i.user.id);
  await i.editReply({ components: disableAllButtons(i.message.components) }).catch(() => undefined);
  await i.followUp({
    flags: MessageFlags.Ephemeral,
    content: ended
      ? es
        ? 'Terminado y restaurado' +
          (ended.channelNames ? ' (' + ended.channelNames + ')' : '') +
          (ended.failures.length ? ' salvo: ' + ended.failures.join('; ') : '.')
        : 'Ended and restored' +
          (ended.channelNames ? ' (' + ended.channelNames + ')' : '') +
          (ended.failures.length ? ' except: ' + ended.failures.join('; ') : '.')
      : es
        ? 'Ya había terminado.'
        : 'It had already ended.',
  });
}

export function registerTempModes(client: Client) {
  client.once(Events.ClientReady, async (ready) => {
    if (!configured()) return;
    try {
      const rows = (await db('guild_temp_modes?select=*')) as Row[];
      for (const row of rows) {
        const mode = rowToMode(row);
        if (!mode) continue;
        const guild = ready.guilds.cache.get(mode.guildId);
        if (!guild) continue;
        modes.set(key(mode.guildId, mode.kind), mode);
        if (mode.expiresAt <= Date.now()) {
          await endTempMode(guild, mode.kind, 'automatic-expiry').catch((error) =>
            console.error('Temporary mode startup restore failed for ' + mode.guildId, error),
          );
        } else schedule(client, mode);
      }
    } catch (error) {
      console.error('Temporary modes could not be loaded on startup:', error);
    }
  });
}
