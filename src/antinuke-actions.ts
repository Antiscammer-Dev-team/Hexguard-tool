import { PermissionFlagsBits, type Guild, type GuildMember } from 'discord.js';

export type AntiNukeResponseAction =
  | 'none'
  | 'remove-roles'
  | 'quarantine'
  | 'timeout'
  | 'kick'
  | 'ban';

export type AntiNukeActionSettings = {
  actionsEnabled: boolean;
  dryRun: boolean;
  responseAction: AntiNukeResponseAction;
  quarantineRoleId: string | null;
  timeoutMinutes: number;
  trustedRoleIds: string[];
  forceDryRun?: boolean;
};

export const DEFAULT_ANTINUKE_ACTION_SETTINGS: AntiNukeActionSettings = {
  actionsEnabled: false,
  dryRun: true,
  responseAction: 'none',
  quarantineRoleId: null,
  timeoutMinutes: 60,
  trustedRoleIds: [],
};

const dangerousRolePermissions = [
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

export type AntiNukeActionStatus = 'disabled' | 'dry-run' | 'skipped' | 'blocked' | 'applied';

export type AntiNukeActionResult = {
  status: AntiNukeActionStatus;
  action: AntiNukeResponseAction;
  reason: string;
  reversible: boolean;
  undoData: Record<string, unknown> | null;
  /** True when Discord failed for a retryable reason (429, 5xx, network). */
  transient?: boolean;
};

function result(
  status: AntiNukeActionStatus,
  action: AntiNukeResponseAction,
  reason: string,
  reversible = false,
  undoData: Record<string, unknown> | null = null,
): AntiNukeActionResult {
  return { status, action, reason, reversible, undoData };
}

export function isAntiNukeMemberTrusted(
  member: GuildMember,
  ownerId: string,
  trustedRoleIds: string[],
  ownerExempt = true,
): boolean {
  if (member.id === ownerId) return ownerExempt;
  return Array.from(member.roles.cache.values()).some((role) => trustedRoleIds.includes(role.id));
}

function hasOnlyManagedDangerousIntegrationRole(member: GuildMember): boolean {
  if (!member.user.bot) return false;
  const dangerousRoles = Array.from(member.roles.cache.values()).filter(
    (role) => (role.permissions.bitfield & dangerousRolePermissions) !== 0n,
  );
  // Any managed (integration) role with dangerous permissions cannot be removed by Hexguard,
  // so stripping the other roles would leave the bot armed. Escalate to a kick instead.
  return dangerousRoles.some((role) => role.managed);
}

export function planAntiNukeAction(
  settings: AntiNukeActionSettings,
  member: GuildMember | null,
  guild: Guild,
): AntiNukeActionResult {
  const action = settings.responseAction;
  if (settings.forceDryRun) {
    return result('dry-run', action, 'Test mode forces dry-run; no Discord changes can be made.');
  }
  if (!settings.actionsEnabled || action === 'none') {
    return result('disabled', action, 'Automatic actions are disabled.');
  }
  if (settings.dryRun) {
    return result('dry-run', action, 'Dry-run is enabled; no Discord changes were made.');
  }
  if (!member) {
    return result('blocked', action, 'The event executor could not be resolved to a guild member.');
  }
  if (isAntiNukeMemberTrusted(member, guild.ownerId, settings.trustedRoleIds)) {
    return result('skipped', action, 'The executor is the owner or has a trusted role.');
  }
  const bot = guild.members.me;
  if (!bot) return result('blocked', action, 'Hexguard bot member could not be resolved.');
  if (member.id === bot.id)
    return result('skipped', action, 'Hexguard cannot take action against itself.');
  if (
    (action === 'remove-roles' || action === 'quarantine') &&
    hasOnlyManagedDangerousIntegrationRole(member)
  ) {
    if (!member.kickable || bot.roles.highest.comparePositionTo(member.roles.highest) <= 0) {
      return result(
        'blocked',
        'kick',
        'The managed integration role cannot be removed and Hexguard cannot kick this bot due to Discord permissions or role hierarchy.',
      );
    }
    return result('applied', 'kick', 'managed role cannot be removed; kicked bot instead.');
  }
  if (
    member.id === guild.ownerId ||
    bot.roles.highest.comparePositionTo(member.roles.highest) <= 0
  ) {
    return result(
      'blocked',
      action,
      'Discord role hierarchy does not allow Hexguard to moderate this member.',
    );
  }
  if (
    (action === 'remove-roles' || action === 'quarantine') &&
    !bot.permissions.has(PermissionFlagsBits.ManageRoles)
  ) {
    return result('blocked', action, 'Hexguard needs Manage Roles.');
  }
  if (action === 'quarantine') {
    const role = settings.quarantineRoleId
      ? guild.roles.cache.get(settings.quarantineRoleId)
      : null;
    if (!role || role.managed || role.id === guild.id) {
      return result('blocked', action, 'A valid quarantine role must be configured.');
    }
    if (bot.roles.highest.comparePositionTo(role) <= 0) {
      return result(
        'blocked',
        action,
        'The quarantine role must be below Hexguard’s highest role.',
      );
    }
  }
  if (action === 'timeout' && !member.moderatable) {
    return result('blocked', action, 'Hexguard cannot timeout this member.');
  }
  if (action === 'kick' && !member.kickable) {
    return result('blocked', action, 'Hexguard cannot kick this member.');
  }
  if (action === 'ban' && !member.bannable) {
    return result('blocked', action, 'Hexguard cannot ban this member.');
  }
  return result('applied', action, 'Action passed permission and hierarchy checks.');
}

export async function executeAntiNukeAction(
  settings: AntiNukeActionSettings,
  member: GuildMember | null,
  guild: Guild,
  reason: string,
): Promise<AntiNukeActionResult> {
  const plan = planAntiNukeAction(settings, member, guild);
  if (plan.status !== 'applied' || !member) return plan;
  try {
    switch (plan.action) {
      case 'remove-roles': {
        const bot = guild.members.me!;
        const roleIds = member.roles.cache
          .filter(
            (role) =>
              role.id !== guild.id &&
              !role.managed &&
              bot.roles.highest.comparePositionTo(role) > 0,
          )
          .map((role) => role.id);
        if (!roleIds.length)
          return result('blocked', plan.action, 'No removable roles were found below Hexguard.');
        await member.roles.remove(roleIds, reason);
        return result('applied', plan.action, 'Removable roles were removed.', true, { roleIds });
      }
      case 'quarantine': {
        const roleId = settings.quarantineRoleId!;
        const alreadyQuarantined = member.roles.cache.has(roleId);
        // An attacker can pre-assign the quarantine role to themselves; never treat that as
        // "already contained" while they still hold other roles with dangerous permissions.
        // Discord permissions are additive: strip removable roles first, or the member keeps
        // every dangerous permission while "quarantined".
        const bot = guild.members.me!;
        const removedRoleIds = member.roles.cache
          .filter(
            (role) =>
              role.id !== guild.id &&
              role.id !== roleId &&
              !role.managed &&
              bot.roles.highest.comparePositionTo(role) > 0,
          )
          .map((role) => role.id);
        if (alreadyQuarantined && !removedRoleIds.length) {
          return result('blocked', plan.action, 'The member already has the quarantine role.');
        }
        if (removedRoleIds.length) await member.roles.remove(removedRoleIds, reason);
        if (!alreadyQuarantined) await member.roles.add(roleId, reason);
        return result(
          'applied',
          plan.action,
          removedRoleIds.length
            ? 'Removable roles were stripped and the quarantine role was assigned.'
            : 'Quarantine role assigned.',
          true,
          // Undo must not remove a quarantine role the member already had before the incident.
          { roleId: alreadyQuarantined ? null : roleId, removedRoleIds },
        );
      }
      case 'timeout': {
        const previousTimeout = member.communicationDisabledUntilTimestamp;
        await member.timeout(settings.timeoutMinutes * 60_000, reason);
        return result('applied', plan.action, 'Member timed out.', true, { previousTimeout });
      }
      case 'kick': {
        await member.kick(reason);
        const kickReason =
          plan.reason === 'managed role cannot be removed; kicked bot instead.'
            ? plan.reason
            : 'Member kicked. This action cannot be undone.';
        return result('applied', plan.action, kickReason, false);
      }
      case 'ban':
        await member.ban({ reason });
        return result(
          'applied',
          plan.action,
          'Member banned. The ban can be reversed with a server unban.',
          true,
          { userId: member.id },
        );
      default:
        return result('disabled', 'none', 'No response action is selected.');
    }
  } catch (error) {
    return {
      ...result(
        'blocked',
        plan.action,
        error instanceof Error ? error.message : 'Discord rejected the moderation action.',
      ),
      transient: isTransientDiscordError(error),
    };
  }
}

/** Rate limits, Discord 5xx and network failures can succeed on retry; permission errors cannot. */
export function isTransientDiscordError(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const status = (error as { status?: unknown }).status;
  if (typeof status === 'number') return status === 429 || status >= 500;
  const code = (error as { code?: unknown }).code;
  return (
    typeof code === 'string' && /^(ECONNRESET|ETIMEDOUT|EAI_AGAIN|ECONNREFUSED|UND_ERR)/.test(code)
  );
}

export async function undoAntiNukeAction(
  action: AntiNukeResponseAction,
  member: GuildMember | null,
  undoData: Record<string, unknown>,
  actorId: string,
  guild?: Guild,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    if (action === 'ban') {
      const userId = typeof undoData.userId === 'string' ? undoData.userId : member?.id;
      if (!guild || !userId) return { ok: false, reason: 'The banned user ID is unavailable.' };
      await guild.members.unban(userId, 'Anti-nuke case reverted by ' + actorId);
      return { ok: true };
    }
    if (!member) return { ok: false, reason: 'The affected member is unavailable.' };
    if (action === 'remove-roles') {
      const roleIds = Array.isArray(undoData.roleIds)
        ? undoData.roleIds.filter((id): id is string => typeof id === 'string')
        : [];
      if (!roleIds.length) return { ok: false, reason: 'No role snapshot is available.' };
      const roles = roleIds.filter((id) => {
        const role = member.guild.roles.cache.get(id);
        const bot = member.guild.members.me;
        return Boolean(
          role && bot && !role.managed && bot.roles.highest.comparePositionTo(role) > 0,
        );
      });
      if (roles.length) await member.roles.add(roles, 'Anti-nuke case reverted by ' + actorId);
      return { ok: true };
    }
    if (action === 'quarantine') {
      const roleId = typeof undoData.roleId === 'string' ? undoData.roleId : '';
      if (roleId && member.roles.cache.has(roleId)) {
        await member.roles.remove(roleId, 'Anti-nuke case reverted by ' + actorId);
      }
      const removed = Array.isArray(undoData.removedRoleIds)
        ? undoData.removedRoleIds.filter((id): id is string => typeof id === 'string')
        : [];
      const bot = member.guild.members.me;
      const restorable = removed.filter((id) => {
        const role = member.guild.roles.cache.get(id);
        return Boolean(
          role && bot && !role.managed && bot.roles.highest.comparePositionTo(role) > 0,
        );
      });
      if (restorable.length)
        await member.roles.add(restorable, 'Anti-nuke case reverted by ' + actorId);
      return { ok: true };
    }
    if (action === 'timeout') {
      const previous = undoData.previousTimeout;
      await member.timeout(
        typeof previous === 'number' && previous > Date.now() ? previous - Date.now() : null,
        'Anti-nuke case reverted by ' + actorId,
      );
      return { ok: true };
    }
    return { ok: false, reason: 'This action is not reversible through Discord.' };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : 'Discord rejected the reversal.',
    };
  }
}
