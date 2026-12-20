import { AuditLogEvent, ChannelType, OverwriteType } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { AntiNukeWindow, DEFAULT_ANTINUKE_SETTINGS, classifyAntiNukeEntry } from '../src/antinuke.js';
import { applyRestore } from '../src/snapshot-restore.js';
import type { GuildStructureSnapshot } from '../src/snapshots.js';

const GUILD_ID = '111111111111111111';
const ACTOR_ID = '222222222222222222';
const settings = {
  ...DEFAULT_ANTINUKE_SETTINGS,
  enabled: true,
  channelDeleteThreshold: 3,
  roleDeleteThreshold: 3,
  windowSeconds: 60,
  cooldownSeconds: 60,
};

const snapshot = {
  schema_version: 1,
  captured_at: '2026-12-17T00:00:00.000Z',
  roles: [
    {
      id: GUILD_ID,
      name: '@everyone',
      color: 0,
      permissions: '0',
      position: 0,
      hoist: false,
      mentionable: false,
    },
    {
      id: '333333333333333333',
      name: 'Moderators',
      color: 0,
      permissions: '0',
      position: 1,
      hoist: false,
      mentionable: false,
    },
  ],
  channels: [
    {
      id: '444444444444444444',
      name: 'staff',
      type: ChannelType.GuildText,
      position: 0,
      parent_id: null,
      topic: 'Staff channel',
      slowmode: 0,
      nsfw: false,
      overwrites: [
        {
          id: '333333333333333333',
          type: OverwriteType.Role,
          allow: '0',
          deny: '0',
        },
      ],
    },
  ],
  settings: {},
} as GuildStructureSnapshot;

describe('Anti-nuke mass deletion detection and recovery', () => {
  it('detects a channel-delete audit event and raises an alert at the configured mass-delete threshold', () => {
    const guild = { roles: { cache: new Map() } } as never;
    const entry = { action: AuditLogEvent.ChannelDelete, changes: [], targetId: 'channel-1' };
    expect(classifyAntiNukeEntry(entry as never, guild)).toEqual({
      kind: 'channel-delete',
      immediate: false,
    });

    const window = new AntiNukeWindow();
    expect(window.record(GUILD_ID, ACTOR_ID, 'channel-delete', settings, 1_000)).toBeNull();
    expect(window.record(GUILD_ID, ACTOR_ID, 'channel-delete', settings, 2_000)).toBeNull();
    expect(
      window.record(GUILD_ID, ACTOR_ID, 'channel-delete', settings, 3_000, 'channel-3'),
    ).toMatchObject({
      kind: 'channel-delete',
      count: 3,
      threshold: 3,
      targetId: 'channel-3',
    });
  });

  it('detects a role-delete audit event and raises an alert at the configured mass-delete threshold', () => {
    const guild = { roles: { cache: new Map() } } as never;
    const entry = { action: AuditLogEvent.RoleDelete, changes: [], targetId: 'role-1' };
    expect(classifyAntiNukeEntry(entry as never, guild)).toEqual({
      kind: 'role-delete',
      immediate: false,
    });

    const window = new AntiNukeWindow();
    expect(window.record(GUILD_ID, ACTOR_ID, 'role-delete', settings, 1_000)).toBeNull();
    expect(window.record(GUILD_ID, ACTOR_ID, 'role-delete', settings, 2_000)).toBeNull();
    expect(
      window.record(GUILD_ID, ACTOR_ID, 'role-delete', settings, 3_000, 'role-3'),
    ).toMatchObject({
      kind: 'role-delete',
      count: 3,
      threshold: 3,
      targetId: 'role-3',
    });
  });

  it('recreates a deleted role and channel from the same snapshot, remapping channel overwrites to the new role ID', async () => {
    const roleCache = new Map([
      [
        GUILD_ID,
        {
          id: GUILD_ID,
          name: '@everyone',
          managed: false,
          permissions: { bitfield: 0n },
        },
      ],
    ]);
    const channelCache = new Map();
    const botRole = { id: 'bot-role', permissions: { bitfield: 0n } };
    const roleCreate = vi.fn(async (options: { name: string }) => {
      const role = {
        id: 'restored-role-id',
        name: options.name,
        managed: false,
        editable: true,
        permissions: { bitfield: 0n },
      };
      roleCache.set(role.id, role);
      return role;
    });
    const channelCreate = vi.fn(async (options: {
      name: string;
      type: number;
      permissionOverwrites: { id: string; type: number; allow: bigint; deny: bigint }[];
    }) => {
      const overwrites = new Map(
        options.permissionOverwrites.map((overwrite) => [
          overwrite.id,
          {
            id: overwrite.id,
            type: overwrite.type,
            allow: { bitfield: overwrite.allow },
            deny: { bitfield: overwrite.deny },
          },
        ]),
      );
      const channel = {
        id: 'restored-channel-id',
        name: options.name,
        type: options.type,
        parentId: null,
        isThread: () => false,
        permissionOverwrites: {
          cache: overwrites,
          edit: vi.fn(async () => undefined),
          delete: vi.fn(async () => undefined),
        },
      };
      channelCache.set(channel.id, channel);
      return channel;
    });
    const guild = {
      id: GUILD_ID,
      roles: {
        cache: roleCache,
        fetch: vi.fn(async () => roleCache),
        create: roleCreate,
      },
      channels: {
        cache: channelCache,
        fetch: vi.fn(async () => channelCache),
        create: channelCreate,
      },
      members: {
        me: {
          permissions: { bitfield: 0n },
          roles: { cache: new Map([[botRole.id, botRole]]) },
        },
      },
    } as never;

    const report = await applyRestore(guild, snapshot, ACTOR_ID);

    expect(report).toMatchObject({
      rolesCreated: 1,
      channelsCreated: 1,
      failures: [],
    });
    expect(roleCreate).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Moderators', permissions: 0n }),
    );
    expect(channelCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'staff',
        permissionOverwrites: [
          expect.objectContaining({
            id: 'restored-role-id',
            type: OverwriteType.Role,
          }),
        ],
      }),
    );
  });

  it('does not recreate the same deleted resources again after a successful restore', async () => {
    const roleCache = new Map([
      [
        GUILD_ID,
        {
          id: GUILD_ID,
          name: '@everyone',
          managed: false,
          permissions: { bitfield: 0n },
        },
      ],
    ]);
    const channelCache = new Map();
    const roleCreate = vi.fn(async (options: { name: string }) => {
      const role = {
        id: 'restored-role-id',
        name: options.name,
        managed: false,
        editable: true,
        permissions: { bitfield: 0n },
      };
      roleCache.set(role.id, role);
      return role;
    });
    const channelCreate = vi.fn(async (options: {
      name: string;
      type: number;
      permissionOverwrites: { id: string; type: number; allow: bigint; deny: bigint }[];
    }) => {
      const overwrites = new Map(
        options.permissionOverwrites.map((overwrite) => [
          overwrite.id,
          {
            id: overwrite.id,
            type: overwrite.type,
            allow: { bitfield: overwrite.allow },
            deny: { bitfield: overwrite.deny },
          },
        ]),
      );
      const channel = {
        id: 'restored-channel-id',
        name: options.name,
        type: options.type,
        parentId: null,
        isThread: () => false,
        permissionOverwrites: {
          cache: overwrites,
          edit: vi.fn(async () => undefined),
          delete: vi.fn(async () => undefined),
        },
      };
      channelCache.set(channel.id, channel);
      return channel;
    });
    const guild = {
      id: GUILD_ID,
      roles: {
        cache: roleCache,
        fetch: vi.fn(async () => roleCache),
        create: roleCreate,
      },
      channels: {
        cache: channelCache,
        fetch: vi.fn(async () => channelCache),
        create: channelCreate,
      },
      members: {
        me: {
          permissions: { bitfield: 0n },
          roles: { cache: new Map([['bot-role', { id: 'bot-role', permissions: { bitfield: 0n } }]]) },
        },
      },
    } as never;

    await applyRestore(guild, snapshot, ACTOR_ID);
    const second = await applyRestore(guild, snapshot, ACTOR_ID);

    expect(second).toMatchObject({ rolesCreated: 0, channelsCreated: 0, failures: [] });
    expect(roleCreate).toHaveBeenCalledTimes(1);
    expect(channelCreate).toHaveBeenCalledTimes(1);
  });
});
