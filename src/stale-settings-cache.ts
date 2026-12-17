export type SettingsLoader<T> = () => Promise<T>;

type CacheEntry<T> = {
  value?: T;
  loadedAt: number;
  refreshing?: Promise<T>;
};

export class StaleSettingsCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();

  constructor(
    private readonly freshForMs = 10_000,
    private readonly staleForMs = 60_000,
    private readonly maxEntries = 2_000,
  ) {}

  async get(key: string, load: SettingsLoader<T>, now = Date.now()): Promise<T> {
    let cached = this.entries.get(key);

    if (cached?.value !== undefined && now - cached.loadedAt < this.freshForMs) return cached.value;
    if (cached?.refreshing) return cached.value ?? cached.refreshing;
    if (cached?.value !== undefined && now - cached.loadedAt < this.staleForMs) {
      this.refresh(key, cached, load);
      return cached.value;
    }

    cached ??= { loadedAt: 0 };
    this.entries.set(key, cached);
    const pending = load()
      .then((value) => {
        this.store(key, { value, loadedAt: now });
        return value;
      })
      .finally(() => {
        const current = this.entries.get(key);
        if (current) delete current.refreshing;
      });
    cached.refreshing = pending;

    try {
      return await pending;
    } catch (error) {
      if (cached.value !== undefined) return cached.value;
      this.entries.delete(key);
      throw error;
    }
  }

  private refresh(key: string, cached: CacheEntry<T>, load: SettingsLoader<T>) {
    cached.refreshing = load()
      .then((value) => {
        this.store(key, { value, loadedAt: Date.now() });
        return value;
      })
      .catch((error) => {
        throw error;
      })
      .finally(() => {
        const current = this.entries.get(key);
        if (current) delete current.refreshing;
      });
    void cached.refreshing.catch(() => undefined);
  }

  private store(key: string, entry: CacheEntry<T>) {
    this.entries.set(key, entry);
    while (this.entries.size > this.maxEntries)
      this.entries.delete(this.entries.keys().next().value!);
  }

  invalidate(key: string) {
    this.entries.delete(key);
  }

  clear() {
    this.entries.clear();
  }

  get size() {
    return this.entries.size;
  }
}
