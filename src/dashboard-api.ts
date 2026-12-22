import {
  ApprovedInvitesSchemaError,
  isInviteCode,
  listApprovedInvites,
  listPermanentInvites,
  setInviteApproval,
} from './approved-invites.js';
import { DM_AI_POLICY_VERSION } from './dm-assistant.js';
import { decodeSnapshot, encodeSnapshot } from './snapshot-codec.js';
import { checkGuildHierarchy } from './role-hierarchy.js';
import { BUILD_INFO, runtimeStatus } from './build-info.js';
import type { SecurityTactic } from './tactics.js';
import { getCounterBaselineSuggestions } from './counter-baselines.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  decryptDashboardSession,
  encryptDashboardSession,
  hashSessionCookie,
  signOAuthState,
  verifyOAuthState,
} from './dashboard-session.js';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import {
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  type Client,
  type Guild,
} from 'discord.js';
import { collect } from './collect.js';
import { runAudit } from './audit.js';
import { localizeAuditFindings } from './audit-localization.js';
import type { Finding } from './types.js';
import { buildFixActions } from './fix.js';
import { isFixActionModuleEnabled } from './fix-modules.js';
import {
  applyFixAction,
  undoFixAction,
  getFixLogChannel,
  guildGrantable,
  withoutEmptyRoleFixes,
  type AppliedFix,
} from './fix-executor.js';
import { DiscordApiError, createDiscordGuildCache } from './discord-guild-cache.js';
import { isMissingTicketsSchemaError } from './tickets.js';
import { createAntiNukeSettingsLoader } from './antinuke-settings-loader.js';
import {
  DEFAULT_AUDIT_HISTORY_RETENTION_DAYS,
  getAuditHistoryCutoff,
  isAuditHistoryRetentionDays,
  normalizeAuditHistoryRetentionDays,
  isMissingAuditHistoryRetentionColumnError,
} from './audit-history.js';
import { verifyTurnstileToken } from './turnstile.js';
import { canRestore, logPrivilegedAction } from './restore-delegates.js';
import { securityFingerprint, securityPresetConflict } from './security-preset-fingerprint.js';
import { signDashboardPresetToken, verifyDashboardPresetToken } from './security-preset-token.js';
import { getHealthStatus } from './health.js';
import { getFoundingStatus } from './founding.js';
import { messageContentEnabled } from './intents.js';
import { createSlidingWindowLimiter } from './preview-rate-limit.js';
import { DEFAULT_RAID_SETTINGS, type RaidSettings } from './raid.js';
import { getRaidSettings, invalidateRaidSettingsCache, saveRaidSettings } from './raid-store.js';
import {
  buildSecurityPresetSnapshot,
  describeSecurityPresetChanges,
  getSecurityPresetRequirementErrors,
  type SecurityPresetName,
  type SecurityPresetSnapshot,
} from './security-presets.js';

import {
  DEFAULT_ANTINUKE_SETTINGS,
  validateAntiNukeSettings,
  weakenedAntiNukeProtections,
  type AntiNukeSettings,
} from './antinuke.js';
const SESSION_TTL = 12 * 60 * 60 * 1000,
  STATE_TTL = 5 * 60 * 1000;
type DashboardSession = {
  user: { id: string; username: string; avatar: string | null };
  accessToken: string;
  csrf: string;
  expiresAt: number;
};
const turnstileProofs = new Map<string, number>();
const TURNSTILE_PROOF_TTL = 5 * 60 * 1000;
const TURNSTILE_LOGIN_URL = 'https://hexguard.pages.dev/dashboard.html?turnstile=required';
const defaults = { roles: true, channels: true, settings: true, bots: true, webhooks: true };
const DASHBOARD_FIX_TTL = 10 * 60 * 1000;
const MODULE_DISABLED_MESSAGE =
  'Este módulo está desactivado en el panel. / This module is disabled in the dashboard.';
type PendingDashboardFix = {
  sessionId: string;
  userId: string;
  guildId: string;
  logChannelId: string;
  action: ReturnType<typeof buildFixActions>[number];
  createdAt: number;
};
type PendingDashboardUndo = {
  sessionId: string;
  userId: string;
  guildId: string;
  logChannelId: string;
  applied: AppliedFix;
  createdAt: number;
};
const pendingDashboardFixes = new Map<string, PendingDashboardFix>();
const pendingDashboardUndos = new Map<string, PendingDashboardUndo>();

const previewRateLimiter = createSlidingWindowLimiter({ limit: 6, windowMs: 10_000 });
const auditRateLimiter = createSlidingWindowLimiter({ limit: 6, windowMs: 10_000 });
const exportRateLimiter = createSlidingWindowLimiter({ limit: 1, windowMs: 24 * 60 * 60 * 1000 });

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}
/** A malformed %-sequence in a cookie must not throw and crash the request handler. */
export function safeDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
function parseCookies(req: IncomingMessage) {
  return Object.fromEntries(
    (req.headers.cookie ?? '')
      .split(';')
      .map((x) => x.trim())
      .filter(Boolean)
      .map((x) => {
        const i = x.indexOf('=');
        return i < 0 ? [x, ''] : [x.slice(0, i), safeDecode(x.slice(i + 1))];
      }),
  );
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
  if (!raw || raw.length > 4096 || !process.env.SESSION_SECRET) return null;
  const value = decryptDashboardSession<DashboardSession>(raw, process.env.SESSION_SECRET);
  if (!value) return null;
  return { id: hashSessionCookie(raw), value };
}

function revokeDiscordAccessToken(accessToken: string) {
  const clientId = process.env.CLIENT_ID;
  const clientSecret = process.env.DISCORD_CLIENT_SECRET;
  if (!clientId || !clientSecret || !accessToken) return;
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    token: accessToken,
    token_type_hint: 'access_token',
  });
  void fetch('https://discord.com/api/oauth2/token/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  }).catch((error) => {
    console.warn('Discord OAuth token revocation failed (best effort):', error);
  });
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
export function canManageRoles(guild: { permissions: string }) {
  const bits = BigInt(guild.permissions);
  return (bits & 0x10000000n) === 0x10000000n || (bits & 0x8n) === 0x8n;
}
/** Constant-time comparison for CSRF tokens. */
export function safeTokenEqual(token: string | string[] | undefined, expected: string): boolean {
  if (typeof token !== 'string' || !expected) return false;
  const a = Buffer.from(token),
    b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
const DASHBOARD_ASSETS: Record<string, { file: string; type: string }> = {
  '/style.css': { file: 'style.css', type: 'text/css; charset=utf-8' },
  '/motion.css': { file: 'motion.css', type: 'text/css; charset=utf-8' },
  '/home.js': { file: 'home.js', type: 'text/javascript; charset=utf-8' },
  '/motion.js': { file: 'motion.js', type: 'text/javascript; charset=utf-8' },
  '/micro.js': { file: 'micro.js', type: 'text/javascript; charset=utf-8' },
  '/telemetry.js': { file: 'telemetry.js', type: 'text/javascript; charset=utf-8' },
};
/**
 * Policy for the signed-in dashboard page: only its own inline script (by hash) and the files
 * this server hosts may run. Marketing-site scripts are not allowed on the session origin.
 */
export function dashboardPageCsp(html: string) {
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    (match) => "'sha256-" + createHash('sha256').update(match[1]!).digest('base64') + "'",
  );
  const site = 'https://hexguard.pages.dev';
  return [
    "default-src 'self'",
    ['script-src', "'self'", ...hashes].join(' '),
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: " + site + ' https://fonts.gstatic.com',
    "img-src 'self' data: blob: " + site + ' https://cdn.discordapp.com',
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
  ].join('; ');
}
/** Headers that stop the Render-served dashboard from being framed or sniffed. */
export const DASHBOARD_SECURITY_HEADERS = {
  'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
} as const;
export function validDashboardMutation(
  origin: string | undefined,
  host: string | undefined,
  token: string | string[] | undefined,
  expected: string,
) {
  return (!origin || origin === 'https://' + host) && safeTokenEqual(token, expected);
}
export function allowedTurnstileOrigin(origin: string | undefined): origin is string {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    return (
      origin === 'https://hexdrifter0.github.io' ||
      origin === 'https://hexguard.pages.dev' ||
      (process.env.NODE_ENV !== 'production' &&
        parsed.protocol === 'http:' &&
        parsed.hostname === 'localhost')
    );
  } catch {
    return false;
  }
}
function setTurnstileCors(res: ServerResponse, origin: string) {
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Vary', 'Origin');
}
export function validGuildDataDeletionMutation(
  origin: string | undefined,
  host: string | undefined,
  token: string | string[] | undefined,
  expected: string,
) {
  return Boolean(origin && host && origin === 'https://' + host && safeTokenEqual(token, expected));
}
function canManage(guild: { permissions: string }) {
  const bits = BigInt(guild.permissions);
  return (bits & 0x20n) === 0x20n || (bits & 0x8n) === 0x8n;
}
/** 403 text when a Manage Server user tries to weaken protection from the dashboard. */
function trustedAdminRequired(locale: string | undefined) {
  return locale?.toLowerCase().startsWith('es')
    ? 'Solo el propietario o un admin de confianza (/antinuke delegate) puede debilitar Anti-nuke, cambiar el modo de rollback o añadir usuarios y roles de confianza.'
    : 'Only the server owner or a trusted admin (/antinuke delegate) can weaken Anti-nuke, change the rollback mode or add trusted users and roles.';
}
/** Replaces a guild's list without a moment (or a failure) in which the old one is gone. */
async function replaceGuildList(
  table: string,
  guildId: string,
  column: 'user_id' | 'role_id',
  ids: string[],
  extra: Record<string, unknown> = {},
  filter = '',
) {
  if (ids.length)
    await db(table + '?on_conflict=guild_id,' + column, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(ids.map((id) => ({ guild_id: guildId, [column]: id, ...extra }))),
    });
  await db(
    table +
      '?guild_id=eq.' +
      guildId +
      filter +
      (ids.length ? '&' + column + '=not.in.(' + ids.join(',') + ')' : ''),
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
  );
}
async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Supabase is not configured');
  const r = await fetch(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    signal: AbortSignal.timeout(10_000),
    ...init,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!r.ok) {
    const detail = await r.text();
    throw new Error(`Supabase request failed (${r.status}): ${detail.slice(0, 500)}`);
  }
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}

export type GhostPingSettingsRecord = {
  guild_id: string;
  enabled: boolean;
  log_channel_id: string | null;
  updated_by: string | null;
  updated_at: string;
};

export async function getGhostPingSettings(): Promise<GhostPingSettingsRecord[]> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return [];
  try {
    const rows = await db(
      'ghost_ping_settings?enabled=eq.true&select=guild_id,enabled,log_channel_id,updated_by,updated_at',
    );
    return Array.isArray(rows)
      ? rows.filter(
          (row: Partial<GhostPingSettingsRecord>) =>
            typeof row.guild_id === 'string' &&
            row.enabled === true &&
            typeof row.log_channel_id === 'string',
        )
      : [];
  } catch (error) {
    console.warn('Ghost Ping settings could not be loaded; detection remains disabled:', error);
    return [];
  }
}

export async function saveGhostPingSettings(
  guildId: string,
  enabled: boolean,
  logChannelId: string | null,
  updatedBy: string,
): Promise<void> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Supabase is not configured');
  }
  await db('ghost_ping_settings?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      guild_id: guildId,
      enabled,
      log_channel_id: enabled ? logChannelId : null,
      updated_by: updatedBy,
      updated_at: new Date().toISOString(),
    }),
  });
}

export async function getGuildModules(guildId: string) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return { ...defaults };
  }
  try {
    const rows = await db('guild_settings?guild_id=eq.' + guildId + '&select=modules');
    const saved = rows[0]?.modules;
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return { ...defaults };
    return {
      roles: typeof saved.roles === 'boolean' ? saved.roles : defaults.roles,
      channels: typeof saved.channels === 'boolean' ? saved.channels : defaults.channels,
      settings: typeof saved.settings === 'boolean' ? saved.settings : defaults.settings,
      bots: typeof saved.bots === 'boolean' ? saved.bots : defaults.bots,
      webhooks: typeof saved.webhooks === 'boolean' ? saved.webhooks : defaults.webhooks,
    };
  } catch (error) {
    console.warn('No se pudieron cargar los módulos del panel; se usarán todos activados:', error);
    return { ...defaults };
  }
}

const antiNukeFallback: AntiNukeSettings = {
  ...DEFAULT_ANTINUKE_SETTINGS,
  trustedUserIds: [],
};

function isMissingAntiNukeSchemaError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /(?:42703|PGRST204|42P01)/i.test(message);
}

async function loadFullAntiNukeSettings(guildId: string): Promise<AntiNukeSettings> {
  const [settingsRows, trustedRows, trustedRoleRows] = await Promise.all([
    db(
      'antinuke_settings?guild_id=eq.' +
        guildId +
        '&select=enabled,log_channel_id,channel_delete_threshold,channel_create_threshold,role_delete_threshold,role_create_threshold,ban_kick_threshold,window_seconds,cooldown_seconds,actions_enabled,dry_run,response_action,quarantine_role_id,timeout_minutes,rollback_mode',
    ),
    db('antinuke_trusted_users?guild_id=eq.' + guildId + '&select=user_id,expires_at'),
    db('antinuke_trusted_roles?guild_id=eq.' + guildId + '&select=role_id'),
  ]);
  const saved = settingsRows[0] ?? {};
  return {
    enabled: saved.enabled === true,
    logChannelId: typeof saved.log_channel_id === 'string' ? saved.log_channel_id : null,
    channelDeleteThreshold: Number(saved.channel_delete_threshold ?? 3),
    channelCreateThreshold: Number(saved.channel_create_threshold ?? 5),
    roleDeleteThreshold: Number(saved.role_delete_threshold ?? 3),
    roleCreateThreshold: Number(saved.role_create_threshold ?? 5),
    banKickThreshold: Number(saved.ban_kick_threshold ?? 5),
    windowSeconds: Number(saved.window_seconds ?? 60),
    cooldownSeconds: Number(saved.cooldown_seconds ?? 60),
    trustedUserIds: trustedRows
      .filter(
        (row: { user_id: string; expires_at?: string | null }) =>
          !row.expires_at || Date.parse(row.expires_at) > Date.now(),
      )
      .map((row: { user_id: string }) => row.user_id),
    trustedRoleIds: trustedRoleRows.map((row: { role_id: string }) => row.role_id),
    actionsEnabled: saved.actions_enabled === true,
    dryRun: saved.dry_run !== false,
    responseAction: saved.response_action ?? 'none',
    quarantineRoleId:
      typeof saved.quarantine_role_id === 'string' ? saved.quarantine_role_id : null,
    timeoutMinutes: Number(saved.timeout_minutes ?? 60),
    rollbackMode: ['off', 'cleanup', 'cleanup_and_restore'].includes(saved.rollback_mode)
      ? saved.rollback_mode
      : 'cleanup_and_restore',
  };
}

async function loadLegacyAntiNukeSettings(guildId: string): Promise<AntiNukeSettings> {
  const [legacyRows, trustedRows] = await Promise.all([
    db(
      'antinuke_settings?guild_id=eq.' +
        guildId +
        '&select=enabled,log_channel_id,channel_delete_threshold,role_delete_threshold,ban_kick_threshold,window_seconds,cooldown_seconds',
    ),
    db('antinuke_trusted_users?guild_id=eq.' + guildId + '&select=user_id'),
  ]);
  const saved = legacyRows[0] ?? {};
  return {
    ...antiNukeFallback,
    enabled: saved.enabled === true,
    logChannelId: typeof saved.log_channel_id === 'string' ? saved.log_channel_id : null,
    channelDeleteThreshold: Number(saved.channel_delete_threshold ?? 3),
    roleDeleteThreshold: Number(saved.role_delete_threshold ?? 3),
    banKickThreshold: Number(saved.ban_kick_threshold ?? 5),
    windowSeconds: Number(saved.window_seconds ?? 60),
    cooldownSeconds: Number(saved.cooldown_seconds ?? 60),
    trustedUserIds: trustedRows.map((row: { user_id: string }) => row.user_id),
  };
}

/** Uncached; throws instead of falling back, so a save never compares against made-up values. */
async function loadCurrentAntiNukeSettings(guildId: string): Promise<AntiNukeSettings> {
  try {
    return await loadFullAntiNukeSettings(guildId);
  } catch (error) {
    if (!isMissingAntiNukeSchemaError(error)) throw error;
    return loadLegacyAntiNukeSettings(guildId);
  }
}

const antiNukeSettingsLoader = createAntiNukeSettingsLoader<AntiNukeSettings>({
  load: loadFullAntiNukeSettings,
  loadLegacy: async (guildId) => loadLegacyAntiNukeSettings(guildId),
  fallback: antiNukeFallback,
  isMissingSchemaError: isMissingAntiNukeSchemaError,
  warn: (...values) => console.warn(...values),
  onUnprotected: (guildId) => antiNukeUnprotectedHandler?.(guildId),
});
/** Set by the bot: tells a server that Anti-nuke is off because its settings cannot be read. */
let antiNukeUnprotectedHandler: ((guildId: string) => void) | null = null;
export function onAntiNukeUnprotected(handler: (guildId: string) => void) {
  antiNukeUnprotectedHandler = handler;
}

export async function setAntiNukeRollbackMode(
  guildId: string,
  rollbackMode: AntiNukeSettings['rollbackMode'],
) {
  await db('antinuke_settings?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ guild_id: guildId, rollback_mode: rollbackMode }),
  });
  antiNukeSettingsLoader.clear(guildId);
}

export async function getAntiNukeSettings(guildId: string): Promise<AntiNukeSettings> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return antiNukeFallback;
  }
  return antiNukeSettingsLoader.get(guildId);
}

export type AntiNukeCaseInput = {
  guildId: string;
  executorId: string;
  targetId: string | null;
  eventKind: string;
  tactic: SecurityTactic;
  eventCount: number;
  threshold: number;
  windowSeconds: number;
  severity: string;
  action: string;
  actionStatus: string;
  actionReason: string;
  dryRun: boolean;
  undoData: Record<string, unknown> | null;
};
export async function createAntiNukeCase(
  input: AntiNukeCaseInput,
): Promise<{ id: string; caseNumber: number } | null> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  try {
    const rows = await db('antinuke_cases', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        guild_id: input.guildId,
        executor_id: input.executorId,
        target_id: input.targetId,
        event_kind: input.eventKind,
        tactic: input.tactic,
        event_count: input.eventCount,
        threshold: input.threshold,
        window_seconds: input.windowSeconds,
        severity: input.severity,
        action: input.action,
        action_status: input.actionStatus,
        action_reason: input.actionReason,
        dry_run: input.dryRun,
        undo_data: input.undoData,
      }),
    });
    const row = Array.isArray(rows) ? rows[0] : null;
    return row && typeof row.id === 'string'
      ? { id: row.id, caseNumber: Number(row.case_number ?? 0) }
      : null;
  } catch (error) {
    console.warn('Anti-nuke case could not be persisted; automated action is blocked:', error);
    return null;
  }
}
export async function updateAntiNukeCase(
  caseId: string,
  values: Record<string, unknown>,
  guildId: string,
): Promise<boolean> {
  try {
    await db(
      'antinuke_cases?id=eq.' +
        encodeURIComponent(caseId) +
        '&guild_id=eq.' +
        encodeURIComponent(guildId),
      {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ ...values, updated_at: new Date().toISOString() }),
      },
    );
    return true;
  } catch (error) {
    console.warn('Anti-nuke case update failed:', error);
    return false;
  }
}

export type AddAntiNukeTrustedUserResult = 'added' | 'permanent' | 'error';

export async function addAntiNukeTrustedUser(
  guildId: string,
  userId: string,
  expiresAt: string,
): Promise<AddAntiNukeTrustedUserResult> {
  const query =
    'antinuke_trusted_users?guild_id=eq.' +
    encodeURIComponent(guildId) +
    '&user_id=eq.' +
    encodeURIComponent(userId) +
    '&select=expires_at';
  try {
    const existing = await db(query);
    const row = Array.isArray(existing) ? existing[0] : null;
    if (row && row.expires_at === null) return 'permanent';

    if (row) {
      await db(query.replace('&select=expires_at', '&expires_at=not.is.null'), {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ expires_at: expiresAt }),
      });
    } else {
      await db('antinuke_trusted_users?on_conflict=guild_id,user_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
        body: JSON.stringify({ guild_id: guildId, user_id: userId, expires_at: expiresAt }),
      });
      const afterInsert = await db(query);
      const inserted = Array.isArray(afterInsert) ? afterInsert[0] : null;
      if (inserted && inserted.expires_at === null) return 'permanent';
      if (inserted && inserted.expires_at !== expiresAt) {
        await db(query.replace('&select=expires_at', '&expires_at=not.is.null'), {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ expires_at: expiresAt }),
        });
      }
    }
    antiNukeSettingsLoader.clear(guildId);
    return 'added';
  } catch (error) {
    console.warn('Temporary Anti-nuke trusted user could not be added:', error);
    return 'error';
  }
}

export async function getAntiNukeCase(caseId: string, guildId: string) {
  try {
    const rows = await db(
      'antinuke_cases?id=eq.' +
        encodeURIComponent(caseId) +
        '&guild_id=eq.' +
        encodeURIComponent(guildId) +
        '&select=id,case_number,guild_id,executor_id,action,action_status,undo_data,owner_response,reminded_at,severity,tactic',
    );
    return Array.isArray(rows) ? (rows[0] ?? null) : null;
  } catch (error) {
    console.warn('Anti-nuke case could not be loaded:', error);
    return null;
  }
}
export async function getAntiNukeCaseById(caseId: string) {
  try {
    const rows = await db(
      'antinuke_cases?id=eq.' +
        encodeURIComponent(caseId) +
        '&select=id,case_number,guild_id,executor_id,action,action_status,undo_data,owner_response,reminded_at,severity',
    );
    return Array.isArray(rows) ? (rows[0] ?? null) : null;
  } catch (error) {
    console.warn('Anti-nuke case could not be loaded:', error);
    return null;
  }
}

export function isMissingDashboardChangeHistoryTableError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const markers = ['Supabase request failed (404)', 'PGRST205', '42P01', 'schema cache'];
  return markers.some((marker) => message.includes(marker));
}

export function isMissingGuildDataTableError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return ['Supabase request failed (404)', 'PGRST205', '42P01', 'schema cache'].some((marker) =>
    message.includes(marker),
  );
}

const GUILD_DATA_TABLES = [
  'ban_evasion_signals',
  'ban_evasion_settings',
  'restore_delegates',
  'ghost_ping_settings',
  'antinuke_counter_samples',
  'antinuke_trusted_roles',
  'raid_settings',
  'raid_lockdowns',
  'raid_events',
  'guild_security_presets',
  'bot_screening_settings',
  'bot_screening_cases',
  'security_playbooks',
  'antinuke_trusted_users',
  'antinuke_cases',
  'antinuke_settings',
  'guild_temp_modes',
  'honeypot_settings',
  'approved_invites',
  'founding_guilds',
  'premium_guilds',
  'mod_cases',
  'mod_roles',
  'mod_settings',
  'join_gate_settings',
  'join_gate_pending',
  'automod_phishing_settings',
  'guild_snapshots',
  'guild_snapshot_settings',
  'tickets_cases',
  'tickets_departments',
  'tickets_settings',
  'dashboard_change_history',
  'audit_history',
  'guild_settings',
  // Last on purpose: while this row exists, a purge that failed halfway is retried.
  'guild_departures',
] as const;
/** One row per server: enough to know which servers still have stored data. */
const GUILD_PRESENCE_TABLES = [
  'guild_settings',
  'antinuke_settings',
  'raid_settings',
  'guild_snapshot_settings',
  'tickets_settings',
  'join_gate_settings',
  'honeypot_settings',
  'approved_invites',
  'mod_settings',
  'bot_screening_settings',
  'ban_evasion_settings',
  'automod_phishing_settings',
  'founding_guilds',
  'premium_guilds',
] as const;

export async function deleteGuildData(guildId: string) {
  const deletedTables: string[] = [];
  const skippedTables: string[] = [];
  for (const table of GUILD_DATA_TABLES) {
    try {
      await db(table + '?guild_id=eq.' + encodeURIComponent(guildId), {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' },
      });
      deletedTables.push(table);
    } catch (error) {
      if (!isMissingGuildDataTableError(error)) throw error;
      skippedTables.push(table);
    }
  }
  antiNukeSettingsLoader.forget(guildId);
  invalidateRaidSettingsCache(guildId);
  return { deletedTables, skippedTables };
}

/** Grace period before a server's data is purged after Hexguard is removed from it. */
export const GUILD_DEPARTURE_GRACE_DAYS = 14;
/** Upper bounds for data that previously had no automatic expiry (days). */
export const RETENTION_LIMIT_DAYS = {
  auditHistory: 90,
  closedTickets: 90,
  dashboardChangeHistory: 180,
  botScreeningCases: 180,
} as const;
const DAY_MS = 24 * 60 * 60 * 1000;
const isoDaysAgo = (days: number, now: number) => new Date(now - days * DAY_MS).toISOString();

/** Records that Hexguard left a server; its data is purged after the grace period. */
export async function markGuildDeparture(guildId: string, now = Date.now()) {
  await db('guild_departures?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ guild_id: guildId, left_at: new Date(now).toISOString() }),
  });
}

/**
 * Starts the grace period for servers that removed Hexguard while it was offline (no GuildDelete
 * event). Existing rows keep their original date.
 */
export async function recordMissedDepartures(
  isStillMember: (guildId: string) => boolean,
  now = Date.now(),
) {
  const missing = new Set<string>();
  const pageSize = 1000;
  for (const table of GUILD_PRESENCE_TABLES) {
    try {
      for (let offset = 0; ; offset += pageSize) {
        const rows = (await db(
          table + '?select=guild_id&order=guild_id&limit=' + pageSize + '&offset=' + offset,
        )) as { guild_id: string }[] | null;
        for (const row of rows ?? []) if (!isStillMember(row.guild_id)) missing.add(row.guild_id);
        if ((rows?.length ?? 0) < pageSize) break;
      }
    } catch (error) {
      if (!isMissingGuildDataTableError(error)) throw error;
    }
  }
  if (!missing.size) return [];
  await db('guild_departures?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify(
      [...missing].map((guild_id) => ({ guild_id, left_at: new Date(now).toISOString() })),
    ),
  });
  return [...missing];
}

/** Hexguard was re-added inside the grace period: cancel the scheduled purge. */
export async function clearGuildDeparture(guildId: string) {
  await db('guild_departures?guild_id=eq.' + encodeURIComponent(guildId), {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });
}

/** Deletes all data of servers Hexguard left more than GUILD_DEPARTURE_GRACE_DAYS ago. */
export async function purgeDepartedGuilds(
  isStillMember: (guildId: string) => boolean,
  now = Date.now(),
) {
  let rows: { guild_id: string }[] | null;
  try {
    rows = (await db(
      'guild_departures?left_at=lt.' +
        encodeURIComponent(isoDaysAgo(GUILD_DEPARTURE_GRACE_DAYS, now)) +
        '&select=guild_id&limit=200',
    )) as { guild_id: string }[] | null;
  } catch (error) {
    // Migration not applied yet: nothing to purge, and the scheduler must keep running.
    if (isMissingGuildDataTableError(error)) return [];
    throw error;
  }
  const purged: string[] = [];
  for (const row of rows ?? []) {
    if (isStillMember(row.guild_id)) {
      await clearGuildDeparture(row.guild_id);
      continue;
    }
    try {
      await deleteGuildData(row.guild_id);
      purged.push(row.guild_id);
    } catch (error) {
      // The departure row is still there, so the next run retries this server.
      console.error('Departed-server data purge failed for ' + row.guild_id + ':', error);
    }
  }
  return purged;
}

/** Scheduled purge of records past their bounded retention. Missing tables are skipped. */
export async function purgeExpiredRetentionData(now = Date.now()) {
  const jobs: [string, string, number][] = [
    ['audit_history', 'created_at', RETENTION_LIMIT_DAYS.auditHistory],
    // Open tickets are kept; transcripts go with their case through the FK cascade.
    ['tickets_cases', 'closed_at', RETENTION_LIMIT_DAYS.closedTickets],
    ['dashboard_change_history', 'created_at', RETENTION_LIMIT_DAYS.dashboardChangeHistory],
    ['bot_screening_cases', 'created_at', RETENTION_LIMIT_DAYS.botScreeningCases],
  ];
  const purged: string[] = [];
  for (const [table, column, days] of jobs) {
    try {
      await db(table + '?' + column + '=lt.' + encodeURIComponent(isoDaysAgo(days, now)), {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' },
      });
      purged.push(table);
    } catch (error) {
      if (!isMissingGuildDataTableError(error)) throw error;
    }
  }
  // Guilds that chose the shorter 30-day audit history: delete their older rows too, not just hide them.
  try {
    const shortGuilds = (await db(
      'guild_settings?audit_history_retention_days=eq.30&select=guild_id&limit=1000',
    )) as { guild_id: string }[] | null;
    const ids = (shortGuilds ?? []).map((row) => row.guild_id);
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids
        .slice(i, i + 100)
        .map(encodeURIComponent)
        .join(',');
      await db(
        'audit_history?guild_id=in.(' +
          chunk +
          ')&created_at=lt.' +
          encodeURIComponent(isoDaysAgo(30, now)),
        { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
      );
    }
    if (ids.length) purged.push('audit_history:30d');
  } catch (error) {
    if (!isMissingGuildDataTableError(error) && !isMissingAuditHistoryRetentionColumnError(error))
      throw error;
  }
  return purged;
}

export type GuildSnapshotSettingsRecord = {
  guild_id: string;
  enabled: boolean;
  updated_by: string | null;
  updated_at: string;
};
export type GuildSnapshotRecord = {
  id: string;
  created_at: string;
  byte_size: number;
  /** 'incident' for automatic pre-rollback snapshots (post-damage state); otherwise manual/daily. */
  origin?: string | null;
  snapshot?: unknown;
};

export async function getGuildSnapshotSettings(guildId: string) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Supabase is not configured for snapshots.');
  }
  const rows = await db(
    'guild_snapshot_settings?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&select=guild_id,enabled,updated_by,updated_at&limit=1',
  );
  return (rows[0] as GuildSnapshotSettingsRecord | undefined) ?? null;
}

export async function setGuildSnapshotEnabled(
  guildId: string,
  enabled: boolean,
  updatedBy: string,
) {
  await db('guild_snapshot_settings?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      guild_id: guildId,
      enabled,
      updated_by: updatedBy,
      updated_at: new Date().toISOString(),
    }),
  });
}

export const SNAPSHOT_RETENTION_COUNT = 7;
/**
 * Snapshots to keep, newest first. Incident snapshots (the damaged state) go before clean ones,
 * and one clean snapshot older than a day always survives, so repeated /snapshot now calls or
 * incidents cannot push out the last good restore point.
 */
export function retainedSnapshots<
  T extends { id: string; created_at: string; origin?: string | null },
>(rows: T[], now = Date.now(), limit = SNAPSHOT_RETENTION_COUNT): T[] {
  const sorted = [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const settled = sorted.find(
    (row) => row.origin !== 'incident' && now - Date.parse(row.created_at) >= DAY_MS,
  );
  const keep = new Set<string>([sorted[0]?.id, settled?.id].filter((id): id is string => !!id));
  for (const pick of [sorted.filter((row) => row.origin !== 'incident'), sorted])
    for (const row of pick) if (keep.size < limit) keep.add(row.id);
  return sorted.filter((row) => keep.has(row.id));
}

export async function listGuildSnapshots(guildId: string): Promise<GuildSnapshotRecord[]> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Supabase is not configured for snapshots.');
  }
  const rows = (await db(
    'guild_snapshots?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&select=id,created_at,byte_size,origin:snapshot->>origin&order=created_at.desc&limit=100',
  )) as GuildSnapshotRecord[];
  if (rows.length > SNAPSHOT_RETENTION_COUNT) {
    const keep = retainedSnapshots(rows);
    const keepIds = keep.map((row) => row.id).join(',');
    await db(
      'guild_snapshots?guild_id=eq.' + encodeURIComponent(guildId) + '&id=not.in.(' + keepIds + ')',
      { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
    );
    return keep;
  }
  return rows;
}

export async function getGuildSnapshot(guildId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const rows = (await db(
    'guild_snapshots?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&id=eq.' +
      id +
      '&select=id,created_at,byte_size,snapshot&limit=1',
  )) as (GuildSnapshotRecord & { snapshot: import('./snapshots.js').GuildStructureSnapshot })[];
  const row = rows[0];
  return row
    ? {
        ...row,
        snapshot: decodeSnapshot(row.snapshot) as import('./snapshots.js').GuildStructureSnapshot,
      }
    : null;
}

export async function createGuildSnapshot(
  guildId: string,
  snapshot: object,
  byteSize: number,
): Promise<GuildSnapshotRecord> {
  const rows = (await db('guild_snapshots?select=id,created_at,byte_size', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      guild_id: guildId,
      snapshot: encodeSnapshot(snapshot),
      byte_size: byteSize,
    }),
  })) as GuildSnapshotRecord[];
  const saved = rows[0];
  if (!saved) throw new Error('Supabase did not return the saved snapshot.');
  await listGuildSnapshots(guildId);
  return saved;
}

type UserDataDeletionOperation = {
  label: string;
  path: string;
  method: 'DELETE' | 'PATCH';
  body?: Record<string, unknown>;
};

export const ANTINUKE_CASE_RETENTION_DAYS = 90;
export const RAID_EVENT_RETENTION_DAYS = 90;

export async function deleteExpiredAntiNukeCases(now = new Date()) {
  const cutoff = new Date(
    now.getTime() - ANTINUKE_CASE_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  await db('antinuke_cases?created_at=lt.' + encodeURIComponent(cutoff), {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });
  const raidCutoff = new Date(
    now.getTime() - RAID_EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  try {
    await db('raid_events?created_at=lt.' + encodeURIComponent(raidCutoff), {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    });
  } catch (error) {
    if (!isMissingGuildDataTableError(error)) throw error;
  }
  return cutoff;
}

export function userDataOperations(userId: string): UserDataDeletionOperation[] {
  const id = encodeURIComponent(userId);
  return [
    {
      label: 'dm_ai_usage',
      path: 'dm_ai_usage?user_id=eq.' + id,
      method: 'DELETE',
    },
    {
      label: 'community_early_supporters',
      path: 'community_early_supporters?user_id=eq.' + id,
      method: 'DELETE',
    },
    {
      label: 'dm_ai_consents',
      path: 'dm_ai_consents?user_id=eq.' + id,
      method: 'DELETE',
    },
    {
      label: 'tickets_cases submitted by user (transcripts cascade)',
      path: 'tickets_cases?user_id=eq.' + id,
      method: 'DELETE',
    },
    {
      label: 'tickets_cases staff assignment',
      path: 'tickets_cases?assigned_staff_id=eq.' + id,
      method: 'PATCH',
      body: { assigned_staff_id: null },
    },
    {
      label: 'raid_events member reference',
      path: 'raid_events?member_id=eq.' + id,
      method: 'PATCH',
      body: { member_id: 'deleted-user' },
    },
    {
      label: 'raid_events actor reference',
      path: 'raid_events?actor_id=eq.' + id,
      method: 'PATCH',
      body: { actor_id: 'deleted-user' },
    },
    {
      label: 'restore_delegates user',
      path: 'restore_delegates?user_id=eq.' + id,
      method: 'DELETE',
    },
    {
      label: 'ban_evasion_signals source user',
      path: 'ban_evasion_signals?source_user_id=eq.' + id,
      method: 'DELETE',
    },
    {
      label: 'security_playbooks actor reference',
      path: 'security_playbooks?actor_id=eq.' + id,
      method: 'PATCH',
      body: { actor_id: 'deleted-user' },
    },
    {
      label: 'security_playbooks target reference',
      path: 'security_playbooks?target_id=eq.' + id,
      method: 'PATCH',
      body: { target_id: 'deleted-user' },
    },
    {
      label: 'bot_screening_cases adder reference',
      path: 'bot_screening_cases?added_by=eq.' + id,
      method: 'PATCH',
      body: { added_by: 'deleted-user' },
    },
    {
      label: 'bot_screening_cases bot reference',
      path: 'bot_screening_cases?bot_id=eq.' + id,
      method: 'PATCH',
      body: { bot_id: 'deleted-user' },
    },
    {
      label: 'bot_screening_settings editor reference',
      path: 'bot_screening_settings?updated_by=eq.' + id,
      method: 'PATCH',
      body: { updated_by: 'deleted-user' },
    },
    {
      label: 'ghost_ping_settings editor reference',
      path: 'ghost_ping_settings?updated_by=eq.' + id,
      method: 'PATCH',
      body: { updated_by: 'deleted-user' },
    },
    {
      label: 'join_gate_pending user reference',
      path: 'join_gate_pending?user_id=eq.' + id,
      method: 'DELETE',
    },
    {
      label: 'antinuke_trusted_users',
      path: 'antinuke_trusted_users?user_id=eq.' + id,
      method: 'DELETE',
    },
    {
      label: 'antinuke_cases owner response reference',
      path: 'antinuke_cases?owner_responded_by=eq.' + id,
      method: 'PATCH',
      body: { owner_responded_by: 'deleted-user' },
    },
    {
      label: 'mod_cases moderator reference',
      path: 'mod_cases?moderator_id=eq.' + id,
      method: 'PATCH',
      body: { moderator_id: 'deleted-user' },
    },
    {
      label: 'mod_roles editor reference',
      path: 'mod_roles?added_by=eq.' + id,
      method: 'PATCH',
      body: { added_by: 'deleted-user' },
    },
    {
      label: 'mod_settings editor reference',
      path: 'mod_settings?updated_by=eq.' + id,
      method: 'PATCH',
      body: { updated_by: 'deleted-user' },
    },
    {
      label: 'antinuke_cases reversion reference',
      path: 'antinuke_cases?reverted_by=eq.' + id,
      method: 'PATCH',
      body: { reverted_by: 'deleted-user' },
    },
    {
      label: 'dashboard_change_history actor reference',
      path: 'dashboard_change_history?actor_id=eq.' + id,
      method: 'PATCH',
      body: { actor_id: 'deleted-user', actor_username: null },
    },
    {
      label: 'guild_snapshot_settings editor reference',
      path: 'guild_snapshot_settings?updated_by=eq.' + id,
      method: 'PATCH',
      body: { updated_by: 'deleted-user' },
    },
    {
      label: 'guild_settings editor reference',
      path: 'guild_settings?updated_by=eq.' + id,
      method: 'PATCH',
      body: { updated_by: 'deleted-user' },
    },
    {
      label: 'guild_security_presets editor reference',
      path: 'guild_security_presets?updated_by=eq.' + id,
      method: 'PATCH',
      body: { updated_by: 'deleted-user' },
    },
    {
      label: 'antinuke_settings editor reference',
      path: 'antinuke_settings?updated_by=eq.' + id,
      method: 'PATCH',
      body: { updated_by: null },
    },
  ];
}

/** Replaces Discord IDs (snowflakes) of other people in transcript text. */
export function redactOtherDiscordIds(text: string, userId: string) {
  return text.replace(/\b\d{17,20}\b/g, (match) => (match === userId ? match : '[other-user]'));
}

const EXPORT_REFERENCE_FIELDS = ['id', 'guild_id', 'created_at', 'updated_at'];

/**
 * GDPR art. 15/20 export. Same scope as deleteUserData. Rows the user owns
 * (the ones deletion removes) are exported in full. Rows that only reference
 * the user as an editor/actor are reduced to ids, timestamps and the matching
 * column, so other users' data in those rows is never exported.
 */
export async function exportUserData(userId: string) {
  const sections: Record<string, unknown[]> = {};
  const skipped: string[] = [];
  for (const operation of userDataOperations(userId)) {
    const [table, filter] = operation.path.split('?');
    const column = filter.split('=')[0];
    try {
      const rows = (await db(operation.path)) as Record<string, unknown>[];
      if (!Array.isArray(rows) || !rows.length) continue;
      const fields = [...EXPORT_REFERENCE_FIELDS, column];
      const projected =
        operation.method === 'DELETE'
          ? rows
          : rows.map((row) =>
              Object.fromEntries(fields.filter((key) => key in row).map((key) => [key, row[key]])),
            );
      sections[operation.label] = projected;
      if (table === 'tickets_cases' && column === 'user_id') {
        const ids = rows.map((row) => Number(row.id)).filter(Number.isFinite);
        if (ids.length) {
          const transcripts = await db(
            'tickets_transcripts?case_id=in.(' + ids.join(',') + ')&order=created_at.asc',
          );
          sections['tickets_transcripts of tickets submitted by user'] = Array.isArray(transcripts)
            ? transcripts.map((row: Record<string, unknown>) => ({
                ...row,
                content: redactOtherDiscordIds(String(row.content ?? ''), userId),
              }))
            : [];
        }
      }
    } catch (error) {
      if (!isMissingGuildDataTableError(error)) throw error;
      skipped.push(operation.label);
    }
  }
  return {
    format: 'hexguard-personal-data-export/v1',
    generatedAt: new Date().toISOString(),
    discordUserId: userId,
    note: 'Data linked to your Discord ID, same scope as "Delete my personal data". Rows where you only appear as an editor show the reference, not other users\' data.',
    data: sections,
    skippedTables: skipped,
  };
}

export async function deleteUserData(userId: string) {
  const operations = userDataOperations(userId);
  const completed: string[] = [];
  const skipped: string[] = [];
  for (const operation of operations) {
    try {
      await db(operation.path, {
        method: operation.method,
        headers: { Prefer: 'return=minimal' },
        ...(operation.body ? { body: JSON.stringify(operation.body) } : {}),
      });
      completed.push(operation.label);
    } catch (error) {
      if (!isMissingGuildDataTableError(error)) throw error;
      skipped.push(operation.label);
    }
  }
  return { completed, skipped };
}

export async function recordDashboardChange(
  guildId: string,
  actor: { id: string; username: string },
  action: string,
  summary: string,
  details: Record<string, unknown>,
) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  try {
    await db('dashboard_change_history', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        guild_id: guildId,
        actor_id: actor.id,
        actor_username: actor.username,
        action,
        summary,
        details,
      }),
    });
  } catch (error) {
    console.warn('No se pudo guardar el historial de cambios del panel:', error);
  }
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
async function getGuildAuditHistoryRetentionDays(guildId: string) {
  try {
    const rows = await db(
      'guild_settings?guild_id=eq.' +
        encodeURIComponent(guildId) +
        '&select=audit_history_retention_days',
    );
    return normalizeAuditHistoryRetentionDays(rows[0]?.audit_history_retention_days);
  } catch (error) {
    console.warn(
      isMissingAuditHistoryRetentionColumnError(error)
        ? 'No está instalada la columna de retención; se desactiva el borrado automático del historial.'
        : 'No se pudo cargar la retención; se desactiva el borrado automático del historial:',
      error,
    );
    return DEFAULT_AUDIT_HISTORY_RETENTION_DAYS;
  }
}

async function pruneAuditHistory(guildId: string, retentionDays: number) {
  const cutoff = getAuditHistoryCutoff(normalizeAuditHistoryRetentionDays(retentionDays));
  if (!cutoff) return;
  await db(
    'audit_history?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&created_at=lt.' +
      encodeURIComponent(cutoff),
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
  );
}

/** Marker for findings saved in base form, so each reader can localize them. */
const BASE_TEXT = 'base';
export function markBaseFindings(findings: Finding[]) {
  return findings.map((f) => ({ ...f, i18n: BASE_TEXT }));
}
/** Localize base findings for one reader; older rows (already localized) stay as saved. */
export function localizeStoredFindings(findings: unknown, locale: 'es' | 'en') {
  if (!Array.isArray(findings)) return findings;
  return findings.map((f: Finding & { i18n?: string }) => {
    if (f?.i18n !== BASE_TEXT) return f;
    const { i18n: _marker, ...base } = f;
    void _marker;
    return localizeAuditFindings([base as Finding], locale)[0];
  });
}
export async function saveAuditHistory(
  guildId: string,
  guildName: string,
  score: number,
  findings: unknown,
) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  const retentionDays = await getGuildAuditHistoryRetentionDays(guildId);
  try {
    await pruneAuditHistory(guildId, retentionDays);
  } catch (error) {
    console.warn('No se pudo aplicar la retención del historial de auditorías:', error);
  }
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
function ticketError(locale: string, english: string, spanish: string) {
  return locale.toLowerCase().startsWith('es') ? spanish : english;
}

type TicketDashboardSettings = {
  staffRoleIds: string[];
  cooldowns: { appeal: number; report: number; support: number };
  departments: Record<
    'appeal' | 'report' | 'support',
    { enabled: boolean; channelId: string | null }
  >;
};

export function validateTicketDashboardSettings(
  data: Record<string, unknown>,
  guild: Guild,
  locale = 'en',
): { value: TicketDashboardSettings } | { error: string } {
  const departmentKeys = ['appeal', 'report', 'support'] as const;
  const staffRoleIds = data.staffRoleIds;
  if (
    !Array.isArray(staffRoleIds) ||
    staffRoleIds.length > 5 ||
    staffRoleIds.some(
      (id) =>
        typeof id !== 'string' ||
        !/^\d{17,20}$/.test(id) ||
        id === guild.id ||
        !guild.roles.cache.has(id),
    ) ||
    new Set(staffRoleIds).size !== staffRoleIds.length
  ) {
    return {
      error: ticketError(
        locale,
        'Select up to five existing, unique staff roles from this server.',
        'Selecciona hasta cinco roles de staff existentes y únicos de este servidor.',
      ),
    };
  }

  const cooldowns = data.cooldowns;
  if (
    !cooldowns ||
    typeof cooldowns !== 'object' ||
    Array.isArray(cooldowns) ||
    Object.keys(cooldowns).length !== departmentKeys.length ||
    departmentKeys.some(
      (key) =>
        !Number.isSafeInteger((cooldowns as Record<string, unknown>)[key]) ||
        (cooldowns as Record<string, number>)[key] < 0 ||
        (cooldowns as Record<string, number>)[key] > 2_592_000,
    )
  ) {
    return {
      error: ticketError(
        locale,
        'Cooldowns must be whole seconds between 0 and 30 days.',
        'Los tiempos de espera deben ser segundos enteros entre 0 y 30 días.',
      ),
    };
  }

  const departments = data.departments;
  if (
    !departments ||
    typeof departments !== 'object' ||
    Array.isArray(departments) ||
    Object.keys(departments).length !== departmentKeys.length
  ) {
    return {
      error: ticketError(
        locale,
        'Configure all three ticket departments.',
        'Configura los tres departamentos de tickets.',
      ),
    };
  }

  const normalized = {} as TicketDashboardSettings['departments'];
  for (const key of departmentKeys) {
    const entry = (departments as Record<string, unknown>)[key];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return {
        error: ticketError(
          locale,
          'Invalid department configuration.',
          'La configuración de un departamento no es válida.',
        ),
      };
    }
    const value = entry as Record<string, unknown>;
    if (typeof value.enabled !== 'boolean') {
      return {
        error: ticketError(
          locale,
          'Each department must have an enabled state.',
          'Cada departamento debe indicar si está activado.',
        ),
      };
    }
    const channelId = value.channelId;
    if (channelId !== null && (typeof channelId !== 'string' || !/^\d{17,20}$/.test(channelId))) {
      return {
        error: ticketError(
          locale,
          'Choose a valid text channel for each configured department.',
          'Selecciona un canal de texto válido para cada departamento configurado.',
        ),
      };
    }
    if (value.enabled && !channelId) {
      return {
        error: ticketError(
          locale,
          'An enabled department needs a panel channel.',
          'Los departamentos activos necesitan un canal para el panel.',
        ),
      };
    }
    if (channelId) {
      const channel = guild.channels.cache.get(channelId);
      if (!channel || channel.type !== ChannelType.GuildText) {
        return {
          error: ticketError(
            locale,
            'Panel channels must be existing text channels in this server.',
            'Los canales del panel deben ser canales de texto existentes en este servidor.',
          ),
        };
      }
    }
    normalized[key] = { enabled: value.enabled, channelId: channelId as string | null };
  }

  return {
    value: {
      staffRoleIds: [...staffRoleIds] as string[],
      cooldowns: {
        appeal: (cooldowns as Record<string, number>).appeal,
        report: (cooldowns as Record<string, number>).report,
        support: (cooldowns as Record<string, number>).support,
      },
      departments: normalized,
    },
  };
}

export type SavedSecurityPresetState = {
  activePreset: SecurityPresetName | null;
  previousPreset: SecurityPresetName | null;
  previousSnapshot: SecurityPresetSnapshot | null;
};
function isSecurityPresetName(value: unknown): value is SecurityPresetName {
  return value === 'watch' || value === 'protect' || value === 'bunker';
}
function isSecurityPresetSnapshot(value: unknown): value is SecurityPresetSnapshot {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return Boolean(
    candidate.antiNuke &&
    typeof candidate.antiNuke === 'object' &&
    candidate.raid &&
    typeof candidate.raid === 'object',
  );
}
/** Dashboard log channel, else the one saved by /setup for Anti-nuke, else Raid Mode. */
async function resolveFixLogChannelId(guildId: string): Promise<string | null> {
  const key = encodeURIComponent(guildId);
  for (const table of ['guild_settings', 'antinuke_settings', 'raid_settings']) {
    const rows = await db(table + '?guild_id=eq.' + key + '&select=log_channel_id');
    const value = rows[0]?.log_channel_id;
    if (typeof value === 'string' && value) return value;
  }
  return null;
}

export async function getSecurityPresetConfiguration(guildId: string): Promise<{
  snapshot: SecurityPresetSnapshot;
  state: SavedSecurityPresetState;
}> {
  const [antiRows, raidRows, presetRows] = await Promise.all([
    db(
      'antinuke_settings?guild_id=eq.' +
        encodeURIComponent(guildId) +
        '&select=enabled,log_channel_id,channel_delete_threshold,channel_create_threshold,role_delete_threshold,role_create_threshold,ban_kick_threshold,window_seconds,cooldown_seconds,actions_enabled,dry_run,response_action,quarantine_role_id,timeout_minutes,rollback_mode',
    ),
    (async () => {
      try {
        return await db(
          'raid_settings?guild_id=eq.' +
            encodeURIComponent(guildId) +
            '&select=enabled,join_threshold,window_seconds,min_account_age_days,auto_lockdown,new_account_action,log_channel_id,mention_raid_protection_enabled,mention_total_limit,message_flood_enabled,message_flood_threshold,message_flood_window_seconds,repeated_message_threshold,repeated_message_window_seconds,webhook_spam_threshold,webhook_spam_window_seconds,message_flood_timeout_minutes,webhook_spam_action',
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!/42703|PGRST204|column .* does not exist|schema cache/i.test(message)) throw error;
        return db(
          'raid_settings?guild_id=eq.' +
            encodeURIComponent(guildId) +
            '&select=enabled,join_threshold,window_seconds,min_account_age_days,auto_lockdown,new_account_action,log_channel_id',
        );
      }
    })(),
    db(
      'guild_security_presets?guild_id=eq.' +
        encodeURIComponent(guildId) +
        '&select=active_preset,previous_preset,previous_snapshot',
    ),
  ]);
  const anti = antiRows[0] ?? {};
  const raid = raidRows[0] ?? {};
  const saved = presetRows[0] ?? {};
  const responseAction = ['none', 'remove-roles', 'quarantine', 'timeout', 'kick', 'ban'].includes(
    anti.response_action,
  )
    ? anti.response_action
    : 'none';
  const snapshot: SecurityPresetSnapshot = {
    antiNuke: {
      ...DEFAULT_ANTINUKE_SETTINGS,
      enabled: anti.enabled === true,
      logChannelId: typeof anti.log_channel_id === 'string' ? anti.log_channel_id : null,
      channelDeleteThreshold: Number(anti.channel_delete_threshold ?? 3),
      channelCreateThreshold: Number(anti.channel_create_threshold ?? 5),
      roleDeleteThreshold: Number(anti.role_delete_threshold ?? 3),
      roleCreateThreshold: Number(anti.role_create_threshold ?? 5),
      banKickThreshold: Number(anti.ban_kick_threshold ?? 5),
      windowSeconds: Number(anti.window_seconds ?? 60),
      cooldownSeconds: Number(anti.cooldown_seconds ?? 60),
      trustedUserIds: [],
      trustedRoleIds: [],
      actionsEnabled: anti.actions_enabled === true,
      dryRun: anti.dry_run !== false,
      responseAction: responseAction as AntiNukeSettings['responseAction'],
      quarantineRoleId:
        typeof anti.quarantine_role_id === 'string' ? anti.quarantine_role_id : null,
      timeoutMinutes: Number(anti.timeout_minutes ?? 60),
    },
    raid: {
      enabled: raid.enabled === true,
      joinThreshold: Number(raid.join_threshold ?? DEFAULT_RAID_SETTINGS.joinThreshold),
      windowSeconds: Number(raid.window_seconds ?? DEFAULT_RAID_SETTINGS.windowSeconds),
      minAccountAgeDays: Number(
        raid.min_account_age_days ?? DEFAULT_RAID_SETTINGS.minAccountAgeDays,
      ),
      autoLockdown: raid.auto_lockdown === true,
      newAccountAction: raid.new_account_action === 'timeout' ? 'timeout' : 'alert_only',
      logChannelId: typeof raid.log_channel_id === 'string' ? raid.log_channel_id : null,
      mentionRaidProtectionEnabled:
        raid.mention_raid_protection_enabled ?? DEFAULT_RAID_SETTINGS.mentionRaidProtectionEnabled,
      mentionTotalLimit: Number(
        raid.mention_total_limit ?? DEFAULT_RAID_SETTINGS.mentionTotalLimit,
      ),
      messageFloodEnabled: raid.message_flood_enabled ?? DEFAULT_RAID_SETTINGS.messageFloodEnabled,
      messageFloodThreshold: Number(
        raid.message_flood_threshold ?? DEFAULT_RAID_SETTINGS.messageFloodThreshold,
      ),
      messageFloodWindowSeconds: Number(
        raid.message_flood_window_seconds ?? DEFAULT_RAID_SETTINGS.messageFloodWindowSeconds,
      ),
      repeatedMessageThreshold: Number(
        raid.repeated_message_threshold ?? DEFAULT_RAID_SETTINGS.repeatedMessageThreshold,
      ),
      repeatedMessageWindowSeconds: Number(
        raid.repeated_message_window_seconds ?? DEFAULT_RAID_SETTINGS.repeatedMessageWindowSeconds,
      ),
      webhookSpamThreshold: Number(
        raid.webhook_spam_threshold ?? DEFAULT_RAID_SETTINGS.webhookSpamThreshold,
      ),
      webhookSpamWindowSeconds: Number(
        raid.webhook_spam_window_seconds ?? DEFAULT_RAID_SETTINGS.webhookSpamWindowSeconds,
      ),
      timeoutMinutes: Number(
        raid.message_flood_timeout_minutes ?? DEFAULT_RAID_SETTINGS.timeoutMinutes,
      ),
      webhookSpamAction:
        raid.webhook_spam_action === 'alert_only' ? 'alert_only' : 'delete-webhook',
    } satisfies RaidSettings,
  };
  return {
    snapshot,
    state: {
      activePreset: isSecurityPresetName(saved.active_preset) ? saved.active_preset : null,
      previousPreset: isSecurityPresetName(saved.previous_preset) ? saved.previous_preset : null,
      previousSnapshot: isSecurityPresetSnapshot(saved.previous_snapshot)
        ? (saved.previous_snapshot as SecurityPresetSnapshot)
        : null,
    },
  };
}
export function validateSecurityPresetTarget(
  guild: Guild,
  target: SecurityPresetSnapshot,
): string | null {
  return getSecurityPresetRequirementErrors(guild, target)[0] ?? null;
}

export async function applySecurityPresetFromWizard(
  guild: Guild,
  guildId: string,
  actor: { id: string; username: string },
  preset: SecurityPresetName,
  before: SecurityPresetSnapshot,
  beforeState: SavedSecurityPresetState,
  target: SecurityPresetSnapshot,
): Promise<void> {
  const { snapshot: latest, state: latestState } = await getSecurityPresetConfiguration(guildId);
  const conflict = securityPresetConflict(before, beforeState, latest, latestState);
  if (conflict) {
    throw new Error(
      'Security settings changed during setup (' +
        conflict.changed.join(', ') +
        '). Run /setup again to review a fresh preview.',
    );
  }
  const requirementError = validateSecurityPresetTarget(guild, target);
  if (requirementError) throw new Error(requirementError);
  // Same rule as the dashboard: presets do not touch the trust lists or rollback mode.
  const weakened = weakenedAntiNukeProtections(latest.antiNuke, {
    ...target.antiNuke,
    trustedUserIds: [],
    trustedRoleIds: [],
    rollbackMode: latest.antiNuke.rollbackMode,
  });
  if (weakened.length && !(await canRestore(guild, actor.id)))
    throw new Error(trustedAdminRequired(guild.preferredLocale));
  await db('rpc/apply_guild_security_preset', {
    method: 'POST',
    body: JSON.stringify({
      p_guild_id: guildId,
      p_active_preset: preset,
      p_anti_nuke: target.antiNuke,
      p_raid: target.raid,
      p_previous_preset: beforeState.activePreset,
      p_previous_snapshot: before,
      p_updated_by: actor.id,
    }),
  });
  antiNukeSettingsLoader.clear(guildId);
  invalidateRaidSettingsCache(guildId);
  await recordDashboardChange(
    guildId,
    actor,
    'security_preset.applied',
    'Security preset applied through /setup: ' + preset,
    {
      preset,
      changes: describeSecurityPresetChanges(before, target),
    },
  );
}

function isMissingSecurityPresetSchemaError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    isMissingGuildDataTableError(error) ||
    message.includes('PGRST202') ||
    message.includes('Could not find the function') ||
    message.includes('apply_guild_security_preset')
  );
}

class InvalidDashboardInputError extends Error {}

export function startDashboardServer(
  client: Client,
  port = Number(process.env.PORT ?? 3000),
): Server {
  const startedAt = Date.now();
  const server = createServer(async (req, res) => {
    for (const [name, value] of Object.entries(DASHBOARD_SECURITY_HEADERS)) {
      res.setHeader(name, value);
    }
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
          'Content-Security-Policy': dashboardPageCsp(html),
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'same-origin',
        });
        res.end(html);
        return;
      }
      const dashboardAsset = req.method === 'GET' ? DASHBOARD_ASSETS[url.pathname] : undefined;
      if (dashboardAsset) {
        const body = await readFile(new URL('../docs/' + dashboardAsset.file, import.meta.url));
        res.writeHead(200, {
          'Content-Type': dashboardAsset.type,
          'Cache-Control': 'public, max-age=300',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(body);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/live') {
        res.writeHead(200, {
          'Content-Type': 'text/plain',
          'Cache-Control': 'no-store',
          'X-Hexguard-Version': BUILD_INFO.version,
          'X-Hexguard-Commit': BUILD_INFO.commit,
        });
        res.end('ok');
        return;
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/health') {
        const health = getHealthStatus(client.isReady(), startedAt);
        res.writeHead(health.status, {
          'Content-Type': 'text/plain',
          'Cache-Control': 'no-store',
          'X-Hexguard-Version': BUILD_INFO.version,
          'X-Hexguard-Commit': BUILD_INFO.commit,
        });
        res.end(req.method === 'HEAD' ? undefined : health.body);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/founding.json') {
        const status = await getFoundingStatus();
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=60',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(JSON.stringify(status));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/version') {
        json(res, 200, {
          ...BUILD_INFO,
          commands: runtimeStatus.commands,
          messageContent: messageContentEnabled(),
        });
        return;
      }
      if (req.method === 'OPTIONS' && url.pathname === '/auth/turnstile') {
        const origin = req.headers.origin;
        if (!allowedTurnstileOrigin(origin)) {
          json(res, 403, { error: 'Turnstile origin is not allowed' });
          return;
        }
        setTurnstileCors(res, origin);
        res.writeHead(204, {
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        res.end();
        return;
      }
      if (req.method === 'POST' && url.pathname === '/auth/turnstile') {
        const origin = req.headers.origin;
        if (!allowedTurnstileOrigin(origin)) {
          json(res, 403, { error: 'Turnstile origin is not allowed' });
          return;
        }
        setTurnstileCors(res, origin);
        const secret = process.env.TURNSTILE_SECRET_KEY;
        if (!secret) {
          json(res, 503, { error: 'Turnstile verification is not configured' });
          return;
        }
        const data = await readBody(req);
        const token = typeof data.token === 'string' ? data.token : '';
        if (!token || token.length > 2048) {
          json(res, 400, { error: 'A valid Turnstile token is required' });
          return;
        }
        const forwardedIp = req.headers['cf-connecting-ip'];
        const remoteIp = typeof forwardedIp === 'string' ? forwardedIp : req.socket.remoteAddress;
        const verified = await verifyTurnstileToken(token, secret, remoteIp);
        if (!verified) {
          json(res, 403, { error: 'Turnstile verification failed. Please try again.' });
          return;
        }
        const now = Date.now();
        for (const [ticket, expiry] of turnstileProofs) {
          if (expiry <= now) turnstileProofs.delete(ticket);
        }
        const ticket = randomBytes(32).toString('base64url');
        turnstileProofs.set(ticket, now + TURNSTILE_PROOF_TTL);
        json(res, 200, { ok: true, ticket });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/auth/discord') {
        const ticket = url.searchParams.get('turnstile_ticket') ?? '';
        const ticketExpiry = turnstileProofs.get(ticket);
        turnstileProofs.delete(ticket);
        if (!ticket || !ticketExpiry || ticketExpiry <= Date.now()) {
          res.writeHead(302, { Location: TURNSTILE_LOGIN_URL, 'Cache-Control': 'no-store' });
          res.end();
          return;
        }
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
        const state = randomBytes(32).toString('base64url');
        const stateExpiry = Date.now() + STATE_TTL;
        setCookie(
          res,
          'hexguard_oauth_state',
          signOAuthState(state, stateExpiry, process.env.SESSION_SECRET!),
          300,
          'Lax',
        );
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
          cookie = parseCookies(req).hexguard_oauth_state;
        clearCookie(res, 'hexguard_oauth_state', 'Lax');
        if (
          !state ||
          !cookie ||
          !process.env.SESSION_SECRET ||
          !verifyOAuthState(cookie, state, process.env.SESSION_SECRET)
        ) {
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
        const user = (await ur.json()) as { id: string; username: string; avatar: string | null };
        const session: DashboardSession = {
          user,
          accessToken: tok.access_token,
          csrf: randomBytes(24).toString('base64url'),
          expiresAt: Date.now() + SESSION_TTL,
        };
        const sessionCookie = encryptDashboardSession(session, process.env.SESSION_SECRET!);
        if (sessionCookie.length > 4096) {
          json(res, 500, { error: 'Dashboard session payload is too large' });
          return;
        }
        setCookie(res, 'hexguard_session', sessionCookie, SESSION_TTL / 1000, 'Lax');
        res.writeHead(302, { Location: '/dashboard', 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      if (req.method === 'POST' && url.pathname === '/auth/logout') {
        const current = getSession(req);
        if (
          (req.headers.origin && req.headers.origin !== 'https://' + req.headers.host) ||
          !current ||
          !safeTokenEqual(req.headers['x-csrf-token'], current.value.csrf)
        ) {
          json(res, 403, { error: 'CSRF validation failed' });
          return;
        }
        guildCache.clear(current.id);
        clearCookie(res, 'hexguard_session', 'Lax');
        revokeDiscordAccessToken(current.value.accessToken);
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
      if (req.method === 'GET' && url.pathname === '/api/privacy/export') {
        if (!safeTokenEqual(req.headers['x-csrf-token'], current.value.csrf)) {
          json(res, 403, { error: 'CSRF validation failed' });
          return;
        }
        if (!exportRateLimiter.allow(current.value.user.id)) {
          json(res, 429, {
            error: 'You can download your data once every 24 hours. Try again later.',
          });
          return;
        }
        const exported = await exportUserData(current.value.user.id);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="hexguard-my-data.json"',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(JSON.stringify(exported, null, 2));
        return;
      }
      if (req.method === 'DELETE' && url.pathname === '/api/privacy/data') {
        if (
          !validGuildDataDeletionMutation(
            req.headers.origin,
            req.headers.host,
            req.headers['x-csrf-token'],
            current.value.csrf,
          )
        ) {
          json(res, 403, { error: 'Origin or CSRF validation failed' });
          return;
        }
        const data = await readBody(req);
        if (data.confirmation !== 'DELETE MY DATA') {
          json(res, 400, { error: 'Type DELETE MY DATA to confirm' });
          return;
        }
        const result = await deleteUserData(current.value.user.id);
        guildCache.clear(current.id);
        clearCookie(res, 'hexguard_session', 'Lax');
        revokeDiscordAccessToken(current.value.accessToken);
        json(res, 200, { ok: true, deleted: result.completed, skipped: result.skipped });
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
      const match = url.pathname.match(
        /^\/api\/guilds\/(\d+)(?:\/(settings|history|changes|channels|tickets|data|raid|antinuke|antinuke\/cases|presets|presets\/preview|presets\/confirm|audit|fix\/actions|fix\/preview|fix\/confirm|fix\/undo|invites))?$/,
      );
      if (match) {
        const id = match[1]!,
          section = match[2] ?? 'overview',
          guild = await authorized(client, { ...current.value, id: current.id }, id);
        if (!guild) {
          json(res, 403, { error: 'Manage Server required and Hexguard must be in the server' });
          return;
        }
        const serverGuild = client.guilds.cache.get(id);
        if (!serverGuild) {
          json(res, 403, { error: 'Hexguard must be present in this server' });
          return;
        }
        if (section === 'invites' && (req.method === 'GET' || req.method === 'POST')) {
          const spanish = (req.headers['accept-language'] ?? '').toLowerCase().startsWith('es');
          const say = (en: string, es: string) => (spanish ? es : en);
          const canApprove = await canRestore(serverGuild, current.value.user.id);
          if (
            req.method === 'POST' &&
            !validDashboardMutation(
              req.headers.origin,
              req.headers.host,
              req.headers['x-csrf-token'],
              current.value.csrf,
            )
          ) {
            json(res, 403, { error: 'CSRF validation failed' });
            return;
          }
          let change: { code: string; approved: boolean } | null = null;
          if (req.method === 'POST') {
            const body = await readBody(req);
            if (!isInviteCode(body.code) || typeof body.approved !== 'boolean') {
              json(res, 400, { error: say('Invalid invite.', 'Invitación no válida.') });
              return;
            }
            change = { code: body.code, approved: body.approved };
          }
          // Approving hides an audit warning; removing an approval only makes the audit stricter.
          if (change?.approved && !canApprove) {
            json(res, 403, {
              error: say(
                'Only the server owner or a trusted admin (/antinuke delegate) can approve permanent invites.',
                'Solo el propietario o un admin de confianza (/antinuke delegate) puede aprobar invitaciones permanentes.',
              ),
            });
            return;
          }
          if (!serverGuild.members.me?.permissions.has(PermissionFlagsBits.ManageGuild)) {
            json(res, 409, {
              error: say(
                'Hexguard needs Manage Server to see the invites.',
                'Hexguard necesita Gestionar servidor para ver las invitaciones.',
              ),
            });
            return;
          }
          try {
            if (change) {
              const { code } = change;
              if (change.approved) {
                const invites = await listPermanentInvites(serverGuild, new Set());
                if (!invites.some((invite) => invite.code === code)) {
                  json(res, 404, {
                    error: say(
                      'This invite no longer exists or is not permanent.',
                      'Esta invitación ya no existe o no es permanente.',
                    ),
                  });
                  return;
                }
              }
              await setInviteApproval(id, code, change.approved);
              await recordDashboardChange(
                id,
                current.value.user,
                change.approved ? 'invite.approved' : 'invite.unapproved',
                (change.approved ? 'Permanent invite approved: ' : 'Invite approval removed: ') +
                  code,
                { code },
              );
              // Shown in Discord right away; a slow or missing log channel never delays the panel.
              if (change.approved)
                void logPrivilegedAction(
                  serverGuild,
                  current.value.user.id,
                  'Approved permanent invite `' + code + '` in the dashboard',
                );
            }
            const invites = await listPermanentInvites(serverGuild, await listApprovedInvites(id));
            json(res, 200, { invites, canApprove });
          } catch (error) {
            if (!(error instanceof ApprovedInvitesSchemaError)) throw error;
            json(res, 503, {
              error: say(
                'Approved invites are not installed yet. Apply supabase/approved-invites.sql first.',
                'Las invitaciones aprobadas aún no están instaladas. Aplica primero supabase/approved-invites.sql.',
              ),
            });
          }
          return;
        }
        if (req.method === 'GET' && section === 'raid') {
          const settings = await getRaidSettings(id);
          json(res, 200, { settings });
          return;
        }
        if (req.method === 'PATCH' && section === 'raid') {
          if (
            !validDashboardMutation(
              req.headers.origin,
              req.headers.host,
              req.headers['x-csrf-token'],
              current.value.csrf,
            )
          ) {
            json(res, 403, { error: 'Origin or CSRF validation failed' });
            return;
          }
          const data = await readBody(req);
          const previous = await getRaidSettings(id);
          const integer = (key: string, fallback: number, min: number, max: number) => {
            const value = data[key];
            if (value === undefined) return fallback;
            if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max)
              throw new InvalidDashboardInputError('Invalid ' + key + ' value');
            return value as number;
          };
          if (
            data.mentionRaidProtectionEnabled !== undefined &&
            typeof data.mentionRaidProtectionEnabled !== 'boolean'
          ) {
            json(res, 400, { error: 'mentionRaidProtectionEnabled must be boolean' });
            return;
          }
          if (
            data.messageFloodEnabled !== undefined &&
            typeof data.messageFloodEnabled !== 'boolean'
          ) {
            json(res, 400, { error: 'messageFloodEnabled must be boolean' });
            return;
          }
          if (
            data.webhookSpamAction !== undefined &&
            data.webhookSpamAction !== 'delete-webhook' &&
            data.webhookSpamAction !== 'alert_only'
          ) {
            json(res, 400, { error: 'Invalid webhookSpamAction' });
            return;
          }
          const settings: RaidSettings = {
            ...previous,
            mentionRaidProtectionEnabled:
              data.mentionRaidProtectionEnabled ?? previous.mentionRaidProtectionEnabled,
            mentionTotalLimit: integer('mentionTotalLimit', previous.mentionTotalLimit, 1, 50),
            messageFloodEnabled: data.messageFloodEnabled ?? previous.messageFloodEnabled,
            messageFloodThreshold: integer(
              'messageFloodThreshold',
              previous.messageFloodThreshold,
              2,
              30,
            ),
            messageFloodWindowSeconds: integer(
              'messageFloodWindowSeconds',
              previous.messageFloodWindowSeconds,
              2,
              60,
            ),
            repeatedMessageThreshold: integer(
              'repeatedMessageThreshold',
              previous.repeatedMessageThreshold,
              2,
              20,
            ),
            repeatedMessageWindowSeconds: integer(
              'repeatedMessageWindowSeconds',
              previous.repeatedMessageWindowSeconds,
              2,
              60,
            ),
            webhookSpamThreshold: integer(
              'webhookSpamThreshold',
              previous.webhookSpamThreshold,
              2,
              30,
            ),
            webhookSpamWindowSeconds: integer(
              'webhookSpamWindowSeconds',
              previous.webhookSpamWindowSeconds,
              2,
              60,
            ),
            timeoutMinutes: integer('timeoutMinutes', previous.timeoutMinutes, 0, 1440),
            webhookSpamAction: data.webhookSpamAction ?? previous.webhookSpamAction,
          };
          await saveRaidSettings(id, settings, current.value.user.id);
          await recordDashboardChange(
            id,
            current.value.user,
            'raid.message_protection.updated',
            'Raid message protection settings updated from dashboard',
            settings as unknown as Record<string, unknown>,
          );
          json(res, 200, { settings });
          return;
        }
        if (req.method === 'DELETE' && section === 'data') {
          if (
            !validGuildDataDeletionMutation(
              req.headers.origin,
              req.headers.host,
              req.headers['x-csrf-token'],
              current.value.csrf,
            )
          ) {
            json(res, 403, { error: 'Origin or CSRF validation failed' });
            return;
          }
          const data = await readBody(req);
          if (data.confirmation !== serverGuild.name) {
            json(res, 400, { error: 'Server name confirmation does not match' });
            return;
          }
          if (current.value.user.id !== serverGuild.ownerId) {
            json(res, 403, {
              error: (req.headers['accept-language'] ?? '').toLowerCase().startsWith('es')
                ? 'Solo el propietario del servidor puede borrar todos sus datos de Hexguard.'
                : "Only the server owner can delete all of the server's Hexguard data.",
            });
            return;
          }
          await logPrivilegedAction(
            serverGuild,
            current.value.user.id,
            'Deleted all Hexguard data for this server from the dashboard',
          );
          const result = await deleteGuildData(id);
          json(res, 200, {
            ok: true,
            deletedTables: result.deletedTables,
            skippedTables: result.skippedTables,
          });
          return;
        }
        if (req.method === 'DELETE' && section === 'history') {
          if (
            !validDashboardMutation(
              req.headers.origin,
              req.headers.host,
              req.headers['x-csrf-token'],
              current.value.csrf,
            )
          ) {
            json(res, 403, { error: 'CSRF validation failed' });
            return;
          }
          const deleted = await db('audit_history?guild_id=eq.' + encodeURIComponent(id), {
            method: 'DELETE',
            headers: { Prefer: 'return=representation' },
          });
          json(res, 200, { deletedCount: Array.isArray(deleted) ? deleted.length : 0 });
          return;
        }
        if (
          req.method === 'POST' &&
          [
            'audit',
            'fix/actions',
            'fix/preview',
            'fix/confirm',
            'fix/undo',
            'presets/preview',
            'presets/confirm',
          ].includes(section)
        ) {
          if (
            !validDashboardMutation(
              req.headers.origin,
              req.headers.host,
              req.headers['x-csrf-token'],
              current.value.csrf,
            )
          ) {
            json(res, 403, { error: 'CSRF validation failed' });
            return;
          }
          if (
            (section === 'presets/preview' || section === 'fix/preview') &&
            !previewRateLimiter.allow(current.value.user.id + ':' + id)
          ) {
            json(res, 429, {
              error: 'Too many preview requests. Wait a few seconds and try again.',
            });
            return;
          }
          if (section === 'presets/preview') {
            const data = await readBody(req);
            const { snapshot: before, state } = await getSecurityPresetConfiguration(id);
            const requested = data.preset;
            let target: SecurityPresetSnapshot;
            let undo = false;
            let activePresetAfter: SecurityPresetName | null;
            if (requested === 'previous') {
              if (!state.previousSnapshot) {
                json(res, 409, {
                  error: 'There is no previous security configuration available to restore.',
                  changed: [],
                });
                return;
              }
              target = state.previousSnapshot;
              undo = true;
              activePresetAfter = state.previousPreset;
            } else if (isSecurityPresetName(requested)) {
              const logChannelId =
                typeof data.logChannelId === 'string'
                  ? data.logChannelId
                  : (before.antiNuke.logChannelId ?? before.raid.logChannelId ?? '');
              const quarantineRoleId =
                typeof data.quarantineRoleId === 'string'
                  ? data.quarantineRoleId
                  : before.antiNuke.quarantineRoleId;
              target = buildSecurityPresetSnapshot(before, requested, {
                logChannelId,
                quarantineRoleId,
              });
              activePresetAfter = requested;
            } else {
              json(res, 400, {
                error: 'Choose Watch, Protect, Bunker or the previous configuration.',
              });
              return;
            }
            const requirementError = validateSecurityPresetTarget(serverGuild, target);
            if (requirementError) {
              json(res, 409, { error: requirementError, changed: [] });
              return;
            }
            const secret = process.env.SESSION_SECRET;
            if (!secret) {
              json(res, 503, { error: 'Dashboard signing is unavailable.' });
              return;
            }
            const options = {
              logChannelId:
                requested === 'previous'
                  ? null
                  : typeof data.logChannelId === 'string'
                    ? data.logChannelId
                    : (before.antiNuke.logChannelId ?? before.raid.logChannelId ?? ''),
              quarantineRoleId:
                requested === 'previous'
                  ? null
                  : typeof data.quarantineRoleId === 'string'
                    ? data.quarantineRoleId
                    : before.antiNuke.quarantineRoleId,
            };
            const token = signDashboardPresetToken(
              {
                sessionId: current.id,
                userId: current.value.user.id,
                guildId: id,
                preset: requested,
                expiresAt: Date.now() + DASHBOARD_FIX_TTL,
                fingerprint: securityFingerprint(before, { activePreset: state.activePreset }),
                before,
                beforeState: { activePreset: state.activePreset },
                options,
              },
              secret,
            );
            json(res, 200, {
              token,
              preset: requested,
              activePresetAfter,
              undo,
              changes: describeSecurityPresetChanges(before, target),
            });
            return;
          }
          if (section === 'presets/confirm') {
            const data = await readBody(req);
            const token = typeof data.token === 'string' ? data.token : '';
            const secret = process.env.SESSION_SECRET;
            const pending = secret ? verifyDashboardPresetToken(token, secret) : null;
            if (
              !pending ||
              pending.sessionId !== current.id ||
              pending.userId !== current.value.user.id ||
              pending.guildId !== id
            ) {
              json(res, 410, { error: 'Security preset preview expired. Request a new preview.' });
              return;
            }
            const { snapshot: latest, state: latestState } =
              await getSecurityPresetConfiguration(id);
            const latestFingerprint = securityFingerprint(latest, {
              activePreset: latestState.activePreset,
            });
            const conflict = securityPresetConflict(pending.before, pending.beforeState, latest, {
              activePreset: latestState.activePreset,
            });
            if (conflict || latestFingerprint !== pending.fingerprint) {
              const changed = conflict?.changed ?? [];
              console.warn('Security preset preview rejected because managed settings changed:', {
                guildId: id,
                preset: pending.preset,
                changed,
              });
              json(res, 409, {
                error:
                  'Settings changed after the preview. Review a fresh preview before confirming.',
                changed,
              });
              return;
            }
            const undo = pending.preset === 'previous';
            let target: SecurityPresetSnapshot;
            let activePresetAfter: SecurityPresetName | null;
            let previousPreset: SecurityPresetName | null;
            if (pending.preset === 'previous') {
              if (!latestState.previousSnapshot) {
                json(res, 409, {
                  error: 'There is no previous security configuration available to restore.',
                  changed: ['previousSnapshot'],
                });
                return;
              }
              target = latestState.previousSnapshot;
              activePresetAfter = latestState.previousPreset;
              previousPreset = latestState.previousPreset;
            } else {
              target = buildSecurityPresetSnapshot(latest, pending.preset, {
                logChannelId: pending.options.logChannelId ?? '',
                quarantineRoleId: pending.options.quarantineRoleId,
              });
              activePresetAfter = pending.preset;
              previousPreset = latestState.activePreset;
            }
            const requirementError = validateSecurityPresetTarget(serverGuild, target);
            if (requirementError) {
              json(res, 409, { error: requirementError, changed: [] });
              return;
            }
            // Presets do not touch the trust lists or rollback mode.
            const weakened = weakenedAntiNukeProtections(latest.antiNuke, {
              ...target.antiNuke,
              trustedUserIds: [],
              trustedRoleIds: [],
              rollbackMode: latest.antiNuke.rollbackMode,
            });
            if (weakened.length && !(await canRestore(serverGuild, current.value.user.id))) {
              json(res, 403, {
                error: trustedAdminRequired(req.headers['accept-language']),
                changed: [],
              });
              return;
            }
            await db('rpc/apply_guild_security_preset', {
              method: 'POST',
              body: JSON.stringify({
                p_guild_id: id,
                p_active_preset: activePresetAfter,
                p_anti_nuke: target.antiNuke,
                p_raid: target.raid,
                p_previous_preset: undo ? null : previousPreset,
                p_previous_snapshot: undo ? null : latest,
                p_updated_by: current.value.user.id,
              }),
            });
            antiNukeSettingsLoader.clear(id);
            invalidateRaidSettingsCache(id);
            await recordDashboardChange(
              id,
              current.value.user,
              undo ? 'security_preset.reverted' : 'security_preset.applied',
              undo
                ? 'Previous security configuration restored'
                : 'Security preset applied: ' + pending.preset,
              {
                preset: pending.preset,
                activePreset: activePresetAfter,
                changes: describeSecurityPresetChanges(pending.before, target),
              },
            );
            json(res, 200, {
              ok: true,
              activePreset: activePresetAfter,
              previousAvailable: !undo,
              settings: target,
            });
            return;
          }
          if (section === 'audit') {
            if (!auditRateLimiter.allow(current.value.user.id + ':' + id)) {
              json(res, 429, {
                error: 'Too many audit requests. Wait a few seconds and try again.',
              });
              return;
            }
            const snapshot = await collect(serverGuild, process.env.ENABLE_PRESENCES === 'true');
            const audit = runAudit(snapshot, undefined, await getGuildModules(id));
            await saveAuditHistory(
              id,
              serverGuild.name,
              audit.score,
              markBaseFindings(audit.findings),
            );
            const auditLocale = (req.headers['accept-language'] ?? '')
              .toLowerCase()
              .startsWith('es')
              ? 'es'
              : 'en';
            json(res, 200, {
              audit: {
                score: audit.score,
                findings: localizeAuditFindings(audit.findings, auditLocale),
                createdAt: new Date().toISOString(),
              },
            });
            return;
          }
          if (section === 'fix/actions') {
            const snapshot = await collect(serverGuild, process.env.ENABLE_PRESENCES === 'true');
            const locale = (req.headers['accept-language'] ?? '')
              .toString()
              .toLowerCase()
              .startsWith('es')
              ? 'es'
              : 'en';
            const modules = await getGuildModules(id);
            const actions = withoutEmptyRoleFixes(
              buildFixActions(snapshot, locale).filter((action) =>
                isFixActionModuleEnabled(action, modules),
              ),
              guildGrantable(serverGuild),
            );
            const logChannelId = await resolveFixLogChannelId(id);
            if (!logChannelId) {
              json(res, 409, {
                error: 'Configure a dashboard audit log channel before applying fixes',
              });
              return;
            }
            await getFixLogChannel(serverGuild, logChannelId);
            json(res, 200, {
              actions: actions.map((action) => ({
                id: action.id,
                kind: action.kind,
                title: action.title,
                description: action.description,
                requiresDoubleConfirmation:
                  action.kind === 'role-permissions' && action.requiresDoubleConfirmation,
              })),
            });
            return;
          }
          if (section === 'fix/preview') {
            const data = await readBody(req);
            if (typeof data.actionId !== 'string' || !data.actionId) {
              json(res, 400, { error: 'A valid actionId is required' });
              return;
            }
            const snapshot = await collect(serverGuild, process.env.ENABLE_PRESENCES === 'true');
            const locale = (req.headers['accept-language'] ?? '')
              .toString()
              .toLowerCase()
              .startsWith('es')
              ? 'es'
              : 'en';
            const action = buildFixActions(snapshot, locale).find(
              (item) => item.id === data.actionId,
            );
            if (!action) {
              json(res, 409, {
                error: 'This fix is no longer available. Refresh the action list.',
              });
              return;
            }
            if (!isFixActionModuleEnabled(action, await getGuildModules(id))) {
              json(res, 403, {
                error: MODULE_DISABLED_MESSAGE,
              });
              return;
            }
            if (action.kind === 'role-permissions' && !canManageRoles(guild)) {
              json(res, 403, { error: 'Manage Roles permission is required for role fixes' });
              return;
            }
            const logChannelId = await resolveFixLogChannelId(id);
            if (!logChannelId) {
              json(res, 409, {
                error: 'Configure a dashboard audit log channel before applying fixes',
              });
              return;
            }
            await getFixLogChannel(serverGuild, logChannelId);
            const token = randomBytes(24).toString('base64url');
            pendingDashboardFixes.set(token, {
              sessionId: current.id,
              userId: current.value.user.id,
              guildId: id,
              logChannelId,
              action,
              createdAt: Date.now(),
            });
            json(res, 200, {
              token,
              action: {
                id: action.id,
                kind: action.kind,
                title: action.title,
                description: action.description,
                requiresDoubleConfirmation:
                  action.kind === 'role-permissions' && action.requiresDoubleConfirmation,
              },
            });
            return;
          }
          if (section === 'fix/confirm') {
            const data = await readBody(req);
            const token = typeof data.token === 'string' ? data.token : '';
            const pending = pendingDashboardFixes.get(token);
            if (
              !pending ||
              pending.sessionId !== current.id ||
              pending.userId !== current.value.user.id ||
              pending.guildId !== id ||
              Date.now() - pending.createdAt > DASHBOARD_FIX_TTL
            ) {
              pendingDashboardFixes.delete(token);
              json(res, 410, { error: 'Fix preview expired. Request a new preview.' });
              return;
            }
            if (!isFixActionModuleEnabled(pending.action, await getGuildModules(id))) {
              json(res, 403, {
                error: MODULE_DISABLED_MESSAGE,
              });
              return;
            }
            if (pending.action.kind === 'role-permissions' && !canManageRoles(guild)) {
              json(res, 403, {
                error: 'Manage Roles permission is required to confirm role fixes',
              });
              return;
            }
            if (
              pending.action.kind === 'role-permissions' &&
              pending.action.requiresDoubleConfirmation &&
              data.acknowledgeRisk !== true
            ) {
              json(res, 409, { error: 'Explicit high-impact confirmation is required' });
              return;
            }
            const log = await getFixLogChannel(serverGuild, pending.logChannelId);
            const applied = await applyFixAction(
              serverGuild,
              pending.action,
              current.value.user.id,
            );
            pendingDashboardFixes.delete(token);
            await recordDashboardChange(id, current.value.user, 'fix.applied', applied.title, {
              kind: applied.kind,
              change: applied,
            });
            const undoToken = randomBytes(24).toString('base64url');
            pendingDashboardUndos.set(undoToken, {
              sessionId: current.id,
              userId: current.value.user.id,
              guildId: id,
              logChannelId: pending.logChannelId,
              applied,
              createdAt: Date.now(),
            });
            try {
              await log.send({
                embeds: [
                  new EmbedBuilder()
                    .setTitle('Hexguard · dashboard fix applied')
                    .setDescription(
                      '**' +
                        applied.title +
                        '**\nActor: ' +
                        current.value.user.username +
                        '\nConfirmed in the dashboard.',
                    )
                    .setColor(0xe67e22)
                    .setTimestamp(),
                ],
              });
            } catch (error) {
              console.warn('Fix applied but dashboard log delivery failed:', error);
            }
            json(res, 200, { ok: true, undoToken, title: applied.title });
            return;
          }
          if (section === 'fix/undo') {
            const data = await readBody(req);
            const token = typeof data.token === 'string' ? data.token : '';
            const pending = pendingDashboardUndos.get(token);
            if (
              !pending ||
              pending.sessionId !== current.id ||
              pending.userId !== current.value.user.id ||
              pending.guildId !== id ||
              Date.now() - pending.createdAt > DASHBOARD_FIX_TTL
            ) {
              pendingDashboardUndos.delete(token);
              json(res, 410, { error: 'Undo window expired or does not belong to this session' });
              return;
            }
            if (pending.applied.kind === 'role-permissions' && !canManageRoles(guild)) {
              json(res, 403, { error: 'Manage Roles permission is required to undo role fixes' });
              return;
            }
            await undoFixAction(serverGuild, pending.applied, current.value.user.id);
            await recordDashboardChange(
              id,
              current.value.user,
              'fix.undone',
              pending.applied.title,
              { kind: pending.applied.kind, change: pending.applied },
            );
            pendingDashboardUndos.delete(token);
            try {
              const log = await getFixLogChannel(serverGuild, pending.logChannelId);
              await log.send({
                embeds: [
                  new EmbedBuilder()
                    .setTitle('Hexguard · dashboard fix undone')
                    .setDescription(
                      '**' +
                        pending.applied.title +
                        '**\nActor: ' +
                        current.value.user.username +
                        '\nReverted in the dashboard.',
                    )
                    .setColor(0x61e6ad)
                    .setTimestamp(),
                ],
              });
            } catch (error) {
              console.warn('Fix undone but dashboard log delivery failed:', error);
            }
            json(res, 200, { ok: true, title: pending.applied.title });
            return;
          }
        }
        if (req.method === 'GET' && section === 'overview') {
          const rows = await db(
            'audit_history?guild_id=eq.' +
              id +
              '&select=id,score,findings,created_at&order=created_at.desc&limit=1',
          );
          const lang = (req.headers['accept-language'] ?? '').toLowerCase().startsWith('es')
            ? 'es'
            : 'en';
          const latest = rows[0] ?? null;
          const hierarchy = checkGuildHierarchy(serverGuild);
          json(res, 200, {
            hierarchy: hierarchy
              ? {
                  ok: hierarchy.ok,
                  botTopRole: hierarchy.botTopRole,
                  missingPermissions: hierarchy.missingPermissions,
                  rolesAbove: hierarchy.rolesAbove,
                }
              : null,
            latestAudit: latest
              ? { ...latest, findings: localizeStoredFindings(latest.findings, lang) }
              : null,
          });
          return;
        }
        if (req.method === 'GET' && section === 'changes') {
          try {
            const rows = await db(
              'dashboard_change_history?guild_id=eq.' +
                id +
                '&select=id,actor_id,actor_username,action,summary,details,created_at' +
                '&order=created_at.desc&limit=100',
            );
            json(res, 200, { history: rows, available: true });
          } catch (error) {
            if (!isMissingDashboardChangeHistoryTableError(error)) throw error;
            json(res, 200, {
              history: [],
              available: false,
              warning:
                'Change history is not available yet. Run the dashboard-change-history SQL migration ' +
                'and expose the public table in Supabase Data API settings.',
            });
          }
          return;
        }
        if (req.method === 'GET' && section === 'history') {
          const retentionDays = await getGuildAuditHistoryRetentionDays(id);
          try {
            await pruneAuditHistory(id, retentionDays);
          } catch (error) {
            console.warn('No se pudo aplicar la retención al consultar el historial:', error);
          }
          const rows = await db(
            'audit_history?guild_id=eq.' +
              encodeURIComponent(id) +
              '&select=id,score,findings,created_at&order=created_at.desc&limit=20',
          );
          json(res, 200, { history: rows, retentionDays });
          return;
        }
        if (req.method === 'GET' && section === 'settings') {
          const [rows, presetConfiguration] = await Promise.all([
            db('guild_settings?guild_id=eq.' + id + '&select=*'),
            getSecurityPresetConfiguration(id).catch(() => null),
          ]);
          const saved = rows[0] ?? {
            guild_id: id,
            log_channel_id: null,
            modules: defaults,
            audit_history_retention_days: DEFAULT_AUDIT_HISTORY_RETENTION_DAYS,
          };
          const setupLogChannelId =
            saved.log_channel_id ||
            presetConfiguration?.snapshot.antiNuke.logChannelId ||
            presetConfiguration?.snapshot.raid.logChannelId ||
            null;
          json(res, 200, {
            settings: { ...saved, log_channel_id: setupLogChannelId },
          });
          return;
        }
        if (req.method === 'GET' && section === 'presets') {
          try {
            const { snapshot, state } = await getSecurityPresetConfiguration(id);
            json(res, 200, {
              settings: snapshot,
              activePreset: state.activePreset,
              previousPreset: state.previousPreset,
              previousAvailable: Boolean(state.previousSnapshot),
              channels: serverGuild.channels.cache
                .filter(
                  (channel) =>
                    channel.type === ChannelType.GuildText ||
                    channel.type === ChannelType.GuildAnnouncement,
                )
                .map((channel) => ({ id: channel.id, name: channel.name ?? channel.id })),
              roles: serverGuild.roles.cache
                .filter((role) => role.id !== id && !role.managed)
                .map((role) => ({ id: role.id, name: role.name, position: role.position })),
              botRolePosition: serverGuild.members.me?.roles.highest.position ?? null,
            });
          } catch (error) {
            if (!isMissingSecurityPresetSchemaError(error)) throw error;
            json(res, 409, {
              error:
                'Apply supabase/antinuke-actions.sql, supabase/raid-mode.sql and supabase/security-presets.sql manually before using security presets.',
            });
          }
          return;
        }
        if (req.method === 'GET' && section === 'antinuke/cases') {
          // Older Anti-nuke cases for the Logs page, newest first, keyset-paged by created_at.
          const before = url.searchParams.get('before') ?? '';
          const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 20));
          if (before && Number.isNaN(Date.parse(before))) {
            json(res, 400, { error: 'Invalid before cursor' });
            return;
          }
          const rows = await db(
            'antinuke_cases?guild_id=eq.' +
              id +
              (before
                ? '&created_at=lt.' + encodeURIComponent(new Date(before).toISOString())
                : '') +
              '&select=case_number,severity,executor_id,event_kind,event_count,window_seconds,action,action_status,tactic,created_at,review:undo_data->incidentRollback->review&order=created_at.desc&limit=' +
              (limit + 1),
          );
          const list = Array.isArray(rows) ? rows : [];
          json(res, 200, {
            cases: await withExecutorNames(client, list.slice(0, limit)),
            hasMore: list.length > limit,
          });
          return;
        }
        if (req.method === 'GET' && section === 'antinuke') {
          const [saved, trustedRows, trustedRoleRows] = await Promise.all([
            db(
              'antinuke_settings?guild_id=eq.' +
                id +
                '&select=enabled,log_channel_id,channel_delete_threshold,channel_create_threshold,role_delete_threshold,role_create_threshold,ban_kick_threshold,window_seconds,cooldown_seconds,actions_enabled,dry_run,response_action,quarantine_role_id,timeout_minutes,rollback_mode',
            ).catch((error) => {
              if (!isMissingAntiNukeSchemaError(error)) throw error;
              return db(
                'antinuke_settings?guild_id=eq.' +
                  id +
                  '&select=enabled,log_channel_id,channel_delete_threshold,channel_create_threshold,role_delete_threshold,role_create_threshold,ban_kick_threshold,window_seconds,cooldown_seconds,actions_enabled,dry_run,response_action,quarantine_role_id,timeout_minutes',
              );
            }),
            db('antinuke_trusted_users?guild_id=eq.' + id + '&select=user_id,expires_at'),
            db('antinuke_trusted_roles?guild_id=eq.' + id + '&select=role_id'),
          ]);
          const cases = await db(
            'antinuke_cases?guild_id=eq.' +
              id +
              '&select=case_number,severity,executor_id,event_kind,event_count,window_seconds,action,action_status,tactic,created_at,review:undo_data->incidentRollback->review&order=created_at.desc&limit=10',
          ).catch(() => []);
          const row = saved[0] ?? {};
          const baselineSuggestions = await getCounterBaselineSuggestions(
            id,
            Number(row.window_seconds ?? 60),
          );
          const thresholdKeys = {
            'channel-delete': ['channelDeleteThreshold', Number(row.channel_delete_threshold ?? 3)],
            'channel-create': ['channelCreateThreshold', Number(row.channel_create_threshold ?? 5)],
            'role-delete': ['roleDeleteThreshold', Number(row.role_delete_threshold ?? 3)],
            'role-create': ['roleCreateThreshold', Number(row.role_create_threshold ?? 5)],
            'ban-kick': ['banKickThreshold', Number(row.ban_kick_threshold ?? 5)],
          } as const;
          json(res, 200, {
            cases: await withExecutorNames(client, cases),
            baselineSuggestions: baselineSuggestions.map((suggestion) => ({
              ...suggestion,
              settingKey: thresholdKeys[suggestion.eventKind][0],
              currentThreshold: thresholdKeys[suggestion.eventKind][1],
            })),
            settings: {
              enabled: row.enabled === true,
              logChannelId: row.log_channel_id ?? null,
              channelDeleteThreshold: Number(row.channel_delete_threshold ?? 3),
              channelCreateThreshold: Number(row.channel_create_threshold ?? 5),
              roleDeleteThreshold: Number(row.role_delete_threshold ?? 3),
              roleCreateThreshold: Number(row.role_create_threshold ?? 5),
              banKickThreshold: Number(row.ban_kick_threshold ?? 5),
              windowSeconds: Number(row.window_seconds ?? 60),
              cooldownSeconds: Number(row.cooldown_seconds ?? 60),
              trustedUserIds: trustedRows
                .filter((item: { user_id: string; expires_at?: string | null }) => !item.expires_at)
                .map((item: { user_id: string }) => item.user_id),
              temporaryTrustedUsers: trustedRows
                .filter(
                  (item: { user_id: string; expires_at?: string | null }) =>
                    Boolean(item.expires_at) && Date.parse(item.expires_at!) > Date.now(),
                )
                .map((item: { user_id: string; expires_at: string }) => ({
                  userId: item.user_id,
                  expiresAt: item.expires_at,
                })),
              trustedRoleIds: trustedRoleRows.map((item: { role_id: string }) => item.role_id),
              actionsEnabled: row.actions_enabled === true,
              dryRun: row.dry_run !== false,
              responseAction: row.response_action ?? 'none',
              quarantineRoleId: row.quarantine_role_id ?? null,
              timeoutMinutes: Number(row.timeout_minutes ?? 60),
              rollbackMode: row.rollback_mode ?? 'cleanup_and_restore',
            },
            ownerId: serverGuild.ownerId,
            channels: serverGuild.channels.cache
              .filter(
                (channel) =>
                  channel.type === ChannelType.GuildText ||
                  channel.type === ChannelType.GuildAnnouncement,
              )
              .map((channel) => ({ id: channel.id, name: channel.name ?? channel.id })),
            roles: serverGuild.roles.cache
              .filter((role) => role.id !== id && !role.managed)
              .map((role) => ({ id: role.id, name: role.name, position: role.position })),
            botRolePosition: serverGuild.members.me?.roles.highest.position ?? null,
          });
          return;
        }
        if (req.method === 'GET' && section === 'tickets') {
          const locale = (req.headers['accept-language'] ?? '').toLowerCase().startsWith('es')
            ? 'es'
            : 'en';
          try {
            const [settingsRows, departmentRows] = await Promise.all([
              db('tickets_settings?guild_id=eq.' + id + '&select=staff_role_ids,cooldowns'),
              db(
                'tickets_departments?guild_id=eq.' +
                  id +
                  '&select=department_key,panel_channel_id,enabled,status,status_message_id',
              ),
            ]);
            const saved = settingsRows[0] ?? {};
            const departments = Object.fromEntries(
              ['appeal', 'report', 'support'].map((key) => {
                const row = departmentRows.find(
                  (item: { department_key?: string }) => item.department_key === key,
                );
                return [
                  key,
                  {
                    enabled: row?.enabled === true,
                    channelId: row?.panel_channel_id ?? null,
                  },
                ];
              }),
            );
            json(res, 200, {
              tickets: {
                staffRoleIds: Array.isArray(saved.staff_role_ids) ? saved.staff_role_ids : [],
                cooldowns: {
                  appeal: Number(saved.cooldowns?.appeal ?? 0),
                  report: Number(saved.cooldowns?.report ?? 0),
                  support: Number(saved.cooldowns?.support ?? 0),
                },
                departments,
              },
              roles: serverGuild.roles.cache
                .filter((role) => role.id !== id && !role.managed)
                .map((role) => ({ id: role.id, name: role.name })),
              channels: serverGuild.channels.cache
                .filter((channel) => channel.type === ChannelType.GuildText)
                .map((channel) => ({ id: channel.id, name: channel.name ?? channel.id })),
            });
          } catch (error) {
            if (!isMissingTicketsSchemaError(error)) throw error;
            json(res, 409, {
              error: ticketError(
                locale,
                'The tickets schema is not installed. Apply supabase/tickets.sql manually first.',
                'El esquema de tickets no está instalado. Aplica primero supabase/tickets.sql manualmente.',
              ),
            });
          }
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
        if (req.method === 'PATCH' && section === 'antinuke') {
          if (
            !validDashboardMutation(
              req.headers.origin,
              req.headers.host,
              req.headers['x-csrf-token'],
              current.value.csrf,
            )
          ) {
            json(res, 403, { error: 'CSRF validation failed' });
            return;
          }
          const data = await readBody(req);
          // Fails with an error (and saves nothing) if the current settings cannot be read.
          const previous = await loadCurrentAntiNukeSettings(id);
          const validation = validateAntiNukeSettings(
            { ...data, rollbackMode: data.rollbackMode ?? previous.rollbackMode },
            serverGuild,
            (req.headers['accept-language'] ?? 'en').toString(),
          );
          if ('error' in validation) {
            json(res, 400, { error: validation.error });
            return;
          }
          const value = validation.value;
          const permanentTrusted = (await db(
            'antinuke_trusted_users?guild_id=eq.' + id + '&expires_at=is.null&select=user_id',
          )) as { user_id: string }[];
          // Compared with permanent entries only: making a temporary trust permanent also counts.
          const weakened = weakenedAntiNukeProtections(
            previous,
            value,
            permanentTrusted.map((row) => row.user_id),
          );
          if (weakened.length && !(await canRestore(serverGuild, current.value.user.id))) {
            json(res, 403, {
              error: trustedAdminRequired(req.headers['accept-language']),
              fields: weakened,
            });
            return;
          }
          // Same break-glass rule as /antinuke rollback-mode off.
          if (
            value.rollbackMode === 'off' &&
            previous.rollbackMode !== 'off' &&
            current.value.user.id !== serverGuild.ownerId
          ) {
            json(res, 403, {
              error: (req.headers['accept-language'] ?? '').toLowerCase().startsWith('es')
                ? 'Solo el propietario puede desactivar el rollback desde el panel. Un admin de confianza puede pedir su aprobación con /antinuke rollback-mode.'
                : 'Only the owner can turn rollback off from the dashboard. A trusted admin can request approval with /antinuke rollback-mode.',
              fields: ['rollbackMode'],
            });
            return;
          }
          if (value.enabled) {
            const botMember = serverGuild.members.me;
            if (!botMember?.permissions.has(PermissionFlagsBits.ViewAuditLog)) {
              json(res, 409, {
                error: (req.headers['accept-language'] ?? '')
                  .toString()
                  .toLowerCase()
                  .startsWith('es')
                  ? 'Hexguard necesita el permiso Ver registro de auditoría para detectar estos eventos.'
                  : 'Hexguard needs the View Audit Log permission to detect these events.',
              });
              return;
            }
            const channel = value.logChannelId
              ? serverGuild.channels.cache.get(value.logChannelId)
              : null;
            const permissions = channel?.permissionsFor(botMember) ?? null;
            if (
              !permissions?.has([
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.EmbedLinks,
              ])
            ) {
              json(res, 409, {
                error: (req.headers['accept-language'] ?? '')
                  .toString()
                  .toLowerCase()
                  .startsWith('es')
                  ? 'Hexguard necesita Ver canal, Enviar mensajes e Insertar enlaces en el canal de alertas.'
                  : 'Hexguard needs View Channel, Send Messages and Embed Links in the alert channel.',
              });
              return;
            }
          }
          let rollbackModePersisted = true;
          try {
            await db('antinuke_settings?on_conflict=guild_id', {
              method: 'POST',
              headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
              body: JSON.stringify({
                guild_id: id,
                enabled: value.enabled,
                log_channel_id: value.logChannelId,
                channel_delete_threshold: value.channelDeleteThreshold,
                channel_create_threshold: value.channelCreateThreshold,
                role_delete_threshold: value.roleDeleteThreshold,
                role_create_threshold: value.roleCreateThreshold,
                ban_kick_threshold: value.banKickThreshold,
                window_seconds: value.windowSeconds,
                cooldown_seconds: value.cooldownSeconds,
                actions_enabled: value.actionsEnabled,
                dry_run: value.dryRun,
                response_action: value.responseAction,
                quarantine_role_id: value.quarantineRoleId,
                timeout_minutes: value.timeoutMinutes,
                rollback_mode: value.rollbackMode,
                updated_by: current.value.user.id,
                updated_at: new Date().toISOString(),
              }),
            });
          } catch (error) {
            if (!isMissingAntiNukeSchemaError(error)) throw error;
            rollbackModePersisted = false;
            const legacyValue = { ...value };
            delete (legacyValue as Partial<typeof value>).rollbackMode;
            await db('antinuke_settings?on_conflict=guild_id', {
              method: 'POST',
              headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
              body: JSON.stringify({
                guild_id: id,
                enabled: legacyValue.enabled,
                log_channel_id: legacyValue.logChannelId,
                channel_delete_threshold: legacyValue.channelDeleteThreshold,
                channel_create_threshold: legacyValue.channelCreateThreshold,
                role_delete_threshold: legacyValue.roleDeleteThreshold,
                role_create_threshold: legacyValue.roleCreateThreshold,
                ban_kick_threshold: legacyValue.banKickThreshold,
                window_seconds: legacyValue.windowSeconds,
                cooldown_seconds: legacyValue.cooldownSeconds,
                actions_enabled: legacyValue.actionsEnabled,
                dry_run: legacyValue.dryRun,
                response_action: legacyValue.responseAction,
                quarantine_role_id: legacyValue.quarantineRoleId,
                timeout_minutes: legacyValue.timeoutMinutes,
                updated_by: current.value.user.id,
                updated_at: new Date().toISOString(),
              }),
            });
          }
          try {
            // expires_at: null turns a temporary entry for a listed user into a permanent one.
            await replaceGuildList(
              'antinuke_trusted_users',
              id,
              'user_id',
              value.trustedUserIds,
              { expires_at: null },
              '&expires_at=is.null',
            );
            await replaceGuildList('antinuke_trusted_roles', id, 'role_id', value.trustedRoleIds);
          } finally {
            antiNukeSettingsLoader.clear(id);
          }
          if (weakened.length)
            void logPrivilegedAction(
              serverGuild,
              current.value.user.id,
              'Anti-nuke changed from the dashboard: ' + weakened.join(', '),
            );
          await recordDashboardChange(
            id,
            current.value.user,
            'antinuke.settings.updated',
            'Anti-nuke alert settings updated',
            {
              enabled: value.enabled,
              logChannelId: value.logChannelId,
              trustedUserCount: value.trustedUserIds.length,
            },
          );
          json(res, 200, {
            settings: rollbackModePersisted
              ? value
              : { ...value, rollbackMode: 'cleanup_and_restore' },
            rollbackModeMigrationRequired: !rollbackModePersisted,
            ownerId: serverGuild.ownerId,
            botRolePosition: serverGuild.members.me?.roles.highest.position ?? null,
          });
          return;
        }
        if (req.method === 'PATCH' && section === 'tickets') {
          const locale = (req.headers['accept-language'] ?? '').toLowerCase().startsWith('es')
            ? 'es'
            : 'en';
          if (
            !validDashboardMutation(
              req.headers.origin,
              req.headers.host,
              req.headers['x-csrf-token'],
              current.value.csrf,
            )
          ) {
            json(res, 403, {
              error: ticketError(locale, 'CSRF validation failed', 'Ha fallado la validación CSRF'),
            });
            return;
          }
          const data = await readBody(req);
          const validation = validateTicketDashboardSettings(data, serverGuild, locale);
          if ('error' in validation) {
            json(res, 400, { error: validation.error });
            return;
          }
          const value = validation.value;
          await db('tickets_settings?on_conflict=guild_id', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify({
              guild_id: id,
              staff_role_ids: value.staffRoleIds,
              cooldowns: value.cooldowns,
            }),
          });
          for (const key of ['appeal', 'report', 'support'] as const) {
            const department = value.departments[key];
            await db('tickets_departments?on_conflict=guild_id,department_key', {
              method: 'POST',
              headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
              body: JSON.stringify({
                guild_id: id,
                department_key: key,
                panel_channel_id: department.channelId,
                enabled: department.enabled && department.channelId !== null,
              }),
            });
          }
          await recordDashboardChange(
            id,
            current.value.user,
            'tickets.settings.updated',
            'Ticket departments and staff settings updated',
            value as unknown as Record<string, unknown>,
          );
          json(res, 200, { tickets: value });
          return;
        }
        if (req.method === 'PATCH' && section === 'settings') {
          if (
            (req.headers.origin && req.headers.origin !== 'https://' + req.headers.host) ||
            !safeTokenEqual(req.headers['x-csrf-token'], current.value.csrf)
          ) {
            json(res, 403, { error: 'CSRF validation failed' });
            return;
          }
          const data = await readBody(req),
            requested = (data.modules ?? {}) as Record<string, unknown>;
          if (
            typeof requested !== 'object' ||
            Array.isArray(requested) ||
            Object.entries(requested).some(
              ([key, value]) => !Object.hasOwn(defaults, key) || typeof value !== 'boolean',
            )
          ) {
            json(res, 400, { error: 'Invalid module flags' });
            return;
          }
          const requestedLogId =
            typeof data.log_channel_id === 'string' ? data.log_channel_id : null;
          if (
            data.log_channel_id !== undefined &&
            data.log_channel_id !== null &&
            (!requestedLogId ||
              !client.guilds.cache.get(id)?.channels.cache.get(requestedLogId)?.isTextBased())
          ) {
            json(res, 400, { error: 'Log channel must be a text channel in this server' });
            return;
          }
          let retentionColumnAvailable = true;
          let previousRows;
          try {
            previousRows = await db(
              'guild_settings?guild_id=eq.' +
                id +
                '&select=log_channel_id,modules,audit_history_retention_days',
            );
          } catch (error) {
            if (!isMissingAuditHistoryRetentionColumnError(error)) throw error;
            retentionColumnAvailable = false;
            previousRows = await db(
              'guild_settings?guild_id=eq.' + id + '&select=log_channel_id,modules',
            );
          }
          const previous = previousRows[0] ?? {
            log_channel_id: null,
            modules: defaults,
            audit_history_retention_days: DEFAULT_AUDIT_HISTORY_RETENTION_DAYS,
          };
          // Fields left out of the request keep their saved value.
          const logId: string | null =
            data.log_channel_id === undefined ? (previous.log_channel_id ?? null) : requestedLogId;
          const mods = {
            ...defaults,
            ...(previous.modules ?? {}),
            ...requested,
          } as typeof defaults;
          const retentionDays =
            data.audit_history_retention_days === undefined
              ? normalizeAuditHistoryRetentionDays(previous.audit_history_retention_days)
              : data.audit_history_retention_days;
          if (!isAuditHistoryRetentionDays(retentionDays)) {
            json(res, 400, { error: 'Audit history retention must be 30 or 90 days' });
            return;
          }
          if (!retentionColumnAvailable && retentionDays !== DEFAULT_AUDIT_HISTORY_RETENTION_DAYS) {
            json(res, 409, {
              error:
                'Apply supabase/audit-history-retention.sql before enabling automatic audit-history expiry',
            });
            return;
          }
          const row = {
            guild_id: id,
            guild_name: guild.name,
            log_channel_id: logId,
            modules: mods,
            ...(retentionColumnAvailable ? { audit_history_retention_days: retentionDays } : {}),
            updated_by: current.value.user.id,
          };
          const saved = await db('guild_settings?on_conflict=guild_id', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
            body: JSON.stringify(row),
          });
          const previousModules = { ...defaults, ...(previous.modules ?? {}) };
          if (previous.log_channel_id !== logId) {
            const channelName =
              logId && client.guilds.cache.get(id)?.channels.cache.get(logId)?.name;
            await recordDashboardChange(
              id,
              current.value.user,
              'log_channel.updated',
              logId
                ? 'Audit log channel changed to #' + (channelName ?? logId)
                : 'Audit log channel cleared',
              { field: 'log_channel_id', before: previous.log_channel_id ?? null, after: logId },
            );
          }
          for (const key of Object.keys(defaults) as Array<keyof typeof defaults>) {
            if (previousModules[key] !== mods[key]) {
              await recordDashboardChange(
                id,
                current.value.user,
                'module.toggled',
                key + ' module ' + (mods[key] ? 'enabled' : 'disabled'),
                { field: key, before: previousModules[key], after: mods[key] },
              );
            }
          }
          const previousRetention = normalizeAuditHistoryRetentionDays(
            previous.audit_history_retention_days,
          );
          if (previousRetention !== retentionDays) {
            await recordDashboardChange(
              id,
              current.value.user,
              'audit_history.retention.updated',
              'Audit history retention changed to ' + (retentionDays || 'unlimited') + ' days',
              {
                field: 'audit_history_retention_days',
                before: previousRetention,
                after: retentionDays,
              },
            );
          }
          json(res, 200, { settings: saved?.[0] ?? row });
          return;
        }
      }
      json(res, 404, { error: 'Not found' });
    } catch (error) {
      console.error('Dashboard API error:', error);
      if (error instanceof InvalidDashboardInputError) {
        json(res, 400, { error: error.message });
        return;
      }
      if (isMissingSecurityPresetSchemaError(error)) {
        json(res, 409, {
          error:
            'Apply supabase/antinuke-actions.sql, supabase/raid-mode.sql and supabase/security-presets.sql manually before using security presets.',
        });
        return;
      }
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
      json(res, 500, { error: 'Internal server error' });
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

export async function saveDmAiConsent(userId: string, policyVersion: string) {
  const now = new Date().toISOString();
  await db('dm_ai_consents', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      user_id: userId,
      adult_confirmed_at: now,
      consented_at: now,
      policy_version: policyVersion,
    }),
  });
}

export async function hasDmAiConsent(userId: string): Promise<boolean> {
  const rows = await db(
    'dm_ai_consents?user_id=eq.' +
      encodeURIComponent(userId) +
      '&policy_version=eq.' +
      encodeURIComponent(DM_AI_POLICY_VERSION) +
      '&select=user_id&limit=1',
  );
  return Array.isArray(rows) && rows.length > 0;
}

export async function revokeDmAiConsent(userId: string) {
  await db('dm_ai_consents?user_id=eq.' + encodeURIComponent(userId), {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });
}

/**
 * Adds a readable executor name to Anti-nuke cases for the Logs page. Uses the bot's user
 * cache first and fetches at most a few unknown IDs, so a removed attacker still shows a
 * name instead of a raw snowflake. Never fails the request.
 */
export async function withExecutorNames(client: Client, cases: unknown) {
  const list = Array.isArray(cases) ? (cases as Array<Record<string, unknown>>) : [];
  const names = new Map<string, string | null>();
  let fetches = 0;
  for (const row of list) {
    const id = typeof row.executor_id === 'string' ? row.executor_id : '';
    if (!/^\d{17,20}$/.test(id) || names.has(id)) continue;
    let user = client.users.cache.get(id) ?? null;
    if (!user && fetches < 5) {
      fetches++;
      user = await client.users.fetch(id).catch(() => null);
    }
    names.set(id, user ? (user.bot ? user.username + ' [bot]' : user.username) : null);
  }
  return list.map((row) => ({
    ...row,
    executor_username: names.get(String(row.executor_id ?? '')) ?? null,
  }));
}
