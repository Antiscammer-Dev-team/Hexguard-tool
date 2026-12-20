import { describe, expect, it } from 'vitest';
import {
  announcementModeOffMessage,
  effectiveJoinThreshold,
  findJoinClusters,
  levenshtein,
  namesSimilar,
  parseDurationMinutes,
  setAnnounceMode,
  type JoinSample,
} from '../src/join-clusters.js';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
let n = 0;
function s(username: string, extra: Partial<JoinSample> = {}): JoinSample {
  n += 1;
  return {
    userId: String(1000 + n),
    username,
    createdTimestamp: NOW - 400 * DAY,
    joinedTimestamp: NOW - 1000,
    ...extra,
  };
}

describe('similar-name raid signal', () => {
  it('levenshtein basics', () => {
    expect(levenshtein('kitten', 'sitting')).toBe(3);
    expect(levenshtein('abc', 'abc')).toBe(0);
  });

  it('detects numbered new-account bursts', () => {
    const joins = ['raider123', 'raider124', 'raider125', 'raider126', 'r4ider127'].map((u) =>
      s(u, { createdTimestamp: NOW - DAY }),
    );
    const clusters = findJoinClusters(joins, { now: NOW });
    expect(clusters).toHaveLength(1);
    expect(clusters[0]!.reasons).toContain('numbered pattern');
    expect(clusters[0]!.memberIds).toHaveLength(5);
  });

  it('detects same avatar', () => {
    const joins = ['a1x', 'zed', 'qwerty', 'pluto'].map((u) => s(u, { avatarHash: 'deadbeef99' }));
    expect(findJoinClusters(joins, { now: NOW })[0]!.reasons).toEqual(['same avatar']);
  });

  it('detects same invite with new accounts', () => {
    const joins = ['one', 'two', 'three', 'four'].map((u) =>
      s(u, { inviteCode: 'abc', createdTimestamp: NOW - DAY }),
    );
    expect(findJoinClusters(joins, { now: NOW })[0]!.key).toBe('invite:abc');
  });

  it('no false positive: common names from old accounts', () => {
    const names = [
      'alex',
      'Alex',
      'alex_',
      'alex.',
      'maria',
      'maría',
      'sam',
      'sam12',
      'david',
      'davidd',
      'carlos',
      'lucas',
    ];
    expect(
      findJoinClusters(
        names.map((u) => s(u)),
        { now: NOW },
      ),
    ).toEqual([]);
  });

  it('no false positive: many legit gamers with numbers after an announcement', () => {
    const names = ['gamer2004', 'gamerpro', 'gamer_x', 'gaming77', 'progamer99', 'theGamer01'];
    expect(
      findJoinClusters(
        names.map((u) => s(u)),
        { now: NOW },
      ),
    ).toEqual([]);
  });

  it('short names never cluster by name', () => {
    expect(namesSimilar('sam1', 'sam2')).toBe(false);
    expect(namesSimilar('nukebot01', 'nukebot02')).toBe(true);
  });

  it('announcement mode raises the join threshold and expires', () => {
    setAnnounceMode('g', 30, NOW);
    expect(effectiveJoinThreshold(8, 'g', NOW + 1000)).toBe(32);
    expect(effectiveJoinThreshold(8, 'g', NOW + 31 * 60_000)).toBe(8);
  });

  it('reports when raid mode was not active in English and Spanish', () => {
    expect(announcementModeOffMessage(false, false)).toBe('No raid mode was active.');
    expect(announcementModeOffMessage(false, true)).toBe('No había ningún modo raid activo.');
    expect(announcementModeOffMessage(true, false)).toContain('Announcement mode is off');
    expect(announcementModeOffMessage(true, true)).toContain('El modo de anuncio está desactivado');
  });

  it('parses durations', () => {
    expect(parseDurationMinutes('30m')).toBe(30);
    expect(parseDurationMinutes('2h')).toBe(120);
    expect(parseDurationMinutes('0')).toBeNull();
    expect(parseDurationMinutes('abc')).toBeNull();
  });
});
