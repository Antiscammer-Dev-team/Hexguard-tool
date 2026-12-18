import {
  ChannelType,
  Events,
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
    if (!guild) return;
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
    // Give Discord a moment to deliver Hexguard's own role and member data.
    const timer = setTimeout(() => {
      void evaluate(guild, 'join').catch((error) =>
        console.error('Role hierarchy check on join failed for guild ' + guild.id + ':', error),
      );
    }, 3_000);
    timer.unref?.();
  });
  client.on(Events.GuildDelete, (guild) => notifier.forget(guild.id));
  client.on(Events.GuildRoleCreate, (role) => schedule(role.guild));
  client.on(Events.GuildRoleDelete, (role) => schedule(role.guild));
  client.on(Events.GuildRoleUpdate, (oldRole, newRole) => {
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
