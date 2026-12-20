import { AuditLogEvent } from 'discord.js';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  cleanupIncidentMessages,
  cleanupIncidentResources,
  inaccessibleChannelsNote,
  isAlreadyGoneError,
  planIncidentRollback,
} from '../src/incident-rollback.js';
import { burstEntries } from '../src/incident-rollback-runner.js';
import { describeReversibility, isRollbackUndoAvailable } from '../src/actor-label.js';
import { buildPostMortem } from '../src/postmortem.js';

const index = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');

const entry = (o: Record<string, unknown> = {}) => ({
  id: String(Math.random()),
  action: AuditLogEvent.ChannelCreate,
  executorId: 'actor',
  targetId: 'c1',
  createdTimestamp: 1_500,
  changes: [],
  ...o,
});

describe('incident report: current burst only', () => {
  it('drops older entries by the same actor and other actors', () => {
    const old = entry({ createdTimestamp: 100 });
    const now = entry({ createdTimestamp: 1_500 });
    const other = entry({ executorId: 'mod', createdTimestamp: 1_600 });
    expect(
      burstEntries([old, now, other], 'actor', { startAt: 1_000, endAt: 9_000, gapMs: 10_000 }),
    ).toEqual([now]);
    // Same actor, still inside the lookback, but separated by a quiet gap: earlier burst dropped.
    const earlier = entry({ createdTimestamp: 1_000 });
    const later = entry({ createdTimestamp: 30_000 });
    expect(
      burstEntries([earlier, later], 'actor', { startAt: 0, endAt: 40_000, gapMs: 10_000 }),
    ).toEqual([later]);
    expect(burstEntries([later], 'actor', { startAt: 0, endAt: 20_000, gapMs: 10_000 })).toEqual(
      [],
    );
  });
  it('time to contain reflects the burst, not an earlier test', () => {
    const t0 = Date.UTC(2026, 11, 20, 18, 46, 42);
    const stale = Date.UTC(2026, 11, 20, 16, 56, 0);
    const entries = [
      ...[0, 1, 2, 3, 4].map((n) => ({
        action: AuditLogEvent.ChannelCreate,
        createdTimestamp: stale + n,
        executorId: 'actor',
      })),
      ...[0, 200, 800, 1300, 1500, 1700].map((ms) => ({
        action: AuditLogEvent.ChannelCreate,
        createdTimestamp: t0 + ms,
        executorId: 'actor',
      })),
    ];
    const pm = buildPostMortem({
      locale: 'en',
      actorLabel: 'Sim',
      trigger: '5 × channel-create (limit 5)',
      detectedAt: t0 + 2000,
      containedAt: t0 + 2400,
      containSummary: 'bot kicked',
      rollbackStartedAt: t0 + 4000,
      completedAt: t0 + 30_000,
      auditEntries: burstEntries(entries, 'actor', {
        startAt: stale - 1,
        endAt: t0 + 30_000,
        gapMs: 10_000,
      }),
      failures: [],
    });
    expect(pm.summary).toContain('6 × channel created');
    expect(pm.summary).toContain('Time to contain: 2.4 s');
    expect(pm.summary).not.toContain('11 ×');
  });
});

describe('planner: created and deleted by the actor in the same burst', () => {
  it('is neither cleaned up nor restored (no Unknown Channel, no ID-mapping entry)', () => {
    const plan = planIncidentRollback({
      guildId: 'g',
      actorId: 'actor',
      startAt: 1_000,
      endAt: 5_000,
      entries: [
        entry({ targetId: 'sim-1' }),
        entry({ targetId: 'sim-2' }),
        entry({ action: AuditLogEvent.ChannelDelete, targetId: 'sim-1', createdTimestamp: 1_600 }),
        entry({
          action: AuditLogEvent.ChannelDelete,
          targetId: 'pre-existing',
          createdTimestamp: 1_700,
        }),
      ] as never,
    });
    expect(plan.cleanup).toEqual([{ resource: 'channel', id: 'sim-2' }]);
    expect(plan.restore.map((item) => item.targetId)).toEqual(['pre-existing']);
  });
  it('still restores a channel deleted before the actor created that ID (order-aware)', () => {
    const plan = planIncidentRollback({
      guildId: 'g',
      actorId: 'actor',
      startAt: 1_000,
      endAt: 5_000,
      entries: [
        entry({ action: AuditLogEvent.ChannelDelete, targetId: 'x', createdTimestamp: 1_100 }),
        entry({ targetId: 'x', createdTimestamp: 1_200 }),
      ] as never,
    });
    expect(plan.restore.map((item) => item.targetId)).toEqual(['x']);
    expect(plan.cleanup).toEqual([{ resource: 'channel', id: 'x' }]);
  });
});

describe('cleanup noise', () => {
  it('treats Discord 404s as already gone, not failures', async () => {
    expect(isAlreadyGoneError('Unknown Channel')).toBe(true);
    expect(isAlreadyGoneError('Missing Permissions')).toBe(false);
    const guild = {
      members: { me: { permissions: { has: () => true } } },
      channels: {
        fetch: async () => {
          throw new Error('Unknown Channel');
        },
      },
    };
    const report = await cleanupIncidentResources(
      guild as never,
      { actorId: 'a', startAt: 0, endAt: 1, cleanup: [{ resource: 'channel', id: 'x' }] } as never,
      { delayMs: 150, messages: false },
    );
    expect(report.failures).toEqual([]);
    expect(report.skipped).toContain('channel x: already gone');
  });
  it('collapses private channels into one friendly line', async () => {
    const mk = (id: string, readable: boolean, throws?: string) => ({
      id,
      createdTimestamp: 0,
      lastMessageId: null,
      isTextBased: () => true,
      permissionsFor: () => ({ has: () => readable }),
      messages: {
        fetch: async () => {
          if (throws) throw new Error(throws);
          return new Map();
        },
      },
      bulkDelete: async () => undefined,
    });
    const channels = [
      mk('p1', false),
      mk('p2', false),
      mk('p3', true, 'Missing Access'),
      mk('ok', true),
    ];
    const guild = {
      members: { me: {} },
      channels: { fetch: async () => undefined, cache: new Map(channels.map((c) => [c.id, c])) },
    };
    const report = { failures: [] as string[], skipped: [] as string[], messagesDeleted: 0 };
    await cleanupIncidentMessages(
      guild as never,
      { actorId: 'a', startAt: 1_000, endAt: 9_000 } as never,
      report as never,
      { delayMs: 150, now: 10_000 },
    );
    expect(report.failures).toEqual([]);
    expect(report.skipped).toEqual(["Skipped 3 channels Hexguard can't access (message cleanup)"]);
    expect(inaccessibleChannelsNote(0)).toBeNull();
  });
});

describe('case report reversibility matches the buttons', () => {
  it('says rollback-only when the kick cannot be undone but the rollback can', () => {
    const undoData = { incidentRollback: { automaticSnapshotId: 's1', undoAvailable: true } };
    expect(isRollbackUndoAvailable(undoData)).toBe(true);
    expect(
      isRollbackUndoAvailable({
        incidentRollback: { automaticSnapshotId: 's1', undoAvailable: false },
      }),
    ).toBe(false);
    expect(isRollbackUndoAvailable(null)).toBe(false);
    expect(
      describeReversibility({ actionReversible: false, rollbackUndoAvailable: true }),
    ).toContain('Undo rollback');
    expect(describeReversibility({ actionReversible: false, rollbackUndoAvailable: false })).toBe(
      'No',
    );
    expect(describeReversibility({ actionReversible: true, rollbackUndoAvailable: false })).toBe(
      'Yes: Undo',
    );
  });
  it('uses the same rule for the field and the Undo rollback button', () => {
    expect(index).toContain(
      'rollbackUndoAvailable: isRollbackUndoAvailable(actionResult.undoData)',
    );
    expect(index).toContain('if (isRollbackUndoAvailable(actionResult.undoData)) {');
    expect(index).not.toContain("value: actionResult.reversible ? 'Yes' : 'No'");
  });
});
