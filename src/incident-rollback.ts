import { AuditLogEvent, PermissionFlagsBits, type Guild } from 'discord.js';

export type IncidentAuditChange = { key: string; old?: unknown; new?: unknown };
export type IncidentAuditRecord = {
  id: string;
  action: number;
  executorId: string | null;
  targetId: string | null;
  createdTimestamp: number;
  changes: IncidentAuditChange[];
};

export type IncidentCleanupTarget = {
  resource: 'channel' | 'role' | 'webhook' | 'invite' | 'emoji' | 'sticker';
  id: string;
};

export type IncidentRollbackPlan = {
  guildId: string;
  actorId: string;
  startAt: number;
  endAt: number;
  cleanup: IncidentCleanupTarget[];
  restore: IncidentAuditRecord[];
  memberRoleChanges: Array<{ memberId: string; addBack: string[]; remove: string[] }>;
  /** Targets the actor touched that someone else modified afterwards; never rolled back. */
  skipped: Array<{ targetId: string; reason: 'modified by someone else' }>;
};

export type IncidentForeignTouch = {
  targetId: string;
  executorId: string;
  createdTimestamp: number;
};

const CREATE_ACTIONS = new Map<number, IncidentCleanupTarget['resource']>([
  [AuditLogEvent.ChannelCreate, 'channel'],
  [AuditLogEvent.RoleCreate, 'role'],
  [AuditLogEvent.WebhookCreate, 'webhook'],
  [AuditLogEvent.InviteCreate, 'invite'],
  [AuditLogEvent.EmojiCreate, 'emoji'],
  [AuditLogEvent.StickerCreate, 'sticker'],
]);

const RESTORE_ACTIONS = new Set<number>([
  AuditLogEvent.ChannelDelete,
  AuditLogEvent.RoleDelete,
  AuditLogEvent.ChannelUpdate,
  AuditLogEvent.RoleUpdate,
  AuditLogEvent.GuildUpdate,
  AuditLogEvent.MemberRoleUpdate,
]);

/** Pure planner: only audit records explicitly attributed to this actor and time window qualify. */
export function planIncidentRollback(input: {
  guildId: string;
  actorId: string;
  startAt: number;
  endAt: number;
  entries: IncidentAuditRecord[];
  /** Audit touches by any other executor (excluding Hexguard itself) in the same guild. */
  foreignTouches?: IncidentForeignTouch[];
}): IncidentRollbackPlan {
  const skipped: IncidentRollbackPlan['skipped'] = [];
  const skippedIds = new Set<string>();
  const modifiedLater = (targetId: string, since: number) =>
    (input.foreignTouches ?? []).some(
      (touch) =>
        touch.targetId === targetId &&
        touch.executorId !== input.actorId &&
        touch.createdTimestamp >= since,
    );
  const cleanup: IncidentCleanupTarget[] = [];
  const restore: IncidentAuditRecord[] = [];
  const memberRoleChanges: IncidentRollbackPlan['memberRoleChanges'] = [];
  const seen = new Set<string>();

  for (const entry of input.entries) {
    if (
      entry.executorId !== input.actorId ||
      entry.createdTimestamp < input.startAt ||
      entry.createdTimestamp > input.endAt ||
      !entry.targetId
    )
      continue;

    if (skippedIds.has(entry.targetId)) continue;
    if (modifiedLater(entry.targetId, entry.createdTimestamp)) {
      skippedIds.add(entry.targetId);
      skipped.push({ targetId: entry.targetId, reason: 'modified by someone else' });
      continue;
    }

    const resource = CREATE_ACTIONS.get(entry.action);
    if (resource) {
      const key = resource + ':' + entry.targetId;
      if (!seen.has(key)) {
        seen.add(key);
        cleanup.push({ resource, id: entry.targetId });
      }
    }

    if (RESTORE_ACTIONS.has(entry.action)) {
      restore.push({
        ...entry,
        changes: compactChanges(entry.changes),
      });
    }

    if (entry.action === AuditLogEvent.MemberRoleUpdate) {
      const added = entry.changes.find((change) => change.key === '$add')?.new;
      const removed = entry.changes.find((change) => change.key === '$remove')?.new;
      const addBack = Array.isArray(removed)
        ? removed.flatMap((role) =>
            role && typeof role === 'object' && 'id' in role ? [String(role.id)] : [],
          )
        : [];
      const remove = Array.isArray(added)
        ? added.flatMap((role) =>
            role && typeof role === 'object' && 'id' in role ? [String(role.id)] : [],
          )
        : [];
      if (addBack.length || remove.length) {
        memberRoleChanges.push({ memberId: entry.targetId, addBack, remove });
      }
    }
  }

  // Created and later deleted by the actor inside the window: it never existed before the
  // incident, so there is nothing to clean up (already gone) and nothing to restore. Order-aware:
  // the delete must come at or after that same ID's create.
  const createdAt = new Map<string, number>();
  const deletedAt = new Map<string, number>();
  for (const entry of input.entries) {
    if (
      entry.executorId !== input.actorId ||
      !entry.targetId ||
      entry.createdTimestamp < input.startAt ||
      entry.createdTimestamp > input.endAt
    )
      continue;
    if (CREATE_ACTIONS.has(entry.action))
      createdAt.set(
        entry.targetId,
        Math.min(createdAt.get(entry.targetId) ?? Infinity, entry.createdTimestamp),
      );
    if (entry.action === AuditLogEvent.ChannelDelete || entry.action === AuditLogEvent.RoleDelete)
      deletedAt.set(
        entry.targetId,
        Math.max(deletedAt.get(entry.targetId) ?? -Infinity, entry.createdTimestamp),
      );
  }
  const ephemeral = new Set(
    [...createdAt].filter(([id, at]) => (deletedAt.get(id) ?? -Infinity) >= at).map(([id]) => id),
  );
  return {
    guildId: input.guildId,
    actorId: input.actorId,
    startAt: input.startAt,
    endAt: input.endAt,
    restore: restore.filter(
      (entry) => !skippedIds.has(entry.targetId!) && !ephemeral.has(entry.targetId!),
    ),
    memberRoleChanges: memberRoleChanges.filter((change) => !skippedIds.has(change.memberId)),
    cleanup: cleanup.filter((target) => !skippedIds.has(target.id) && !ephemeral.has(target.id)),
    skipped,
  };
}

const MAX_GUILDS = 100;
/** Audited actors kept across all servers (one server with many moderators must not evict others). */
const MAX_ACTORS = 1_000;
const MAX_ENTRIES_PER_ACTOR = 100;
const ENTRY_TTL_MS = 15 * 60_000;

/** Values a restore depends on: cutting them would bring a private channel back as public. */
const STRUCTURED_KEYS = new Set(['permission_overwrites', '$add', '$remove', 'available_tags']);
const MAX_STRUCTURED_ITEMS = 100;
const MAX_CHANGES_PER_ENTRY = 25;

export function compactChanges(changes: readonly IncidentAuditChange[]): IncidentAuditChange[] {
  const keep = (key: string, value: unknown) =>
    STRUCTURED_KEYS.has(key) && Array.isArray(value) && value.length <= MAX_STRUCTURED_ITEMS
      ? JSON.parse(JSON.stringify(value))
      : compactAuditValue(value);
  return changes.slice(0, MAX_CHANGES_PER_ENTRY).map((change) => ({
    key: change.key,
    old: keep(change.key, change.old),
    new: keep(change.key, change.new),
  }));
}

/**
 * One record per target holding the value each property had before the FIRST change. An attacker
 * who edits the same role twice (A → B → C) must be rolled back to A, not to B.
 */
export function originalValues(entries: readonly IncidentAuditRecord[]) {
  const merged = new Map<string, IncidentAuditRecord>();
  for (const entry of [...entries].sort((a, b) => a.createdTimestamp - b.createdTimestamp)) {
    if (!entry.targetId) continue;
    const known = merged.get(entry.targetId);
    if (!known) {
      merged.set(entry.targetId, { ...entry, changes: firstChanges(entry.changes) });
      continue;
    }
    known.changes = firstChanges([...known.changes, ...entry.changes]);
  }
  return merged;
}

function firstChanges(changes: readonly IncidentAuditChange[]) {
  const first = new Map<string, IncidentAuditChange>();
  for (const change of changes) if (!first.has(change.key)) first.set(change.key, change);
  return [...first.values()];
}

function compactAuditValue(value: unknown): unknown {
  if (
    value === undefined ||
    value === null ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  try {
    const serialized = JSON.stringify(value);
    if (serialized.length <= 256) return JSON.parse(serialized);
    return serialized.slice(0, 253) + '...';
  } catch {
    return String(value).slice(0, 256);
  }
}

/** Bounded in-memory audit journal. Persisted case data remains the durable incident record. */
export class IncidentAuditJournal {
  private readonly records = new Map<string, IncidentAuditRecord[]>();
  private readonly touches = new Map<string, IncidentForeignTouch[]>();

  /** Every executor's touches per guild, so rollback can skip targets others changed later. */
  touchesSince(guildId: string, actorId: string, startAt: number): IncidentForeignTouch[] {
    return (this.touches.get(guildId) ?? []).filter(
      (touch) => touch.executorId !== actorId && touch.createdTimestamp >= startAt,
    );
  }

  record(guildId: string, entry: IncidentAuditRecord, now = Date.now()) {
    if (!entry.executorId || !entry.targetId) return;
    const guildTouches = (this.touches.get(guildId) ?? []).filter(
      (touch) => now - touch.createdTimestamp <= ENTRY_TTL_MS,
    );
    guildTouches.push({
      targetId: entry.targetId,
      executorId: entry.executorId,
      createdTimestamp: entry.createdTimestamp,
    });
    this.touches.delete(guildId);
    this.touches.set(guildId, guildTouches.slice(-2_000));
    while (this.touches.size > MAX_GUILDS) {
      const oldest = this.touches.keys().next().value;
      if (oldest) this.touches.delete(oldest);
      else break;
    }
    const key = guildId + ':' + entry.executorId;
    const current = (this.records.get(key) ?? []).filter(
      (record) => now - record.createdTimestamp <= ENTRY_TTL_MS,
    );
    current.push({
      ...entry,
      changes: compactChanges(entry.changes),
    });
    this.records.delete(key);
    this.records.set(key, current.slice(-MAX_ENTRIES_PER_ACTOR));
    while (this.records.size > MAX_ACTORS) {
      const oldest = this.records.keys().next().value;
      if (oldest) this.records.delete(oldest);
      else break;
    }
  }

  get(guildId: string, actorId: string, startAt: number, endAt = Date.now()) {
    return (this.records.get(guildId + ':' + actorId) ?? []).filter(
      (entry) => entry.createdTimestamp >= startAt && entry.createdTimestamp <= endAt,
    );
  }

  clear(guildId: string, actorId: string) {
    this.records.delete(guildId + ':' + actorId);
  }
}

export type IncidentCleanupReport = {
  channelsDeleted: number;
  rolesDeleted: number;
  webhooksDeleted: number;
  invitesDeleted: number;
  emojisDeleted: number;
  stickersDeleted: number;
  messagesDeleted: number;
  failures: string[];
  /** Targets left alone on purpose (e.g. Hexguard was never granted that permission). */
  skipped?: string[];
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Executes only exact target IDs from the actor-attributed audit plan, sequentially. */
export async function cleanupIncidentResources(
  guild: Guild,
  plan: IncidentRollbackPlan,
  options: {
    delayMs?: number;
    now?: number;
    /** false = only resources; run cleanupIncidentMessages after restoring structure. */
    messages?: boolean;
    messageBudgetMs?: number;
  } = {},
): Promise<IncidentCleanupReport> {
  const report: IncidentCleanupReport = {
    channelsDeleted: 0,
    rolesDeleted: 0,
    webhooksDeleted: 0,
    invitesDeleted: 0,
    emojisDeleted: 0,
    stickersDeleted: 0,
    messagesDeleted: 0,
    failures: [],
    skipped: [],
  };
  const delayMs = Math.max(150, options.delayMs ?? 350);
  const reason = 'Hexguard automatic post-incident rollback for actor ' + plan.actorId;
  const bot = guild.members.me;
  const canManageRoles = Boolean(bot?.permissions.has(PermissionFlagsBits.ManageRoles));
  const canManageChannels = Boolean(bot?.permissions.has(PermissionFlagsBits.ManageChannels));
  const canManageWebhooks = Boolean(bot?.permissions.has(PermissionFlagsBits.ManageWebhooks));
  const canManageGuildExpressions = Boolean(
    bot?.permissions.has(PermissionFlagsBits.ManageGuildExpressions),
  );
  const canManageGuild = Boolean(bot?.permissions.has(PermissionFlagsBits.ManageGuild));

  for (const target of plan.cleanup) {
    // The default invite never asks for Manage Server / Manage Expressions: skip quietly
    // instead of logging a failure and burning a Discord request on a guaranteed 403.
    const optionalPermission =
      target.resource === 'invite'
        ? canManageGuild
        : target.resource === 'emoji' || target.resource === 'sticker'
          ? canManageGuildExpressions
          : true;
    if (!optionalPermission) {
      report.skipped!.push(
        target.resource + ' ' + target.id + ': Hexguard does not have that permission',
      );
      continue;
    }
    try {
      if (target.resource === 'channel') {
        if (!canManageChannels) throw new Error('Missing Manage Channels');
        const channel = await guild.channels.fetch(target.id);
        if (
          channel &&
          bot &&
          channel.permissionsFor(bot)?.has(PermissionFlagsBits.ManageChannels) &&
          'delete' in channel
        ) {
          await (
            channel as typeof channel & { delete: (reason?: string) => Promise<unknown> }
          ).delete(reason);
          report.channelsDeleted++;
        }
      } else if (target.resource === 'role') {
        if (!canManageRoles) throw new Error('Missing Manage Roles');
        const role = await guild.roles.fetch(target.id);
        if (
          role &&
          !role.managed &&
          role.editable &&
          role.id !== guild.id &&
          bot &&
          bot.roles.highest.comparePositionTo(role) > 0
        ) {
          await role.delete(reason);
          report.rolesDeleted++;
        } else if (role) throw new Error('Role is managed or above Hexguard');
      } else if (target.resource === 'webhook') {
        if (!canManageWebhooks) throw new Error('Missing Manage Webhooks');
        const hooks = await guild.fetchWebhooks();
        const hook = hooks.get(target.id);
        if (hook) {
          await hook.delete(reason);
          report.webhooksDeleted++;
        }
      } else if (target.resource === 'invite') {
        if (!canManageGuild) throw new Error('Missing Manage Server');
        const invites = await guild.invites.fetch();
        const invite = invites.get(target.id);
        if (invite) {
          await invite.delete(reason);
          report.invitesDeleted++;
        }
      } else if (target.resource === 'emoji') {
        if (!canManageGuildExpressions) throw new Error('Missing Manage Expressions');
        const emoji = await guild.emojis.fetch(target.id);
        if (emoji) {
          await emoji.delete(reason);
          report.emojisDeleted++;
        }
      } else if (target.resource === 'sticker') {
        if (!canManageGuildExpressions) throw new Error('Missing Manage Expressions');
        const sticker = await guild.stickers.fetch(target.id);
        if (sticker) {
          await sticker.delete(reason);
          report.stickersDeleted++;
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Discord API error';
      // Already gone (e.g. deleted by the attacker or a moderator): nothing left to clean up.
      if (isAlreadyGoneError(message))
        report.skipped!.push(target.resource + ' ' + target.id + ': already gone');
      else report.failures.push(target.resource + ' ' + target.id + ': ' + message);
    }
    await wait(delayMs);
  }

  if (options.messages === false) return report;
  return cleanupIncidentMessages(guild, plan, report, options);
}

/** Discord 404s for a resource that no longer exists: not a rollback failure. */
export function isAlreadyGoneError(message: string): boolean {
  return /^Unknown (Channel|Role|Webhook|Invite|Emoji|Sticker|Message|Overwrite)$/.test(message);
}

/** Discord 403s for channels Hexguard cannot see or read. */
export function isNoAccessError(message: string): boolean {
  return message.startsWith('Missing Access') || message.startsWith('Missing Permissions');
}

/** One friendly line instead of one error per private channel Hexguard cannot read. */
export function inaccessibleChannelsNote(count: number): string | null {
  return count > 0
    ? 'Skipped ' +
        count +
        (count === 1 ? ' channel' : ' channels') +
        " Hexguard can't access (message cleanup)"
    : null;
}

const DISCORD_EPOCH = 1420070400000n;
function snowflakeTime(id: string | null | undefined) {
  if (!id || !/^\d+$/.test(id)) return null;
  return Number((BigInt(id) >> 22n) + DISCORD_EPOCH);
}

/**
 * Deletes the actor's messages from the incident window. Runs after structure restore, only
 * sweeps channels whose last message is inside/after the window, and stops at a time budget.
 */
export async function cleanupIncidentMessages(
  guild: Guild,
  plan: IncidentRollbackPlan,
  report: IncidentCleanupReport,
  options: { delayMs?: number; now?: number; messageBudgetMs?: number } = {},
): Promise<IncidentCleanupReport> {
  const delayMs = Math.max(150, options.delayMs ?? 350);
  const budgetMs = options.messageBudgetMs ?? 20_000;
  const startedAt = Date.now();
  const reason = 'Hexguard automatic post-incident rollback for actor ' + plan.actorId;
  await guild.channels.fetch().catch((error) => {
    report.failures.push(
      'Could not fetch guild channels for message cleanup: ' +
        (error instanceof Error ? error.message : 'Discord API error'),
    );
  });
  const channels = [...guild.channels.cache.values()].filter((channel) => {
    if (!channel.isTextBased() || !('messages' in channel)) return false;
    const lastId = (channel as { lastMessageId?: string | null }).lastMessageId;
    // Channels created during/after the incident (e.g. restored copies) with no message yet are
    // empty: sweeping them would only burn the time budget.
    if (!lastId && (channel.createdTimestamp ?? 0) >= plan.startAt) return false;
    const last = snowflakeTime(lastId);
    // Unknown last message: keep it (safe). Quiet since before the incident: nothing to delete.
    return last === null || last >= plan.startAt;
  });
  // Optional chaining: lightweight guild stubs in tests carry no member manager.
  const me = guild.members?.me ?? null;
  let inaccessible = 0;
  for (const channel of channels) {
    const perms = me
      ? (
          channel as unknown as {
            permissionsFor?: (member: unknown) => { has: (permission: bigint) => boolean } | null;
          }
        ).permissionsFor?.(me)
      : null;
    if (
      perms &&
      (!perms.has(PermissionFlagsBits.ViewChannel) ||
        !perms.has(PermissionFlagsBits.ReadMessageHistory))
    ) {
      // Private channel Hexguard cannot read: skip it and report all of them in one line below.
      inaccessible++;
      continue;
    }
    if (Date.now() - startedAt > budgetMs) {
      report.skipped = report.skipped ?? [];
      report.skipped.push('message cleanup stopped at the time budget');
      break;
    }
    try {
      const messages = await (
        channel as typeof channel & {
          messages: {
            fetch: (options: {
              limit: number;
            }) => Promise<Map<string, { author: { id: string }; createdTimestamp: number }>>;
          };
          bulkDelete: (
            messages: string[],
            filterOld?: boolean,
            reason?: string,
          ) => Promise<unknown>;
        }
      ).messages.fetch({ limit: 100 });
      const now = options.now ?? Date.now();
      const ids = [...messages.entries()]
        .filter(
          ([, message]) =>
            message.author.id === plan.actorId &&
            message.createdTimestamp >= plan.startAt &&
            message.createdTimestamp <= plan.endAt &&
            now - message.createdTimestamp < 14 * 24 * 60 * 60 * 1000,
        )
        .map(([id]) => id);
      if (ids.length) {
        await (
          channel as typeof channel & {
            bulkDelete: (
              messages: string[],
              filterOld?: boolean,
              reason?: string,
            ) => Promise<unknown>;
          }
        ).bulkDelete(ids, true, reason);
        report.messagesDeleted += ids.length;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Discord API error';
      if (isNoAccessError(message)) inaccessible++;
      else report.failures.push('messages in channel ' + channel.id + ': ' + message);
    }
    await wait(delayMs);
  }
  const note = inaccessibleChannelsNote(inaccessible);
  if (note) {
    report.skipped = report.skipped ?? [];
    report.skipped.push(note);
  }
  return report;
}

import { AuditLogEvent as RestoreAuditLogEvent, type Guild as DiscordGuild } from 'discord.js';
import { applyRestore, type RestoreReport } from './snapshot-restore.js';
import { captureGuildStructure, type GuildStructureSnapshot } from './snapshots.js';

export type IncidentRestoreReport = RestoreReport & {
  membersUpdated: number;
  guildSettingsRestored: number;
  roleIdMap: Record<string, string>;
  channelIdMap: Record<string, string>;
};

/**
 * Deleted channels/roles that are missing from the restore point (created after it) are rebuilt
 * from the actor's own delete audit entries, whose "old" values carry the full object.
 */
/** Unknown previous permissions: bring the channel back hidden rather than public. */
function hiddenFromEveryone(guildId: string) {
  return {
    id: guildId,
    type: 0,
    allow: '0',
    deny: PermissionFlagsBits.ViewChannel.toString(),
  };
}

export function withAuditDeletionFallback(
  snapshot: GuildStructureSnapshot,
  plan: IncidentRollbackPlan,
): GuildStructureSnapshot {
  const old = (entry: IncidentAuditRecord, key: string) =>
    entry.changes.find((change) => change.key === key)?.old;
  const channels = [...snapshot.channels];
  const roles = [...snapshot.roles];
  for (const entry of plan.restore) {
    if (!entry.targetId) continue;
    if (
      entry.action === RestoreAuditLogEvent.ChannelDelete &&
      !channels.some((channel) => channel.id === entry.targetId)
    ) {
      const name = old(entry, 'name');
      if (typeof name !== 'string') continue;
      const type = old(entry, 'type');
      const position = old(entry, 'position');
      const parent = old(entry, 'parent_id');
      const topic = old(entry, 'topic');
      const slowmode = old(entry, 'rate_limit_per_user');
      const nsfw = old(entry, 'nsfw');
      channels.push({
        id: entry.targetId,
        name,
        type: typeof type === 'number' ? type : 0,
        position: typeof position === 'number' ? position : 0,
        parent_id: typeof parent === 'string' ? parent : null,
        topic: typeof topic === 'string' ? topic : null,
        slowmode: typeof slowmode === 'number' ? slowmode : 0,
        nsfw: typeof nsfw === 'boolean' ? nsfw : false,
        overwrites: Array.isArray(old(entry, 'permission_overwrites'))
          ? [] // restoreIncidentStructure reads the exact list from the audit entry
          : [hiddenFromEveryone(plan.guildId)],
      });
    }
    if (
      entry.action === RestoreAuditLogEvent.RoleDelete &&
      !roles.some((role) => role.id === entry.targetId)
    ) {
      const name = old(entry, 'name');
      if (typeof name !== 'string') continue;
      const color = old(entry, 'color');
      const permissions = old(entry, 'permissions');
      const hoist = old(entry, 'hoist');
      const mentionable = old(entry, 'mentionable');
      roles.push({
        id: entry.targetId,
        name,
        color: typeof color === 'number' ? color : 0,
        permissions: typeof permissions === 'string' ? permissions : '0',
        position: 1,
        hoist: typeof hoist === 'boolean' ? hoist : false,
        mentionable: typeof mentionable === 'boolean' ? mentionable : false,
      });
    }
  }
  return { ...snapshot, roles, channels };
}

type OrderChannel = { id: string; parentId: string | null; type: number; position: number };

/**
 * Bulk channel order after a restore. Within each (category, text/voice) group that contains a
 * restored channel, the slots held by channels known to the restore point are re-filled in the
 * restore point's order; channels created since keep their slots. Returns only changed positions.
 */
export function planChannelOrder(
  snapshotChannels: Array<{ id: string; parent_id: string | null; type: number; position: number }>,
  current: OrderChannel[],
  restoredIdMap: Map<string, string>,
): Array<{ id: string; position: number }> {
  const isVoice = (type: number) => type === 2 || type === 13;
  const groupKey = (parentId: string | null, type: number) =>
    type === 4 ? 'categories' : (parentId ?? 'root') + ':' + (isVoice(type) ? 'voice' : 'text');
  const toCurrent = (id: string) => restoredIdMap.get(id) ?? id;
  const snapshotRank = new Map<string, number>();
  [...snapshotChannels]
    .sort((a, b) => a.position - b.position)
    .forEach((channel, index) => snapshotRank.set(toCurrent(channel.id), index));
  const restored = new Set(restoredIdMap.values());
  const groups = new Map<string, OrderChannel[]>();
  for (const channel of current) {
    const key = groupKey(channel.parentId, channel.type);
    groups.set(key, [...(groups.get(key) ?? []), channel]);
  }
  const updates: Array<{ id: string; position: number }> = [];
  for (const members of groups.values()) {
    if (!members.some((channel) => restored.has(channel.id))) continue;
    const ordered = [...members].sort(
      (a, b) => a.position - b.position || a.id.localeCompare(b.id),
    );
    const knownSlots = ordered
      .map((channel, index) => (snapshotRank.has(channel.id) ? index : -1))
      .filter((index) => index >= 0);
    const knownSorted = ordered
      .filter((channel) => snapshotRank.has(channel.id))
      .sort((a, b) => snapshotRank.get(a.id)! - snapshotRank.get(b.id)!);
    const final = [...ordered];
    knownSlots.forEach((slot, i) => {
      final[slot] = knownSorted[i]!;
    });
    final.forEach((channel, index) => {
      const before = ordered.findIndex((item) => item.id === channel.id);
      if (before !== index || channel.position !== index)
        updates.push({ id: channel.id, position: index });
    });
  }
  return updates;
}

const restorePause = (ms = 350) => new Promise((resolve) => setTimeout(resolve, ms));

/** Restores only objects referenced by this actor's delete/update audit entries. */
export async function restoreIncidentStructure(
  guild: DiscordGuild,
  plan: IncidentRollbackPlan,
  storedSnapshot: GuildStructureSnapshot | null,
): Promise<IncidentRestoreReport> {
  const report: IncidentRestoreReport = {
    rolesCreated: 0,
    rolesUpdated: 0,
    channelsCreated: 0,
    overwritesRestored: 0,
    failures: [],
    membersUpdated: 0,
    guildSettingsRestored: 0,
    roleIdMap: {},
    channelIdMap: {},
  };
  const bot = guild.members.me;
  let snapshot = storedSnapshot;
  const hasDeletions = plan.restore.some(
    (entry) =>
      entry.action === RestoreAuditLogEvent.ChannelDelete ||
      entry.action === RestoreAuditLogEvent.RoleDelete,
  );
  if (!snapshot && hasDeletions) {
    try {
      const shell = await captureGuildStructure(guild);
      snapshot = { ...shell, roles: [], channels: [] };
    } catch {
      snapshot = null;
    }
  }
  if (snapshot) {
    const known = new Set(snapshot.channels.map((channel) => channel.id));
    for (const entry of plan.restore)
      if (
        entry.action === RestoreAuditLogEvent.ChannelDelete &&
        entry.targetId &&
        !known.has(entry.targetId) &&
        !Array.isArray(entry.changes.find((c) => c.key === 'permission_overwrites')?.old)
      )
        report.failures.push(
          'channel ' +
            String(entry.changes.find((c) => c.key === 'name')?.old ?? entry.targetId) +
            ': previous permissions are unknown, so it was restored hidden from @everyone',
        );
    snapshot = withAuditDeletionFallback(snapshot, plan);
  }
  if (!snapshot) {
    report.failures.push(
      'No pre-incident structure snapshot is available; structure restoration was skipped.',
    );

    for (const change of plan.memberRoleChanges) {
      const member = await guild.members.fetch(change.memberId).catch(() => null);
      if (!member || !bot) {
        report.failures.push('member ' + change.memberId + ': member or bot role unavailable');
        continue;
      }
      const manageable = (id: string) => {
        const role = guild.roles.cache.get(id);
        return Boolean(
          role &&
            !role.managed &&
            role.id !== guild.id &&
            bot.roles.highest.comparePositionTo(role) > 0,
        );
      };
      try {
        const add = change.addBack.filter(manageable);
        const remove = change.remove.filter(manageable);
        if (add.length) await member.roles.add(add, 'Hexguard automatic incident rollback');
        if (remove.length)
          await member.roles.remove(remove, 'Hexguard automatic incident rollback');
        if (add.length || remove.length) report.membersUpdated++;
      } catch (error) {
        report.failures.push(
          'member ' +
            change.memberId +
            ' roles: ' +
            (error instanceof Error ? error.message : 'Discord API error'),
        );
      }
      await restorePause();
    }
    return report;
  }

  const roleIds = new Set<string>();
  const channelIds = new Set<string>();
  const guildKeys = new Set<string>();
  for (const entry of plan.restore) {
    if (
      entry.action === RestoreAuditLogEvent.RoleDelete ||
      entry.action === RestoreAuditLogEvent.RoleUpdate
    ) {
      if (entry.targetId) roleIds.add(entry.targetId);
    }
    if (
      entry.action === RestoreAuditLogEvent.ChannelDelete ||
      entry.action === RestoreAuditLogEvent.ChannelUpdate
    ) {
      if (entry.targetId) channelIds.add(entry.targetId);
    }
    if (entry.action === RestoreAuditLogEvent.GuildUpdate) {
      for (const change of entry.changes) guildKeys.add(change.key);
    }
  }

  const beforeValue = (entry: IncidentAuditRecord | undefined, key: string) =>
    entry?.changes.find((change) => change.key === key)?.old;
  const channelEntries = originalValues(
    plan.restore.filter(
      (entry) =>
        entry.action === RestoreAuditLogEvent.ChannelDelete ||
        entry.action === RestoreAuditLogEvent.ChannelUpdate,
    ),
  );
  const roleEntries = originalValues(
    plan.restore.filter(
      (entry) =>
        entry.action === RestoreAuditLogEvent.RoleDelete ||
        entry.action === RestoreAuditLogEvent.RoleUpdate,
    ),
  );
  const directChannels = snapshot.channels
    .filter((channel) => channelIds.has(channel.id))
    .map((channel) => {
      const entry = channelEntries.get(channel.id);
      const oldOverwrites = beforeValue(entry, 'permission_overwrites');
      const overwrites = Array.isArray(oldOverwrites)
        ? oldOverwrites.flatMap((item) => {
            if (!item || typeof item !== 'object') return [];
            const value = item as Record<string, unknown>;
            if (typeof value.id !== 'string') return [];
            return [
              {
                id: value.id,
                type: typeof value.type === 'number' ? value.type : 0,
                allow: String(value.allow ?? '0'),
                deny: String(value.deny ?? '0'),
              },
            ];
          })
        : channel.overwrites;
      const oldName = beforeValue(entry, 'name');
      const oldType = beforeValue(entry, 'type');
      const oldPosition = beforeValue(entry, 'position');
      const oldParent = beforeValue(entry, 'parent_id');
      const oldTopic = beforeValue(entry, 'topic');
      const oldSlowmode = beforeValue(entry, 'rate_limit_per_user');
      const oldNsfw = beforeValue(entry, 'nsfw');
      const oldBitrate = beforeValue(entry, 'bitrate');
      const oldUserLimit = beforeValue(entry, 'user_limit');
      return {
        ...channel,
        name: typeof oldName === 'string' ? oldName : channel.name,
        type: typeof oldType === 'number' ? oldType : channel.type,
        position: typeof oldPosition === 'number' ? oldPosition : channel.position,
        parent_id:
          oldParent === null || typeof oldParent === 'string' ? oldParent : channel.parent_id,
        topic: oldTopic === null || typeof oldTopic === 'string' ? oldTopic : channel.topic,
        slowmode: typeof oldSlowmode === 'number' ? oldSlowmode : channel.slowmode,
        nsfw: typeof oldNsfw === 'boolean' ? oldNsfw : channel.nsfw,
        ...(typeof oldBitrate === 'number' ? { bitrate: oldBitrate } : {}),
        ...(typeof oldUserLimit === 'number' ? { user_limit: oldUserLimit } : {}),
        overwrites,
      };
    });
  const directRoles = snapshot.roles
    .filter((role) => roleIds.has(role.id))
    .map((role) => {
      const entry = roleEntries.get(role.id);
      const oldName = beforeValue(entry, 'name');
      const oldPermissions = beforeValue(entry, 'permissions');
      const oldColor = beforeValue(entry, 'color');
      const oldHoist = beforeValue(entry, 'hoist');
      const oldMentionable = beforeValue(entry, 'mentionable');
      const oldPosition = beforeValue(entry, 'position');
      return {
        ...role,
        name: typeof oldName === 'string' ? oldName : role.name,
        permissions: typeof oldPermissions === 'string' ? oldPermissions : role.permissions,
        color: typeof oldColor === 'number' ? oldColor : role.color,
        hoist: typeof oldHoist === 'boolean' ? oldHoist : role.hoist,
        mentionable: typeof oldMentionable === 'boolean' ? oldMentionable : role.mentionable,
        position: typeof oldPosition === 'number' ? oldPosition : role.position,
      };
    });
  let currentSnapshot: GuildStructureSnapshot;
  try {
    currentSnapshot = await captureGuildStructure(guild);
  } catch (error) {
    report.failures.push(
      'Could not capture current structure for safe ID mapping: ' +
        (error instanceof Error ? error.message : 'Discord API error'),
    );
    return report;
  }
  const currentChannels = new Map(currentSnapshot.channels.map((channel) => [channel.id, channel]));
  const currentRoles = new Map(currentSnapshot.roles.map((role) => [role.id, role]));

  const supportChannelIds = new Set<string>();
  for (const channel of directChannels) {
    let parentId = channel.parent_id;
    while (parentId && !channelIds.has(parentId) && !supportChannelIds.has(parentId)) {
      if (!currentChannels.has(parentId)) break;
      supportChannelIds.add(parentId);
      parentId = currentChannels.get(parentId)?.parent_id ?? null;
    }
  }
  const supportChannels = [...supportChannelIds].flatMap((id) =>
    currentChannels.has(id) ? [currentChannels.get(id)!] : [],
  );
  const supportRoleIds = new Set<string>();
  for (const channel of directChannels) {
    for (const overwrite of channel.overwrites) {
      if (overwrite.type === 0 && overwrite.id !== guild.id && !roleIds.has(overwrite.id)) {
        supportRoleIds.add(overwrite.id);
      }
    }
  }
  const supportRoles = [...supportRoleIds].flatMap((id) =>
    currentRoles.has(id) ? [currentRoles.get(id)!] : [],
  );
  const roles = [...directRoles, ...supportRoles];
  const channels = [...directChannels, ...supportChannels];
  const targeted: GuildStructureSnapshot = { ...snapshot, roles, channels };

  if (roles.length || channels.length) {
    try {
      const applied = await applyRestore(guild, targeted, 'automatic incident rollback');
      report.rolesCreated = applied.rolesCreated;
      report.rolesUpdated = applied.rolesUpdated;
      report.channelsCreated = applied.channelsCreated;
      report.overwritesRestored = applied.overwritesRestored;
      report.failures.push(...applied.failures);
    } catch (error) {
      report.failures.push(
        'Snapshot restore: ' + (error instanceof Error ? error.message : 'Discord API error'),
      );
    }
  }

  for (const wanted of directRoles) {
    let role = guild.roles.cache.get(wanted.id) ?? null;
    if (!role) {
      const matches = guild.roles.cache.filter(
        (candidate) => !candidate.managed && candidate.name === wanted.name,
      );
      if (matches.size === 1) role = matches.first() ?? null;
      else {
        report.failures.push(
          'role ' + wanted.name + ': recreated role could not be identified uniquely',
        );
        continue;
      }
    }
    if (role) report.roleIdMap[wanted.id] = role.id;
    if (
      !role ||
      role.managed ||
      !role.editable ||
      !bot ||
      bot.roles.highest.comparePositionTo(role) <= 0
    ) {
      report.failures.push('role ' + wanted.name + ': above Hexguard or not editable');
      continue;
    }
    try {
      await role.edit({
        name: wanted.name,
        color: wanted.color,
        hoist: wanted.hoist,
        mentionable: wanted.mentionable,
        reason: 'Hexguard automatic incident rollback',
      });
      await role.setPosition(wanted.position, { reason: 'Hexguard automatic incident rollback' });
      report.rolesUpdated++;
    } catch (error) {
      report.failures.push(
        'role ' +
          wanted.name +
          ': ' +
          (error instanceof Error ? error.message : 'Discord API error'),
      );
    }
    await restorePause();
  }

  const channelMap = new Map<string, string>();
  const orderedChannels = [...directChannels].sort(
    (a, b) => Number(a.type !== 4) - Number(b.type !== 4) || a.position - b.position,
  );
  for (const wanted of orderedChannels) {
    let channel = guild.channels.cache.get(wanted.id) ?? null;
    const parentId = wanted.parent_id
      ? (channelMap.get(wanted.parent_id) ?? wanted.parent_id)
      : null;
    if (!channel) {
      const matches = guild.channels.cache.filter(
        (candidate) =>
          !candidate.isThread() &&
          candidate.name === wanted.name &&
          candidate.type === wanted.type &&
          (candidate.parentId ?? null) === parentId,
      );
      if (matches.size === 1) channel = matches.first() ?? null;
      else {
        report.failures.push(
          'channel ' + wanted.name + ': recreated channel could not be identified uniquely',
        );
        continue;
      }
    }
    if (!channel) continue;
    channelMap.set(wanted.id, channel.id);
    report.channelIdMap[wanted.id] = channel.id;
    if (!('permissionOverwrites' in channel) || !('edit' in channel)) continue;
    try {
      const edit: Record<string, unknown> = {
        name: wanted.name,
        position: wanted.position,
        nsfw: wanted.nsfw,
        reason: 'Hexguard automatic incident rollback',
      };
      if ('topic' in channel) edit.topic = wanted.topic;
      if ('rateLimitPerUser' in channel) edit.rateLimitPerUser = wanted.slowmode;
      if ('bitrate' in channel && wanted.bitrate)
        edit.bitrate = Math.min(wanted.bitrate, guild.maximumBitrate);
      if ('userLimit' in channel && wanted.user_limit !== undefined)
        edit.userLimit = wanted.user_limit;
      if ('setParent' in channel) {
        edit.parent = wanted.parent_id
          ? (channelMap.get(wanted.parent_id) ?? wanted.parent_id)
          : null;
      }
      await (
        channel as unknown as { edit: (options: Record<string, unknown>) => Promise<unknown> }
      ).edit(edit);
    } catch (error) {
      report.failures.push(
        'channel ' +
          wanted.name +
          ': ' +
          (error instanceof Error ? error.message : 'Discord API error'),
      );
    }
    await restorePause();
  }

  if (channelMap.size) {
    try {
      const current = [...guild.channels.cache.values()]
        .filter((channel) => !channel.isThread())
        .map((channel) => ({
          id: channel.id,
          parentId: channel.parentId ?? null,
          type: channel.type,
          position: 'rawPosition' in channel ? Number(channel.rawPosition) : 0,
        }));
      const updates = planChannelOrder(snapshot.channels, current, channelMap);
      if (updates.length) {
        await guild.channels.setPositions(
          updates.map((update) => ({ channel: update.id, position: update.position })),
        );
      }
    } catch (error) {
      report.failures.push(
        'channel order: ' + (error instanceof Error ? error.message : 'Discord API error'),
      );
    }
  }

  for (const change of plan.memberRoleChanges) {
    const member = await guild.members.fetch(change.memberId).catch(() => null);
    if (!member || !bot) {
      report.failures.push('member ' + change.memberId + ': member or bot role unavailable');
      continue;
    }
    const manageable = (id: string) => {
      const role = guild.roles.cache.get(id);
      return Boolean(
        role &&
          !role.managed &&
          role.id !== guild.id &&
          bot.roles.highest.comparePositionTo(role) > 0,
      );
    };
    try {
      const add = change.addBack.filter(manageable);
      const remove = change.remove.filter(manageable);
      if (add.length) await member.roles.add(add, 'Hexguard automatic incident rollback');
      if (remove.length) await member.roles.remove(remove, 'Hexguard automatic incident rollback');
      if (add.length || remove.length) report.membersUpdated++;
    } catch (error) {
      report.failures.push(
        'member ' +
          change.memberId +
          ' roles: ' +
          (error instanceof Error ? error.message : 'Discord API error'),
      );
    }
    await restorePause();
  }

  if (guildKeys.size) {
    const settings = snapshot.settings;
    const guildBefore = new Map<string, unknown>();
    // Earliest value wins; `undefined` (not set before, or an undo) falls back to the snapshot.
    for (const entry of originalValues(
      plan.restore.filter((item) => item.action === RestoreAuditLogEvent.GuildUpdate),
    ).values())
      for (const change of entry.changes)
        if (change.old !== undefined) guildBefore.set(change.key, change.old);
    const source: Record<string, unknown> = {
      name: guildBefore.has('name') ? guildBefore.get('name') : settings.name,
      verification_level: guildBefore.has('verification_level')
        ? guildBefore.get('verification_level')
        : settings.verification_level,
      default_message_notifications: guildBefore.has('default_message_notifications')
        ? guildBefore.get('default_message_notifications')
        : settings.default_message_notifications,
      explicit_content_filter: guildBefore.has('explicit_content_filter')
        ? guildBefore.get('explicit_content_filter')
        : settings.explicit_content_filter,
      afk_timeout: guildBefore.has('afk_timeout')
        ? guildBefore.get('afk_timeout')
        : settings.afk_timeout,
      afk_channel_id: guildBefore.has('afk_channel_id')
        ? guildBefore.get('afk_channel_id')
        : settings.afk_channel_id,
      system_channel_id: guildBefore.has('system_channel_id')
        ? guildBefore.get('system_channel_id')
        : settings.system_channel_id,
      rules_channel_id: guildBefore.has('rules_channel_id')
        ? guildBefore.get('rules_channel_id')
        : settings.rules_channel_id,
      public_updates_channel_id: guildBefore.has('public_updates_channel_id')
        ? guildBefore.get('public_updates_channel_id')
        : settings.public_updates_channel_id,
      safety_alerts_channel_id: guildBefore.has('safety_alerts_channel_id')
        ? guildBefore.get('safety_alerts_channel_id')
        : settings.safety_alerts_channel_id,
    };
    const names: Record<string, string> = {
      name: 'name',
      verification_level: 'verificationLevel',
      default_message_notifications: 'defaultMessageNotifications',
      explicit_content_filter: 'explicitContentFilter',
      afk_timeout: 'afkTimeout',
      afk_channel_id: 'afkChannel',
      system_channel_id: 'systemChannel',
      rules_channel_id: 'rulesChannel',
      public_updates_channel_id: 'publicUpdatesChannel',
      safety_alerts_channel_id: 'safetyAlertsChannel',
      preferred_locale: 'preferredLocale',
    };
    const values: Record<string, unknown> = {};
    for (const key of guildKeys) if (key in names) values[names[key]!] = source[key];
    for (const key of [
      'afkChannel',
      'systemChannel',
      'rulesChannel',
      'publicUpdatesChannel',
      'safetyAlertsChannel',
    ]) {
      const id = values[key];
      if (typeof id === 'string' && channelMap.has(id)) values[key] = channelMap.get(id);
    }
    try {
      if (Object.keys(values).length) {
        await guild.edit({ ...values, reason: 'Hexguard automatic incident rollback' } as never);
        report.guildSettingsRestored++;
      }
    } catch (error) {
      report.failures.push(
        'guild settings: ' + (error instanceof Error ? error.message : 'Discord API error'),
      );
    }
  }
  return report;
}

export type IncidentRollbackUndoResult = {
  restored: IncidentRestoreReport;
  removedRestoredChannels: number;
  removedRestoredRoles: number;
  nonRestorable: string[];
};

/** Best-effort structural undo. Discord cannot recreate deleted message history or webhook tokens. */
export async function undoIncidentRollback(
  guild: DiscordGuild,
  data: Record<string, unknown>,
): Promise<IncidentRollbackUndoResult> {
  const startedAt = typeof data.startedAt === 'number' ? data.startedAt : Date.now();
  const restoreMap = data.restoration as
    | {
        roleIdMap?: Record<string, string>;
        channelIdMap?: Record<string, string>;
      }
    | undefined;
  const bot = guild.members.me;
  let removedRestoredRoles = 0;
  let removedRestoredChannels = 0;
  const failures: string[] = [];

  for (const [originalId, restoredId] of Object.entries(restoreMap?.channelIdMap ?? {})) {
    if (originalId === restoredId) continue;
    const channel = await guild.channels.fetch(restoredId).catch(() => null);
    if (!channel || channel.createdTimestamp === null || channel.createdTimestamp < startedAt)
      continue;
    if (
      bot &&
      channel.permissionsFor(bot)?.has(PermissionFlagsBits.ManageChannels) &&
      'delete' in channel
    ) {
      try {
        await (
          channel as typeof channel & { delete: (reason?: string) => Promise<unknown> }
        ).delete('Undo Hexguard automatic incident rollback');
        removedRestoredChannels++;
      } catch (error) {
        failures.push(
          'Undo channel ' +
            restoredId +
            ': ' +
            (error instanceof Error ? error.message : 'Discord API error'),
        );
      }
    } else {
      failures.push('Undo channel ' + restoredId + ': missing Manage Channels');
    }
    await restorePause();
  }

  for (const [originalId, restoredId] of Object.entries(restoreMap?.roleIdMap ?? {})) {
    if (originalId === restoredId) continue;
    const role = await guild.roles.fetch(restoredId).catch(() => null);
    if (!role || role.createdTimestamp < startedAt) continue;
    if (!role.managed && role.editable && bot && bot.roles.highest.comparePositionTo(role) > 0) {
      try {
        await role.delete('Undo Hexguard automatic incident rollback');
        removedRestoredRoles++;
      } catch (error) {
        failures.push(
          'Undo role ' +
            restoredId +
            ': ' +
            (error instanceof Error ? error.message : 'Discord API error'),
        );
      }
    } else {
      failures.push('Undo role ' + restoredId + ': managed or above Hexguard');
    }
    await restorePause();
  }

  const postSnapshot = data.postIncidentSnapshot as GuildStructureSnapshot | undefined;
  const rawPlan = data.plan as IncidentRollbackPlan | undefined;
  let restored: IncidentRestoreReport = {
    rolesCreated: 0,
    rolesUpdated: 0,
    channelsCreated: 0,
    overwritesRestored: 0,
    failures: [],
    membersUpdated: 0,
    guildSettingsRestored: 0,
    roleIdMap: {},
    channelIdMap: {},
  };
  if (postSnapshot && rawPlan) {
    const extraRestore = rawPlan.cleanup.flatMap((target) => {
      if (target.resource === 'channel')
        return [
          {
            id: 'undo-cleaned-channel-' + target.id,
            action: RestoreAuditLogEvent.ChannelDelete,
            executorId: rawPlan.actorId,
            targetId: target.id,
            createdTimestamp: rawPlan.endAt,
            changes: [],
          },
        ];
      if (target.resource === 'role')
        return [
          {
            id: 'undo-cleaned-role-' + target.id,
            action: RestoreAuditLogEvent.RoleDelete,
            executorId: rawPlan.actorId,
            targetId: target.id,
            createdTimestamp: rawPlan.endAt,
            changes: [],
          },
        ];
      return [];
    });
    const reverseMembers = rawPlan.memberRoleChanges.map((change) => ({
      memberId: change.memberId,
      addBack: change.remove,
      remove: change.addBack,
    }));
    restored = await restoreIncidentStructure(
      guild,
      {
        ...rawPlan,
        // Undo goes back to the post-incident snapshot. Resources the attacker deleted must stay
        // deleted (their restored copies were just removed), and the audit log's "before" values
        // are the state being undone, so only the keys are kept.
        restore: [
          ...rawPlan.restore
            .filter(
              (entry) =>
                entry.action !== RestoreAuditLogEvent.ChannelDelete &&
                entry.action !== RestoreAuditLogEvent.RoleDelete,
            )
            .map((entry) => ({
              ...entry,
              changes: entry.changes.map((change) => ({ key: change.key })),
            })),
          ...extraRestore,
        ],
        memberRoleChanges: reverseMembers,
      },
      postSnapshot,
    );
  } else {
    restored.failures.push('Undo snapshot or incident plan is unavailable.');
  }

  const cleanup = data.cleanup as Partial<IncidentCleanupReport> | undefined;
  const nonRestorable: string[] = [];
  if ((cleanup?.messagesDeleted ?? 0) > 0) nonRestorable.push('deleted message history');
  if ((cleanup?.webhooksDeleted ?? 0) > 0) nonRestorable.push('deleted webhooks and their tokens');
  if ((cleanup?.invitesDeleted ?? 0) > 0) nonRestorable.push('deleted invite codes');
  if ((cleanup?.emojisDeleted ?? 0) > 0) nonRestorable.push('deleted custom emojis');
  if ((cleanup?.stickersDeleted ?? 0) > 0) nonRestorable.push('deleted stickers');
  restored.failures.push(...failures);
  return { restored, removedRestoredChannels, removedRestoredRoles, nonRestorable };
}
