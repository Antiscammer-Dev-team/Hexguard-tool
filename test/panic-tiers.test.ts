import { describe, expect, it } from 'vitest';
import { escalate, panicPolicy, shouldAutoLockdown } from '../src/panic-tiers.js';

describe('panic tiers', () => {
  it('gives longer revert and analysis windows to more critical levels', () => {
    const levels = ['S4', 'S3', 'S2', 'S1'] as const;
    const revert = levels.map((l) => panicPolicy(l, 'nuke').revertMinutes);
    const analysis = levels.map((l) => panicPolicy(l, 'nuke').analysisMinutes);
    expect(revert).toEqual([...revert].sort((a, b) => a - b));
    expect(analysis).toEqual([...analysis].sort((a, b) => a - b));
  });
  it('only server-locks at S1/S2 and only when opted in', () => {
    expect(shouldAutoLockdown(panicPolicy('S1', 'nuke'), true)).toBe(true);
    expect(shouldAutoLockdown(panicPolicy('S2', 'raid'), true)).toBe(true);
    expect(shouldAutoLockdown(panicPolicy('S3', 'raid'), true)).toBe(false);
    expect(shouldAutoLockdown(panicPolicy('S1', 'nuke'), false)).toBe(false);
  });
  it('escalates one step on admin grant or multiple executors, capped at S1', () => {
    expect(escalate('S3', { adminGrant: true })).toBe('S2');
    expect(escalate('S1', { multiExecutor: true })).toBe('S1');
    expect(escalate('S2', {})).toBe('S2');
  });
  it('always lists containment, even for S4', () => {
    for (const t of ['nuke', 'raid', 'other'] as const)
      expect(panicPolicy('S4', t).containment.length).toBeGreaterThan(0);
  });
});
