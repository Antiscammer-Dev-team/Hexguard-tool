import { AuditLogEvent } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { selectRestorePoint } from '../src/incident-rollback-runner.js';
import { withAuditDeletionFallback, type IncidentRollbackPlan } from '../src/incident-rollback.js';
import type { GuildStructureSnapshot } from '../src/snapshots.js';

const iso = (ms: number) => new Date(ms).toISOString();

describe('selectRestorePoint', () => {
  const firstDamage = 1_000_000;
  const plan = {
    restore: [{ createdTimestamp: firstDamage }, { createdTimestamp: firstDamage + 500 }],
  };

  it('picks the newest snapshot before the first destructive action, even if after the join', () => {
    const snaps = [
      { id: 'incident', created_at: iso(firstDamage + 2_000), origin: 'incident' },
      { id: 'manual-0155', created_at: iso(firstDamage - 60_000), origin: null },
      { id: 'daily', created_at: iso(firstDamage - 3_600_000), origin: null },
    ];
    expect(selectRestorePoint(snaps, plan, firstDamage + 5_000)?.id).toBe('manual-0155');
  });

  it('never picks an automatic incident snapshot', () => {
    const snaps = [
      { id: 'old-incident', created_at: iso(firstDamage - 1_000), origin: 'incident' },
    ];
    expect(selectRestorePoint(snaps, plan, firstDamage + 5_000)).toBeNull();
  });
});

describe('withAuditDeletionFallback', () => {
  const base = { roles: [], channels: [] } as unknown as GuildStructureSnapshot;
  const plan: IncidentRollbackPlan = {
    guildId: 'g',
    actorId: 'a',
    startAt: 0,
    endAt: 10,
    cleanup: [],
    memberRoleChanges: [],
    skipped: [],
    restore: [
      {
        id: '1',
        action: AuditLogEvent.ChannelDelete,
        executorId: 'a',
        targetId: 'c1',
        createdTimestamp: 5,
        changes: [
          { key: 'name', old: 'restore-ch-3' },
          { key: 'type', old: 0 },
          { key: 'position', old: 4 },
          { key: 'rate_limit_per_user', old: 10 },
        ],
      },
      {
        id: '2',
        action: AuditLogEvent.RoleDelete,
        executorId: 'a',
        targetId: 'r1',
        createdTimestamp: 5,
        changes: [
          { key: 'name', old: 'restore-role-1' },
          { key: 'color', old: 0xe74c3c },
          { key: 'permissions', old: '8192' },
        ],
      },
    ],
  };

  it('rebuilds deleted channels and roles missing from the restore point from audit values', () => {
    const out = withAuditDeletionFallback(base, plan);
    expect(out.channels[0]).toMatchObject({
      id: 'c1',
      name: 'restore-ch-3',
      slowmode: 10,
      position: 4,
    });
    expect(out.roles[0]).toMatchObject({
      id: 'r1',
      name: 'restore-role-1',
      color: 0xe74c3c,
      permissions: '8192',
    });
  });

  it('keeps snapshot data when the object is already in the restore point', () => {
    const snap = {
      roles: [],
      channels: [
        {
          id: 'c1',
          name: 'from-snapshot',
          type: 0,
          position: 1,
          parent_id: null,
          topic: 't',
          slowmode: 10,
          nsfw: false,
          overwrites: [{ id: 'r1', type: 0, allow: '0', deny: '2048' }],
        },
      ],
    } as unknown as GuildStructureSnapshot;
    const out = withAuditDeletionFallback(snap, plan);
    expect(out.channels).toHaveLength(1);
    expect(out.channels[0].overwrites).toHaveLength(1);
  });
});
