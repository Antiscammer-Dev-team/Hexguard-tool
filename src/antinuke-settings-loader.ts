export type AntiNukeSettingsLoaderOptions<T> = {
  load: (guildId: string) => Promise<T>;
  loadLegacy: (guildId: string, cause: unknown) => Promise<T>;
  fallback: T;
  isMissingSchemaError: (error: unknown) => boolean;
  warn: (...values: unknown[]) => void;
  /** Storage is down and nothing was ever loaded, so the fallback (protection off) is in use. */
  onUnprotected?: (guildId: string) => void;
  cacheMs?: number;
  retryDelaysMs?: number[];
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

export function createAntiNukeSettingsLoader<T>(options: AntiNukeSettingsLoaderOptions<T>) {
  const cache = new Map<string, { value: T; expiresAt: number }>();
  const lastGood = new Map<string, T>();
  const inFlight = new Map<string, Promise<T>>();
  const cacheMs = options.cacheMs ?? 15_000;
  const retryDelaysMs = options.retryDelaysMs ?? [100, 250];
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const refresh = (guildId: string): Promise<T> => {
    const pending = inFlight.get(guildId);
    if (pending) return pending;

    const task = (async () => {
      let lastError: unknown;
      try {
        for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
          try {
            const value = await options.load(guildId);
            lastGood.set(guildId, value);
            cache.set(guildId, { value, expiresAt: now() + cacheMs });
            return value;
          } catch (error) {
            if (options.isMissingSchemaError(error)) {
              options.warn(
                '[Anti-nuke] Supabase reports a missing settings column or table; using legacy alert-only settings for guild ' +
                  guildId +
                  '.',
                error,
              );
              try {
                const legacy = await options.loadLegacy(guildId, error);
                lastGood.set(guildId, legacy);
                cache.set(guildId, { value: legacy, expiresAt: now() + cacheMs });
                return legacy;
              } catch (legacyError) {
                options.warn(
                  '[Anti-nuke] Legacy alert-only settings failed for guild ' +
                    guildId +
                    '; preserving the last known-good configuration.',
                  legacyError,
                );
                const previous = lastGood.get(guildId);
                const value = previous ?? options.fallback;
                cache.set(guildId, { value, expiresAt: now() + cacheMs });
                return value;
              }
            }

            lastError = error;
            if (attempt < retryDelaysMs.length) await sleep(retryDelaysMs[attempt]!);
          }
        }

        options.warn(
          '[Anti-nuke] Full settings refresh failed after retries; preserving the last known-good configuration for guild ' +
            guildId +
            '.',
          lastError,
        );
        const previous = lastGood.get(guildId);
        if (previous === undefined) options.onUnprotected?.(guildId);
        const value = previous ?? options.fallback;
        cache.set(guildId, { value, expiresAt: now() + cacheMs });
        return value;
      } finally {
        inFlight.delete(guildId);
      }
    })();

    inFlight.set(guildId, task);
    return task;
  };

  return {
    async get(guildId: string): Promise<T> {
      const cached = cache.get(guildId);
      if (cached && cached.expiresAt > now()) return cached.value;

      if (cached) {
        void refresh(guildId);
        return cached.value;
      }

      return refresh(guildId);
    },
    /** Server data was deleted: also drop the last known-good copy. */
    forget(guildId: string) {
      cache.delete(guildId);
      lastGood.delete(guildId);
    },
    clear(guildId: string) {
      cache.delete(guildId);
    },
  };
}
