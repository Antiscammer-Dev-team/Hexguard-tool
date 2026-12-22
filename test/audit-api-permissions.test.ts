import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Collection, PermissionsBitField } from 'discord.js';
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const GUILD = '100000000000000001';
const OWNER = '100000000000000007';
const MANAGER = '100000000000000009';
const DELEGATE = '100000000000000010';
const SECRET = 'local-test-secret-local-test-secret';

type Call = { method: string; table: string; query: string; body: any };
let calls: Call[] = [];
let tables: Record<string, unknown[]> = {};
let failPost: string | null = null;
let server: Server;
let cookieFor: (userId: string) => string;

beforeAll(async () => {
  vi.stubEnv('SESSION_SECRET', SECRET);
  vi.stubEnv('SUPABASE_URL', 'https://db.test');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'x');
  // Installed before the import: some modules keep a reference to fetch.
  vi.stubGlobal('fetch', async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.hostname === 'discord.com')
      return Response.json([{ id: GUILD, name: 'S', icon: null, permissions: '32' }]);
    const table = url.pathname.split('/').pop()!;
    const method = init.method ?? 'GET';
    calls.push({
      method,
      table,
      query: decodeURIComponent(url.search),
      body: init.body ? JSON.parse(String(init.body)) : null,
    });
    if (method === 'POST' && table === failPost) return new Response('boom', { status: 500 });
    return Response.json(method === 'GET' ? (tables[table] ?? []) : []);
  });
  const { startDashboardServer } = await import('../src/dashboard-api.js');
  const { encryptDashboardSession } = await import('../src/dashboard-session.js');
  cookieFor = (id) =>
    encryptDashboardSession(
      {
        user: { id, username: 'u', avatar: null },
        accessToken: 't-' + id,
        csrf: 'c',
        expiresAt: Date.now() + 1e6,
      } as never,
      SECRET,
    );
  const channels = new Collection([
    ['200000000000000001', { id: '200000000000000001', type: 0, isTextBased: () => true }],
  ]);
  const guild = {
    id: GUILD,
    name: 'S',
    ownerId: OWNER,
    preferredLocale: 'en-US',
    members: {
      me: {
        permissions: new PermissionsBitField(PermissionsBitField.All),
        roles: { highest: { position: 50 } },
      },
      cache: new Collection(),
    },
    channels: { cache: channels, fetch: async () => null },
    roles: { cache: new Collection() },
  };
  server = startDashboardServer(
    {
      isReady: () => true,
      guilds: { cache: new Collection([[GUILD, guild]]) },
      on() {},
      once() {},
    } as never,
    0,
  );
  await new Promise<void>((resolve) =>
    server.listening ? resolve() : server.once('listening', resolve),
  );
});
afterAll(() => {
  server.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  calls = [];
  tables = { antinuke_settings: [activeRow] };
  failPost = null;
});

const activeRow = {
  guild_id: GUILD,
  enabled: true,
  log_channel_id: null,
  channel_delete_threshold: 3,
  channel_create_threshold: 5,
  role_delete_threshold: 3,
  role_create_threshold: 5,
  ban_kick_threshold: 5,
  window_seconds: 60,
  cooldown_seconds: 60,
  actions_enabled: true,
  dry_run: false,
  response_action: 'remove-roles',
  quarantine_role_id: null,
  timeout_minutes: 60,
  rollback_mode: 'cleanup',
};
const settings = {
  enabled: false,
  logChannelId: null,
  channelDeleteThreshold: 3,
  channelCreateThreshold: 5,
  roleDeleteThreshold: 3,
  roleCreateThreshold: 5,
  banKickThreshold: 5,
  windowSeconds: 60,
  cooldownSeconds: 60,
  trustedUserIds: [] as string[],
  trustedRoleIds: [] as string[],
  actionsEnabled: false,
  dryRun: true,
  responseAction: 'none',
  quarantineRoleId: null,
  timeoutMinutes: 60,
};
function send(userId: string, method: string, path: string, body: unknown) {
  const port = (server.address() as AddressInfo).port;
  const payload = JSON.stringify(body);
  return new Promise<{ status: number; body: any }>((resolve, reject) => {
    const request = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: '/api/guilds/' + GUILD + path,
        headers: {
          cookie: 'hexguard_session=' + cookieFor(userId),
          'x-csrf-token': 'c',
          origin: 'https://127.0.0.1:' + port,
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
        },
      },
      (response) => {
        let text = '';
        response.on('data', (chunk) => (text += chunk));
        response.on('end', () =>
          resolve({ status: response.statusCode!, body: JSON.parse(text || 'null') }),
        );
      },
    );
    request.on('error', reject);
    request.end(payload);
  });
}
const writes = () => calls.filter((call) => call.method !== 'GET');

describe('a trusted admin', () => {
  // First in the file: the delegate list is cached for a minute.
  it('lets a trusted admin do it, except switching rollback off', async () => {
    tables.restore_delegates = [{ guild_id: GUILD, user_id: DELEGATE }];
    expect((await send(DELEGATE, 'PATCH', '/antinuke', settings)).status).toBe(200);
    calls = [];
    const off = await send(DELEGATE, 'PATCH', '/antinuke', { ...settings, rollbackMode: 'off' });
    expect(off.status).toBe(403);
    expect(writes()).toEqual([]);
  });
});

describe('Manage Server is not enough to weaken protection', () => {
  it.each([
    ['turning Anti-nuke off', settings],
    ['trusting themselves', { ...settings, enabled: false, trustedUserIds: [MANAGER] }],
    ['turning rollback off', { ...settings, rollbackMode: 'off' }],
  ])('refuses %s and writes nothing', async (_name, body) => {
    const response = await send(MANAGER, 'PATCH', '/antinuke', body);
    expect(response.status).toBe(403);
    expect(writes()).toEqual([]);
  });
  it.each([
    ['raising a deletion threshold', { channelDeleteThreshold: 50 }],
    ['shortening the detection window', { windowSeconds: 10 }],
    ['lengthening the alert cooldown', { cooldownSeconds: 3600 }],
    ['downgrading the response from ban', { responseAction: 'timeout' }],
  ])('refuses %s and writes nothing', async (_name, patch) => {
    tables.antinuke_settings = [
      {
        ...activeRow,
        log_channel_id: '200000000000000001',
        response_action: 'ban',
      },
    ];
    const response = await send(MANAGER, 'PATCH', '/antinuke', {
      enabled: true,
      logChannelId: '200000000000000001',
      channelDeleteThreshold: 3,
      channelCreateThreshold: 5,
      roleDeleteThreshold: 3,
      roleCreateThreshold: 5,
      banKickThreshold: 5,
      windowSeconds: 60,
      cooldownSeconds: 60,
      trustedUserIds: [],
      trustedRoleIds: [],
      actionsEnabled: true,
      dryRun: false,
      responseAction: 'ban',
      quarantineRoleId: null,
      timeoutMinutes: 60,
      rollbackMode: 'cleanup',
      ...patch,
    });
    expect(response.status).toBe(403);
    expect(writes()).toEqual([]);
  });
  it('refuses to turn a temporary trust into a permanent one', async () => {
    tables = {
      antinuke_settings: [{ ...activeRow, enabled: false }],
      antinuke_trusted_users: [],
    };
    const response = await send(MANAGER, 'PATCH', '/antinuke', {
      ...settings,
      trustedUserIds: [MANAGER],
    });
    expect(response.status).toBe(403);
    expect(response.body.fields).toEqual(['trustedUserIds']);
  });
  it('only lets the owner delete all server data', async () => {
    const refused = await send(MANAGER, 'DELETE', '/data', { confirmation: 'S' });
    expect(refused.status).toBe(403);
    expect(writes()).toEqual([]);
    expect((await send(OWNER, 'DELETE', '/data', { confirmation: 'S' })).status).toBe(200);
  });
});

describe('dashboard saves', () => {
  it('keeps the rollback mode when the request does not include it', async () => {
    expect((await send(OWNER, 'PATCH', '/antinuke', settings)).status).toBe(200);
    const saved = calls.find(
      (call) => call.method === 'POST' && call.table === 'antinuke_settings',
    );
    expect(saved?.body.rollback_mode).toBe('cleanup');
  });
  it('never deletes the trusted users before the new list is stored', async () => {
    failPost = 'antinuke_trusted_users';
    const response = await send(OWNER, 'PATCH', '/antinuke', {
      ...settings,
      trustedUserIds: [MANAGER],
    });
    expect(response.status).toBe(500);
    expect(
      calls.some((call) => call.method === 'DELETE' && call.table === 'antinuke_trusted_users'),
    ).toBe(false);
  });
  it('removes only users that are no longer listed', async () => {
    await send(OWNER, 'PATCH', '/antinuke', { ...settings, trustedUserIds: [MANAGER] });
    const removal = calls.find(
      (call) => call.method === 'DELETE' && call.table === 'antinuke_trusted_users',
    );
    expect(removal?.query).toContain('user_id=not.in.(' + MANAGER + ')');
    expect(removal?.query).toContain('expires_at=is.null');
  });
  it('keeps saved settings that a partial request leaves out, and rejects unknown modules', async () => {
    tables.guild_settings = [
      { guild_id: GUILD, log_channel_id: '200000000000000001', modules: { antinuke: false } },
    ];
    const bad = await send(OWNER, 'PATCH', '/settings', { modules: { nope: true } });
    expect(bad.status).toBe(400);
    const response = await send(OWNER, 'PATCH', '/settings', { audit_history_retention_days: 30 });
    expect(response.status).toBe(200);
    const saved = calls.find((call) => call.method === 'POST' && call.table === 'guild_settings');
    expect(saved?.body.log_channel_id).toBe('200000000000000001');
  });
  it('answers 400, not 500, to an invalid raid number', async () => {
    expect((await send(OWNER, 'PATCH', '/raid', { mentionTotalLimit: 'x' })).status).toBe(400);
  });
});
