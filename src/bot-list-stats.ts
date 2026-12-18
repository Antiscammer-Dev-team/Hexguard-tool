/**
 * Posts Hexguard's public server count to bot directories (top.gg, discordbotlist.com,
 * discord.bots.gg, DiscordForge) so their listings and rankings show real numbers.
 *
 * Each directory is opt-in through its own env var. A missing token simply skips that
 * directory, so the bot runs fine before a listing is approved. Tokens are never logged.
 */

export const BOT_LIST_STATS_INTERVAL_MS = 30 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;

export interface BotListStats {
  guildCount: number;
  userCount: number;
  shardCount: number;
}

export interface BotListTarget {
  name: string;
  url: string;
  token: string;
  /** Full Authorization header value. */
  authorization: string;
  body: Record<string, number>;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number }>;

export interface BotListPostResult {
  name: string;
  ok: boolean;
  status?: number;
  error?: string;
}

function cleanToken(value: string | undefined): string | undefined {
  const token = value?.trim();
  return token ? token : undefined;
}

/** Builds one request per directory that has a token configured. */
export function buildBotListTargets(
  botId: string,
  stats: BotListStats,
  env: Record<string, string | undefined> = process.env,
): BotListTarget[] {
  if (!/^\d{17,20}$/.test(botId)) return [];
  const count = (value: number, min: number) =>
    Number.isFinite(value) ? Math.max(min, Math.floor(value)) : min;
  const guilds = count(stats.guildCount, 0);
  const users = count(stats.userCount, 0);
  const shards = count(stats.shardCount, 1);
  const targets: BotListTarget[] = [];

  const topgg = cleanToken(env.TOPGG_TOKEN);
  if (topgg) {
    targets.push({
      name: 'top.gg',
      url: `https://top.gg/api/bots/${botId}/stats`,
      token: topgg,
      authorization: topgg,
      body: { server_count: guilds, shard_count: shards },
    });
  }

  const dbl = cleanToken(env.DBL_TOKEN);
  if (dbl) {
    targets.push({
      name: 'discordbotlist',
      url: `https://discordbotlist.com/api/v1/bots/${botId}/stats`,
      token: dbl,
      authorization: dbl,
      body: { guilds, users },
    });
  }

  const dbgg = cleanToken(env.DBOTSGG_TOKEN);
  if (dbgg) {
    targets.push({
      name: 'discord.bots.gg',
      url: `https://discord.bots.gg/api/v1/bots/${botId}/stats`,
      token: dbgg,
      authorization: dbgg,
      body: { guildCount: guilds, shardCount: shards },
    });
  }

  const forge = cleanToken(env.DISCORDFORGE_TOKEN);
  if (forge) {
    targets.push({
      name: 'discordforge',
      url: 'https://discordforge.org/api/v1/bots/stats',
      token: forge,
      authorization: `Bearer ${forge}`,
      body: { server_count: guilds, shard_count: shards, user_count: users },
    });
  }

  return targets;
}

export const DISCORDFORGE_HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Push-based uptime for DiscordForge (shows the bot as online on its listing).
 * Returns null when DISCORDFORGE_TOKEN is not set.
 */
export async function postDiscordForgeHeartbeat(
  options: { env?: Record<string, string | undefined>; fetchImpl?: FetchLike } = {},
): Promise<BotListPostResult | null> {
  const token = cleanToken((options.env ?? process.env).DISCORDFORGE_TOKEN);
  if (!token) return null;
  const fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike);
  try {
    const response = await fetchImpl('https://discordforge.org/api/v1/bots/heartbeat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return { name: 'discordforge heartbeat', ok: response.ok, status: response.status };
  } catch {
    return { name: 'discordforge heartbeat', ok: false, error: 'request failed' };
  }
}

/** Posts stats to every configured directory. Never throws; returns one result per target. */
export async function postBotListStats(
  botId: string,
  stats: BotListStats,
  options: { env?: Record<string, string | undefined>; fetchImpl?: FetchLike } = {},
): Promise<BotListPostResult[]> {
  const fetchImpl = options.fetchImpl ?? (fetch as unknown as FetchLike);
  const targets = buildBotListTargets(botId, stats, options.env ?? process.env);
  return Promise.all(
    targets.map(async (target): Promise<BotListPostResult> => {
      try {
        const response = await fetchImpl(target.url, {
          method: 'POST',
          headers: { Authorization: target.authorization, 'Content-Type': 'application/json' },
          body: JSON.stringify(target.body),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        return { name: target.name, ok: response.ok, status: response.status };
      } catch (error) {
        // Generic reason only, so neither the token nor other internals can leak into logs.
        const timedOut = error instanceof Error && error.name === 'TimeoutError';
        return { name: target.name, ok: false, error: timedOut ? 'timeout' : 'request failed' };
      }
    }),
  );
}

export function formatBotListResults(results: BotListPostResult[]): string {
  return results
    .map(
      (r) =>
        `${r.name}: ${r.ok ? 'ok' : 'failed'}${r.status ? ` (${r.status})` : ''}${r.error ? ` (${r.error})` : ''}`,
    )
    .join(', ');
}
