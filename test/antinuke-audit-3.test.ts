import { describe, expect, it } from 'vitest';
import {
  AntiNukeWindow,
  DEFAULT_ANTINUKE_SETTINGS,
  GUILD_BURST_THRESHOLD,
  HOURLY_COMPOSITE_THRESHOLD,
} from '../src/antinuke.js';

const settings = { ...DEFAULT_ANTINUKE_SETTINGS, enabled: true, windowSeconds: 60 };

describe('audit 3: hourly composite cap', () => {
  it('catches one actor doing 7 mixed destructive actions every window+1', () => {
    const w = new AntiNukeWindow();
    const kinds = [
      'channel-delete',
      'channel-delete',
      'role-delete',
      'role-delete',
      'ban-kick',
      'ban-kick',
      'ban-kick',
    ] as const;
    let hit = null;
    for (let round = 0; round < 5 && !hit; round++) {
      for (let i = 0; i < kinds.length && !hit; i++) {
        const d = w.recordEvent('g', 'u', kinds[i], settings, round * 61_000 + i * 100);
        if (d.qualified) hit = d.event;
      }
    }
    expect(hit).not.toBeNull();
    expect(hit!.windowSeconds).toBe(3600);
    expect(hit!.threshold).toBe(HOURLY_COMPOSITE_THRESHOLD);
  });
  it('ignores normal setup work (creates/edits) spread over the hour', () => {
    const w = new AntiNukeWindow();
    for (let i = 0; i < 28; i++) {
      const kind = i % 2 ? 'channel-create' : 'role-create';
      const d = w.recordEvent('g', 'u', kind, settings, i * 120_000);
      expect(d.qualified).toBe(false);
    }
  });
});

describe('audit 3: guild-wide burst breaker', () => {
  it('catches several actors each staying under their own limit', () => {
    const w = new AntiNukeWindow();
    let qualified = false;
    const actors = ['a', 'b', 'c'];
    for (let i = 0; i < GUILD_BURST_THRESHOLD; i++) {
      const d = w.recordEvent('g', actors[i % 3], 'channel-delete', settings, 1000 + i * 1000);
      qualified ||= d.qualified;
    }
    expect(qualified).toBe(true);
  });
  it('does not fire for a single actor under its own threshold or for other guilds', () => {
    const w = new AntiNukeWindow();
    expect(w.recordEvent('g1', 'a', 'channel-delete', settings, 0).qualified).toBe(false);
    expect(w.recordEvent('g1', 'a', 'channel-delete', settings, 10).qualified).toBe(false);
    for (let i = 0; i < 4; i++)
      expect(w.recordEvent('g2', 'x' + i, 'role-delete', settings, 20 + i).qualified).toBe(false);
  });
  it('does not count bans, so mods cleaning up a raid are not punished', () => {
    const w = new AntiNukeWindow();
    for (let i = 0; i < 8; i++)
      expect(w.recordEvent('g', 'm' + (i % 2), 'ban-kick', settings, i * 1000).qualified).toBe(
        false,
      );
  });
});
