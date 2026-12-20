import { AuditLogEvent } from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyCaseHistoryMessage } from '../src/reply.js';
import {
  attributeBotAction,
  checkModeration,
  formatDuration,
  isModerator,
  MAX_TIMEOUT_MS,
  parseDuration,
  takeBotActionAttribution,
  type ModCheckInput,
} from '../src/moderation.js';
import { cleanReason, createModCase, deleteExpiredModCases } from '../src/moderation-store.js';

const base: ModCheckInput = {
  actorId: 'mod',
  ownerId: 'owner',
  actorIsAdmin: false,
  actorHasNativePermission: false,
  actorRoleIds: ['modrole'],
  modRoleIds: ['modrole'],
  actorTopPosition: 10,
  botId: 'bot',
  botTopPosition: 20,
  botHasPermission: true,
  target: { id: 'victim', topPosition: 5, isMember: true },
};

describe('/case history empty state', () => {
  it('explains the difference between cases and the broader /history timeline', () => {
    expect(emptyCaseHistoryMessage('123', false)).toBe(
      '<@123> has no moderation cases. /history also shows non-case events like lockdowns.',
    );
    expect(emptyCaseHistoryMessage('123', true)).toBe(
      '<@123> no tiene casos de moderación. /history también muestra eventos que no son casos, como los bloqueos.',
    );
  });
});

describe('safe moderation checks', () => {
  it('lets a mod role act without native permissions', () => {
    expect(checkModeration(base, true)).toBeNull();
  });
  it('rejects members without a mod role', () => {
    expect(checkModeration({ ...base, actorRoleIds: [] }, true)).toBe('not-mod');
    expect(isModerator({ ...base, actorRoleIds: [], actorHasNativePermission: true })).toBe(true);
  });
  it('protects owner, self, the bot and higher roles', () => {
    expect(checkModeration({ ...base, target: { ...base.target!, id: 'owner' } }, true)).toBe(
      'owner',
    );
    expect(checkModeration({ ...base, target: { ...base.target!, id: 'mod' } }, true)).toBe('self');
    expect(checkModeration({ ...base, target: { ...base.target!, id: 'bot' } }, true)).toBe('bot');
    expect(checkModeration({ ...base, target: { ...base.target!, topPosition: 10 } }, true)).toBe(
      'above-actor',
    );
    expect(
      checkModeration(
        { ...base, actorId: 'owner', target: { ...base.target!, topPosition: 25 } },
        true,
      ),
    ).toBe('above-bot');
  });
  it('requires the bot permission and membership for kick/timeout', () => {
    expect(checkModeration({ ...base, botHasPermission: false }, true)).toBe(
      'bot-missing-permission',
    );
    expect(checkModeration({ ...base, target: { ...base.target!, isMember: false } }, true)).toBe(
      'not-member',
    );
    expect(
      checkModeration({ ...base, target: { ...base.target!, isMember: false } }, false),
    ).toBeNull();
  });
});

describe('Anti-nuke attribution', () => {
  it('maps the bot ban back to the mod once', () => {
    attributeBotAction('g', AuditLogEvent.MemberBanAdd, 't', 'mod', 1000);
    expect(takeBotActionAttribution('g', AuditLogEvent.MemberBanAdd, 't', 2000)).toBe('mod');
    expect(takeBotActionAttribution('g', AuditLogEvent.MemberBanAdd, 't', 2000)).toBeNull();
  });
  it('expires after a minute', () => {
    attributeBotAction('g', AuditLogEvent.MemberKick, 't', 'mod', 1000);
    expect(takeBotActionAttribution('g', AuditLogEvent.MemberKick, 't', 70_000)).toBeNull();
  });
  it('is wired into the audit log handler', async () => {
    const { readFile } = await import('node:fs/promises');
    const src = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8');
    expect(src).toContain('takeBotActionAttribution(guild.id, entry.action, entry.targetId)');
    expect(src).toContain('const executorId = attributedModId ?? entry.executorId;');
  });
});

describe('durations', () => {
  it('parses common formats', () => {
    expect(parseDuration('10m')).toBe(600_000);
    expect(parseDuration('2h')).toBe(7_200_000);
    expect(parseDuration('3d')).toBe(259_200_000);
    expect(parseDuration('15')).toBe(900_000);
    expect(parseDuration('0')).toBe(0);
    expect(parseDuration('abc')).toBeNull();
    expect(parseDuration('5w')! > MAX_TIMEOUT_MS).toBe(true);
    expect(formatDuration(7_200_000, true)).toBe('2 horas');
    expect(formatDuration(60_000, false)).toBe('1 minute');
  });
});

describe('moderation store', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('cleans reasons', () => {
    expect(cleanReason('  a\n b ')).toBe('a b');
    expect(cleanReason('')).toBeNull();
    expect(cleanReason('x'.repeat(500))!.length).toBe(400);
  });
  it('creates a case and keeps open temp bans out of the purge', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://db.test');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k');
    const calls: string[] = [];
    const fetcher = (async (url: string) => {
      calls.push(url);
      return new Response(
        JSON.stringify([
          {
            id: 'u',
            guild_id: 'g',
            case_number: 7,
            kind: 'ban',
            target_id: 't',
            moderator_id: 'm',
            reason: 'spam',
            notes: null,
            expires_at: null,
            expired_at: null,
            dm_status: null,
            created_at: '2026-12-19T00:00:00Z',
          },
        ]),
      );
    }) as unknown as typeof fetch;
    const c = await createModCase(
      { guildId: 'g', kind: 'ban', targetId: 't', moderatorId: 'm', reason: 'spam' },
      fetcher,
    );
    expect(c?.caseNumber).toBe(7);
    expect(c?.notes).toEqual([]);
    await deleteExpiredModCases(new Date('2026-12-19T00:00:00Z'), fetcher);
    expect(calls[1]).toContain('or=(expires_at.is.null,expired_at.not.is.null)');
  });
});
