import { describe, expect, it } from 'vitest';
import {
  HONEYPOT_DEFAULTS,
  clampTimeout,
  honeypotWarningText,
  isHoneypotExempt,
  rowToHoneypot,
} from '../src/honeypot.js';
import {
  JOIN_BURST_COUNT,
  isChallengeAnswerCorrect,
  joinRiskScore,
  makeChallenge,
  recordJoin,
  shouldGateJoin,
} from '../src/join-gate.js';
import { commands } from '../src/commands.js';

const base = {
  authorId: 'u',
  ownerId: 'owner',
  isBot: false,
  isWebhook: false,
  roleIds: [] as string[],
  trustedUserIds: [] as string[],
  trustedRoleIds: [] as string[],
  hasStaffPermission: false,
};
const DAY = 86_400_000;

describe('honeypot', () => {
  it('is off by default and only enabled with a channel', () => {
    expect(HONEYPOT_DEFAULTS.enabled).toBe(false);
    expect(rowToHoneypot('g', undefined).enabled).toBe(false);
    expect(
      rowToHoneypot('g', {
        guild_id: 'g',
        enabled: true,
        channel_id: null,
        action: 'softban',
        timeout_minutes: 5,
      }).enabled,
    ).toBe(false);
    const on = rowToHoneypot('g', {
      guild_id: 'g',
      enabled: true,
      channel_id: 'c',
      action: 'weird',
      timeout_minutes: 99999,
    });
    expect(on).toMatchObject({ enabled: true, action: 'timeout', timeoutMinutes: 10080 });
    expect(clampTimeout(0)).toBe(1);
  });
  it('traps a normal member', () => expect(isHoneypotExempt(base)).toBe(false));
  it('never traps owner, bots, webhooks, trusted users/roles or staff', () => {
    expect(isHoneypotExempt({ ...base, authorId: 'owner' })).toBe(true);
    expect(isHoneypotExempt({ ...base, isBot: true })).toBe(true);
    expect(isHoneypotExempt({ ...base, isWebhook: true })).toBe(true);
    expect(isHoneypotExempt({ ...base, trustedUserIds: ['u'] })).toBe(true);
    expect(isHoneypotExempt({ ...base, roleIds: ['r'], trustedRoleIds: ['r'] })).toBe(true);
    expect(isHoneypotExempt({ ...base, hasStaffPermission: true })).toBe(true);
  });
  it('posts a bilingual warning', () => {
    expect(honeypotWarningText()).toContain('Do not post in this channel');
    expect(honeypotWarningText()).toContain('No escribas en este canal');
  });
});

describe('risk-gated join gate', () => {
  const now = Date.UTC(2026, 11, 19);
  it('scores new accounts, default avatars and bursts', () => {
    expect(
      joinRiskScore({ accountCreatedAt: now - 1000, hasCustomAvatar: false, recentJoins: 1, now }),
    ).toBe(4);
    expect(
      joinRiskScore({
        accountCreatedAt: now - 3 * DAY,
        hasCustomAvatar: true,
        recentJoins: 1,
        now,
      }),
    ).toBe(2);
    expect(
      joinRiskScore({
        accountCreatedAt: now - 400 * DAY,
        hasCustomAvatar: true,
        recentJoins: 1,
        now,
      }),
    ).toBe(0);
    expect(
      joinRiskScore({
        accountCreatedAt: now - 400 * DAY,
        hasCustomAvatar: true,
        recentJoins: JOIN_BURST_COUNT,
        now,
      }),
    ).toBe(2);
  });
  it('lets low-risk joins straight through only in risk mode', () => {
    expect(shouldGateJoin({ risk_only: false }, 0)).toBe(true);
    expect(shouldGateJoin({ risk_only: true, risk_threshold: 3 }, 2)).toBe(false);
    expect(shouldGateJoin({ risk_only: true, risk_threshold: 3 }, 3)).toBe(true);
    expect(shouldGateJoin({ risk_only: true }, 3)).toBe(true);
  });
  it('counts joins in a rolling window', () => {
    expect(recordJoin('burst', 0)).toBe(1);
    expect(recordJoin('burst', 1000)).toBe(2);
    expect(recordJoin('burst', 120_000)).toBe(1);
  });
  it('builds a solvable word challenge in both languages', () => {
    const c = makeChallenge(() => 0.5);
    expect(c.en).toBe('What is five plus five?');
    expect(c.es).toBe('¿Cuánto es cinco más cinco?');
    expect(c.en.length).toBeLessThanOrEqual(45);
    expect(isChallengeAnswerCorrect(c.answer, ' 10 ')).toBe(true);
    expect(isChallengeAnswerCorrect(c.answer, '11')).toBe(false);
  });
});

describe('commands', () => {
  it('adds honeypot to /raid without a new top-level command', () => {
    const json = commands.map((c) => c.toJSON());
    expect(json).toHaveLength(32);
    const raid = json.find((c) => c.name === 'raid')!;
    const subs = (raid.options ?? []).map((o) => o.name);
    expect(subs).toEqual(
      expect.arrayContaining(['honeypot-on', 'honeypot-off', 'honeypot-status']),
    );
    const gate = json.find((c) => c.name === 'joingate')!;
    const on = (gate.options ?? []).find((o) => o.name === 'on') as {
      options?: { name: string }[];
    };
    expect(on.options?.map((o) => o.name)).toEqual(
      expect.arrayContaining(['risk_only', 'risk_threshold', 'challenge']),
    );
  });
});
