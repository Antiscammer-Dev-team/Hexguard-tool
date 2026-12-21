import {
  ActionRowBuilder,
  AuditLogEvent,
  AutoModerationActionType,
  AutoModerationRuleEventType,
  AutoModerationRuleTriggerType,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  Events,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
  type GuildAuditLogsEntry,
  type Message,
} from 'discord.js';
import { buttonEmoji, emoji } from './emojis.js';
import { formatActorLabel } from './actor-label.js';
import { getAntiNukeSettings } from './dashboard-api.js';
import { postRaidLog } from './raid-runtime.js';
import { getRaidSettings } from './raid-store.js';
import { canRestore, logPrivilegedAction } from './restore-delegates.js';
import { fitLines } from './new-commands.js';
import { isSpanishLocale, replyError, replyInfo, replyOk } from './reply.js';
import { optionalPermissionMessage } from './commands/helpers.js';

/**
 * v1.2 Hardening: mass-mention guard, webhook guard, vanity watch, permission drift alerts
 * and an obfuscated-link AutoMod pack. No new storage: everything is computed from live
 * Discord state and the existing anti-nuke trust lists. Alerts go to the raid log channel.
 */

// ------------------------------------------------------------------ pure helpers (tested)

export const MENTION_BURST = { perAuthor: 3, guildWide: 6, windowMs: 30_000 } as const;
export const WEBHOOK_SPAM = { messages: 5, windowMs: 15_000 } as const;

export class BurstWindow {
  private hits = new Map<string, number[]>();
  constructor(private windowMs: number) {}
  /** Records one hit and returns how many hits the key has inside the window. */
  hit(key: string, now = Date.now()): number {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 5000) this.prune(now);
    return list.length;
  }
  reset(key: string) {
    this.hits.delete(key);
  }
  private prune(now: number) {
    for (const [k, v] of this.hits)
      if (!v.some((t) => now - t < this.windowMs)) this.hits.delete(k);
  }
}

/** A "mass mention" is @everyone/@here, or a role ping that reaches many members. */
export function isMassMention(input: {
  mentionsEveryone: boolean;
  roleMemberCounts: number[];
  minRoleMembers?: number;
}): boolean {
  if (input.mentionsEveryone) return true;
  const min = input.minRoleMembers ?? 25;
  return input.roleMemberCounts.some((n) => n >= min);
}

export const DANGEROUS_PERMISSIONS = {
  Administrator: PermissionFlagsBits.Administrator,
  BanMembers: PermissionFlagsBits.BanMembers,
  KickMembers: PermissionFlagsBits.KickMembers,
  ManageGuild: PermissionFlagsBits.ManageGuild,
  ManageRoles: PermissionFlagsBits.ManageRoles,
  ManageChannels: PermissionFlagsBits.ManageChannels,
  ManageWebhooks: PermissionFlagsBits.ManageWebhooks,
  MentionEveryone: PermissionFlagsBits.MentionEveryone,
} as const;

/** Dangerous permissions present in `after` but not in `before`. */
export function addedDangerousPermissions(before: bigint, after: bigint): string[] {
  return Object.entries(DANGEROUS_PERMISSIONS)
    .filter(([, bit]) => (after & bit) === bit && (before & bit) !== bit)
    .map(([name]) => name);
}

export function toBigInt(value: unknown): bigint | null {
  try {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint')
      return BigInt(value);
  } catch {
    /* ignore */
  }
  return null;
}

export function hasLink(content: string): boolean {
  return /https?:\/\/|discord(?:app)?\.(?:gg|com\/invite)\//i.test(content);
}

/**
 * Native AutoMod regex rules (Rust regex syntax, max 10 patterns x 260 chars).
 * They target link-obfuscation tricks, not domain lists.
 */
export const OBFUSCATED_LINK_PATTERNS = [
  // [discord.com/gift](https://evil) : link text pretends to be a different URL
  String.raw`\[\s*(?:https?://)?[\w.-]+\.[a-zA-Z]{2,}[^\]]*\]\(\s*<?https?://`,
  // https://discord.com@evil.tld : credentials trick hides the real host
  String.raw`https?://[^\s/@]+@[^\s/]+`,
  // percent-encoded characters inside the host
  String.raw`https?://[^\s/]*%[0-9a-fA-F]{2}[^\s/]*`,
  // punycode (homoglyph) hosts
  String.raw`https?://(?:[^\s/]*\.)?xn--[^\s/]*`,
  // raw IP address links
  String.raw`https?://\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}`,
  // look-alike discord domains (dlscord, d1scord, disc0rd, discorcl, discrod...)
  String.raw`(?i)\b(?:d[l1|!][s5]c[o0]rd|di[s5]c0rd|d1[s5]cord|discorcl|discrod|disocrd|dicsord|discordd|dlsc0rd)\.[a-z]{2,}`,
  // look-alike steam domains
  String.raw`(?i)\b(?:steamcommun[1l]ty|steancommunity|steamcomrnunity|stearncommunity|steamcommunlty|steamcommunitty)\.[a-z]{2,}`,
  // free-nitro bait combined with a link
  String.raw`(?i)(?:free|gift)\s*nitro[^\n]{0,40}https?://`,
] as const;

export const AUTOMOD_PACK_NAME = 'Hexguard · Obfuscated links';

/** Validates the pack against Discord's AutoMod limits. */
export function validatePack(patterns: readonly string[]): string | null {
  if (patterns.length > 10) return 'Too many patterns';
  const long = patterns.find((p) => p.length > 260);
  return long ? 'Pattern too long: ' + long.slice(0, 30) : null;
}

export const VANITY_RECOVERY = {
  en:
    'Bots cannot set a vanity URL. To recover it: 1) Remove the person who changed it. ' +
    '2) Server Settings → Server Profile → set the vanity again (needs Boost level 3). ' +
    '3) If someone else took it, contact Discord Support (dis.gd/contact) with this alert.',
  es:
    'Los bots no pueden poner una URL personalizada. Para recuperarla: 1) Quita a quien la cambió. ' +
    '2) Ajustes del servidor → Perfil → vuelve a ponerla (requiere nivel 3 de mejoras). ' +
    '3) Si otro servidor la cogió, contacta con Discord Support (dis.gd/contact) con esta alerta.',
};

// ------------------------------------------------------------------ runtime

const mentionByAuthor = new BurstWindow(MENTION_BURST.windowMs);
const mentionByGuild = new BurstWindow(MENTION_BURST.windowMs);
const webhookMessages = new BurstWindow(WEBHOOK_SPAM.windowMs);
const recentMentionMessages = new Map<string, Message[]>();
const handledBurst = new Map<string, number>();
const vanityCache = new Map<string, string | null>();

async function isTrusted(guild: Guild, userId: string): Promise<boolean> {
  if (userId === guild.ownerId || userId === guild.client.user?.id) return true;
  const settings = await getAntiNukeSettings(guild.id).catch(() => null);
  if (!settings) return false;
  if (settings.trustedUserIds.includes(userId)) return true;
  const member = await guild.members.fetch(userId).catch(() => null);
  return !!member && member.roles.cache.some((r) => settings.trustedRoleIds.includes(r.id));
}

async function dmOwner(guild: Guild, text: string) {
  const owner = await guild.fetchOwner().catch(() => null);
  await owner?.send({ content: text.slice(0, 1900), allowedMentions: { parse: [] } }).catch(() => {
    /* DMs closed */
  });
}

function onceEvery(key: string, ms: number) {
  const now = Date.now();
  const last = handledBurst.get(key) ?? 0;
  if (now - last < ms) return false;
  handledBurst.set(key, now);
  if (handledBurst.size > 2000)
    for (const [k, t] of handledBurst) if (now - t > 600_000) handledBurst.delete(k);
  return true;
}

async function onMessage(message: Message) {
  const guild = message.guild;
  if (!guild || message.author.id === guild.client.user?.id) return;

  // Webhook spam (#2): a webhook posting links/pings fast is deleted.
  if (message.webhookId && !message.applicationId) {
    const risky =
      hasLink(message.content) ||
      message.mentions.everyone ||
      message.mentions.roles.size > 0 ||
      message.embeds.some((e) => !!e.url);
    if (risky) {
      const count = webhookMessages.hit(guild.id + ':' + message.webhookId);
      if (count >= WEBHOOK_SPAM.messages)
        await containWebhook(guild, message.webhookId, message.channelId, count);
    }
  }

  const roleCounts = message.mentions.roles.map((r) => r.members.size);
  if (!isMassMention({ mentionsEveryone: message.mentions.everyone, roleMemberCounts: roleCounts }))
    return;
  const authorKey = guild.id + ':' + (message.webhookId ?? message.author.id);
  const list = recentMentionMessages.get(authorKey) ?? [];
  list.push(message);
  recentMentionMessages.set(authorKey, list.slice(-10));
  const perAuthor = mentionByAuthor.hit(authorKey);
  const guildWide = mentionByGuild.hit(guild.id);
  if (perAuthor < MENTION_BURST.perAuthor && guildWide < MENTION_BURST.guildWide) return;
  if (!onceEvery('mm:' + authorKey, 60_000)) return;
  await containMassMention(guild, message, recentMentionMessages.get(authorKey) ?? [], perAuthor);
  recentMentionMessages.delete(authorKey);
  mentionByAuthor.reset(authorKey);
}

async function containMassMention(guild: Guild, message: Message, burst: Message[], count: number) {
  const authorId = message.author.id;
  const trusted = !message.webhookId && (await isTrusted(guild, authorId));
  const done: string[] = [];
  if (!trusted) {
    let deleted = 0;
    for (const m of burst)
      if (
        await m.delete().then(
          () => true,
          () => false,
        )
      )
        deleted++;
    if (deleted) done.push('deleted ' + deleted + ' message(s)');
    if (message.webhookId) {
      await containWebhook(guild, message.webhookId, message.channelId, count);
      done.push('webhook handled');
    } else {
      const member = await guild.members.fetch(authorId).catch(() => null);
      // The server-wide counter can trip on someone's only ping: established members who are not
      // repeating themselves lose the message but are not timed out.
      const newcomer = Date.now() - (member?.joinedTimestamp ?? 0) < 24 * 60 * 60_000;
      if (member?.moderatable && (count >= 2 || newcomer)) {
        await member
          .timeout(10 * 60_000, 'Hexguard: mass-mention burst (' + count + ' in 30s)')
          .then(() => done.push('10 min timeout'))
          .catch(() => undefined);
      }
    }
  }
  const who = message.webhookId ? 'webhook `' + message.webhookId + '`' : '<@' + authorId + '>';
  await postRaidLog(
    guild,
    'Hexguard · Mass-mention burst',
    who +
      ' sent ' +
      count +
      ' mass pings (@everyone/@here or large roles) in 30s in <#' +
      message.channelId +
      '>.\n' +
      (trusted
        ? 'Sender is the owner or trusted, so nothing was removed. If this account is compromised, act now.'
        : 'Action: ' + (done.join(', ') || 'none possible (missing permissions)') + '.'),
    0xe74c3c,
  );
  await dmOwner(
    guild,
    emoji('siren') +
      ' Hexguard: mass-mention burst in **' +
      guild.name +
      '** by ' +
      (message.webhookId ? 'a webhook' : message.author.tag) +
      '. ' +
      (trusted ? 'Sender is trusted; check if the account is compromised.' : done.join(', ')),
  );
}

async function containWebhook(guild: Guild, webhookId: string, channelId: string, count: number) {
  if (!onceEvery('wh:' + webhookId, 60_000)) return;
  let result = 'kept (missing Manage Webhooks)';
  if (guild.members.me?.permissions.has(PermissionFlagsBits.ManageWebhooks)) {
    const hooks = await guild.fetchWebhooks().catch(() => null);
    const hook = hooks?.get(webhookId);
    if (hook && hook.owner?.id !== guild.client.user?.id) {
      result = await hook.delete('Hexguard: webhook spam (' + count + ' risky messages)').then(
        () => 'deleted',
        () => 'delete failed',
      );
    } else if (!hook) result = 'already gone';
  }
  await postRaidLog(
    guild,
    'Hexguard · Webhook spam',
    'Webhook `' +
      webhookId +
      '` posted ' +
      count +
      ' messages with links or pings in a few seconds in <#' +
      channelId +
      '>.\nWebhook: **' +
      result +
      '**. Banning cannot stop a webhook; deleting it does.',
    0xe74c3c,
  );
}

function changeOf(entry: GuildAuditLogsEntry, key: string) {
  return entry.changes.find((c) => c.key === key);
}

export function ownershipTransferText(
  executorId: string,
  previousOwnerId: string | null,
  newOwnerId: string | null,
): string {
  return (
    'Server ownership was transferred by <@' +
    executorId +
    '>: ' +
    (previousOwnerId ? '<@' + previousOwnerId + '>' : 'unknown') +
    ' → ' +
    (newOwnerId ? '<@' + newOwnerId + '>' : 'unknown') +
    '.\nIf this was not planned, the previous owner account is likely compromised. Bots cannot undo an ownership transfer: ' +
    'secure the old account (change password, enable 2FA, log out all sessions), then contact Discord support at https://dis.gd/contact with the server ID.'
  );
}

async function onOwnershipTransfer(
  guild: Guild,
  executorId: string,
  change: { old?: unknown; new?: unknown },
) {
  const previousOwnerId = typeof change.old === 'string' ? change.old : null;
  const newOwnerId = typeof change.new === 'string' ? change.new : guild.ownerId;
  const text = ownershipTransferText(executorId, previousOwnerId, newOwnerId);
  await postRaidLog(guild, 'Hexguard · Ownership transferred', text, 0xe74c3c);
  if (previousOwnerId) {
    const user = await guild.client.users.fetch(previousOwnerId).catch(() => null);
    await user
      ?.send(emoji('warning') + ' Hexguard, **' + guild.name + '**: ' + text)
      .catch(() => undefined);
  }
}

async function onAuditEntry(entry: GuildAuditLogsEntry, guild: Guild) {
  const executorId = entry.executorId;
  if (!executorId || executorId === guild.client.user?.id) return;

  if (
    entry.action === AuditLogEvent.WebhookCreate ||
    entry.action === AuditLogEvent.WebhookUpdate
  ) {
    if (executorId === guild.ownerId) return;
    const channelId =
      (changeOf(entry, 'channel_id')?.new as string | undefined) ??
      (entry.target as { channelId?: string } | null)?.channelId;
    await postRaidLog(
      guild,
      'Hexguard · Webhook ' +
        (entry.action === AuditLogEvent.WebhookCreate ? 'created' : 'changed'),
      'By ' +
        formatActorLabel({
          id: executorId,
          tag: entry.executor?.tag,
          bot: entry.executor?.bot ?? false,
        }) +
        (channelId ? ' in <#' + channelId + '>' : '') +
        '. Webhook `' +
        entry.targetId +
        '`. Webhooks can ping @everyone and post links without a member account. Use `/webhooks audit` to review all of them.',
      0xf1c40f,
    );
    return;
  }

  if (entry.action === AuditLogEvent.GuildUpdate) {
    const ownerChange = changeOf(entry, 'owner_id');
    if (ownerChange) await onOwnershipTransfer(guild, executorId, ownerChange);
    const change = changeOf(entry, 'vanity_url_code');
    if (!change) return;
    const before = (change.old as string | null | undefined) ?? vanityCache.get(guild.id) ?? null;
    const after = (change.new as string | null | undefined) ?? null;
    vanityCache.set(guild.id, after);
    const text =
      'Vanity URL changed by <@' +
      executorId +
      '>: `' +
      (before ?? 'none') +
      '` → `' +
      (after ?? 'removed') +
      '`.\n' +
      VANITY_RECOVERY.en;
    await postRaidLog(guild, 'Hexguard · Vanity URL changed', text, 0xe74c3c);
    if (executorId !== guild.ownerId)
      await dmOwner(guild, emoji('warning') + ' Hexguard, **' + guild.name + '**: ' + text);
    return;
  }

  if (entry.action === AuditLogEvent.RoleUpdate || entry.action === AuditLogEvent.RoleCreate) {
    const change = changeOf(entry, 'permissions');
    if (!change) return;
    const before = toBigInt(change.old) ?? 0n;
    const after = toBigInt(change.new);
    if (after === null) return;
    const added = addedDangerousPermissions(before, after);
    if (!added.length || executorId === guild.ownerId) return;
    const role = entry.targetId ? await guild.roles.fetch(entry.targetId).catch(() => null) : null;
    const members = role?.members.size ?? 0;
    const wide = members >= 10 || role?.id === guild.id;
    const embed = new EmbedBuilder()
      .setColor(wide ? 0xe74c3c : 0xf1c40f)
      .setTitle(emoji('warning') + ' Hexguard · Permission drift')
      .setDescription(
        // Plain labels, not mentions: a removed bot or a deleted role renders as a raw ID
        // or "@unknown-role" once it is gone, which is exactly when this log gets read.
        formatActorLabel({
          id: executorId,
          tag: entry.executor?.tag,
          bot: entry.executor?.bot ?? false,
        }) +
          ' gave **' +
          added.join(', ') +
          '** to ' +
          (role
            ? 'role ' + formatActorLabel({ id: role.id, tag: role.name })
            : 'role `' + entry.targetId + '`') +
          ' (' +
          members +
          ' members).' +
          (wide
            ? '\nThis role reaches many members. If it is a cosmetic or self-assign role, revert now.'
            : ''),
      )
      .setTimestamp();
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('drift:revert:' + entry.targetId + ':' + before.toString())
        .setLabel('Revert permissions')
        .setEmoji(buttonEmoji('undo'))
        .setStyle(ButtonStyle.Danger),
    );
    await sendLogEmbed(guild, embed, row);
  }
}

async function sendLogEmbed(
  guild: Guild,
  embed: EmbedBuilder,
  row: ActionRowBuilder<ButtonBuilder>,
) {
  const settings = await getRaidSettings(guild.id).catch(() => null);
  const id = settings?.logChannelId ?? guild.systemChannelId;
  const channel = id ? await guild.channels.fetch(id).catch(() => null) : null;
  if (channel?.isTextBased() && 'send' in channel)
    await channel
      .send({ embeds: [embed], components: [row], allowedMentions: { parse: [] } })
      .catch(() => undefined);
}

/** Handles the "Revert permissions" button. Owner or trusted admin only. */
export async function handleHardeningButton(i: ButtonInteraction): Promise<boolean> {
  if (!i.customId.startsWith('drift:revert:') || !i.guild) return false;
  const es = isSpanishLocale(i.locale);
  const [, , roleId, bits] = i.customId.split(':');
  if (!(await canRestore(i.guild, i.user.id))) {
    await i.reply({
      content:
        emoji('no') +
        (es
          ? ' Solo el dueño o un admin de confianza puede revertir.'
          : ' Only the owner or a trusted admin can revert.'),
      ephemeral: true,
    });
    return true;
  }
  const role = await i.guild.roles.fetch(roleId).catch(() => null);
  const ok =
    role?.editable &&
    (await role
      .setPermissions(BigInt(bits), 'Hexguard: permission drift reverted by ' + i.user.id)
      .then(
        () => true,
        () => false,
      ));
  if (ok) await logPrivilegedAction(i.guild, i.user.id, 'Reverted permissions of role ' + roleId);
  await i.reply({
    content: ok
      ? emoji('ok') + (es ? ' Permisos revertidos.' : ' Permissions reverted.')
      : emoji('no') +
        (es
          ? ' No pude editar ese rol (¿está por encima del de Hexguard?).'
          : ' I could not edit that role (is it above Hexguard?).'),
    ephemeral: true,
  });
  if (ok) await i.message.edit({ components: [] }).catch(() => undefined);
  return true;
}

// ------------------------------------------------------------------ commands

export async function handleHardeningCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName === 'webhooks') {
    await webhooksAudit(i);
    return true;
  }
  if (i.commandName === 'automod-pack') {
    await automodPack(i);
    return true;
  }
  return false;
}

async function webhooksAudit(i: ChatInputCommandInteraction) {
  const guild = i.guild!;
  const es = isSpanishLocale(i.locale);
  if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageWebhooks)) {
    await i.editReply(optionalPermissionMessage('Manage Webhooks', es));
    return;
  }
  const hooks = await guild.fetchWebhooks().catch(() => null);
  if (!hooks) {
    await replyError(i, {
      en: 'Discord did not allow Hexguard to read webhooks. Check Manage Webhooks and try again.',
      es: 'Discord no permitió a Hexguard leer los webhooks. Revisa Gestionar webhooks e inténtalo de nuevo.',
    });
    return;
  }
  if (!hooks.size) {
    await replyOk(i, {
      en: 'This server has no webhooks.',
      es: 'Este servidor no tiene webhooks.',
    });
    return;
  }
  const now = Date.now();
  const sorted = [...hooks.values()].sort((a, b) => b.createdTimestamp - a.createdTimestamp);
  const lines = sorted.map((h) => {
    const days = Math.floor((now - h.createdTimestamp) / 86_400_000);
    const fresh = days < 7 ? ' ' + emoji('warning') : '';
    return (
      '**' +
      h.name +
      '** · <#' +
      h.channelId +
      '> · ' +
      (h.owner ? (es ? 'creador ' : 'by ') + '<@' + h.owner.id + '>' : '—') +
      ' · ' +
      days +
      (es ? ' d' : 'd') +
      (h.applicationId ? ' · app' : '') +
      fresh
    );
  });
  const embed = new EmbedBuilder()
    .setColor(0x172b3a)
    .setTitle(emoji('webhook') + (es ? ' Webhooks (' : ' Webhooks (') + hooks.size + ')')
    .setDescription(fitLines(lines, es, 4000))
    .setFooter({
      text: es
        ? '⚠ = creado hace menos de 7 días. Borra los que no reconozcas.'
        : '⚠ = created less than 7 days ago. Delete any you do not recognise.',
    });
  await i.editReply({ embeds: [embed] });
}

async function automodPack(i: ChatInputCommandInteraction) {
  const guild = i.guild!;
  const sub = i.options.getSubcommand();
  if (!guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuild)) {
    await i.editReply(optionalPermissionMessage('Manage Server', isSpanishLocale(i.locale)));
    return;
  }
  const rules = await guild.autoModerationRules.fetch();
  const existing = rules.find(
    (r) => r.name === AUTOMOD_PACK_NAME && r.creatorId === guild.client.user?.id,
  );
  if (sub === 'remove') {
    if (existing) await existing.delete('Hexguard: removed by ' + i.user.id);
    await replyOk(i, {
      en: existing ? 'Obfuscated-link rule removed.' : 'The rule was not installed.',
      es: existing ? 'Regla de enlaces ocultos eliminada.' : 'La regla no estaba instalada.',
    });
    return;
  }
  if (sub === 'status') {
    await replyInfo(i, {
      en: existing
        ? 'Installed and ' + (existing.enabled ? 'enabled' : 'disabled') + '.'
        : 'Not installed. Use `/automod-pack install`.',
      es: existing
        ? 'Instalada y ' + (existing.enabled ? 'activada' : 'desactivada') + '.'
        : 'No instalada. Usa `/automod-pack install`.',
    });
    return;
  }
  const alert = i.options.getChannel('alert_channel');
  const actions: Array<{ type: AutoModerationActionType; metadata: Record<string, string> }> = [
    {
      type: AutoModerationActionType.BlockMessage,
      metadata: {
        customMessage:
          'Hexguard: this link looks disguised (masked, encoded or look-alike domain). Ask a moderator if it is safe.',
      },
    },
  ];
  if (alert)
    actions.push({
      type: AutoModerationActionType.SendAlertMessage,
      metadata: { channel: alert.id },
    });
  const options = {
    name: AUTOMOD_PACK_NAME,
    eventType: AutoModerationRuleEventType.MessageSend,
    triggerType: AutoModerationRuleTriggerType.Keyword,
    triggerMetadata: {
      regexPatterns: [...OBFUSCATED_LINK_PATTERNS],
      keywordFilter: [],
      allowList: [],
    },
    actions,
    enabled: true,
    exemptRoles: [] as string[],
    reason: 'Hexguard obfuscated-link pack installed by ' + i.user.id,
  };
  const ok = await (
    existing ? existing.edit(options) : guild.autoModerationRules.create(options)
  ).then(
    () => true,
    (error) => {
      console.warn('AutoMod pack failed for ' + guild.id, error);
      return false;
    },
  );
  if (ok)
    await replyOk(i, {
      en:
        'Installed native AutoMod rule **' +
        AUTOMOD_PACK_NAME +
        '** (8 patterns: masked links, `@` tricks, encoded or punycode hosts, IP links, look-alike Discord/Steam domains, free-nitro bait). Discord blocks these before anyone sees them, even if Hexguard is offline.',
      es:
        'Regla nativa de AutoMod **' +
        AUTOMOD_PACK_NAME +
        '** instalada (8 patrones: enlaces enmascarados, trucos con `@`, hosts codificados o punycode, enlaces con IP, dominios falsos de Discord/Steam, cebo de nitro gratis). Discord los bloquea antes de que nadie los vea, aunque Hexguard esté caído.',
    });
  else
    await replyError(i, {
      en: 'Discord rejected the rule. The server may already have the maximum number of keyword rules (6).',
      es: 'Discord rechazó la regla. Puede que el servidor ya tenga el máximo de reglas de palabras clave (6).',
    });
}

export function registerHardening(client: Client) {
  client.on(Events.MessageCreate, (m) => {
    void onMessage(m).catch((e) => console.warn('Hardening message check failed', e));
  });
  client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
    void onAuditEntry(entry, guild).catch((e) => console.warn('Hardening audit check failed', e));
  });
  client.once(Events.ClientReady, (c) => {
    for (const g of c.guilds.cache.values()) vanityCache.set(g.id, g.vanityURLCode ?? null);
  });
}
