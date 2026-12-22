import { describe, expect, it } from 'vitest';
import { ChannelType, OverwriteType } from 'discord.js';
import { readFileSync } from 'node:fs';
import {
  channelLabel,
  pickRestoreSnapshot,
  planIsEmpty,
  planRestore,
} from '../src/snapshot-restore.js';
import { discordTime } from '../src/snapshots.js';
import type { GuildStructureSnapshot } from '../src/snapshots.js';

const G = '100';
const snap = {
  schema_version: 1,
  captured_at: '2026-12-17T00:00:00Z',
  roles: [
    {
      id: G,
      name: '@everyone',
      color: 0,
      permissions: '1024',
      position: 0,
      hoist: false,
      mentionable: false,
    },
    {
      id: 'mod',
      name: 'Mod',
      color: 1,
      permissions: '8192',
      position: 2,
      hoist: true,
      mentionable: false,
    },
    {
      id: 'gone',
      name: 'Gone',
      color: 2,
      permissions: '0',
      position: 1,
      hoist: false,
      mentionable: false,
    },
  ],
  channels: [
    {
      id: 'cat',
      name: 'staff',
      type: ChannelType.GuildCategory,
      position: 0,
      parent_id: null,
      topic: null,
      slowmode: 0,
      nsfw: false,
      overwrites: [],
    },
    {
      id: 'txt',
      name: 'general',
      type: ChannelType.GuildText,
      position: 1,
      parent_id: 'cat',
      topic: 'hi',
      slowmode: 0,
      nsfw: false,
      overwrites: [{ id: G, type: OverwriteType.Role, allow: '0', deny: '2048' }],
    },
    {
      id: 'lost',
      name: 'logs',
      type: ChannelType.GuildText,
      position: 2,
      parent_id: 'gonecat',
      topic: null,
      slowmode: 5,
      nsfw: false,
      overwrites: [],
    },
    {
      id: 'gonecat',
      name: 'old',
      type: ChannelType.GuildCategory,
      position: 3,
      parent_id: null,
      topic: null,
      slowmode: 0,
      nsfw: false,
      overwrites: [],
    },
  ],
  settings: {} as GuildStructureSnapshot['settings'],
} as GuildStructureSnapshot;

describe('guided restore plan', () => {
  it('is empty when nothing changed', () => {
    const plan = planRestore(
      snap,
      G,
      snap.roles.map((r) => ({ id: r.id, permissions: r.permissions })),
      snap.channels.map((c) => ({ id: c.id, overwrites: c.overwrites })),
    );
    expect(planIsEmpty(plan)).toBe(true);
  });

  it('finds deleted roles/channels and changed permissions, categories first, never @everyone', () => {
    const plan = planRestore(
      snap,
      G,
      [
        { id: G, permissions: '1024' },
        { id: 'mod', permissions: '8200' },
        { id: 'bot', permissions: '8', managed: true },
      ],
      [
        { id: 'cat', overwrites: [] },
        { id: 'txt', overwrites: [] },
      ],
    );
    expect(plan.missingRoles.map((r) => r.id)).toEqual(['gone']);
    expect(plan.rolePermissionChanges.map((c) => c.role.id)).toEqual(['mod']);
    expect(plan.missingChannels.map((c) => c.id)).toEqual(['gonecat', 'lost']);
    expect(plan.overwriteChanges.map((c) => c.channel.id)).toEqual(['txt']);
  });
});

describe('retest fixes', () => {
  it('detects an @everyone overwrite added to a channel that had none (category-synced)', () => {
    const plan = planRestore(
      snap,
      G,
      snap.roles.map((r) => ({ id: r.id, permissions: r.permissions })),
      [
        { id: 'cat', overwrites: [{ id: G, type: OverwriteType.Role, allow: '0', deny: '64' }] },
        { id: 'txt', overwrites: snap.channels[1]!.overwrites },
        { id: 'lost', overwrites: [] },
        { id: 'gonecat', overwrites: [] },
      ],
    );
    expect(plan.overwriteChanges.map((c) => [c.channel.id, c.removeIds])).toEqual([['cat', [G]]]);
  });

  it('ignores overwrites for roles created after the snapshot', () => {
    const plan = planRestore(
      snap,
      G,
      snap.roles.map((r) => ({ id: r.id, permissions: r.permissions })),
      [
        {
          id: 'cat',
          overwrites: [{ id: 'newrole', type: OverwriteType.Role, allow: '0', deny: '64' }],
        },
        { id: 'txt', overwrites: snap.channels[1]!.overwrites },
        { id: 'lost', overwrites: [] },
        { id: 'gonecat', overwrites: [] },
      ],
    );
    expect(planIsEmpty(plan)).toBe(true);
  });

  it('labels categories without #', () => {
    expect(channelLabel({ name: 'TEST-CAT', type: ChannelType.GuildCategory })).toBe('📁 TEST-CAT');
    expect(channelLabel({ name: 'general', type: ChannelType.GuildText })).toBe('#general');
  });

  it('acknowledges the button before doing any work and catches failures', () => {
    const src = readFileSync(new URL('../src/snapshot-restore.ts', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('export async function handleSnapshotRestoreButton'));
    expect(body.indexOf('await i.deferUpdate()')).toBeLessThan(body.indexOf('getGuildSnapshot'));
    expect(body).toContain('Guided restore failed');
  });

  it('shows snapshot times as Discord timestamps (viewer timezone)', () => {
    expect(discordTime('2026-12-17T12:00:00Z')).toBe('<t:1797508800:f>');
  });
});

describe('retest D/E: idempotent matching and grantable reporting', () => {
  it('matches re-created roles/channels by name (new IDs) so a second restore is empty', () => {
    const plan = planRestore(
      snap,
      G,
      [
        { id: G, permissions: '1024', name: '@everyone' },
        { id: 'mod', permissions: '8192', name: 'Mod' },
        { id: 'gone2', permissions: '0', name: 'Gone' },
      ],
      [
        {
          id: 'cat',
          name: 'staff',
          type: ChannelType.GuildCategory,
          parent_id: null,
          overwrites: [],
        },
        {
          id: 'txt',
          name: 'general',
          type: ChannelType.GuildText,
          parent_id: 'cat',
          overwrites: snap.channels[1]!.overwrites,
        },
        {
          id: 'old2',
          name: 'old',
          type: ChannelType.GuildCategory,
          parent_id: null,
          overwrites: [],
        },
        {
          id: 'logs2',
          name: 'logs',
          type: ChannelType.GuildText,
          parent_id: 'old2',
          overwrites: [],
        },
      ],
    );
    expect(plan.roleMatch.get('gone')).toBe('gone2');
    expect(plan.channelMatch.get('gonecat')).toBe('old2');
    expect(plan.channelMatch.get('lost')).toBe('logs2');
    expect(planIsEmpty(plan)).toBe(true);
  });

  it('does not match a same-name channel under a different parent', () => {
    const plan = planRestore(
      snap,
      G,
      snap.roles.map((r) => ({ id: r.id, permissions: r.permissions, name: r.name })),
      [
        {
          id: 'cat',
          name: 'staff',
          type: ChannelType.GuildCategory,
          parent_id: null,
          overwrites: [],
        },
        {
          id: 'txt',
          name: 'general',
          type: ChannelType.GuildText,
          parent_id: 'cat',
          overwrites: snap.channels[1]!.overwrites,
        },
        {
          id: 'logsX',
          name: 'logs',
          type: ChannelType.GuildText,
          parent_id: 'cat',
          overwrites: [],
        },
      ],
    );
    expect(plan.missingChannels.map((c) => c.id)).toEqual(['gonecat', 'lost']);
  });

  it('reports permissions Hexguard cannot grant instead of silently dropping them', async () => {
    const { skippedGrants } = await import('../src/snapshot-restore.js');
    const plan = planRestore(
      snap,
      G,
      [
        { id: G, permissions: '1024' },
        { id: 'mod', permissions: '0' },
      ],
      [],
    );
    const skipped = skippedGrants(plan, snap, G, { any: 1024n, everyone: 0n });
    expect(skipped.some((s) => s.startsWith('Mod: ') && s.includes('ManageMessages'))).toBe(true);
  });

  it('removing a permission never depends on Hexguard holding it', () => {
    const src = readFileSync(new URL('../src/snapshot-restore.ts', import.meta.url), 'utf8');
    expect(src).toContain('(cur & want) | (want & ~cur & canAdd)');
  });
});

describe('retest F: ungrantable-only differences count as matching', () => {
  it('drops role changes whose only difference cannot be granted', async () => {
    const { actionablePlan } = await import('../src/snapshot-restore.js');
    const plan = planRestore(
      snap,
      G,
      snap.roles.map((r) => ({ id: r.id, permissions: r.id === 'mod' ? '0' : r.permissions })),
      snap.channels.map((c) => ({ id: c.id, overwrites: c.overwrites })),
    );
    expect(plan.rolePermissionChanges.length).toBe(1);
    expect(planIsEmpty(actionablePlan(plan, G, { any: 1024n, everyone: 0n }))).toBe(true);
    expect(planIsEmpty(actionablePlan(plan, G, { any: 8192n, everyone: 0n }))).toBe(false);
  });
});

describe('managed roles are never recreated', () => {
  const role = (id: string, name: string, managed?: boolean) => ({
    id,
    name,
    color: 0,
    permissions: '8',
    position: 1,
    hoist: false,
    mentionable: false,
    ...(managed === undefined ? {} : { managed }),
  });
  const base = { ...snap, channels: [] } as GuildStructureSnapshot;

  it('skips roles flagged managed in the snapshot', () => {
    const plan = planRestore({ ...base, roles: [role('old-bot', 'Attack Sim', true)] }, G, [], []);
    expect(plan.missingRoles).toEqual([]);
  });

  it('skips incident snapshots when restore is given no number', () => {
    const snapshots = [
      { id: 'incident', origin: 'incident' },
      { id: 'daily', origin: 'daily' },
    ];
    expect(pickRestoreSnapshot(snapshots, null)?.id).toBe('daily');
    expect(pickRestoreSnapshot(snapshots, 1)?.id).toBe('incident');
    expect(pickRestoreSnapshot(snapshots, 2)?.id).toBe('daily');
    expect(pickRestoreSnapshot([{ id: 'only-incident', origin: 'incident' }], null)?.id).toBe(
      'only-incident',
    );
    const setup = readFileSync(new URL('../src/commands/setup.ts', import.meta.url), 'utf8');
    const restore = setup.slice(
      setup.indexOf(".setName('restore')"),
      setup.indexOf(".setName('export')"),
    );
    expect(restore).toContain(
      'From /snapshot list. Omit the number to restore the latest non-incident snapshot',
    );
    expect(restore).not.toContain('Snapshot number from /snapshot list (1 = latest)');
  });

  it('runs guided restore under the same guild lock as incident rollback', () => {
    const source = readFileSync(new URL('../src/snapshot-restore.ts', import.meta.url), 'utf8');
    expect(source).toContain('withGuildRollbackLock(guild.id');
    expect(source).toContain('applyRestore(guild, record.snapshot, i.user.id)');
  });

  it('skips legacy snapshot roles whose name matches a current managed role', () => {
    const plan = planRestore(
      { ...base, roles: [role('old-bot', 'Hexguard Attack Sim'), role('gone', 'restore-role-1')] },
      G,
      [{ id: 'new-bot', permissions: '8', managed: true, name: 'Hexguard Attack Sim' }],
      [],
    );
    expect(plan.missingRoles.map((r) => r.name)).toEqual(['restore-role-1']);
  });
});
