import { describe, expect, it, vi } from 'vitest';
import { createAntiNukeSettingsLoader } from '../src/antinuke-settings-loader.js';

const fallback = { actionsEnabled: false, responseAction: 'none' };
const options = {
  fallback,
  isMissingSchemaError: (error: unknown) =>
    error instanceof Error && /(?:42703|PGRST204|42P01)/.test(error.message),
  warn: vi.fn(),
  sleep: vi.fn(async () => undefined),
};

describe('Anti-nuke settings loader', () => {
  it('retries transient full-settings failures before accepting a good configuration', async () => {
    const saved = { actionsEnabled: true, responseAction: 'ban' };
    const load = vi
      .fn<() => Promise<typeof saved>>()
      .mockRejectedValueOnce(new Error('Supabase request failed (503): temporary'))
      .mockRejectedValueOnce(new Error('Supabase request failed (526): temporary'))
      .mockResolvedValue(saved);
    const loadLegacy = vi.fn(async () => fallback);
    const loader = createAntiNukeSettingsLoader({
      ...options,
      load: async () => load(),
      loadLegacy,
    });

    await expect(loader.get('guild')).resolves.toEqual(saved);
    expect(load).toHaveBeenCalledTimes(3);
    expect(options.sleep).toHaveBeenCalledTimes(2);
    expect(loadLegacy).not.toHaveBeenCalled();
  });

  it('serves stale settings while refreshing and replaces them after a successful refresh', async () => {
    let now = 1_000;
    const saved = { actionsEnabled: true, responseAction: 'kick' };
    const updated = { actionsEnabled: true, responseAction: 'ban' };
    let finishRefresh: ((value: typeof updated) => void) | undefined;
    const load = vi
      .fn<() => Promise<typeof saved | typeof updated>>()
      .mockResolvedValueOnce(saved)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRefresh = resolve as (value: typeof updated) => void;
          }),
      );
    const loader = createAntiNukeSettingsLoader({
      ...options,
      now: () => now,
      load: async () => load(),
      loadLegacy: async () => fallback,
    });

    await expect(loader.get('guild')).resolves.toEqual(saved);
    now += 15_001;
    await expect(loader.get('guild')).resolves.toEqual(saved);
    expect(load).toHaveBeenCalledTimes(2);

    finishRefresh?.(updated);
    await vi.waitFor(async () => {
      await expect(loader.get('guild')).resolves.toEqual(updated);
    });
  });

  it('uses legacy settings only for explicit missing-schema errors', async () => {
    const legacy = { actionsEnabled: false, responseAction: 'none', legacy: true };
    const load = vi.fn(async () => {
      throw new Error('Supabase request failed (PGRST204): column missing');
    });
    const loadLegacy = vi.fn(async () => legacy);
    const loader = createAntiNukeSettingsLoader({
      ...options,
      load,
      loadLegacy,
    });

    await expect(loader.get('guild')).resolves.toEqual(legacy);
    expect(load).toHaveBeenCalledTimes(1);
    expect(loadLegacy).toHaveBeenCalledTimes(1);
    expect(options.warn).toHaveBeenCalledWith(
      expect.stringContaining('missing settings column or table'),
      expect.any(Error),
    );
  });

  it('does not downgrade transient errors to legacy and falls back after retries without last-good state', async () => {
    const transient = new Error('Supabase request failed (502): bad gateway');
    const load = vi.fn(async () => {
      throw transient;
    });
    const loadLegacy = vi.fn(async () => ({
      actionsEnabled: false,
      responseAction: 'none',
      legacy: true,
    }));
    const loader = createAntiNukeSettingsLoader({
      ...options,
      load,
      loadLegacy,
    });

    await expect(loader.get('new-guild')).resolves.toEqual(fallback);
    expect(load).toHaveBeenCalledTimes(3);
    expect(loadLegacy).not.toHaveBeenCalled();
  });

  it('preserves the last known-good settings after repeated transient refresh failures', async () => {
    let now = 0;
    const saved = { actionsEnabled: true, responseAction: 'remove-roles' };
    const load = vi
      .fn<() => Promise<typeof saved>>()
      .mockResolvedValueOnce(saved)
      .mockRejectedValue(new Error('Supabase request failed (526): temporary'));
    const loadLegacy = vi.fn(async () => fallback);
    const loader = createAntiNukeSettingsLoader({
      ...options,
      now: () => now,
      load: async () => load(),
      loadLegacy,
    });

    await expect(loader.get('guild')).resolves.toEqual(saved);
    now = 15_001;
    await expect(loader.get('guild')).resolves.toEqual(saved);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(4));
    await expect(loader.get('guild')).resolves.toEqual(saved);
    expect(loadLegacy).not.toHaveBeenCalled();
  });
});
