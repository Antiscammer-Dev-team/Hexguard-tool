import { readFileSync } from 'node:fs';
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

describe('AutoMod phishing confirmation response', () => {
  it('edits the original ephemeral response after applying or failing', () => {
    const source = readFileSync(new URL('../src/automod-phishing.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export async function handleAutoModPhishingButton');
    const handler = source.slice(start);
    expect(handler).toContain('await i.deferUpdate();');
    expect(handler).toContain('await i.editReply({');
    expect(handler).not.toContain('i.message.edit(');
  });
});
