import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordRaidEvent } from '../src/raid-store.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Raid event personal-data storage', () => {
  it('moves memberId out of event details into the erasable member_id column', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const requests: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : {},
      });
      return new Response(null, { status: 204 });
    }));

    await recordRaidEvent(
      'guild-1',
      'raid.new_account',
      { memberId: '123456789012345678', accountAgeDays: 2, action: 'alert_only' },
      '987654321098765432',
    );

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      url: 'https://supabase.example/rest/v1/raid_events',
      method: 'POST',
      body: {
        guild_id: 'guild-1',
        event_type: 'raid.new_account',
        tactic: 'new-account-risk',
        details: { accountAgeDays: 2, action: 'alert_only' },
        member_id: '123456789012345678',
        actor_id: '987654321098765432',
      },
    });
    expect(JSON.stringify(requests[0]?.body.details)).not.toContain('123456789012345678');
  });
});
