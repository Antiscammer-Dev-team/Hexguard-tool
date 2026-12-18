/**
 * Pre-nuke chain: a new or low-trust account receives a privileged role and then adds a bot.
 * That bot is the usual nuker. The bot add is already blocked as an immediate event; this
 * tracker raises it to the top severity so the panic tier and alerts match the real risk.
 */
export const CHAIN_WINDOW_MS = 30 * 60 * 1000;
export const LOW_TRUST_ACCOUNT_DAYS = 7;
export const LOW_TRUST_JOIN_HOURS = 24;

export function isLowTrust(
  member: { createdTimestamp: number; joinedTimestamp: number | null },
  now = Date.now(),
) {
  const accountDays = (now - member.createdTimestamp) / 86_400_000;
  const joinedHours =
    member.joinedTimestamp === null ? Infinity : (now - member.joinedTimestamp) / 3_600_000;
  return accountDays < LOW_TRUST_ACCOUNT_DAYS || joinedHours < LOW_TRUST_JOIN_HOURS;
}

export class PreNukeChain {
  private readonly grants = new Map<string, number>();

  recordPrivilegedGrant(guildId: string, targetId: string, lowTrust: boolean, now = Date.now()) {
    if (!lowTrust) return;
    this.prune(now);
    this.grants.set(guildId + ':' + targetId, now);
  }

  /** True when this executor was given a privileged role as a low-trust account recently. */
  isChain(guildId: string, executorId: string, now = Date.now()) {
    const at = this.grants.get(guildId + ':' + executorId);
    return at !== undefined && now - at <= CHAIN_WINDOW_MS;
  }

  private prune(now: number) {
    if (this.grants.size < 500) return;
    for (const [key, at] of this.grants) if (now - at > CHAIN_WINDOW_MS) this.grants.delete(key);
  }
}

export const preNukeChain = new PreNukeChain();
