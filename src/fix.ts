import type { GuildSnapshot } from "./types.js";

export type GuildSetting = "explicitContentFilter" | "defaultMessageNotifications" | "afkTimeout";
export type FixAction =
  | { id: string; kind: "guild-setting"; setting: GuildSetting; before: number; after: number; title: string; description: string }
  | { id: string; kind: "role-permissions"; roleId: string; roleName: string; permissions: string[]; title: string; description: string };

const sensitivePermissions = [
  "Administrator",
  "ManageGuild",
  "ManageRoles",
  "ManageChannels",
  "ManageWebhooks",
  "MentionEveryone",
  "BanMembers",
  "KickMembers",
];

export function buildFixActions(snapshot: GuildSnapshot): FixAction[] {
  const actions: FixAction[] = [];

  if (snapshot.explicitContentFilter !== undefined && snapshot.explicitContentFilter < 2) {
    actions.push({
      id: "explicit-filter",
      kind: "guild-setting",
      setting: "explicitContentFilter",
      before: snapshot.explicitContentFilter,
      after: 2,
      title: "Raise the explicit-content filter",
      description: `Change the filter from level ${snapshot.explicitContentFilter} to level 2 (all members).`,
    });
  }

  if (snapshot.defaultMessageNotifications === 0) {
    actions.push({
      id: "default-notifications",
      kind: "guild-setting",
      setting: "defaultMessageNotifications",
      before: 0,
      after: 1,
      title: "Limit default message notifications",
      description: "Change the default from all messages to @mentions only.",
    });
  }

  if (snapshot.afkTimeout !== undefined && snapshot.afkTimeout < 900) {
    actions.push({
      id: "afk-timeout",
      kind: "guild-setting",
      setting: "afkTimeout",
      before: snapshot.afkTimeout,
      after: 900,
      title: "Set a 15-minute AFK timeout",
      description: `Change the AFK timeout from ${snapshot.afkTimeout} to 900 seconds.`,
    });
  }

  for (const role of snapshot.roles) {
    if (role.managed) continue;
    const permissions = sensitivePermissions.filter(permission => role.permissions.includes(permission));
    if (!permissions.length) continue;
    actions.push({
      id: `role-${role.id}`,
      kind: "role-permissions",
      roleId: role.id,
      roleName: role.name,
      permissions,
      title: `Remove sensitive permissions from ${role.name}`,
      description: `Remove only: ${permissions.join(", ")}. Other role permissions remain unchanged.`,
    });
  }

  return actions;
}
