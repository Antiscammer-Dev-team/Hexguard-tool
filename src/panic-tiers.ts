/**
 * Tiered panic / lockdown policy. Severity follows the existing Anti-nuke scale:
 * S1 = most critical, S4 = lowest. Containment is always immediate and never waits
 * for the owner; lockdown scope and auto-revert depend on the level.
 */
export type PanicLevel = 'S1' | 'S2' | 'S3' | 'S4';
export type ThreatType = 'nuke' | 'raid' | 'other';
export type LockdownScope = 'none' | 'affected' | 'server';

export type PanicPolicy = {
  level: PanicLevel;
  containment: string[];
  lockdown: LockdownScope;
  revertMinutes: number;
  analysisMinutes: number;
};

const BASE: Record<PanicLevel, Omit<PanicPolicy, 'level' | 'containment'>> = {
  S1: { lockdown: 'server', revertMinutes: 60, analysisMinutes: 15 },
  S2: { lockdown: 'server', revertMinutes: 30, analysisMinutes: 10 },
  S3: { lockdown: 'affected', revertMinutes: 15, analysisMinutes: 5 },
  S4: { lockdown: 'none', revertMinutes: 0, analysisMinutes: 2 },
};

const CONTAINMENT: Record<ThreatType, Record<PanicLevel, string[]>> = {
  nuke: {
    S1: [
      'Strip or kick the attacker',
      'Quarantine roles with dangerous permissions that the owner did not grant',
      'Delete webhooks created during the attack',
    ],
    S2: ['Strip or kick the attacker', 'Delete webhooks created during the attack'],
    S3: ['Strip or kick the attacker'],
    S4: ['Alert only'],
  },
  raid: {
    S1: ['Time out or kick raid accounts', 'Delete raid messages', 'Pause invites'],
    S2: ['Time out or kick raid accounts', 'Delete raid messages', 'Pause invites'],
    S3: ['Time out raid accounts', 'Delete raid messages'],
    S4: ['Alert only'],
  },
  other: {
    S1: ['Strip the actor'],
    S2: ['Strip the actor'],
    S3: ['Alert and log'],
    S4: ['Alert only'],
  },
};

export function panicPolicy(level: PanicLevel, threat: ThreatType): PanicPolicy {
  return { level, containment: CONTAINMENT[threat][level], ...BASE[level] };
}

/** Escalates one step (S4 → S1) when several executors or an Administrator grant are involved. */
export function escalate(
  level: PanicLevel,
  signals: { multiExecutor?: boolean; adminGrant?: boolean },
) {
  if (!signals.multiExecutor && !signals.adminGrant) return level;
  const order: PanicLevel[] = ['S4', 'S3', 'S2', 'S1'];
  return order[Math.min(3, order.indexOf(level) + 1)]!;
}

export function shouldAutoLockdown(policy: PanicPolicy, autoLockdownOptIn: boolean) {
  return autoLockdownOptIn && policy.lockdown === 'server';
}

export function isPanicLevel(value: unknown): value is PanicLevel {
  return value === 'S1' || value === 'S2' || value === 'S3' || value === 'S4';
}
