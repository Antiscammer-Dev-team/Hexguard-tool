import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import type { Client } from 'discord.js';
import { DiscordApiError, createDiscordGuildCache } from './discord-guild-cache.js';
const SESSION_TTL = 12 * 60 * 60 * 1000,
  STATE_TTL = 5 * 60 * 1000;
const sessions = new Map<
  string,
  {
    user: { id: string; username: string; avatar: string | null };
    accessToken: string;
    csrf: string;
    expiresAt: number;
  }
>();
const states = new Map<string, number>();
const defaults = { roles: true, channels: true, settings: true, bots: true, webhooks: true };
function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}
function parseCookies(req: IncomingMessage) {
  return Object.fromEntries(
    (req.headers.cookie ?? '')
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean)
      .map((x) => {
        const i = x.indexOf('=');
        return i < 0 ? [x, ''] : [x.slice(0, i), decodeURIComponent(x.slice(i + 1))];
      }),
  );
}
function signature(id: string) {
  return createHmac('sha256', process.env.SESSION_SECRET ?? '')
    .update(id)
    .digest('base64url');
}
function setCookie(
  res: ServerResponse,
  name: string,
  value: string,
  maxAge: number,
  sameSite: 'Lax' | 'None',
) {
  const old = res.getHeader('Set-Cookie');
  res.setHeader(
    'Set-Cookie',
    (Array.isArray(old) ? old : old ? [String(old)] : []).concat(
      name +
        '=' +
        encodeURIComponent(value) +
        '; Path=/; Max-Age=' +
        maxAge +
        '; Secure; HttpOnly; SameSite=' +
        sameSite,
    ),
  );
}
function clearCookie(res: ServerResponse, name: string, sameSite: 'Lax' | 'None') {
  const old = res.getHeader('Set-Cookie');
  res.setHeader(
    'Set-Cookie',
    (Array.isArray(old) ? old : old ? [String(old)] : []).concat(
      name + '=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=' + sameSite,
    ),
  );
}
function getSession(req: IncomingMessage) {
  const raw = parseCookies(req).hexguard_session;
  if (!raw) return null;
  const [id, sig] = raw.split('.');
  if (!id || !sig) return null;
  const a = Buffer.from(signature(id)),
    b = Buffer.from(sig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const value = sessions.get(id);
  if (!value || value.expiresAt < Date.now()) {
    sessions.delete(id);
    return null;
  }
  return { id, value };
}

async function readBody(req: IncomingMessage) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk.toString();
    if (raw.length > 16384) throw new Error('Request body too large');
  }
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}
type DiscordGuild = { id: string; name: string; icon: string | null; permissions: string };
const guildCache = createDiscordGuildCache();
async function discordGuilds(token: string, sessionId: string): Promise<DiscordGuild[]> {
  return guildCache.get(sessionId, token);
}
function canManage(guild: { permissions: string }) {
  const bits = BigInt(guild.permissions);
  return (bits & 0x20n) === 0x20n || (bits & 0x8n) === 0x8n;
}
async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Supabase is not configured');
  const r = await fetch(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    ...init,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!r.ok) throw new Error('Supabase request failed (' + r.status + ')');
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function authorized(
  client: Client,
  session: { id: string; accessToken: string },
  id: string,
) {
  const guilds = await discordGuilds(session.accessToken, session.id);
  const found = guilds.find((g) => g.id === id && canManage(g));
  return found && client.guilds.cache.has(id) ? found : null;
}
export async function saveAuditHistory(
  guildId: string,
  guildName: string,
  score: number,
  findings: unknown,
) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  try {
    await db('audit_history', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ guild_id: guildId, guild_name: guildName, score, findings }),
    });
  } catch (e) {
    console.warn('No se pudo guardar el historial del panel:', e);
  }
}
export const DASHBOARD_SECURITY = {
  sessionCookie: 'HttpOnly; Secure; SameSite=Lax',
  oauthScopes: ['identify', 'guilds'],
  sameOrigin: true,
};
export function startDashboardServer(
  client: Client,
  port = Number(process.env.PORT ?? 3000),
): Server {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'https://' + (req.headers.host ?? 'localhost'));
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(302, { Location: '/dashboard' });
        res.end();
        return;
      }
      if (req.method === 'GET' && url.pathname === '/dashboard') {
        const html = await readFile(new URL('../docs/dashboard-app.html', import.meta.url), 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'same-origin',
        });
        res.end(html);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/health') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('ok');
        return;
      }
      if (req.method === 'GET' && url.pathname === '/auth/discord') {
        const clientId = process.env.CLIENT_ID,
          redirect = process.env.OAUTH_REDIRECT_URI;
        if (
          !clientId ||
          !redirect ||
          !process.env.DISCORD_CLIENT_SECRET ||
          !process.env.SESSION_SECRET
        ) {
          json(res, 503, { error: 'Discord OAuth is not configured on Render' });
          return;
        }
        for (const [key, expiry] of states) if (expiry < Date.now()) states.delete(key);
        for (const [key, value] of sessions) if (value.expiresAt < Date.now()) sessions.delete(key);
        const state = randomBytes(32).toString('base64url');
        states.set(state, Date.now() + STATE_TTL);
        setCookie(res, 'hexguard_oauth_state', state, 300, 'Lax');
        const target = new URL('https://discord.com/oauth2/authorize');
        target.searchParams.set('client_id', clientId);
        target.searchParams.set('redirect_uri', redirect);
        target.searchParams.set('response_type', 'code');
        target.searchParams.set('scope', 'identify guilds');
        target.searchParams.set('state', state);
        res.writeHead(302, { Location: target.toString(), 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      if (req.method === 'GET' && url.pathname === '/auth/discord/callback') {
        const state = url.searchParams.get('state') ?? '',
          cookie = parseCookies(req).hexguard_oauth_state,
          expiry = states.get(state);
        states.delete(state);
        clearCookie(res, 'hexguard_oauth_state', 'Lax');
        if (!state || state !== cookie || !expiry || expiry < Date.now()) {
          json(res, 400, { error: 'Invalid or expired OAuth state' });
          return;
        }
        const code = url.searchParams.get('code');
        if (!code) {
          json(res, 400, { error: 'Missing authorization code' });
          return;
        }
        const form = new URLSearchParams({
          client_id: process.env.CLIENT_ID!,
          client_secret: process.env.DISCORD_CLIENT_SECRET!,
          grant_type: 'authorization_code',
          code,
          redirect_uri: process.env.OAUTH_REDIRECT_URI!,
        });
        const tr = await fetch('https://discord.com/api/v10/oauth2/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form,
        });
        if (!tr.ok) {
          json(res, 502, { error: 'Discord token exchange failed' });
          return;
        }
        const tok = (await tr.json()) as { access_token: string };
        const ur = await fetch('https://discord.com/api/v10/users/@me', {
          headers: { Authorization: 'Bearer ' + tok.access_token },
        });
        if (!ur.ok) {
          json(res, 502, { error: 'Discord profile lookup failed' });
          return;
        }
        const user = (await ur.json()) as { id: string; username: string; avatar: string | null },
          id = randomBytes(32).toString('base64url'),
          csrf = randomBytes(24).toString('base64url');
        sessions.set(id, {
          user,
          accessToken: tok.access_token,
          csrf,
          expiresAt: Date.now() + SESSION_TTL,
        });
        setCookie(res, 'hexguard_session', id + '.' + signature(id), SESSION_TTL / 1000, 'Lax');
        res.writeHead(302, { Location: '/dashboard', 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      if (req.method === 'POST' && url.pathname === '/auth/logout') {
        const current = getSession(req);
        if (
          (req.headers.origin && req.headers.origin !== 'https://' + req.headers.host) ||
          !current ||
          req.headers['x-csrf-token'] !== current.value.csrf
        ) {
          json(res, 403, { error: 'CSRF validation failed' });
          return;
        }
        sessions.delete(current.id);
        guildCache.clear(current.id);
        clearCookie(res, 'hexguard_session', 'Lax');
        json(res, 200, { ok: true });
        return;
      }
      const current = getSession(req);
      if (!current) {
        json(res, 401, { error: 'Sign in with Discord first' });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/me') {
        json(res, 200, { user: current.value.user, csrfToken: current.value.csrf });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/guilds') {
        const guilds = await discordGuilds(current.value.accessToken, current.id);
        json(res, 200, {
          guilds: guilds
            .filter((g) => canManage(g) && client.guilds.cache.has(g.id))
            .map((g) => ({ id: g.id, name: g.name, icon: g.icon })),
        });
        return;
      }
      const match = url.pathname.match(/^\/api\/guilds\/(\d+)(?:\/(settings|history|channels))?$/);
      if (match) {
        const id = match[1]!,
          section = match[2] ?? 'overview',
          guild = await authorized(client, { ...current.value, id: current.id }, id);
        if (!guild) {
          json(res, 403, { error: 'Manage Server required and Hexguard must be in the server' });
          return;
        }
        if (req.method === 'GET' && section === 'overview') {
          const rows = await db(
            'audit_history?guild_id=eq.' +
              id +
              '&select=id,score,findings,created_at&order=created_at.desc&limit=1',
          );
          json(res, 200, { latestAudit: rows[0] ?? null });
          return;
        }
        if (req.method === 'GET' && section === 'history') {
          const rows = await db(
            'audit_history?guild_id=eq.' +
              id +
              '&select=id,score,findings,created_at&order=created_at.desc&limit=20',
          );
          json(res, 200, { history: rows });
          return;
        }
        if (req.method === 'GET' && section === 'settings') {
          const rows = await db('guild_settings?guild_id=eq.' + id + '&select=*');
          json(res, 200, {
            settings: rows[0] ?? { guild_id: id, log_channel_id: null, modules: defaults },
          });
          return;
        }
        if (req.method === 'GET' && section === 'channels') {
          const cached = client.guilds.cache.get(id);
          const channels =
            cached?.channels.cache
              .filter((ch) => ch.isTextBased() && !ch.isDMBased())
              .map((ch) => ({ id: ch.id, name: ch.name ?? ch.id })) ?? [];
          json(res, 200, { channels });
          return;
        }
        if (req.method === 'PATCH' && section === 'settings') {
          if (
            (req.headers.origin && req.headers.origin !== 'https://' + req.headers.host) ||
            req.headers['x-csrf-token'] !== current.value.csrf
          ) {
            json(res, 403, { error: 'CSRF validation failed' });
            return;
          }
          const data = await readBody(req),
            mods = { ...defaults, ...((data.modules as object) ?? {}) };
          if (Object.values(mods).some((v) => typeof v !== 'boolean')) {
            json(res, 400, { error: 'Invalid module flags' });
            return;
          }
          const logId =
            data.log_channel_id === null
              ? null
              : typeof data.log_channel_id === 'string'
                ? data.log_channel_id
                : null;
          if (
            data.log_channel_id !== undefined &&
            data.log_channel_id !== null &&
            (!logId || !client.guilds.cache.get(id)?.channels.cache.get(logId)?.isTextBased())
          ) {
            json(res, 400, { error: 'Log channel must be a text channel in this server' });
            return;
          }
          const row = {
            guild_id: id,
            guild_name: guild.name,
            log_channel_id: logId,
            modules: mods,
            updated_by: current.value.user.id,
          };
          const saved = await db('guild_settings?on_conflict=guild_id', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
            body: JSON.stringify(row),
          });
          json(res, 200, { settings: saved?.[0] ?? row });
          return;
        }
      }
      json(res, 404, { error: 'Not found' });
    } catch (error) {
      console.error('Dashboard API error:', error);
      if (error instanceof DiscordApiError) {
        const retryAfterSeconds = error.retryAfterMs === null ? null : error.retryAfterMs / 1000;
        json(res, error.status === 429 ? 429 : 502, {
          error:
            error.status === 429
              ? `Discord rate limit reached (HTTP 429). Retry after ${retryAfterSeconds ?? 'the indicated'} seconds.`
              : `Discord API request failed (HTTP ${error.status}).`,
          discordStatus: error.status,
          retryAfterSeconds,
        });
        return;
      }
      json(res, 500, { error: error instanceof Error ? error.message : 'Internal server error' });
    }
  });
  server.listen(port, '0.0.0.0', () =>
    console.log('Dashboard API escuchando en el puerto ' + port),
  );
  return server;
}
export async function consumeDmAiQuota(userId: string, limit: number): Promise<boolean> {
  const result = await db('rpc/consume_dm_ai_quota', {
    method: 'POST',
    body: JSON.stringify({
      p_user_id: userId,
      p_usage_day: new Date().toISOString().slice(0, 10),
      p_limit: limit,
    }),
  });
  return result === true;
}
