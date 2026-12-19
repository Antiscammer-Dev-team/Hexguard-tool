import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { withGuildRollbackLock } from '../src/incident-rollback-runner.js';

const index = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');

describe('audit 5: per-guild rollback lock', () => {
  it('runs rollbacks for the same guild one after another', async () => {
    const order: string[] = [];
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    await Promise.all([
      withGuildRollbackLock('g', async () => {
        order.push('a:start');
        await wait(30);
        order.push('a:end');
      }),
      withGuildRollbackLock('g', async () => {
        order.push('b:start');
        order.push('b:end');
      }),
    ]);
    expect(order).toEqual(['a:start', 'a:end', 'b:start', 'b:end']);
  });
  it('does not block other guilds and survives a failed task', async () => {
    const order: string[] = [];
    const slow = withGuildRollbackLock('g1', async () => {
      await new Promise((r) => setTimeout(r, 30));
      order.push('g1');
    });
    await withGuildRollbackLock('g2', async () => order.push('g2'));
    await slow;
    expect(order).toEqual(['g2', 'g1']);
    await expect(
      withGuildRollbackLock('g3', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await expect(withGuildRollbackLock('g3', async () => 'ok')).resolves.toBe('ok');
  });
});

describe('audit 5: burst containment order', () => {
  const handler = index.slice(index.indexOf('const detection = antiNukeWindow.recordEvent('));
  it('contains every burst actor before the main rollback starts', () => {
    const contain = handler.indexOf('containBurstAccomplices(');
    const rollback = handler.indexOf('runIncidentRollback(');
    expect(contain).toBeGreaterThan(0);
    expect(contain).toBeLessThan(rollback);
  });
  it('acts before writing the accomplice case and gives each one its own Undo controls', () => {
    const fn = index.slice(
      index.indexOf('async function containBurstAccomplice('),
      index.indexOf('async function containBurstAccomplices('),
    );
    expect(fn.indexOf('executeAntiNukeAction(')).toBeLessThan(fn.indexOf('createAntiNukeCase('));
    const notify = index.slice(index.indexOf('async function rollbackBurstAccomplice('));
    expect(notify).toContain("'antinuke:undo:' + caseRecord.id");
    expect(notify).toContain("'antinuke:deny:' + caseRecord.id");
  });
});
