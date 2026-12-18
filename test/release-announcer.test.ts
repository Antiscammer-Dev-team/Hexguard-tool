import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelType } from 'discord.js';
import { clearAppEmojiIds, setAppEmojiIds } from '../src/emojis.js';
import {
  DEFAULT_ANNOUNCE_CHANNEL_ID,
  DEFAULT_ANNOUNCE_GUILD_ID,
  EMBED_AUTHOR,
  MAX_BULLETS,
  announceGuildCommand,
  announceNewReleases,
  announcedTagsFromMessages,
  buildReleaseEmbed,
  fetchReleases,
  parseReleaseNotes,
  pickReleaseAttachment,
  readAnnouncerConfig,
  stripHtmlComments,
  renderEmojiTokens,
  resetReleaseCache,
  selectNewReleases,
  type FetchLike,
  type GitHubRelease,
} from '../src/release-announcer.js';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const SINCE = Date.parse('2026-12-18T00:00:00Z');

function release(overrides: Partial<GitHubRelease> = {}): GitHubRelease {
  return {
    id: 1,
    tag_name: 'v1.1.0',
    name: 'Hexguard v1.1.0',
    body: '### Added\n\n- Automatic incident rollback for channels (#214).\n\n### Fixed\n\n- Presets save again.',
    html_url: 'https://github.com/HexDrifter0/Hexguard-Discord-Bot/releases/tag/v1.1.0',
    draft: false,
    prerelease: false,
    published_at: '2026-12-19T10:00:00Z',
    assets: [],
    ...overrides,
  };
}

function jsonResponse(data: unknown, status = 200, etag: string | null = '"abc"') {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'etag' ? etag : null) },
    json: async () => data,
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}

beforeEach(() => {
  clearAppEmojiIds();
  resetReleaseCache();
});

afterEach(() => {
  clearAppEmojiIds();
});

describe('announcer config', () => {
  it('defaults to the official server announcements channel and is on by default', () => {
    const config = readAnnouncerConfig({});
    expect(config.enabled).toBe(true);
    expect(config.guildId).toBe(DEFAULT_ANNOUNCE_GUILD_ID);
    expect(config.channelId).toBe(DEFAULT_ANNOUNCE_CHANNEL_ID);
    expect(config.since).toBe(SINCE);
  });

  it('can be switched off and rejects malformed overrides', () => {
    const config = readAnnouncerConfig({
      RELEASE_ANNOUNCE: 'off',
      RELEASE_ANNOUNCE_CHANNEL_ID: 'not-a-snowflake',
      RELEASE_ANNOUNCE_REPO: 'evil repo/../x',
      RELEASE_ANNOUNCE_SINCE: 'garbage',
    });
    expect(config.enabled).toBe(false);
    expect(config.channelId).toBe(DEFAULT_ANNOUNCE_CHANNEL_ID);
    expect(config.repo).toBe('HexDrifter0/Hexguard-Discord-Bot');
    expect(config.since).toBe(SINCE);
  });
});

describe('selectNewReleases', () => {
  it('never re-announces releases from before the cutoff (v1.0.0)', () => {
    const v100 = release({ tag_name: 'v1.0.0', published_at: '2026-12-17T13:59:48Z' });
    expect(
      selectNewReleases([v100], { since: SINCE, now: NOW, alreadyAnnounced: new Set() }),
    ).toEqual([]);
  });

  it('skips drafts, prereleases, stale and already announced releases, oldest first', () => {
    const list = [
      release({ tag_name: 'v1.3.0', published_at: '2026-12-20T09:00:00Z' }),
      release({ tag_name: 'v1.2.0-beta', prerelease: true }),
      release({ tag_name: 'v1.2.1', draft: true }),
      release({ tag_name: 'v1.1.0', published_at: '2026-12-19T10:00:00Z' }),
      release({ tag_name: 'v1.0.9', published_at: '2026-12-19T08:00:00Z' }),
    ];
    const picked = selectNewReleases(list, {
      since: SINCE,
      now: NOW,
      alreadyAnnounced: new Set(['v1.0.9']),
    });
    expect(picked.map((r) => r.tag_name)).toEqual(['v1.1.0', 'v1.3.0']);
    const later = Date.parse('2027-01-10T00:00:00Z');
    expect(
      selectNewReleases(list, { since: SINCE, now: later, alreadyAnnounced: new Set() }),
    ).toEqual([]);
  });
});

describe('release notes parsing', () => {
  it('turns Keep-a-Changelog notes into short emoji bullets without PR refs', () => {
    const bullets = parseReleaseNotes(release().body);
    expect(bullets).toHaveLength(2);
    expect(bullets[0].text).toBe('Automatic incident rollback for channels.');
    expect(bullets[0].emoji).toBe('♻️');
    expect(bullets[1].section).toBe('fixed');
    expect(bullets[1].emoji).toBe('💻');
  });

  it('uses Hexguard application emojis once synced, including explicit :hg_*: tokens', () => {
    setAppEmojiIds([
      ['hg_restore', '111111111111111111'],
      ['hg_partner', '1583307862719996046'],
      ['hg_think', '222222222222222222'],
    ]);
    const bullets = parseReleaseNotes(
      '## Added\n- :hg_think: Want to partner? New channel.\n- Rollback restores channels.',
    );
    expect(bullets[0].emoji).toBe('<:hg_think:222222222222222222>');
    expect(bullets[0].text).toBe('Want to partner? New channel.');
    expect(bullets[1].emoji).toBe('<:hg_restore:111111111111111111>');
    expect(renderEmojiTokens('Join us :hg_partner: and :hg_unknown: now')).toBe(
      'Join us <:hg_partner:1583307862719996046> and now',
    );
  });

  it('falls back to the most similar emoji by keyword, then by section', () => {
    const [nuke, raid, other] = parseReleaseNotes(
      '### Added\n- Anti-nuke kicks faster.\n- Message flood detection.\n- Something else entirely.',
    );
    expect(nuke.emoji).toBe('☢️');
    expect(raid.emoji).toBe('🚨');
    expect(other.emoji).toBe('✅');
  });

  it('strips HTML comments, including multi-line and nested markers', () => {
    expect(stripHtmlComments('a<!-- x\ny -->b<!--<!-- -->-->c<!-- open')).toBe('abc');
    expect(stripHtmlComments('x<!-- a --!>y')).toBe('xy');
    const bullets = parseReleaseNotes('<!--\n- hidden\n-->\n- Visible item.');
    expect(bullets.map((b) => b.text)).toEqual(['Visible item.']);
  });

  it('shortens very long bullets', () => {
    const long = 'Word '.repeat(120);
    const [bullet] = parseReleaseNotes('- ' + long);
    expect(bullet.text.length).toBeLessThanOrEqual(220);
  });
});

describe('release embed', () => {
  it('matches the manual v1 announcement style with footer marker and links', () => {
    const json = buildReleaseEmbed(release()).toJSON();
    expect(json.title).toBe('🛡️ Hexguard v1.1.0 is live');
    expect(json.author?.name).toBe(EMBED_AUTHOR);
    expect(json.footer?.text).toBe('Hexguard · v1.1.0');
    expect(json.url).toContain('/releases/tag/v1.1.0');
    expect(json.description).toContain('https://hexguard.pages.dev/trust');
    expect(json.description).toContain('https://discordbotlist.com/bots/hexguard');
    expect(json.description).toContain('https://discord.gg/MTAwtMN7Fz');
    expect(json.timestamp).toBe('2026-12-19T10:00:00.000Z');
  });

  it('stays within Discord limits and links the full notes when there are many items', () => {
    const body = Array.from({ length: 40 }, (_, n) => '- Item ' + n + ' ' + 'x'.repeat(300)).join(
      '\n',
    );
    const json = buildReleaseEmbed(release({ name: 'N'.repeat(400), body })).toJSON();
    expect(json.title!.length).toBeLessThanOrEqual(256);
    expect(json.description!.length).toBeLessThanOrEqual(4096);
    expect(json.description).toContain('more in the [full release notes]');
    expect(json.description!.split('\n').filter((l) => l.includes('Item ')).length).toBe(
      MAX_BULLETS,
    );
  });

  it('prefixes Hexguard when the release name is just a tag', () => {
    expect(buildReleaseEmbed(release({ name: 'v0.7.0' })).toJSON().title).toBe(
      '🛡️ Hexguard v0.7.0 is live',
    );
  });

  it('handles empty notes and a missing name', () => {
    const json = buildReleaseEmbed(release({ name: '', body: null })).toJSON();
    expect(json.title).toBe('🛡️ Hexguard v1.1.0 is live');
    expect(json.description).toContain('A new Hexguard release is available.');
  });
});

describe('attachments', () => {
  const asset = (name: string, content_type: string, size = 1000) => ({
    name,
    content_type,
    size,
    browser_download_url: 'https://github.com/HexDrifter0/x/releases/download/v1/' + name,
  });

  it('prefers an mp4 under 10 MB, then an image, and ignores oversized or odd assets', () => {
    expect(
      pickReleaseAttachment(
        release({
          assets: [
            asset('big.mp4', 'video/mp4', 50 * 1024 * 1024),
            asset('shot.png', 'image/png'),
            asset('demo.mp4', 'video/mp4'),
          ],
        }),
      )?.name,
    ).toBe('demo.mp4');
    expect(pickReleaseAttachment(release({ assets: [asset('shot.png', 'image/png')] }))?.name).toBe(
      'shot.png',
    );
    expect(pickReleaseAttachment(release({ assets: [asset('../x.png', 'image/png')] }))).toBeNull();
    expect(pickReleaseAttachment(release({ assets: [asset('a.zip', 'application/zip')] }))).toBe(
      null,
    );
  });
});

describe('dedupe from channel history', () => {
  it('reads tags from bot and webhook release embeds only', () => {
    const embed = (author: string, footer: string) => ({
      author: { name: author },
      footer: { text: footer },
    });
    const tags = announcedTagsFromMessages(
      [
        {
          author: { id: 'bot' },
          webhookId: null,
          embeds: [embed(EMBED_AUTHOR, 'Hexguard · v1.1.0')],
        },
        {
          author: { id: 'hook' },
          webhookId: '9',
          embeds: [embed(EMBED_AUTHOR, 'Hexguard · v1.0.9')],
        },
        {
          author: { id: 'user' },
          webhookId: null,
          embeds: [embed(EMBED_AUTHOR, 'Hexguard · v9.9.9')],
        },
        { author: { id: 'bot' }, webhookId: null, embeds: [embed('Other', 'Hexguard · v8.8.8')] },
      ] as never,
      'bot',
    );
    expect([...tags].sort()).toEqual(['v1.0.9', 'v1.1.0']);
  });
});

describe('GitHub fetch', () => {
  it('uses the ETag and returns the cached list on 304', async () => {
    const calls: Array<Record<string, string> | undefined> = [];
    const fetchImpl = vi.fn(async (_url: string, init?: { headers?: Record<string, string> }) => {
      calls.push(init?.headers);
      return calls.length === 1 ? jsonResponse([release()]) : jsonResponse(null, 304);
    }) as unknown as FetchLike;
    expect((await fetchReleases('o/r', fetchImpl)).map((r) => r.tag_name)).toEqual(['v1.1.0']);
    expect((await fetchReleases('o/r', fetchImpl)).map((r) => r.tag_name)).toEqual(['v1.1.0']);
    expect(calls[1]?.['If-None-Match']).toBe('"abc"');
  });

  it('throws on GitHub errors', async () => {
    const fetchImpl = (async () => jsonResponse({}, 500)) as unknown as FetchLike;
    await expect(fetchReleases('o/r', fetchImpl)).rejects.toThrow('500');
  });
});

describe('announceNewReleases', () => {
  function fakeClient(options: { history?: unknown[]; type?: ChannelType; guildId?: string } = {}) {
    const sent: unknown[] = [];
    const crosspost = vi.fn(async () => undefined);
    const channel = {
      type: options.type ?? ChannelType.GuildAnnouncement,
      guildId: options.guildId ?? DEFAULT_ANNOUNCE_GUILD_ID,
      messages: {
        fetch: vi.fn(async () => new Map((options.history ?? []).map((m, n) => [n, m]))),
      },
      send: vi.fn(async (payload: unknown) => {
        sent.push(payload);
        return { crosspostable: true, crosspost };
      }),
    };
    const client = {
      user: { id: 'bot' },
      channels: { fetch: vi.fn(async () => channel) },
    };
    return { client: client as never, channel, sent, crosspost };
  }
  const config = { ...readAnnouncerConfig({}) };
  const fetchImpl = (async () => jsonResponse([release()])) as unknown as FetchLike;

  it('posts a new release once and publishes it to followers', async () => {
    const { client, sent, crosspost } = fakeClient();
    const first = await announceNewReleases(client, { config, fetchImpl, now: NOW });
    expect(first.posted).toEqual(['v1.1.0']);
    expect(sent).toHaveLength(1);
    expect(crosspost).toHaveBeenCalledTimes(1);
    expect((sent[0] as { allowedMentions: unknown }).allowedMentions).toEqual({ parse: [] });
    const second = await announceNewReleases(client, { config, fetchImpl, now: NOW });
    expect(second.posted).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it('skips releases already in the channel (e.g. after a restart)', async () => {
    const { client, sent } = fakeClient({
      history: [
        {
          author: { id: 'bot' },
          webhookId: null,
          embeds: [{ author: { name: EMBED_AUTHOR }, footer: { text: 'Hexguard · v1.2.0' } }],
        },
      ],
    });
    const result = await announceNewReleases(client, {
      config,
      fetchImpl: (async () =>
        jsonResponse([release({ tag_name: 'v1.2.0' })])) as unknown as FetchLike,
      now: NOW,
    });
    expect(result.posted).toEqual([]);
    expect(sent).toHaveLength(0);
  });

  it('does nothing when disabled or when the channel is not in the official server', async () => {
    const off = fakeClient();
    expect(
      (await announceNewReleases(off.client, { config: { ...config, enabled: false }, fetchImpl }))
        .skipped,
    ).toBe('disabled');
    const elsewhere = fakeClient({ guildId: '999999999999999999' });
    expect(
      (await announceNewReleases(elsewhere.client, { config, fetchImpl, now: NOW })).skipped,
    ).toBe('channel unavailable');
    expect(elsewhere.sent).toHaveLength(0);
  });
});

describe('/announce command', () => {
  it('is an admin-default, guild-only preview command (registered only in the official server)', () => {
    const json = announceGuildCommand.toJSON();
    expect(json.name).toBe('announce');
    expect(json.default_member_permissions).toBe('8');
    expect(json.options?.map((o) => o.name)).toEqual(['preview']);
  });
});
