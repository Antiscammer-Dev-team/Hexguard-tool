import { describe, expect, it } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import type { FixAction } from '../src/fix.js';
import {
  guildGrantable,
  restorableFixPermissions,
  withoutEmptyRoleFixes,
} from '../src/fix-executor.js';

const roleFix = (permissions: string[]): FixAction =>
  ({
    id: 'role-1',
    kind: 'role-permissions',
    roleId: '1',
    roleName: '@everyone',
    permissions,
    requiresDoubleConfirmation: false,
    title: 'Remove sensitive permissions from @everyone',
    description: 'Remove only: ' + permissions.join(', '),
  }) as FixAction;

describe('role fixes Hexguard could not restore', () => {
  const grantable = PermissionFlagsBits.ManageWebhooks | PermissionFlagsBits.ManageChannels;

  it('hides a role fix when every permission is non-restorable', () => {
    expect(withoutEmptyRoleFixes([roleFix(['MentionEveryone'])], grantable)).toEqual([]);
  });

  it('keeps a role fix when at least one permission is restorable', () => {
    const action = roleFix(['MentionEveryone', 'ManageWebhooks']);
    expect(withoutEmptyRoleFixes([action], grantable)).toEqual([action]);
    expect(
      restorableFixPermissions(
        action.kind === 'role-permissions' ? action.permissions : [],
        grantable,
      ),
    ).toEqual(['ManageWebhooks']);
  });

  it('keeps non-role fixes and keeps everything when the bot member is unknown', () => {
    const other = { id: 'x', kind: 'guild-setting' } as unknown as FixAction;
    expect(withoutEmptyRoleFixes([other], 0n)).toEqual([other]);
    expect(withoutEmptyRoleFixes([roleFix(['MentionEveryone'])], null)).toHaveLength(1);
  });

  it('administrator on a bot role makes everything restorable', () => {
    expect(withoutEmptyRoleFixes([roleFix(['MentionEveryone'])], ~0n)).toHaveLength(1);
  });

  it('guildGrantable returns null without a cached bot member', () => {
    expect(guildGrantable({ id: 'g', members: { me: null } } as never)).toBeNull();
  });
});
