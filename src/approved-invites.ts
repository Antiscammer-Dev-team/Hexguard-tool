import type { Guild } from 'discord.js';
import type { GuildSnapshot } from './types.js';

/** Permanent invites that the server's admins approved in the dashboard's Security overview. */

export type PermanentInviteStatus = 'approved' | 'owner' | 'bot' | 'unapproved';
export type PermanentInvite = {
  code: string;
  channelName: string | null;
  inviterName: string | null;
  uses: number;
  status: PermanentInviteStatus;
};

export class ApprovedInvitesSchemaError extends Error {}

export function isInviteCode(value: unknown): value is string {
  return typeof value === 'string' && /^[\w-]{2,64}$/.test(value);
}

/** Same rule as the audit: an invite without expiry or without a use limit. */
export function isPermanentInvite(invite: { maxAge: number | null; maxUses: number | null }) {
  return invite.maxAge === 0 || invite.maxUses === 0;
}

async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Supabase service-role configuration is required.');
  const response = await fetch(base.replace(/\/$/, '') + '/rest/v1/approved_invites' + path, {
    signal: AbortSignal.timeout(10_000),
    ...init,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok) {
    const body = (await response.text()).slice(0, 300);
    if (response.status === 404 || /42P01|PGRST205/.test(body))
      throw new ApprovedInvitesSchemaError('Apply supabase/approved-invites.sql first.');
    throw new Error('Approved invites request failed (' + response.status + '): ' + body);
  }
  const text = await response.text();
  return text ? JSON.parse(text) : [];
}

/** Throws when the list cannot be read, so callers never mistake a failure for "none approved". */
export async function listApprovedInvites(guildId: string): Promise<Set<string>> {
  const rows = await db('?guild_id=eq.' + encodeURIComponent(guildId) + '&select=code');
  return new Set((Array.isArray(rows) ? rows : []).map((row: { code: string }) => row.code));
}

/** Like listApprovedInvites, but a server without the table simply has no approved invites. */
export async function listApprovedInvitesIfInstalled(guildId: string): Promise<Set<string>> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return new Set();
  try {
    return await listApprovedInvites(guildId);
  } catch (error) {
    if (error instanceof ApprovedInvitesSchemaError) return new Set();
    throw error;
  }
}

export async function setInviteApproval(guildId: string, code: string, approved: boolean) {
  if (approved)
    await db('?on_conflict=guild_id,code', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ guild_id: guildId, code }),
    });
  else
    await db(
      '?guild_id=eq.' + encodeURIComponent(guildId) + '&code=eq.' + encodeURIComponent(code),
      { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
    );
}

/** Adds the approvals to an audit snapshot. If they cannot be read, the audit stays strict. */
export async function withApprovedInvites(snapshot: GuildSnapshot): Promise<GuildSnapshot> {
  if (!snapshot.permanentInvites?.length) return snapshot;
  try {
    const approved = await listApprovedInvitesIfInstalled(snapshot.id);
    if (!approved.size) return snapshot;
    return {
      ...snapshot,
      permanentInvites: snapshot.permanentInvites.map((invite) =>
        approved.has(invite.code) ? { ...invite, approved: true } : invite,
      ),
    };
  } catch (error) {
    console.warn('Approved invites could not be read for ' + snapshot.id + ':', error);
    return snapshot;
  }
}

const STATUS_ORDER: PermanentInviteStatus[] = ['unapproved', 'approved', 'owner', 'bot'];

/** The server's permanent invites, those needing a decision first. */
export async function listPermanentInvites(
  guild: Guild,
  approved: ReadonlySet<string>,
): Promise<PermanentInvite[]> {
  return [...(await guild.invites.fetch()).values()]
    .filter(isPermanentInvite)
    .map((invite) => ({
      code: invite.code,
      channelName:
        invite.channel && 'name' in invite.channel ? (invite.channel.name ?? null) : null,
      inviterName: invite.inviter?.username ?? null,
      uses: invite.uses ?? 0,
      status: approved.has(invite.code)
        ? ('approved' as const)
        : invite.inviterId === guild.ownerId
          ? ('owner' as const)
          : invite.inviter?.bot
            ? ('bot' as const)
            : ('unapproved' as const),
    }))
    .sort(
      (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || b.uses - a.uses,
    );
}
