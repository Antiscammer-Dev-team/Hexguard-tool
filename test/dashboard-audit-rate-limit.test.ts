import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Collection, PermissionsBitField } from 'discord.js';
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const GUILD = '100000000000000001';
const OWNER = '100000000000000007';
const SECRET = 'local-test-secret-local-test-secret';

let server: Server;
let cookie: string;

beforeAll(async () => {
  vi.stubEnv('SESSION_SECRET', SECRET);
  vi.stubEnv('SUPABASE_URL', 'https://db.test');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'x');
  vi.stubGlobal('fetch', async (input: unknown) => {
    const url = new URL(String(input));
    if (url.hostname === 'discord.com')
      return Response.json([{ id: GUILD, name: 'S', icon: null, permissions: '32' }]);
    return Response.json([]);
  });
  const { startDashboardServer } = await import('../src/dashboard-api.js');
  const { encryptDashboardSession } = await import('../src/dashboard-session.js');
  cookie = encryptDashboardSession(
    {
      user: { id: OWNER, username: 'u', avatar: null },
      accessToken: 't',
      csrf: 'c',
      expiresAt: Date.now() + 1e6,
    } as never,
    SECRET,
  );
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
      fetch: async () => new Collection(),
      fetchMe: async () => ({ permissions: new PermissionsBitField(PermissionsBitField.All) }),
    },
    channels: { cache: new Collection(), fetch: async () => new Collection() },
    roles: { cache: new Collection(), fetch: async () => new Collection() },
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

function postAudit() {
  const port = (server.address() as AddressInfo).port;
  return new Promise<number>((resolve, reject) => {
    const request = http.request(
      {
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/api/guilds/' + GUILD + '/audit',
        headers: {
          cookie: 'hexguard_session=' + cookie,
          'x-csrf-token': 'c',
          origin: 'https://127.0.0.1:' + port,
        },
      },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode!));
      },
    );
    request.on('error', reject);
    request.end();
  });
}

describe('dashboard audit rate limit', () => {
  it('rejects a burst of audit requests', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i += 1) statuses.push(await postAudit());
    expect(statuses.slice(0, 6).every((status) => status !== 429)).toBe(true);
    expect(statuses[6]).toBe(429);
  });
});
