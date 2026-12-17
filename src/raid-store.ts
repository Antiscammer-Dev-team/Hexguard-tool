import { getRaidTactic } from './tactics.js';
import { DEFAULT_RAID_SETTINGS, type RaidSettings } from './raid.js';
export type RaidOverwriteSnapshot = {
  channelId: string;
  existed: boolean;
  allow: string;
  deny: string;
};
export type RaidLockdownRecord = {
  guildId: string;
  expiresAt: string;
  overwrites: RaidOverwriteSnapshot[];
  invitesWereDisabled: boolean;
  active: boolean;
  createdBy: string;
};
type SettingsRow = {
  enabled?: boolean;
  join_threshold?: number;
  window_seconds?: number;
  min_account_age_days?: number;
  auto_lockdown?: boolean;
  new_account_action?: string;
  log_channel_id?: string | null;
};
const cache = new Map<string, { value: RaidSettings; expiresAt: number }>();
export function invalidateRaidSettingsCache(guildId: string) {
  cache.delete(guildId);
}
async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key)
    throw new Error('Supabase service-role configuration is required for Raid Mode.');
  const response = await fetch(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    ...init,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok)
    throw new Error(
      'Raid storage request failed (' +
        response.status +
        '): ' +
        (await response.text()).slice(0, 400),
    );
  const body = await response.text();
  return body ? JSON.parse(body) : null;
}
export async function getRaidSettings(guildId: string): Promise<RaidSettings> {
  const saved = cache.get(guildId);
  if (saved && saved.expiresAt > Date.now()) return { ...saved.value };
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY)
    return { ...DEFAULT_RAID_SETTINGS };
  const rows = (await db(
    'raid_settings?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&select=enabled,join_threshold,window_seconds,min_account_age_days,auto_lockdown,new_account_action,log_channel_id',
  )) as SettingsRow[];
  const row = rows[0] ?? {};
  const value: RaidSettings = {
    enabled: row.enabled === true,
    joinThreshold: Number(row.join_threshold ?? 8),
    windowSeconds: Number(row.window_seconds ?? 10),
    minAccountAgeDays: Number(row.min_account_age_days ?? 7),
    autoLockdown: row.auto_lockdown === true,
    newAccountAction: row.new_account_action === 'timeout' ? 'timeout' : 'alert_only',
    logChannelId: typeof row.log_channel_id === 'string' ? row.log_channel_id : null,
  };
  cache.set(guildId, { value, expiresAt: Date.now() + 10_000 });
  return { ...value };
}
export async function saveRaidSettings(guildId: string, settings: RaidSettings, actorId: string) {
  await db('raid_settings?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      guild_id: guildId,
      enabled: settings.enabled,
      join_threshold: settings.joinThreshold,
      window_seconds: settings.windowSeconds,
      min_account_age_days: settings.minAccountAgeDays,
      auto_lockdown: settings.autoLockdown,
      new_account_action: settings.newAccountAction,
      log_channel_id: settings.logChannelId,
      updated_by: actorId,
      updated_at: new Date().toISOString(),
    }),
  });
  cache.delete(guildId);
}
export async function getActiveRaidLockdown(guildId: string): Promise<RaidLockdownRecord | null> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const rows = (await db(
    'raid_lockdowns?guild_id=eq.' + encodeURIComponent(guildId) + '&active=eq.true&select=*',
  )) as Array<{
    guild_id: string;
    expires_at: string;
    channel_overwrites: RaidOverwriteSnapshot[];
    invites_were_disabled: boolean;
    active: boolean;
    created_by: string;
  }>;
  const row = rows[0];
  return row
    ? {
        guildId: row.guild_id,
        expiresAt: row.expires_at,
        overwrites: Array.isArray(row.channel_overwrites) ? row.channel_overwrites : [],
        invitesWereDisabled: row.invites_were_disabled === true,
        active: row.active === true,
        createdBy: row.created_by,
      }
    : null;
}
export async function saveRaidLockdown(record: RaidLockdownRecord) {
  await db('raid_lockdowns?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      guild_id: record.guildId,
      expires_at: record.expiresAt,
      channel_overwrites: record.overwrites,
      invites_were_disabled: record.invitesWereDisabled,
      active: record.active,
      created_by: record.createdBy,
      restored_at: null,
      updated_at: new Date().toISOString(),
    }),
  });
}
export async function markRaidLockdownRestored(guildId: string) {
  await db('raid_lockdowns?guild_id=eq.' + encodeURIComponent(guildId), {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      active: false,
      restored_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }),
  });
}
export async function recordRaidEvent(
  guildId: string,
  eventType: string,
  details: Record<string, unknown>,
  actorId: string | null = null,
) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  const { memberId, ...safeDetails } = details;
  await db('raid_events', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      guild_id: guildId,
      event_type: eventType,
      tactic: getRaidTactic(eventType),
      details: safeDetails,
      member_id: typeof memberId === 'string' ? memberId : null,
      actor_id: actorId,
    }),
  });
}
