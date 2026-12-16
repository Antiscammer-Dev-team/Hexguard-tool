export type DiscordGuild = {
  id: string;
  name: string;
  icon: string | null;
  permissions: string;
};

export class DiscordApiError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number | null = null,
  ) {
    super(`Discord API request failed (HTTP ${status})`);
    this.name = 'DiscordApiError';
  }
}

type DiscordResponse = {
  ok: boolean;
  status: number;
  headers: Headers;
  json(): Promise<unknown>;
};
type Fetcher = (input: string, init?: RequestInit) => Promise<DiscordResponse>;
type Sleeper = (milliseconds: number) => Promise<void>;

const endpoint = 'https://discord.com/api/v10/users/@me/guilds';

function getRetryAfterMs(response: DiscordResponse, body: unknown): number | null {
  const payload = body as { retry_after?: unknown } | null;
  const fromBody = typeof payload?.retry_after === 'number' ? payload.retry_after * 1000 : null;
  const fromHeader = Number(response.headers.get('Retry-After')) * 1000;
  const value = fromBody ?? (Number.isFinite(fromHeader) && fromHeader > 0 ? fromHeader : null);
  return value === null ? null : Math.max(0, value);
}

export function createDiscordGuildCache(
  fetcher: Fetcher = fetch as unknown as Fetcher,
  ttlMs = 60_000,
  sleep: Sleeper = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
) {
  const cache = new Map<string, { expiresAt: number; guilds: DiscordGuild[] }>();
  const inFlight = new Map<string, Promise<DiscordGuild[]>>();

  async function load(token: string): Promise<DiscordGuild[]> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetcher(endpoint, {
        headers: { Authorization: 'Bearer ' + token },
      });
      if (response.ok) return (await response.json()) as DiscordGuild[];
      if (response.status === 429) {
        const body = await response.json().catch(() => null);
        const delay = getRetryAfterMs(response, body);
        if (attempt === 0 && delay !== null) {
          await sleep(Math.min(delay, 5_000));
          continue;
        }
        throw new DiscordApiError(429, delay);
      }
      throw new DiscordApiError(response.status);
    }
    throw new DiscordApiError(429);
  }

  return {
    get(sessionId: string, token: string): Promise<DiscordGuild[]> {
      const cached = cache.get(sessionId);
      if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.guilds);
      if (cached) cache.delete(sessionId);

      const pending = inFlight.get(sessionId);
      if (pending) return pending;

      const request = load(token)
        .then((guilds) => {
          cache.set(sessionId, { guilds, expiresAt: Date.now() + ttlMs });
          return guilds;
        })
        .finally(() => inFlight.delete(sessionId));
      inFlight.set(sessionId, request);
      return request;
    },
    clear(sessionId: string) {
      cache.delete(sessionId);
      inFlight.delete(sessionId);
    },
  };
}
