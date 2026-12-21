import type { ChatInputCommandInteraction, Guild } from 'discord.js';
import { postRaidLog } from './raid-runtime.js';

/**
 * Permission model for privileged recovery actions.
 * Owner: everything. Trusted admins (delegated by the owner, revocable, logged): may apply
 * restores and undo them. Everyone else: no restores. Containment never depends on this.
 */
export const MAX_RESTORE_DELEGATES = 5;
const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; ids: string[] }>();

async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Supabase is not configured.');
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
      'Delegate storage failed (' + response.status + '): ' + (await response.text()).slice(0, 200),
    );
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

function missingTable(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /42P01|PGRST205|does not exist|schema cache|not configured/i.test(message);
}

export async function listRestoreDelegates(guildId: string): Promise<string[]> {
  const hit = cache.get(guildId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.ids;
  try {
    const rows = (await db(
      'restore_delegates?guild_id=eq.' + encodeURIComponent(guildId) + '&select=user_id',
    )) as Array<{ user_id: string }>;
    const ids = rows.map((row) => String(row.user_id));
    cache.set(guildId, { at: Date.now(), ids });
    return ids;
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}

/** Pure check, exported for tests. */
export function isRestoreAllowed(userId: string, ownerId: string, delegates: readonly string[]) {
  return userId === ownerId || delegates.includes(userId);
}

/** Owner or owner-delegated trusted admin. Fails closed to owner-only on storage errors. */
export async function canRestore(guild: Pick<Guild, 'id' | 'ownerId'>, userId: string) {
  if (userId === guild.ownerId) return true;
  const delegates = await listRestoreDelegates(guild.id).catch(() => [] as string[]);
  return isRestoreAllowed(userId, guild.ownerId, delegates);
}

export async function logPrivilegedAction(guild: Guild, actorId: string, action: string) {
  await postRaidLog(
    guild,
    'Hexguard · Privileged action',
    'Actor: <@' +
      actorId +
      '>\nAction: ' +
      action +
      '\nTime: <t:' +
      Math.floor(Date.now() / 1000) +
      ':F>',
  ).catch(() => undefined);
}

export async function handleDelegateCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'antinuke' || i.options.getSubcommand(false) !== 'delegate') return false;
  const guild = i.guild;
  if (!guild) return true;
  if (i.user.id !== guild.ownerId) {
    await i.editReply('Only the server owner can manage restore delegates.');
    return true;
  }
  const action = i.options.getString('action', true);
  const user = i.options.getUser('user');
  try {
    if (action === 'list') {
      const ids = await listRestoreDelegates(guild.id);
      await i.editReply(
        ids.length
          ? '**Trusted admins (can apply restores and undo):**\n' +
              ids.map((id) => '• <@' + id + '>').join('\n')
          : 'No trusted admins. Only you can apply restores and undo.',
      );
      return true;
    }
    if (!user || user.bot || user.id === guild.ownerId) {
      await i.editReply('Pick a human member other than yourself.');
      return true;
    }
    if (action === 'grant') {
      const current = await listRestoreDelegates(guild.id);
      if (current.length >= MAX_RESTORE_DELEGATES && !current.includes(user.id)) {
        await i.editReply('Limit reached (' + MAX_RESTORE_DELEGATES + ' trusted admins).');
        return true;
      }
      await db('restore_delegates?on_conflict=guild_id,user_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ guild_id: guild.id, user_id: user.id, granted_by: i.user.id }),
      });
    } else {
      await db(
        'restore_delegates?guild_id=eq.' +
          encodeURIComponent(guild.id) +
          '&user_id=eq.' +
          encodeURIComponent(user.id),
        { method: 'DELETE' },
      );
    }
    cache.delete(guild.id);
    await logPrivilegedAction(
      guild,
      i.user.id,
      (action === 'grant' ? 'Granted' : 'Revoked') + ' restore delegation for <@' + user.id + '>',
    );
    await i.editReply(
      action === 'grant'
        ? '<@' + user.id + '> can now apply restores and undo. Revoke any time.'
        : '<@' + user.id + '> can no longer apply restores.',
    );
  } catch (error) {
    await i.editReply(
      missingTable(error)
        ? 'Restore delegation is not available yet on this deployment. Only the owner can restore.'
        : 'Could not update delegates. Nothing was changed.',
    );
  }
  return true;
}
