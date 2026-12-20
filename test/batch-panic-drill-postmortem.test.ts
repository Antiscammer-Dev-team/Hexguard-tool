import { AuditLogEvent, PermissionFlagsBits } from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
afterEach(() => vi.useRealTimers());
import { AntiNukeWindow, DEFAULT_ANTINUKE_SETTINGS } from '../src/antinuke.js';
import { commands } from '../src/commands.js';
import {
  canControlPanic,
  isPanicDuration,
  rowToMode,
  tightenAntiNukeSettings,
} from '../src/guild-modes.js';
import {
  drillButtons,
  drillCooldownLeft,
  DRILL_COOLDOWN_MS,
  isDrillChannel,
  markDrillCompleted,
} from '../src/drill.js';
import {
  formatDriftAlert,
  gainedDangerousPermissions,
  movedAboveBot,
} from '../src/hierarchy-monitor.js';
import { buildPostMortem, idReceipt, summarizeActions } from '../src/postmortem.js';
import { raidUnlockButton } from '../src/raid-runtime.js';

const settings = {
  ...DEFAULT_ANTINUKE_SETTINGS,
  enabled: true,
  channelDeleteThreshold: 4,
  roleDeleteThreshold: 3,
  banKickThreshold: 5,
};

describe('limit-1 warning', () => {
  it('flags exactly one action below the limit, once per window', () => {
    const w = new AntiNukeWindow();
    const t = 1_000_000;
    expect(w.recordEvent('g', 'u', 'channel-delete', settings, t).nearLimit).toBeUndefined();
    expect(w.recordEvent('g', 'u', 'channel-delete', settings, t + 1).nearLimit).toBeUndefined();
    const third = w.recordEvent('g', 'u', 'channel-delete', settings, t + 2);
    expect(third.nearLimit).toEqual({ kind: 'channel-delete', count: 3, threshold: 4 });
    expect(third.alert).toBeNull();
    const fourth = w.recordEvent('g', 'u', 'channel-delete', settings, t + 3);
    expect(fourth.qualified).toBe(true);
  });
  it('never warns for limits below 3', () => {
    const w = new AntiNukeWindow();
    const low = { ...settings, channelDeleteThreshold: 2 };
    expect(w.recordEvent('g', 'u', 'channel-delete', low, 1).nearLimit).toBeUndefined();
  });
});

describe('strict mode and panic', () => {
  it('halves limits in strict mode and sets them to 1 in zero tolerance', () => {
    const strict = tightenAntiNukeSettings(settings, 'strict');
    expect(strict.channelDeleteThreshold).toBe(2);
    expect(strict.roleDeleteThreshold).toBe(2);
    expect(strict.banKickThreshold).toBe(3);
    const zero = tightenAntiNukeSettings(settings, 'zero');
    expect(zero.channelDeleteThreshold).toBe(1);
    expect(zero.banKickThreshold).toBe(1);
    expect(tightenAntiNukeSettings(settings, null)).toBe(settings);
    expect(settings.channelDeleteThreshold).toBe(4);
  });
  it('only accepts 15, 30 or 60 minutes', () => {
    expect([15, 30, 60].every(isPanicDuration)).toBe(true);
    expect(isPanicDuration(45)).toBe(false);
  });
  it('lets only the owner and trusted admins control panic', () => {
    const base = { ownerId: 'o', roleIds: ['r'], trustedUserIds: ['t'], trustedRoleIds: [] };
    expect(canControlPanic({ ...base, userId: 'o' })).toBe(true);
    expect(canControlPanic({ ...base, userId: 't' })).toBe(true);
    expect(canControlPanic({ ...base, userId: 'x' })).toBe(false);
    expect(canControlPanic({ ...base, userId: 'x', trustedRoleIds: ['r'] })).toBe(true);
  });
  it('restores persisted state after a restart', () => {
    const mode = rowToMode({
      guild_id: 'g',
      kind: 'panic',
      started_at: '2026-12-19T10:00:00Z',
      expires_at: '2026-12-19T10:30:00Z',
      created_by: 'o',
      state: {
        channels: [{ channelId: 'c', existed: false, allow: '0', deny: '0' }],
        joinStrict: true,
        zeroTolerance: true,
      },
    });
    expect(mode).toMatchObject({ kind: 'panic', joinStrict: true, zeroTolerance: true });
    expect(mode?.channels).toHaveLength(1);
    expect(mode!.expiresAt - mode!.startedAt).toBe(30 * 60_000);
    expect(
      rowToMode({
        guild_id: 'g',
        kind: 'other',
        started_at: '',
        expires_at: '2026-12-19T10:30:00Z',
        created_by: 'o',
        state: null,
      }),
    ).toBeNull();
  });
});

describe('permission-drift watchdog', () => {
  it('lists only newly gained dangerous permissions', () => {
    const before = PermissionFlagsBits.SendMessages | PermissionFlagsBits.KickMembers;
    const after = before | PermissionFlagsBits.Administrator | PermissionFlagsBits.AddReactions;
    expect(gainedDangerousPermissions(before, after)).toEqual(['Administrator']);
    expect(gainedDangerousPermissions(before, after, true)).toEqual(['Administrador']);
    expect(gainedDangerousPermissions(after, before)).toEqual([]);
  });
  it('detects a role moving above Hexguard', () => {
    expect(movedAboveBot(3, 8, 5)).toBe(true);
    expect(movedAboveBot(6, 8, 5)).toBe(false);
    expect(movedAboveBot(2, 4, 5)).toBe(false);
  });
  it('says what changed, who and why it matters', () => {
    const text = formatDriftAlert(
      { type: 'perms', roleId: 'r', roleName: 'Mods', gained: ['Administrator'] },
      { serverName: 'Lab', executorId: '42', es: false },
    );
    expect(text).toContain('Mods');
    expect(text).toContain('Administrator');
    expect(text).toContain('<@42>');
    expect(text).toContain('Why it matters');
    const bot = formatDriftAlert(
      { type: 'bot', botId: '9', botName: 'nukebot' },
      { serverName: 'Lab', executorId: null, es: true },
    );
    expect(bot).toContain('no verificado');
    expect(bot).toContain('Por qué importa');
  });
});

describe('post-mortem card', () => {
  const t = Date.UTC(2026, 11, 19, 10, 0, 0);
  const input = {
    locale: 'en' as const,
    actorLabel: '<@1>',
    trigger: '4 × channel-delete',
    detectedAt: t + 2000,
    containedAt: t + 2500,
    containSummary: 'quarantine (applied)',
    rollbackStartedAt: t + 3000,
    completedAt: t + 9000,
    auditEntries: [
      { action: AuditLogEvent.ChannelDelete, createdTimestamp: t },
      { action: AuditLogEvent.ChannelDelete, createdTimestamp: t + 1000 },
      { action: AuditLogEvent.RoleDelete, createdTimestamp: t + 1500 },
    ],
    cleanup: { channelsDeleted: 0, rolesDeleted: 0 },
    restoration: {
      channelsCreated: 2,
      rolesCreated: 1,
      channelIdMap: { '100': '200', '101': '201' },
      roleIdMap: { '300': '400' },
    },
    names: { '100': 'general', '101': 'rules', '300': 'Mods' },
    failures: [],
  };
  it('groups actions in order', () => {
    const groups = summarizeActions(input.auditEntries, false);
    expect(groups.map((g) => [g.label, g.count])).toEqual([
      ['channel deleted', 2],
      ['role deleted', 1],
    ]);
  });
  it('builds a chronological timeline with the ID receipt', () => {
    const { summary, text } = buildPostMortem(input);
    expect(summary.indexOf('channel deleted')).toBeLessThan(summary.indexOf('Containment: '));
    expect(summary).toContain('Time to contain: 2.5 s');
    expect(summary).toContain('#general: `100` → <#200>');
    expect(summary).toContain('@Mods: `300` → `400`');
    expect(summary.length).toBeLessThanOrEqual(1900);
    expect(text).toContain('10:00:00  <@1>'.replace('<@1>', '1'));
    expect(text).toContain('ID mapping (old -> new)');
    expect(text).toContain('channel  general  100 -> 200');
    expect(idReceipt(input)).toHaveLength(3);
  });
  it('marks drills and speaks Spanish', () => {
    const { summary, text } = buildPostMortem({ ...input, locale: 'es', drill: true });
    expect(summary.startsWith('**[DRILL] Informe del incidente')).toBe(true);
    expect(summary).toContain('Tiempo hasta la contención: 2.5 s');
    expect(summary).toContain('Contención: ');
    expect(text).toContain('Mapa de IDs (antiguo -> nuevo)');
    expect(summary).toContain('ningún miembro real');
  });
});

describe('drill and lockdown undo', () => {
  it('only recognises Hexguard drill channels', () => {
    expect(isDrillChannel({ name: 'hexguard-drill', topic: '[DRILL] Disposable' })).toBe(true);
    expect(isDrillChannel({ name: 'hexguard-drill', topic: 'normal' })).toBe(false);
    expect(isDrillChannel({ name: 'general', topic: '[DRILL] x' })).toBe(false);
  });
  it('has no cooldown before the first drill and marks every button [DRILL]', () => {
    expect(drillCooldownLeft('fresh')).toBe(0);
    const row = drillButtons('g', 'd', false).toJSON();
    expect(row.components).toHaveLength(3);
    for (const button of row.components)
      expect((button as { label?: string }).label).toContain('[DRILL]');
  });
  it('tracks successful drills per user without renewing on rejected attempts', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T12:00:00.000Z'));
    markDrillCompleted('g', 'owner-1');
    expect(drillCooldownLeft('g', 'owner-1')).toBe(DRILL_COOLDOWN_MS);
    expect(drillCooldownLeft('g', 'owner-2')).toBe(0);
    vi.advanceTimersByTime(DRILL_COOLDOWN_MS - 1_000);
    expect(drillCooldownLeft('g', 'owner-1')).toBe(1_000);
    // Merely checking the remaining time does not move the expiry forward.
    expect(drillCooldownLeft('g', 'owner-1')).toBe(1_000);
    vi.advanceTimersByTime(1_000);
    expect(drillCooldownLeft('g', 'owner-1')).toBe(0);
  });
  it('offers an Undo button for the join-surge lockdown', () => {
    const button = raidUnlockButton('g', true).toJSON().components[0] as { custom_id: string };
    expect(button.custom_id).toBe('raid:unlock:g');
  });
  it('registers /panic and /drill as owner-facing commands', () => {
    const json = commands.map((c) => c.toJSON());
    const panic = json.find((c) => c.name === 'panic')!;
    expect((panic.options ?? []).map((o) => o.name)).toEqual(['start', 'end', 'status']);
    expect(json.find((c) => c.name === 'drill')).toBeTruthy();
  });
});
