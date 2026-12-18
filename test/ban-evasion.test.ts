import { describe, expect, it } from 'vitest';
import {
  BAN_EVASION_ALERT_SCORE,
  bestEvasionMatch,
  buildEvasionSignals,
  scoreEvasion,
  type StoredSignal,
} from '../src/ban-evasion.js';

const KEY = 'test-secret';
const bannedAt = '2026-12-01T00:00:00.000Z';
const banned = (guild: string, username: string, avatar: string | null): StoredSignal => ({
  ...buildEvasionSignals(guild, { username, avatar }, KEY),
  sourceUserId: '111',
  kind: 'ban',
  createdAt: bannedAt,
});

describe('ban-evasion signals', () => {
  it('hashes are per server: no cross-server correlation', () => {
    const a = buildEvasionSignals('g1', { username: 'nukerx', avatar: 'abc' }, KEY);
    const b = buildEvasionSignals('g2', { username: 'nukerx', avatar: 'abc' }, KEY);
    expect(a.nameHash).not.toBe(b.nameHash);
    expect(a.avatarHash).not.toBe(b.avatarHash);
    expect(a.nameHash).not.toContain('nukerx');
  });

  it('flags an alt with similar name created after the ban, with reasons', () => {
    const signal = banned('g', 'toxicplayer', null);
    const alt = {
      ...buildEvasionSignals('g', { username: 'toxic_player2', avatar: null }, KEY),
      createdTimestamp: Date.parse(bannedAt) + 3_600_000,
    };
    const match = bestEvasionMatch(alt, [signal]);
    expect(match?.score).toBeGreaterThanOrEqual(BAN_EVASION_ALERT_SCORE);
    expect(match?.reasons).toEqual([
      'very similar username',
      'account created around or after the ban',
    ]);
  });

  it('does not flag on a similar name alone (old account)', () => {
    const signal = banned('g', 'toxicplayer', null);
    const old = {
      ...buildEvasionSignals('g', { username: 'toxicplayer', avatar: null }, KEY),
      createdTimestamp: Date.parse('2020-01-01'),
    };
    expect(bestEvasionMatch(old, [signal])).toBeNull();
  });

  it('short common names produce no name signal', () => {
    expect(buildEvasionSignals('g', { username: 'sam', avatar: null }, KEY).nameHash).toBeNull();
  });

  it('same avatar + name scores high', () => {
    const signal = banned('g', 'raiderking', 'av1');
    const m = scoreEvasion(
      {
        ...buildEvasionSignals('g', { username: 'raiderking', avatar: 'av1' }, KEY),
        createdTimestamp: 0,
      },
      signal,
    );
    expect(m.score).toBe(90);
  });
});
