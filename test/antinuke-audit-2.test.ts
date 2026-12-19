import { PermissionFlagsBits } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ANTINUKE_ACTION_SETTINGS,
  executeAntiNukeAction,
  isTransientDiscordError,
} from '../src/antinuke-actions.js';
import { AntiNukeWindow, DEFAULT_ANTINUKE_SETTINGS } from '../src/antinuke.js';
import { safeDecode } from '../src/dashboard-api.js';

const QUARANTINE = '555555555555555555';
const ADMIN_ROLE = '666666666666666666';
const GUILD_ID = '111111111111111111';

function role(id: string, permissions: bigint) {
  return { id, managed: false, permissions: { bitfield: permissions } };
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
function fixture(memberRoles: ReturnType<typeof role>[], removeError?: unknown) {
  const me = {
    id: '999999999999999999',
    permissions: { has: vi.fn(() => true) },
    roles: { highest: { comparePositionTo: vi.fn(() => 1) } },
  };
  const guild = {
    id: GUILD_ID,
    ownerId: '000000000000000001',
    members: { me },
    roles: { cache: new Map([[QUARANTINE, role(QUARANTINE, 0n)]]) },
  };
  const member = {
    id: '222222222222222222',
    user: { bot: false },
    guild,
    roles: {
      cache: rolesCache(memberRoles),
      highest: { comparePositionTo: vi.fn(() => 1) },
      remove: vi.fn(async () => {
        if (removeError) throw removeError;
      }),
      add: vi.fn(async () => undefined),
    },
    moderatable: true,
    kickable: true,
    bannable: true,
  };
  return { member, guild };
}
const settings = {
  ...DEFAULT_ANTINUKE_ACTION_SETTINGS,
  actionsEnabled: true,
  dryRun: false,
  responseAction: 'quarantine' as const,
  quarantineRoleId: QUARANTINE,
};

describe('Anti-nuke audit findings, second report (2026-12-19)', () => {
  it('still strips dangerous roles when the attacker pre-assigned the quarantine role', async () => {
    const { member, guild } = fixture([
      role(QUARANTINE, 0n),
      role(ADMIN_ROLE, PermissionFlagsBits.Administrator),
    ]);
    const result = await executeAntiNukeAction(settings, member as never, guild as never, 't');
    expect(result.status).toBe('applied');
    expect(member.roles.remove).toHaveBeenCalledWith([ADMIN_ROLE], 't');
    expect(member.roles.add).not.toHaveBeenCalled();
    expect(result.undoData).toMatchObject({ roleId: null, removedRoleIds: [ADMIN_ROLE] });
  });

  it('reports blocked only when quarantined with nothing left to strip', async () => {
    const { member, guild } = fixture([role(QUARANTINE, 0n)]);
    const result = await executeAntiNukeAction(settings, member as never, guild as never, 't');
    expect(result.status).toBe('blocked');
  });

  it('marks 429/5xx/network failures as transient, permission errors as not', async () => {
    expect(isTransientDiscordError({ status: 429 })).toBe(true);
    expect(isTransientDiscordError({ status: 503 })).toBe(true);
    expect(isTransientDiscordError({ code: 'ECONNRESET' })).toBe(true);
    expect(isTransientDiscordError({ status: 403, code: 50013 })).toBe(false);
    expect(isTransientDiscordError(null)).toBe(false);
    const { member, guild } = fixture([role(ADMIN_ROLE, PermissionFlagsBits.Administrator)], {
      status: 500,
      message: 'boom',
    });
    const result = await executeAntiNukeAction(settings, member as never, guild as never, 't');
    expect(result).toMatchObject({ status: 'blocked', transient: true });
  });

  it('releaseAction lets the next event retry containment', () => {
    const w = new AntiNukeWindow();
    expect(w.claimAction('g', 'u', 60, 1000)).toBe(true);
    expect(w.claimAction('g', 'u', 60, 2000)).toBe(false);
    w.releaseAction('g', 'u');
    expect(w.claimAction('g', 'u', 60, 3000)).toBe(true);
  });

  it('prunes old alert and action cooldown keys', () => {
    const w = new AntiNukeWindow();
    const s = { ...DEFAULT_ANTINUKE_SETTINGS, windowSeconds: 10 };
    for (let i = 0; i < 50; i++) {
      w.recordEvent('g', 'u' + i, 'bot-add', s, 0, null, true);
      w.claimAction('g', 'u' + i, 60, 0);
    }
    expect(w.trackedKeys).toBeGreaterThanOrEqual(100);
    const day = 24 * 60 * 60 * 1000;
    w.recordEvent('g2', 'x', 'channel-delete', s, 2 * day);
    // One channel-delete tracks: per-kind window + composite window, per-kind hour +
    // composite hour (audit 3), and the guild burst window (audit 3).
    expect(w.trackedKeys).toBeLessThanOrEqual(5);
  });

  it('cookie decoding never throws on malformed percent sequences', () => {
    expect(safeDecode('%E0%A4%A')).toBe('%E0%A4%A');
    expect(safeDecode('a%20b')).toBe('a b');
  });
});
