/**
 * Similar-name raid signal. Clusters recent joins by normalized name, numeric
 * suffix patterns (name123 / name124), identical avatar hashes, account age and
 * invite code. Pure and in-memory only: nothing here is persisted.
 */

export type JoinSample = {
  userId: string;
  username: string;
  displayName?: string | null;
  avatarHash?: string | null;
  createdTimestamp: number;
  joinedTimestamp: number;
  inviteCode?: string | null;
  bot?: boolean;
};

export type JoinCluster = {
  key: string;
  reasons: string[];
  memberIds: string[];
  newAccounts: number;
};

export type ClusterOptions = {
  windowSeconds: number;
  minClusterSize: number;
  newAccountDays: number;
  now?: number;
};

export const DEFAULT_CLUSTER_OPTIONS: ClusterOptions = {
  windowSeconds: 120,
  minClusterSize: 4,
  newAccountDays: 7,
};

const LEET: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  $: 's',
};

/** Lowercase, strip accents/zero-width/separators, fold confusables. Keeps trailing digits. */
export function normalizeName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u200b-\u200f\u2060\ufeff]/g, '')
    .toLowerCase()
    .replace(/[\s._\-|~*]+/g, '');
}

/** Stem used for pattern matching: drop trailing digits, then fold leetspeak. */
export function nameStem(name: string): string {
  const base = normalizeName(name).replace(/\d+$/, '');
  return base.replace(/[013457@$]/g, (c) => LEET[c] ?? c);
}

export function levenshtein(a: string, b: string, max = Infinity): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/**
 * Two names are "similar" only when the stem is long enough to be distinctive.
 * Short common names (alex, sam, maria) never match on their own: they need a
 * numbered pattern AND a supporting signal (new account / same avatar / invite).
 */
export function namesSimilar(a: string, b: string): boolean {
  const sa = nameStem(a);
  const sb = nameStem(b);
  if (sa.length < 4 || sb.length < 4) return false;
  if (sa === sb) return true;
  if (sa.length < 7 || sb.length < 7) return false;
  return levenshtein(sa, sb, 1) <= 1;
}

function hasNumericSuffix(name: string) {
  return /\d{2,}$/.test(normalizeName(name));
}

const DAY = 86_400_000;

export class JoinClusterTracker {
  private readonly samples = new Map<string, JoinSample[]>();

  record(guildId: string, sample: JoinSample, windowSeconds: number) {
    const cutoff = sample.joinedTimestamp - windowSeconds * 1000;
    const list = (this.samples.get(guildId) ?? []).filter((s) => s.joinedTimestamp > cutoff);
    list.push(sample);
    // hard cap to bound memory during huge raids
    this.samples.set(guildId, list.slice(-500));
    return list;
  }

  clear(guildId: string) {
    this.samples.delete(guildId);
  }
}

/**
 * Finds suspicious clusters. A cluster qualifies when it reaches minClusterSize
 * and is backed by at least one strong signal:
 *  - same avatar hash (non-default)
 *  - similar names where the members are mostly new accounts or share a numbered pattern
 *  - same invite code where the members are mostly new accounts
 */
export function findJoinClusters(
  samples: JoinSample[],
  options: Partial<ClusterOptions> = {},
): JoinCluster[] {
  const opts = { ...DEFAULT_CLUSTER_OPTIONS, ...options };
  const now = opts.now ?? Math.max(0, ...samples.map((s) => s.joinedTimestamp));
  const recent = samples.filter(
    (s) => !s.bot && s.joinedTimestamp > now - opts.windowSeconds * 1000,
  );
  const isNew = (s: JoinSample) => now - s.createdTimestamp < opts.newAccountDays * DAY;
  const clusters: JoinCluster[] = [];

  const push = (key: string, members: JoinSample[], reasons: string[]) => {
    if (members.length < opts.minClusterSize) return;
    clusters.push({
      key,
      reasons,
      memberIds: members.map((m) => m.userId),
      newAccounts: members.filter(isNew).length,
    });
  };

  // 1) identical custom avatar
  const byAvatar = new Map<string, JoinSample[]>();
  for (const s of recent) {
    if (!s.avatarHash) continue;
    byAvatar.set(s.avatarHash, [...(byAvatar.get(s.avatarHash) ?? []), s]);
  }
  for (const [hash, members] of byAvatar) {
    push('avatar:' + hash.slice(0, 8), members, ['same avatar']);
  }

  // 2) similar names (greedy grouping on stems)
  const groups: JoinSample[][] = [];
  for (const s of recent) {
    const name = s.username;
    const g = groups.find((group) => namesSimilar(group[0]!.username, name));
    if (g) g.push(s);
    else groups.push([s]);
  }
  for (const members of groups) {
    if (members.length < opts.minClusterSize) continue;
    const newCount = members.filter(isNew).length;
    const numbered = members.filter((m) => hasNumericSuffix(m.username)).length;
    const reasons = ['similar names (' + nameStem(members[0]!.username) + '…)'];
    if (numbered >= Math.ceil(members.length * 0.75)) reasons.push('numbered pattern');
    if (newCount >= Math.ceil(members.length * 0.5)) reasons.push('mostly new accounts');
    if (reasons.length < 2) continue; // names alone never trigger
    push('name:' + nameStem(members[0]!.username), members, reasons);
  }

  // 3) same invite + new accounts burst
  const byInvite = new Map<string, JoinSample[]>();
  for (const s of recent) {
    if (!s.inviteCode || !isNew(s)) continue;
    byInvite.set(s.inviteCode, [...(byInvite.get(s.inviteCode) ?? []), s]);
  }
  for (const [code, members] of byInvite) {
    push('invite:' + code, members, ['same invite', 'new accounts']);
  }

  return clusters;
}

/** Announcement mode: join-burst threshold multiplier; cluster rules stay active. */
export const ANNOUNCE_MODE_MULTIPLIER = 4;
const announceUntil = new Map<string, number>();

export function setAnnounceMode(guildId: string, minutes: number, now = Date.now()) {
  if (minutes <= 0) announceUntil.delete(guildId);
  else announceUntil.set(guildId, now + minutes * 60_000);
  return announceUntil.get(guildId) ?? null;
}

export function announceModeUntil(guildId: string, now = Date.now()): number | null {
  const until = announceUntil.get(guildId);
  if (!until) return null;
  if (until <= now) {
    announceUntil.delete(guildId);
    return null;
  }
  return until;
}

export function effectiveJoinThreshold(base: number, guildId: string, now = Date.now()) {
  return announceModeUntil(guildId, now) ? base * ANNOUNCE_MODE_MULTIPLIER : base;
}

/** Parses "30m", "2h", "90" (minutes). Clamped to 1..1440. */
export function parseDurationMinutes(input: string): number | null {
  const m = /^\s*(\d{1,4})\s*([mh]?)\s*$/i.exec(input);
  if (!m) return null;
  const n = Number(m[1]) * (m[2]?.toLowerCase() === 'h' ? 60 : 1);
  if (n < 1 || n > 1440) return null;
  return n;
}

/** Accurate response for /raidmode off when no announcement mode was active. */
export function announcementModeOffMessage(wasActive: boolean, spanish: boolean): string {
  if (!wasActive) {
    return spanish ? 'No había ningún modo raid activo.' : 'No raid mode was active.';
  }
  const activeMessage = spanish
    ? [
        'El modo de anuncio está desactivado.',
        'Se vuelven a aplicar los umbrales normales de entradas.',
      ].join(' ')
    : 'Announcement mode is off. Normal join thresholds apply again.';
  return activeMessage;
}
