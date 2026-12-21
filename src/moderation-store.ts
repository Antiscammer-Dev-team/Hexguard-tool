/** Storage for safe moderation: mod roles and numbered moderation cases (Supabase REST). */
type Fetcher = typeof fetch;

export const MOD_CASE_RETENTION_DAYS = 90;
export const MAX_MOD_ROLES = 10;
export const MAX_REASON_LENGTH = 400;
export const MAX_NOTES = 20;

export type ModCaseKind = 'ban' | 'kick' | 'timeout' | 'unban' | 'untimeout';

export type ModCaseNote = { by: string; at: string; text: string };

export type ModCase = {
  id: string;
  guildId: string;
  caseNumber: number;
  kind: ModCaseKind;
  targetId: string;
  moderatorId: string;
  reason: string | null;
  notes: ModCaseNote[];
  expiresAt: string | null;
  expiredAt: string | null;
  dmStatus: string | null;
  appealStatus: 'pending' | 'accepted' | 'denied' | null;
  createdAt: string;
};

type Row = {
  id: string;
  guild_id: string;
  case_number: number;
  kind: ModCaseKind;
  target_id: string;
  moderator_id: string;
  reason: string | null;
  notes: ModCaseNote[] | null;
  expires_at: string | null;
  expired_at: string | null;
  dm_status: string | null;
  appeal_status?: 'pending' | 'accepted' | 'denied' | null;
  appealed_at?: string | null;
  created_at: string;
};

const CASE_FIELDS =
  'id,guild_id,case_number,kind,target_id,moderator_id,reason,notes,expires_at,expired_at,dm_status,appeal_status,created_at';

async function db(path: string, init: RequestInit = {}, fetcher: Fetcher = fetch) {
  const base = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Supabase is not configured');
  const response = await fetcher(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    signal: AbortSignal.timeout(10_000),
    ...init,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok) throw new Error('Moderation storage request failed (' + response.status + ')');
  const body = await response.text();
  return body ? JSON.parse(body) : null;
}

const enc = encodeURIComponent;

export function cleanReason(reason: string | null | undefined): string | null {
  const text = (reason ?? '').replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, MAX_REASON_LENGTH) : null;
}

function toCase(row: Row): ModCase {
  return {
    id: row.id,
    guildId: row.guild_id,
    caseNumber: Number(row.case_number),
    kind: row.kind,
    targetId: row.target_id,
    moderatorId: row.moderator_id,
    reason: row.reason,
    notes: Array.isArray(row.notes) ? row.notes : [],
    expiresAt: row.expires_at,
    expiredAt: row.expired_at,
    dmStatus: row.dm_status,
    appealStatus: row.appeal_status ?? null,
    createdAt: row.created_at,
  };
}

// Mod roles are read on every moderation command; cache them briefly.
const roleCache = new Map<string, { at: number; roles: string[] }>();
const ROLE_CACHE_MS = 60_000;

export async function listModRoles(guildId: string, fetcher: Fetcher = fetch): Promise<string[]> {
  const cached = roleCache.get(guildId);
  if (cached && Date.now() - cached.at < ROLE_CACHE_MS) return cached.roles;
  const rows = ((await db(
    'mod_roles?guild_id=eq.' + enc(guildId) + '&select=role_id&order=created_at.asc',
    {},
    fetcher,
  )) ?? []) as { role_id: string }[];
  const roles = rows.map((row) => row.role_id);
  roleCache.set(guildId, { at: Date.now(), roles });
  return roles;
}

export async function addModRole(
  guildId: string,
  roleId: string,
  addedBy: string,
  fetcher: Fetcher = fetch,
): Promise<'added' | 'exists' | 'full'> {
  roleCache.delete(guildId);
  const current = await listModRoles(guildId, fetcher);
  if (current.includes(roleId)) return 'exists';
  if (current.length >= MAX_MOD_ROLES) return 'full';
  await db(
    'mod_roles?on_conflict=guild_id,role_id',
    {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({ guild_id: guildId, role_id: roleId, added_by: addedBy }),
    },
    fetcher,
  );
  roleCache.delete(guildId);
  return 'added';
}

export async function removeModRole(
  guildId: string,
  roleId: string,
  fetcher: Fetcher = fetch,
): Promise<boolean> {
  const removed = (await db(
    'mod_roles?guild_id=eq.' + enc(guildId) + '&role_id=eq.' + enc(roleId),
    { method: 'DELETE', headers: { Prefer: 'return=representation' } },
    fetcher,
  )) as unknown[] | null;
  roleCache.delete(guildId);
  return Array.isArray(removed) && removed.length > 0;
}

export async function createModCase(
  input: {
    guildId: string;
    kind: ModCaseKind;
    targetId: string;
    moderatorId: string;
    reason: string | null;
    expiresAt?: Date | null;
  },
  fetcher: Fetcher = fetch,
): Promise<ModCase | null> {
  const rows = (await db(
    'mod_cases?select=' + CASE_FIELDS,
    {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        guild_id: input.guildId,
        kind: input.kind,
        target_id: input.targetId,
        moderator_id: input.moderatorId,
        reason: cleanReason(input.reason),
        expires_at: input.expiresAt ? input.expiresAt.toISOString() : null,
      }),
    },
    fetcher,
  )) as Row[] | null;
  return Array.isArray(rows) && rows[0] ? toCase(rows[0]) : null;
}

export async function getModCase(
  guildId: string,
  caseNumber: number,
  fetcher: Fetcher = fetch,
): Promise<ModCase | null> {
  const rows = (await db(
    'mod_cases?guild_id=eq.' +
      enc(guildId) +
      '&case_number=eq.' +
      Math.trunc(caseNumber) +
      '&select=' +
      CASE_FIELDS +
      '&limit=1',
    {},
    fetcher,
  )) as Row[] | null;
  return Array.isArray(rows) && rows[0] ? toCase(rows[0]) : null;
}

export async function listUserCases(
  guildId: string,
  targetId: string,
  limit = 10,
  fetcher: Fetcher = fetch,
): Promise<ModCase[]> {
  const rows = ((await db(
    'mod_cases?guild_id=eq.' +
      enc(guildId) +
      '&target_id=eq.' +
      enc(targetId) +
      '&select=' +
      CASE_FIELDS +
      '&order=case_number.desc&limit=' +
      Math.max(1, Math.min(25, limit)),
    {},
    fetcher,
  )) ?? []) as Row[];
  return rows.map(toCase);
}

export async function updateModCase(
  modCase: ModCase,
  patch: Partial<
    Pick<
      Row,
      | 'reason'
      | 'notes'
      | 'expired_at'
      | 'dm_status'
      | 'expires_at'
      | 'appeal_status'
      | 'appealed_at'
    >
  >,
  fetcher: Fetcher = fetch,
): Promise<ModCase | null> {
  const rows = (await db(
    'mod_cases?id=eq.' + enc(modCase.id) + '&select=' + CASE_FIELDS,
    { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(patch) },
    fetcher,
  )) as Row[] | null;
  return Array.isArray(rows) && rows[0] ? toCase(rows[0]) : null;
}

export async function addModCaseNote(
  modCase: ModCase,
  by: string,
  text: string,
  fetcher: Fetcher = fetch,
): Promise<ModCase | null | 'full'> {
  if (modCase.notes.length >= MAX_NOTES) return 'full';
  const note: ModCaseNote = {
    by,
    at: new Date().toISOString(),
    text: cleanReason(text) ?? '',
  };
  return updateModCase(modCase, { notes: [...modCase.notes, note] }, fetcher);
}

/** Temporary bans whose time is up and that have not been lifted yet. */
export async function listDueBans(now = new Date(), fetcher: Fetcher = fetch): Promise<ModCase[]> {
  const rows = ((await db(
    'mod_cases?kind=eq.ban&expired_at=is.null&expires_at=lte.' +
      enc(now.toISOString()) +
      '&select=' +
      CASE_FIELDS +
      '&order=expires_at.asc&limit=50',
    {},
    fetcher,
  )) ?? []) as Row[];
  return rows.map(toCase);
}

/** Timeouts that ended (Discord lifts them itself) and still need the expiry DM. */
export async function listDueTimeouts(
  now = new Date(),
  fetcher: Fetcher = fetch,
): Promise<ModCase[]> {
  const rows = ((await db(
    'mod_cases?kind=eq.timeout&expired_at=is.null&expires_at=lte.' +
      enc(now.toISOString()) +
      '&select=' +
      CASE_FIELDS +
      '&order=expires_at.asc&limit=50',
    {},
    fetcher,
  )) ?? []) as Row[];
  return rows.map(toCase);
}

/** Open temporary actions for one member (used when a mod lifts them early). */
export async function closeOpenCases(
  guildId: string,
  targetId: string,
  kind: 'ban' | 'timeout',
  fetcher: Fetcher = fetch,
  exceptId?: string,
): Promise<void> {
  await db(
    'mod_cases?guild_id=eq.' +
      enc(guildId) +
      '&target_id=eq.' +
      enc(targetId) +
      '&kind=eq.' +
      kind +
      '&expired_at=is.null&expires_at=not.is.null' +
      (exceptId ? '&id=neq.' + enc(exceptId) : ''),
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ expired_at: new Date().toISOString() }),
    },
    fetcher,
  );
}

export async function deleteExpiredModCases(now = new Date(), fetcher: Fetcher = fetch) {
  const cutoff = new Date(
    now.getTime() - MOD_CASE_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  await db(
    // Open temporary bans are kept until they are lifted, so the unban is never lost.
    'mod_cases?created_at=lt.' + enc(cutoff) + '&or=(expires_at.is.null,expired_at.not.is.null)',
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
    fetcher,
  );
  return cutoff;
}

// ---------- phase 2: notice settings and appeals ----------

export type ModSettings = { dmNotices: boolean; appeals: boolean };
const settingsCache = new Map<string, { at: number; value: ModSettings }>();

export async function getModSettings(
  guildId: string,
  fetcher: Fetcher = fetch,
): Promise<ModSettings> {
  const cached = settingsCache.get(guildId);
  if (cached && Date.now() - cached.at < ROLE_CACHE_MS) return cached.value;
  const rows = ((await db(
    'mod_settings?guild_id=eq.' + enc(guildId) + '&select=dm_notices,appeals',
    {},
    fetcher,
  )) ?? []) as { dm_notices: boolean; appeals: boolean }[];
  const value = {
    dmNotices: rows[0]?.dm_notices ?? true,
    appeals: rows[0]?.appeals ?? true,
  };
  settingsCache.set(guildId, { at: Date.now(), value });
  return value;
}

export async function setModSettings(
  guildId: string,
  patch: Partial<ModSettings>,
  by: string,
  fetcher: Fetcher = fetch,
): Promise<ModSettings> {
  const current = await getModSettings(guildId, fetcher);
  const next = { ...current, ...patch };
  await db(
    'mod_settings?on_conflict=guild_id',
    {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        guild_id: guildId,
        dm_notices: next.dmNotices,
        appeals: next.appeals,
        updated_by: by,
        updated_at: new Date().toISOString(),
      }),
    },
    fetcher,
  );
  settingsCache.set(guildId, { at: Date.now(), value: next });
  return next;
}

/** Marks a case as appealed only if it has no appeal yet (one appeal per case). */
export async function claimAppeal(modCase: ModCase, fetcher: Fetcher = fetch): Promise<boolean> {
  const rows = (await db(
    'mod_cases?id=eq.' + enc(modCase.id) + '&appeal_status=is.null&select=id',
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ appeal_status: 'pending', appealed_at: new Date().toISOString() }),
    },
    fetcher,
  )) as unknown[] | null;
  return Array.isArray(rows) && rows.length > 0;
}

/** Resolves a pending appeal once (a second staff click finds nothing to change). */
export async function resolveAppeal(
  modCase: ModCase,
  status: 'accepted' | 'denied',
  fetcher: Fetcher = fetch,
): Promise<boolean> {
  const rows = (await db(
    'mod_cases?id=eq.' + enc(modCase.id) + '&appeal_status=eq.pending&select=id',
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ appeal_status: status }),
    },
    fetcher,
  )) as unknown[] | null;
  return Array.isArray(rows) && rows.length > 0;
}
