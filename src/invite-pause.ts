import { Routes, type Guild } from 'discord.js';

type IncidentsData = {
  invites_disabled_until?: string | null;
  dms_disabled_until?: string | null;
} | null;

const MAX_PAUSE_MS = 24 * 60 * 60 * 1000;

async function readIncidents(guild: Guild): Promise<IncidentsData> {
  const raw = (await guild.client.rest.get(Routes.guild(guild.id))) as {
    incidents_data?: IncidentsData;
  };
  return raw.incidents_data ?? null;
}

/** True when invites are paused, either by the legacy feature flag or an active incident action. */
export async function isInvitePaused(guild: Guild): Promise<boolean> {
  if (guild.features.includes('INVITES_DISABLED')) return true;
  const until = (await readIncidents(guild).catch(() => null))?.invites_disabled_until;
  return Boolean(until && Date.parse(until) > Date.now());
}

/**
 * Pause invites with Discord's incident actions (PUT /guilds/{id}/incident-actions, needs Manage Server).
 * The pause expires by itself (max 24 h); an existing DM pause is preserved.
 */
export async function pauseInvites(guild: Guild, until: Date) {
  const incidents = await readIncidents(guild).catch(() => null);
  const capped = new Date(Math.min(until.getTime(), Date.now() + MAX_PAUSE_MS));
  await guild.client.rest.put(`/guilds/${guild.id}/incident-actions`, {
    body: {
      invites_disabled_until: capped.toISOString(),
      dms_disabled_until: incidents?.dms_disabled_until ?? null,
    },
  });
}

export async function resumeInvites(guild: Guild) {
  const incidents = await readIncidents(guild).catch(() => null);
  await guild.client.rest.put(`/guilds/${guild.id}/incident-actions`, {
    body: {
      invites_disabled_until: null,
      dms_disabled_until: incidents?.dms_disabled_until ?? null,
    },
  });
  // Older Hexguard versions used the INVITES_DISABLED feature; clear it too if still set.
  if (guild.features.includes('INVITES_DISABLED')) await guild.disableInvites(false);
}
