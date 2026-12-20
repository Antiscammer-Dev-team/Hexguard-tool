import { describe, it, expect, vi } from 'vitest';
import { ChannelType, Collection, PermissionsBitField, type Guild } from 'discord.js';
import { collect, everyoneCanSend } from '../src/collect.js';
function mockGuild(id: string, failMembers = false) {
  const empty = () => new Collection<string, never>();
  const membersFetch = vi.fn(async () => {
    if (failMembers) throw new Error('Missing Access');
    return empty();
  });
  const guild = {
    id,
    name: 'Cache test',
    ownerId: 'owner',
    client: { user: { id: 'hexguard' } },
    verificationLevel: 0,
    features: [],
    mfaLevel: 0,
    explicitContentFilter: 2,
    defaultMessageNotifications: 1,
    afkTimeout: 900,
    vanityURLCode: null,
    rulesChannelId: null,
    publicUpdatesChannelId: null,
    systemChannelId: null,
    members: { fetch: membersFetch },
    roles: { fetch: async () => empty() },
    channels: { fetch: async () => empty() },
    commands: { fetch: async () => empty() },
    autoModerationRules: { fetch: async () => empty() },
    fetchWebhooks: async () => empty(),
    fetchIntegrations: async () => empty(),
    invites: { fetch: async () => empty() },
  };
  return { guild: guild as unknown as Guild, membersFetch };
}
describe('collect cache and cooldown', () => {
  it('reuses one guild snapshot for sixty seconds', async () => {
    const { guild, membersFetch } = mockGuild('collect-cache-test-unique');
    const first = await collect(guild, false);
    const second = await collect(guild, false);
    expect(first).toBe(second);
    expect(membersFetch).toHaveBeenCalledTimes(1);
  });
  it('applies a ten-second cooldown after a failed collection', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T00:00:00Z'));
    const { guild, membersFetch } = mockGuild('collect-cooldown-test-unique', true);
    await expect(collect(guild, false)).rejects.toThrow('Missing Access');
    vi.advanceTimersByTime(5_000);
    await expect(collect(guild, false)).rejects.toThrow('cooldown');
    expect(membersFetch).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

describe('everyoneCanSend', () => {
  it('requires both ViewChannel and SendMessages', () => {
    const sendOnly = new PermissionsBitField(PermissionsBitField.Flags.SendMessages);
    const both = new PermissionsBitField([
      PermissionsBitField.Flags.ViewChannel,
      PermissionsBitField.Flags.SendMessages,
    ]);

    expect(everyoneCanSend(sendOnly)).toBe(false);
    expect(everyoneCanSend(both)).toBe(true);
    expect(everyoneCanSend(null)).toBeUndefined();
  });

  it('uses thread permissions for forum and media channels', () => {
    const viewAndThreads = new PermissionsBitField([
      PermissionsBitField.Flags.ViewChannel,
      PermissionsBitField.Flags.SendMessagesInThreads,
    ]);
    const viewAndCreate = new PermissionsBitField([
      PermissionsBitField.Flags.ViewChannel,
      PermissionsBitField.Flags.CreatePublicThreads,
    ]);
    const noView = new PermissionsBitField([
      PermissionsBitField.Flags.SendMessagesInThreads,
      PermissionsBitField.Flags.CreatePublicThreads,
    ]);
    expect(everyoneCanSend(viewAndThreads, ChannelType.GuildForum)).toBe(true);
    expect(everyoneCanSend(viewAndCreate, ChannelType.GuildMedia)).toBe(true);
    expect(everyoneCanSend(noView, ChannelType.GuildForum)).toBe(false);
  });
});
