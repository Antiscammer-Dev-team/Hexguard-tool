import { isBroadHumanRole } from './rules/util.js';
import type { GuildSnapshot } from './types.js';
export type GuildSetting = 'explicitContentFilter';
export type FixAction =
  | {
      id: string;
      kind: 'guild-setting';
      setting: GuildSetting;
      before: number;
      after: number;
      title: string;
      description: string;
    }
  | {
      id: string;
      kind: 'role-permissions';
      roleId: string;
      roleName: string;
      permissions: string[];
      requiresDoubleConfirmation: boolean;
      title: string;
      description: string;
    };
const sensitivePermissions = [
  'Administrator',
  'ManageGuild',
  'ManageRoles',
  'ManageChannels',
  'ManageWebhooks',
  'MentionEveryone',
  'BanMembers',
  'KickMembers',
];
export function buildFixActions(snapshot: GuildSnapshot, locale: 'es' | 'en' = 'en'): FixAction[] {
  const actions: FixAction[] = [];
  if (snapshot.explicitContentFilter !== undefined && snapshot.explicitContentFilter < 2)
    actions.push({
      id: 'explicit-filter',
      kind: 'guild-setting',
      setting: 'explicitContentFilter',
      before: snapshot.explicitContentFilter,
      after: 2,
      title:
        locale === 'es'
          ? 'Elevar el filtro de contenido explícito'
          : 'Raise the explicit-content filter',
      description:
        locale === 'es'
          ? 'Cambiar el filtro del nivel ' +
            snapshot.explicitContentFilter +
            ' al nivel 2 (todos los miembros).'
          : 'Change the filter from level ' +
            snapshot.explicitContentFilter +
            ' to level 2 (all members).',
    });
  const humans = snapshot.members.filter((member) => !member.bot);
  const ownerRoles = new Set(
    snapshot.members.find((member) => member.id === snapshot.ownerId)?.roleIds ?? [],
  );
  const topHumanRole = snapshot.roles
    .filter((role) => !role.managed && humans.some((member) => member.roleIds.includes(role.id)))
    .sort((a, b) => b.position - a.position)[0];
  for (const role of snapshot.roles) {
    // @everyone is never an 'owner role' even if the snapshot lists it among the owner's roles.
    if (role.managed || (role.id !== snapshot.id && ownerRoles.has(role.id))) continue;
    if (topHumanRole?.id === role.id && role.permissions.includes('Administrator')) continue;
    const assignedHumans = humans.filter((member) => member.roleIds.includes(role.id)).length;
    const broad = role.id === snapshot.id || isBroadHumanRole(assignedHumans, humans.length);
    if (!broad) continue;
    const permissions = sensitivePermissions.filter((permission) =>
      role.permissions.includes(permission),
    );
    if (!permissions.length) continue;
    const administrator = permissions.includes('Administrator');
    actions.push({
      id: 'role-' + role.id,
      kind: 'role-permissions',
      roleId: role.id,
      roleName: role.name,
      permissions,
      requiresDoubleConfirmation: administrator,
      title:
        locale === 'es'
          ? 'Retirar permisos sensibles de ' + role.name
          : 'Remove sensitive permissions from ' + role.name,
      description:
        locale === 'es'
          ? 'Se retirarán únicamente: ' +
            permissions.join(', ') +
            '. Los demás permisos del rol no cambiarán.'
          : 'Remove only: ' + permissions.join(', ') + '. Other role permissions remain unchanged.',
    });
  }
  return actions;
}
