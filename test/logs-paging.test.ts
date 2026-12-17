import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('Logs paging for older Anti-nuke cases', () => {
  const api = readFileSync(new URL('../src/dashboard-api.ts', import.meta.url), 'utf8');
  const ui = readFileSync(new URL('../docs/dashboard-app.html', import.meta.url), 'utf8');
  it('exposes a guild-scoped, keyset-paged cases endpoint with a bounded limit', () => {
    expect(api).toContain("section === 'antinuke/cases'");
    expect(api).toContain('Math.min(50,');
    expect(api).toContain("'&created_at=lt.'");
    expect(api).toContain('Invalid before cursor');
  });
  it('adds a Load older cases button wired to the endpoint', () => {
    expect(ui).toContain('id="security-logs-more"');
    expect(ui).toContain('/antinuke/cases?limit=20');
  });
});
