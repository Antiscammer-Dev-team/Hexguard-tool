import { Client } from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DASHBOARD_SECURITY,
  isMissingDashboardChangeHistoryTableError,
  startDashboardServer,
} from '../src/dashboard-api.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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
      const login = await realFetch(baseUrl + '/auth/discord', { redirect: 'manual' });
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
