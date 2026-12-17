import { Client } from 'discord.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FixAction } from '../src/fix.js';
import { isFixActionModuleEnabled } from '../src/fix-modules.js';

const mocks = vi.hoisted(() => ({
  collect: vi.fn(),
  buildFixActions: vi.fn(),
  applyFixAction: vi.fn(),
  getFixLogChannel: vi.fn(),
  undoFixAction: vi.fn(),
}));
vi.mock('../src/collect.js', () => ({ collect: mocks.collect }));
vi.mock('../src/fix.js', () => ({ buildFixActions: mocks.buildFixActions }));
vi.mock('../src/fix-executor.js', () => ({
  applyFixAction: mocks.applyFixAction,
  undoFixAction: mocks.undoFixAction,
  getFixLogChannel: mocks.getFixLogChannel,
  guildGrantable: () => null,
  withoutEmptyRoleFixes: <T>(actions: T[]) => actions,
}));

const settingAction: FixAction = {
  id: 'explicit-filter',
  kind: 'guild-setting',
  setting: 'explicitContentFilter',
  before: 0,
  after: 2,
  title: 'Raise filter',
  description: 'Raise the filter.',
};
const roleAction: FixAction = {
  id: 'role-everyone',
  kind: 'role-permissions',
  roleId: 'everyone',
  roleName: '@everyone',
  permissions: ['Administrator'],
  requiresDoubleConfirmation: true,
  title: 'Remove Administrator',
  description: 'Remove Administrator from the role.',
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

function moduleFlags(overrides: Record<string, boolean> = {}) {
  return { roles: true, channels: true, settings: true, bots: true, webhooks: true, ...overrides };
}

async function startApi() {
  const realFetch = globalThis.fetch;
  const client = new Client({ intents: [] });
  const logChannel = { send: vi.fn() };
  const serverGuild = { id: '123', name: 'Test server' };
  client.guilds.cache.set('123', serverGuild as never);
  mocks.collect.mockResolvedValue({});
  mocks.buildFixActions.mockReturnValue([settingAction, roleAction]);
  mocks.getFixLogChannel.mockResolvedValue(logChannel);
  mocks.applyFixAction.mockResolvedValue({
    kind: 'guild-setting',
    title: 'Raise filter',
    before: 0,
    after: 2,
  });
  vi.stubEnv('SESSION_SECRET', 'test-session-secret');
  vi.stubEnv('TURNSTILE_SECRET_KEY', 'test-turnstile-secret');
  vi.stubEnv('CLIENT_ID', 'test-client');
  vi.stubEnv('DISCORD_CLIENT_SECRET', 'test-discord-secret');
  vi.stubEnv('OAUTH_REDIRECT_URI', 'https://dashboard.example/auth/discord/callback');
  vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');

  let modules = moduleFlags();
  let dashboardLogChannel: string | null = 'log-1';
  let antiNukeLogChannel: string | null = null;
  let raidLogChannel: string | null = null;
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/turnstile/v0/siteverify'))
      return new Response(JSON.stringify({ success: true, hostname: 'hexguard.pages.dev' }), {
        status: 200,
      });
    if (url.endsWith('/oauth2/token'))
      return new Response(JSON.stringify({ access_token: 'test-access-token' }), { status: 200 });
    if (url.endsWith('/users/@me'))
      return new Response(JSON.stringify({ id: 'user-1', username: 'Tester', avatar: null }), {
        status: 200,
      });
    if (url.endsWith('/users/@me/guilds'))
      return new Response(
        JSON.stringify([
          {
            id: '123',
            name: 'Test server',
            icon: null,
            permissions: '268435488',
          },
        ]),
        { status: 200 },
      );
    if (url.startsWith('https://supabase.example/')) {
      if (url.includes('select=modules'))
        return new Response(JSON.stringify([{ modules }]), { status: 200 });
      if (url.includes('guild_settings') && url.includes('select=log_channel_id'))
        return new Response(JSON.stringify([{ log_channel_id: dashboardLogChannel }]), {
          status: 200,
        });
      if (url.includes('antinuke_settings'))
        return new Response(JSON.stringify([{ log_channel_id: antiNukeLogChannel }]), {
          status: 200,
        });
      if (url.includes('antinuke_trusted_users') || url.includes('antinuke_trusted_roles'))
        return new Response(JSON.stringify([]), { status: 200 });
      if (url.includes('raid_settings'))
        return new Response(JSON.stringify([{ log_channel_id: raidLogChannel }]), { status: 200 });
      if (url.includes('dashboard_change_history')) return new Response('', { status: 201 });
    }
    return realFetch(input, init);
  });
  vi.stubGlobal('fetch', fetchMock);
  const { startDashboardServer } = await import('../src/dashboard-api.js');
  const server = startDashboardServer(client, 0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Dashboard server did not bind');
  const base = 'http://127.0.0.1:' + address.port;
  const challenge = await realFetch(base + '/auth/turnstile', {
    method: 'POST',
    headers: { Origin: 'https://hexguard.pages.dev', 'Content-Type': 'text/plain' },
    body: JSON.stringify({ token: 'test-turnstile-token' }),
  });
  const challengeBody = (await challenge.json()) as { ticket: string };
  const login = await realFetch(base + '/auth/discord?turnstile_ticket=' + challengeBody.ticket, {
    redirect: 'manual',
  });
  const stateCookie =
    login.headers.get('set-cookie')?.match(/hexguard_oauth_state=[^;,]+/)?.[0] ?? '';
  const authUrl = new URL(login.headers.get('location') ?? '');
  const callback = await realFetch(
    base + '/auth/discord/callback?code=test-code&state=' + authUrl.searchParams.get('state'),
    { headers: { Cookie: stateCookie }, redirect: 'manual' },
  );
  const sessionCookie =
    callback.headers.get('set-cookie')?.match(/hexguard_session=[^;,]+/)?.[0] ?? '';
  const me = await realFetch(base + '/api/me', { headers: { Cookie: sessionCookie } });
  const meBody = (await me.json()) as { csrfToken: string };
  const headers = {
    Cookie: sessionCookie,
    Origin: 'https://' + new URL(base).host,
    'x-csrf-token': meBody.csrfToken,
    'Content-Type': 'application/json',
  };
  return {
    base,
    headers,
    server,
    client,
    setModules(value: Record<string, boolean>) {
      modules = moduleFlags(value);
    },
    setLogChannels(dashboard: string | null, antiNuke: string | null, raid: string | null) {
      dashboardLogChannel = dashboard;
      antiNukeLogChannel = antiNuke;
      raidLogChannel = raid;
    },
    close: async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      client.destroy();
    },
  };
}

describe('dashboard fix module enforcement', () => {
  it('filters POST fix/actions by the enabled module', async () => {
    const api = await startApi();
    try {
      api.setModules({ roles: false });
      const response = await fetch(api.base + '/api/guilds/123/fix/actions', {
        method: 'POST',
        headers: api.headers,
      });
      const body = (await response.json()) as { actions: Array<{ id: string }> };
      expect(response.status).toBe(200);
      expect(body.actions.map((action) => action.id)).toEqual(['explicit-filter']);
    } finally {
      await api.close();
    }
  });

  it('rejects preview with 403 when its module is disabled', async () => {
    const api = await startApi();
    try {
      api.setModules({ roles: false });
      const response = await fetch(api.base + '/api/guilds/123/fix/preview', {
        method: 'POST',
        headers: api.headers,
        body: JSON.stringify({ actionId: roleAction.id }),
      });
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        error:
          'Este módulo está desactivado en el panel. / This module is disabled in the dashboard.',
      });
      expect(mocks.applyFixAction).not.toHaveBeenCalled();
    } finally {
      await api.close();
    }
  });

  it('rechecks the module at confirm time and never applies a now-disabled action', async () => {
    const api = await startApi();
    try {
      const preview = await fetch(api.base + '/api/guilds/123/fix/preview', {
        method: 'POST',
        headers: api.headers,
        body: JSON.stringify({ actionId: roleAction.id }),
      });
      expect(preview.status).toBe(200);
      const { token } = (await preview.json()) as { token: string };
      api.setModules({ roles: false });
      const confirm = await fetch(api.base + '/api/guilds/123/fix/confirm', {
        method: 'POST',
        headers: api.headers,
        body: JSON.stringify({ token, acknowledgeRisk: true }),
      });
      expect(confirm.status).toBe(403);
      expect(await confirm.json()).toEqual({
        error:
          'Este módulo está desactivado en el panel. / This module is disabled in the dashboard.',
      });
      expect(mocks.applyFixAction).not.toHaveBeenCalled();
    } finally {
      await api.close();
    }
  });

  it('keeps preview and confirm working when all relevant modules are enabled', async () => {
    const api = await startApi();
    try {
      const preview = await fetch(api.base + '/api/guilds/123/fix/preview', {
        method: 'POST',
        headers: api.headers,
        body: JSON.stringify({ actionId: settingAction.id }),
      });
      expect(preview.status).toBe(200);
      const { token } = (await preview.json()) as { token: string };
      const confirm = await fetch(api.base + '/api/guilds/123/fix/confirm', {
        method: 'POST',
        headers: api.headers,
        body: JSON.stringify({ token }),
      });
      expect(confirm.status).toBe(200);
      expect(mocks.applyFixAction).toHaveBeenCalledOnce();
    } finally {
      await api.close();
    }
  });

  it('uses the saved Anti-nuke log channel when the dashboard-level channel is empty', async () => {
    const api = await startApi();
    try {
      api.setLogChannels(null, 'anti-log', null);
      const response = await fetch(api.base + '/api/guilds/123/fix/actions', {
        method: 'POST',
        headers: api.headers,
      });
      expect(response.status).toBe(200);
      expect(mocks.getFixLogChannel).toHaveBeenCalledWith(expect.anything(), 'anti-log');
    } finally {
      await api.close();
    }
  });

  it('falls back to the saved Raid log channel when other log channels are empty', async () => {
    const api = await startApi();
    try {
      api.setLogChannels(null, null, 'raid-log');
      const response = await fetch(api.base + '/api/guilds/123/fix/actions', {
        method: 'POST',
        headers: api.headers,
      });
      expect(response.status).toBe(200);
      expect(mocks.getFixLogChannel).toHaveBeenCalledWith(expect.anything(), 'raid-log');
    } finally {
      await api.close();
    }
  });

  it('shares the same kind-to-module mapping used by the DM assistant', () => {
    const modules = moduleFlags({ roles: false, settings: true });
    expect(isFixActionModuleEnabled(settingAction, modules)).toBe(true);
    expect(isFixActionModuleEnabled(roleAction, modules)).toBe(false);
  });
});
