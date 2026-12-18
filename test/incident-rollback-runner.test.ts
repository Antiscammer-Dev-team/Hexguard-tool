import { describe, expect, it } from 'vitest';
import { MAX_JOIN_LOOKBACK_MS, resolveIncidentStartAt } from '../src/incident-rollback-runner.js';

describe('resolveIncidentStartAt', () => {
  const now = 10_000_000;

  it('uses the detection window when the actor joined long ago or is unknown', () => {
    expect(resolveIncidentStartAt({ now, windowSeconds: 60, actorJoinedAt: null })).toBe(
      now - 60_000,
    );
    expect(
      resolveIncidentStartAt({
        now,
        windowSeconds: 60,
        actorJoinedAt: now - 2 * MAX_JOIN_LOOKBACK_MS,
      }),
    ).toBe(now - MAX_JOIN_LOOKBACK_MS);
  });

  it('extends back to the join time so actions right after joining are covered', () => {
    expect(
      resolveIncidentStartAt({ now, windowSeconds: 60, actorJoinedAt: now - 5 * 60_000 }),
    ).toBe(now - 5 * 60_000);
  });

  it('never narrows the detection window', () => {
    expect(resolveIncidentStartAt({ now, windowSeconds: 60, actorJoinedAt: now - 10_000 })).toBe(
      now - 60_000,
    );
  });
});

describe('rollbackUndoComponents', () => {
  it('adds an Undo rollback button only when undo is available', async () => {
    const { rollbackUndoComponents } = await import('../src/incident-rollback-runner.js');
    expect(rollbackUndoComponents('case-1', false)).toEqual([]);
    const [row] = rollbackUndoComponents('case-1', true);
    const json = row!.toJSON() as { components: Array<{ custom_id?: string; label?: string }> };
    expect(json.components[0]).toMatchObject({
      custom_id: 'antinuke:rollback-undo:case-1',
      label: 'Undo rollback',
    });
  });
});
