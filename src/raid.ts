export const DEFAULT_RAID_SETTINGS = {
  enabled: false,
  joinThreshold: 8,
  windowSeconds: 10,
  minAccountAgeDays: 7,
  autoLockdown: false,
  newAccountAction: 'alert_only' as 'alert_only' | 'timeout',
  logChannelId: null as string | null,
  mentionRaidProtectionEnabled: true,
  mentionTotalLimit: 5,
  messageFloodEnabled: true,
  messageFloodThreshold: 6,
  messageFloodWindowSeconds: 5,
  repeatedMessageThreshold: 4,
  repeatedMessageWindowSeconds: 10,
  webhookSpamThreshold: 6,
  webhookSpamWindowSeconds: 5,
  timeoutMinutes: 10,
  webhookSpamAction: 'delete-webhook' as 'delete-webhook' | 'alert_only',
};
export type RaidSettings = typeof DEFAULT_RAID_SETTINGS;
export class RaidJoinWindow {
  private readonly joins = new Map<string, number[]>();
  record(guildId: string, now: number, windowSeconds: number): number {
    const cutoff = now - windowSeconds * 1000;
    const recent = (this.joins.get(guildId) ?? []).filter((time) => time > cutoff);
    recent.push(now);
    this.joins.set(guildId, recent);
    return recent.length;
  }
  clear(guildId: string) {
    this.joins.delete(guildId);
  }
}
export function accountAgeDays(createdTimestamp: number, now = Date.now()): number {
  if (!Number.isFinite(createdTimestamp) || createdTimestamp < 0) return Number.POSITIVE_INFINITY;
  return Math.max(0, Math.floor((now - createdTimestamp) / 86_400_000));
}
export function isBelowMinimumAccountAge(
  createdTimestamp: number,
  minimumDays: number,
  now = Date.now(),
) {
  return minimumDays > 0 && accountAgeDays(createdTimestamp, now) < minimumDays;
}
export function isRaidThresholdReached(count: number, threshold: number) {
  return (
    Number.isInteger(count) && Number.isInteger(threshold) && threshold > 0 && count >= threshold
  );
}
export function isLockdownExpired(expiresAt: string, now = Date.now()) {
  const timestamp = Date.parse(expiresAt);
  return !Number.isFinite(timestamp) || timestamp <= now;
}

/** Incident-response commands must never be slowed down by the command cooldown. */
const COOLDOWN_EXEMPT_COMMANDS = new Set([
  'raid',
  'raidmode',
  'lockdown',
  'antinuke',
  'snapshot',
  'playbook',
]);

export function isRaidCommandCooldownExempt(commandName: string) {
  return COOLDOWN_EXEMPT_COMMANDS.has(commandName);
}

/** Cooldown key: per user inside a server, so one admin never blocks another. */
export function commandCooldownKey(guildId: string, userId: string) {
  return guildId + ':' + userId;
}

export class NewAccountAlertBatch {
  private memberIds: string[] = [];
  private total = 0;

  add(memberId: string) {
    this.total += 1;
    if (this.memberIds.length < 20) this.memberIds.push(memberId);
  }

  summary() {
    return {
      count: this.total,
      memberIds: [...this.memberIds],
      omittedCount: Math.max(0, this.total - this.memberIds.length),
    };
  }
}

export async function persistSnapshotsBeforeMutation<T>(
  persist: () => Promise<void>,
  mutate: () => Promise<T>,
): Promise<T> {
  await persist();
  return mutate();
}

export async function mutateWithRollback<T>(
  mutate: () => Promise<T>,
  rollback: () => Promise<string[]>,
): Promise<T> {
  try {
    return await mutate();
  } catch (error) {
    const failures = await rollback();
    if (failures.length) {
      throw new Error(
        'Rollback incomplete: ' +
          failures.join('; ') +
          '. ' +
          (error instanceof Error ? error.message : 'Unexpected error'),
      );
    }
    throw error;
  }
}
