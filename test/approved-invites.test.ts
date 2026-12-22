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
const LOG = '200000000000000002';
let logged: any[] = [];
let dbDown = false;
let noTable = false;
const invite = (code: string, inviterId: string, extra = {}) => ({
  code,
  maxAge: 0,
  maxUses: 0,
  uses: 3,
  inviterId,
  inviter: { username: 'name-' + inviterId, bot: false },
  channel: { name: 'welcome' },
  ...extra,
});
const invites = new Collection<string, any>(
  [
    invite('ownerInv', OWNER),
    invite('siteInv', '55'),
    invite('tempInv', '55', { maxAge: 3600, maxUses: 5 }),
  ].map((item) => [item.code, item]),
);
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
    if (table === 'approved_invites' && noTable)
      return Response.json({ code: 'PGRST205' }, { status: 404 });
    if (table === 'approved_invites' && dbDown) return new Response('boom', { status: 500 });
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
    ['200000000000000001', { id: '200000000000000001', isTextBased: () => true }],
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
    invites: { fetch: async () => invites },
    channels: {
      cache: channels,
      fetch: async (id: string) =>
        id === LOG
          ? { isTextBased: () => true, send: async (message: any) => logged.push(message) }
          : null,
    },
    systemChannelId: LOG,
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
  tables = { restore_delegates: [{ user_id: DELEGATE }] };
  logged = [];
  dbDown = false;
  noTable = false;
});

function send(userId: string, method: string, path: string, body: unknown) {
  const port = (server.address() as AddressInfo).port;
  const payload = JSON.stringify(body ?? {});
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
const saved = () =>
  calls.filter((call) => call.method !== 'GET' && call.table === 'approved_invites');

describe('approved invites API', () => {
  it('lists permanent invites, the ones needing a decision first', async () => {
    const { status, body } = await send(MANAGER, 'GET', '/invites', undefined);
    expect(status).toBe(200);
    expect(body.canApprove).toBe(false);
    expect(body.invites.map((i: any) => [i.code, i.status])).toEqual([
      ['siteInv', 'unapproved'],
      ['ownerInv', 'owner'],
    ]);
  });

  it('lets the owner and trusted admins approve, and records it', async () => {
    for (const user of [OWNER, DELEGATE]) {
      calls = [];
      const { status } = await send(user, 'POST', '/invites', { code: 'siteInv', approved: true });
      expect(status).toBe(200);
      expect(saved()[0]!.body).toEqual({ guild_id: GUILD, code: 'siteInv' });
      expect(calls.find((c) => c.table === 'dashboard_change_history')!.body.action).toBe(
        'invite.approved',
      );
    }
  });

  it('posts approvals to the log channel, but not refusals or removals', async () => {
    await send(OWNER, 'POST', '/invites', { code: 'siteInv', approved: true });
    await vi.waitFor(() => expect(logged).toHaveLength(1));
    const text = logged[0].embeds[0].data.description;
    expect(text).toContain('<@' + OWNER + '>');
    expect(text).toContain('`siteInv`');
    await send(MANAGER, 'POST', '/invites', { code: 'siteInv', approved: true });
    await send(OWNER, 'POST', '/invites', { code: 'siteInv', approved: false });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(logged).toHaveLength(1);
  });

  it('stops other managers from approving but lets them remove an approval', async () => {
    const denied = await send(MANAGER, 'POST', '/invites', { code: 'siteInv', approved: true });
    expect(denied.status).toBe(403);
    expect(saved()).toHaveLength(0);
    const removed = await send(MANAGER, 'POST', '/invites', { code: 'siteInv', approved: false });
    expect(removed.status).toBe(200);
    expect(saved()[0]!.query).toBe('?guild_id=eq.' + GUILD + '&code=eq.siteInv');
  });

  it('rejects unknown, temporary and malformed invites', async () => {
    for (const [code, status] of [
      ['nope', 404],
      ['tempInv', 404],
      ['a&code=neq.x', 400],
    ] as const)
      expect((await send(OWNER, 'POST', '/invites', { code, approved: true })).status).toBe(status);
    expect(saved()).toHaveLength(0);
  });

  it('says which SQL file is missing', async () => {
    noTable = true;
    const { status, body } = await send(OWNER, 'GET', '/invites', undefined);
    expect(status).toBe(503);
    expect(body.error).toContain('supabase/approved-invites.sql');
  });
});

describe('audit snapshots', () => {
  const snapshot = { id: GUILD, permanentInvites: [{ code: 'siteInv' }, { code: 'x1' }] } as never;
  it('marks approved invites and stays strict when the list cannot be read', async () => {
    const { withApprovedInvites } = await import('../src/approved-invites.js');
    tables.approved_invites = [{ code: 'siteInv' }];
    expect((await withApprovedInvites(snapshot)).permanentInvites).toEqual([
      { code: 'siteInv', approved: true },
      { code: 'x1' },
    ]);
    dbDown = true;
    vi.spyOn(console, 'warn').mockImplementationOnce(() => undefined);
    expect(await withApprovedInvites(snapshot)).toBe(snapshot);
  });
});

describe('/invites audit', () => {
  const run = async () => {
    const { handleNewCommands, handleInviteAuditComponent } =
      await import('../src/new-commands.js');
    const deleted: string[] = [];
    const replies: any[] = [];
    const guild = {
      id: GUILD,
      ownerId: OWNER,
      members: {
        me: { permissions: new PermissionsBitField(PermissionsBitField.All) },
        fetch: async () => new Collection(),
      },
      invites: {
        fetch: async () =>
          new Collection([
            ['siteInv', invites.get('siteInv')],
            ['oldInv', invite('oldInv', '56')],
          ]),
        delete: async (code: string) => deleted.push(code),
      },
    };
    const base = {
      id: 'tok' + Math.random(),
      guild,
      guildId: GUILD,
      locale: 'en-US',
      user: { id: MANAGER },
      client: { user: { id: '1' } },
      memberPermissions: new PermissionsBitField(PermissionsBitField.All),
      deferred: true,
      editReply: async (value: any) => replies.push(value),
      deferUpdate: async () => undefined,
    };
    return { base, deleted, replies, handleNewCommands, handleInviteAuditComponent };
  };
  const press = (base: any) => ({
    ...base,
    customId: 'invaudit:revoke:' + base.id,
    isButton: () => true,
    isStringSelectMenu: () => false,
  });
  const command = (base: any) => ({
    ...base,
    commandName: 'invites',
    options: { getSubcommand: () => 'audit' },
  });

  it('does not offer approved invites, and skips one approved after the preview', async () => {
    const t = await run();
    tables.approved_invites = [{ code: 'siteInv' }];
    await t.handleNewCommands(command(t.base) as never);
    expect(JSON.stringify(t.replies[0].embeds[0].data.fields[0])).toContain('oldInv');
    expect(JSON.stringify(t.replies[0].embeds[0].data.fields[0])).not.toContain('siteInv');
    tables.approved_invites = [{ code: 'siteInv' }, { code: 'oldInv' }];
    await t.handleInviteAuditComponent(press(t.base) as never);
    expect(t.deleted).toEqual([]);
  });

  it('revokes nothing when the approved list cannot be read', async () => {
    const t = await run();
    await t.handleNewCommands(command(t.base) as never);
    dbDown = true;
    vi.spyOn(console, 'warn').mockImplementationOnce(() => undefined);
    await t.handleInviteAuditComponent(press(t.base) as never);
    expect(t.deleted).toEqual([]);
    expect(t.replies.at(-1).content).toContain('nothing was revoked');
  });
});
