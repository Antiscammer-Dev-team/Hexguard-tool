/**
 * Small in-memory sliding-window limiter for dashboard preview endpoints.
 * Keys are per session + guild, so one user spamming a button cannot
 * hammer Discord/Supabase. Memory is bounded by pruning stale keys.
 */
export interface SlidingWindowLimiter {
  allow(key: string, now?: number): boolean;
  size(): number;
}

export function createSlidingWindowLimiter(options: {
  limit: number;
  windowMs: number;
  maxKeys?: number;
}): SlidingWindowLimiter {
  const { limit, windowMs, maxKeys = 5000 } = options;
  const hits = new Map<string, number[]>();

  function prune(now: number) {
    for (const [key, times] of hits) {
      if (now - times[times.length - 1] >= windowMs) hits.delete(key);
    }
    // Hard cap: if every key is still active, evict the oldest ones (Map keeps insertion order).
    for (const key of hits.keys()) {
      if (hits.size < maxKeys) break;
      hits.delete(key);
    }
  }

  return {
    allow(key, now = Date.now()) {
      if (hits.size >= maxKeys) prune(now);
      const recent = (hits.get(key) ?? []).filter((time) => now - time < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.set(key, recent);
      return true;
    },
    size() {
      return hits.size;
    },
  };
}
