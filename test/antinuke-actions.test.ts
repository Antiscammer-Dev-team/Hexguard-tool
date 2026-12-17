import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ANTINUKE_ACTION_SETTINGS,
  executeAntiNukeAction,
  isAntiNukeMemberTrusted,
  planAntiNukeAction,
} from '../src/antinuke-actions.js';

function fixture() {
  const member = {
    id: '222222222222222222',
    roles: {
      cache: new Map(),
      highest: { comparePositionTo: vi.fn(() => 1) },
      remove: vi.fn(async () => undefined),
      add: vi.fn(async () => undefined),
    },
    moderatable: true,
    kickable: true,
    bannable: true,
    communicationDisabledUntilTimestamp: null as number | null,
    timeout: vi.fn(async () => undefined),
    kick: vi.fn(async () => undefined),
    ban: vi.fn(async () => undefined),
  };
  const bot = {
    id: '999999999999999999',
    permissions: { has: vi.fn(() => true) },
    roles: { highest: { comparePositionTo: vi.fn(() => 1) } },
  };
  const guild = {
    id: '111111111111111111',
    ownerId: '111111111111111111',
    members: { me: bot, unban: vi.fn(async () => undefined) },
    roles: { cache: new Map([['333333333333333333', { id: '333333333333333333', managed: false }]]) },
  };
  const settings = {
    ...DEFAULT_ANTINUKE_ACTION_SETTINGS,
    actionsEnabled: true,
    dryRun: false,
    responseAction: 'timeout' as const,
  };
  return { member: member as never, rawMember: member, guild: guild as never, settings };
}

describe('Anti-nuke action safety', () => {
  it('keeps actions disabled by default', () => {
    const { member, guild } = fixture();
    expect(planAntiNukeAction(DEFAULT_ANTINUKE_ACTION_SETTINGS, member, guild)).toMatchObject({
      status: 'disabled',
      action: 'none',
    });
  });

  it('never performs actions in dry-run mode', async () => {
    const { member, guild, rawMember, settings } = fixture();
    const result = await executeAntiNukeAction({ ...settings, dryRun: true }, member, guild, 'test');
    expect(result.status).toBe('dry-run');
    expect(rawMember.timeout).not.toHaveBeenCalled();
  });

  it('skips trusted roles and the server owner', () => {
    const { member, guild, settings } = fixture();
    const trusted = {
      ...member,
      roles: {
        ...member.roles,
        cache: new Map([['444444444444444444', { id: '444444444444444444' }]]),
      },
    } as never;
    expect(planAntiNukeAction({ ...settings, trustedRoleIds: ['444444444444444444'] }, trusted, guild).status).toBe('skipped');
    const owner = { ...member, id: '111111111111111111' } as never;
    expect(planAntiNukeAction(settings, owner, guild).status).toBe('skipped');
  });

  it('forces dry-run even when automatic actions are disabled or no action is selected', async () => {
    const { member, guild, rawMember, settings } = fixture();
    const result = await executeAntiNukeAction(
      { ...settings, actionsEnabled: false, dryRun: false, responseAction: 'ban', forceDryRun: true },
      member,
      guild,
      'test-mode',
    );
    expect(result.status).toBe('dry-run');
    expect(rawMember.ban).not.toHaveBeenCalled();
    expect(rawMember.timeout).not.toHaveBeenCalled();
  });

  it('does not exempt the owner or their trusted roles when test mode disables owner exemption', () => {
    const { member, guild } = fixture();
    const owner = {
      ...member,
      id: guild.ownerId,
      roles: {
        ...member.roles,
        cache: new Map([['444444444444444444', { id: '444444444444444444' }]]),
      },
    } as never;
    expect(isAntiNukeMemberTrusted(owner, guild.ownerId, ['444444444444444444'], false)).toBe(false);
    expect(isAntiNukeMemberTrusted(owner, guild.ownerId, ['444444444444444444'], true)).toBe(true);
  });

  it('blocks actions when bot hierarchy is insufficient', () => {
    const { member, guild, settings } = fixture();
    const lowBot = {
      ...guild,
      members: { me: { ...guild.members.me, roles: { highest: { comparePositionTo: () => 0 } } } },
    } as never;
    expect(planAntiNukeAction(settings, member, lowBot).status).toBe('blocked');
  });

  it('executes timeout only after the explicit enable and dry-run gates pass', async () => {
    const { member, guild, rawMember, settings } = fixture();
    const result = await executeAntiNukeAction(settings, member, guild, 'test');
    expect(result).toMatchObject({ status: 'applied', action: 'timeout', reversible: true });
    expect(rawMember.timeout).toHaveBeenCalledWith(60 * 60_000, 'test');
  });

  it('records the previous timeout for a later reversal', async () => {
    const { member, guild, rawMember, settings } = fixture();
    rawMember.communicationDisabledUntilTimestamp = Date.now() + 30_000;
    const result = await executeAntiNukeAction(settings, member, guild, 'test');
    expect(result.undoData).toMatchObject({ previousTimeout: rawMember.communicationDisabledUntilTimestamp });
  });
});


describe('Anti-nuke ban reversal', () => {
  it('stores the banned user ID and marks bans reversible', async () => {
    const { member, guild, settings } = fixture();
    const result = await executeAntiNukeAction({ ...settings, responseAction: 'ban' }, member, guild, 'test');
    expect(result).toMatchObject({ status: 'applied', action: 'ban', reversible: true, undoData: { userId: '222222222222222222' } });
  });
  it('undoes a ban through guild.members.unban without requiring the member to remain in the guild', async () => {
    const { guild } = fixture();
    const unban = vi.fn(async () => undefined);
    const server = { ...guild, members: { ...guild.members, unban } } as never;
    const { undoAntiNukeAction } = await import('../src/antinuke-actions.js');
    const result = await undoAntiNukeAction('ban', null, { userId: '222222222222222222' }, 'owner', server);
    expect(result).toEqual({ ok: true });
    expect(unban).toHaveBeenCalledWith('222222222222222222', 'Anti-nuke case reverted by owner');
  });
});
