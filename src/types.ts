export type Severity = 'critical' | 'warning' | 'info' | 'ok';
export type AuditCategory = 'roles' | 'channels' | 'bots' | 'webhooks' | 'settings';
export interface Finding {
  rule: string;
  severity: Severity;
  title: string;
  detail: string;
  fixHint?: string;
  category?: AuditCategory;
  weight?: number;
  roleId?: string;
  channelId?: string;
  /** Short list shown under the detail (e.g. each webhook or invite). */
  items?: string[];
  /** Structured webhook metadata; reason codes are localized without parsing user-controlled names. */
  itemReasons?: {
    name: string;
    channelName?: string;
    trusted: boolean;
    ownerMade?: boolean;
    creatorName?: string;
    reasons: (
      | 'member-made'
      | 'unknown-creator'
      | 'unverified-bot'
      | 'bot-lacks-manage-webhooks'
      | 'everyone-can-post'
      | 'channel-unknown'
    )[];
  }[];
  /** Render-ready webhook rows with the user-controlled name kept separate from its reason suffix. */
  webhookItems?: { name: string; channelName: string; prefix: string; suffix: string }[];
}
export interface RoleSnap {
  id: string;
  name: string;
  position: number;
  permissions: string[];
  managed: boolean;
  botId?: string;
  memberCount: number;
}
export interface MemberSnap {
  id: string;
  name: string;
  bot: boolean;
  roleIds: string[];
  status?: 'online' | 'idle' | 'dnd' | 'offline';
}
export interface OverwriteSnap {
  targetId: string;
  type: 'role' | 'member';
  allow: string[];
  deny: string[];
}
export interface ChannelSnap {
  id: string;
  name: string;
  parentName?: string;
  overwrites: OverwriteSnap[];
}
export interface CommandSnap {
  name: string;
  applicationId: string;
  applicationName?: string;
  defaultMemberPermissions: string | null;
}
export interface GuildSnapshot {
  id: string;
  name: string;
  ownerId: string;
  auditBotId?: string;
  verificationLevel: 0 | 1 | 2 | 3 | 4;
  roles: RoleSnap[];
  members: MemberSnap[];
  channels: ChannelSnap[];
  commands: CommandSnap[];
  presencesAvailable: boolean;
  mfaLevel?: number;
  explicitContentFilter?: number;
  defaultMessageNotifications?: number;
  features?: string[];
  automodRules?: number;
  webhookCount?: number;
  integrationNames?: string[];
  auditBotCanManageServer?: boolean;
  inviteCount?: number;
  permanentInviteCount?: number;
  /** Permanent invites; inviterIsBot covers listing bots such as DISBOARD or Top.gg. */
  permanentInvites?: {
    code: string;
    channelName?: string;
    inviterId?: string;
    inviterName?: string;
    inviterIsBot?: boolean;
    /** Approved in the dashboard's Security overview. */
    approved?: boolean;
  }[];
  webhooks?: {
    name: string;
    channelName?: string;
    creatorName?: string;
    type?: number;
    creatorId?: string;
    creatorIsBot?: boolean;
    /** Discord's verified-bot flag on the creating bot. */
    creatorVerifiedBot?: boolean;
    /** The creating bot holds Manage Webhooks or Administrator in this server. */
    creatorCanManageWebhooks?: boolean;
    applicationId?: string;
    /** Epoch ms from the webhook snowflake. */
    createdAt?: number;
    /** Whether @everyone can send messages in the target channel. */
    everyoneCanSend?: boolean;
  }[];
  vanityURLCode?: string | null;
  rulesChannelId?: string | null;
  publicUpdatesChannelId?: string | null;
  communityEnabled?: boolean;
  afkTimeout?: number;
  systemChannelId?: string | null;
}
export interface Rule {
  id: string;
  name: string;
  run(g: GuildSnapshot): Finding[];
}
