import { isKnownPhishingDomain } from './phishing-list.js';
import { domainToUnicode } from 'node:url';
import {
  ApplicationIntegrationType,
  EmbedBuilder,
  GuildVerificationLevel,
  MessageFlags,
  PermissionFlagsBits,
  SnowflakeUtil,
  type ChatInputCommandInteraction,
  type Invite,
} from 'discord.js';
import { emoji } from './emojis.js';
import { detectScam } from './hardening2.js';
import { PHISHING_PRESETS } from './automod-phishing.js';
import { dangerousInviteBits, handleBotCheck, parseBotInvite } from './new-commands.js';
import { isSpanishLocale, replyError } from './reply.js';

/**
 * User-installable commands (/check-link, /check-invite, /botcheck outside a protected server).
 * They work in DMs, group DMs and any server, store nothing and always answer ephemerally.
 */

export const USER_APP_COMMANDS = new Set(['check-link', 'check-invite', 'botcheck']);
export const HEXGUARD_INVITE =
  'https://discord.com/oauth2/authorize?client_id=1582424101820305470&permissions=1495454051478&integration_type=0&scope=bot+applications.commands';
export const HEXGUARD_SUPPORT_GUILD_ID = '1582433462713847818';

const COLOR = { safe: 0x2ecc71, suspicious: 0xf1c40f, dangerous: 0xe74c3c } as const;

export type Verdict = 'safe' | 'suspicious' | 'dangerous';
type Finding = { level: Exclude<Verdict, 'safe'>; en: string; es: string };

const RANK: Record<Verdict, number> = { safe: 0, suspicious: 1, dangerous: 2 };
export function worst(a: Verdict, b: Verdict): Verdict {
  return RANK[a] >= RANK[b] ? a : b;
}

// ------------------------------------------------------------------ links

/** Official domains per brand. A host that mentions a brand but is not on its list is a fake. */
const OFFICIAL: Record<string, string[]> = {
  Discord: [
    'discord.com',
    'discord.gg',
    'discordapp.com',
    'discordapp.net',
    'discord.gift',
    'discord.new',
    'discord.media',
    'discordstatus.com',
    'discord.dev',
    'dis.gd',
  ],
  Steam: ['steamcommunity.com', 'steampowered.com', 'steamstatic.com', 'steam.tv'],
  Roblox: ['roblox.com', 'rbxcdn.com'],
  'Epic Games': ['epicgames.com', 'unrealengine.com', 'fortnite.com'],
  PayPal: ['paypal.com', 'paypal.me'],
  MetaMask: ['metamask.io'],
};

/** Brand names and look-alike spellings (dlscord, d1scord, stearn...). */
const BRANDS: Record<string, { exact: RegExp; lookalike: RegExp }> = {
  Discord: {
    exact: /discord/g,
    lookalike:
      /d[i1l!|][s5z]{1,2}[ck]{1,2}[o0]r[dkc]|disc0rd|discorcl|discrod|disocrd|dicsord|dlscord/,
  },
  Steam: {
    exact: /steam/g,
    lookalike: /st[e3][a4]rn|st3[a4]m|ste4m|stean|commun[1l]ty|comrnunity|communnity|communitty/,
  },
  Roblox: { exact: /roblox/g, lookalike: /r0bl[o0]x|rob1ox|robl0x|roblux|rob10x/ },
  PayPal: { exact: /paypal/g, lookalike: /payp[a4][1i]|p[a4]yp[a4]i|paypa1/ },
  MetaMask: { exact: /metamask/g, lookalike: /met[a4]rn[a4]sk|met[4]m[a4]sk|metamsk/ },
};

/** Well-known third-party sites that use a brand name legitimately. */
const KNOWN_THIRD_PARTY = [
  'discord.js.org',
  'discordjs.guide',
  'discordbotlist.com',
  'discords.com',
  'discordservers.com',
  'discordlist.gg',
  'discordforge.org',
  'steamdb.info',
  'steamgifts.com',
  'steamrep.com',
  'steamladder.com',
];

const SHORTENERS = new Set([
  'bit.ly',
  'tinyurl.com',
  'cutt.ly',
  't.co',
  'rb.gy',
  'is.gd',
  'v.gd',
  'shorturl.at',
  'tiny.cc',
  'ow.ly',
  'buff.ly',
  'goo.su',
  'rebrand.ly',
  'shorte.st',
  'adf.ly',
  'qrco.de',
  'tr.ee',
  'surl.li',
  'clck.ru',
  'u.to',
  'grabify.link',
  'iplogger.org',
  'iplogger.com',
  '2no.co',
  'yip.su',
]);

/** IP loggers: they reveal your IP address the moment you open them. */
const IP_LOGGERS = new Set(['grabify.link', 'iplogger.org', 'iplogger.com', '2no.co', 'yip.su']);

const RISKY_TLDS = new Set([
  'zip',
  'mov',
  'xyz',
  'top',
  'click',
  'gift',
  'cfd',
  'sbs',
  'icu',
  'buzz',
  'rest',
  'monster',
  'shop',
  'live',
  'su',
  'ru',
  'tk',
  'ml',
  'ga',
  'cf',
  'gq',
]);

const PROGRAM_EXT = /\.(?:exe|scr|bat|cmd|msi|apk|jar|vbs|ps1|com|pif|dmg|pkg|lnk|hta)$/i;
/** Often legitimate (source archives, scripts), so a warning instead of a verdict. */
const ARCHIVE_EXT = /\.(?:js|rar|7z|zip)$/i;
/** Discord hosts these files, but any member can upload them. */
const DISCORD_UPLOAD_HOSTS = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
/** Upper bound of links checked in one message (a Discord message holds 4000 characters). */
export const MAX_CHECKED_LINKS = 50;

function isOrSub(host: string, domain: string): boolean {
  return host === domain || host.endsWith('.' + domain);
}

function brandDomains(host: string): string | null {
  for (const [brand, domains] of Object.entries(OFFICIAL))
    if (domains.some((d) => isOrSub(host, d))) return brand;
  return null;
}

const URL_RE = /https?:\/\/[^\s<>"'`)\]]+/gi;
const BARE_RE = /(?:^|[\s(<"'])((?:[a-z0-9-]+\.)+[a-z]{2,24})(\/[^\s<>"'`)\]]*)?/gi;

/** Finds up to `max` links in free text; bare domains (no http) are accepted as a fallback. */
export function extractLinks(text: string, max = MAX_CHECKED_LINKS): string[] {
  const found = [...text.matchAll(URL_RE)].map((m) => m[0].replace(/[.,;:!?]+$/, ''));
  if (!found.length)
    for (const m of text.matchAll(BARE_RE)) {
      if (/^\d+(?:\.\d+)+$/.test(m[1])) continue;
      found.push('https://' + m[1] + (m[2] ?? ''));
    }
  return [...new Set(found)].slice(0, max);
}

export type LinkResult = {
  host: string | null;
  verdict: Verdict;
  findings: Finding[];
};

/** Checks one URL against Hexguard's offline scam heuristics. No network calls. */
export function analyzeUrl(raw: string): LinkResult {
  const findings: Finding[] = [];
  const add = (level: Finding['level'], en: string, es: string) => findings.push({ level, en, es });
  const authority = raw.replace(/^https?:\/\//i, '').split(/[/?#]/)[0] ?? '';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    add('suspicious', 'The link is malformed.', 'El enlace está mal formado.');
    return { host: null, verdict: 'suspicious', findings };
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const unicodeHost = domainToUnicode(host) || host;
  const brand = brandDomains(host);

  if (isKnownPhishingDomain(host))
    add(
      'dangerous',
      'This domain is on a public list of known phishing/scam sites.',
      'Este dominio está en una lista pública de webs de phishing/estafa conocidas.',
    );
  if (authority.includes('@'))
    add(
      'dangerous',
      'It hides the real site: everything before "@" is fake, it really goes to `' + host + '`.',
      'Esconde la web real: lo que va antes de "@" es falso, en realidad lleva a `' + host + '`.',
    );
  if (/%[0-9a-f]{2}/i.test(authority))
    add(
      'suspicious',
      'The address uses encoded characters to hide its real name.',
      'La dirección usa caracteres codificados para esconder su nombre real.',
    );
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.startsWith('['))
    add(
      'suspicious',
      'It points to a raw IP address instead of a website name.',
      'Apunta a una dirección IP en vez de a una web con nombre.',
    );
  if (host.split('.').some((label) => label.startsWith('xn--')))
    add(
      'suspicious',
      'It uses look-alike letters from other alphabets (shown as `' + unicodeHost + '`).',
      'Usa letras de otros alfabetos que se parecen a las normales (se ve como `' +
        unicodeHost +
        '`).',
    );

  if (!brand) {
    const flat = (unicodeHost + ' ' + host)
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[-_.]/g, '');
    const known = KNOWN_THIRD_PARTY.some((d) => isOrSub(host, d));
    const bait = /nitro|gift|giveaway|airdrop|claim|robux|free|verify|reward|promo/.test(flat);
    const before = findings.length;
    for (const [name, b] of Object.entries(BRANDS)) {
      if (known) break;
      if (b.lookalike.test(flat.replace(b.exact, ''))) {
        add(
          'dangerous',
          'It imitates ' + name + ' with a misspelled name: `' + host + '` is not ' + name + '.',
          'Imita a ' + name + ' con el nombre mal escrito: `' + host + '` no es ' + name + '.',
        );
        break;
      }
      if (b.exact.test(flat)) {
        b.exact.lastIndex = 0;
        if (bait) {
          add(
            'dangerous',
            'Fake ' +
              name +
              ' site: `' +
              host +
              '` mixes the ' +
              name +
              ' name with bait (gift, nitro, free, claim...). ' +
              name +
              ' never uses sites like this.',
            'Web falsa de ' +
              name +
              ': `' +
              host +
              '` mezcla el nombre de ' +
              name +
              ' con cebo (gift, nitro, free, claim...). ' +
              name +
              ' nunca usa webs así.',
          );
          break;
        }
        add(
          'suspicious',
          'It uses the name ' +
            name +
            ', but `' +
            host +
            '` is not an official ' +
            name +
            ' site. Fan sites do this too, so check it carefully.',
          'Usa el nombre ' +
            name +
            ', pero `' +
            host +
            '` no es una web oficial de ' +
            name +
            '. Las webs de fans también lo hacen, así que revísala bien.',
        );
        break;
      }
    }
    if (
      !known &&
      findings.length === before &&
      /nitro|free-?gift|giveaway|airdrop|claim|robux/.test(host)
    )
      add(
        'suspicious',
        'The site name uses bait words (nitro, gift, claim, airdrop...).',
        'El nombre de la web usa palabras cebo (nitro, gift, claim, airdrop...).',
      );
  }

  if (brand === 'Discord') {
    const path = url.pathname.toLowerCase();
    if (/^\/ra\//.test(path))
      add(
        'dangerous',
        'This is a real Discord QR login link. Opening or scanning it logs the sender into YOUR account.',
        'Es un enlace real de inicio de sesión por QR de Discord. Si lo abres o lo escaneas, el que te lo mandó entra en TU cuenta.',
      );
    if (/\/oauth2\/authorize/.test(path)) {
      const scope = (url.searchParams.get('scope') ?? '').split(/[\s+]/);
      if (scope.includes('guilds.join'))
        add(
          'dangerous',
          'It asks for "guilds.join": the app could add your account to any server it wants.',
          'Pide "guilds.join": la app podría meter tu cuenta en los servidores que quiera.',
        );
      if (scope.includes('email') && scope.includes('guilds.join'))
        add(
          'suspicious',
          'It also asks for your email address.',
          'Además pide tu dirección de email.',
        );
      const invite = parseBotInvite(raw);
      if (invite?.permissions !== null && invite?.permissions !== undefined) {
        const risky = dangerousInviteBits(invite.permissions, false);
        const riskyEs = dangerousInviteBits(invite.permissions, true);
        if ((invite.permissions & PermissionFlagsBits.Administrator) !== 0n)
          add(
            'suspicious',
            'Bot invite asking for Administrator. Almost no bot needs it; untick it if you add the bot.',
            'Invitación de bot que pide Administrador. Casi ningún bot lo necesita; desmárcalo si lo añades.',
          );
        else if (risky.length)
          add(
            'suspicious',
            'Bot invite asking for powerful permissions: ' + risky.join(', ') + '.',
            'Invitación de bot que pide permisos fuertes: ' + riskyEs.join(', ') + '.',
          );
      }
    }
  }

  if (SHORTENERS.has(host))
    add(
      IP_LOGGERS.has(host) ? 'dangerous' : 'suspicious',
      IP_LOGGERS.has(host)
        ? 'Known IP logger: opening it reveals your IP address to the sender.'
        : 'A link shortener hides where it really goes. Only open it if you trust the sender.',
      IP_LOGGERS.has(host)
        ? 'IP logger conocido: al abrirlo, el que lo envió ve tu dirección IP.'
        : 'Un acortador esconde a dónde lleva de verdad. Ábrelo solo si te fías de quien lo manda.',
    );
  const tld = host.split('.').pop() ?? '';
  if (!brand && RISKY_TLDS.has(tld))
    add(
      'suspicious',
      'The ending ".' + tld + '" is cheap and very common in scam sites.',
      'La terminación ".' + tld + '" es barata y muy usada en webs de estafa.',
    );
  const download = !brand || DISCORD_UPLOAD_HOSTS.has(host);
  if (download && ARCHIVE_EXT.test(url.pathname))
    add(
      'suspicious',
      'It downloads an archive or script. Only open it if you trust the sender, and never run what is inside.',
      'Descarga un archivo comprimido o un script. Ábrelo solo si te fías de quien lo manda y nunca ejecutes lo que contiene.',
    );
  if (download && PROGRAM_EXT.test(url.pathname))
    add(
      'dangerous',
      'It downloads a file. Never run programs sent by strangers ("game test", "beta", "skin").',
      'Descarga un archivo. Nunca ejecutes programas de desconocidos ("prueba mi juego", "beta", "skin").',
    );
  if (url.protocol === 'http:' && !brand)
    add('suspicious', 'It is not encrypted (http, not https).', 'No va cifrado (http, no https).');

  const verdict = findings.reduce<Verdict>((v, f) => worst(v, f.level), 'safe');
  return { host, verdict, findings };
}

const PHISHING_PHRASES = PHISHING_PRESETS.flatMap((p) => [...p.keywords]);

/** Checks a full message: every link it contains plus text-only scam signs. */
export function analyzeMessage(text: string): {
  verdict: Verdict;
  hosts: string[];
  findings: Finding[];
  linkCount: number;
} {
  const findings: Finding[] = [];
  const hosts: string[] = [];
  let verdict: Verdict = 'safe';
  const allLinks = extractLinks(text, Infinity);
  const links = allLinks.slice(0, MAX_CHECKED_LINKS);
  if (allLinks.length > links.length) {
    findings.push({
      level: 'suspicious',
      en: 'It has too many links; only the first ' + MAX_CHECKED_LINKS + ' were checked.',
      es: 'Tiene demasiados enlaces; solo se revisaron los primeros ' + MAX_CHECKED_LINKS + '.',
    });
    verdict = 'suspicious';
  }
  // Bare domains next to a full link are only reported when they look dangerous: most dotted
  // words in normal text ("node.js") are not links.
  if (/https?:\/\//i.test(text))
    for (const bare of extractLinks(text.replace(URL_RE, ' '), MAX_CHECKED_LINKS))
      if (!links.includes(bare) && analyzeUrl(bare).verdict === 'dangerous') links.push(bare);
  for (const link of links) {
    const r = analyzeUrl(link);
    if (r.host) hosts.push(r.host);
    findings.push(...r.findings);
    verdict = worst(verdict, r.verdict);
  }
  // [discord.com/gift](https://other.site): the shown text names a different site
  for (const m of text.matchAll(/\[([^\]]{1,200})\]\(\s*<?(https?:\/\/[^\s)>]+)/gi)) {
    const shown = m[1].match(/(?:[a-z0-9-]+\.)+[a-z]{2,}/i)?.[0]?.toLowerCase();
    let real: string | null = null;
    try {
      real = new URL(m[2]).hostname.toLowerCase();
    } catch {
      /* malformed, reported above */
    }
    if (shown && real && !isOrSub(real, shown) && !isOrSub(shown, real)) {
      findings.push({
        level: 'dangerous',
        en: 'The link text shows `' + shown + '` but it really opens `' + real + '`.',
        es: 'El texto del enlace dice `' + shown + '` pero en realidad abre `' + real + '`.',
      });
      verdict = 'dangerous';
    }
  }
  const scam = detectScam(text);
  if (scam === 'fake-verify') {
    findings.push({
      level: 'dangerous',
      en: 'Classic fake "scan the QR to verify/claim" scam: scanning it hands over your account.',
      es: 'Estafa típica de "escanea el QR para verificar/reclamar": al escanearlo entregas tu cuenta.',
    });
    verdict = 'dangerous';
  }
  const scamCopy: Partial<Record<string, { en: string; es: string }>> = {
    'crypto-casino': {
      en: 'Crypto-casino promo-code scam (fake celebrity giveaway): the "bonus" never pays out.',
      es: 'Estafa de casino cripto con código promocional (falso sorteo de famosos): el "bono" nunca se cobra.',
    },
    'fake-report': {
      en: '"I accidentally reported you" scam: Discord and Steam staff never contact you like this.',
      es: 'Estafa de "te he reportado sin querer": el staff de Discord o Steam nunca te contacta así.',
    },
    'test-my-game': {
      en: '"Test my game" scam: the download is usually a program that steals your accounts.',
      es: 'Estafa de "prueba mi juego": la descarga suele ser un programa que roba tus cuentas.',
    },
  };
  const extra = scam ? scamCopy[scam] : undefined;
  if (extra) {
    findings.push({ level: 'dangerous', ...extra });
    verdict = 'dangerous';
  }
  const lower = text.toLowerCase();
  const phrase = PHISHING_PHRASES.find((p) => lower.includes(p));
  if (phrase) {
    findings.push({
      level: 'suspicious',
      en: 'It uses a phrase common in scams: "' + phrase + '".',
      es: 'Usa una frase típica de estafas: "' + phrase + '".',
    });
    verdict = worst(verdict, 'suspicious');
  }
  // Same message, same finding text: keep it once.
  const seen = new Set<string>();
  const unique = findings.filter((f) => (seen.has(f.en) ? false : (seen.add(f.en), true)));
  return { verdict, hosts: [...new Set(hosts)], findings: unique, linkCount: links.length };
}

// ------------------------------------------------------------------ invites

/** Reads the code from discord.gg/x, discord.com/invite/x or a bare code. */
export function parseInviteCode(input: string): string | null {
  const text = input.trim();
  const m = text.match(
    /(?:https?:\/\/)?(?:www\.)?(?:discord(?:app)?\.com\/invite|discord\.gg)\/([a-z0-9-]{2,32})/i,
  );
  if (m) return m[1];
  return /^[a-z0-9-]{2,32}$/i.test(text) ? text : null;
}

export type InviteFacts = {
  guildId: string;
  name: string;
  description: string | null;
  features: string[];
  verificationLevel: number | null;
  memberCount: number | null;
  presenceCount: number | null;
  vanity: string | null;
  expiresAt: Date | null;
  now?: number;
};

const SCAM_NAME =
  /\b(?:free (?:nitro|robux|crypto|gifts?|skins?)|nitro (?:drop|gift|giveaway)|airdrops?|claim (?:your|reward|nitro|now)|wallet (?:connect|verify|check)|official support|support team|trust ?& ?safety|discord (?:support|staff|team|moderators?|official)|verification (?:center|bot))\b/i;

export function assessInvite(f: InviteFacts): {
  verdict: Verdict;
  findings: Finding[];
  ageDays: number;
} {
  const findings: Finding[] = [];
  const add = (level: Finding['level'], en: string, es: string) => findings.push({ level, en, es });
  const now = f.now ?? Date.now();
  const ageDays = Math.floor((now - Number(SnowflakeUtil.timestampFrom(f.guildId))) / 86_400_000);
  if (f.guildId === HEXGUARD_SUPPORT_GUILD_ID) return { verdict: 'safe', findings, ageDays };
  const official = f.features.includes('VERIFIED') || f.features.includes('PARTNERED');
  const text = f.name + ' ' + (f.description ?? '');
  if (
    !official &&
    /\bdiscord\b/i.test(f.name) &&
    /support|official|team|safety|staff|nitro/i.test(text)
  )
    add(
      'dangerous',
      'It claims to be Discord itself. Discord never invites you to a server to verify, appeal or claim anything.',
      'Dice ser el propio Discord. Discord nunca te invita a un servidor para verificar, apelar o reclamar nada.',
    );
  const scamWords = !official && SCAM_NAME.test(text);
  if (findings.length === 0 && scamWords)
    add(
      'suspicious',
      'Its name or description uses words common in scam servers.',
      'Su nombre o descripción usa palabras típicas de servidores de estafa.',
    );
  // A new server alone is only suspicious; new AND impersonating or baiting is dangerous.
  if (ageDays < 7)
    add(
      !official && (scamWords || findings.length > 0) ? 'dangerous' : 'suspicious',
      'Created ' + formatInviteAge(ageDays, false) + '. Scam servers are usually brand new.',
      'Creado ' +
        formatInviteAge(ageDays, true) +
        '. Los servidores de estafa suelen ser nuevísimos.',
    );
  else if (ageDays < 30)
    add(
      'suspicious',
      'Created ' + ageDays + ' days ago: still very new.',
      'Creado hace ' + ageDays + ' días: todavía muy nuevo.',
    );
  if (f.verificationLevel === GuildVerificationLevel.None)
    add(
      'suspicious',
      'No verification level: anyone, even a brand-new account, can post right away.',
      'Sin nivel de verificación: cualquiera, incluso una cuenta recién creada, puede escribir al momento.',
    );
  if (
    f.memberCount !== null &&
    f.presenceCount !== null &&
    f.memberCount >= 1000 &&
    f.presenceCount / f.memberCount < 0.02
  )
    add(
      'suspicious',
      'Very few members online for its size: it may have bought or bot members.',
      'Muy pocos miembros conectados para su tamaño: puede tener miembros comprados o bots.',
    );
  const verdict = findings.reduce<Verdict>((v, x) => worst(v, x.level), 'safe');
  return { verdict, findings, ageDays };
}

// ------------------------------------------------------------------ rendering

const VERDICT_TEXT = {
  safe: {
    en: 'No scam signs found',
    es: 'Sin señales de estafa',
  },
  suspicious: { en: 'Suspicious', es: 'Sospechoso' },
  dangerous: { en: 'Dangerous', es: 'Peligroso' },
} as const;

function verdictEmoji(v: Verdict): string {
  return v === 'safe' ? emoji('ok') : v === 'suspicious' ? emoji('warning') : emoji('critical');
}

export function shouldShowUserAppCta(guildPresent: boolean): boolean {
  return !guildPresent;
}

export function userAppBotCheckCta(spanish: boolean, guildPresent: boolean): string | undefined {
  return shouldShowUserAppCta(guildPresent) ? ctaLine(spanish) : undefined;
}

export function formatInviteAge(ageDays: number, spanish: boolean): string {
  if (ageDays <= 0) return spanish ? 'hoy' : 'today';
  if (ageDays === 1) return spanish ? 'hace 1 día' : '1 day ago';
  return spanish ? 'hace ' + ageDays + ' días' : ageDays + ' days ago';
}

export function ctaLine(spanish: boolean): string {
  return (
    emoji('shieldOk') +
    ' ' +
    (spanish
      ? '**Protege tu servidor:** [añade Hexguard](' + HEXGUARD_INVITE + ')'
      : '**Protect your server:** [add Hexguard](' + HEXGUARD_INVITE + ')')
  );
}

function findingLines(findings: Finding[], spanish: boolean): string {
  return findings
    .slice(0, 8)
    .map(
      (f) =>
        (f.level === 'dangerous' ? emoji('critical') : emoji('warning')) +
        ' ' +
        (spanish ? f.es : f.en),
    )
    .join('\n');
}

export function linkReport(text: string, spanish: boolean, showCta = true): EmbedBuilder {
  const r = analyzeMessage(text);
  const v = VERDICT_TEXT[r.verdict];
  const lines: string[] = [];
  if (r.hosts.length)
    lines.push(
      (spanish ? '**Web:** ' : '**Site:** ') +
        r.hosts
          .slice(0, 5)
          .map((h) => '`' + h + '`')
          .join(', ') +
        (r.hosts.length > 5 ? ' (+' + (r.hosts.length - 5) + ')' : ''),
    );
  else if (!r.linkCount)
    lines.push(
      emoji('info') +
        ' ' +
        (spanish
          ? 'No he encontrado ningún enlace; he revisado solo el texto.'
          : 'No link found; I checked the text only.'),
    );
  if (r.findings.length) lines.push('', findingLines(r.findings, spanish));
  lines.push(
    '',
    emoji('info') +
      ' ' +
      (r.verdict === 'safe'
        ? spanish
          ? 'Ninguna señal conocida, pero eso no garantiza que sea seguro. Desconfía si te meten prisa o te piden iniciar sesión.'
          : 'No known red flags, but that does not prove it is safe. Be careful if they rush you or ask you to log in.'
        : r.verdict === 'dangerous'
          ? spanish
            ? 'No lo abras ni inicies sesión. Si ya lo hiciste: cambia la contraseña, activa 2FA y revisa Ajustes > Dispositivos.'
            : 'Do not open it or log in. If you already did: change your password, turn on 2FA and check Settings > Devices.'
          : spanish
            ? 'Mejor no abrirlo salvo que conozcas a quien lo envía.'
            : 'Better not to open it unless you know who sent it.'),
    ...(showCta ? ['', ctaLine(spanish)] : []),
  );
  return new EmbedBuilder()
    .setColor(COLOR[r.verdict])
    .setTitle(
      verdictEmoji(r.verdict) +
        ' ' +
        (spanish ? 'Revisión de enlace: ' : 'Link check: ') +
        (spanish ? v.es : v.en),
    )
    .setDescription(lines.join('\n').slice(0, 4000))
    .setFooter({
      text: spanish
        ? 'Comprobación offline de Hexguard. No guardamos lo que revisas.'
        : 'Offline check by Hexguard. Nothing you check is stored.',
    });
}

const VERIFICATION_NAMES: Record<number, { en: string; es: string }> = {
  0: { en: 'None', es: 'Ninguna' },
  1: { en: 'Low (verified email)', es: 'Baja (email verificado)' },
  2: { en: 'Medium (account 5+ min old)', es: 'Media (cuenta de 5+ min)' },
  3: { en: 'High (member 10+ min)', es: 'Alta (miembro 10+ min)' },
  4: { en: 'Highest (verified phone)', es: 'Máxima (teléfono verificado)' },
};

export function inviteReport(f: InviteFacts, spanish: boolean, showCta = true): EmbedBuilder {
  const a = assessInvite(f);
  const v = VERDICT_TEXT[a.verdict];
  const official = f.features.includes('VERIFIED') || f.features.includes('PARTNERED');
  const facts = [
    (spanish ? '**Servidor:** ' : '**Server:** ') + f.name.replace(/[*_`~|]/g, ''),
    (spanish ? '**Creado:** ' : '**Created:** ') + formatInviteAge(a.ageDays, spanish),
  ];
  if (f.memberCount !== null)
    facts.push(
      (spanish ? '**Miembros:** ' : '**Members:** ') +
        f.memberCount.toLocaleString('en-US') +
        (f.presenceCount !== null
          ? ' (' + f.presenceCount.toLocaleString('en-US') + (spanish ? ' conectados)' : ' online)')
          : ''),
    );
  if (f.verificationLevel !== null && VERIFICATION_NAMES[f.verificationLevel])
    facts.push(
      (spanish ? '**Verificación:** ' : '**Verification:** ') +
        (spanish
          ? VERIFICATION_NAMES[f.verificationLevel].es
          : VERIFICATION_NAMES[f.verificationLevel].en),
    );
  if (official)
    facts.push(
      emoji('verified') +
        ' ' +
        (spanish
          ? 'Servidor verificado o partner de Discord.'
          : 'Discord verified or partnered server.'),
    );
  if (f.vanity)
    facts.push((spanish ? '**URL personalizada:** ' : '**Vanity URL:** ') + '`' + f.vanity + '`');
  if (f.expiresAt)
    facts.push(
      (spanish ? '**La invitación caduca:** ' : '**Invite expires:** ') +
        '<t:' +
        Math.floor(f.expiresAt.getTime() / 1000) +
        ':R>',
    );
  const lines = [...facts];
  if (a.findings.length) lines.push('', findingLines(a.findings, spanish));
  lines.push(
    '',
    emoji('info') +
      ' ' +
      (a.verdict === 'safe'
        ? spanish
          ? 'Nada raro a la vista. Aun así, nunca escanees QR ni "verifiques" tu cuenta en webs externas.'
          : 'Nothing odd at a glance. Still, never scan QR codes or "verify" your account on outside sites.'
        : spanish
          ? 'Si entras, no escanees QR, no instales nada y no conectes wallets.'
          : 'If you join, do not scan QR codes, install anything or connect wallets.'),
    ...(showCta ? ['', ctaLine(spanish)] : []),
  );
  return new EmbedBuilder()
    .setColor(COLOR[a.verdict])
    .setTitle(
      verdictEmoji(a.verdict) +
        ' ' +
        (spanish ? 'Revisión de invitación: ' : 'Invite check: ') +
        (spanish ? v.es : v.en),
    )
    .setDescription(lines.join('\n').slice(0, 4000))
    .setFooter({
      text: spanish
        ? 'Datos públicos de la invitación. No guardamos lo que revisas.'
        : 'Public invite data only. Nothing you check is stored.',
    });
}

export function inviteFacts(invite: Invite): InviteFacts | null {
  const g = invite.guild;
  if (!g) return null;
  return {
    guildId: g.id,
    name: g.name,
    description: g.description ?? null,
    features: [...(g.features ?? [])].map(String),
    verificationLevel: typeof g.verificationLevel === 'number' ? g.verificationLevel : null,
    memberCount: invite.memberCount ?? null,
    presenceCount: invite.presenceCount ?? null,
    vanity: g.vanityURLCode ?? null,
    expiresAt: invite.expiresAt ?? null,
  };
}

// ------------------------------------------------------------------ handler

const COOLDOWN_MS = 3000;
const lastUse = new Map<string, number>();

/**
 * True when /botcheck should run the full guild version: Hexguard is installed in this
 * server (guild install) and the caller can manage it. Everyone else gets the portable check.
 */
export function useGuildBotCheck(i: ChatInputCommandInteraction): boolean {
  const owners = i.authorizingIntegrationOwners;
  const guildInstalled = Boolean(owners?.[ApplicationIntegrationType.GuildInstall]);
  return (
    Boolean(i.guild) &&
    guildInstalled &&
    Boolean(i.memberPermissions?.has(PermissionFlagsBits.ManageGuild))
  );
}

/** Handles user-installable commands; returns false for anything else. */
export async function handleUserAppCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (!USER_APP_COMMANDS.has(i.commandName)) return false;
  if (i.commandName === 'botcheck' && useGuildBotCheck(i)) return false;
  const spanish = isSpanishLocale(i.locale);
  const showCta = shouldShowUserAppCta(Boolean(i.guild));
  const now = Date.now();
  const last = lastUse.get(i.user.id) ?? 0;
  if (now - last < COOLDOWN_MS) {
    await i.reply({
      content:
        emoji('warning') +
        ' ' +
        (spanish ? 'Espera un par de segundos.' : 'Wait a couple of seconds.'),
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }
  lastUse.set(i.user.id, now);
  if (lastUse.size > 5000)
    for (const [k, t] of lastUse) if (now - t > COOLDOWN_MS) lastUse.delete(k);
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    if (i.commandName === 'botcheck') {
      await handleBotCheck(i, null, userAppBotCheckCta(spanish, Boolean(i.guild)));
      return true;
    }
    if (i.commandName === 'check-link') {
      const text = i.options.getString('url', true);
      await i.editReply({
        embeds: [linkReport(text, spanish, showCta)],
        allowedMentions: { parse: [] },
      });
      return true;
    }
    const input = i.options.getString('invite', true);
    const code = parseInviteCode(input);
    if (!code) {
      await replyError(i, {
        en: 'That is not a Discord invite. Paste something like discord.gg/abc123.',
        es: 'Eso no es una invitación de Discord. Pega algo como discord.gg/abc123.',
      });
      return true;
    }
    const invite = await i.client.fetchInvite(code).catch(() => null);
    const facts = invite ? inviteFacts(invite) : null;
    if (!facts) {
      await replyError(i, {
        en: 'That invite is invalid, expired or not for a server.',
        es: 'Esa invitación no es válida, ha caducado o no es de un servidor.',
      });
      return true;
    }
    await i.editReply({
      embeds: [inviteReport(facts, spanish, showCta)],
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    console.error('User app command failed:', i.commandName, error);
    await replyError(i, {
      en: 'Something went wrong. Try again in a moment.',
      es: 'Algo ha fallado. Prueba otra vez en un momento.',
    }).catch(() => undefined);
  }
  return true;
}

// ------------------------------------------------------------------ plain DMs

const DM_HELP_EVERY_MS = 60 * 60_000;
const dmHelpSent = new Map<string, number>();

/**
 * Short help for plain-text DMs (the AI assistant is off): points to the slash commands.
 * Sent at most once per user per hour; returns null when it should stay quiet.
 */
export function dmHelpReply(userId: string, now = Date.now()): string | null {
  const last = dmHelpSent.get(userId);
  if (last !== undefined && now - last < DM_HELP_EVERY_MS) return null;
  dmHelpSent.set(userId, now);
  if (dmHelpSent.size > 5000)
    for (const [k, t] of dmHelpSent) if (now - t >= DM_HELP_EVERY_MS) dmHelpSent.delete(k);
  return (
    emoji('info') +
    ' **Use slash commands:** `/check-link`, `/check-invite`, `/botcheck`. Type `/` and pick Hexguard.\n' +
    emoji('info') +
    ' **Usa comandos con barra:** `/check-link`, `/check-invite`, `/botcheck`. Escribe `/` y elige Hexguard.\n\n' +
    ctaLine(false)
  );
}
