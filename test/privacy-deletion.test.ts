import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('self-service privacy deletion', () => {
  it('preserves Anti-nuke evidence and pseudonymizes only response/reversion identities and dashboard actors', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const requests: Array<{ url: string; method: string; body: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        requests.push({
          url: String(input),
          method: init?.method ?? 'GET',
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        return new Response('[]', { status: 200 });
      }),
    );

    const { deleteUserData } = await import('../src/dashboard-api.js');
    const result = await deleteUserData('123456789012345678');

    const caseResponse = requests.find((request) =>
      request.url.includes('/antinuke_cases?owner_responded_by='),
    );
    const caseReversion = requests.find((request) =>
      request.url.includes('/antinuke_cases?reverted_by='),
    );
    const history = requests.find((request) =>
      request.url.includes('/dashboard_change_history?actor_id='),
    );
    const ghostPingSettings = requests.find((request) =>
      request.url.includes('/ghost_ping_settings?updated_by='),
    );
    const joinGatePending = requests.find((request) =>
      request.url.includes('/join_gate_pending?user_id='),
    );
    const snapshotSettings = requests.find((request) =>
      request.url.includes('/guild_snapshot_settings?updated_by='),
    );

    const playbookActor = requests.find((request) =>
      request.url.includes('/security_playbooks?actor_id='),
    );
    const playbookTarget = requests.find((request) =>
      request.url.includes('/security_playbooks?target_id='),
    );
    expect(playbookActor).toMatchObject({ method: 'PATCH', body: { actor_id: 'deleted-user' } });
    expect(playbookTarget).toMatchObject({ method: 'PATCH', body: { target_id: 'deleted-user' } });
    expect(caseResponse).toMatchObject({
      method: 'PATCH',
      body: { owner_responded_by: 'deleted-user' },
    });
    expect(caseReversion).toMatchObject({
      method: 'PATCH',
      body: { reverted_by: 'deleted-user' },
    });
    expect(history).toMatchObject({
      method: 'PATCH',
      body: { actor_id: 'deleted-user', actor_username: null },
    });
    expect(ghostPingSettings).toMatchObject({
      method: 'PATCH',
      body: { updated_by: 'deleted-user' },
    });
    expect(joinGatePending).toMatchObject({ method: 'DELETE' });
    expect(snapshotSettings).toMatchObject({
      method: 'PATCH',
      body: { updated_by: 'deleted-user' },
    });
    expect(
      requests.some(
        (request) =>
          request.method === 'DELETE' &&
          (request.url.includes('/antinuke_cases?') ||
            request.url.includes('/dashboard_change_history?')),
      ),
    ).toBe(false);
    expect(requests.some((request) => request.url.includes('executor_id.eq.'))).toBe(false);
    expect(requests.some((request) => request.url.includes('target_id.eq.'))).toBe(false);
    expect(result.completed).toContain('security_playbooks actor reference');
    expect(result.completed).toContain('security_playbooks target reference');
    expect(result.completed).toContain('antinuke_cases owner response reference');
    expect(result.completed).toContain('antinuke_cases reversion reference');
    expect(result.completed).toContain('dashboard_change_history actor reference');
    expect(result.completed).toContain('guild_snapshot_settings editor reference');
    expect(result.completed).toContain('community_early_supporters');
    expect(
      requests.some(
        (request) =>
          request.method === 'DELETE' &&
          request.url.includes('/community_early_supporters?user_id=eq.123456789012345678'),
      ),
    ).toBe(true);
  });
});

describe('Anti-nuke case retention', () => {
  it('uses a strict 90-day cutoff for scheduled evidence cleanup', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const requests: Array<{ url: string; method: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        requests.push({ url: String(input), method: init?.method ?? 'GET' });
        return new Response(null, { status: 204 });
      }),
    );

    const { ANTINUKE_CASE_RETENTION_DAYS, deleteExpiredAntiNukeCases } =
      await import('../src/dashboard-api.js');
    const now = new Date('2026-12-20T12:00:00.000Z');
    const cutoff = await deleteExpiredAntiNukeCases(now);

    expect(ANTINUKE_CASE_RETENTION_DAYS).toBe(90);
    expect(cutoff).toBe('2026-09-21T12:00:00.000Z');
    expect(requests).toHaveLength(2);
    expect(requests[0]?.method).toBe('DELETE');
    expect(requests[0]?.url).toContain('antinuke_cases?created_at=lt.');
    expect(decodeURIComponent(requests[0]?.url ?? '')).toContain(cutoff);
    expect(requests[1]?.method).toBe('DELETE');
    expect(requests[1]?.url).toContain('raid_events?created_at=lt.');
    expect(decodeURIComponent(requests[1]?.url ?? '')).toContain(cutoff);
  });
});

describe('server self-service privacy deletion', () => {
  it('removes Join Gate and AutoMod settings for the selected server', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const requests: Array<{ url: string; method: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        requests.push({ url: String(input), method: init?.method ?? 'GET' });
        return new Response(null, { status: 204 });
      }),
    );

    const { deleteGuildData } = await import('../src/dashboard-api.js');
    await deleteGuildData('guild-123');

    for (const table of [
      'guild_temp_modes',
      'honeypot_settings',
      'approved_invites',
      'join_gate_settings',
      'join_gate_pending',
      'automod_phishing_settings',
      'guild_snapshots',
      'guild_snapshot_settings',
      'premium_guilds',
    ]) {
      expect(
        requests.some(
          (request) =>
            request.method === 'DELETE' &&
            request.url.includes('/' + table + '?guild_id=eq.guild-123'),
        ),
      ).toBe(true);
    }
  });
});
