import { describe, expect, it } from 'vitest';
import {
  SpreeTracker,
  detectScam,
  findCompromisedBots,
  spreeFingerprint,
} from '../src/hardening2.js';

describe('compromised staff spree', () => {
  it('fingerprints links ignoring query strings', () => {
    expect(spreeFingerprint('free https://Evil.example/a?x=1')).toBe('link:https://evil.example/a');
    expect(spreeFingerprint('hi')).toBeNull();
  });
  it('counts distinct channels in the window', () => {
    const t = new SpreeTracker();
    t.record('k', 'c1', 'm1', 0);
    t.record('k', 'c2', 'm2', 1000);
    const hits = t.record('k', 'c3', 'm3', 2000);
    expect(new Set(hits.map((h) => h.channelId)).size).toBe(3);
    expect(t.record('k', 'c4', 'm4', 120_000)).toHaveLength(1);
  });
});

describe('account-takeover scams', () => {
  it('detects QR login, guilds.join OAuth and fake verify', () => {
    expect(detectScam('login here https://discord.com/ra/abcDEF123')).toBe('qr-login');
    expect(
      detectScam(
        'verify: https://discord.com/oauth2/authorize?client_id=1&scope=identify%20guilds.join',
      ),
    ).toBe('oauth-guilds-join');
    expect(detectScam('Scan this QR code to verify and claim nitro')).toBe('fake-verify');
  });
  it('ignores normal messages', () => {
    expect(detectScam('https://discord.com/oauth2/authorize?client_id=1&scope=bot')).toBeNull();
    expect(detectScam('I will scan the document later')).toBeNull();
  });
});

describe('compromised bots', () => {
  it('matches members against the list', () => {
    const list = [{ id: '1', name: 'X', reason: 'r', since: '2026-12-18' }];
    expect(findCompromisedBots(['1', '2'], list)).toHaveLength(1);
    expect(findCompromisedBots(['2'], list)).toHaveLength(0);
  });
});
