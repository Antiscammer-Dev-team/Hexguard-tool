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
  roleDeleteThreshold: 3,
  banKickThreshold: 5,
  windowSeconds: 60,
  cooldownSeconds: 60,
  trustedUserIds: [] as string[],
};

export type AntiNukeSettings = typeof DEFAULT_ANTINUKE_SETTINGS;
export type AntiNukeEventKind =
  | 'channel-delete'
  | 'role-delete'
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
};

const dangerousPermissions = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ManageThreads,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.ManageNicknames,
  PermissionFlagsBits.ManageGuildExpressions,
  PermissionFlagsBits.ManageEvents,
  PermissionFlagsBits.MentionEveryone,
  PermissionFlagsBits.ManageEmojisAndStickers,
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

export function classifyAntiNukeEntry(
  entry: GuildAuditLogsEntry,
  guild: Guild,
): { kind: AntiNukeEventKind; immediate: boolean } | null {
  switch (entry.action) {
    case AuditLogEvent.ChannelDelete:
      return { kind: 'channel-delete', immediate: false };
    case AuditLogEvent.RoleDelete:
      return { kind: 'role-delete', immediate: false };
    case AuditLogEvent.RoleCreate: {
      const change = entry.changes.find((item) => item.key === 'permissions');
      const kind = change ? permissionGrant(asBigInt(change.new)) : null;
      return kind ? { kind, immediate: true } : null;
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
      return { kind: 'ban-kick', immediate: false };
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

export function isAntiNukeTrusted(
  executorId: string,
  ownerId: string,
  trustedUserIds: string[],
): boolean {
  return executorId === ownerId || trustedUserIds.includes(executorId);
}

export class AntiNukeWindow {
  private readonly events = new Map<string, number[]>();
  private readonly lastAlerts = new Map<string, number>();

  record(
    guildId: string,
    executorId: string,
    kind: AntiNukeEventKind,
    settings: AntiNukeSettings,
    now = Date.now(),
    targetId: string | null = null,
    immediate = false,
  ): AntiNukeAlert | null {
    const key = guildId + ':' + executorId + ':' + kind;
    const windowMs = settings.windowSeconds * 1000;
    const timestamps = (this.events.get(key) ?? []).filter((time) => now - time < windowMs);
    timestamps.push(now);
    this.events.set(key, timestamps);
    const threshold =
      kind === 'channel-delete'
        ? settings.channelDeleteThreshold
        : kind === 'role-delete'
          ? settings.roleDeleteThreshold
          : kind === 'ban-kick'
            ? settings.banKickThreshold
            : 1;
    if (!immediate && timestamps.length < threshold) return null;
    const cooldownKey = immediate ? key : guildId + ':' + executorId + ':activity';
    const lastAlert = this.lastAlerts.get(cooldownKey);
    if (lastAlert !== undefined && now - lastAlert < settings.cooldownSeconds * 1000) {
      return null;
    }
    this.lastAlerts.set(cooldownKey, now);
    return {
      guildId,
      executorId,
      targetId,
      kind,
      count: timestamps.length,
      threshold,
      windowSeconds: settings.windowSeconds,
      immediate,
    };
  }

  clearGuild(guildId: string) {
    for (const key of this.events.keys()) {
      if (key.startsWith(guildId + ':')) this.events.delete(key);
    }
    for (const key of this.lastAlerts.keys())
      if (key.startsWith(guildId + ':')) this.lastAlerts.delete(key);
  }
}

const alertCopy: Record<AntiNukeEventKind, { en: string; es: string }> = {
  'channel-delete': { en: 'Channel deletions', es: 'Eliminaciones de canales' },
  'role-delete': { en: 'Role deletions', es: 'Eliminaciones de roles' },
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
        ? 'Se ha detectado una actividad administrativa inusual. Esta función solo avisa: no aplica castigos ni revierte cambios.'
        : 'Unusual administrative activity was detected. This feature only alerts: it does not punish users or revert changes.',
    )
    .addFields(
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
    ['roleDeleteThreshold', 1, 100],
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
    roleDeleteThreshold: ['Role deletion threshold', 'Umbral de eliminación de roles'],
    banKickThreshold: ['Ban/kick threshold', 'Umbral de baneos/expulsiones'],
    windowSeconds: ['Sliding window', 'Ventana deslizante'],
    cooldownSeconds: ['Alert cooldown', 'Enfriamiento de alertas'],
  };
  const values: Record<string, number> = {};
  for (const [key, min, max] of numericFields) {
    const value = input[key];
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
  return {
    value: {
      enabled,
      logChannelId: logChannelId as string | null,
      channelDeleteThreshold: values.channelDeleteThreshold!,
      roleDeleteThreshold: values.roleDeleteThreshold!,
      banKickThreshold: values.banKickThreshold!,
      windowSeconds: values.windowSeconds!,
      cooldownSeconds: values.cooldownSeconds!,
      trustedUserIds: (trusted as string[]).filter((id) => id !== guild.ownerId),
    },
  };
}
