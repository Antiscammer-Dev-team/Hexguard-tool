import { BOT_SCREENING_TACTIC } from './tactics.js';
export type BotScreeningSettings = {
  enabled: boolean;
  autoQuarantine: boolean;
  ignoreOwnerAdded: boolean;
  logChannelId: string | null;
};
export type BotScreeningCase = {
  id: string;
  guildId: string;
  botId: string;
  addedBy: string | null;
  dangerousPermissions: string[];
  roleIds: string[];
  status: 'alerted' | 'pending' | 'quarantined' | 'approved' | 'failed';
  tactic: typeof BOT_SCREENING_TACTIC;
};
const DEFAULT_SETTINGS: BotScreeningSettings = {
  enabled: false,
  autoQuarantine: false,
  ignoreOwnerAdded: true,
  logChannelId: null,
};
async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key)
    throw new Error('Supabase service-role configuration is required for Bot Screening.');
  const response = await fetch(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    signal: AbortSignal.timeout(10_000),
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
      'Bot Screening storage request failed (' +
        response.status +
        '): ' +
        (await response.text()).slice(0, 400),
    );
  const body = await response.text();
  return body ? JSON.parse(body) : null;
}
export async function getBotScreeningSettings(guildId: string): Promise<BotScreeningSettings> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY)
    return { ...DEFAULT_SETTINGS };
  const rows = await db(
    'bot_screening_settings?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&select=enabled,auto_quarantine,ignore_owner_added,log_channel_id',
  );
  const row = rows[0] ?? {};
  return {
    enabled: row.enabled === true,
    autoQuarantine: row.auto_quarantine === true,
    ignoreOwnerAdded: row.ignore_owner_added !== false,
    logChannelId: typeof row.log_channel_id === 'string' ? row.log_channel_id : null,
  };
}
export async function saveBotScreeningSettings(
  guildId: string,
  settings: BotScreeningSettings,
  actorId: string,
) {
  await db('bot_screening_settings?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      guild_id: guildId,
      enabled: settings.enabled,
      auto_quarantine: settings.autoQuarantine,
      ignore_owner_added: settings.ignoreOwnerAdded,
      log_channel_id: settings.logChannelId,
      updated_by: actorId,
      updated_at: new Date().toISOString(),
    }),
  });
}
export async function createBotScreeningCase(input: Omit<BotScreeningCase, 'id'>): Promise<string> {
  const rows = await db('bot_screening_cases', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      guild_id: input.guildId,
      bot_id: input.botId,
      added_by: input.addedBy,
      dangerous_permissions: input.dangerousPermissions,
      role_ids: input.roleIds,
      status: input.status,
      tactic: input.tactic,
    }),
  });
  const id = Array.isArray(rows) ? rows[0]?.id : null;
  if (typeof id !== 'string') throw new Error('Bot Screening case ID was not returned.');
  return id;
}
export async function getBotScreeningCase(id: string): Promise<BotScreeningCase | null> {
  const rows = await db('bot_screening_cases?id=eq.' + encodeURIComponent(id) + '&select=*');
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    guildId: row.guild_id,
    botId: row.bot_id,
    addedBy: row.added_by ?? null,
    dangerousPermissions: Array.isArray(row.dangerous_permissions) ? row.dangerous_permissions : [],
    roleIds: Array.isArray(row.role_ids) ? row.role_ids : [],
    status: row.status,
    tactic: BOT_SCREENING_TACTIC,
  };
}
export async function updateBotScreeningCase(id: string, status: BotScreeningCase['status']) {
  await db('bot_screening_cases?id=eq.' + encodeURIComponent(id), {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ status, updated_at: new Date().toISOString() }),
  });
}
