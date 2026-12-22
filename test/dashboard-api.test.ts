import { Client } from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeSnapshot } from '../src/snapshot-codec.js';
import {
  DASHBOARD_SECURITY,
  deleteUserData,
  deleteGuildData,
  deleteExpiredAntiNukeCases,
  getGhostPingSettings,
  saveGhostPingSettings,
  saveDmAiConsent,
  allowedTurnstileOrigin,
  isMissingDashboardChangeHistoryTableError,
  startDashboardServer,
  listGuildSnapshots,
  getGuildSnapshot,
  validateTicketDashboardSettings,
} from '../src/dashboard-api.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe('Turnstile CORS origin policy', () => {
  it('allows localhost only outside production and keeps the hosted origins available', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(allowedTurnstileOrigin('https://hexdrifter0.github.io')).toBe(true);
    expect(allowedTurnstileOrigin('https://hexguard.pages.dev')).toBe(true);
    expect(allowedTurnstileOrigin('http://localhost:3000')).toBe(false);

    vi.stubEnv('NODE_ENV', 'development');
    expect(allowedTurnstileOrigin('http://localhost:3000')).toBe(true);
    expect(allowedTurnstileOrigin('https://localhost:3000')).toBe(false);
    expect(allowedTurnstileOrigin('http://attacker.example')).toBe(false);
  });
});

describe('dashboard session security', () => {
  it('uses a same-origin HttpOnly Secure Lax cookie', () => {
    expect(DASHBOARD_SECURITY.sessionCookie).toContain('HttpOnly');
    expect(DASHBOARD_SECURITY.sessionCookie).toContain('Secure');
    expect(DASHBOARD_SECURITY.sessionCookie).toContain('SameSite=Lax');
    expect(DASHBOARD_SECURITY.sameOrigin).toBe(true);
  });
  it('requests only the minimum Discord OAuth scopes', () => {
    expect(DASHBOARD_SECURITY.oauthScopes).toEqual(['identify', 'guilds']);
  });
});
describe('dashboard change history availability', () => {
  it('recognizes a missing or unexposed Supabase table without masking unrelated failures', () => {
    expect(
      isMissingDashboardChangeHistoryTableError(
        new Error('Supabase request failed (404): not found'),
      ),
    ).toBe(true);
    expect(
      isMissingDashboardChangeHistoryTableError(
        new Error('PGRST205: Could not find the table in the schema cache'),
      ),
    ).toBe(true);
    expect(
      isMissingDashboardChangeHistoryTableError(
        new Error('Supabase request failed (500): internal error'),
      ),
    ).toBe(false);
  });
});

describe('dashboard API error responses', () => {
  it('returns a generic 500 when Supabase fails and keeps its response detail out of the client response', async () => {
    const realFetch = globalThis.fetch;
    const client = new Client({ intents: [] });
    client.guilds.cache.set('123', {} as never);
    vi.stubEnv('SESSION_SECRET', 'test-session-secret');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'test-turnstile-secret');
    vi.stubEnv('CLIENT_ID', 'test-client');
    vi.stubEnv('DISCORD_CLIENT_SECRET', 'test-discord-secret');
    vi.stubEnv('OAUTH_REDIRECT_URI', 'https://dashboard.example/auth/discord/callback');
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const internalDetail = 'SUPABASE_INTERNAL_SCHEMA_AND_QUERY_DETAILS';
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/turnstile/v0/siteverify')) {
          return new Response(JSON.stringify({ success: true, hostname: 'hexguard.pages.dev' }), { status: 200 });
        }
        if (url.endsWith('/oauth2/token')) {
          return new Response(JSON.stringify({ access_token: 'test-access-token' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/users/@me')) {
          return new Response(JSON.stringify({ id: 'user-1', username: 'Tester', avatar: null }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/users/@me/guilds')) {
          return new Response(
            JSON.stringify([
              {
                id: '123',
                name: 'Test server',
                icon: null,
                permissions: '32',
              },
            ]),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            },
          );
        }
        if (url.startsWith('https://supabase.example/')) {
          return new Response(internalDetail, { status: 500 });
        }
        return realFetch(input, init);
      }),
    );
    vi.resetModules();
    const { startDashboardServer: startTestDashboardServer } =
      await import('../src/dashboard-api.js');
    const server = startTestDashboardServer(client, 0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Dashboard server did not bind a TCP port');
    const baseUrl = 'http://127.0.0.1:' + address.port;
    try {
      const challenge = await realFetch(baseUrl + '/auth/turnstile', {
        method: 'POST', headers: { Origin: 'https://hexguard.pages.dev', 'Content-Type': 'text/plain' },
        body: JSON.stringify({ token: 'test-turnstile-token' }),
      });
      const challengeBody = (await challenge.json()) as { ticket: string };
      const login = await realFetch(baseUrl + '/auth/discord?turnstile_ticket=' + challengeBody.ticket, { redirect: 'manual' });
      const stateCookie = login.headers
        .get('set-cookie')
        ?.match(/hexguard_oauth_state=[^;,]+/)?.[0];
      const authorizationUrl = new URL(login.headers.get('location') ?? '');
      const callback = await realFetch(
        baseUrl +
          '/auth/discord/callback?code=test-code&state=' +
          authorizationUrl.searchParams.get('state'),
        { headers: { Cookie: stateCookie ?? '' }, redirect: 'manual' },
      );
      const sessionCookie = callback.headers
        .get('set-cookie')
        ?.match(/hexguard_session=[^;,]+/)?.[0];
      const response = await realFetch(baseUrl + '/api/guilds/123', {
        headers: { Cookie: sessionCookie ?? '' },
      });
      const body = (await response.json()) as { error: string };
      expect(response.status).toBe(500);
      expect(body.error).toBe('Internal server error');
      expect(JSON.stringify(body)).not.toContain(internalDetail);
      expect(errorLog).toHaveBeenCalledWith(
        'Dashboard API error:',
        expect.objectContaining({ message: expect.stringContaining(internalDetail) }),
      );
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      client.destroy();
    }
  });
});
describe('dashboard ticket management', () => {
  it('enforces server permission and CSRF, validates roles/channels/cooldowns, and persists existing ticket tables', async () => {
    const realFetch = globalThis.fetch;
    const client = new Client({ intents: [] });
    const roleId = '222222222222222222';
    const channelId = '333333333333333333';
    const guild = {
      id: '123',
      roles: {
        cache: new Map([[roleId, { id: roleId, name: 'Ticket staff', managed: false }]]),
      },
      channels: {
        cache: new Map([[channelId, { id: channelId, name: 'tickets', type: 0 }]]),
      },
    };
    client.guilds.cache.set('123', guild as never);
    vi.stubEnv('SESSION_SECRET', 'test-session-secret');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'test-turnstile-secret');
    vi.stubEnv('CLIENT_ID', 'test-client');
    vi.stubEnv('DISCORD_CLIENT_SECRET', 'test-discord-secret');
    vi.stubEnv('OAUTH_REDIRECT_URI', 'https://dashboard.example/auth/discord/callback');
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    let discordPermissions = '32';
    const databaseWrites: Array<{ url: string; method: string; body: unknown }> = [];
    const savedDepartments = new Map<string, Record<string, unknown>>([
      ['report', { status: 'open', status_message_id: '444444444444444444' }],
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/turnstile/v0/siteverify')) {
          return new Response(JSON.stringify({ success: true, hostname: 'hexguard.pages.dev' }), { status: 200 });
        }
        if (url.endsWith('/oauth2/token')) {
          return new Response(JSON.stringify({ access_token: 'test-access-token' }), {
            status: 200,
          });
        }
        if (url.endsWith('/users/@me')) {
          return new Response(JSON.stringify({ id: 'user-1', username: 'Tester', avatar: null }), {
            status: 200,
          });
        }
        if (url.endsWith('/users/@me/guilds')) {
          return new Response(
            JSON.stringify([
              { id: '123', name: 'Test server', icon: null, permissions: discordPermissions },
            ]),
            { status: 200 },
          );
        }
        if (url.startsWith('https://supabase.example/')) {
          const method = init?.method ?? 'GET';
          if (method !== 'GET') {
            const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
            databaseWrites.push({ url, method, body });
            if (url.includes('/tickets_departments?') && method === 'POST' && body) {
              const key = String((body as { department_key: string }).department_key);
              savedDepartments.set(key, { ...(savedDepartments.get(key) ?? {}), ...body });
            }
          }
          return new Response('[]', { status: 200 });
        }
        return realFetch(input, init);
      }),
    );
    vi.resetModules();
    const { startDashboardServer: startTestDashboardServer } =
      await import('../src/dashboard-api.js');
    const server = startTestDashboardServer(client, 0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Dashboard server did not bind a TCP port');
    const baseUrl = 'http://127.0.0.1:' + address.port;
    const login = async () => {
      const challenge = await realFetch(baseUrl + '/auth/turnstile', {
        method: 'POST', headers: { Origin: 'https://hexguard.pages.dev', 'Content-Type': 'text/plain' },
        body: JSON.stringify({ token: 'test-turnstile-token' }),
      });
      const challengeBody = (await challenge.json()) as { ticket: string };
      const authorization = await realFetch(baseUrl + '/auth/discord?turnstile_ticket=' + challengeBody.ticket, { redirect: 'manual' });
      const stateCookie = authorization.headers
        .get('set-cookie')
        ?.match(/hexguard_oauth_state=[^;,]+/)?.[0];
      const state = new URL(authorization.headers.get('location') ?? '').searchParams.get('state');
      const callback = await realFetch(
        baseUrl + '/auth/discord/callback?code=test-code&state=' + state,
        { headers: { Cookie: stateCookie ?? '' }, redirect: 'manual' },
      );
      const cookie = callback.headers.get('set-cookie')?.match(/hexguard_session=[^;,]+/)?.[0];
      return cookie ?? '';
    };
    try {
      const sessionCookie = await login();
      const meResponse = await realFetch(baseUrl + '/api/me', {
        headers: { Cookie: sessionCookie },
      });
      const me = (await meResponse.json()) as { csrfToken: string };
      const endpoint = baseUrl + '/api/guilds/123/tickets';
      const basePayload = {
        staffRoleIds: [roleId],
        cooldowns: { appeal: 3600, report: 600, support: 0 },
        departments: {
          appeal: { enabled: true, channelId },
          report: { enabled: false, channelId: null },
          support: { enabled: true, channelId },
        },
      };
      const request = (payload: unknown, csrf = me.csrfToken, acceptLanguage = 'en-US') =>
        realFetch(endpoint, {
          method: 'PATCH',
          headers: {
            Cookie: sessionCookie,
            'Content-Type': 'application/json',
            'Accept-Language': acceptLanguage,
            ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
          },
          body: JSON.stringify(payload),
        });

      const csrfFailure = await request(basePayload, '');
      expect(csrfFailure.status).toBe(403);
      expect(databaseWrites).toHaveLength(0);

      const invalidRole = await request({ ...basePayload, staffRoleIds: ['444444444444444444'] });
      expect(invalidRole.status).toBe(400);

      const invalidChannel = await request({
        ...basePayload,
        departments: {
          ...basePayload.departments,
          appeal: { enabled: true, channelId: '555555555555555555' },
        },
      });
      expect(invalidChannel.status).toBe(400);

      const invalidCooldown = await request(
        { ...basePayload, cooldowns: { ...basePayload.cooldowns, report: 2_592_001 } },
        me.csrfToken,
        'es-ES,es;q=0.9',
      );
      expect(invalidCooldown.status).toBe(400);
      expect((await invalidCooldown.json()).error).toContain('segundos enteros');
      expect(databaseWrites).toHaveLength(0);

      const saved = await request(basePayload);
      expect(saved.status).toBe(200);
      expect(databaseWrites.filter((write) => write.method === 'POST')).toHaveLength(5);
      expect(databaseWrites.some((write) => write.url.includes('/tickets_settings?'))).toBe(true);
      const departmentWrites = databaseWrites.filter((write) =>
        write.url.includes('/tickets_departments?'),
      );
      expect(departmentWrites).toHaveLength(3);
      expect(
        departmentWrites.map((write) => (write.body as { department_key: string }).department_key),
      ).toEqual(['appeal', 'report', 'support']);
      expect(departmentWrites[1]?.body).toMatchObject({ enabled: false, panel_channel_id: null });
      expect(departmentWrites.every((write) => write.method === 'POST')).toBe(true);
      expect(databaseWrites.some((write) => write.method === 'DELETE')).toBe(false);
      expect(savedDepartments.get('report')).toMatchObject({
        enabled: false, panel_channel_id: null, status: 'open', status_message_id: '444444444444444444',
      });

      discordPermissions = '0';
      const unauthorizedCookie = await login();
      const unauthorized = await realFetch(endpoint, { headers: { Cookie: unauthorizedCookie } });
      expect(unauthorized.status).toBe(403);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      client.destroy();
    }
  });

  it('rejects more than five staff roles and cooldowns outside the supported range', () => {
    const roleIds = Array.from({ length: 6 }, (_, index) => String(200000000000000000 + index));
    const roles = new Map(roleIds.map((id) => [id, { id, managed: false }]));
    const guild = {
      id: '123',
      roles: { cache: roles },
      channels: { cache: new Map([['333333333333333333', { id: '333333333333333333', type: 0 }]]) },
    } as never;
    const value = {
      staffRoleIds: roleIds,
      cooldowns: { appeal: 0, report: 0, support: 0 },
      departments: {
        appeal: { enabled: true, channelId: '333333333333333333' },
        report: { enabled: false, channelId: '333333333333333333' },
        support: { enabled: false, channelId: '333333333333333333' },
      },
    };
    expect(validateTicketDashboardSettings(value, guild)).toMatchObject({
      error: expect.any(String),
    });
  });
});

describe('server data deletion', () => {
  it('requires Manage Server, a same-origin request, CSRF and the exact server name; deletes only guild-scoped tables and tolerates missing tables', async () => {
    const realFetch = globalThis.fetch;
    const client = new Client({ intents: [] });
    const guildId = '123';
    client.guilds.cache.set(guildId, { id: guildId, name: 'Test server', ownerId: 'user-1' } as never);
    vi.stubEnv('SESSION_SECRET', 'test-session-secret');
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'test-turnstile-secret');
    vi.stubEnv('CLIENT_ID', 'test-client');
    vi.stubEnv('DISCORD_CLIENT_SECRET', 'test-discord-secret');
    vi.stubEnv('OAUTH_REDIRECT_URI', 'https://dashboard.example/auth/discord/callback');
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    let discordPermissions = '32';
    const deletes: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/turnstile/v0/siteverify'))
          return new Response(JSON.stringify({ success: true, hostname: 'hexguard.pages.dev' }), { status: 200 });
        if (url.endsWith('/oauth2/token'))
          return new Response(JSON.stringify({ access_token: 'test-access-token' }), { status: 200 });
        if (url.endsWith('/users/@me'))
          return new Response(JSON.stringify({ id: 'user-1', username: 'Tester', avatar: null }), { status: 200 });
        if (url.endsWith('/users/@me/guilds'))
          return new Response(JSON.stringify([
            { id: guildId, name: 'Test server', icon: null, permissions: discordPermissions },
          ]), { status: 200 });
        if (url.startsWith('https://supabase.example/')) {
          if (init?.method === 'DELETE') {
            deletes.push(url);
            if (url.includes('/antinuke_trusted_users?') || url.includes('/antinuke_settings?') || url.includes('/dashboard_change_history?'))
              return new Response(JSON.stringify({ code: 'PGRST205', message: 'table missing from schema cache' }), { status: 404 });
            return new Response(null, { status: 204 });
          }
          return new Response('[]', { status: 200 });
        }
        return realFetch(input, init);
      }),
    );
    vi.resetModules();
    const { startDashboardServer: startTestDashboardServer } = await import('../src/dashboard-api.js');
    const server = startTestDashboardServer(client, 0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Dashboard server did not bind a TCP port');
    const baseUrl = 'http://127.0.0.1:' + address.port;
    const origin = 'https://127.0.0.1:' + address.port;
    const login = async () => {
      const challenge = await realFetch(baseUrl + '/auth/turnstile', {
        method: 'POST',
        headers: { Origin: 'https://hexguard.pages.dev', 'Content-Type': 'text/plain' },
        body: JSON.stringify({ token: 'test-turnstile-token' }),
      });
      const challengeBody = (await challenge.json()) as { ticket: string };
      const authorization = await realFetch(
        baseUrl + '/auth/discord?turnstile_ticket=' + challengeBody.ticket,
        { redirect: 'manual' },
      );
      const stateCookie = authorization.headers.get('set-cookie')?.match(/hexguard_oauth_state=[^;,]+/)?.[0];
      const state = new URL(authorization.headers.get('location') ?? '').searchParams.get('state');
      const callback = await realFetch(
        baseUrl + '/auth/discord/callback?code=test-code&state=' + state,
        { headers: { Cookie: stateCookie ?? '' }, redirect: 'manual' },
      );
      return callback.headers.get('set-cookie')?.match(/hexguard_session=[^;,]+/)?.[0] ?? '';
    };
    try {
      const cookie = await login();
      const meResponse = await realFetch(baseUrl + '/api/me', { headers: { Cookie: cookie } });
      const me = (await meResponse.json()) as { csrfToken: string };
      const endpoint = baseUrl + '/api/guilds/' + guildId + '/data';
      const request = (headers: Record<string, string>, confirmation = 'Test server') =>
        realFetch(endpoint, {
          method: 'DELETE',
          headers: { Cookie: cookie, 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ confirmation }),
        });

      const missingCsrf = await request({ Origin: origin });
      expect(missingCsrf.status).toBe(403);
      const missingOrigin = await request({ 'X-CSRF-Token': me.csrfToken });
      expect(missingOrigin.status).toBe(403);
      const wrongOrigin = await request({ Origin: 'https://attacker.example', 'X-CSRF-Token': me.csrfToken });
      expect(wrongOrigin.status).toBe(403);
      const wrongName = await request({ Origin: origin, 'X-CSRF-Token': me.csrfToken }, 'Test Server');
      expect(wrongName.status).toBe(400);
      expect(deletes).toHaveLength(0);

      const deleted = await request({ Origin: origin, 'X-CSRF-Token': me.csrfToken });
      expect(deleted.status).toBe(200);
      const body = (await deleted.json()) as { deletedTables: string[]; skippedTables: string[] };
      expect(body.deletedTables).toEqual([
        'ban_evasion_signals', 'ban_evasion_settings', 'restore_delegates',
        'ghost_ping_settings', 'antinuke_counter_samples', 'antinuke_trusted_roles', 'raid_settings', 'raid_lockdowns', 'raid_events',
        'guild_security_presets', 'bot_screening_settings', 'bot_screening_cases', 'security_playbooks', 'antinuke_cases',
        'guild_temp_modes', 'honeypot_settings', 'approved_invites', 'founding_guilds',
        'premium_guilds',
      'mod_cases',
      'mod_roles', 'mod_settings', 'join_gate_settings', 'join_gate_pending', 'automod_phishing_settings',
        'guild_snapshots',
        'guild_snapshot_settings',
        'tickets_cases', 'tickets_departments', 'tickets_settings',
        'audit_history', 'guild_settings',
        'guild_departures', // last, so a purge that fails halfway is retried
      ]);
      expect(body.skippedTables).toEqual([
        'antinuke_trusted_users', 'antinuke_settings', 'dashboard_change_history',
      ]);
      expect(deletes).toHaveLength(36);
      expect(deletes.every((url) => url.includes('guild_id=eq.123'))).toBe(true);
      expect(deletes.some((url) => url.includes('dm_ai_usage'))).toBe(false);
      expect(deletes.some((url) => url.includes('tickets_transcripts'))).toBe(false);

      discordPermissions = '0';
      const unauthorizedCookie = await login();
      const unauthorized = await realFetch(endpoint, {
        method: 'DELETE',
        headers: { Cookie: unauthorizedCookie, Origin: origin, 'X-CSRF-Token': me.csrfToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmation: 'Test server' }),
      });
      expect(unauthorized.status).toBe(403);
      expect(deletes).toHaveLength(36);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      client.destroy();
    }
  });
});

describe('personal data deletion', () => {
  it('deletes eligible user-linked records and pseudonymizes retained security/audit references', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
      });
      return new Response(null, { status: 204 });
    }));

    const result = await deleteUserData('123456789012345678');
    expect(result.skipped).toEqual([]);
    expect(calls).toHaveLength(27);
    expect(calls.some(call => call.url.includes('/community_early_supporters?user_id=eq.123456789012345678') && call.method === 'DELETE')).toBe(true);
    expect(calls.find(call => call.url.includes('/mod_cases?moderator_id=eq.123456789012345678'))).toMatchObject({ method: 'PATCH', body: { moderator_id: 'deleted-user' } });
    expect(calls.some(call => call.url.includes('/dm_ai_usage?user_id=eq.123456789012345678') && call.method === 'DELETE')).toBe(true);
    expect(calls.some(call => call.url.includes('/dm_ai_consents?user_id=eq.123456789012345678') && call.method === 'DELETE')).toBe(true);
    expect(calls.some(call => call.url.includes('/tickets_cases?user_id=eq.123456789012345678') && call.method === 'DELETE')).toBe(true);
    expect(calls.some(call => call.url.includes('/join_gate_pending?user_id=eq.123456789012345678') && call.method === 'DELETE')).toBe(true);
    expect(calls.some(call => call.url.includes('/antinuke_trusted_users?user_id=eq.123456789012345678') && call.method === 'DELETE')).toBe(true);
    expect(calls.find(call => call.url.includes('/antinuke_cases?owner_responded_by=eq.123456789012345678'))).toMatchObject({
      method: 'PATCH',
      body: { owner_responded_by: 'deleted-user' },
    });
    expect(calls.find(call => call.url.includes('/antinuke_cases?reverted_by=eq.123456789012345678'))).toMatchObject({
      method: 'PATCH',
      body: { reverted_by: 'deleted-user' },
    });
    expect(calls.find(call => call.url.includes('/guild_security_presets?updated_by=eq.123456789012345678'))).toMatchObject({
      method: 'PATCH',
      body: { updated_by: 'deleted-user' },
    });
    expect(calls.find(call => call.url.includes('/dashboard_change_history?actor_id=eq.123456789012345678'))).toMatchObject({
      method: 'PATCH',
      body: { actor_id: 'deleted-user', actor_username: null },
    });
    expect(calls.find(call => call.url.includes('/raid_events?member_id=eq.123456789012345678'))).toMatchObject({
      method: 'PATCH',
      body: { member_id: 'deleted-user' },
    });
    expect(calls.find(call => call.url.includes('/raid_events?actor_id=eq.123456789012345678'))).toMatchObject({
      method: 'PATCH',
      body: { actor_id: 'deleted-user' },
    });
    expect(calls.find(call => call.url.includes('/bot_screening_cases?added_by=eq.123456789012345678'))).toMatchObject({
      method: 'PATCH',
      body: { added_by: 'deleted-user' },
    });
    expect(calls.find(call => call.url.includes('/bot_screening_cases?bot_id=eq.123456789012345678'))).toMatchObject({
      method: 'PATCH',
      body: { bot_id: 'deleted-user' },
    });
    expect(calls.find(call => call.url.includes('/bot_screening_settings?updated_by=eq.123456789012345678'))).toMatchObject({
      method: 'PATCH',
      body: { updated_by: 'deleted-user' },
    });
    expect(calls.some(call => call.method === 'DELETE' && call.url.includes('/antinuke_cases?'))).toBe(false);
    expect(calls.some(call => call.method === 'DELETE' && call.url.includes('/dashboard_change_history?'))).toBe(false);
    expect(calls.find(call => call.url.includes('/guild_settings?updated_by=eq.123456789012345678'))?.body).toEqual({ updated_by: 'deleted-user' });
    expect(calls.find(call => call.url.includes('/antinuke_settings?updated_by=eq.123456789012345678'))?.body).toEqual({ updated_by: null });
    expect(calls.some(call => call.url.includes('/audit_history?'))).toBe(false);
  });
});

describe('DM assistant consent records', () => {
  it('stores the adult confirmation, consent timestamp and policy version using the service-role table', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const requests: Array<{ url: string; method: string; headers: Headers; body: Record<string, unknown> }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({
        url: String(input),
        method: init?.method ?? 'GET',
        headers: new Headers(init?.headers),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : {},
      });
      return new Response(null, { status: 204 });
    }));
    await saveDmAiConsent('123456789012345678', '1.1');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toContain('/dm_ai_consents');
    expect(requests[0]?.method).toBe('POST');
    expect(requests[0]?.headers.get('Prefer')).toContain('resolution=merge-duplicates');
    expect(requests[0]?.body).toMatchObject({
      user_id: '123456789012345678',
      policy_version: '1.1',
    });
    expect(typeof requests[0]?.body.adult_confirmed_at).toBe('string');
    expect(typeof requests[0]?.body.consented_at).toBe('string');
  });

  it('checks and revokes consent by Discord user ID', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const requests: Array<{ url: string; method: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      requests.push({ url: String(input), method: init?.method ?? 'GET' });
      const method = init?.method ?? 'GET';
      return new Response(
        method === 'GET' ? '[{"user_id":"123456789012345678"}]' : null,
        { status: method === 'DELETE' ? 204 : 200 },
      );
    }));
    const { hasDmAiConsent: hasConsent, revokeDmAiConsent: revokeConsent } =
      await import('../src/dashboard-api.js');
    expect(await hasConsent('123456789012345678')).toBe(true);
    await revokeConsent('123456789012345678');
    expect(requests[0]?.url).toContain('/dm_ai_consents?user_id=eq.123456789012345678');
    expect(requests[1]?.method).toBe('DELETE');
  });
});

describe('Raid event retention', () => {
  it('purges Raid events older than 90 days in the same retention pass as Anti-nuke cases', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const calls: Array<{ url: string; method: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET' });
      return new Response(null, { status: 204 });
    }));
    const now = new Date('2026-12-17T12:00:00.000Z');
    const cutoff = '2026-09-18T12:00:00.000Z';
    await expect(deleteExpiredAntiNukeCases(now)).resolves.toBe(cutoff);
    expect(calls).toEqual([
      { url: 'https://supabase.example/rest/v1/antinuke_cases?created_at=lt.' + encodeURIComponent(cutoff), method: 'DELETE' },
      { url: 'https://supabase.example/rest/v1/raid_events?created_at=lt.' + encodeURIComponent(cutoff), method: 'DELETE' },
    ]);
  });
});


describe('Ghost Ping settings persistence', () => {
  it('upserts only the server opt-in configuration using the service-role API', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const requests: Array<{
      url: string;
      method: string;
      headers: Headers;
      body: Record<string, unknown>;
    }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        requests.push({
          url: String(input),
          method: init?.method ?? 'GET',
          headers: new Headers(init?.headers),
          body: init?.body ? JSON.parse(String(init.body)) : {},
        });
        return new Response(null, { status: 204 });
      }),
    );

    await saveGhostPingSettings('guild-1', true, 'channel-1', 'admin-1');

    const request = requests[0]!;
    expect(request.url).toBe(
      'https://supabase.example/rest/v1/ghost_ping_settings?on_conflict=guild_id',
    );
    expect(request.method).toBe('POST');
    expect(request.headers.get('Prefer')).toBe('resolution=merge-duplicates,return=minimal');
    expect(request.headers.get('Authorization')).toBe('Bearer test-service-role-key');
    expect(request.body).toMatchObject({
      guild_id: 'guild-1',
      enabled: true,
      log_channel_id: 'channel-1',
      updated_by: 'admin-1',
    });
    expect(request.body).not.toHaveProperty('message_id');
    expect(request!.body).not.toHaveProperty('mention_ids');
    expect(typeof request!.body.updated_at).toBe('string');
  });

  it('loads only enabled settings for startup restoration', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const row = {
      guild_id: 'guild-1',
      enabled: true,
      log_channel_id: 'channel-1',
      updated_by: 'admin-1',
      updated_at: '2026-12-17T12:00:00.000Z',
    };
    const fetchMock = vi.fn(async (_input: string | URL | Request) =>
      new Response(JSON.stringify([row]), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(getGhostPingSettings()).resolves.toEqual([row]);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      '/ghost_ping_settings?enabled=eq.true&select=guild_id,enabled,log_channel_id,updated_by,updated_at',
    );
  });

  it('includes persisted playbook snapshots in server-data deletion', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        urls.push(String(input));
        return new Response(null, { status: 204 });
      }),
    );

    const result = await deleteGuildData('guild-1');

    expect(urls).toContain(
      'https://supabase.example/rest/v1/security_playbooks?guild_id=eq.guild-1',
    );
    expect(result.deletedTables).toContain('security_playbooks');
  });
});

describe('compressed snapshot reads', () => {
  it('lists metadata only and decodes individual snapshot reads', async () => {
    const snapshot = {
      schema_version: 1,
      roles: [{ id: 'role-1', name: 'Moderator' }],
      channels: [],
      settings: {},
    };
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const requests: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        requests.push(url);
        const row = {
          id: '11111111-1111-4111-8111-111111111111',
          created_at: '2026-12-19T12:00:00.000Z',
          byte_size: 123,
          snapshot: encodeSnapshot({ ...snapshot, origin: 'incident' }),
          origin: 'incident',
        };
        const body = url.includes('&select=id,created_at,byte_size,snapshot')
          ? [{ ...row, snapshot: row.snapshot }]
          : [{ id: row.id, created_at: row.created_at, byte_size: row.byte_size, origin: row.origin }];
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );

    const rows = await listGuildSnapshots('123');
    expect(rows).toEqual([
      {
        id: '11111111-1111-4111-8111-111111111111',
        created_at: '2026-12-19T12:00:00.000Z',
        byte_size: 123,
        origin: 'incident',
      },
    ]);
    expect(requests[0]).toContain(
      '&select=id,created_at,byte_size,origin:snapshot->>origin&order=created_at.desc&limit=100',
    );
    expect(requests[0]).not.toContain('&select=id,created_at,byte_size,snapshot');

    const record = await getGuildSnapshot('123', '11111111-1111-4111-8111-111111111111');
    expect(record?.snapshot).toEqual({ ...snapshot, origin: 'incident' });
    expect(requests[1]).toContain('&select=id,created_at,byte_size,snapshot&limit=1');
  });
});
