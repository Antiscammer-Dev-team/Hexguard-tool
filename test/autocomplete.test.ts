import { describe, expect, it } from 'vitest';
import { playbookRunChoices, snapshotChoices } from '../src/autocomplete.js';

describe('autocomplete choices', () => {
  const snaps = [
    { created_at: '2026-12-18T14:05:00Z', origin: 'incident' },
    { created_at: '2026-12-18T03:00:00Z', origin: 'daily' },
  ];
  it('numbers snapshots 1..n and flags incident snapshots', () => {
    const choices = snapshotChoices(snaps, false, '');
    expect(choices.map((c) => c.value)).toEqual([1, 2]);
    expect(choices[0].name).toContain('incident');
    expect(choices.every((c) => c.name.length <= 100)).toBe(true);
  });
  it('filters by what the user typed', () => {
    expect(snapshotChoices(snaps, false, '#2')).toHaveLength(1);
  });
  it('labels playbook runs in Spanish and keeps the full run id as value', () => {
    const id = '0123456789abcdef0123456789abcdef0123';
    const [choice] = playbookRunChoices(
      [{ id, playbook_key: 'contain-nuke', created_at: '2026-12-18T14:05:00Z' }],
      true,
      '',
    );
    expect(choice.value).toBe(id);
    expect(choice.name).toContain('Contener nuke');
  });
});
