import { describe, expect, it } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import {
  BurstWindow,
  OBFUSCATED_LINK_PATTERNS,
  addedDangerousPermissions,
  hasLink,
  isMassMention,
  toBigInt,
  validatePack,
} from '../src/hardening.js';

const rx = (i: number) => {
  const p = OBFUSCATED_LINK_PATTERNS[i];
  return p.startsWith('(?i)') ? new RegExp(p.slice(4), 'i') : new RegExp(p);
};
const anyMatch = (text: string) => OBFUSCATED_LINK_PATTERNS.some((_, i) => rx(i).test(text));

describe('mass mention', () => {
  it('flags @everyone and big roles only', () => {
    expect(isMassMention({ mentionsEveryone: true, roleMemberCounts: [] })).toBe(true);
    expect(isMassMention({ mentionsEveryone: false, roleMemberCounts: [3] })).toBe(false);
    expect(isMassMention({ mentionsEveryone: false, roleMemberCounts: [40] })).toBe(true);
  });
  it('counts bursts inside the window', () => {
    const w = new BurstWindow(30_000);
    expect(w.hit('a', 0)).toBe(1);
    expect(w.hit('a', 10_000)).toBe(2);
    expect(w.hit('a', 20_000)).toBe(3);
    expect(w.hit('a', 45_000)).toBe(2);
  });
});

describe('permission drift', () => {
  it('lists only newly added dangerous permissions', () => {
    const before = PermissionFlagsBits.SendMessages;
    const after = before | PermissionFlagsBits.Administrator | PermissionFlagsBits.AddReactions;
    expect(addedDangerousPermissions(before, after)).toEqual(['Administrator']);
    expect(addedDangerousPermissions(after, after)).toEqual([]);
  });
  it('parses audit values', () => {
    expect(toBigInt('8')).toBe(8n);
    expect(toBigInt(null)).toBeNull();
    expect(toBigInt('x')).toBeNull();
  });
});

describe('obfuscated link pack', () => {
  it('fits Discord limits', () => expect(validatePack(OBFUSCATED_LINK_PATTERNS)).toBeNull());
  it('catches tricks', () => {
    for (const t of [
      '[discord.com/gift](https://evil.example/x)',
      'https://discord.com@evil.example/login',
      'https://disc%6Frd.com/x',
      'https://xn--dscord-6ve.com',
      'http://185.12.4.9/nitro',
      'claim at dlscord.gift/abc',
      'steamcommunlty.com/tradeoffer',
      'free nitro here https://x.y',
    ])
      expect(anyMatch(t), t).toBe(true);
  });
  it('leaves normal links alone', () => {
    for (const t of [
      'https://discord.com/channels/1/2',
      'https://discord.gg/abc',
      'https://steamcommunity.com/id/me',
      '[docs](https://hexguard.pages.dev/faq)',
      'see https://github.com/HexDrifter0',
    ])
      expect(anyMatch(t), t).toBe(false);
  });
  it('detects links', () => {
    expect(hasLink('go https://a.b')).toBe(true);
    expect(hasLink('hello')).toBe(false);
  });
});

describe('command handlers', () => {
  it('uses a single optional-permission explanation and never reports an empty webhook list when access is missing', async () => {
    const { handleHardeningCommand } = await import('../src/hardening.js');
    for (const [cmd, sub, permission] of [
      ['webhooks', 'audit', 'Manage Webhooks'],
      ['automod-pack', 'status', 'Manage Server'],
    ]) {
      const replies: string[] = [];
      const i = {
        commandName: cmd,
        guild: { members: { me: { permissions: { has: () => false } } } },
        locale: 'en-US',
        options: { getSubcommand: () => sub },
        editReply: async (value: string) => replies.push(value),
      };
      expect(await handleHardeningCommand(i as never)).toBe(true);
      expect(replies[0]).toContain(permission);
      expect(replies[0]).toContain('optional');
      expect(replies[0]).not.toContain('no webhooks');
    }
  });
  it('never defer again (the dispatcher already deferred)', async () => {
    const { handleHardeningCommand } = await import('../src/hardening.js');
    const guild = {
      id: '1',
      client: { user: { id: 'b' } },
      members: { me: { permissions: { has: () => true } } },
      fetchWebhooks: async () => new Map(),
      autoModerationRules: { fetch: async () => ({ find: () => undefined }) },
    };
    for (const [cmd, sub] of [
      ['webhooks', 'audit'],
      ['automod-pack', 'status'],
    ]) {
      const replies: unknown[] = [];
      const i = {
        commandName: cmd,
        guild,
        locale: 'en-US',
        user: { id: 'u' },
        options: { getSubcommand: () => sub, getChannel: () => null },
        editReply: async (x: unknown) => replies.push(x),
      };
      expect(await handleHardeningCommand(i as never)).toBe(true);
      expect(replies).toHaveLength(1);
    }
  });
});
