import {
  AuditLogEvent,
  ChannelType,
  Events,
  UserFlags,
  PermissionFlagsBits,
  type Client,
  type Guild,
  type GuildBasedChannel,
} from 'discord.js';
import { emoji } from './emojis.js';
import {
  HierarchyNotifier,
  checkGuildHierarchy,
  formatHierarchyResolved,
  formatHierarchyWarning,
} from './role-hierarchy.js';

type MonitorOptions = {
  /** Saved security log channel (Anti-nuke / Raid), or null when none is set. */
  getLogChannelId: (guildId: string) => Promise<string | null>;
  debounceMs?: number;
  periodicMs?: number;
};

/** Permissions whose sudden appearance on a role is worth an owner DM. */
export const DRIFT_DANGEROUS_PERMISSIONS: [bigint, string, string][] = [
  [PermissionFlagsBits.Administrator, 'Administrator', 'Administrador'],
  [PermissionFlagsBits.ManageGuild, 'Manage Server', 'Gestionar servidor'],
  [PermissionFlagsBits.ManageRoles, 'Manage Roles', 'Gestionar roles'],
  [PermissionFlagsBits.ManageChannels, 'Manage Channels', 'Gestionar canales'],
  [PermissionFlagsBits.ManageWebhooks, 'Manage Webhooks', 'Gestionar webhooks'],
  [PermissionFlagsBits.BanMembers, 'Ban Members', 'Banear miembros'],
  [PermissionFlagsBits.KickMembers, 'Kick Members', 'Expulsar miembros'],
  [PermissionFlagsBits.MentionEveryone, 'Mention @everyone', 'Mencionar @everyone'],
  [PermissionFlagsBits.ModerateMembers, 'Timeout Members', 'Aislar temporalmente'],
];

export function gainedDangerousPermissions(oldBits: bigint, newBits: bigint, es = false) {
  return DRIFT_DANGEROUS_PERMISSIONS.filter(
    ([bit]) => (newBits & bit) === bit && (oldBits & bit) !== bit,
  ).map(([, en, esName]) => (es ? esName : en));
}

export function movedAboveBot(oldPosition: number, newPosition: number, botPosition: number) {
  return oldPosition < botPosition && newPosition > botPosition;
}

export type DriftAlert =
  | { type: 'perms'; roleId: string; roleName: string; gained: string[] }
  | { type: 'above'; roleId: string; roleName: string }
  | { type: 'bot'; botId: string; botName: string };

export function formatDriftAlert(
  alert: DriftAlert,
  input: { serverName: string; executorId: string | null; es: boolean; prefix?: string },
) {
  const es = input.es;
  const who = input.executorId
    ? '<@' + input.executorId + '>'
    : es
      ? 'alguien (no aparece en el registro de auditoría)'
      : 'someone (not in the audit log)';
  const head = (input.prefix ? input.prefix + ' ' : '') + '**' + input.serverName + '**: ';
  if (alert.type === 'perms')
    return (
      head +
      (es ? 'el rol @' : 'role @') +
      alert.roleName +
      (es ? ' ha ganado permisos peligrosos: ' : ' gained dangerous permissions: ') +
      alert.gained.join(', ') +
      '.\n' +
      (es ? 'Quién: ' : 'Who: ') +
      who +
      '\n' +
      (es
        ? 'Por qué importa: cualquiera con ese rol puede ahora borrar, banear o dar más permisos. Si no lo esperabas, quítalos.'
        : 'Why it matters: anyone with that role can now delete, ban or hand out more permissions. If you did not expect this, remove them.')
    );
  if (alert.type === 'above')
    return (
      head +
      (es ? 'el rol @' : 'role @') +
      alert.roleName +
      (es ? ' se ha movido por encima de Hexguard.' : ' was moved above Hexguard.') +
      '\n' +
      (es ? 'Quién: ' : 'Who: ') +
      who +
      '\n' +
      (es
        ? 'Por qué importa: Hexguard no puede aislar ni quitar roles a quien tenga un rol más alto que el suyo.'
        : 'Why it matters: Hexguard cannot contain or remove roles from anyone whose role is higher than its own.')
    );
  return (
    head +
    (es ? 'se ha añadido un bot no verificado: ' : 'an unverified bot was added: ') +
    alert.botName +
    ' (`' +
    alert.botId +
    '`).\n' +
    (es ? 'Quién: ' : 'Who: ') +
    who +
    '\n' +
    (es
      ? 'Por qué importa: los bots no verificados son la vía más común de los nukes. Revisa sus permisos o expúlsalo si no lo conoces.'
      : 'Why it matters: unverified bots are the most common way servers get nuked. Check its permissions or kick it if you do not know it.')
  );
}

export function guildLocale(guild: Guild): 'en' | 'es' {
  return guild.preferredLocale?.toLowerCase().startsWith('es') ? 'es' : 'en';
}

function canPost(channel: GuildBasedChannel | undefined | null, guild: Guild) {
  const me = guild.members.me;
  if (!channel || !me) return false;
  if (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement) {
    return false;
  }
  const permissions = channel.permissionsFor(me);
  return Boolean(
    permissions?.has(PermissionFlagsBits.ViewChannel) &&
      permissions.has(PermissionFlagsBits.SendMessages),
  );
}

/** Sends to the saved #hex-logs channel, or to the owner by DM when there is none. */
export async function deliverHierarchyMessage(
  guild: Guild,
  content: string,
  logChannelId: string | null,
): Promise<'log' | 'dm' | 'failed'> {
  const allowedMentions = { parse: [] as never[] };
  const channel = logChannelId ? guild.channels.cache.get(logChannelId) : null;
  if (channel && canPost(channel, guild) && 'send' in channel) {
    try {
      await channel.send({ content, allowedMentions });
      return 'log';
    } catch {
      // Fall back to the owner DM below.
    }
  }
  try {
    const owner = await guild.fetchOwner();
    // Role mentions don't render in DMs, so show names there.
    const dmContent = content.replace(/<@&(\d+)>/g, (_, id: string) => {
      const role = guild.roles.cache.get(id);
      return role ? '@' + role.name : '@role';
    });
    await owner.send({ content: dmContent, allowedMentions });
    return 'dm';
  } catch {
    return 'failed';
  }
}

export function registerHierarchyMonitor(client: Client, options: MonitorOptions) {
  const notifier = new HierarchyNotifier();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const joinTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const joinWindow = new Set<string>();
  const debounceMs = options.debounceMs ?? 5_000;

  const evaluate = async (guild: Guild, reason: 'join' | 'change' | 'periodic') => {
    const check = checkGuildHierarchy(guild);
    if (!check) return;
    const decision = notifier.decide(guild.id, check.signature);
    if (decision === 'none') return;
    const locale = guildLocale(guild);
    const logChannelId = await options.getLogChannelId(guild.id).catch(() => null);
    if (decision === 'resolved') {
      // Only worth saying in the log channel; never DM the owner just to say "fixed".
      if (!logChannelId) return;
      const channel = guild.channels.cache.get(logChannelId);
      if (channel && canPost(channel, guild) && 'send' in channel) {
        await channel
          .send({
            content: formatHierarchyResolved(locale, emoji('shieldOk')),
            allowedMentions: { parse: [] },
          })
          .catch(() => undefined);
      }
      return;
    }
    const content = formatHierarchyWarning(check, locale, {
      serverName: reason === 'join' || !logChannelId ? guild.name : undefined,
      prefix: emoji('warning'),
    });
    const delivered = await deliverHierarchyMessage(guild, content, logChannelId);
    if (delivered === 'failed') {
      console.warn('Role hierarchy warning could not be delivered for guild ' + guild.id);
    }
  };

  const schedule = (guild: Guild | null | undefined) => {
    if (!guild || joinWindow.has(guild.id)) return;
    const previous = timers.get(guild.id);
    if (previous) clearTimeout(previous);
    const timer = setTimeout(() => {
      timers.delete(guild.id);
      void evaluate(guild, 'change').catch((error) =>
        console.error('Role hierarchy check failed for guild ' + guild.id + ':', error),
      );
    }, debounceMs);
    timer.unref?.();
    timers.set(guild.id, timer);
  };

  client.once(Events.ClientReady, (c) => {
    // Prime silently so a restart doesn't re-send warnings to every server.
    for (const guild of c.guilds.cache.values()) {
      const check = checkGuildHierarchy(guild);
      if (check) notifier.prime(guild.id, check.signature);
    }
    const periodic = setInterval(
      () => {
        for (const guild of c.guilds.cache.values()) {
          void evaluate(guild, 'periodic').catch(() => undefined);
        }
      },
      options.periodicMs ?? 60 * 60 * 1000,
    );
    periodic.unref?.();
  });

  client.on(Events.GuildCreate, (guild) => {
    // Discord may emit several role/member updates while Hexguard's join state settles.
    // Hold all hierarchy checks for this guild and evaluate once at the end of the window.
    joinWindow.add(guild.id);
    const timer = setTimeout(() => {
      joinTimers.delete(guild.id);
      joinWindow.delete(guild.id);
      void evaluate(guild, 'join').catch((error) =>
        console.error('Role hierarchy check on join failed for guild ' + guild.id + ':', error),
      );
    }, 60_000);
    timer.unref?.();
    joinTimers.set(guild.id, timer);
  });
  client.on(Events.GuildDelete, (guild) => {
    const joinTimer = joinTimers.get(guild.id);
    if (joinTimer) clearTimeout(joinTimer);
    joinTimers.delete(guild.id);
    joinWindow.delete(guild.id);
    const changeTimer = timers.get(guild.id);
    if (changeTimer) clearTimeout(changeTimer);
    timers.delete(guild.id);
    notifier.forget(guild.id);
  });

  // ---- Permission-drift watchdog: owner DM with what changed, who did it and why it matters ----
  const recentDrift = new Map<string, number>();
  const sendDrift = async (guild: Guild, alert: DriftAlert, executorId: string | null) => {
    if (executorId && (executorId === guild.ownerId || executorId === client.user?.id)) return;
    const dedupe =
      guild.id + ':' + alert.type + ':' + (alert.type === 'bot' ? alert.botId : alert.roleId);
    const now = Date.now();
    if ((recentDrift.get(dedupe) ?? 0) > now - 60_000) return;
    recentDrift.set(dedupe, now);
    if (recentDrift.size > 5000)
      for (const [k, t] of recentDrift) if (t < now - 60_000) recentDrift.delete(k);
    const es = guildLocale(guild) === 'es';
    const content = formatDriftAlert(alert, {
      serverName: guild.name,
      executorId,
      es,
      prefix: emoji('warning'),
    });
    const owner = await guild.fetchOwner().catch(() => null);
    await owner?.send({ content, allowedMentions: { parse: [] } }).catch(() => undefined);
    const logChannelId = await options.getLogChannelId(guild.id).catch(() => null);
    const channel = logChannelId ? guild.channels.cache.get(logChannelId) : null;
    if (channel && canPost(channel, guild) && 'send' in channel)
      await channel.send({ content, allowedMentions: { parse: [] } }).catch(() => undefined);
  };
  client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
    void (async () => {
      if (entry.action === AuditLogEvent.RoleUpdate && entry.targetId) {
        const change = entry.changes.find((item) => item.key === 'permissions');
        if (!change) return;
        const toBig = (value: unknown) => {
          try {
            return BigInt(String(value ?? '0'));
          } catch {
            return 0n;
          }
        };
        const es = guildLocale(guild) === 'es';
        const gained = gainedDangerousPermissions(toBig(change.old), toBig(change.new), es);
        if (!gained.length) return;
        const role = guild.roles.cache.get(entry.targetId);
        if (role?.managed) return;
        await sendDrift(
          guild,
          { type: 'perms', roleId: entry.targetId, roleName: role?.name ?? entry.targetId, gained },
          entry.executorId,
        );
      } else if (entry.action === AuditLogEvent.BotAdd && entry.targetId) {
        const bot = await client.users.fetch(entry.targetId, { force: true }).catch(() => null);
        if (!bot) return;
        const flags = bot.flags ?? (await bot.fetchFlags().catch(() => null));
        if (flags?.has(UserFlags.VerifiedBot)) return;
        await sendDrift(
          guild,
          { type: 'bot', botId: bot.id, botName: bot.username },
          entry.executorId,
        );
      }
    })().catch((error) => console.warn('Permission-drift check failed for ' + guild.id, error));
  });
  client.on(Events.GuildRoleCreate, (role) => schedule(role.guild));
  client.on(Events.GuildRoleDelete, (role) => schedule(role.guild));
  client.on(Events.GuildRoleUpdate, (oldRole, newRole) => {
    const botTop = newRole.guild.members.me?.roles.highest;
    if (
      botTop &&
      newRole.id !== botTop.id &&
      !newRole.managed &&
      movedAboveBot(oldRole.position, newRole.position, botTop.position)
    ) {
      void (async () => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const logs = await newRole.guild
          .fetchAuditLogs({ type: AuditLogEvent.RoleUpdate, limit: 5 })
          .catch(() => null);
        const entry = logs?.entries.find(
          (item) => item.targetId === newRole.id && Date.now() - item.createdTimestamp < 30_000,
        );
        await sendDrift(
          newRole.guild,
          { type: 'above', roleId: newRole.id, roleName: newRole.name },
          entry?.executorId ?? null,
        );
      })().catch(() => undefined);
    }
    if (
      oldRole.position !== newRole.position ||
      oldRole.permissions.bitfield !== newRole.permissions.bitfield
    ) {
      schedule(newRole.guild);
    }
  });
  client.on(Events.GuildMemberUpdate, (oldMember, newMember) => {
    if (newMember.id !== client.user?.id) return;
    if (oldMember.roles.cache.size !== newMember.roles.cache.size || oldMember.partial) {
      schedule(newMember.guild);
    }
  });
}
