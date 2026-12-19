import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AntiNukeWindow,
  DEFAULT_ANTINUKE_SETTINGS,
  GUILD_BURST_THRESHOLD,
  HOURLY_COMPOSITE_THRESHOLD,
  guildBurstThreshold,
  hourlyCompositeThreshold,
} from '../src/antinuke.js';
import { cleanupIncidentMessages } from '../src/incident-rollback.js';
import { purgeDepartedGuilds } from '../src/dashboard-api.js';

const settings = { ...DEFAULT_ANTINUKE_SETTINGS, enabled: true, windowSeconds: 60 };

describe('audit 4: guild burst contains every actor', () => {
  it('reports all non-trusted contributors, not only the last one', () => {
    const w = new AntiNukeWindow();
    let event = null;
    const actors = ['a', 'b', 'c'];
    for (let i = 0; i < GUILD_BURST_THRESHOLD && !event; i++) {
      const d = w.recordEvent('g', actors[i % 3], 'channel-delete', settings, 1000 + i * 1000);
      if (d.qualified) event = d.event;
    }
    expect(event).not.toBeNull();
    expect(event!.burstActorIds?.sort()).toEqual(['a', 'b', 'c']);
  });
  it('per-actor hits carry no accomplice list', () => {
    const w = new AntiNukeWindow();
    let event = null;
    for (let i = 0; i < 3; i++)
      event = w.recordEvent('g', 'x', 'channel-delete', settings, i).event;
    expect(event?.burstActorIds).toBeUndefined();
  });
});

describe('audit 4: caps follow the guild thresholds', () => {
  it('keeps the safety floor at default thresholds', () => {
    expect(hourlyCompositeThreshold(settings)).toBeGreaterThanOrEqual(HOURLY_COMPOSITE_THRESHOLD);
    expect(hourlyCompositeThreshold(settings)).toBeLessThanOrEqual(16);
    expect(guildBurstThreshold(settings)).toBe(GUILD_BURST_THRESHOLD);
  });
  it('rises when a server raises its own limits (big mod teams, ban waves)', () => {
    const loose = {
      ...settings,
      channelDeleteThreshold: 10,
      roleDeleteThreshold: 6,
      banKickThreshold: 25,
    };
    expect(hourlyCompositeThreshold(loose)).toBe(61);
    expect(guildBurstThreshold(loose)).toBe(20);
    const w = new AntiNukeWindow();
    // 40 bans in an hour by one mod, each window under 25: not a nuke for this server.
    for (let i = 0; i < 40; i++)
      expect(w.recordEvent('g', 'mod', 'ban-kick', loose, i * 61_000).qualified).toBe(false);
  });
});

describe('audit 4: message cleanup skips restored empty channels', () => {
  it('does not fetch messages from channels created after the incident with no messages', async () => {
    const fetched: string[] = [];
    const mk = (id: string, createdTimestamp: number, lastMessageId: string | null) => ({
      id,
      createdTimestamp,
      lastMessageId,
      isTextBased: () => true,
      messages: {
        fetch: async () => {
          fetched.push(id);
          return new Map();
        },
      },
      bulkDelete: async () => undefined,
    });
    const channels = [mk('restored', 5_000, null), mk('unknown-old', 0, null)];
    const guild = {
      channels: {
        fetch: async () => undefined,
        cache: new Map(channels.map((c) => [c.id, c])),
      },
    };
    const report = { failures: [] as string[] } as never;
    await cleanupIncidentMessages(
      guild as never,
      { actorId: 'a', startAt: 1_000, endAt: 9_000 } as never,
      report,
      { delayMs: 150, now: 10_000 },
    );
    expect(fetched).toEqual(['unknown-old']);
  });
});

describe('audit 4: departed-guild purge before the migration', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('returns nothing instead of throwing when guild_departures is missing', async () => {
    process.env.SUPABASE_URL = 'https://db.example';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'k';
    vi.stubGlobal('fetch', async () => new Response('{"code":"PGRST205"}', { status: 404 }));
    await expect(purgeDepartedGuilds(() => false)).resolves.toEqual([]);
  });
});
