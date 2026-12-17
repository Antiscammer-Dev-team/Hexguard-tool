export const GHOST_PING_TTL_MS = 2 * 60 * 1000;
export const GHOST_PING_MAX_PER_GUILD = 200;

export interface GhostPingSnapshot {
  messageId: string;
  channelId: string;
  authorId: string;
  userIds: string[];
  roleIds: string[];
  mentionEveryone: boolean;
  createdAt: number;
}

export interface GhostPingSettings {
  enabled: boolean;
  logChannelId: string | null;
}

export interface GhostPingMessageMetadata {
  guildId: string;
  messageId: string;
  channelId: string;
  authorId: string;
  authorIsBot: boolean;
  userIds: Iterable<string>;
  roleIds: Iterable<string>;
  mentionEveryone: boolean;
}

export interface MessageDeleteAuditEntry {
  targetId: string | null;
  executorId: string | null;
  channelId: string | null;
  createdTimestamp: number;
}

export class GhostPingMonitor {
  private readonly snapshots = new Map<string, Map<string, GhostPingSnapshot>>();
  private readonly settings = new Map<string, GhostPingSettings>();

  record(metadata: GhostPingMessageMetadata, now = Date.now()): boolean {
    if (metadata.authorIsBot) return false;
    const userIds = [...new Set(metadata.userIds)];
    const roleIds = [...new Set(metadata.roleIds)];
    if (!userIds.length && !roleIds.length && !metadata.mentionEveryone) return false;

    this.pruneGuild(metadata.guildId, now);
    let guildSnapshots = this.snapshots.get(metadata.guildId);
    if (!guildSnapshots) {
      guildSnapshots = new Map();
      this.snapshots.set(metadata.guildId, guildSnapshots);
    }
    guildSnapshots.set(metadata.messageId, {
      messageId: metadata.messageId,
      channelId: metadata.channelId,
      authorId: metadata.authorId,
      userIds,
      roleIds,
      mentionEveryone: metadata.mentionEveryone,
      createdAt: now,
    });
    while (guildSnapshots.size > GHOST_PING_MAX_PER_GUILD) {
      const oldestId = guildSnapshots.keys().next().value;
      if (!oldestId) break;
      guildSnapshots.delete(oldestId);
    }
    return true;
  }

  take(guildId: string, messageId: string, now = Date.now()): GhostPingSnapshot | null {
    const guildSnapshots = this.snapshots.get(guildId);
    const snapshot = guildSnapshots?.get(messageId) ?? null;
    guildSnapshots?.delete(messageId);
    if (guildSnapshots?.size === 0) this.snapshots.delete(guildId);
    if (!snapshot || now - snapshot.createdAt > GHOST_PING_TTL_MS) return null;
    return snapshot;
  }

  configure(guildId: string, logChannelId: string): void {
    this.settings.set(guildId, { enabled: true, logChannelId });
  }

  disable(guildId: string): void {
    this.settings.delete(guildId);
    this.snapshots.delete(guildId);
  }

  getSettings(guildId: string): GhostPingSettings {
    return this.settings.get(guildId) ?? { enabled: false, logChannelId: null };
  }

  private pruneGuild(guildId: string, now: number): void {
    const guildSnapshots = this.snapshots.get(guildId);
    if (!guildSnapshots) return;
    for (const [messageId, snapshot] of guildSnapshots) {
      if (now - snapshot.createdAt > GHOST_PING_TTL_MS) guildSnapshots.delete(messageId);
    }
    if (guildSnapshots.size === 0) this.snapshots.delete(guildId);
  }
}

export function findMatchingDeleteExecutor(
  entries: MessageDeleteAuditEntry[],
  authorId: string,
  channelId: string,
  now = Date.now(),
): string | null {
  const match = entries.find(
    (entry) =>
      entry.targetId === authorId &&
      entry.channelId === channelId &&
      Boolean(entry.executorId) &&
      now - entry.createdTimestamp >= 0 &&
      now - entry.createdTimestamp <= 15_000,
  );
  return match?.executorId ?? null;
}
