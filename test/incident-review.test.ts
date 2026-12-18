import { AuditLogEvent } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { buildIncidentReview, buildIncidentReviewEmbed } from '../src/incident-review.js';
import type { IncidentRollbackPlan } from '../src/incident-rollback.js';

const rec = (action: number, name: string, id: string) => ({
  id: 'a' + id,
  action,
  executorId: 'x',
  targetId: id,
  createdTimestamp: 1,
  changes: [{ key: 'name', old: name }],
});
const plan = (over: Partial<IncidentRollbackPlan> = {}): IncidentRollbackPlan => ({
  guildId: 'g',
  actorId: 'x',
  startAt: 0,
  endAt: 1,
  cleanup: [
    { resource: 'channel', id: '9' },
    { resource: 'channel', id: '10' },
    { resource: 'webhook', id: '11' },
  ],
  restore: [
    rec(AuditLogEvent.ChannelDelete, 'general', '1'),
    rec(AuditLogEvent.RoleDelete, 'Mods', '2'),
  ],
  memberRoleChanges: [],
  skipped: [],
  ...over,
});

describe('incident review report', () => {
  it('lists deleted, created, restored and non-restorable items', () => {
    const review = buildIncidentReview({
      mode: 'cleanup_and_restore',
      plan: plan(),
      cleanup: { channelsDeleted: 2, webhooksDeleted: 1 },
      restoration: { channelsCreated: 1, rolesCreated: 1 },
      failures: [],
    });
    expect(review.deleted).toEqual(['Channel #general', 'Role @Mods']);
    expect(review.created).toEqual(['2 channels', '1 webhook']);
    expect(review.restored).toContain('Recreated 1 deleted channel');
    expect(review.pending).toEqual([]);
    expect(review.cannotRestore.join(' ')).toMatch(/Messages inside deleted channels/);
    expect(review.cannotRestore.join(' ')).toMatch(/new IDs/);
  });

  it('cleanup-only mode lists what the owner can still apply', () => {
    const review = buildIncidentReview({
      mode: 'cleanup',
      plan: plan(),
      cleanup: { channelsDeleted: 2 },
      restoration: null,
      failures: [],
    });
    expect(review.pending[0]).toBe('Recreate 2 deleted items');
  });

  it('reports items skipped because someone else edited them', () => {
    const review = buildIncidentReview({
      mode: 'cleanup_and_restore',
      plan: plan({ skipped: [{ targetId: '5', reason: 'modified by someone else' }] }),
      cleanup: {},
      restoration: null,
      failures: ['x'],
    });
    expect(review.cannotRestore.join(' ')).toMatch(/someone else/);
    const embed = buildIncidentReviewEmbed(review, 'x').toJSON();
    expect(embed.fields?.map((f) => f.name).join('|')).toMatch(/Can't be restored/);
    for (const f of embed.fields ?? []) expect(f.value.length).toBeLessThanOrEqual(1024);
  });
});
