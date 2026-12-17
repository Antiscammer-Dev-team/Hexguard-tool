import { describe, expect, it } from 'vitest';
import { getHexguardManagedRulesToRemove } from '../src/automod-phishing.js';

describe('AutoMod phishing managed-rule safety', () => {
  it('selects only existing rule IDs registered by Hexguard', () => {
    const managed = { id: 'hexguard-1' };
    const unrelated = { id: 'server-rule-2' };
    const existing = new Map([
      [managed.id, managed],
      [unrelated.id, unrelated],
    ]);

    expect(getHexguardManagedRulesToRemove(['hexguard-1', 'missing-id'], existing)).toEqual([
      managed,
    ]);
    expect(getHexguardManagedRulesToRemove(['missing-id'], existing)).toEqual([]);
  });
});
