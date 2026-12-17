import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (f: string) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');

describe('/fix confirm regressions', () => {
  it('does not block @everyone fixes with the owner-role guard', () => {
    expect(read('fix-executor.ts')).toContain('role.id !== guild.id && owner.roles.cache.has(role.id)');
  });
  it('updates the ephemeral reply instead of editing the message object', () => {
    const src = read('index.ts');
    const start = src.indexOf('async function handleFixButton');
    const end = src.indexOf('\nasync function ', start + 10);
    expect(src.slice(start, end)).not.toContain('i.message.edit(');
  });
});
