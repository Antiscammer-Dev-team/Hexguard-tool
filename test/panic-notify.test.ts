import { describe, expect, it, vi } from 'vitest';
vi.mock('../src/raid-runtime.js', () => ({ postRaidLog: vi.fn() }));
vi.mock('../src/raid-store.js', () => ({ getActiveRaidLockdown: vi.fn() }));
import { buildPanicActivationText, buildPanicReportText } from '../src/panic-notify.js';
import { panicPolicy } from '../src/panic-tiers.js';

describe('panic notifications', () => {
  it('activation text has level, ETA, restore scope and owner-only note', () => {
    const t = buildPanicActivationText(
      panicPolicy('S1', 'nuke'),
      {
        threat: 'nuke',
        summary: 'Mass channel deletion',
        caseNumber: 7,
      },
      'applied',
    );
    expect(t).toContain('S1');
    expect(t).toContain('#7');
    expect(t).toContain('15 min');
    expect(t).toContain(
      '**Automatic containment for this level (see the case for what was applied):**',
    );
    expect(t).toContain('**Can be restored:** deleted channels (with their permission overrides).');
    expect(t).toContain('**Cannot be restored:** deleted messages.');
    expect(t).toContain(
      '**Not restored automatically:** roles (restoration not yet tested) and bans made by other users or bots.',
    );
    expect(t).toContain('60 min');
    expect(t).toContain('restoration not yet tested');
    expect(t).toContain('newly added bots and webhooks');
    expect(t).toContain('only the server owner or a trusted admin can restore or undo');
  });
  it('report text uses singular and plural channel labels', () => {
    const policy = panicPolicy('S2', 'raid');
    const event = { threat: 'raid' as const, summary: 'Join flood' };
    const singular = buildPanicReportText(policy, event, {
      active: true,
      channels: 1,
      expiresAt: 'x',
    });
    const plural = buildPanicReportText(policy, event, {
      active: true,
      channels: 2,
      expiresAt: 'x',
    });
    expect(singular).toContain('active in 1 channel until x');
    expect(singular).not.toContain('active in 1 channels');
    expect(plural).toContain('active in 2 channels until x');
    expect(plural).not.toContain('active in 2 channel until x');
    expect(buildPanicReportText(policy, event, { active: true })).toContain(
      'run a restore or undo if needed',
    );
    expect(buildPanicReportText(panicPolicy('S3', 'raid'), event, { active: false })).toContain(
      'not active',
    );
  });
});
