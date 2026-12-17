import { describe, expect, it } from 'vitest';
import { ChannelType, OverwriteType } from 'discord.js';
import { planIsEmpty, planRestore } from '../src/snapshot-restore.js';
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
