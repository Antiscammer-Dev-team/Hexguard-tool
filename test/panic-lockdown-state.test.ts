import { describe, expect, it, vi } from 'vitest';
vi.mock('../src/raid-runtime.js', () => ({ postRaidLog: vi.fn() }));
vi.mock('../src/raid-store.js', () => ({ getActiveRaidLockdown: vi.fn() }));
import { buildPanicActivationText } from '../src/panic-notify.js';
import { panicPolicy } from '../src/panic-tiers.js';
import { confirmButtonLabels } from '../src/actor-label.js';

const event = { threat: 'nuke' as const, summary: '1 × admin-grant by **sim** [bot] (`1`)' };

describe('panic alert only announces the lockdown that really ran', () => {
  it('applied lockdown keeps the auto-revert wording', () => {
    const t = buildPanicActivationText(panicPolicy('S2', 'nuke'), event, 'applied');
    expect(t).toContain('server, auto-reverts in 30 min');
  });
  it('opt-in off says it was not applied and how to lock', () => {
    const t = buildPanicActivationText(panicPolicy('S2', 'nuke'), event, 'off');
    expect(t).not.toContain('auto-reverts');
    expect(t).toContain('not applied');
    expect(t).toContain('/lockdown on');
  });
  it('failed lockdown is reported as failed', () => {
    const t = buildPanicActivationText(panicPolicy('S1', 'nuke'), event, 'failed');
    expect(t).not.toContain('auto-reverts');
    expect(t).toContain('could not be applied');
  });
  it('report timing no longer promises the detailed report only after minutes', () => {
    const t = buildPanicActivationText(panicPolicy('S2', 'nuke'), event, 'off');
    expect(t).not.toContain('**Detailed report:**');
    expect(t).toContain('server log channel as soon as containment finishes');
  });
  it('summary carries a plain label, not a raw mention', () => {
    const t = buildPanicActivationText(panicPolicy('S2', 'nuke'), event, 'off');
    expect(t).not.toMatch(/<@\d+>/);
  });
});

describe('confirm buttons', () => {
  it('asks humans if it was them and bots if it was authorised', () => {
    expect(confirmButtonLabels(false, false).yes).toBe('Yes, it was me');
    expect(confirmButtonLabels(false, true).yes).toBe('I authorised it');
    expect(confirmButtonLabels(true, true).no).toBe('No lo autoricé');
  });
});
