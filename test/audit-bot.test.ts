import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditLogEvent, ChannelType, Collection, PermissionsBitField } from 'discord.js';
import { classifyAntiNukeEntry, getAntiNukeSeverity } from '../src/antinuke.js';
import { runAudit } from '../src/audit.js';
import { checksOwnPermissions } from '../src/moderation.js';
import { analyzeMessage } from '../src/user-app.js';
import {
  applyChannelLockdownSnapshots,
  isLockdownOf,
  restoreChannelLockdownSnapshots,
} from '../src/raid-runtime.js';
import { endTempMode, getTempMode, startTempMode, type TempMode } from '../src/guild-modes.js';
import { createAntiNukeSettingsLoader } from '../src/antinuke-settings-loader.js';

const GUILD = '100000000000000001';
const F = PermissionsBitField.Flags;

/** A guild with one channel whose @everyone overwrite really changes. */
function lockGuild(allow = 0n, deny = 0n, type = ChannelType.GuildText) {
  const state = { allow, deny, exists: allow !== 0n || deny !== 0n, broken: false };
  const overwrite = {
    get allow() {
      return new PermissionsBitField(state.allow);
    },
    get deny() {
      return new PermissionsBitField(state.deny);
    },
  };
  const channel: any = {
    id: 'c1',
    type,
    isTextBased: () => false,
    permissionOverwrites: {
      cache: { get: () => (state.exists ? overwrite : undefined) },
      edit: async (_role: unknown, options: Record<string, boolean | null>) => {
        if (state.broken) throw new Error('Missing Access');
        state.exists = true;
        for (const [name, value] of Object.entries(options)) {
          const bit = F[name as keyof typeof F];
          state.allow &= ~bit;
          state.deny &= ~bit;
          if (value === true) state.allow |= bit;
          if (value === false) state.deny |= bit;
        }
      },
      delete: async () => {
        if (state.broken) throw new Error('Missing Access');
        Object.assign(state, { allow: 0n, deny: 0n, exists: false });
      },
    },
  };
  const guild: any = {
    id: GUILD,
    preferredLocale: 'en-US',
    systemChannelId: null,
    members: { me: { permissions: new PermissionsBitField(PermissionsBitField.All) } },
    roles: { everyone: { id: GUILD } },
    channels: { fetch: async (id: string) => (id === 'c1' ? channel : null) },
  };
  guild.client = { guilds: { cache: new Collection([[GUILD, guild]]) } };
  const saved = {
    channelId: 'c1',
    existed: state.exists,
    allow: String(allow),
    deny: String(deny),
  };
  return { guild, state, saved };
}

describe('lockdown', () => {
  it('also blocks threads and restores the exact previous overwrite', async () => {
    const { guild, state, saved } = lockGuild(
      F.SendMessages | F.AttachFiles,
      F.CreatePublicThreads,
    );
    await applyChannelLockdownSnapshots(guild, [saved], 'test');
    expect(state.deny & F.SendMessagesInThreads).toBe(F.SendMessagesInThreads);
    expect(state.deny & F.SendMessages).toBe(F.SendMessages);
    await restoreChannelLockdownSnapshots(guild, [saved], 'test');
    expect([state.allow, state.deny]).toEqual([
      F.SendMessages | F.AttachFiles,
      F.CreatePublicThreads,
    ]);
  });
  it('covers voice channel chat', async () => {
    const { guild, state, saved } = lockGuild(0n, 0n, ChannelType.GuildVoice);
    await applyChannelLockdownSnapshots(guild, [saved], 'test');
    expect(state.deny & F.SendMessages).toBe(F.SendMessages);
  });
  it('recognizes old lockdowns and refuses permissions changed by someone else', () => {
    const before = { allow: '0', deny: '0' };
    expect(isLockdownOf({ allow: 0n, deny: F.SendMessages }, before)).toBe(true);
    expect(isLockdownOf({ allow: 0n, deny: F.SendMessages | F.ViewChannel }, before)).toBe(false);
    expect(isLockdownOf({ allow: F.SendMessages, deny: 0n }, before)).toBe(false);
  });
});

describe('panic', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('SUPABASE_URL', '');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });
  const mode = (saved: TempMode['channels'][number]): TempMode => ({
    guildId: GUILD,
    kind: 'panic',
    startedAt: Date.now(),
    expiresAt: Date.now() + 15 * 60_000,
    createdBy: 'u',
    channels: [saved],
    joinStrict: true,
    zeroTolerance: true,
    reason: 'test',
  });
  it('tries again when the channels could not be restored', async () => {
    const { guild, state, saved } = lockGuild(F.SendMessages);
    await startTempMode(guild.client, guild, mode(saved));
    state.broken = true;
    const ended = await endTempMode(guild, 'panic', 'u');
    expect(ended?.failures).toHaveLength(1);
    expect(getTempMode(GUILD, 'panic')).toBeNull();
    expect(state.deny & F.SendMessages).toBe(F.SendMessages);
    state.broken = false;
    await vi.advanceTimersByTimeAsync(61_000);
    expect([state.allow, state.deny]).toEqual([F.SendMessages, 0n]);
  });
  it('remembers the original permissions when panic starts again before the retry', async () => {
    const { guild, state, saved } = lockGuild(F.SendMessages);
    await startTempMode(guild.client, guild, mode(saved));
    state.broken = true;
    await endTempMode(guild, 'panic', 'u');
    state.broken = false;
    await startTempMode(
      guild.client,
      guild,
      mode({ ...saved, allow: String(state.allow), deny: String(state.deny) }),
    );
    await endTempMode(guild, 'panic', 'u');
    expect([state.allow, state.deny]).toEqual([F.SendMessages, 0n]);
  });
});

describe('Anti-nuke classification', () => {
  const alert = (kind: string, count = 1) => getAntiNukeSeverity({ kind, count } as never);
  it('ranks an Administrator grant as critical', () => {
    expect(alert('administrator-grant')).toBe('S2');
    expect(alert('dangerous-permission-grant')).toBe('S3');
    expect(alert('bot-add')).toBe('S3');
  });
  it('treats a mass prune as a mass kick', () => {
    const prune = (removed: number) =>
      classifyAntiNukeEntry({
        action: AuditLogEvent.MemberPrune,
        extra: { removed },
        changes: [],
      } as never);
    expect(prune(200)).toMatchObject({ kind: 'ban-kick', immediate: true });
    expect(prune(1)).toMatchObject({ kind: 'ban-kick', immediate: false });
  });
  it('says so when protection is off because nothing could ever be loaded', async () => {
    const onUnprotected = vi.fn();
    let broken = false;
    const loader = createAntiNukeSettingsLoader({
      load: async () => {
        if (broken) throw new Error('down');
        return 'on';
      },
      loadLegacy: async () => 'legacy',
      fallback: 'off',
      isMissingSchemaError: () => false,
      warn: () => undefined,
      onUnprotected,
      retryDelaysMs: [],
    });
    await loader.get('known');
    broken = true;
    loader.clear('known');
    expect(await loader.get('known')).toBe('on');
    expect(onUnprotected).not.toHaveBeenCalled();
    expect(await loader.get('new')).toBe('off');
    expect(onUnprotected).toHaveBeenCalledWith('new');
  });
});

it('mod roles reach the moderation commands, but not /modroles', () => {
  expect(checksOwnPermissions('ban')).toBe(true);
  expect(checksOwnPermissions('timeout')).toBe(true);
  expect(checksOwnPermissions('modroles')).toBe(false);
  expect(checksOwnPermissions('antinuke')).toBe(false);
});

describe('/check-link', () => {
  const verdict = (text: string) => analyzeMessage(text).verdict;
  it('checks every link, not only the first three', () => {
    expect(
      verdict('https://a.com https://b.com https://c.com https://dlscord-nitro.com/claim'),
    ).toBe('dangerous');
  });
  it('checks bare domains next to a full link', () => {
    expect(verdict('https://example.com then dlscord-nitro.com/claim')).toBe('dangerous');
  });
  it('flags programs on the Discord CDN, and archives only as suspicious', () => {
    expect(verdict('https://cdn.discordapp.com/attachments/1/2/game.exe')).toBe('dangerous');
    expect(verdict('https://example.com/source.zip')).toBe('suspicious');
  });
});

it('/audit still sees an exposed staff channel when it has an unrelated overwrite', () => {
  const guild: any = {
    id: GUILD,
    name: 'g',
    ownerId: '1',
    auditBotId: '2',
    verificationLevel: 3,
    presencesAvailable: false,
    mfaLevel: 1,
    explicitContentFilter: 2,
    defaultMessageNotifications: 1,
    features: [],
    automodRules: 2,
    webhookCount: 0,
    inviteCount: 0,
    permanentInviteCount: 0,
    integrationNames: [],
    auditBotCanManageServer: true,
    commands: [],
    members: [{ id: '1', name: 'o', bot: false, roleIds: [] }],
    roles: [
      {
        id: GUILD,
        name: '@everyone',
        position: 0,
        permissions: ['ViewChannel', 'SendMessages'],
        managed: false,
        memberCount: 5,
      },
    ],
    channels: [{ id: 'c1', name: 'staff', overwrites: [] }],
  };
  const exposed = () =>
    runAudit(guild)
      .findings.filter((f) => f.rule === 'staff-overwrites')
      .map((f) => f.severity);
  const plain = exposed();
  expect(plain.length).toBeGreaterThan(0);
  guild.channels[0].overwrites = [
    { targetId: GUILD, type: 'role', allow: [], deny: ['AddReactions'] },
  ];
  expect(exposed()).toEqual(plain);
  guild.channels[0].overwrites = [
    { targetId: GUILD, type: 'role', allow: [], deny: ['ViewChannel'] },
  ];
  expect(exposed()).not.toEqual(plain);
});
