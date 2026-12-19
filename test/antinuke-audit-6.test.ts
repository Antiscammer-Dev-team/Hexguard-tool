import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ROLLBACK_TIMEOUT_MS,
  withGuildRollbackLock,
  withRollbackTimeout,
} from '../src/incident-rollback-runner.js';

const index = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const trust = readFileSync(new URL('../docs/trust.html', import.meta.url), 'utf8');
const home = readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');

describe('audit 6: rollback timeout releases the guild lock', () => {
  it('uses a 90 s cap', () => expect(ROLLBACK_TIMEOUT_MS).toBe(90_000));
  it('resolves with the fallback when the work hangs, and the next rollback runs', async () => {
    const hung = new Promise<string>(() => undefined);
    const first = withGuildRollbackLock('g', () => withRollbackTimeout(hung, 20, () => 'timeout'));
    const second = withGuildRollbackLock('g', async () => 'next');
    await expect(first).resolves.toBe('timeout');
    await expect(second).resolves.toBe('next');
  });
  it('returns the real result when the work finishes in time', async () => {
    await expect(withRollbackTimeout(Promise.resolve('done'), 1000, () => 'timeout')).resolves.toBe(
      'done',
    );
  });
});

describe('audit 6: primary actor is contained before the case is written', () => {
  it('executes the action before createAntiNukeCase in the handler', () => {
    const handler = index.slice(index.indexOf('const detection = antiNukeWindow.recordEvent('));
    const act = handler.indexOf('executeAntiNukeAction(');
    const persist = handler.indexOf('createAntiNukeCase(');
    expect(act).toBeGreaterThan(0);
    expect(act).toBeLessThan(persist);
    expect(handler.indexOf('containBurstAccomplices(')).toBeLessThan(persist);
  });
});

describe('audit 6: accomplices batched and DMs summarized', () => {
  it('contains in batches of 5 and summarizes above 3', () => {
    expect(index).toContain('export const BURST_CONTAIN_BATCH_SIZE = 5;');
    expect(index).toContain('export const BURST_DM_SUMMARY_THRESHOLD = 3;');
    expect(index).toContain('chunkIds(ids, BURST_CONTAIN_BATCH_SIZE)');
    expect(index).toContain('burstAccomplices.length <= BURST_DM_SUMMARY_THRESHOLD');
  });
});

describe('audit 6: site fixes', () => {
  it('trust page matches privacy v1.8 retention in EN and ES', () => {
    expect(trust).not.toMatch(/365 days|no automatic limit|No automatic expiry/);
    expect(trust).not.toMatch(/No caducan automáticamente|no tiene límite automático/);
    expect(trust).toContain('deleted 90 days after closing');
    expect(trust).toContain('se borran 90 días después de cerrarse');
  });
  it('the permissions summary is closed before its paragraph', () => {
    expect(home).toContain('What permissions should I grant?</summary><p');
  });
});
