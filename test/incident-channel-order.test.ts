import { describe, expect, it } from 'vitest';
import { planChannelOrder } from '../src/incident-rollback.js';

describe('planChannelOrder', () => {
  const snap = [
    { id: 'general', parent_id: 'cat', type: 0, position: 0 },
    { id: 'logs', parent_id: 'cat', type: 0, position: 1 },
    { id: 'old1', parent_id: 'cat', type: 0, position: 2 },
    { id: 'old2', parent_id: 'cat', type: 0, position: 3 },
    { id: 'old3', parent_id: 'cat', type: 0, position: 4 },
    { id: 'voice', parent_id: 'cat2', type: 2, position: 0 },
  ];

  it('puts recreated channels back in their original order, not reversed on top', () => {
    const map = new Map([
      ['old1', 'new1'],
      ['old2', 'new2'],
      ['old3', 'new3'],
    ]);
    // Discord placed the recreated channels at the top, reversed.
    const current = [
      { id: 'new3', parentId: 'cat', type: 0, position: 0 },
      { id: 'new2', parentId: 'cat', type: 0, position: 1 },
      { id: 'new1', parentId: 'cat', type: 0, position: 2 },
      { id: 'general', parentId: 'cat', type: 0, position: 3 },
      { id: 'logs', parentId: 'cat', type: 0, position: 4 },
      { id: 'voice', parentId: 'cat2', type: 2, position: 0 },
    ];
    const updates = planChannelOrder(snap, current, map);
    const order = [...current]
      .filter((c) => c.parentId === 'cat')
      .map((c) => ({ ...c, position: updates.find((u) => u.id === c.id)?.position ?? c.position }))
      .sort((a, b) => a.position - b.position)
      .map((c) => c.id);
    expect(order).toEqual(['general', 'logs', 'new1', 'new2', 'new3']);
    expect(updates.some((u) => u.id === 'voice')).toBe(false);
  });

  it('keeps channels created by others in their own slots', () => {
    const map = new Map([['old1', 'new1']]);
    const current = [
      { id: 'new1', parentId: 'cat', type: 0, position: 0 },
      { id: 'general', parentId: 'cat', type: 0, position: 1 },
      { id: 'someone-else', parentId: 'cat', type: 0, position: 2 },
      { id: 'logs', parentId: 'cat', type: 0, position: 3 },
    ];
    const updates = planChannelOrder(snap, current, map);
    const pos = (id: string) => updates.find((u) => u.id === id)?.position;
    expect(pos('someone-else')).toBeUndefined();
    expect(pos('general')).toBe(0);
    expect(pos('logs')).toBe(1);
    expect(pos('new1')).toBe(3);
  });
});
