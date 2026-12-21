import { randomUUID } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  Events,
  GuildMFALevel,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
  type Message,
} from 'discord.js';
import { buttonEmoji, emoji } from './emojis.js';
import { getAntiNukeSettings } from './dashboard-api.js';
import { postRaidLog } from './raid-runtime.js';
import { getRaidSettings } from './raid-store.js';
import { canRestore, logPrivilegedAction } from './restore-delegates.js';
import { fitLines } from './new-commands.js';
import { isSpanishLocale, replyWarn } from './reply.js';
import { COMPROMISED_BOTS } from './compromised-bots.js';

/**
 * v1.2 Hardening batch 2: compromised-staff detector, QR-login / fake-verify scam detector,
 * staff 2FA check + break-glass owner approval, compromised-bot broadcast.
 * No new storage.
 */

// ------------------------------------------------------------------ pure helpers (tested)

export const SPREE = { channels: 3, windowMs: 60_000 } as const;

/** Normalises a message for "same content in many channels" detection. */
export function spreeFingerprint(content: string): string | null {
  const link = content.match(/https?:\/\/[^\s>)]+/i)?.[0];
  if (link) return 'link:' + link.toLowerCase().replace(/[?#].*$/, '');
  const text = content.toLowerCase().replace(/\s+/g, ' ').trim();
  return text.length >= 20 ? 'text:' + text.slice(0, 200) : null;
}

export class SpreeTracker {
  private seen = new Map<string, Array<{ at: number; channelId: string; messageId: string }>>();
  /** Returns the distinct channels the same content hit inside the window. */
  record(key: string, channelId: string, messageId: string, now = Date.now()) {
    const list = (this.seen.get(key) ?? []).filter((e) => now - e.at < SPREE.windowMs);
    list.push({ at: now, channelId, messageId });
    this.seen.set(key, list);
    if (this.seen.size > 5000)
      for (const [k, v] of this.seen)
        if (!v.some((e) => now - e.at < SPREE.windowMs)) this.seen.delete(k);
    return list;
  }
  clear(key: string) {
    this.seen.delete(key);
  }
}

export type ScamKind =
  | 'qr-login'
  | 'oauth-guilds-join'
  | 'fake-verify'
  | 'crypto-casino'
  | 'fake-report'
  | 'test-my-game';

const LINK_RE =
  /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|io|gg|xyz|app|site|online|win|bet|fun|top|zip|ru)\b/;

/** Text-only detection of QR-login and fake verification scams. */
export function detectScam(content: string): ScamKind | null {
  const text = content.toLowerCase();
  if (/discord(?:app)?\.com\/ra\/[\w-]+/.test(text)) return 'qr-login';
  const oauth = text.match(/discord(?:app)?\.com\/(?:api\/)?oauth2\/authorize\?[^\s>)]*/);
  if (oauth && /scope=[^&\s]*guilds\.join/.test(oauth[0])) return 'oauth-guilds-join';
  if (
    /\bscan\b[^\n]{0,40}\bqr\b|\bqr\b[^\n]{0,40}\bscan\b|escane[ae][^\n]{0,40}\bqr\b/.test(text) &&
    /verif|claim|nitro|reclam|unlock|access|acceso/.test(text)
  )
    return 'fake-verify';
  // Crypto-casino promo-code spam (fake MrBeast/Elon giveaways) from hijacked accounts.
  if (
    /promo\s*code|bonus\s*code|c[oó]digo\s*promo/.test(text) &&
    /casino|withdraw|retira|usdt|btc|bitcoin|crypto|cripto|\$\s?\d{3,}|\d{3,}\s?\$/.test(text) &&
    (LINK_RE.test(text) || /mrbeast|mr\s*beast|elon|musk/.test(text))
  )
    return 'crypto-casino';
  // "I accidentally reported you" account-takeover scam.
  if (
    /(accidentally|mistakenly|by mistake|wrongly|falsely)\s+report|report(?:ed)?\s+you\s+by\s+mistake|te\s+(?:he\s+)?report(?:ad|é)[^\n]{0,20}(sin\s+querer|por\s+error)/.test(
      text,
    )
  )
    return 'fake-report';
  // "Test my game" token stealers: game/modpack + download link or archive.
  if (
    /(test|try|play\s*test|beta\s*test|prueba|probar)[^\n]{0,30}\b(my|our|mi|nuestro)\s+(new\s+)?(game|juego|modpack)/.test(
      text,
    ) &&
    (LINK_RE.test(text) || /\.(zip|rar|7z|exe)\b|download|descarga|password|contraseña/.test(text))
  )
    return 'test-my-game';
  return null;
}

/** File types that run code on Windows/Android; common token-stealer carriers. */
export const RISKY_FILE_EXTENSIONS = [
  'exe',
  'scr',
  'bat',
  'cmd',
  'msi',
  'com',
  'pif',
  'vbs',
  'vbe',
  'jse',
  'wsf',
  'hta',
  'lnk',
  'ps1',
  'apk',
  'dll',
  'cpl',
  'reg',
];

export function riskyAttachment(name: string): string | null {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  return name.includes('.') && RISKY_FILE_EXTENSIONS.includes(ext) ? ext : null;
}

export type CompromisedBotEntry = { id: string; name: string; reason: string; since: string };

export function findCompromisedBots(
  memberIds: Iterable<string>,
  list: readonly CompromisedBotEntry[],
): CompromisedBotEntry[] {
  const ids = new Set(memberIds);
  return list.filter((entry) => ids.has(entry.id));
}

export const STAFF_PERMISSIONS =
  PermissionFlagsBits.Administrator |
  PermissionFlagsBits.BanMembers |
  PermissionFlagsBits.KickMembers |
  PermissionFlagsBits.ManageGuild |
  PermissionFlagsBits.ManageRoles |
  PermissionFlagsBits.ManageChannels |
  PermissionFlagsBits.ManageWebhooks;

// ------------------------------------------------------------------ runtime

const spree = new SpreeTracker();
const spreeHandled = new Map<string, number>();

async function trustedOrOwner(guild: Guild, userId: string) {
  if (userId === guild.ownerId) return true;
  const settings = await getAntiNukeSettings(guild.id).catch(() => null);
  return !!settings?.trustedUserIds.includes(userId);
}

async function dmOwner(guild: Guild, text: string) {
  const owner = await guild.fetchOwner().catch(() => null);
  await owner
    ?.send({ content: text.slice(0, 1900), allowedMentions: { parse: [] } })
    .catch(() => undefined);
}

async function onMessage(message: Message) {
  const guild = message.guild;
  if (!guild || message.author.bot || message.webhookId) return;

  // Risky executable attachments (token stealers disguised as games/mods).
  const risky = [...message.attachments.values()]
    .map((a) => (a.name ? riskyAttachment(a.name) : null))
    .find(Boolean);
  if (risky) {
    const owner = await trustedOrOwner(guild, message.author.id);
    if (!owner) {
      const deleted = await message.delete().then(
        () => true,
        () => false,
      );
      await postRaidLog(
        guild,
        'Hexguard · Risky file',
        '<@' +
          message.author.id +
          '> posted a `.' +
          risky +
          '` file in <#' +
          message.channelId +
          '>. Files like this run code and are a common way to steal Discord accounts (fake games, mods, "tools").\nMessage: ' +
          (deleted ? 'deleted' : 'kept (missing permissions)') +
          '.',
        0xe74c3c,
      );
      return;
    }
  }
  if (!message.content) return;

  // #7 QR-login / fake-verify scams (text). Image QR decoding is a premium candidate, not built.
  const scam = detectScam(message.content);
  if (scam) {
    const owner = await trustedOrOwner(guild, message.author.id);
    const deleted =
      !owner &&
      (await message.delete().then(
        () => true,
        () => false,
      ));
    const label = {
      'qr-login': 'QR-login link (discord.com/ra/): scanning it hands over the account',
      'oauth-guilds-join': 'OAuth link asking for guilds.join (joins servers as you)',
      'fake-verify': '"Scan the QR to verify/claim" message',
      'crypto-casino': 'crypto-casino promo-code scam (fake giveaway)',
      'fake-report': '"I accidentally reported you" account-takeover scam',
      'test-my-game': '"test my game" download (usually a token stealer)',
    }[scam];
    await postRaidLog(
      guild,
      'Hexguard · Account-takeover scam',
      '<@' +
        message.author.id +
        '> posted a ' +
        label +
        ' in <#' +
        message.channelId +
        '>.\nMessage: ' +
        (deleted ? 'deleted' : 'kept (sender is owner/trusted or missing permissions)') +
        '.',
      0xe74c3c,
    );
    return;
  }

  // #6 Compromised-staff / account spree: same link or text in 3+ channels within 60 s.
  const fp = spreeFingerprint(message.content);
  if (!fp) return;
  const key = guild.id + ':' + message.author.id + ':' + fp;
  const hits = spree.record(key, message.channelId, message.id);
  const channels = new Set(hits.map((h) => h.channelId));
  if (channels.size < SPREE.channels) return;
  const now = Date.now();
  if (now - (spreeHandled.get(key) ?? 0) < 120_000) return;
  spreeHandled.set(key, now);
  spree.clear(key);
  await containSpree(guild, message, hits);
}

async function containSpree(
  guild: Guild,
  message: Message,
  hits: Array<{ channelId: string; messageId: string }>,
) {
  const member = await guild.members.fetch(message.author.id).catch(() => null);
  const isStaff = !!member && (member.permissions.bitfield & STAFF_PERMISSIONS) !== 0n;
  const owner = await trustedOrOwner(guild, message.author.id);
  const done: string[] = [];
  if (!owner) {
    let deleted = 0;
    for (const hit of hits) {
      const channel = await guild.channels.fetch(hit.channelId).catch(() => null);
      if (channel?.isTextBased())
        if (
          await channel.messages.delete(hit.messageId).then(
            () => true,
            () => false,
          )
        )
          deleted++;
    }
    if (deleted) done.push('deleted ' + deleted + ' message(s)');
    if (member?.moderatable)
      await member
        .timeout(
          30 * 60_000,
          'Hexguard: same content in ' + hits.length + ' channels (compromised?)',
        )
        .then(() => done.push('30 min timeout'))
        .catch(() => undefined);
  }
  const title = isStaff ? 'Hexguard · Possible compromised staff' : 'Hexguard · Cross-channel spam';
  const body =
    '<@' +
    message.author.id +
    '>' +
    (isStaff ? ' (has staff permissions)' : '') +
    ' posted the same content in ' +
    new Set(hits.map((h) => h.channelId)).size +
    ' channels within 60 s.\n' +
    (owner
      ? 'Sender is the owner or trusted, so nothing was removed. If the account is hijacked, act now.'
      : 'Action: ' + (done.join(', ') || 'none possible (missing permissions)') + '.') +
    (isStaff ? '\nAsk them to change their password, enable 2FA and log out of all devices.' : '');
  await postRaidLog(guild, title, body, 0xe74c3c);
  if (isStaff || owner) await dmOwner(guild, emoji('siren') + ' **' + guild.name + '**: ' + body);
}

// #9 Compromised-bot broadcast ------------------------------------------------------------

const broadcastDone = new Set<string>();

export async function scanCompromisedBots(client: Client) {
  const list = COMPROMISED_BOTS;
  if (!list.length) return;
  for (const guild of client.guilds.cache.values()) {
    const found: CompromisedBotEntry[] = [];
    for (const entry of list) {
      const key = guild.id + ':' + entry.id;
      if (broadcastDone.has(key)) continue;
      const member = await guild.members.fetch(entry.id).catch(() => null);
      if (member) found.push(entry);
      broadcastDone.add(key);
    }
    for (const entry of found) {
      const embed = new EmbedBuilder()
        .setColor(0xe74c3c)
        .setTitle(emoji('bot') + ' Hexguard · Compromised bot in this server')
        .setDescription(
          '**' +
            entry.name +
            '** (<@' +
            entry.id +
            '>) is on the Hexguard compromised-bot list since ' +
            entry.since +
            '.\nReason: ' +
            entry.reason +
            '\nA leaked bot token lets an attacker act with all of its permissions. Kick it or remove its roles until the owner confirms it is safe.',
        )
        .setTimestamp();
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId('compbot:kick:' + entry.id)
          .setLabel('Kick bot')
          .setEmoji(buttonEmoji('kick'))
          .setStyle(ButtonStyle.Danger),
      );
      const settings = await getRaidSettings(guild.id).catch(() => null);
      const id = settings?.logChannelId ?? guild.systemChannelId;
      const channel = id ? await guild.channels.fetch(id).catch(() => null) : null;
      if (channel?.isTextBased() && 'send' in channel)
        await channel
          .send({ embeds: [embed], components: [row], allowedMentions: { parse: [] } })
          .catch(() => undefined);
      await dmOwner(
        guild,
        emoji('warning') +
          ' **' +
          guild.name +
          '**: the bot ' +
          entry.name +
          ' is reported compromised (' +
          entry.reason +
          '). Kick it or remove its roles.',
      );
    }
  }
}

// #8 Break-glass: a delegate weakening protection needs the owner's approval -----------------

type Pending = { guildId: string; actorId: string; at: number; apply: () => Promise<void> };
const pending = new Map<string, Pending>();

/**
 * Owner acts immediately. A trusted admin who tries to weaken protection gets a pending
 * request that only the owner can approve (10 min). Returns true when the change ran now.
 */
export async function requireOwnerApproval(
  i: ChatInputCommandInteraction,
  what: string,
  apply: () => Promise<void>,
): Promise<boolean> {
  const guild = i.guild!;
  if (i.user.id === guild.ownerId) {
    await apply();
    return true;
  }
  const id = randomUUID();
  pending.set(id, { guildId: guild.id, actorId: i.user.id, at: Date.now(), apply });
  setTimeout(() => pending.delete(id), 10 * 60_000).unref();
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('breakglass:approve:' + id)
      .setLabel('Approve (owner only)')
      .setEmoji(buttonEmoji('key'))
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('breakglass:deny:' + id)
      .setLabel('Deny')
      .setEmoji(buttonEmoji('no'))
      .setStyle(ButtonStyle.Secondary),
  );
  const settings = await getRaidSettings(guild.id).catch(() => null);
  const logId = settings?.logChannelId ?? guild.systemChannelId;
  const channel = logId ? await guild.channels.fetch(logId).catch(() => null) : null;
  const text =
    emoji('key') +
    ' <@' +
    i.user.id +
    '> wants to **' +
    what +
    '**. This weakens protection, so the owner must approve within 10 minutes.';
  if (channel?.isTextBased() && 'send' in channel)
    await channel
      .send({ content: text, components: [row], allowedMentions: { parse: [] } })
      .catch(() => undefined);
  await dmOwner(guild, '**' + guild.name + '**: ' + text.replace(/<@\d+>/, i.user.tag));
  await replyWarn(i, {
    en: 'This weakens protection, so the server owner must approve it. Request sent to the log channel.',
    es: 'Esto debilita la protección, así que el dueño del servidor debe aprobarlo. Petición enviada al canal de logs.',
  });
  return false;
}

export async function handleHardening2Button(i: ButtonInteraction): Promise<boolean> {
  if (!i.guild) return false;
  const es = isSpanishLocale(i.locale);
  if (i.customId.startsWith('breakglass:')) {
    const [, action, id] = i.customId.split(':');
    if (i.user.id !== i.guild.ownerId) {
      await i.reply({
        content:
          emoji('no') + (es ? ' Solo el dueño puede decidir.' : ' Only the owner can decide.'),
        ephemeral: true,
      });
      return true;
    }
    const request = pending.get(id);
    pending.delete(id);
    if (!request || request.guildId !== i.guild.id) {
      await i.update({ content: emoji('info') + ' Expired.', components: [] });
      return true;
    }
    if (action === 'approve') {
      await request.apply();
      await logPrivilegedAction(i.guild, i.user.id, 'Approved break-glass request');
    }
    await i.update({
      content:
        (action === 'approve' ? emoji('ok') + ' Approved' : emoji('no') + ' Denied') +
        ' by <@' +
        i.user.id +
        '>.',
      components: [],
      allowedMentions: { parse: [] },
    });
    return true;
  }
  if (i.customId.startsWith('compbot:kick:')) {
    const botId = i.customId.split(':')[2];
    if (!(await canRestore(i.guild, i.user.id))) {
      await i.reply({
        content:
          emoji('no') +
          (es ? ' Solo el dueño o un admin de confianza.' : ' Owner or trusted admin only.'),
        ephemeral: true,
      });
      return true;
    }
    const member = await i.guild.members.fetch(botId).catch(() => null);
    const ok =
      !!member?.kickable &&
      (await member.kick('Hexguard: compromised bot, kicked by ' + i.user.id).then(
        () => true,
        () => false,
      ));
    if (ok) await logPrivilegedAction(i.guild, i.user.id, 'Kicked compromised bot ' + botId);
    await i.reply({
      content: ok
        ? emoji('ok') + (es ? ' Bot expulsado.' : ' Bot kicked.')
        : emoji('no') + (es ? ' No pude expulsarlo.' : ' I could not kick it.'),
      ephemeral: true,
    });
    if (ok) await i.message.edit({ components: [] }).catch(() => undefined);
    return true;
  }
  return false;
}

// #8 /staff-2fa ---------------------------------------------------------------------------

export const SCAM_TIPS = {
  en: {
    title: 'How to spot Discord scams',
    intro:
      'Most stolen accounts start with one message. If you see any of these, stop and tell the staff.',
    tips: [
      [
        'Staff never DM you first',
        'Discord, Steam and our staff will never ask for your password, token, 2FA code or a payment by DM.',
      ],
      [
        '"I accidentally reported you"',
        'Always a scam. Nobody needs to "fix" a report through a support agent on Discord.',
      ],
      [
        'QR codes',
        'Never scan a QR code to "verify", "claim" or "unlock" anything. It logs the scammer into your account.',
      ],
      [
        '"Test my game" / free mods',
        'Downloads from DMs (zip, exe, "beta") usually steal your accounts, even from friends.',
      ],
      [
        'Free Nitro, giveaways, crypto bonuses',
        'Free Nitro links, celebrity giveaways and casino promo codes are bait.',
      ],
      [
        'Look-alike links',
        'Check the real domain: dlscord, discord-gift, steamcornmunity are fakes.',
      ],
      [
        'Turn on 2FA',
        'Use an authenticator app. If your account sends weird messages, change your password and log out of all devices.',
      ],
    ],
    footer: 'Protected by Hexguard · Report suspicious messages to the staff',
  },
  es: {
    title: 'Cómo detectar estafas en Discord',
    intro:
      'Casi todas las cuentas robadas empiezan con un mensaje. Si ves algo de esto, para y avisa al staff.',
    tips: [
      [
        'El staff nunca te escribe primero',
        'Ni Discord, ni Steam, ni nuestro staff te pedirán tu contraseña, token, código 2FA o un pago por MD.',
      ],
      [
        '"Te he reportado sin querer"',
        'Siempre es estafa. Nadie tiene que "arreglar" un reporte con un agente de soporte en Discord.',
      ],
      [
        'Códigos QR',
        'Nunca escanees un QR para "verificar", "reclamar" o "desbloquear" nada. Mete al estafador en tu cuenta.',
      ],
      [
        '"Prueba mi juego" / mods gratis',
        'Las descargas por MD (zip, exe, "beta") suelen robar tus cuentas, aunque vengan de amigos.',
      ],
      [
        'Nitro gratis, sorteos, bonos cripto',
        'Los enlaces de Nitro gratis, sorteos de famosos y códigos de casino son un cebo.',
      ],
      [
        'Enlaces que se parecen',
        'Mira el dominio real: dlscord, discord-gift o steamcornmunity son falsos.',
      ],
      [
        'Activa el 2FA',
        'Usa una app de autenticación. Si tu cuenta envía mensajes raros, cambia la contraseña y cierra sesión en todos los dispositivos.',
      ],
    ],
    footer: 'Protegido por Hexguard · Reporta los mensajes sospechosos al staff',
  },
} as const;

export function scamTipsEmbed(lang: 'en' | 'es') {
  const copy = SCAM_TIPS[lang];
  return new EmbedBuilder()
    .setColor(0x00d1c1)
    .setTitle(emoji('shieldOk') + ' ' + copy.title)
    .setDescription(copy.intro)
    .addFields(copy.tips.map(([name, value]) => ({ name, value })))
    .setFooter({ text: copy.footer });
}

export async function handleHardening2Command(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName === 'scam-tips') {
    const chosen = i.options.getString('language');
    const lang: 'en' | 'es' =
      chosen === 'es' || chosen === 'en' ? chosen : isSpanishLocale(i.locale) ? 'es' : 'en';
    const channel = i.channel;
    const sent =
      channel && 'send' in channel
        ? await channel.send({ embeds: [scamTipsEmbed(lang)] }).then(
            () => true,
            () => false,
          )
        : false;
    const es = isSpanishLocale(i.locale);
    const bot = i.guild?.members.me;
    const channelPermissions =
      channel && bot && 'permissionsFor' in channel && typeof channel.permissionsFor === 'function'
        ? channel.permissionsFor(bot)
        : null;
    const missing = [
      ...(channelPermissions?.has(PermissionFlagsBits.SendMessages) === false
        ? [es ? 'Enviar mensajes' : 'Send Messages']
        : []),
      ...(channelPermissions?.has(PermissionFlagsBits.EmbedLinks) === false
        ? [es ? 'Insertar enlaces' : 'Embed Links']
        : []),
    ];
    // The command router defers replies, so edit the deferred reply when there is one.
    const respond = (payload: { content: string; ephemeral: boolean }) =>
      i.deferred || i.replied ? i.editReply({ content: payload.content }) : i.reply(payload);
    await respond({
      content: sent
        ? emoji('ok') +
          (es
            ? ' Guía publicada. Puedes fijarla en el canal.'
            : ' Guide posted. You can pin it in this channel.')
        : emoji('no') +
          (es
            ? ' No pude publicar aquí. Permisos de canal que faltan: ' +
              (missing.length ? missing.join(', ') : 'Enviar mensajes o Insertar enlaces') +
              '. Prueba en otro canal donde Hexguard pueda enviar mensajes e insertar enlaces.'
            : " I couldn't post here. Missing channel permissions: " +
              (missing.length ? missing.join(', ') : 'Send Messages or Embed Links') +
              '. Try another channel where Hexguard can send messages and embed links.'),
      ephemeral: true,
    });
    return true;
  }
  if (i.commandName !== 'staff-2fa') return false;
  const guild = i.guild!;
  const es = isSpanishLocale(i.locale);
  const members = await guild.members.fetch().catch(() => guild.members.cache);
  const staff = [...members.values()].filter(
    (m) => !m.user.bot && (m.permissions.bitfield & STAFF_PERMISSIONS) !== 0n,
  );
  const lines = staff.map((m) => '<@' + m.id + '>' + (m.id === guild.ownerId ? ' 👑' : ''));
  const required = guild.mfaLevel === GuildMFALevel.Elevated;
  const embed = new EmbedBuilder()
    .setColor(required ? 0x2ecc71 : 0xe74c3c)
    .setTitle(emoji('twoFactor') + (es ? ' 2FA del staff' : ' Staff 2FA'))
    .setDescription(
      required
        ? es
          ? emoji('ok') +
            ' El servidor exige 2FA para acciones de moderación. Una cuenta robada sin el código no puede banear ni borrar canales.'
          : emoji('ok') +
            ' This server requires 2FA for moderation. A stolen account without the code cannot ban or delete channels.'
        : es
          ? emoji('warning') +
            ' El servidor NO exige 2FA. Actívalo: Ajustes del servidor → Seguridad → **Requerir 2FA para moderación** (solo el dueño, y necesita tener 2FA).'
          : emoji('warning') +
            ' This server does NOT require 2FA. Turn it on: Server Settings → Safety Setup → **Require 2FA for moderator actions** (owner only, owner needs 2FA).',
    )
    .addFields({
      name:
        (es ? 'Miembros con permisos de staff (' : 'Members with staff permissions (') +
        staff.length +
        ')',
      value: fitLines(lines, es),
    })
    .setFooter({
      text: es
        ? 'Discord no deja a los bots ver el 2FA de cada persona; pide a cada uno que lo active.'
        : 'Discord does not let bots see each person’s 2FA; ask each of them to turn it on.',
    });
  await i.editReply({ embeds: [embed] });
  return true;
}

export async function nudgeMissing2fa(client: Client) {
  for (const guild of client.guilds.cache.values()) {
    if (guild.mfaLevel === GuildMFALevel.Elevated) continue;
    await postRaidLog(
      guild,
      'Hexguard · 2FA for moderation is off',
      'Most hijacks start with one staff account. Requiring 2FA for moderator actions blocks a stolen password from banning or deleting. Server Settings → Safety Setup → Require 2FA. Run `/staff-2fa` to see who has staff permissions.',
      0xf1c40f,
    );
  }
}

export function registerHardening2(client: Client) {
  client.on(Events.MessageCreate, (m) => {
    void onMessage(m).catch((e) => console.warn('Hardening2 message check failed', e));
  });
  client.once(Events.ClientReady, (c) => {
    const scan = () =>
      void scanCompromisedBots(c).catch((e) => console.warn('Compromised-bot scan failed', e));
    setTimeout(scan, 60_000).unref();
    setInterval(scan, 6 * 3600_000).unref();
    // Weekly reminder while guild-level 2FA is off.
    setInterval(() => void nudgeMissing2fa(c).catch(() => undefined), 7 * 24 * 3600_000).unref();
  });
}
