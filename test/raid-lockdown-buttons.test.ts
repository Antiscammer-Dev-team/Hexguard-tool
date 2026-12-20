import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelType, PermissionFlagsBits } from 'discord.js';

const mocks = vi.hoisted(() => ({
  getActiveRaidLockdown: vi.fn(),
  getRaidSettings: vi.fn(),
  markRaidLockdownRestored: vi.fn(),
  recordRaidEvent: vi.fn(),
  saveRaidLockdown: vi.fn(),
  isInvitePaused: vi.fn(),
  pauseInvites: vi.fn(),
  resumeInvites: vi.fn(),
  recordDashboardChange: vi.fn(),
}));

vi.mock('../src/raid-store.js', () => ({
  getActiveRaidLockdown: mocks.getActiveRaidLockdown,
  getRaidSettings: mocks.getRaidSettings,
  markRaidLockdownRestored: mocks.markRaidLockdownRestored,
  recordRaidEvent: mocks.recordRaidEvent,
  saveRaidLockdown: mocks.saveRaidLockdown,
  saveRaidSettings: vi.fn(),
}));
vi.mock('../src/invite-pause.js', () => ({
  isInvitePaused: mocks.isInvitePaused,
  pauseInvites: mocks.pauseInvites,
  resumeInvites: mocks.resumeInvites,
}));
vi.mock('../src/dashboard-api.js', () => ({
  recordDashboardChange: mocks.recordDashboardChange,
}));

import { handleLockdownButton, handleRaidCommand } from '../src/raid-runtime.js';

const actorId = 'moderator';
let channel: any;
let guild: any;
let client: any;

function makeGuild() {
  channel = {
    id: 'channel-1',
    type: ChannelType.GuildText,
    permissionOverwrites: {
      cache: { get: vi.fn(() => undefined) },
      edit: vi.fn(async () => undefined),
      delete: vi.fn(async () => undefined),
    },
    permissionsFor: vi.fn(() => ({ has: () => true })),
    isTextBased: () => true,
  };
  guild = {
    id: 'guild-1',
    ownerId: 'owner',
    systemChannelId: null,
    preferredLocale: 'en-US',
    roles: { everyone: { id: 'everyone' } },
    channels: {
      fetch: vi.fn(async (id?: string) =>
        id ? (id === channel.id ? channel : null) : new Map([[channel.id, channel]]),
      ),
    },
    members: {
      me: { permissions: { has: () => true } },
      fetchMe: vi.fn(async () => ({ permissions: { has: () => true } })),
    },
  };
  client = { guilds: { cache: { get: (id: string) => (id === guild.id ? guild : undefined) } } };
}

function makePreview(token: string) {
  const interaction: any = {
    id: token,
    commandName: 'lockdown',
    guild,
    client,
    locale: 'en-US',
    user: { id: actorId, username: 'moderator' },
    options: {
      getSubcommand: () => 'on',
      getString: () => null,
    },
    editReply: vi.fn(async () => undefined),
  };
  return interaction;
}

function makeButton(customId: string, userId = actorId) {
  return {
    customId,
    guild,
    client,
    locale: 'en-US',
    user: { id: userId, username: userId },
    memberPermissions: { has: (permission: bigint) => permission === PermissionFlagsBits.ManageGuild },
    reply: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    deferUpdate: vi.fn(async () => undefined),
    editReply: vi.fn(async () => undefined),
    followUp: vi.fn(async () => undefined),
  } as any;
}

async function createPreview(token: string) {
  const interaction = makePreview(token);
  await handleRaidCommand(interaction);
  expect(interaction.editReply).toHaveBeenCalled();
  return interaction;
}

beforeEach(() => {
  vi.useRealTimers();
  makeGuild();
  mocks.getActiveRaidLockdown.mockResolvedValue(null);
  mocks.getRaidSettings.mockResolvedValue({ logChannelId: null });
  mocks.markRaidLockdownRestored.mockResolvedValue(undefined);
  mocks.recordRaidEvent.mockResolvedValue(undefined);
  mocks.saveRaidLockdown.mockResolvedValue(undefined);
  mocks.isInvitePaused.mockResolvedValue(false);
  mocks.pauseInvites.mockResolvedValue(undefined);
  mocks.resumeInvites.mockResolvedValue(undefined);
  mocks.recordDashboardChange.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('handleLockdownButton', () => {
  it('allows only the preview author to confirm or cancel', async () => {
    await createPreview('author-only');
    const strangerConfirm = makeButton('lockdown:confirm:author-only', 'stranger');
    await handleLockdownButton(strangerConfirm);
    expect(strangerConfirm.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining('belongs to another moderator') }),
    );
    const strangerCancel = makeButton('lockdown:cancel:author-only', 'stranger');
    await handleLockdownButton(strangerCancel);
    expect(strangerCancel.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining('belongs to another moderator') }),
    );
    const authorCancel = makeButton('lockdown:cancel:author-only');
    await handleLockdownButton(authorCancel);
    expect(authorCancel.update).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'Lockdown cancelled. Nothing was changed.' }),
    );
    expect(channel.permissionOverwrites.edit).not.toHaveBeenCalled();
  });

  it('rejects a preview older than 60 seconds without changing anything', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T12:00:00.000Z'));
    await createPreview('expired-preview');
    vi.setSystemTime(new Date('2026-12-20T12:01:00.001Z'));
    const button = makeButton('lockdown:confirm:expired-preview');
    await handleLockdownButton(button);
    expect(button.update).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'Expired, nothing changed.' }),
    );
    expect(channel.permissionOverwrites.edit).not.toHaveBeenCalled();
  });

  it('cancels without applying any permission changes', async () => {
    await createPreview('cancel-preview');
    const button = makeButton('lockdown:cancel:cancel-preview');
    await handleLockdownButton(button);
    expect(button.update).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'Lockdown cancelled. Nothing was changed.' }),
    );
    expect(channel.permissionOverwrites.edit).not.toHaveBeenCalled();
  });

  it('claims a preview before awaiting and applies only once on double confirmation', async () => {
    await createPreview('double-confirm');
    let releaseEdit!: () => void;
    const blocked = new Promise<void>((resolve) => {
      releaseEdit = resolve;
    });
    channel.permissionOverwrites.edit.mockImplementationOnce(async () => blocked);
    const first = makeButton('lockdown:confirm:double-confirm');
    const second = makeButton('lockdown:confirm:double-confirm');
    const firstRun = handleLockdownButton(first);
    const secondRun = handleLockdownButton(second);
    await secondRun;
    releaseEdit();
    await firstRun;
    expect(channel.permissionOverwrites.edit).toHaveBeenCalledTimes(1);
  });

  it('does not let an old Undo button restore a newer lockdown by the same moderator', async () => {
    const newerExpiresAt = '2026-12-20T13:00:00.000Z';
    mocks.getActiveRaidLockdown.mockResolvedValue({
      guildId: guild.id,
      active: true,
      createdBy: actorId,
      expiresAt: newerExpiresAt,
      invitesWereDisabled: true,
      overwrites: [{ channelId: channel.id, existed: false, allow: '0', deny: '0' }],
    });
    const oldButton = makeButton(
      'lockdown:undo:' + guild.id + ':' + actorId + ':' + Date.parse('2026-12-20T12:30:00.000Z'),
    );
    await handleLockdownButton(oldButton);
    expect(oldButton.deferUpdate).toHaveBeenCalledOnce();
    expect(oldButton.editReply).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'There is no active lockdown.' }),
    );
    expect(channel.permissionOverwrites.edit).not.toHaveBeenCalled();
    expect(mocks.markRaidLockdownRestored).not.toHaveBeenCalled();
  });
});
