import { AuditLogEvent } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { classifyAntiNukeEntry } from '../src/antinuke.js';
import { ownershipTransferText } from '../src/hardening.js';
import { detectScam, riskyAttachment } from '../src/hardening2.js';
import { analyzeMessage } from '../src/user-app.js';

const guild = { roles: { cache: new Map() } } as never;

describe('anti-nuke: renames and bot removals', () => {
  it('counts channel renames, ignores other channel edits', () => {
    expect(
      classifyAntiNukeEntry(
        {
          action: AuditLogEvent.ChannelUpdate,
          changes: [{ key: 'name', old: 'a', new: 'b' }],
        } as never,
        guild,
      ),
    ).toEqual({ kind: 'channel-update', immediate: false });
    expect(
      classifyAntiNukeEntry(
        {
          action: AuditLogEvent.ChannelUpdate,
          changes: [{ key: 'topic', old: 'a', new: 'b' }],
        } as never,
        guild,
      ),
    ).toBeNull();
  });
  it('treats kicking or banning a bot as immediate', () => {
    for (const action of [AuditLogEvent.MemberKick, AuditLogEvent.MemberBanAdd]) {
      expect(
        classifyAntiNukeEntry({ action, changes: [], target: { bot: true } } as never, guild),
      ).toEqual({ kind: 'ban-kick', immediate: true });
      expect(
        classifyAntiNukeEntry({ action, changes: [], target: { bot: false } } as never, guild),
      ).toEqual({ kind: 'ban-kick', immediate: false });
    }
  });
});

describe('ownership transfer alert', () => {
  it('names both owners and gives recovery steps', () => {
    const t = ownershipTransferText('1', '1', '2');
    expect(t).toContain('<@1> → <@2>');
    expect(t).toContain('dis.gd/contact');
  });
});

describe('new scam patterns', () => {
  it('detects crypto-casino promo codes', () => {
    expect(
      detectScam('MrBeast giveaway! use promo code BEAST for $2500 at soakwin.com casino'),
    ).toBe('crypto-casino');
    expect(detectScam('the promo code for the store is SUMMER')).toBeNull();
  });
  it('detects the "accidentally reported you" scam (EN/ES)', () => {
    expect(detectScam('bro I accidentally reported your account, contact this admin')).toBe(
      'fake-report',
    );
    expect(detectScam('perdona, te he reportado sin querer, habla con soporte')).toBe(
      'fake-report',
    );
    expect(detectScam('I reported the bug to the devs')).toBeNull();
  });
  it('detects "test my game" downloads', () => {
    expect(detectScam('hey can you test my new game? https://mediafire.com/x pass 1234')).toBe(
      'test-my-game',
    );
    expect(detectScam('can you test my game later tonight')).toBeNull();
  });
  it('flags risky executable attachments only', () => {
    expect(riskyAttachment('Game_Setup.exe')).toBe('exe');
    expect(riskyAttachment('mods.jar')).toBeNull(); // Minecraft mods are legit .jar files
    expect(riskyAttachment('screenshot.png')).toBeNull();
    expect(riskyAttachment('exe')).toBeNull();
  });
  it('/check-link explains the new scams', () => {
    const r = analyzeMessage('I accidentally reported you, add discord support staff');
    expect(r.verdict).toBe('dangerous');
  });
});

import { scamTipsEmbed } from '../src/hardening2.js';
describe('/scam-tips', () => {
  it('builds EN and ES guides with 7 tips under embed limits', () => {
    for (const lang of ['en', 'es'] as const) {
      const e = scamTipsEmbed(lang).toJSON();
      expect(e.fields).toHaveLength(7);
      expect(JSON.stringify(e).length).toBeLessThan(6000);
    }
  });
});
