import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ANTINUKE_TEST_MODE_DURATION_MS,
  AntiNukeTestModeManager,
  buildAntiNukeTestModeLogCopy,
  isAntiNukeTestModeOwner,
} from '../src/antinuke-test-mode.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('Anti-nuke test mode', () => {
  it('starts for exactly 15 minutes and automatically records expiry', () => {
    vi.useFakeTimers();
    const manager = new AntiNukeTestModeManager();
    const onExpire = vi.fn();
    const session = manager.start('guild-1', 'owner-1', onExpire, 10_000);

    expect(ANTINUKE_TEST_MODE_DURATION_MS).toBe(15 * 60 * 1000);
    expect(session).toMatchObject({ guildId: 'guild-1', ownerId: 'owner-1', startedAt: 10_000 });
    expect(session.expiresAt).toBe(910_000);
    expect(manager.isActive('guild-1', 910_000 - 1)).toBe(true);
    vi.advanceTimersByTime(ANTINUKE_TEST_MODE_DURATION_MS - 1);
    expect(onExpire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(manager.isActive('guild-1')).toBe(false);
    expect(onExpire).toHaveBeenCalledWith(session);
  });

  it('records expiry if the event loop observes the expired deadline before the timer callback', () => {
    vi.useFakeTimers();
    const manager = new AntiNukeTestModeManager();
    const onExpire = vi.fn();
    const session = manager.start('guild-1', 'owner-1', onExpire, 10_000);

    expect(manager.isActive('guild-1', session.expiresAt)).toBe(false);
    expect(onExpire).toHaveBeenCalledWith(session);
    vi.advanceTimersByTime(ANTINUKE_TEST_MODE_DURATION_MS);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('can be stopped early and cancels automatic expiry', () => {
    vi.useFakeTimers();
    const manager = new AntiNukeTestModeManager();
    const onExpire = vi.fn();
    manager.start('guild-1', 'owner-1', onExpire);
    const stopped = manager.stop('guild-1');

    expect(stopped?.ownerId).toBe('owner-1');
    expect(manager.isActive('guild-1')).toBe(false);
    vi.advanceTimersByTime(ANTINUKE_TEST_MODE_DURATION_MS);
    expect(onExpire).not.toHaveBeenCalled();
  });

  it('only permits the actual server owner to control test mode', () => {
    expect(isAntiNukeTestModeOwner('owner-1', 'owner-1')).toBe(true);
    expect(isAntiNukeTestModeOwner('moderator-1', 'owner-1')).toBe(false);
  });

  it('marks start, early stop and expiry events as TEST in both locales', () => {
    for (const locale of ['en', 'es'] as const) {
      for (const event of ['started', 'stopped', 'expired'] as const) {
        const copy = buildAntiNukeTestModeLogCopy(event, locale);
        expect(copy.title).toContain('[TEST]');
        expect(copy.description.length).toBeGreaterThan(20);
      }
    }
  });
});
