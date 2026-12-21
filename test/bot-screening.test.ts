import { describe, expect, it, vi } from 'vitest';
import { getDangerousBotPermissions, getScreenableBotRoles, persistBotRoleSnapshotBeforeRemoval, shouldQuarantineBot } from '../src/bot-screening.js';
import type { BotScreeningSettings } from '../src/bot-screening-store.js';
import { PermissionFlagsBits } from 'discord.js';

describe('Bot Screening permission classification', () => {
  it('detects each dangerous permission and ignores harmless permissions', () => {
    const member = {
      permissions: {
        has: (permission: bigint) => [
          PermissionFlagsBits.Administrator,
          PermissionFlagsBits.ManageGuild,
          PermissionFlagsBits.ManageRoles,
          PermissionFlagsBits.ManageChannels,
          PermissionFlagsBits.ManageWebhooks,
          PermissionFlagsBits.BanMembers,
          PermissionFlagsBits.KickMembers,
        ].includes(permission),
      },
    } as never;
    expect(getDangerousBotPermissions(member)).toEqual([
      'Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels',
      'ManageWebhooks', 'BanMembers', 'KickMembers',
    ]);
  });
  it('only selects unmanaged roles strictly below Hexguard', () => {
    const role = (id: string, managed = false) => ({ id, managed });
    const member = {
      guild: { members: { me: { permissions: { has: () => true }, roles: { highest: { comparePositionTo: (candidate: { id: string }) => candidate.id === 'lower' ? 1 : 0 } } } } },
      roles: { cache: { filter: (predicate: (role: { id: string; managed: boolean }) => boolean) => ({ toJSON: () => [role('lower'), role('higher'), role('managed', true)].filter(predicate) }) } },
    } as never;
    expect(getScreenableBotRoles(member).map((item) => item.id)).toEqual(['lower']);
  });
});

describe('Bot Screening opt-in and mutation safety', () => {
  const base: BotScreeningSettings = {
    enabled: true,
    autoQuarantine: false,
    ignoreOwnerAdded: true,
    logChannelId: null,
  };
  it('defaults to alert-only and respects owner-added exclusion', () => {
    expect(shouldQuarantineBot(base, 'owner', 'owner', true)).toBe(false);
    expect(shouldQuarantineBot({ ...base, autoQuarantine: true }, 'owner', 'owner', true)).toBe(false);
    expect(shouldQuarantineBot({ ...base, autoQuarantine: true }, null, 'owner', true)).toBe(true); // unknown adder is not the owner
    expect(shouldQuarantineBot({ ...base, autoQuarantine: true }, 'moderator', 'owner', true)).toBe(true);
    expect(shouldQuarantineBot({ ...base, autoQuarantine: true }, 'moderator', 'owner', true, '1345943818633085040')).toBe(false);
    expect(shouldQuarantineBot({ ...base, autoQuarantine: true, ignoreOwnerAdded: false }, 'owner', 'owner', true)).toBe(true);
    expect(shouldQuarantineBot({ ...base, autoQuarantine: true }, 'moderator', 'owner', false)).toBe(false);
  });
  it('persists the exact role snapshot before attempting any role removal', async () => {
    const order: string[] = [];
    await persistBotRoleSnapshotBeforeRemoval(
      async () => { order.push('persist snapshot'); return 'case-1'; },
      async () => { order.push('remove roles'); },
    );
    expect(order).toEqual(['persist snapshot', 'remove roles']);
  });
  it('does not remove roles if snapshot persistence fails', async () => {
    const remove = vi.fn(async () => undefined);
    await expect(persistBotRoleSnapshotBeforeRemoval(
      async () => { throw new Error('database unavailable'); },
      remove,
    )).rejects.toThrow('database unavailable');
    expect(remove).not.toHaveBeenCalled();
  });
});
