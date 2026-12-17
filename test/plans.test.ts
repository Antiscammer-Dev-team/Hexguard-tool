import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLAN_LIMITS, isProEnabled, limitsFor, planFor } from '../src/plans.js';
import {
  clearPremiumCache,
  entitlementGrantsPro,
  interactionHasPro,
  isPro,
  proSkuIds,
  rowIsActive,
  syncEntitlement,
} from '../src/entitlements.js';
import { SNAPSHOT_RETENTION_COUNT } from '../src/snapshots.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  clearPremiumCache();
});

describe('plan config', () => {
  it('free limits equal current behaviour', () => {
    expect(PLAN_LIMITS.free.snapshotRetention).toBe(SNAPSHOT_RETENTION_COUNT);
    expect(PLAN_LIMITS.free.snapshotIntervalHours).toBe(24);
    expect(PLAN_LIMITS.free.dmAiDailyPerUser).toBe(10);
    expect(PLAN_LIMITS.free.scheduledAudits).toBe(false);
  });
  it('PRO_ENABLED is off unless explicitly true', () => {
    expect(isProEnabled(undefined)).toBe(false);
    expect(isProEnabled('1')).toBe(false);
    expect(isProEnabled(' TRUE ')).toBe(true);
  });
  it('a Pro guild gets free limits while the flag is off', () => {
    expect(planFor(true, undefined)).toBe('free');
    expect(limitsFor(true, 'false')).toBe(PLAN_LIMITS.free);
    expect(limitsFor(true, 'true')).toBe(PLAN_LIMITS.pro);
    expect(limitsFor(false, 'true')).toBe(PLAN_LIMITS.free);
  });
});

describe('entitlements', () => {
  const skus = proSkuIds('111, 222');
  const now = 1_000_000;
  it('parses SKU ids', () => {
    expect([...skus]).toEqual(['111', '222']);
    expect(proSkuIds(undefined).size).toBe(0);
  });
  it('grants Pro only for matching, live, guild entitlements', () => {
    expect(
      entitlementGrantsPro({ guildId: 'g', skuId: '111', endsTimestamp: null }, skus, now),
    ).toBe(true);
    expect(
      entitlementGrantsPro({ guildId: 'g', skuId: '111', endsTimestamp: now + 1 }, skus, now),
    ).toBe(true);
    expect(
      entitlementGrantsPro({ guildId: 'g', skuId: '111', endsTimestamp: now - 1 }, skus, now),
    ).toBe(false);
    expect(
      entitlementGrantsPro({ guildId: 'g', skuId: '999', endsTimestamp: null }, skus, now),
    ).toBe(false);
    expect(
      entitlementGrantsPro({ guildId: null, skuId: '111', endsTimestamp: null }, skus, now),
    ).toBe(false);
    expect(
      entitlementGrantsPro(
        { guildId: 'g', skuId: '111', endsTimestamp: null, deleted: true },
        skus,
        now,
      ),
    ).toBe(false);
  });
  it('row activity respects ends_at', () => {
    expect(rowIsActive(null)).toBe(false);
    expect(rowIsActive({ guild_id: 'g', sku_id: '1', ends_at: null, source: 'discord' })).toBe(
      true,
    );
    expect(
      rowIsActive(
        { guild_id: 'g', sku_id: '1', ends_at: new Date(5).toISOString(), source: 'discord' },
        10,
      ),
    ).toBe(false);
  });
  it('flag off: nothing is Pro and no network calls happen', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('PRO_ENABLED', 'false');
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k');
    expect(await isPro('g')).toBe(false);
    await syncEntitlement({ guildId: 'g', skuId: '111', endsTimestamp: null });
    expect(interactionHasPro([{ guildId: 'g', skuId: '111', endsTimestamp: null }], skus)).toBe(
      false,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('flag on: reads premium_guilds and caches the result', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify([{ guild_id: 'g', sku_id: '111', ends_at: null, source: 'discord' }]),
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('PRO_ENABLED', 'true');
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k');
    expect(await isPro('g')).toBe(true);
    expect(await isPro('g')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('flag on: entitlement delete removes the discord row', async () => {
    const fetchMock = vi.fn(async () => new Response(''));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('PRO_ENABLED', 'true');
    vi.stubEnv('PRO_SKU_IDS', '111');
    vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k');
    await syncEntitlement({ guildId: 'g', skuId: '111', endsTimestamp: null }, true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('premium_guilds?guild_id=eq.g&source=eq.discord');
    expect(init.method).toBe('DELETE');
    await syncEntitlement({ guildId: 'g', skuId: '111', endsTimestamp: null });
    const [, init2] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(init2.method).toBe('POST');
  });
});
