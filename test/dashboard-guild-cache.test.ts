import { describe, expect, it, vi } from 'vitest';
import { createDiscordGuildCache } from '../src/discord-guild-cache.js';

const guilds = [{ id: '123', name: 'Test server', icon: null, permissions: '32' }];

function response(status: number, body: unknown, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    json: vi.fn().mockResolvedValue(body),
  };
}

describe('Discord guild cache', () => {
  it('caches guilds per session', async () => {
    const fetcher = vi.fn().mockResolvedValue(response(200, guilds));
    const cache = createDiscordGuildCache(fetcher, 60_000);
    await expect(cache.get('session-a', 'token')).resolves.toEqual(guilds);
    await expect(cache.get('session-a', 'token')).resolves.toEqual(guilds);
    await expect(cache.get('session-b', 'token')).resolves.toEqual(guilds);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent requests for the same session', async () => {
    let finish!: (value: ReturnType<typeof response>) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<ReturnType<typeof response>>((resolve) => {
          finish = resolve;
        }),
    );
    const cache = createDiscordGuildCache(fetcher);
    const first = cache.get('session-a', 'token');
    const second = cache.get('session-a', 'token');
    expect(fetcher).toHaveBeenCalledTimes(1);
    finish(response(200, guilds));
    await expect(Promise.all([first, second])).resolves.toEqual([guilds, guilds]);
  });

  it('waits for retry_after and retries one Discord 429', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(429, { retry_after: 1.25 }))
      .mockResolvedValueOnce(response(200, guilds));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const cache = createDiscordGuildCache(fetcher, 60_000, sleep);
    await expect(cache.get('session-a', 'token')).resolves.toEqual(guilds);
    expect(sleep).toHaveBeenCalledWith(1250);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('caps the retry sleep at five seconds', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(429, { retry_after: 30 }))
      .mockResolvedValueOnce(response(200, guilds));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const cache = createDiscordGuildCache(fetcher, 60_000, sleep);
    await expect(cache.get('session-a', 'token')).resolves.toEqual(guilds);
    expect(sleep).toHaveBeenCalledWith(5_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('preserves status and retry delay when Discord rate limits again', async () => {
    const fetcher = vi.fn().mockResolvedValue(response(429, { retry_after: 2 }));
    const cache = createDiscordGuildCache(fetcher, 60_000, vi.fn().mockResolvedValue(undefined));
    await expect(cache.get('session-a', 'token')).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 2000,
    });
  });
});
