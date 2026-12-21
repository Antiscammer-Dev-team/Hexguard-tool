import { isProEnabled } from './plans.js';

/** Minimal shape of a Discord entitlement (discord.js Entitlement is compatible). */
export type EntitlementLike = {
  guildId: string | null;
  skuId: string;
  endsTimestamp: number | null;
  deleted?: boolean;
  consumed?: boolean;
};
export type PremiumRow = {
  guild_id: string;
  sku_id: string;
  ends_at: string | null;
  source: string;
};

/** SKU ids that grant Pro (comma-separated PRO_SKU_IDS). Empty means none. */
export function proSkuIds(value: string | undefined = process.env.PRO_SKU_IDS): Set<string> {
  return new Set(
    (value ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

export function entitlementGrantsPro(
  e: EntitlementLike,
  skus: Set<string> = proSkuIds(),
  now: number = Date.now(),
): boolean {
  if (!e.guildId || e.deleted || !skus.has(e.skuId)) return false;
  return e.endsTimestamp === null || e.endsTimestamp > now;
}

export function rowIsActive(row: PremiumRow | null | undefined, now: number = Date.now()) {
  if (!row) return false;
  return row.ends_at === null || Date.parse(row.ends_at) > now;
}

const cache = new Map<string, { value: boolean; expiresAt: number }>();
const CACHE_MS = 5 * 60 * 1000;

async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) return null;
  const response = await fetch(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    signal: AbortSignal.timeout(10_000),
    ...init,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok) throw new Error('Premium storage request failed (' + response.status + ')');
  const body = await response.text();
  return body ? JSON.parse(body) : null;
}

/**
 * True only when PRO_ENABLED=true and the guild has an active entitlement.
 * With the flag off this never touches the network and always returns false.
 */
export async function isPro(guildId: string, now: number = Date.now()): Promise<boolean> {
  if (!isProEnabled()) return false;
  const saved = cache.get(guildId);
  if (saved && saved.expiresAt > now) return saved.value;
  let value = false;
  try {
    const rows = (await db(
      'premium_guilds?guild_id=eq.' + encodeURIComponent(guildId) + '&select=*&limit=1',
    )) as PremiumRow[] | null;
    value = rowIsActive(rows?.[0], now);
  } catch (error) {
    console.error('Could not read premium status:', error);
  }
  cache.set(guildId, { value, expiresAt: now + CACHE_MS });
  return value;
}

/** Store or remove a guild's Pro row from an entitlement event. No-op while the flag is off. */
export async function syncEntitlement(e: EntitlementLike, removed = false) {
  if (!isProEnabled() || !e.guildId) return;
  cache.delete(e.guildId);
  if (removed || !entitlementGrantsPro(e)) {
    await db('premium_guilds?guild_id=eq.' + encodeURIComponent(e.guildId) + '&source=eq.discord', {
      method: 'DELETE',
    });
    return;
  }
  await db('premium_guilds?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify({
      guild_id: e.guildId,
      sku_id: e.skuId,
      ends_at: e.endsTimestamp === null ? null : new Date(e.endsTimestamp).toISOString(),
      source: 'discord',
      updated_at: new Date().toISOString(),
    }),
  });
}

/** Entitlements attached to an interaction (discord.js i.entitlements). */
export function interactionHasPro(
  entitlements: Iterable<EntitlementLike> | undefined,
  skus: Set<string> = proSkuIds(),
  now: number = Date.now(),
): boolean {
  if (!isProEnabled() || !entitlements) return false;
  for (const e of entitlements) if (entitlementGrantsPro(e, skus, now)) return true;
  return false;
}

export function clearPremiumCache() {
  cache.clear();
}
