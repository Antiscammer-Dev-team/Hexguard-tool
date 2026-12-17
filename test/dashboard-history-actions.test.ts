import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('dashboard change history constraint', () => {
  it('allows every action recorded by the dashboard API', () => {
    const api = readFileSync(new URL('../src/dashboard-api.ts', import.meta.url), 'utf8');
    const sql = readFileSync(
      new URL('../supabase/dashboard-change-history-actions.sql', import.meta.url),
      'utf8',
    );
    const calls = [...api.matchAll(/recordDashboardChange\(([\s\S]*?)\)/g)].map((m) => m[1]);
    const actions = new Set<string>();
    for (const call of calls) {
      const match = call.match(/'([a-z_]+\.[a-z_.]+)'/);
      if (match) actions.add(match[1]);
    }
    expect(actions.size).toBeGreaterThan(0);
    for (const action of actions) expect(sql).toContain("'" + action + "'");
  });
});
