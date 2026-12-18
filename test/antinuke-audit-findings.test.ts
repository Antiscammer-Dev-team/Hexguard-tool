import { AuditLogEvent, PermissionFlagsBits } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ANTINUKE_ACTION_SETTINGS,
  executeAntiNukeAction,
  planAntiNukeAction,
  undoAntiNukeAction,
} from '../src/antinuke-actions.js';
import {
  AntiNukeWindow,
  COMPOSITE_THRESHOLD,
  DEFAULT_ANTINUKE_SETTINGS,
  WEBHOOK_CREATE_THRESHOLD,
  classifyAntiNukeEntry,
} from '../src/antinuke.js';

const QUARANTINE = '555555555555555555';
const ADMIN_ROLE = '666666666666666666';
const MOD_ROLE = '777777777777777777';
const GUILD_ID = '111111111111111111';

function role(id: string, permissions: bigint, managed = false) {
  return { id, managed, permissions: { bitfield: permissions } };
}

function rolesCache(roles: ReturnType<typeof role>[]) {
  const map = new Map(roles.map((r) => [r.id, r]));
  return Object.assign(map, {
    filter(fn: (r: ReturnType<typeof role>) => boolean) {
      const kept = roles.filter(fn);
      return { map: <T>(m: (r: ReturnType<typeof role>) => T) => kept.map(m) };
    },
  });
}

function fixture(memberRoles: ReturnType<typeof role>[], bot = false) {
  const allRoles = [
    role(GUILD_ID, 0n),
    role(QUARANTINE, 0n),
    role(ADMIN_ROLE, PermissionFlagsBits.Administrator),
    role(MOD_ROLE, PermissionFlagsBits.BanMembers),
  ];
  const me = {
    id: '999999999999999999',
    permissions: { has: vi.fn(() => true) },
    roles: { highest: { comparePositionTo: vi.fn(() => 1) } },
  };
  const guild = {
    id: GUILD_ID,
    ownerId: '000000000000000001',
    members: { me },
    roles: { cache: new Map(allRoles.map((r) => [r.id, r])) },
  };
  const member = {
    id: '222222222222222222',
    user: { bot },
    guild,
    roles: {
      cache: rolesCache(memberRoles),
      highest: { comparePositionTo: vi.fn(() => 1) },
      remove: vi.fn(async () => undefined),
      add: vi.fn(async () => undefined),
    },
    moderatable: true,
    kickable: true,
    bannable: true,
    kick: vi.fn(async () => undefined),
  };
  return { member, guild };
}

describe('Anti-nuke audit findings (2026-12-19)', () => {
  it('quarantine strips removable roles before adding the quarantine role, and undo restores them', async () => {
    const { member, guild } = fixture([role(ADMIN_ROLE, PermissionFlagsBits.Administrator)]);
    const settings = {
      ...DEFAULT_ANTINUKE_ACTION_SETTINGS,
      actionsEnabled: true,
      dryRun: false,
      responseAction: 'quarantine' as const,
      quarantineRoleId: QUARANTINE,
    };
    const result = await executeAntiNukeAction(settings, member as never, guild as never, 'test');
    expect(result.status).toBe('applied');
    expect(member.roles.remove).toHaveBeenCalledWith([ADMIN_ROLE], 'test');
    expect(member.roles.add).toHaveBeenCalledWith(QUARANTINE, 'test');
    expect(result.undoData).toMatchObject({ roleId: QUARANTINE, removedRoleIds: [ADMIN_ROLE] });

    const undo = await undoAntiNukeAction(
      'quarantine',
      member as never,
      result.undoData as Record<string, unknown>,
      'admin',
      guild as never,
    );
    expect(undo).toEqual({ ok: true });
    expect(member.roles.add).toHaveBeenLastCalledWith(
      [ADMIN_ROLE],
      'Anti-nuke case reverted by admin',
    );
  });

  it('kicks a bot that holds a managed dangerous role plus another dangerous role', () => {
    const { member, guild } = fixture(
      [
        role(ADMIN_ROLE, PermissionFlagsBits.Administrator, true),
        role(MOD_ROLE, PermissionFlagsBits.BanMembers),
      ],
      true,
    );
    const plan = planAntiNukeAction(
      {
        ...DEFAULT_ANTINUKE_ACTION_SETTINGS,
        actionsEnabled: true,
        dryRun: false,
        responseAction: 'remove-roles',
      },
      member as never,
      guild as never,
    );
    expect(plan).toMatchObject({ status: 'applied', action: 'kick' });
  });

  it('does not treat routine moderation permission overwrites as immediate nuke signals', () => {
    const guild = { roles: { cache: new Map() } } as never;
    for (const permission of [
      PermissionFlagsBits.ManageMessages,
      PermissionFlagsBits.ManageThreads,
      PermissionFlagsBits.ManageNicknames,
      PermissionFlagsBits.MentionEveryone,
    ]) {
      expect(
        classifyAntiNukeEntry(
          {
            action: AuditLogEvent.ChannelOverwriteUpdate,
            changes: [{ key: 'allow', old: '0', new: String(permission) }],
          } as never,
          guild,
        ),
      ).toBeNull();
    }
  });

  it('needs a burst of webhooks before qualifying', () => {
    const settings = { ...DEFAULT_ANTINUKE_SETTINGS, enabled: true };
    const tracker = new AntiNukeWindow();
    for (let i = 1; i < WEBHOOK_CREATE_THRESHOLD; i++) {
      expect(tracker.record('g', 'a', 'webhook-create', settings, i * 1000)).toBeNull();
    }
    expect(
      tracker.record('g', 'a', 'webhook-create', settings, WEBHOOK_CREATE_THRESHOLD * 1000),
    ).toMatchObject({ kind: 'webhook-create' });
  });

  it('catches split-vector nukes that stay under every per-kind threshold', () => {
    const settings = { ...DEFAULT_ANTINUKE_SETTINGS, enabled: true };
    const tracker = new AntiNukeWindow();
    const kinds = [
      'channel-delete',
      'channel-delete',
      'role-delete',
      'role-delete',
      'ban-kick',
      'ban-kick',
      'channel-create',
      'channel-create',
    ] as const;
    const results = kinds.map((kind, i) =>
      tracker.record('g', 'a', kind, settings, 1000 + i * 500),
    );
    expect(results.slice(0, COMPOSITE_THRESHOLD - 1).every((r) => r === null)).toBe(true);
    expect(results[COMPOSITE_THRESHOLD - 1]).toMatchObject({ threshold: COMPOSITE_THRESHOLD });
  });
});
