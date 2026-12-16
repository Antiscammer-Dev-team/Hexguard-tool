import { AuditLogEvent, ChannelType, PermissionFlagsBits } from 'discord.js';
import { describe, expect, it } from 'vitest';
import {
  AntiNukeWindow,
  DEFAULT_ANTINUKE_SETTINGS,
  buildAntiNukeEmbed,
  classifyAntiNukeEntry,
  isAntiNukeTrusted,
  validateAntiNukeSettings,
} from '../src/antinuke.js';

const settings = { ...DEFAULT_ANTINUKE_SETTINGS, enabled: true };

describe('Anti-nuke alert classification', () => {
  it('classifies the monitored audit log actions', () => {
    const guild = { roles: { cache: new Map() } } as never;
    const actions = [
      [AuditLogEvent.ChannelDelete, 'channel-delete'],
      [AuditLogEvent.RoleDelete, 'role-delete'],
      [AuditLogEvent.MemberBanAdd, 'ban-kick'],
      [AuditLogEvent.MemberKick, 'ban-kick'],
      [AuditLogEvent.BotAdd, 'bot-add'],
      [AuditLogEvent.WebhookCreate, 'webhook-create'],
    ] as const;
    for (const [action, kind] of actions) {
      expect(
        classifyAntiNukeEntry({ action, changes: [] } as never, guild),
      ).toMatchObject({ kind });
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
    expect(
      tracker.record('guild', 'actor', 'channel-delete', settings, 20_000),
    ).toMatchObject({ count: 3, threshold: 3, immediate: false });
  });

  it('prunes events outside the sliding window and applies per-executor cooldowns', () => {
    const tracker = new AntiNukeWindow();
    tracker.record('guild', 'actor', 'role-delete', settings, 1_000);
    tracker.record('guild', 'actor', 'role-delete', settings, 2_000);
    tracker.record('guild', 'actor', 'role-delete', settings, 3_000);
    expect(
      tracker.record('guild', 'actor', 'role-delete', settings, 64_000),
    ).toBeNull();
    expect(
      tracker.record('guild', 'actor', 'role-delete', settings, 65_000),
    ).toBeNull();
    expect(
      tracker.record('guild', 'actor', 'role-delete', settings, 66_000),
    ).toMatchObject({ count: 3 });
    expect(
      tracker.record('guild', 'actor', 'role-delete', settings, 67_000),
    ).toBeNull();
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
      expect(embed.toJSON().description).toContain(locale === 'es' ? 'no aplica castigos' : 'does not punish');
    }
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
