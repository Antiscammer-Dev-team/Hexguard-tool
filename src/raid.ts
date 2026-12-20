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

/** Human-readable bilingual /raid status with viewer-localized Discord timestamps. */
export function formatRaidStatus(
  settings: RaidSettings,
  activeLockdownUntil: string | null,
  spanish: boolean,
): string {
  const labels = spanish
    ? {
        title: '**Estado de Raid Mode**',
        enabled: 'Estado: ',
        joinThreshold: 'Umbral de entradas: ',
        minAccountAge: 'Antigüedad mínima de cuenta: ',
        newAccountAction: 'Acción para cuentas nuevas: ',
        autoLockdown: 'Bloqueo automático: ',
        logChannel: 'Canal de registro: ',
        lockdown: 'Bloqueo: ',
        notSet: 'Sin configurar',
        inactive: 'Inactivo',
        active: 'Activo',
        activeUntil: 'Activo hasta ',
        days: ' días',
      }
    : {
        title: '**Raid Mode status**',
        enabled: 'Enabled: ',
        joinThreshold: 'Join threshold: ',
        minAccountAge: 'Minimum account age: ',
        newAccountAction: 'New-account action: ',
        autoLockdown: 'Automatic lockdown: ',
        logChannel: 'Log channel: ',
        lockdown: 'Lockdown: ',
        notSet: 'Not set',
        inactive: 'Inactive',
        active: 'Active',
        activeUntil: 'Active until ',
        days: ' days',
      };
  const yes = spanish ? 'Activado' : 'On';
  const no = spanish ? 'Desactivado' : 'Off';
  const action =
    settings.newAccountAction === 'timeout'
      ? spanish
        ? 'Aislar temporalmente'
        : 'Timeout'
      : spanish
        ? 'Solo alertas'
        : 'Alert only';
  const logChannel = settings.logChannelId ? '<#' + settings.logChannelId + '>' : labels.notSet;
  const until = activeLockdownUntil ? Date.parse(activeLockdownUntil) : Number.NaN;
  let lockdown = activeLockdownUntil ? labels.active : labels.inactive;
  if (Number.isFinite(until)) {
    lockdown = labels.activeUntil + '<t:' + Math.floor(until / 1000) + ':f>';
  }
  return [
    labels.title,
    labels.enabled + (settings.enabled ? yes : no),
    labels.joinThreshold + settings.joinThreshold + ' / ' + settings.windowSeconds + ' s',
    labels.minAccountAge + settings.minAccountAgeDays + labels.days,
    labels.newAccountAction + action,
    labels.autoLockdown + (settings.autoLockdown ? yes : no),
    labels.logChannel + logChannel,
    labels.lockdown + lockdown,
  ].join('\n');
}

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

/** Commands with their own safety/cooldown flow bypass the generic guild command cooldown. */
const COOLDOWN_EXEMPT_COMMANDS = new Set([
  'raid',
  'raidmode',
  'lockdown',
  'antinuke',
  'snapshot',
  'playbook',
  'modroles',
]);

export function isRaidCommandCooldownExempt(commandName: string) {
  return COOLDOWN_EXEMPT_COMMANDS.has(commandName);
}

/** Cooldown key: per guild, user and command; one command never blocks another. */
export function commandCooldownKey(guildId: string, userId: string, commandName: string) {
  return guildId + ':' + userId + ':' + commandName;
}

export function formatCommandCooldownMessage(retryAt: number, spanish: boolean): string {
  return spanish
    ? 'Este comando estará disponible <t:' + retryAt + ':R>.'
    : 'This command will be available <t:' + retryAt + ':R>.';
}

export class CommandCooldowns {
  private readonly lastUse = new Map<string, number>();

  remaining(key: string, cooldownMs: number, now = Date.now()): number {
    const last = this.lastUse.get(key);
    return last === undefined ? 0 : Math.max(0, last + cooldownMs - now);
  }

  /** A rejected attempt never moves the original expiry forward. */
  claim(key: string, cooldownMs: number, now = Date.now()): number {
    const remaining = this.remaining(key, cooldownMs, now);
    if (remaining > 0) return remaining;
    this.lastUse.set(key, now);
    return 0;
  }

  prune(now = Date.now(), maxAgeMs = 60 * 60 * 1000) {
    for (const [key, last] of this.lastUse) {
      if (now - last > maxAgeMs) this.lastUse.delete(key);
    }
  }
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
