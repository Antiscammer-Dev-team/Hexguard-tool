import { formatSecurityTactic, getAntiNukeTactic } from './tactics.js';
import type { AntiNukeResponseAction } from './antinuke-actions.js';
import {
  AuditLogEvent,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  PermissionsBitField,
  type Guild,
  type GuildAuditLogsEntry,
} from 'discord.js';

export const DEFAULT_ANTINUKE_SETTINGS = {
  enabled: false,
  logChannelId: null as string | null,
  channelDeleteThreshold: 3,
  channelCreateThreshold: 5,
  roleDeleteThreshold: 3,
  roleCreateThreshold: 5,
  banKickThreshold: 5,
  windowSeconds: 60,
  cooldownSeconds: 60,
  trustedUserIds: [] as string[],
  trustedRoleIds: [] as string[],
  actionsEnabled: false,
  dryRun: true,
  responseAction: 'none' as AntiNukeResponseAction,
  quarantineRoleId: null as string | null,
  timeoutMinutes: 60,
  rollbackMode: 'cleanup_and_restore' as 'off' | 'cleanup' | 'cleanup_and_restore',
};

export type AntiNukeSettings = typeof DEFAULT_ANTINUKE_SETTINGS;
export type AntiNukeEventKind =
  | 'channel-delete'
  | 'channel-create'
  | 'channel-update'
  | 'role-delete'
  | 'role-create'
  | 'ban-kick'
  | 'bot-add'
  | 'webhook-create'
  | 'administrator-grant'
  | 'dangerous-permission-grant';

export type AntiNukeAlert = {
  guildId: string;
  executorId: string;
  targetId: string | null;
  kind: AntiNukeEventKind;
  count: number;
  threshold: number;
  windowSeconds: number;
  immediate: boolean;
  /** Guild-burst only: every non-trusted actor that contributed deletions in the window. */
  burstActorIds?: string[];
};

// Critical permissions can wreck a server on their own; granting them is treated as an
// immediate nuke signal. Elevated moderation permissions (ManageMessages, ManageThreads,
// ManageNicknames, MentionEveryone, …) are granted by normal mods every day, so they no longer
// trigger an automatic response on their own (avoids friendly-fire kicks).
const dangerousPermissions = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
].reduce((bits, permission) => bits | permission, 0n);

function asBigInt(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return BigInt(value);
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    try {
      return BigInt(value);
    } catch {
      return 0n;
    }
  }
  if (value instanceof PermissionsBitField) return value.bitfield;
  return 0n;
}

function permissionGrant(
  bits: bigint,
): 'administrator-grant' | 'dangerous-permission-grant' | null {
  if ((bits & PermissionFlagsBits.Administrator) !== 0n) {
    return 'administrator-grant';
  }
  return (bits & dangerousPermissions) !== 0n ? 'dangerous-permission-grant' : null;
}

function addedRolePermission(entry: GuildAuditLogsEntry, guild: Guild) {
  const added = entry.changes.find((change) => change.key === '$add')?.new;
  if (!Array.isArray(added)) return null;
  for (const value of added) {
    if (!value || typeof value !== 'object' || !('id' in value)) continue;
    const role = guild.roles.cache.get(String(value.id));
    if (!role) continue;
    const kind = permissionGrant(role.permissions.bitfield);
    if (kind) return kind;
  }
  return null;
}

function isBotTarget(entry: GuildAuditLogsEntry): boolean {
  const target = entry.target as { bot?: unknown } | null;
  return Boolean(target && typeof target === 'object' && target.bot === true);
}

/** Members removed by a single prune from which it counts as a mass kick on its own. */
export const MASS_PRUNE_MEMBERS = 10;

export function classifyAntiNukeEntry(
  entry: GuildAuditLogsEntry,
  guild: Guild,
): { kind: AntiNukeEventKind; immediate: boolean } | null {
  switch (entry.action) {
    case AuditLogEvent.ChannelDelete:
      return { kind: 'channel-delete', immediate: false };
    case AuditLogEvent.ChannelCreate:
      return { kind: 'channel-create', immediate: false };
    case AuditLogEvent.ChannelUpdate:
      // Mass renames are a common nuke pattern (every channel renamed + @everyone).
      return entry.changes.some((item) => item.key === 'name')
        ? { kind: 'channel-update', immediate: false }
        : null;
    case AuditLogEvent.RoleDelete:
      return { kind: 'role-delete', immediate: false };
    case AuditLogEvent.RoleCreate: {
      const change = entry.changes.find((item) => item.key === 'permissions');
      const kind = change ? permissionGrant(asBigInt(change.new)) : null;
      return kind ? { kind, immediate: true } : { kind: 'role-create', immediate: false };
    }
    case AuditLogEvent.ChannelOverwriteCreate:
    case AuditLogEvent.ChannelOverwriteUpdate: {
      const change = entry.changes.find((item) => item.key === 'allow');
      const gained = change ? asBigInt(change.new) & ~asBigInt(change.old) : 0n;
      const kind = permissionGrant(gained);
      return kind ? { kind, immediate: true } : null;
    }
    case AuditLogEvent.MemberBanAdd:
    case AuditLogEvent.MemberKick:
      // Removing a bot (often the protection bot) is treated as immediate.
      return { kind: 'ban-kick', immediate: isBotTarget(entry) };
    case AuditLogEvent.MemberPrune: {
      // One entry can remove hundreds of members, so the size decides, not the entry count.
      const removed = Number((entry.extra as { removed?: unknown } | null)?.removed ?? 0);
      return { kind: 'ban-kick', immediate: removed >= MASS_PRUNE_MEMBERS };
    }
    case AuditLogEvent.BotAdd:
      return { kind: 'bot-add', immediate: true };
    case AuditLogEvent.WebhookCreate:
      return { kind: 'webhook-create', immediate: false };
    case AuditLogEvent.RoleUpdate: {
      const change = entry.changes.find((item) => item.key === 'permissions');
      if (!change) return null;
      const gained = asBigInt(change.new) & ~asBigInt(change.old);
      const kind = permissionGrant(gained);
      return kind ? { kind, immediate: true } : null;
    }
    case AuditLogEvent.MemberRoleUpdate: {
      const kind = addedRolePermission(entry, guild);
      return kind ? { kind, immediate: true } : null;
    }
    default:
      return null;
  }
}

export function isSelfAction(
  actorId: string | null | undefined,
  selfId: string | null | undefined,
): boolean {
  return Boolean(actorId && selfId && actorId === selfId);
}

export function isAntiNukeTrusted(
  executorId: string,
  ownerId: string,
  trustedUserIds: string[],
  ownerExempt = true,
  selfId?: string | null,
): boolean {
  return (
    isSelfAction(executorId, selfId) ||
    (executorId === ownerId ? ownerExempt : trustedUserIds.includes(executorId))
  );
}

export type AntiNukeNearLimit = { kind: AntiNukeEventKind; count: number; threshold: number };
export type AntiNukeDetection = {
  /** Set once per window when the executor is exactly one action below a per-kind limit (≥3). */
  nearLimit?: AntiNukeNearLimit;
  alert: AntiNukeAlert | null;
  qualified: boolean;
  event: AntiNukeAlert | null;
};

/** Slow "silent" nukes: per-hour cap = per-window threshold × this factor. */
export const HOURLY_THRESHOLD_FACTOR = 3;
const HOUR_MS = 60 * 60 * 1000;
const MAX_HOURLY_SAMPLES = 200;

/** Webhook creation is routine for integrations; only a burst counts as a nuke signal. */
export const WEBHOOK_CREATE_THRESHOLD = 3;
/**
 * Split-vector nukes spread actions across kinds (2 channels + 2 roles + 4 bans…) to stay under
 * every per-kind threshold. Destructive actions by one executor are also counted together.
 */
export const COMPOSITE_THRESHOLD = 8;
const COMPOSITE_KINDS: ReadonlySet<AntiNukeEventKind> = new Set<AntiNukeEventKind>([
  'channel-delete',
  'channel-create',
  'channel-update',
  'role-delete',
  'role-create',
  'ban-kick',
  'webhook-create',
]);
/**
 * Slow split-vector nukes: destructive actions by one executor across kinds, counted per hour.
 * Only destructive kinds count (not creates/edits) so normal setup work never trips it.
 */
export const HOURLY_COMPOSITE_THRESHOLD = 16;
/**
 * Scales with the guild's own limits so servers that raised thresholds (big mod teams, ban
 * waves after raids) are not tripped, while defaults (3/3/5) keep exactly 16 per hour.
 */
export function hourlyCompositeThreshold(settings: AntiNukeSettings) {
  const sum =
    settings.channelDeleteThreshold + settings.roleDeleteThreshold + settings.banKickThreshold;
  return Math.max(HOURLY_COMPOSITE_THRESHOLD, Math.floor((sum * HOURLY_THRESHOLD_FACTOR) / 2));
}
const HOURLY_COMPOSITE_KINDS: ReadonlySet<AntiNukeEventKind> = new Set<AntiNukeEventKind>([
  'channel-delete',
  'role-delete',
  'ban-kick',
]);
/**
 * Multi-actor nukes: several compromised non-trusted accounts each stay under their own limits.
 * Channel/role deletions by all non-trusted actors in a guild are summed per window; the breaker
 * only fires when at least 2 different actors contributed (one actor is already covered above).
 */
export const GUILD_BURST_THRESHOLD = 6;
/** Two actors each at their own per-kind limit; never lower than 6. Bans never count here. */
export function guildBurstThreshold(settings: AntiNukeSettings) {
  return Math.max(
    GUILD_BURST_THRESHOLD,
    2 * Math.max(settings.channelDeleteThreshold, settings.roleDeleteThreshold),
  );
}
const GUILD_BURST_KINDS: ReadonlySet<AntiNukeEventKind> = new Set<AntiNukeEventKind>([
  'channel-delete',
  'role-delete',
]);
const MAX_TRACKED_KEYS = 5000;
const COOLDOWN_RETENTION_MS = 24 * HOUR_MS;

export function hourlyThreshold(windowThreshold: number) {
  return windowThreshold <= 1 ? Infinity : windowThreshold * HOURLY_THRESHOLD_FACTOR;
}

export class AntiNukeWindow {
  private readonly events = new Map<string, number[]>();
  private readonly hourly = new Map<string, number[]>();
  private readonly guildBursts = new Map<string, { time: number; executorId: string }[]>();
  private readonly lastAlerts = new Map<string, number>();
  private readonly lastActions = new Map<string, number>();
  private readonly lastWarnings = new Map<string, number>();
  private lastPrune = 0;

  /** Drops stale keys so long-running processes don't grow these maps forever. */
  private prune(now: number, windowMs: number) {
    const total =
      this.events.size +
      this.hourly.size +
      this.guildBursts.size +
      this.lastAlerts.size +
      this.lastActions.size;
    if (total < MAX_TRACKED_KEYS && now - this.lastPrune < HOUR_MS) return;
    this.lastPrune = now;
    for (const [key, times] of this.events) {
      if (!times.some((time) => now - time < windowMs)) this.events.delete(key);
    }
    for (const [key, times] of this.hourly) {
      if (!times.some((time) => now - time < HOUR_MS)) this.hourly.delete(key);
    }
    for (const [key, samples] of this.guildBursts) {
      if (!samples.some((sample) => now - sample.time < windowMs)) this.guildBursts.delete(key);
    }
    // Cooldowns are capped well below a day, so older entries can never block anything.
    for (const map of [this.lastAlerts, this.lastActions, this.lastWarnings]) {
      for (const [key, time] of map) {
        if (now - time >= COOLDOWN_RETENTION_MS) map.delete(key);
      }
    }
  }

  recordEvent(
    guildId: string,
    executorId: string,
    kind: AntiNukeEventKind,
    settings: AntiNukeSettings,
    now = Date.now(),
    targetId: string | null = null,
    immediate = false,
  ): AntiNukeDetection {
    const key = guildId + ':' + executorId + ':' + kind;
    const windowMs = settings.windowSeconds * 1000;
    this.prune(now, windowMs);
    const timestamps = (this.events.get(key) ?? []).filter((time) => now - time < windowMs);
    timestamps.push(now);
    this.events.set(key, timestamps);
    let compositeCount = 0;
    if (COMPOSITE_KINDS.has(kind)) {
      const compositeKey = guildId + ':' + executorId + ':*';
      const composite = (this.events.get(compositeKey) ?? []).filter(
        (time) => now - time < windowMs,
      );
      composite.push(now);
      this.events.set(compositeKey, composite);
      compositeCount = composite.length;
    }
    const threshold =
      kind === 'channel-delete' || kind === 'channel-update'
        ? settings.channelDeleteThreshold
        : kind === 'channel-create'
          ? settings.channelCreateThreshold
          : kind === 'role-delete'
            ? settings.roleDeleteThreshold
            : kind === 'role-create'
              ? settings.roleCreateThreshold
              : kind === 'ban-kick'
                ? settings.banKickThreshold
                : kind === 'webhook-create'
                  ? WEBHOOK_CREATE_THRESHOLD
                  : 1;
    const hour = (this.hourly.get(key) ?? []).filter((time) => now - time < HOUR_MS);
    hour.push(now);
    this.hourly.set(key, hour.slice(-MAX_HOURLY_SAMPLES));
    const perHour = hourlyThreshold(threshold);
    let hourlyCompositeCount = 0;
    if (HOURLY_COMPOSITE_KINDS.has(kind)) {
      const hourlyCompositeKey = guildId + ':' + executorId + ':*';
      const hc = (this.hourly.get(hourlyCompositeKey) ?? []).filter((time) => now - time < HOUR_MS);
      hc.push(now);
      this.hourly.set(hourlyCompositeKey, hc.slice(-MAX_HOURLY_SAMPLES));
      hourlyCompositeCount = hc.length;
    }
    let burstCount = 0;
    let burstActors = 0;
    let burstActorIds: string[] = [];
    if (GUILD_BURST_KINDS.has(kind)) {
      const burst = (this.guildBursts.get(guildId) ?? []).filter(
        (sample) => now - sample.time < windowMs,
      );
      burst.push({ time: now, executorId });
      this.guildBursts.set(guildId, burst.slice(-MAX_HOURLY_SAMPLES));
      burstCount = burst.length;
      burstActorIds = [...new Set(burst.map((sample) => sample.executorId))];
      burstActors = burstActorIds.length;
    }
    const underWindow = !immediate && timestamps.length < threshold;
    const hourlyHit = underWindow && hour.length >= perHour;
    const compositeHit = underWindow && !hourlyHit && compositeCount >= COMPOSITE_THRESHOLD;
    const hourlyCompositeHit =
      underWindow &&
      !hourlyHit &&
      !compositeHit &&
      hourlyCompositeCount >= hourlyCompositeThreshold(settings);
    const guildBurstHit =
      underWindow &&
      !hourlyHit &&
      !compositeHit &&
      !hourlyCompositeHit &&
      burstActors >= 2 &&
      burstCount >= guildBurstThreshold(settings);
    if (underWindow && !hourlyHit && !compositeHit && !hourlyCompositeHit && !guildBurstHit) {
      if (threshold >= 3 && timestamps.length === threshold - 1) {
        const lastWarning = this.lastWarnings.get(key);
        if (lastWarning === undefined || now - lastWarning >= windowMs) {
          this.lastWarnings.set(key, now);
          return {
            alert: null,
            qualified: false,
            event: null,
            nearLimit: { kind, count: timestamps.length, threshold },
          };
        }
      }
      return { alert: null, qualified: false, event: null };
    }

    const event: AntiNukeAlert = {
      guildId,
      executorId,
      targetId,
      kind,
      count: hourlyHit
        ? hour.length
        : compositeHit
          ? compositeCount
          : hourlyCompositeHit
            ? hourlyCompositeCount
            : guildBurstHit
              ? burstCount
              : timestamps.length,
      threshold: hourlyHit
        ? perHour
        : compositeHit
          ? COMPOSITE_THRESHOLD
          : hourlyCompositeHit
            ? hourlyCompositeThreshold(settings)
            : guildBurstHit
              ? guildBurstThreshold(settings)
              : threshold,
      windowSeconds: hourlyHit || hourlyCompositeHit ? HOUR_MS / 1000 : settings.windowSeconds,
      immediate,
      ...(guildBurstHit ? { burstActorIds } : {}),
    };
    const lastAlert = this.lastAlerts.get(key);
    if (lastAlert !== undefined && now - lastAlert < settings.cooldownSeconds * 1000) {
      return { alert: null, qualified: true, event };
    }
    this.lastAlerts.set(key, now);
    return { alert: event, qualified: true, event };
  }

  record(
    guildId: string,
    executorId: string,
    kind: AntiNukeEventKind,
    settings: AntiNukeSettings,
    now = Date.now(),
    targetId: string | null = null,
    immediate = false,
  ): AntiNukeAlert | null {
    return this.recordEvent(guildId, executorId, kind, settings, now, targetId, immediate).alert;
  }

  claimAction(guildId: string, executorId: string, cooldownSeconds: number, now = Date.now()) {
    const key = guildId + ':' + executorId;
    const lastAction = this.lastActions.get(key);
    if (lastAction !== undefined && now - lastAction < cooldownSeconds * 1000) return false;
    this.lastActions.set(key, now);
    return true;
  }

  /** Frees a claim when the response failed for a transient reason, so the next event can retry. */
  releaseAction(guildId: string, executorId: string) {
    this.lastActions.delete(guildId + ':' + executorId);
  }

  /** Number of tracked keys across all maps (for tests and diagnostics). */
  get trackedKeys() {
    return (
      this.events.size +
      this.hourly.size +
      this.guildBursts.size +
      this.lastAlerts.size +
      this.lastActions.size
    );
  }

  clearGuild(guildId: string) {
    this.guildBursts.delete(guildId);
    for (const key of this.events.keys()) {
      if (key.startsWith(guildId + ':')) this.events.delete(key);
    }
    for (const key of this.hourly.keys()) {
      if (key.startsWith(guildId + ':')) this.hourly.delete(key);
    }
    for (const key of this.lastAlerts.keys()) {
      if (key.startsWith(guildId + ':')) this.lastAlerts.delete(key);
    }
    for (const key of this.lastActions.keys()) {
      if (key.startsWith(guildId + ':')) this.lastActions.delete(key);
    }
  }
}

const alertCopy: Record<AntiNukeEventKind, { en: string; es: string }> = {
  'channel-delete': { en: 'Channel deletions', es: 'Eliminaciones de canales' },
  'channel-create': { en: 'Channel creations', es: 'Creaciones de canales' },
  'channel-update': { en: 'Channel renames', es: 'Canales renombrados' },
  'role-delete': { en: 'Role deletions', es: 'Eliminaciones de roles' },
  'role-create': { en: 'Role creations', es: 'Creaciones de roles' },
  'ban-kick': { en: 'Bans or kicks', es: 'Baneos o expulsiones' },
  'bot-add': { en: 'Bot added', es: 'Bot añadido' },
  'webhook-create': { en: 'Webhook created', es: 'Webhook creado' },
  'administrator-grant': {
    en: 'Administrator permission granted',
    es: 'Permiso Administrator concedido',
  },
  'dangerous-permission-grant': {
    en: 'Dangerous permission granted',
    es: 'Permiso peligroso concedido',
  },
};

export function buildAntiNukeEmbed(alert: AntiNukeAlert, locale: 'en' | 'es') {
  const spanish = locale === 'es';
  const copy = alertCopy[alert.kind];
  return new EmbedBuilder()
    .setColor(alert.immediate ? 0xe74c3c : 0xf39c12)
    .setTitle(spanish ? 'Hexguard · alerta Anti-nuke' : 'Hexguard · Anti-nuke alert')
    .setDescription(
      spanish
        ? 'Se ha detectado actividad administrativa inusual. Por defecto, esta función solo avisa y no aplica castigos ni revierte cambios. Las acciones requieren activación explícita y desactivar el modo de prueba.'
        : 'Unusual administrative activity was detected. By default this feature only alerts and does not punish users or revert changes. Automated responses require explicit administrator opt-in and dry-run to be turned off.',
    )
    .addFields(
      {
        name: spanish ? 'Táctica' : 'Tactic',
        value: formatSecurityTactic(getAntiNukeTactic(alert.kind), locale),
        inline: true,
      },
      {
        name: spanish ? 'Ejecutor (ID)' : 'Executor (ID)',
        value: '`' + alert.executorId + '`',
        inline: true,
      },
      {
        name: spanish ? 'Actividad' : 'Activity',
        value: spanish ? copy.es : copy.en,
        inline: true,
      },
      {
        name: spanish ? 'Eventos detectados' : 'Events detected',
        value:
          String(alert.count) +
          (alert.immediate ? (spanish ? ' · inmediato' : ' · immediate') : ' / ' + alert.threshold),
        inline: true,
      },
      {
        name: spanish ? 'Ventana' : 'Window',
        value: alert.windowSeconds + (spanish ? ' s' : ' s'),
        inline: true,
      },
      ...(alert.targetId
        ? [
            {
              name: spanish ? 'Objetivo (ID)' : 'Target (ID)',
              value: '`' + alert.targetId + '`',
              inline: true,
            },
          ]
        : []),
    )
    .setFooter({
      text: spanish ? 'Hexguard · Solo alertas Anti-nuke' : 'Hexguard · Anti-nuke alerts only',
    })
    .setTimestamp();
}

export function validateAntiNukeSettings(
  input: Record<string, unknown>,
  guild: Guild,
  locale = 'en',
): { value: AntiNukeSettings } | { error: string } {
  const error = (english: string, spanish: string) =>
    locale.toLowerCase().startsWith('es') ? spanish : english;
  const enabled = input.enabled;
  const logChannelId = input.logChannelId;
  const numericFields = [
    ['channelDeleteThreshold', 1, 100],
    ['channelCreateThreshold', 1, 100],
    ['roleDeleteThreshold', 1, 100],
    ['roleCreateThreshold', 1, 100],
    ['banKickThreshold', 1, 100],
    ['windowSeconds', 10, 3600],
    ['cooldownSeconds', 10, 3600],
  ] as const;
  if (typeof enabled !== 'boolean') {
    return {
      error: error(
        'Anti-nuke enabled must be a boolean.',
        'El estado de Anti-nuke debe ser verdadero o falso.',
      ),
    };
  }
  if (logChannelId !== null && typeof logChannelId !== 'string') {
    return {
      error: error(
        'Select a valid text log channel.',
        'Selecciona un canal de texto válido para los avisos.',
      ),
    };
  }
  if (enabled && !logChannelId) {
    return {
      error: error(
        'Choose a log channel before enabling Anti-nuke.',
        'Selecciona un canal de logs antes de activar Anti-nuke.',
      ),
    };
  }
  const logChannel =
    typeof logChannelId === 'string' ? guild.channels.cache.get(logChannelId) : null;
  if (
    typeof logChannelId === 'string' &&
    logChannel?.type !== ChannelType.GuildText &&
    logChannel?.type !== ChannelType.GuildAnnouncement
  ) {
    return {
      error: error(
        'The log channel must be a text or announcement channel in this server.',
        'El canal de logs debe ser un canal de texto o anuncios de este servidor.',
      ),
    };
  }
  const fieldLabels: Record<string, [string, string]> = {
    channelDeleteThreshold: ['Channel deletion threshold', 'Umbral de eliminación de canales'],
    channelCreateThreshold: ['Channel creation threshold', 'Umbral de creación de canales'],
    roleDeleteThreshold: ['Role deletion threshold', 'Umbral de eliminación de roles'],
    roleCreateThreshold: ['Role creation threshold', 'Umbral de creación de roles'],
    banKickThreshold: ['Ban/kick threshold', 'Umbral de baneos/expulsiones'],
    windowSeconds: ['Sliding window', 'Ventana deslizante'],
    cooldownSeconds: ['Alert cooldown', 'Enfriamiento de alertas'],
  };
  const values: Record<string, number> = {};
  for (const [key, min, max] of numericFields) {
    const value =
      input[key] ??
      (key === 'channelCreateThreshold' || key === 'roleCreateThreshold' ? 5 : undefined);
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
      const label = fieldLabels[key] ?? [key, key];
      return {
        error: error(
          label[0] + ' must be a whole number between ' + min + ' and ' + max + '.',
          label[1] + ' debe ser un número entero entre ' + min + ' y ' + max + '.',
        ),
      };
    }
    values[key] = value;
  }
  const trusted = input.trustedUserIds;
  if (
    !Array.isArray(trusted) ||
    trusted.length > 100 ||
    trusted.some((id) => typeof id !== 'string' || !/^\d{17,20}$/.test(id)) ||
    new Set(trusted).size !== trusted.length
  ) {
    return {
      error: error(
        'Trusted users must be up to 100 unique Discord user IDs.',
        'La lista de confianza admite hasta 100 IDs de Discord únicos.',
      ),
    };
  }
  const actionsEnabled = input.actionsEnabled === true;
  const dryRun = input.dryRun !== false;
  const allowedActions: AntiNukeResponseAction[] = [
    'none',
    'remove-roles',
    'quarantine',
    'timeout',
    'kick',
    'ban',
  ];
  const responseAction = input.responseAction ?? 'none';
  if (
    typeof responseAction !== 'string' ||
    !allowedActions.includes(responseAction as AntiNukeResponseAction)
  ) {
    return {
      error: error(
        'Select a supported response action.',
        'Selecciona una acción de respuesta válida.',
      ),
    };
  }
  if (actionsEnabled && !enabled) {
    return {
      error: error(
        'Enable Anti-nuke alert monitoring before enabling automated responses.',
        'Activa la supervisión Anti-nuke antes de habilitar respuestas automáticas.',
      ),
    };
  }
  const quarantineRoleId = input.quarantineRoleId ?? null;
  if (
    quarantineRoleId !== null &&
    (typeof quarantineRoleId !== 'string' || !guild.roles.cache.has(quarantineRoleId))
  ) {
    return {
      error: error(
        'Select an existing quarantine role.',
        'Selecciona un rol de cuarentena existente.',
      ),
    };
  }
  if (quarantineRoleId) {
    const role = guild.roles.cache.get(quarantineRoleId);
    if (!role || role.managed || role.id === guild.id) {
      return {
        error: error(
          'The quarantine role must be a regular server role.',
          'El rol de cuarentena debe ser un rol normal del servidor.',
        ),
      };
    }
  }
  if (actionsEnabled && responseAction === 'quarantine' && !quarantineRoleId) {
    return {
      error: error(
        'Configure a quarantine role before enabling this response.',
        'Configura un rol de cuarentena antes de activar esta respuesta.',
      ),
    };
  }
  const rollbackMode = input.rollbackMode ?? 'cleanup_and_restore';
  if (!['off', 'cleanup', 'cleanup_and_restore'].includes(String(rollbackMode))) {
    return {
      error: error('Select a valid rollback mode.', 'Selecciona un modo de rollback válido.'),
    };
  }
  const timeoutMinutes = input.timeoutMinutes ?? 60;
  if (
    typeof timeoutMinutes !== 'number' ||
    !Number.isSafeInteger(timeoutMinutes) ||
    timeoutMinutes < 1 ||
    timeoutMinutes > 40320
  ) {
    return {
      error: error(
        'Timeout must be between 1 minute and 28 days.',
        'El timeout debe estar entre 1 minuto y 28 días.',
      ),
    };
  }
  const trustedRoles = input.trustedRoleIds ?? [];
  if (
    !Array.isArray(trustedRoles) ||
    trustedRoles.length > 100 ||
    trustedRoles.some(
      (id) => typeof id !== 'string' || !/^\d{17,20}$/.test(id) || !guild.roles.cache.has(id),
    ) ||
    new Set(trustedRoles).size !== trustedRoles.length
  ) {
    return {
      error: error(
        'Trusted roles must be up to 100 unique role IDs from this server.',
        'Los roles de confianza deben ser hasta 100 IDs únicos de este servidor.',
      ),
    };
  }
  return {
    value: {
      enabled,
      logChannelId: logChannelId as string | null,
      channelDeleteThreshold: values.channelDeleteThreshold!,
      channelCreateThreshold: values.channelCreateThreshold!,
      roleDeleteThreshold: values.roleDeleteThreshold!,
      roleCreateThreshold: values.roleCreateThreshold!,
      banKickThreshold: values.banKickThreshold!,
      windowSeconds: values.windowSeconds!,
      cooldownSeconds: values.cooldownSeconds!,
      trustedUserIds: (trusted as string[]).filter((id) => id !== guild.ownerId),
      trustedRoleIds: (trustedRoles as string[]).filter((id) => id !== guild.id),
      actionsEnabled,
      dryRun,
      responseAction: responseAction as AntiNukeResponseAction,
      quarantineRoleId: quarantineRoleId as string | null,
      timeoutMinutes,
      rollbackMode: rollbackMode as AntiNukeSettings['rollbackMode'],
    },
  };
}

const RESPONSE_ACTION_STRENGTH: Record<AntiNukeResponseAction, number> = {
  none: 0,
  'remove-roles': 1,
  quarantine: 2,
  timeout: 3,
  kick: 4,
  ban: 5,
};

/**
 * What a settings change would weaken. Only the owner or a trusted admin may do these from the
 * dashboard, matching the bot's own rule for rollback mode.
 */
export function weakenedAntiNukeProtections(
  before: AntiNukeSettings,
  after: AntiNukeSettings,
  permanentTrustedUserIds: readonly string[] = before.trustedUserIds,
): string[] {
  const weakened: string[] = [];
  if (after.trustedUserIds.some((id) => !permanentTrustedUserIds.includes(id)))
    weakened.push('trustedUserIds');
  if (after.trustedRoleIds.some((id) => !before.trustedRoleIds.includes(id)))
    weakened.push('trustedRoleIds');
  if (after.rollbackMode !== before.rollbackMode) weakened.push('rollbackMode');
  if (before.enabled) {
    if (!after.enabled) weakened.push('enabled');
    const acted = before.actionsEnabled && !before.dryRun && before.responseAction !== 'none';
    if (acted && !(after.actionsEnabled && !after.dryRun && after.responseAction !== 'none'))
      weakened.push('responseAction');
    else if (
      acted &&
      RESPONSE_ACTION_STRENGTH[after.responseAction] <
        RESPONSE_ACTION_STRENGTH[before.responseAction]
    )
      weakened.push('responseAction');
    if (
      after.channelDeleteThreshold > before.channelDeleteThreshold ||
      after.channelCreateThreshold > before.channelCreateThreshold ||
      after.roleDeleteThreshold > before.roleDeleteThreshold ||
      after.roleCreateThreshold > before.roleCreateThreshold ||
      after.banKickThreshold > before.banKickThreshold
    )
      weakened.push('thresholds');
    // A shorter window drops events sooner, so a burst can stay under the same threshold.
    if (after.windowSeconds < before.windowSeconds) weakened.push('windowSeconds');
    if (after.cooldownSeconds > before.cooldownSeconds) weakened.push('cooldownSeconds');
  }
  return weakened;
}

export type AntiNukeSeverity = 'S1' | 'S2' | 'S3' | 'S4';

export function getAntiNukeSeverity(
  alert: Pick<AntiNukeAlert, 'kind' | 'count' | 'threshold'>,
): AntiNukeSeverity {
  if (alert.kind === 'ban-kick') {
    return 'S1';
  }
  if (alert.kind === 'channel-delete' || alert.kind === 'role-delete') {
    if (alert.count > alert.threshold * 2) {
      return 'S1';
    }
    return 'S2';
  }
  // Administrator is a full takeover: treat it like a destructive burst.
  if (alert.kind === 'administrator-grant') return 'S2';
  if (
    alert.kind === 'channel-create' ||
    alert.kind === 'role-create' ||
    alert.kind === 'channel-update' ||
    alert.kind === 'bot-add' ||
    alert.kind === 'dangerous-permission-grant' ||
    (alert.kind === 'webhook-create' && alert.count > 1)
  ) {
    return 'S3';
  }
  return 'S4';
}

export function shouldSendAntiNukeReminder(ownerResponse: unknown, remindedAt: unknown): boolean {
  return ownerResponse === 'pending' && !remindedAt;
}

export function getTemporaryTrustedExpiry(now = Date.now()): string {
  return new Date(now + 24 * 60 * 60 * 1000).toISOString();
}
