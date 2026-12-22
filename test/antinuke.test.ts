import { AuditLogEvent, ChannelType, PermissionFlagsBits } from 'discord.js';
import { describe, expect, it } from 'vitest';
import {
  AntiNukeWindow,
  DEFAULT_ANTINUKE_SETTINGS,
  buildAntiNukeEmbed,
  classifyAntiNukeEntry,
  isAntiNukeTrusted,
  isSelfAction,
  validateAntiNukeSettings,
  weakenedAntiNukeProtections,
} from '../src/antinuke.js';

const settings = { ...DEFAULT_ANTINUKE_SETTINGS, enabled: true };

describe('Anti-nuke alert classification', () => {
  it('classifies the monitored audit log actions', () => {
    const guild = { roles: { cache: new Map() } } as never;
    const actions = [
      [AuditLogEvent.ChannelDelete, 'channel-delete'],
      [AuditLogEvent.ChannelCreate, 'channel-create'],
      [AuditLogEvent.RoleDelete, 'role-delete'],
      [AuditLogEvent.MemberBanAdd, 'ban-kick'],
      [AuditLogEvent.MemberKick, 'ban-kick'],
      [AuditLogEvent.BotAdd, 'bot-add'],
      [AuditLogEvent.WebhookCreate, 'webhook-create'],
    ] as const;
    for (const [action, kind] of actions) {
      expect(classifyAntiNukeEntry({ action, changes: [] } as never, guild)).toMatchObject({
        kind,
      });
    }
  });

  it('detects newly granted Administrator and dangerous permissions', () => {
    const guild = { roles: { cache: new Map() } } as never;
    expect(
      classifyAntiNukeEntry(
        {
          action: AuditLogEvent.RoleUpdate,
          changes: [
            {
              key: 'permissions',
              old: '0',
              new: String(PermissionFlagsBits.Administrator),
            },
          ],
        } as never,
        guild,
      ),
    ).toEqual({ kind: 'administrator-grant', immediate: true });
    expect(
      classifyAntiNukeEntry(
        {
          action: AuditLogEvent.RoleUpdate,
          changes: [
            {
              key: 'permissions',
              old: '0',
              new: String(PermissionFlagsBits.ManageWebhooks),
            },
          ],
        } as never,
        guild,
      ),
    ).toEqual({ kind: 'dangerous-permission-grant', immediate: true });
  });

  it('detects dangerous permissions on new roles and channel permission overwrites', () => {
    const guild = { roles: { cache: new Map() } } as never;
    expect(
      classifyAntiNukeEntry(
        {
          action: AuditLogEvent.RoleCreate,
          changes: [{ key: 'permissions', new: String(PermissionFlagsBits.Administrator) }],
        } as never,
        guild,
      ),
    ).toEqual({ kind: 'administrator-grant', immediate: true });
    expect(
      classifyAntiNukeEntry(
        {
          action: AuditLogEvent.ChannelOverwriteUpdate,
          changes: [
            {
              key: 'allow',
              old: '0',
              new: String(PermissionFlagsBits.ManageWebhooks),
            },
          ],
        } as never,
        guild,
      ),
    ).toEqual({ kind: 'dangerous-permission-grant', immediate: true });
  });

  it('detects dangerous permissions added through a member role grant', () => {
    const roleId = '222222222222222222';
    const role = { permissions: { bitfield: PermissionFlagsBits.Administrator } };
    const guild = { roles: { cache: new Map([[roleId, role]]) } } as never;
    expect(
      classifyAntiNukeEntry(
        {
          action: AuditLogEvent.MemberRoleUpdate,
          changes: [{ key: '$add', new: [{ id: roleId }] }],
        } as never,
        guild,
      ),
    ).toEqual({ kind: 'administrator-grant', immediate: true });
  });
});

describe('Anti-nuke rolling thresholds and cooldown', () => {
  it('alerts at the configured channel threshold inside the sliding window', () => {
    const tracker = new AntiNukeWindow();
    expect(tracker.record('guild', 'actor', 'channel-delete', settings, 1_000)).toBeNull();
    expect(tracker.record('guild', 'actor', 'channel-delete', settings, 10_000)).toBeNull();
    expect(tracker.record('guild', 'actor', 'channel-delete', settings, 20_000)).toMatchObject({
      count: 3,
      threshold: 3,
      immediate: false,
    });
  });

  it('prunes events outside the sliding window and applies per-executor cooldowns', () => {
    const tracker = new AntiNukeWindow();
    tracker.record('guild', 'actor', 'role-delete', settings, 1_000);
    tracker.record('guild', 'actor', 'role-delete', settings, 2_000);
    tracker.record('guild', 'actor', 'role-delete', settings, 3_000);
    expect(tracker.record('guild', 'actor', 'role-delete', settings, 64_000)).toBeNull();
    expect(tracker.record('guild', 'actor', 'role-delete', settings, 65_000)).toBeNull();
    expect(tracker.record('guild', 'actor', 'role-delete', settings, 66_000)).toMatchObject({
      count: 3,
    });
    expect(tracker.record('guild', 'actor', 'role-delete', settings, 67_000)).toBeNull();
  });

  it('alerts immediately for bot additions and permission grants, subject to cooldown', () => {
    const tracker = new AntiNukeWindow();
    expect(
      tracker.record('guild', 'actor', 'bot-add', settings, 10_000, 'target', true),
    ).toMatchObject({ immediate: true, count: 1 });
    expect(
      tracker.record('guild', 'actor', 'bot-add', settings, 20_000, 'target', true),
    ).toBeNull();
    expect(
      tracker.record('guild', 'other-actor', 'administrator-grant', settings, 20_000, null, true),
    ).toMatchObject({ immediate: true });
  });

  it('can disable the owner exemption without allowing a trusted-list entry to re-exempt the owner', () => {
    expect(isAntiNukeTrusted('owner', 'owner', ['owner'], false)).toBe(false);
    expect(isAntiNukeTrusted('owner', 'owner', ['owner'], true)).toBe(true);
    expect(isAntiNukeTrusted('trusted', 'owner', ['trusted'], false)).toBe(true);
  });

  it('always excludes Hexguard itself, including during owner-inclusive test mode', () => {
    expect(isSelfAction('hexguard', 'hexguard')).toBe(true);
    expect(isSelfAction('owner', 'hexguard')).toBe(false);
    expect(isAntiNukeTrusted('hexguard', 'owner', [], false, 'hexguard')).toBe(true);
    expect(isAntiNukeTrusted('owner', 'owner', [], false, 'hexguard')).toBe(false);
    expect(isAntiNukeTrusted('trusted', 'owner', ['trusted'], false, 'hexguard')).toBe(true);
  });

  it('always trusts the owner and configured trusted users', () => {
    expect(isAntiNukeTrusted('owner', 'owner', [])).toBe(true);
    expect(isAntiNukeTrusted('trusted', 'owner', ['trusted'])).toBe(true);
    expect(isAntiNukeTrusted('stranger', 'owner', ['trusted'])).toBe(false);
  });

  it('builds bilingual embeds without user mentions in field values', () => {
    for (const locale of ['en', 'es'] as const) {
      const embed = buildAntiNukeEmbed(
        {
          guildId: 'guild',
          executorId: '111111111111111111',
          targetId: '222222222222222222',
          kind: 'bot-add',
          count: 1,
          threshold: 1,
          windowSeconds: 60,
          immediate: true,
        },
        locale,
      );
      expect(embed.toJSON().fields?.every((field) => !/<@!?\d+>/.test(field.value))).toBe(true);
      expect(embed.toJSON().description).toContain(
        locale === 'es' ? 'no aplica castigos' : 'does not punish',
      );
    }
  });

  it('keeps alert cooldowns independent for each event type', () => {
    const tracker = new AntiNukeWindow();
    expect(
      tracker.record('guild', 'actor', 'bot-add', settings, 10_000, 'bot', true),
    ).toMatchObject({ kind: 'bot-add' });
    expect(tracker.record('guild', 'actor', 'bot-add', settings, 20_000, 'bot-2', true)).toBeNull();
    expect(
      tracker.record('guild', 'actor', 'webhook-create', settings, 20_000, 'hook', true),
    ).toMatchObject({ kind: 'webhook-create' });
    expect(
      tracker.record('guild', 'actor', 'role-create', settings, 20_000, 'role', true),
    ).toMatchObject({ kind: 'role-create' });
  });

  it('claims at most one response action per executor and configured window', () => {
    const tracker = new AntiNukeWindow();
    expect(tracker.claimAction('guild', 'actor', 60, 1_000)).toBe(true);
    expect(tracker.claimAction('guild', 'actor', 60, 20_000)).toBe(false);
    expect(tracker.claimAction('guild', 'other-actor', 60, 20_000)).toBe(true);
    expect(tracker.claimAction('guild', 'actor', 60, 61_000)).toBe(true);
    tracker.clearGuild('guild');
    expect(tracker.claimAction('guild', 'actor', 60, 62_000)).toBe(true);
  });

  it('exposes a qualified event when its alert is suppressed by the per-type cooldown', () => {
    const tracker = new AntiNukeWindow();
    tracker.record('guild', 'actor', 'webhook-create', settings, 1_000, null, true);
    const detection = tracker.recordEvent(
      'guild',
      'actor',
      'webhook-create',
      settings,
      2_000,
      null,
      true,
    );
    expect(detection.alert).toBeNull();
    expect(detection.qualified).toBe(true);
    expect(detection.event).toMatchObject({ kind: 'webhook-create' });
    expect(tracker.claimAction('guild', 'actor', 60, 2_000)).toBe(true);
    expect(tracker.claimAction('guild', 'actor', 60, 3_000)).toBe(false);
  });
});

describe('Anti-nuke dashboard validation', () => {
  const guild = {
    id: '333333333333333333',
    ownerId: '111111111111111111',
    channels: {
      cache: new Map([
        ['444444444444444444', { type: ChannelType.GuildText }],
        ['555555555555555555', { type: ChannelType.GuildVoice }],
      ]),
    },
  } as never;

  it('defaults rollback mode to cleanup and restore and validates explicit modes', () => {
    const base = {
      enabled: false,
      logChannelId: null,
      channelDeleteThreshold: 3,
      channelCreateThreshold: 5,
      roleDeleteThreshold: 3,
      roleCreateThreshold: 5,
      banKickThreshold: 5,
      windowSeconds: 60,
      cooldownSeconds: 60,
      trustedUserIds: [],
      trustedRoleIds: [],
      actionsEnabled: false,
      dryRun: true,
      responseAction: 'none',
      quarantineRoleId: null,
      timeoutMinutes: 60,
    };
    expect(validateAntiNukeSettings(base, guild).value).toMatchObject({
      rollbackMode: 'cleanup_and_restore',
    });
    expect(
      validateAntiNukeSettings({ ...base, rollbackMode: 'cleanup' }, guild).value,
    ).toMatchObject({ rollbackMode: 'cleanup' });
    expect(validateAntiNukeSettings({ ...base, rollbackMode: 'unsafe' }, guild)).toHaveProperty(
      'error',
    );
  });

  it('accepts bounded settings and removes the owner from the explicit trust list', () => {
    const result = validateAntiNukeSettings(
      {
        enabled: true,
        logChannelId: '444444444444444444',
        channelDeleteThreshold: 3,
        roleDeleteThreshold: 3,
        banKickThreshold: 5,
        windowSeconds: 60,
        cooldownSeconds: 60,
        trustedUserIds: ['111111111111111111', '222222222222222222'],
      },
      guild,
    );
    expect(result).toMatchObject({
      value: { enabled: true, trustedUserIds: ['222222222222222222'] },
    });
  });

  it('rejects invalid thresholds, non-text channels and enabling without a log channel', () => {
    expect(
      validateAntiNukeSettings(
        {
          enabled: true,
          logChannelId: null,
          channelDeleteThreshold: 3,
          roleDeleteThreshold: 3,
          banKickThreshold: 5,
          windowSeconds: 60,
          cooldownSeconds: 60,
          trustedUserIds: [],
        },
        guild,
      ),
    ).toHaveProperty('error');
    expect(
      validateAntiNukeSettings(
        {
          enabled: false,
          logChannelId: '555555555555555555',
          channelDeleteThreshold: 3,
          roleDeleteThreshold: 3,
          banKickThreshold: 5,
          windowSeconds: 60,
          cooldownSeconds: 60,
          trustedUserIds: [],
        },
        guild,
      ),
    ).toHaveProperty('error');
  });
});

describe('Anti-nuke severity', () => {
  it('classifies mass bans/kicks as S1', async () => {
    const { getAntiNukeSeverity } = await import('../src/antinuke.js');
    expect(getAntiNukeSeverity({ kind: 'ban-kick', count: 5, threshold: 5 })).toBe('S1');
  });
  it('classifies deletion above twice the threshold as S1 and threshold deletions as S2', async () => {
    const { getAntiNukeSeverity } = await import('../src/antinuke.js');
    expect(getAntiNukeSeverity({ kind: 'channel-delete', count: 7, threshold: 3 })).toBe('S1');
    expect(getAntiNukeSeverity({ kind: 'role-delete', count: 3, threshold: 3 })).toBe('S2');
  });
  it('classifies mass creations as S3 and other detections as S4', async () => {
    const { getAntiNukeSeverity } = await import('../src/antinuke.js');
    expect(getAntiNukeSeverity({ kind: 'channel-create', count: 5, threshold: 5 })).toBe('S3');
    expect(getAntiNukeSeverity({ kind: 'webhook-create', count: 1, threshold: 1 })).toBe('S4');
  });
});

describe('Anti-nuke owner follow-up helpers', () => {
  it('sends a reminder only while a case is pending and not already reminded', async () => {
    const { shouldSendAntiNukeReminder } = await import('../src/antinuke.js');
    expect(shouldSendAntiNukeReminder('pending', null)).toBe(true);
    expect(shouldSendAntiNukeReminder('confirmed', null)).toBe(false);
    expect(shouldSendAntiNukeReminder('not-recognized', null)).toBe(false);
    expect(shouldSendAntiNukeReminder('pending', '2026-12-17T00:00:00.000Z')).toBe(false);
  });

  it('sets temporary trust expiry exactly 24 hours after the selected time', async () => {
    const { getTemporaryTrustedExpiry } = await import('../src/antinuke.js');
    expect(getTemporaryTrustedExpiry(0)).toBe('1970-01-02T00:00:00.000Z');
  });
});

describe('settings that weaken Anti-nuke', () => {
  const active = {
    ...DEFAULT_ANTINUKE_SETTINGS,
    enabled: true,
    actionsEnabled: true,
    dryRun: false,
    responseAction: 'ban' as const,
  };
  it('flags higher thresholds, a shorter window, a longer cooldown and a weaker response', () => {
    expect(weakenedAntiNukeProtections(active, { ...active, channelDeleteThreshold: 50 })).toEqual([
      'thresholds',
    ]);
    expect(weakenedAntiNukeProtections(active, { ...active, windowSeconds: 10 })).toEqual([
      'windowSeconds',
    ]);
    expect(weakenedAntiNukeProtections(active, { ...active, cooldownSeconds: 3600 })).toEqual([
      'cooldownSeconds',
    ]);
    expect(weakenedAntiNukeProtections(active, { ...active, responseAction: 'timeout' })).toEqual([
      'responseAction',
    ]);
  });
  it('does not flag tightening the same limits', () => {
    expect(
      weakenedAntiNukeProtections(active, {
        ...active,
        channelDeleteThreshold: 2,
        windowSeconds: 120,
        cooldownSeconds: 30,
        responseAction: 'ban',
      }),
    ).toEqual([]);
  });
});
