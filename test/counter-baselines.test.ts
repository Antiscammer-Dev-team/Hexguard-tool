import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  COUNTER_BASELINE_BUCKET_SECONDS,
  getCounterBaselineSuggestions,
  getSuggestedCounterThreshold,
  recordCounterBaselineEvent,
} from '../src/counter-baselines.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Anti-nuke counter baseline sampling', () => {
  it('buckets aggregate event counts into one-minute windows without user identifiers', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    let requestUrl = '';
    let requestBody: Record<string, unknown> = {};
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      requestUrl = String(input);
      requestBody = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      return new Response(null, { status: 204 });
    }));

    const now = Date.UTC(2026, 11, 17, 12, 34, 56, 789);
    await expect(recordCounterBaselineEvent('guild-1', 'channel-delete', now)).resolves.toBe(true);

    expect(requestUrl).toBe('https://supabase.example/rest/v1/rpc/record_antinuke_counter_sample');
    expect(requestBody).toEqual({
      p_guild_id: 'guild-1',
      p_event_kind: 'channel-delete',
      p_bucket_start: new Date(Math.floor(now / 60_000) * 60_000).toISOString(),
    });
    expect(Object.keys(requestBody)).not.toContain('executor_id');
    expect(Object.keys(requestBody)).not.toContain('target_id');
    expect(COUNTER_BASELINE_BUCKET_SECONDS).toBe(60);
  });

  it('uses a rolling average and deviation, scaled to the configured alert window', () => {
    expect(getSuggestedCounterThreshold(4, 1, 60)).toBe(6);
    expect(getSuggestedCounterThreshold(4, 1, 120)).toBe(11);
    expect(getSuggestedCounterThreshold(1000, 500, 3600)).toBe(100);
    expect(getSuggestedCounterThreshold(0, 0, 60)).toBe(2);
  });

  it('returns advisory suggestions only when enough active-minute samples exist', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify([
        {
          event_kind: 'channel-delete',
          sample_buckets: 25,
          average_events_per_minute: 2.4,
          stddev_events_per_minute: 0.5,
        },
        {
          event_kind: 'role-delete',
          sample_buckets: 19,
          average_events_per_minute: 2,
          stddev_events_per_minute: 0.2,
        },
        {
          event_kind: 'bot-add',
          sample_buckets: 40,
          average_events_per_minute: 3,
          stddev_events_per_minute: 1,
        },
      ]), { status: 200 }),
    ));

    const suggestions = await getCounterBaselineSuggestions('guild-1', 60, Date.UTC(2026, 11, 17));

    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]).toMatchObject({
      eventKind: 'channel-delete',
      sampleBuckets: 25,
      averageEventsPerMinute: 2.4,
      suggestedThreshold: 4,
    });
  });
});
