import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';

const appId = '1582424101820305470';
const makeInvite = (permissions: bigint) =>
  'https://discord.com/oauth2/authorize?client_id=' +
  appId +
  '&permissions=' +
  permissions.toString() +
  '&integration_type=0&scope=bot+applications.commands';

const auditOnlyPermissions = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.ViewAuditLog,
] as const;
const recommendedPermissions = [
  ...auditOnlyPermissions,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageWebhooks,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.ManageThreads,
  PermissionFlagsBits.CreatePublicThreads,
  PermissionFlagsBits.CreatePrivateThreads,
  PermissionFlagsBits.SendMessagesInThreads,
  PermissionFlagsBits.AttachFiles,
] as const;
const fullPermissions = [...recommendedPermissions, PermissionFlagsBits.ManageGuild] as const;

export const INVITE_PERMISSION_BITS = {
  auditOnly: new PermissionsBitField(auditOnlyPermissions).bitfield,
  recommended: new PermissionsBitField(recommendedPermissions).bitfield,
  full: new PermissionsBitField(fullPermissions).bitfield,
} as const;

export const INVITE_LINKS = {
  auditOnly: makeInvite(INVITE_PERMISSION_BITS.auditOnly),
  recommended: makeInvite(INVITE_PERMISSION_BITS.recommended),
  full: makeInvite(INVITE_PERMISSION_BITS.full),
  // Backwards-compatible names used by existing audit and fix checks.
  readOnly: makeInvite(INVITE_PERMISSION_BITS.auditOnly),
  fullReview: makeInvite(INVITE_PERMISSION_BITS.recommended),
  activateFixes: makeInvite(INVITE_PERMISSION_BITS.full),
} as const;

export function fullInviteHint(spanish: boolean): string {
  return spanish
    ? ' ¿Lo quieres? Vuelve a invitar con el enlace Full (solo añade Gestionar servidor): [Invitación Full](' +
        INVITE_LINKS.full +
        ')'
    : ' Want this? Re-invite with the Full link (adds only Manage Server): [Full invite](' +
        INVITE_LINKS.full +
        ')';
}
