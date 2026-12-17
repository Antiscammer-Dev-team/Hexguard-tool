import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
const read = (f: string) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');

describe('retest 5 leftovers', () => {
  it('playbook lockdown skips the raid log channel and logs outcomes', () => {
    const src = read('playbooks.ts');
    expect(src).toContain('if (channel.id === logChannelId) continue;');
    expect(src).toContain('await postRaidLog(');
  });
  it('/fix preview lists only removable permissions', () => {
    expect(read('index.ts')).toContain('action.permissions.filter((p) => !unrestorable.includes(p))');
  });
});
