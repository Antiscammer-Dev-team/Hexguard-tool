import type { GuildSnapshot, MemberSnap, RoleSnap } from '../types.js';
export const DANGEROUS = [
  'Administrator',
  'MentionEveryone',
  'ManageWebhooks',
  'ManageChannels',
  'ManageRoles',
  'ManageGuild',
  'BanMembers',
  'KickMembers',
] as const;
/** A human role only counts as broad when it reaches several people, not one or two admins. */
export const BROAD_ROLE_MIN_MEMBERS = 3;
export function isBroadHumanRole(assigned: number, humans: number) {
  return assigned >= BROAD_ROLE_MIN_MEMBERS && humans > 0 && assigned / humans >= 0.25;
}
export const everyoneRole = (g: GuildSnapshot) => g.roles.find((r) => r.id === g.id);
export const roleById = (g: GuildSnapshot, id: string) => g.roles.find((r) => r.id === id);
export const hasPerm = (r: RoleSnap | undefined, p: string) => !!r && r.permissions.includes(p);
export function topPosition(g: GuildSnapshot, m: MemberSnap) {
  return Math.max(0, ...m.roleIds.map((id) => roleById(g, id)?.position ?? 0));
}
export function topHumanAdminRole(g: GuildSnapshot) {
  const ids = new Set(g.members.filter((m) => !m.bot).flatMap((m) => m.roleIds));
  return g.roles
    .filter((r) => !r.managed && r.id !== g.id && ids.has(r.id))
    .filter((r) => hasPerm(r, 'Administrator') || hasPerm(r, 'ManageGuild'))
    .sort((a, b) => b.position - a.position)[0];
}
