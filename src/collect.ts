import { ChannelType, OverwriteType, PermissionsBitField, UserFlags, type Guild } from 'discord.js';
import { isPermanentInvite, withApprovedInvites } from './approved-invites.js';
import type { GuildSnapshot } from './types.js';
const names = (b: PermissionsBitField | Readonly<PermissionsBitField>) => b.toArray() as string[];
export function everyoneCanSend(
  perms: Readonly<PermissionsBitField> | null | undefined,
  channelType?: ChannelType,
) {
  if (!perms) return undefined;
  if (!perms.has(PermissionsBitField.Flags.ViewChannel)) return false;
  if (channelType === ChannelType.GuildForum || channelType === ChannelType.GuildMedia)
    return (
      perms.has(PermissionsBitField.Flags.SendMessagesInThreads) ||
      perms.has(PermissionsBitField.Flags.CreatePublicThreads)
    );
  return perms.has(PermissionsBitField.Flags.SendMessages);
}
async function collectFresh(guild: Guild, presencesAvailable: boolean): Promise<GuildSnapshot> {
  const [members, roles, channels, own] = await Promise.all([
    guild.members.fetch(),
    guild.roles.fetch(),
    guild.channels.fetch(),
    guild.commands.fetch().catch(() => null),
  ]);
  const [automod, webhooks, integrations, invites] = await Promise.all([
    guild.autoModerationRules.fetch().catch(() => null),
    guild.fetchWebhooks().catch(() => null),
    guild.fetchIntegrations().catch(() => null),
    guild.invites.fetch().catch(() => null),
  ]);
  const inviteList = invites ? [...invites.values()] : [];
  return {
    id: guild.id,
    name: guild.name,
    ownerId: guild.ownerId,
    auditBotId: guild.client.user.id,
    verificationLevel: guild.verificationLevel as 0 | 1 | 2 | 3 | 4,
    presencesAvailable,
    mfaLevel: guild.mfaLevel,
    explicitContentFilter: guild.explicitContentFilter,
    defaultMessageNotifications: guild.defaultMessageNotifications,
    features: [...guild.features],
    automodRules: automod?.size,
    webhookCount: webhooks?.size,
    integrationNames: integrations ? [...integrations.values()].map((i) => i.name) : undefined,
    auditBotCanManageServer:
      guild.members.me?.permissions.has(PermissionsBitField.Flags.ManageGuild) ?? false,
    inviteCount: invites?.size,
    permanentInviteCount: inviteList.filter(isPermanentInvite).length,
    permanentInvites: inviteList.filter(isPermanentInvite).map((i) => ({
      code: i.code,
      channelName: i.channel && 'name' in i.channel ? (i.channel.name ?? undefined) : undefined,
      inviterId: i.inviterId ?? undefined,
      inviterName: i.inviter?.username,
      inviterIsBot: i.inviter?.bot ?? false,
    })),
    webhooks: webhooks
      ? [...webhooks.values()].map((w) => ({
          name: w.name,
          channelName: guild.channels.cache.get(w.channelId)?.name,
          creatorName: w.owner && 'username' in w.owner ? w.owner.username : undefined,
          type: w.type,
          creatorId: w.owner?.id,
          creatorIsBot: w.owner && 'bot' in w.owner ? w.owner.bot : undefined,
          creatorVerifiedBot: (() => {
            const flags = w.owner && 'flags' in w.owner ? w.owner.flags : undefined;
            if (flags === undefined || flags === null) return undefined;
            return typeof flags === 'number'
              ? (flags & UserFlags.VerifiedBot) !== 0
              : flags.has(UserFlags.VerifiedBot);
          })(),
          creatorCanManageWebhooks: w.owner?.id
            ? (guild.members.cache
                .get(w.owner.id)
                ?.permissions.has(PermissionsBitField.Flags.ManageWebhooks) ?? false)
            : undefined,
          applicationId: w.applicationId ?? undefined,
          createdAt: w.createdTimestamp,
          everyoneCanSend: (() => {
            const channel = guild.channels.cache.get(w.channelId);
            const perms = channel?.permissionsFor(guild.roles.everyone);
            return everyoneCanSend(perms, channel?.type);
          })(),
        }))
      : undefined,
    vanityURLCode: guild.vanityURLCode,
    rulesChannelId: guild.rulesChannelId,
    publicUpdatesChannelId: guild.publicUpdatesChannelId,
    communityEnabled: guild.features.includes('COMMUNITY'),
    afkTimeout: guild.afkTimeout,
    systemChannelId: guild.systemChannelId,
    roles: roles.map((r) => ({
      id: r.id,
      name: r.name,
      position: r.position,
      permissions: names(r.permissions),
      managed: r.managed,
      botId: r.tags?.botId ?? undefined,
      memberCount: r.members.size,
    })),
    members: members.map((m) => ({
      id: m.id,
      name: m.user.username,
      bot: m.user.bot,
      roleIds: [...m.roles.cache.keys()],
      status: presencesAvailable
        ? ((m.presence?.status ?? 'offline') as 'online' | 'idle' | 'dnd' | 'offline')
        : undefined,
    })),
    channels: [...channels.values()]
      .filter((c): c is NonNullable<typeof c> => !!c && c.type !== ChannelType.GuildCategory)
      .map((c) => ({
        id: c.id,
        name: c.name,
        parentName: c.parent?.name,
        overwrites: [...c.permissionOverwrites.cache.values()].map((o) => ({
          targetId: o.id,
          type: o.type === OverwriteType.Role ? ('role' as const) : ('member' as const),
          allow: names(o.allow),
          deny: names(o.deny),
        })),
      })),
    commands: own
      ? own.map((c) => ({
          name: c.name,
          applicationId: c.applicationId,
          applicationName: guild.client.user.username,
          defaultMemberPermissions: c.defaultMemberPermissions?.bitfield?.toString() ?? null,
        }))
      : [],
  };
}
const snapshotCache = new Map<string, { snapshot: GuildSnapshot; expiresAt: number }>();
const inFlight = new Map<string, Promise<GuildSnapshot>>();
const lastFetchStarted = new Map<string, number>();
const CACHE_TTL = 60_000;
const FETCH_COOLDOWN = 10_000;
/** Approvals are added after the cache, so a new approval counts in the very next audit. */
export async function collect(guild: Guild, presencesAvailable: boolean): Promise<GuildSnapshot> {
  return withApprovedInvites(await collectCached(guild, presencesAvailable));
}
async function collectCached(guild: Guild, presencesAvailable: boolean): Promise<GuildSnapshot> {
  const now = Date.now(),
    cached = snapshotCache.get(guild.id);
  if (cached && now < cached.expiresAt) return cached.snapshot;
  const active = inFlight.get(guild.id);
  if (active) return active;
  const last = lastFetchStarted.get(guild.id) ?? 0;
  if (cached && now - last < FETCH_COOLDOWN) return cached.snapshot;
  if (!cached && now - last < FETCH_COOLDOWN)
    throw new Error(
      'La recopilación de este servidor está en cooldown; inténtalo de nuevo en unos segundos.',
    );
  lastFetchStarted.set(guild.id, now);
  const task = collectFresh(guild, presencesAvailable)
    .then((snapshot) => {
      snapshotCache.set(guild.id, { snapshot, expiresAt: Date.now() + CACHE_TTL });
      return snapshot;
    })
    .finally(() => inFlight.delete(guild.id));
  inFlight.set(guild.id, task);
  return task;
}
