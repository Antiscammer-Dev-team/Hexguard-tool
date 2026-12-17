import { describe, expect, it, vi } from 'vitest';
import { StaleSettingsCache } from '../src/stale-settings-cache.js';

describe('StaleSettingsCache', () => {
  it('reuses fresh values without another load', async () => {
    const cache = new StaleSettingsCache<number>(100, 500);
    const load = vi.fn().mockResolvedValue(1);
    expect(await cache.get('g', load, 1_000)).toBe(1);
    expect(await cache.get('g', load, 1_050)).toBe(1);
    expect(load).toHaveBeenCalledTimes(1);
  });
  it('returns stale data and refreshes in the background', async () => {
    const cache = new StaleSettingsCache<number>(100, 500);
    const load = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
    expect(await cache.get('g', load, 1_000)).toBe(1);
    expect(await cache.get('g', load, 1_150)).toBe(1);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(await cache.get('g', load)).toBe(2);
    expect(load).toHaveBeenCalledTimes(2);
  });
  it('deduplicates concurrent initial loads', async () => {
    const cache = new StaleSettingsCache<number>();
    let resolve!: (value: number) => void;
    const load = vi.fn(() => new Promise<number>((done) => (resolve = done)));
    const first = cache.get('g', load);
    const second = cache.get('g', load);
    resolve(7);
    expect(await first).toBe(7);
    expect(await second).toBe(7);
    expect(load).toHaveBeenCalledTimes(1);
  });
  it('invalidates and bounds entries', async () => {
    const cache = new StaleSettingsCache<number>(10_000, 20_000, 2);
    await cache.get('a', async () => 1);
    await cache.get('b', async () => 2);
    await cache.get('c', async () => 3);
    expect(cache.size).toBe(2);
    cache.invalidate('c');
    expect(cache.size).toBe(1);
  });
});
