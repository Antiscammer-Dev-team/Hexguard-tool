import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FOUNDING_TOTAL,
  computeStatus,
  foundingKey,
  getFoundingStatus,
  grantFounding,
  guildIdFromKey,
  isSnowflake,
  resetFoundingCache,
  revokeFounding,
} from '../src/founding.js';

const id = '1582433462713847818';
function res(body: unknown, ok = true) {
  return { ok, status: ok ? 200 : 500, text: async () => JSON.stringify(body) } as Response;
}

describe('founding', () => {
  afterEach(() => {
    resetFoundingCache();
    vi.unstubAllEnvs();
  });
  it('keys and ids round-trip, rejects junk', () => {
    expect(guildIdFromKey(foundingKey(id))).toBe(id);
    expect(guildIdFromKey('founding:abc')).toBeNull();
    expect(guildIdFromKey('early_supporter')).toBeNull();
    expect(isSnowflake('123')).toBe(false);
  });
  it('clamps the counter', () => {
    expect(computeStatus(3).left).toBe(97);
    expect(computeStatus(500).left).toBe(0);
    expect(computeStatus(-2).taken).toBe(0);
  });
  it('public status never throws without storage', async () => {
    const s = await getFoundingStatus();
    expect(s.available).toBe(false);
    expect(s.total).toBe(FOUNDING_TOTAL);
  });
  it('counts only valid founding rows', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k');
    const f = vi.fn(async () =>
      res([
        { counter_key: foundingKey(id), counter_value: 1 },
        { counter_key: 'founding:bad', counter_value: 2 },
      ]),
    );
    const s = await getFoundingStatus(f as unknown as typeof fetch);
    expect(s).toMatchObject({ taken: 1, left: 99, available: true });
  });
  it('grant: already, full, granted', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k');
    const one = vi.fn(async () => res([{ counter_key: foundingKey(id), counter_value: 1 }]));
    expect(await grantFounding(id, one as unknown as typeof fetch)).toBe('already');
    const full = Array.from({ length: 100 }, (_, n) => ({
      counter_key: foundingKey(String(10n ** 17n + BigInt(n))),
      counter_value: n,
    }));
    const f2 = vi.fn(async () => res(full));
    expect(await grantFounding(id, f2 as unknown as typeof fetch)).toBe('full');
    const f3 = vi.fn(async (_u: string, init?: RequestInit) =>
      init?.method === 'POST' ? res(null) : res([]),
    );
    expect(await grantFounding(id, f3 as unknown as typeof fetch)).toBe('granted');
    expect(f3).toHaveBeenCalledTimes(2);
  });
  it('revoke reports whether a row was removed', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k');
    const f = vi.fn(async () => res([{ counter_key: foundingKey(id), counter_value: 1 }]));
    expect(await revokeFounding(id, f as unknown as typeof fetch)).toBe(true);
    const g = vi.fn(async () => res([]));
    expect(await revokeFounding(id, g as unknown as typeof fetch)).toBe(false);
  });
});
