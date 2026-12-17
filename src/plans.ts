/**
 * Hexguard plans. Core security (anti-nuke, raid mode, lockdown, daily snapshots
 * and restore, audits, /fix) is free forever; Pro only adds extras.
 * Everything Pro stays inert unless PRO_ENABLED=true.
 */
export type PlanName = 'free' | 'pro';
export type PlanLimits = {
  /** Snapshots kept per guild. */
  snapshotRetention: number;
  /** Hours between automatic snapshots. */
  snapshotIntervalHours: number;
  /** DM assistant requests per user per day. */
  dmAiDailyPerUser: number;
  scheduledAudits: boolean;
  multiServerDashboard: boolean;
};

/** Free values must always equal current behaviour. */
export const PLAN_LIMITS: Readonly<Record<PlanName, Readonly<PlanLimits>>> = Object.freeze({
  free: Object.freeze({
    snapshotRetention: 7,
    snapshotIntervalHours: 24,
    dmAiDailyPerUser: 10,
    scheduledAudits: false,
    multiServerDashboard: false,
  }),
  pro: Object.freeze({
    snapshotRetention: 30,
    snapshotIntervalHours: 1,
    dmAiDailyPerUser: 50,
    scheduledAudits: true,
    multiServerDashboard: true,
  }),
});

export function isProEnabled(value: string | undefined = process.env.PRO_ENABLED): boolean {
  return value?.trim().toLowerCase() === 'true';
}

/** Pro limits apply only when the flag is on AND the guild is Pro. */
export function planFor(guildIsPro: boolean, flag: string | undefined = process.env.PRO_ENABLED) {
  return isProEnabled(flag) && guildIsPro ? 'pro' : 'free';
}

export function limitsFor(
  guildIsPro: boolean,
  flag: string | undefined = process.env.PRO_ENABLED,
): Readonly<PlanLimits> {
  return PLAN_LIMITS[planFor(guildIsPro, flag)];
}
