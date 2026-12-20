import { PermissionsBitField, type Guild } from 'discord.js';
import type { GuildSnapshot } from './types.js';

/**
 * Role hierarchy health check.
 *
 * Discord only lets a bot kick, ban or edit the roles of members whose highest role is
 * BELOW the bot's highest role. If Hexguard sits under an admin or another bot's role,
 * Anti-nuke detects the attack but cannot stop it. This module finds those gaps and the
 * server permissions Hexguard needs, and builds the fix message.
 */

/** Server permissions Hexguard needs to stop an attack and roll it back. */
export const REQUIRED_HIERARCHY_PERMISSIONS = [
  'KickMembers',
  'BanMembers',
  'ManageRoles',
  'ManageChannels',
  'ViewAuditLog',
] as const;

/** A role holding any of these can be used to nuke, so Hexguard must be able to act on it. */
export const POWERFUL_PERMISSIONS = [
  'Administrator',
  'ManageGuild',
  'ManageRoles',
  'ManageChannels',
  'ManageWebhooks',
  'BanMembers',
  'KickMembers',
] as const;

const PERMISSION_LABELS: Record<string, { en: string; es: string }> = {
  KickMembers: { en: 'Kick Members', es: 'Expulsar miembros' },
  BanMembers: { en: 'Ban Members', es: 'Banear miembros' },
  ManageRoles: { en: 'Manage Roles', es: 'Gestionar roles' },
  ManageChannels: { en: 'Manage Channels', es: 'Gestionar canales' },
  ViewAuditLog: { en: 'View Audit Log', es: 'Ver registro de auditoría' },
};

export type HierarchyRole = {
  id: string;
  name: string;
  position: number;
  managed: boolean;
  permissions: readonly string[];
  /** Bot user id for a bot's managed role. */
  botId?: string;
};

export type HierarchyInput = {
  guildId: string;
  botId: string;
  /** Role ids Hexguard has (the @everyone role is implied). */
  botRoleIds: readonly string[];
  roles: readonly HierarchyRole[];
};

export type HierarchyBlockedRole = {
  id: string;
  name: string;
  position: number;
  /** Another bot's managed role (a common nuke vector). */
  bot: boolean;
  administrator: boolean;
};

export type HierarchyCheck = {
  ok: boolean;
  botTopRole: { id: string; name: string; position: number } | null;
  missingPermissions: string[];
  /** Powerful roles at or above Hexguard's highest role, highest first. */
  rolesAbove: HierarchyBlockedRole[];
  /** Stable key of the problem set, used to avoid repeating the same warning. */
  signature: string;
};

const hasPerm = (role: HierarchyRole | undefined, permission: string) =>
  !!role && role.permissions.includes(permission);

export function checkRoleHierarchy(input: HierarchyInput): HierarchyCheck {
  const everyone = input.roles.find((role) => role.id === input.guildId);
  const own = input.roles.filter(
    (role) => input.botRoleIds.includes(role.id) && role.id !== input.guildId,
  );
  const botRoles = everyone ? [everyone, ...own] : own;
  const admin = botRoles.some((role) => hasPerm(role, 'Administrator'));
  const missingPermissions = admin
    ? []
    : REQUIRED_HIERARCHY_PERMISSIONS.filter(
        (permission) => !botRoles.some((role) => hasPerm(role, permission)),
      );
  const top = own.slice().sort((a, b) => b.position - a.position)[0] ?? null;
  const topPosition = top?.position ?? 0;
  const ownIds = new Set(own.map((role) => role.id));
  const rolesAbove = input.roles
    .filter(
      (role) =>
        role.id !== input.guildId &&
        !ownIds.has(role.id) &&
        role.botId !== input.botId &&
        role.position >= topPosition &&
        POWERFUL_PERMISSIONS.some((permission) => hasPerm(role, permission)),
    )
    .sort((a, b) => b.position - a.position)
    .map((role) => ({
      id: role.id,
      name: role.name,
      position: role.position,
      bot: role.managed && !!role.botId,
      administrator: hasPerm(role, 'Administrator'),
    }));
  const ok = !missingPermissions.length && !rolesAbove.length;
  return {
    ok,
    botTopRole: top ? { id: top.id, name: top.name, position: top.position } : null,
    missingPermissions,
    rolesAbove,
    signature: ok
      ? 'ok'
      : 'perm:' +
        missingPermissions.join(',') +
        '|above:' +
        rolesAbove
          .map((role) => role.id)
          .sort()
          .join(','),
  };
}

export function hierarchyInputFromGuild(guild: Guild): HierarchyInput | null {
  const me = guild.members.me;
  if (!me) return null;
  return {
    guildId: guild.id,
    botId: me.id,
    botRoleIds: [...me.roles.cache.keys()],
    roles: [...guild.roles.cache.values()].map((role) => ({
      id: role.id,
      name: role.name,
      position: role.position,
      managed: role.managed,
      permissions: new PermissionsBitField(role.permissions.bitfield).toArray(),
      botId: role.tags?.botId ?? undefined,
    })),
  };
}

export function hierarchyInputFromSnapshot(g: GuildSnapshot): HierarchyInput | null {
  if (!g.auditBotId) return null;
  const member = g.members.find((m) => m.id === g.auditBotId);
  const ownManaged = g.roles.filter((role) => role.botId === g.auditBotId).map((role) => role.id);
  const botRoleIds = [...new Set([...(member?.roleIds ?? []), ...ownManaged])];
  return {
    guildId: g.id,
    botId: g.auditBotId,
    botRoleIds,
    roles: g.roles.map((role) => ({
      id: role.id,
      name: role.name,
      position: role.position,
      managed: role.managed,
      permissions: role.permissions,
      botId: role.botId,
    })),
  };
}

export function checkGuildHierarchy(guild: Guild): HierarchyCheck | null {
  const input = hierarchyInputFromGuild(guild);
  return input ? checkRoleHierarchy(input) : null;
}

const MAX_LISTED_ROLES = 8;

/**
 * Plain-text warning (works in DMs, #hex-logs and as /audit content). Empty string when OK.
 * `prefix` is an emoji or marker placed before the title.
 */
export function formatHierarchyWarning(
  check: HierarchyCheck,
  locale: 'en' | 'es',
  options: { serverName?: string; prefix?: string } = {},
): string {
  if (check.ok) return '';
  const es = locale === 'es';
  const lines: string[] = [];
  const where = options.serverName ? (es ? ' en ' : ' in ') + options.serverName : '';
  lines.push(
    (options.prefix ? options.prefix + ' ' : '') +
      (es
        ? '**Hexguard no podrá frenar un ataque' + where + '**'
        : "**Hexguard can't fully stop an attack" + where + '**'),
  );
  if (check.rolesAbove.length) {
    const shown = check.rolesAbove.slice(0, MAX_LISTED_ROLES).map((role) => '<@&' + role.id + '>');
    const extra = check.rolesAbove.length - shown.length;
    lines.push(
      (es
        ? 'Estos roles con permisos peligrosos están por encima de Hexguard: '
        : 'These roles with dangerous permissions are above Hexguard: ') +
        shown.join(', ') +
        (extra > 0 ? (es ? ' y ' + extra + ' más' : ' and ' + extra + ' more') : '') +
        '.',
    );
    lines.push(
      es
        ? 'Discord no deja a un bot expulsar ni quitar roles a quien está por encima de él.'
        : "Discord won't let a bot kick or strip roles from anyone above it.",
    );
  }
  if (check.missingPermissions.length) {
    lines.push(
      (es ? 'Faltan permisos: ' : 'Missing permissions: ') +
        check.missingPermissions
          .map((permission) => PERMISSION_LABELS[permission]?.[locale] ?? permission)
          .join(', ') +
        '.',
    );
  }
  lines.push(
    es
      ? '**Arreglo:** arrastra el rol de Hexguard arriba del todo en Ajustes del servidor → Roles' +
          (check.missingPermissions.length ? ' y dale los permisos que faltan.' : '.')
      : '**Fix:** drag the Hexguard role to the top: Server Settings → Roles' +
          (check.missingPermissions.length ? ', and grant the missing permissions.' : '.'),
  );
  return lines.join('\n');
}

export function formatHierarchyResolved(locale: 'en' | 'es', prefix = ''): string {
  return (
    (prefix ? prefix + ' ' : '') +
    (locale === 'es'
      ? '**Jerarquía arreglada:** Hexguard ya está por encima de los roles peligrosos y tiene los permisos que necesita.'
      : '**Role hierarchy fixed:** Hexguard is now above every powerful role and has the permissions it needs.')
  );
}

/**
 * Decides when to send a hierarchy warning so it is not repeated on every role edit.
 * Warns when the problem set changes, repeats the same warning at most once per
 * `repeatMs`, and reports "fixed" once after a warning.
 */
export class HierarchyNotifier {
  private readonly state = new Map<
    string,
    { signature: string; notifiedAt: number; rolesAbove: number; missingPermissions: number }
  >();
  constructor(private readonly repeatMs = 24 * 60 * 60 * 1000) {}

  /** Records the current state without notifying (used on start-up). */
  prime(guildId: string, signature: string, now = Date.now()) {
    if (!this.state.has(guildId)) {
      const severity = this.severity(signature);
      this.state.set(guildId, { signature, notifiedAt: now, ...severity });
    }
  }

  decide(guildId: string, signature: string, now = Date.now()): 'warn' | 'resolved' | 'none' {
    const previous = this.state.get(guildId);
    if (signature === 'ok') {
      this.state.set(guildId, {
        signature,
        notifiedAt: previous?.notifiedAt ?? now,
        rolesAbove: 0,
        missingPermissions: 0,
      });
      return previous && previous.signature !== 'ok' ? 'resolved' : 'none';
    }
    const severity = this.severity(signature);
    if (previous && previous.signature !== 'ok') {
      const worse =
        severity.rolesAbove > previous.rolesAbove ||
        severity.missingPermissions > previous.missingPermissions;
      if (!worse && signature !== previous.signature) {
        this.state.set(guildId, { signature, notifiedAt: previous.notifiedAt, ...severity });
        return 'none';
      }
      if (!worse && now - previous.notifiedAt < this.repeatMs) {
        return 'none';
      }
    }
    this.state.set(guildId, { signature, notifiedAt: now, ...severity });
    return 'warn';
  }

  private severity(signature: string) {
    const [permissions = '', above = ''] = signature.split('|above:');
    const permissionList = permissions.slice('perm:'.length);
    const roleList = above;
    return {
      missingPermissions: permissionList ? permissionList.split(',').filter(Boolean).length : 0,
      rolesAbove: roleList ? roleList.split(',').filter(Boolean).length : 0,
    };
  }

  forget(guildId: string) {
    this.state.delete(guildId);
  }
}
