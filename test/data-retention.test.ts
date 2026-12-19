import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GUILD_DEPARTURE_GRACE_DAYS,
  markGuildDeparture,
  purgeDepartedGuilds,
  purgeExpiredRetentionData,
} from '../src/dashboard-api.js';

const calls: { url: string; method: string }[] = [];
beforeEach(() => {
  calls.length = 0;
  process.env.SUPABASE_URL = 'https://db.example';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k';
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET' });
    if (String(url).includes('guild_departures?left_at'))
      return new Response(JSON.stringify([{ guild_id: 'gone' }, { guild_id: 'back' }]));
    if (String(url).includes('audit_history_retention_days=eq.30'))
      return new Response(JSON.stringify([{ guild_id: 'short' }]));
    if (String(url).includes('bot_screening_cases?created_at'))
      return new Response('{"code":"PGRST205"}', { status: 404 });
    return new Response('');
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('bounded retention (audit 3)', () => {
  it('purges expired rows from each bounded table and skips missing tables', async () => {
    const now = Date.parse('2026-12-19T00:00:00.000Z');
    const purged = await purgeExpiredRetentionData(now);
    expect(purged).toEqual([
      'audit_history',
      'tickets_cases',
      'dashboard_change_history',
      'audit_history:30d',
    ]);
    const url = (t: string) => calls.find((c) => c.url.includes('/' + t + '?'))!.url;
    expect(url('audit_history')).toContain('created_at=lt.2026-09-20');
    expect(url('tickets_cases')).toContain('closed_at=lt.2026-09-20');
    expect(url('dashboard_change_history')).toContain('created_at=lt.2026-06-22');
    expect(
      calls.filter((c) => !c.url.includes('guild_settings')).every((c) => c.method === 'DELETE'),
    ).toBe(true);
    const short = calls.find((c) => c.url.includes('audit_history?guild_id=in.(short)'))!;
    expect(short.method).toBe('DELETE');
    expect(short.url).toContain('created_at=lt.2026-11-19');
  });
});

describe('GuildDelete purge (audit 3)', () => {
  it('records the departure time', async () => {
    await markGuildDeparture('g1', 0);
    expect(calls[0].url).toContain('guild_departures?on_conflict=guild_id');
    expect(calls[0].method).toBe('POST');
  });
  it('purges only servers past the grace period that Hexguard has not rejoined', async () => {
    const now = Date.parse('2026-12-19T00:00:00.000Z');
    const purged = await purgeDepartedGuilds((id) => id === 'back', now);
    expect(GUILD_DEPARTURE_GRACE_DAYS).toBe(14);
    expect(calls[0].url).toContain('left_at=lt.2026-12-05');
    expect(purged).toEqual(['gone']);
    expect(calls.some((c) => c.url.includes('guild_departures?guild_id=eq.back'))).toBe(true);
    expect(calls.some((c) => c.url.includes('guild_settings?guild_id=eq.gone'))).toBe(true);
    expect(
      calls.some((c) => c.url.includes('guild_id=eq.back') && !c.url.includes('guild_departures')),
    ).toBe(false);
  });
});
