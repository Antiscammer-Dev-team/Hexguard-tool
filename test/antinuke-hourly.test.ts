import { describe, expect, it } from 'vitest';
import {
  AntiNukeWindow,
  DEFAULT_ANTINUKE_SETTINGS,
  HOURLY_THRESHOLD_FACTOR,
  hourlyThreshold,
} from '../src/antinuke.js';

const settings = {
  ...DEFAULT_ANTINUKE_SETTINGS,
  enabled: true,
  channelDeleteThreshold: 3,
  windowSeconds: 60,
};

describe('per-hour anti-nuke limits', () => {
  it('catches a slow nuke that stays under the per-minute threshold', () => {
    const w = new AntiNukeWindow();
    const start = 1_000_000;
    let qualified = false;
    // 2 deletions every 2 minutes: never 3 in 60 s, but 9 within the hour.
    for (let i = 0; i < 9 && !qualified; i++) {
      const d = w.recordEvent(
        'g',
        'u',
        'channel-delete',
        settings,
        start + Math.floor(i / 2) * 120_000 + (i % 2) * 1000,
      );
      qualified = d.qualified || Boolean(d.alert);
      if (qualified) expect(d.event?.windowSeconds ?? d.alert?.windowSeconds).toBe(3600);
    }
    expect(qualified).toBe(true);
  });
  it('does not fire for normal admin activity spread over the hour', () => {
    const w = new AntiNukeWindow();
    for (let i = 0; i < 5; i++) {
      const d = w.recordEvent('g', 'u', 'channel-delete', settings, i * 10 * 60_000);
      expect(d.alert).toBeNull();
    }
  });
  it('is disabled for immediate single-event kinds', () => {
    expect(hourlyThreshold(1)).toBe(Infinity);
    expect(hourlyThreshold(3)).toBe(3 * HOURLY_THRESHOLD_FACTOR);
  });
});
