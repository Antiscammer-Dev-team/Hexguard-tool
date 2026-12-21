import { describe, expect, it, vi } from 'vitest';
import { AuditLogEvent, Collection, PermissionsBitField } from 'discord.js';
import {
  compactChanges,
  originalValues,
  planIncidentRollback,
  restoreIncidentStructure,
  undoIncidentRollback,
} from '../src/incident-rollback.js';
import {
  claimRollbackAction,
  releaseRollbackAction,
  runLockedWithReportTimeout,
  withGuildRollbackLock,
} from '../src/incident-rollback-runner.js';
import { retainedSnapshots } from '../src/dashboard-api.js';
import { latestCleanSnapshot } from '../src/snapshots.js';

const GUILD = '100000000000000001';
const BAD = '100000000000000003';
const ROLE = '500000000000000001';
const F = PermissionsBitField.Flags;

/** In-memory guild that behaves like Discord for the calls the rollback makes. */
function fakeGuild() {
  let next = 10;
  const roles = new Collection<string, any>();
  const channels = new Collection<string, any>();
  const edits: Record<string, unknown>[] = [];
  const addRole = (id: string, o: any) => {
    const role: any = {
      id,
      name: o.name,
      color: 0,
      hoist: false,
      mentionable: false,
      managed: false,
      position: o.position ?? 1,
      editable: true,
      createdTimestamp: Date.now(),
      permissions: new PermissionsBitField(BigInt(o.permissions ?? 0)),
      comparePositionTo: (other: any) => role.position - other.position,
      edit: async () => role,
      setPosition: async () => role,
      setPermissions: async (bits: bigint) => {
        role.permissions = new PermissionsBitField(bits);
        return role;
      },
      delete: async () => roles.delete(id),
    };
    roles.set(id, role);
    return role;
  };
  const addChannel = (id: string, o: any) => {
    const channel: any = {
      id,
      name: o.name,
      type: o.type ?? 0,
      position: 0,
      rawPosition: 0,
      parentId: null,
      topic: null,
      rateLimitPerUser: 0,
      nsfw: false,
      createdTimestamp: Date.now() + 5,
      isThread: () => false,
      permissionsFor: () => new PermissionsBitField(PermissionsBitField.All),
      permissionOverwrites: {
        cache: new Collection((o.permissionOverwrites ?? []).map((x: any) => [x.id, x])),
        edit: async () => undefined,
        delete: async () => undefined,
      },
      edit: async (e: any) => {
        channel.name = e.name;
        return channel;
      },
      setParent: () => undefined,
      delete: async () => channels.delete(id),
    };
    channels.set(id, channel);
    return channel;
  };
  const bot = addRole('200000000000000001', {
    name: 'Hexguard',
    position: 50,
    permissions: PermissionsBitField.All,
  });
  addRole(GUILD, { name: '@everyone', position: 0, permissions: F.ViewChannel });
  const me: any = {
    id: '1',
    permissions: new PermissionsBitField(PermissionsBitField.All),
    roles: { highest: bot, cache: new Collection([[bot.id, bot]]) },
  };
  const guild: any = {
    id: GUILD,
    name: 'g',
    features: [],
    maximumBitrate: 96_000,
    members: { me, fetchMe: async () => me, fetch: async () => null },
    roles: {
      cache: roles,
      everyone: roles.get(GUILD),
      fetch: async (id?: string) => (id ? (roles.get(id) ?? null) : roles),
      create: async (o: any) => addRole('3000000000000000' + next++, o),
    },
    channels: {
      cache: channels,
      fetch: async (id?: string) => (id ? (channels.get(id) ?? null) : channels),
      create: async (o: any) => addChannel('4000000000000000' + next++, o),
      setPositions: async () => undefined,
    },
    edit: async (value: any) => {
      edits.push(value);
    },
  };
  return { guild, addRole, roles, channels, edits };
}
const entry = (id: string, action: number, targetId: string, changes: any[], delay = 0) => ({
  id,
  action,
  executorId: BAD,
  targetId,
  createdTimestamp: Date.now() + delay,
  changes,
});
const plan = (entries: any[]) =>
  planIncidentRollback({
    guildId: GUILD,
    actorId: BAD,
    startAt: Date.now() - 1000,
    endAt: Date.now() + 1000,
    entries,
  } as never);
const snapshot = (extra: object = {}) =>
  ({
    schema_version: 1,
    captured_at: '',
    roles: [],
    channels: [],
    settings: { name: 'Original' },
    ...extra,
  }) as never;

describe('restore goes back to the state before the first change', () => {
  it('for a role edited twice', async () => {
    const { guild, addRole, roles } = fakeGuild();
    addRole(ROLE, { name: 'Member', position: 5, permissions: F.Administrator | F.ManageGuild });
    await restoreIncidentStructure(
      guild,
      plan([
        entry('1', AuditLogEvent.RoleUpdate, ROLE, [
          { key: 'permissions', old: '0', new: String(F.ManageGuild) },
        ]),
        entry(
          '2',
          AuditLogEvent.RoleUpdate,
          ROLE,
          [
            {
              key: 'permissions',
              old: String(F.ManageGuild),
              new: String(F.ManageGuild | F.Administrator),
            },
          ],
          10,
        ),
      ]),
      snapshot({
        roles: [
          {
            id: ROLE,
            name: 'Member',
            color: 0,
            permissions: '0',
            position: 5,
            hoist: false,
            mentionable: false,
          },
        ],
      }),
    );
    expect(roles.get(ROLE).permissions.bitfield).toBe(0n);
  });
  it('for a server renamed twice', async () => {
    const { guild, edits } = fakeGuild();
    await restoreIncidentStructure(
      guild,
      plan([
        entry('1', AuditLogEvent.GuildUpdate, GUILD, [{ key: 'name', old: 'Original', new: 'x' }]),
        entry('2', AuditLogEvent.GuildUpdate, GUILD, [{ key: 'name', old: 'x', new: 'y' }], 10),
      ]),
      snapshot(),
    );
    expect(edits.at(-1)).toMatchObject({ name: 'Original' });
  });
  it('whatever the order of the entries', () => {
    const merged = originalValues([
      entry('2', AuditLogEvent.RoleUpdate, ROLE, [{ key: 'name', old: 'b', new: 'c' }], 10),
      entry('1', AuditLogEvent.RoleUpdate, ROLE, [{ key: 'name', old: 'a', new: 'b' }]),
    ] as never);
    expect(merged.get(ROLE)?.changes).toEqual([{ key: 'name', old: 'a', new: 'b' }]);
  });
});

describe('a deleted private channel never comes back public', () => {
  it('keeps every overwrite when the audit entry is compacted', () => {
    const overwrites = Array.from({ length: 30 }, (_, i) => ({
      id: String(i),
      type: 0,
      allow: '0',
      deny: '1024',
    }));
    const [change] = compactChanges([{ key: 'permission_overwrites', old: overwrites }]);
    expect(change!.old).toEqual(overwrites);
  });
  it('hides it from @everyone and reports it when its permissions are unknown', async () => {
    const { guild, channels } = fakeGuild();
    const report = await restoreIncidentStructure(
      guild,
      plan([
        entry('1', AuditLogEvent.ChannelDelete, '700000000000000001', [
          { key: 'name', old: 'staff' },
          { key: 'type', old: 0 },
        ]),
      ]),
      null,
    );
    const everyone = channels
      .find((c) => c.name === 'staff')
      ?.permissionOverwrites.cache.get(GUILD);
    expect(new PermissionsBitField(everyone.deny).has(F.ViewChannel)).toBe(true);
    expect(report.failures.join()).toContain('hidden from @everyone');
  });
});

it('undoing a rollback removes the restored channel instead of creating another', async () => {
  const { guild, channels } = fakeGuild();
  const startedAt = Date.now();
  const incident = plan([
    entry('1', AuditLogEvent.ChannelDelete, '700000000000000001', [
      { key: 'name', old: 'general' },
      { key: 'type', old: 0 },
    ]),
  ]);
  const restoration = await restoreIncidentStructure(guild, incident, null);
  expect(channels.size).toBe(1);
  await undoIncidentRollback(guild, {
    startedAt,
    restoration,
    plan: incident,
    postIncidentSnapshot: snapshot(),
  } as never);
  expect(channels.size).toBe(0);
});

describe('rollback lock', () => {
  it('reports a timeout but stays locked until the work ends', async () => {
    let finish!: () => void;
    const work = new Promise<string>((resolve) => (finish = () => resolve('done')));
    await expect(
      runLockedWithReportTimeout(
        'g1',
        () => work,
        10,
        () => 'timeout',
      ),
    ).resolves.toBe('timeout');
    const second = vi.fn(async () => undefined);
    const queued = withGuildRollbackLock('g1', second);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(second).not.toHaveBeenCalled();
    finish();
    await queued;
    expect(second).toHaveBeenCalledOnce();
  });
  it('passes errors on and releases the lock', async () => {
    await expect(
      runLockedWithReportTimeout(
        'g2',
        async () => {
          throw new Error('x');
        },
        50,
        () => 'timeout',
      ),
    ).rejects.toThrow('x');
    await expect(withGuildRollbackLock('g2', async () => 'free')).resolves.toBe('free');
  });
  it('allows one restore or undo per case at a time', () => {
    expect(claimRollbackAction('case')).toBe(true);
    expect(claimRollbackAction('case')).toBe(false);
    releaseRollbackAction('case');
    expect(claimRollbackAction('case')).toBe(true);
  });
});

describe('snapshot retention', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  const row = (id: string, hoursAgo: number, origin = 'daily') => ({
    id,
    origin,
    created_at: new Date(now - hoursAgo * 3_600_000).toISOString(),
  });
  it('drops incident snapshots before clean ones', () => {
    const incidents = Array.from({ length: 7 }, (_, i) => row('i' + i, i + 1, 'incident'));
    const kept = retainedSnapshots([...incidents, row('clean1', 30), row('clean2', 54)], now).map(
      (r) => r.id,
    );
    expect(kept).toHaveLength(7);
    expect(kept).toEqual(expect.arrayContaining(['i0', 'clean1', 'clean2']));
  });
  it('keeps a clean snapshot older than a day when many new ones are made', () => {
    const fresh = Array.from({ length: 9 }, (_, i) => row('n' + i, i / 10, 'manual'));
    expect(retainedSnapshots([...fresh, row('old', 30)], now).map((r) => r.id)).toContain('old');
  });
  it('does not take an incident snapshot for the daily backup', () => {
    expect(latestCleanSnapshot([row('i', 1, 'incident'), row('d', 30)])?.id).toBe('d');
  });
});
