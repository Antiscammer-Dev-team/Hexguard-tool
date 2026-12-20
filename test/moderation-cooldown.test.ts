import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  addModRole: vi.fn(),
  listModRoles: vi.fn(),
  getModSettings: vi.fn(),
  setModSettings: vi.fn(),
}));

vi.mock('../src/moderation-store.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/moderation-store.js')>();
  return {
    ...actual,
    addModRole: mocks.addModRole,
    listModRoles: mocks.listModRoles,
    getModSettings: mocks.getModSettings,
    setModSettings: mocks.setModSettings,
  };
});

import { handleModerationCommand } from '../src/moderation.js';

function makeInteraction(guildId: string, subcommand: string) {
  const interaction: any = {
    commandName: 'modroles',
    guild: {
      id: guildId,
      ownerId: 'owner',
      members: {
        fetch: vi.fn(async () => ({ permissions: { has: () => true } })),
      },
    },
    user: { id: 'moderator', username: 'moderator', tag: 'moderator#0001' },
    locale: 'en-US',
    deferred: false,
    replied: false,
    options: {
      getSubcommand: () => subcommand,
      getBoolean: () => null,
      getRole: () => ({ id: 'role-1', managed: false }),
    },
    deferReply: vi.fn(async () => {
      interaction.deferred = true;
    }),
    reply: vi.fn(async () => {
      interaction.replied = true;
    }),
    editReply: vi.fn(async () => undefined),
  };
  return interaction;
}

beforeEach(() => {
  mocks.addModRole.mockResolvedValue('added');
  mocks.listModRoles.mockResolvedValue(['role-1']);
  mocks.getModSettings.mockResolvedValue({ dmNotices: true, appeals: false });
  mocks.setModSettings.mockResolvedValue({ dmNotices: true, appeals: false });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('/modroles cooldown', () => {
  it('does not consume cooldown for list', async () => {
    const first = makeInteraction('list-guild', 'list');
    const second = makeInteraction('list-guild', 'list');
    await handleModerationCommand(first);
    await handleModerationCommand(second);
    expect(mocks.listModRoles).toHaveBeenCalledTimes(2);
  });

  it('does not consume cooldown for read-only notices', async () => {
    const first = makeInteraction('notices-guild', 'notices');
    const second = makeInteraction('notices-guild', 'notices');
    await handleModerationCommand(first);
    await handleModerationCommand(second);
    expect(mocks.getModSettings).toHaveBeenCalledTimes(2);
    expect(mocks.setModSettings).not.toHaveBeenCalled();
  });

  it('does not consume cooldown when add fails', async () => {
    mocks.addModRole.mockResolvedValue('exists');
    const first = makeInteraction('failed-add-guild', 'add');
    const second = makeInteraction('failed-add-guild', 'add');
    await handleModerationCommand(first);
    await handleModerationCommand(second);
    expect(mocks.addModRole).toHaveBeenCalledTimes(2);
  });

  it('consumes cooldown after a successful add', async () => {
    const first = makeInteraction('successful-add-guild', 'add');
    const second = makeInteraction('successful-add-guild', 'add');
    await handleModerationCommand(first);
    await handleModerationCommand(second);
    expect(mocks.addModRole).toHaveBeenCalledOnce();
    expect(second.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining('This command will be available') }),
    );
  });
});
