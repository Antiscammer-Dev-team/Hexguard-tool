import { describe, expect, it } from 'vitest';
import { ApplicationIntegrationType, InteractionContextType } from 'discord.js';
import {
  analyzeMessage,
  analyzeUrl,
  assessInvite,
  formatInviteAge,
  extractLinks,
  inviteReport,
  linkReport,
  parseInviteCode,
  shouldShowUserAppCta,
  userAppBotCheckCta,
  useGuildBotCheck,
  HEXGUARD_INVITE,
} from '../src/user-app.js';
import {
  botCheckCommand,
  checkInviteCommand,
  checkLinkCommand,
  commands,
} from '../src/commands.js';
import { normalizeCommands } from '../src/registerCommands.js';

describe('user-installable command definitions', () => {
  it('check-link, check-invite and botcheck install for users and servers, in all contexts', () => {
    for (const command of [checkLinkCommand, checkInviteCommand, botCheckCommand]) {
      const json = command.toJSON();
      expect(json.integration_types).toEqual([
        ApplicationIntegrationType.GuildInstall,
        ApplicationIntegrationType.UserInstall,
      ]);
      expect(json.contexts).toEqual([
        InteractionContextType.Guild,
        InteractionContextType.BotDM,
        InteractionContextType.PrivateChannel,
      ]);
      expect(json.default_member_permissions ?? null).toBeNull();
    }
  });

  it('keeps every other command guild-install and guild-only', () => {
    const portable = new Set(['check-link', 'check-invite', 'botcheck']);
    for (const command of commands) {
      const json = command.toJSON();
      if (portable.has(json.name)) continue;
      expect(json.integration_types ?? [0]).toEqual([0]);
      expect(json.contexts).toEqual([InteractionContextType.Guild]);
    }
  });

  it('treats a missing integration_types as guild install when comparing with Discord', () => {
    const [local] = normalizeCommands([{ name: 'x', description: 'y' }]);
    const [remote] = normalizeCommands([{ name: 'x', description: 'y', integration_types: [0] }]);
    expect(local).toEqual(remote);
  });
});

describe('analyzeUrl', () => {
  const verdict = (url: string) => analyzeUrl(url).verdict;

  it('passes official domains', () => {
    expect(verdict('https://discord.com/channels/@me')).toBe('safe');
    expect(verdict('https://discord.gift/abc123')).toBe('safe');
    expect(verdict('https://store.steampowered.com/app/359550')).toBe('safe');
    expect(verdict('https://github.com/HexDrifter0/Hexguard-Discord-Bot')).toBe('safe');
  });

  it('flags misspelled look-alikes as dangerous', () => {
    expect(verdict('https://dlscord.com/gift/abc')).toBe('dangerous');
    expect(verdict('https://d1scord.gg/x')).toBe('dangerous');
    expect(verdict('https://steamcommunlty.com/tradeoffer')).toBe('dangerous');
    expect(verdict('https://stearncommunity.ru/login')).toBe('dangerous');
  });

  it('flags brand + bait hosts as dangerous, plain brand mentions only as suspicious', () => {
    expect(verdict('https://discord-nitro.gift/claim')).toBe('dangerous');
    expect(verdict('https://free-discordnitro.com')).toBe('dangerous');
    expect(verdict('https://mydiscordtools.com')).toBe('suspicious');
  });

  it('does not flag known legit third-party sites that use the brand name', () => {
    expect(verdict('https://discord.js.org/docs')).toBe('safe');
    expect(verdict('https://discordbotlist.com/bots/x')).toBe('safe');
    expect(verdict('https://steamdb.info/app/1')).toBe('safe');
  });

  it('catches the @ credentials trick and reports the real host', () => {
    const r = analyzeUrl('https://discord.com@evil.example/login');
    expect(r.verdict).toBe('dangerous');
    expect(r.host).toBe('evil.example');
  });

  it('flags QR-login and guilds.join links even on discord.com', () => {
    expect(verdict('https://discord.com/ra/abcdef123')).toBe('dangerous');
    expect(
      verdict(
        'https://discord.com/oauth2/authorize?client_id=123456789012345678&scope=identify+guilds.join',
      ),
    ).toBe('dangerous');
  });

  it('warns on bot invites asking for Administrator', () => {
    const r = analyzeUrl(
      'https://discord.com/oauth2/authorize?client_id=123456789012345678&permissions=8&scope=bot',
    );
    expect(r.verdict).toBe('suspicious');
    expect(r.findings[0].en).toMatch(/Administrator/);
  });

  it('flags shorteners, IP loggers, raw IPs, punycode, risky TLDs and downloads', () => {
    expect(verdict('https://bit.ly/3abc')).toBe('suspicious');
    expect(verdict('https://grabify.link/ABC')).toBe('dangerous');
    expect(verdict('http://185.12.4.9/login')).toBe('suspicious');
    expect(verdict('https://xn--dscord-4ve.com')).not.toBe('safe');
    expect(verdict('https://cool-prizes.xyz')).toBe('suspicious');
    expect(verdict('https://mega-game.net/beta/Setup.exe')).toBe('dangerous');
  });
});

describe('user-app CTA and invite age wording', () => {
  it('shows the add-Hexguard CTA only outside guild interactions, in both locales', () => {
    expect(shouldShowUserAppCta(false)).toBe(true);
    expect(shouldShowUserAppCta(true)).toBe(false);
    expect(userAppBotCheckCta(false, true)).toBeUndefined();
    expect(userAppBotCheckCta(true, true)).toBeUndefined();
    expect(userAppBotCheckCta(false, false)).toContain('Protect your server');
    expect(userAppBotCheckCta(true, false)).toContain('Protege tu servidor');
    for (const [spanish, label] of [
      [false, 'Protect your server'],
      [true, 'Protege tu servidor'],
    ] as const) {
      expect(linkReport('https://example.com', spanish, true).toJSON().description).toContain(
        label,
      );
      expect(linkReport('https://example.com', spanish, false).toJSON().description).not.toContain(
        label,
      );
    }
  });

  it('uses today and singular day wording in English and Spanish', () => {
    expect(formatInviteAge(0, false)).toBe('today');
    expect(formatInviteAge(0, true)).toBe('hoy');
    expect(formatInviteAge(1, false)).toBe('1 day ago');
    expect(formatInviteAge(1, true)).toBe('hace 1 día');
    expect(formatInviteAge(2, false)).toBe('2 days ago');
    expect(formatInviteAge(2, true)).toBe('hace 2 días');
  });
});

describe('analyzeMessage', () => {
  it('finds links inside a full message and bare domains', () => {
    expect(extractLinks('hey check https://dlscord.com/gift now!')).toEqual([
      'https://dlscord.com/gift',
    ]);
    expect(extractLinks('go to steamcommunlty.com/trade')).toEqual([
      'https://steamcommunlty.com/trade',
    ]);
  });

  it('catches masked links whose text names another site', () => {
    const r = analyzeMessage('[discord.com/gift](https://free-gifts.example/x)');
    expect(r.verdict).toBe('dangerous');
    expect(r.findings.some((f) => /really opens/.test(f.en))).toBe(true);
  });

  it('catches fake verify QR text and phishing phrases without links', () => {
    expect(analyzeMessage('Scan the QR code to verify your account').verdict).toBe('dangerous');
    expect(analyzeMessage('free discord nitro for everyone').verdict).toBe('suspicious');
    expect(analyzeMessage('hello how are you').verdict).toBe('safe');
  });

  it('renders an ephemeral-ready report with the CTA and no clickable scanned link', () => {
    const embed = linkReport('https://dlscord.com/gift', false).toJSON();
    expect(embed.title).toMatch(/Dangerous/);
    expect(embed.description).toContain('`dlscord.com`');
    expect(embed.description).not.toContain('](https://dlscord.com');
    expect(embed.description).toContain(HEXGUARD_INVITE);
    const es = linkReport('https://discord.com', true).toJSON();
    expect(es.title).toMatch(/Sin señales/);
    expect(es.description).toContain('Protege tu servidor');
  });
});

describe('invites', () => {
  it('parses invite links and codes', () => {
    expect(parseInviteCode('https://discord.gg/MTAwtMN7Fz')).toBe('MTAwtMN7Fz');
    expect(parseInviteCode('discord.com/invite/abc-123')).toBe('abc-123');
    expect(parseInviteCode('abc123')).toBe('abc123');
    expect(parseInviteCode('https://evil.example/x y')).toBeNull();
  });

  // Snowflake for a server created ~2 days before `now`.
  const now = Date.UTC(2026, 11, 18);
  const idFor = (ms: number) => ((BigInt(ms) - 1420070400000n) << 22n).toString();

  it('flags brand-new servers pretending to be Discord', () => {
    const r = assessInvite({
      guildId: idFor(now - 2 * 86_400_000),
      name: 'Discord Support Team',
      description: 'Verify your account here',
      features: [],
      verificationLevel: 0,
      memberCount: 40,
      presenceCount: 5,
      vanity: null,
      expiresAt: null,
      now,
    });
    expect(r.verdict).toBe('dangerous');
    expect(r.ageDays).toBe(2);
  });

  it('renders invite age and hides the CTA inside guilds in English and Spanish', () => {
    const facts = {
      guildId: idFor(now),
      name: 'Example',
      description: null,
      features: [],
      verificationLevel: 2,
      memberCount: 10,
      presenceCount: 3,
      vanity: null,
      expiresAt: null,
      now,
    };
    const en = inviteReport(facts, false, false).toJSON().description ?? '';
    const es = inviteReport(facts, true, false).toJSON().description ?? '';
    expect(en).toContain('**Created:** today');
    expect(es).toContain('**Creado:** hoy');
    expect(en).not.toContain('Protect your server');
    expect(es).not.toContain('Protege tu servidor');
    const oneDay = { ...facts, guildId: idFor(now - 86_400_000) };
    expect(inviteReport(oneDay, false, false).toJSON().description).toContain(
      '**Created:** 1 day ago',
    );
    expect(inviteReport(oneDay, true, false).toJSON().description).toContain(
      '**Creado:** hace 1 día',
    );
    expect(inviteReport(facts, false, true).toJSON().description).toContain('Protect your server');
    expect(inviteReport(facts, true, true).toJSON().description).toContain('Protege tu servidor');
  });

  it('passes an old, verified community', () => {
    const r = assessInvite({
      guildId: idFor(now - 900 * 86_400_000),
      name: 'Rainbow Six Siege',
      description: null,
      features: ['VERIFIED', 'COMMUNITY'],
      verificationLevel: 2,
      memberCount: 500_000,
      presenceCount: 90_000,
      vanity: 'rainbow6',
      expiresAt: null,
      now,
    });
    expect(r.verdict).toBe('safe');
    const embed = inviteReport(
      {
        guildId: idFor(now - 900 * 86_400_000),
        name: 'Rainbow Six Siege',
        description: null,
        features: ['VERIFIED'],
        verificationLevel: 2,
        memberCount: 500_000,
        presenceCount: 90_000,
        vanity: 'rainbow6',
        expiresAt: null,
        now,
      },
      false,
    ).toJSON();
    expect(embed.description).toContain('500,000');
    expect(embed.description).toContain(HEXGUARD_INVITE);
  });
});

describe('useGuildBotCheck', () => {
  const base = (over: Record<string, unknown>) => over as never;
  it('uses the guild version only when guild-installed and the caller can manage the server', () => {
    const memberPermissions = { has: () => true };
    expect(
      useGuildBotCheck(
        base({ guild: {}, authorizingIntegrationOwners: { 0: '1' }, memberPermissions }),
      ),
    ).toBe(true);
    expect(useGuildBotCheck(base({ guild: null, authorizingIntegrationOwners: { 1: '2' } }))).toBe(
      false,
    );
    expect(
      useGuildBotCheck(
        base({
          guild: {},
          authorizingIntegrationOwners: { 0: '1' },
          memberPermissions: { has: () => false },
        }),
      ),
    ).toBe(false);
  });
});

describe('dmHelpReply', () => {
  it('answers plain DMs with the slash commands, at most once per user per hour', async () => {
    const { dmHelpReply } = await import('../src/user-app.js');
    const t = Date.UTC(2026, 11, 18, 20);
    const first = dmHelpReply('u1', t);
    expect(first).toContain('/check-link');
    expect(first).toContain('Escribe `/`');
    expect(dmHelpReply('u1', t + 30 * 60_000)).toBeNull();
    expect(dmHelpReply('u1', t + 61 * 60_000)).toContain('/botcheck');
    expect(dmHelpReply('u2', t)).not.toBeNull();
  });
});

describe('assessInvite false positives', () => {
  const now = Date.UTC(2026, 11, 18);
  const idFor = (ms: number) => ((BigInt(ms) - 1420070400000n) << 22n).toString();
  it('does not flag the official Hexguard support server as suspicious', () => {
    const r = assessInvite({
      guildId: '1582433462713847818',
      name: 'Hexguard',
      description: 'Official home of Hexguard, a free open-source Discord security bot.',
      features: ['COMMUNITY'],
      verificationLevel: 3,
      memberCount: 8,
      presenceCount: 7,
      vanity: null,
      expiresAt: null,
      now: Date.UTC(2026, 11, 21),
    });
    expect(r.verdict).toBe('safe');
    expect(r.findings).toEqual([]);
  });
  it('a brand-new but normal community is only suspicious, not dangerous', () => {
    const r = assessInvite({
      guildId: idFor(now - 3 * 86_400_000),
      name: 'Hexguard',
      description: 'Support server for Hexguard, a free open-source Discord security bot.',
      features: ['COMMUNITY'],
      verificationLevel: 3,
      memberCount: 6,
      presenceCount: 5,
      vanity: null,
      expiresAt: null,
      now,
    });
    expect(r.verdict).toBe('suspicious');
    expect(r.findings).toHaveLength(1);
  });
  it('a new server with scam bait is dangerous', () => {
    const r = assessInvite({
      guildId: idFor(now - 1 * 86_400_000),
      name: 'Free Nitro Drop',
      description: null,
      features: [],
      verificationLevel: 1,
      memberCount: 300,
      presenceCount: 40,
      vanity: null,
      expiresAt: null,
      now,
    });
    expect(r.verdict).toBe('dangerous');
  });
});
