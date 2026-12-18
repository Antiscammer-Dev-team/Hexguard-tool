import { describe, expect, it } from 'vitest';
import {
  buildBotListTargets,
  formatBotListResults,
  postDiscordForgeHeartbeat,
  postBotListStats,
  type FetchLike,
} from '../src/bot-list-stats.js';

const stats = { guildCount: 12, userCount: 340, shardCount: 1 };

describe('bot directory stats', () => {
  it('skips every directory when no token is configured', () => {
    expect(buildBotListTargets('158242410182030547', stats, {})).toEqual([]);
    expect(
      buildBotListTargets('158242410182030547', stats, { TOPGG_TOKEN: '  ', DBL_TOKEN: '' }),
    ).toEqual([]);
  });

  it('builds the right endpoint and body for each configured directory', () => {
    const targets = buildBotListTargets('100000000000000042', stats, {
      TOPGG_TOKEN: 'a',
      DBL_TOKEN: 'b',
      DBOTSGG_TOKEN: 'c',
    });
    expect(targets.map((t) => [t.name, t.url, t.body])).toEqual([
      [
        'top.gg',
        'https://top.gg/api/bots/100000000000000042/stats',
        { server_count: 12, shard_count: 1 },
      ],
      [
        'discordbotlist',
        'https://discordbotlist.com/api/v1/bots/100000000000000042/stats',
        { guilds: 12, users: 340 },
      ],
      [
        'discord.bots.gg',
        'https://discord.bots.gg/api/v1/bots/100000000000000042/stats',
        { guildCount: 12, shardCount: 1 },
      ],
    ]);
  });

  it('posts with the token as Authorization and reports each result', async () => {
    const calls: { url: string; auth: string; body: string }[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, auth: init.headers.Authorization, body: init.body });
      return { ok: !url.includes('top.gg'), status: url.includes('top.gg') ? 401 : 200 };
    };
    const results = await postBotListStats('100000000000000007', stats, {
      env: { TOPGG_TOKEN: 'tg', DBL_TOKEN: 'dbl' },
      fetchImpl,
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual({
      url: 'https://discordbotlist.com/api/v1/bots/100000000000000007/stats',
      auth: 'dbl',
      body: JSON.stringify({ guilds: 12, users: 340 }),
    });
    expect(formatBotListResults(results)).toBe('top.gg: failed (401), discordbotlist: ok (200)');
  });

  it('never throws and never leaks the token in errors', async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error('boom secret-token boom');
    };
    const results = await postBotListStats('100000000000000007', stats, {
      env: { DBL_TOKEN: 'secret-token' },
      fetchImpl,
    });
    expect(results).toEqual([{ name: 'discordbotlist', ok: false, error: 'request failed' }]);
  });

  it('rejects an invalid bot id and non-finite counts', () => {
    expect(buildBotListTargets('../evil', stats, { DBL_TOKEN: 'x' })).toEqual([]);
    const [t] = buildBotListTargets(
      '100000000000000001',
      { guildCount: Number.NaN, userCount: Infinity, shardCount: Number.NaN },
      { TOPGG_TOKEN: 'x' },
    );
    expect(t.body).toEqual({ server_count: 0, shard_count: 1 });
  });

  it('uses a Bearer token for DiscordForge stats and heartbeat', async () => {
    const [t] = buildBotListTargets('100000000000000001', stats, { DISCORDFORGE_TOKEN: 'df' });
    expect([t.url, t.authorization, t.body]).toEqual([
      'https://discordforge.org/api/v1/bots/stats',
      'Bearer df',
      { server_count: 12, shard_count: 1, user_count: 340 },
    ]);
    const seen: string[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      seen.push(url + ' ' + init.headers.Authorization);
      return { ok: true, status: 200 };
    };
    expect(await postDiscordForgeHeartbeat({ env: {}, fetchImpl })).toBeNull();
    expect(
      await postDiscordForgeHeartbeat({ env: { DISCORDFORGE_TOKEN: 'df' }, fetchImpl }),
    ).toEqual({ name: 'discordforge heartbeat', ok: true, status: 200 });
    expect(seen).toEqual(['https://discordforge.org/api/v1/bots/heartbeat Bearer df']);
  });
});
