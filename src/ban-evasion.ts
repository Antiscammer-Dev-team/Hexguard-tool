/**
 * Per-server ban-evasion detection.
 *
 * Privacy model:
 *  - Per server only. Signals are keyed with an HMAC that includes the guild ID, so the
 *    same person produces different hashes in different servers: no cross-server network.
 *  - No device or IP fingerprinting. Only: a hash of the normalized username stem, a hash
 *    of the avatar ID, and the ban/kick time. Discord user ID of the banned account is kept
 *    so moderators can see which ban an alert refers to.
 *  - Rows expire after BAN_EVASION_RETENTION_DAYS and are purged automatically.
 *  - Alert only by default. Auto-ban is opt-in per server.
 */
import { createHmac } from 'node:crypto';
import {
  ActionRowBuilder,
  AuditLogEvent,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  Events,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
  type GuildMember,
  type User,
} from 'discord.js';
import { nameStem } from './join-clusters.js';
import { getRaidSettings } from './raid-store.js';
import { emoji, buttonEmoji } from './emojis.js';

export const BAN_EVASION_RETENTION_DAYS = 90;
export const BAN_EVASION_ALERT_SCORE = 60;
export const BAN_EVASION_AUTOBAN_SCORE = 90;
const DAY = 86_400_000;

export type EvasionSignals = {
  nameHash: string | null;
  avatarHash: string | null;
};
export type StoredSignal = EvasionSignals & {
  sourceUserId: string;
  kind: 'ban' | 'kick';
  createdAt: string;
};
export type EvasionMatch = {
  score: number;
  reasons: string[];
  signal: StoredSignal;
};

function secret() {
  return process.env.BAN_EVASION_SECRET || process.env.SESSION_SECRET || '';
}

function keyed(guildId: string, kind: string, value: string, key = secret()) {
  return createHmac('sha256', key)
    .update(guildId + ':' + kind + ':' + value)
    .digest('base64url')
    .slice(0, 32);
}

export function buildEvasionSignals(
  guildId: string,
  user: Pick<User, 'username' | 'avatar'>,
  key = secret(),
): EvasionSignals {
  const stem = nameStem(user.username);
  return {
    nameHash: stem.length >= 4 ? keyed(guildId, 'name', stem, key) : null,
    avatarHash: user.avatar ? keyed(guildId, 'avatar', user.avatar, key) : null,
  };
}

/**
 * Scores a joining account against one stored ban/kick signal. Reasons are always
 * returned so moderators can judge the alert themselves.
 */
export function scoreEvasion(
  candidate: EvasionSignals & { createdTimestamp: number },
  signal: StoredSignal,
): EvasionMatch {
  let score = 0;
  const reasons: string[] = [];
  if (candidate.avatarHash && candidate.avatarHash === signal.avatarHash) {
    score += 50;
    reasons.push('same avatar as the banned account');
  }
  if (candidate.nameHash && candidate.nameHash === signal.nameHash) {
    score += 40;
    reasons.push('very similar username');
  }
  const bannedAt = Date.parse(signal.createdAt);
  if (
    Number.isFinite(bannedAt) &&
    candidate.createdTimestamp >= bannedAt - DAY &&
    candidate.createdTimestamp - bannedAt < 30 * DAY
  ) {
    score += 25;
    reasons.push('account created around or after the ' + signal.kind);
  }
  return { score: Math.min(100, score), reasons, signal };
}

export function bestEvasionMatch(
  candidate: EvasionSignals & { createdTimestamp: number },
  signals: StoredSignal[],
): EvasionMatch | null {
  let best: EvasionMatch | null = null;
  for (const signal of signals) {
    const match = scoreEvasion(candidate, signal);
    if (!best || match.score > best.score) best = match;
  }
  return best && best.score >= BAN_EVASION_ALERT_SCORE ? best : null;
}

export function banEvasionCutoff(now = new Date()) {
  return new Date(now.getTime() - BAN_EVASION_RETENTION_DAYS * DAY).toISOString();
}

// ---------------------------------------------------------------- storage

async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Supabase is not configured.');
  const response = await fetch(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    signal: AbortSignal.timeout(10_000),
    ...init,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok)
    throw new Error(
      'Ban-evasion storage failed (' +
        response.status +
        '): ' +
        (await response.text()).slice(0, 300),
    );
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

function missingTable(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /42P01|PGRST205|does not exist|schema cache/i.test(message);
}

export async function storeEvasionSignal(
  guildId: string,
  user: Pick<User, 'id' | 'username' | 'avatar'>,
  kind: 'ban' | 'kick',
) {
  if (!secret()) return false;
  const signals = buildEvasionSignals(guildId, user);
  if (!signals.nameHash && !signals.avatarHash) return false;
  try {
    await db('ban_evasion_signals', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        guild_id: guildId,
        source_user_id: user.id,
        kind,
        name_hash: signals.nameHash,
        avatar_hash: signals.avatarHash,
      }),
    });
    return true;
  } catch (error) {
    if (missingTable(error)) return false;
    throw error;
  }
}

async function loadSignals(guildId: string): Promise<StoredSignal[]> {
  try {
    const rows = (await db(
      'ban_evasion_signals?guild_id=eq.' +
        encodeURIComponent(guildId) +
        '&created_at=gt.' +
        encodeURIComponent(banEvasionCutoff()) +
        '&select=source_user_id,kind,name_hash,avatar_hash,created_at&order=created_at.desc&limit=1000',
    )) as Array<Record<string, string | null>>;
    return rows.map((row) => ({
      sourceUserId: String(row.source_user_id),
      kind: row.kind === 'kick' ? 'kick' : 'ban',
      nameHash: row.name_hash ?? null,
      avatarHash: row.avatar_hash ?? null,
      createdAt: String(row.created_at),
    }));
  } catch (error) {
    if (missingTable(error)) return [];
    throw error;
  }
}

export async function getAutoBanEnabled(guildId: string) {
  try {
    const rows = await db(
      'ban_evasion_settings?guild_id=eq.' + encodeURIComponent(guildId) + '&select=auto_ban',
    );
    return rows?.[0]?.auto_ban === true;
  } catch (error) {
    if (missingTable(error)) return false;
    throw error;
  }
}

async function setAutoBan(guildId: string, value: boolean, actorId: string) {
  await db('ban_evasion_settings?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      guild_id: guildId,
      auto_ban: value,
      updated_by: actorId,
      updated_at: new Date().toISOString(),
    }),
  });
}

export async function purgeExpiredEvasionSignals(now = new Date()) {
  try {
    await db('ban_evasion_signals?created_at=lt.' + encodeURIComponent(banEvasionCutoff(now)), {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    });
  } catch (error) {
    if (!missingTable(error)) throw error;
  }
}

// ---------------------------------------------------------------- runtime

export function buildEvasionAlert(member: GuildMember, match: EvasionMatch, autoBanned: boolean) {
  const embed = new EmbedBuilder()
    .setColor(autoBanned ? 0xe74c3c : 0xf5a524)
    .setTitle(emoji('warning') + ' Possible ban evasion')
    .setDescription(
      '<@' +
        member.id +
        '> (`' +
        member.id +
        '`) may be an alt of a previously ' +
        (match.signal.kind === 'ban' ? 'banned' : 'kicked') +
        ' account (`' +
        match.signal.sourceUserId +
        '`).',
    )
    .addFields(
      { name: 'Confidence', value: match.score + '/100', inline: true },
      {
        name: 'Account age',
        value: Math.floor((Date.now() - member.user.createdTimestamp) / DAY) + ' days',
        inline: true,
      },
      { name: 'Why', value: match.reasons.map((r) => '• ' + r).join('\n') },
      {
        name: 'Action',
        value: autoBanned
          ? 'Auto-banned (this server opted in to auto-ban).'
          : 'None. Review and choose below. Hexguard never bans on its own unless you turn on auto-ban.',
      },
    )
    .setFooter({
      text: 'Per-server check · hashed signals · kept ' + BAN_EVASION_RETENTION_DAYS + ' days',
    });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('banevasion:ban:' + member.id)
      .setLabel('Ban')
      .setEmoji(buttonEmoji('ban'))
      .setStyle(ButtonStyle.Danger)
      .setDisabled(autoBanned),
    new ButtonBuilder()
      .setCustomId('banevasion:ignore:' + member.id)
      .setLabel('Ignore')
      .setEmoji(buttonEmoji('no'))
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(autoBanned),
  );
  return { embeds: [embed], components: autoBanned ? [] : [row] };
}

async function logChannel(guild: Guild) {
  const settings = await getRaidSettings(guild.id);
  const id = settings.logChannelId ?? guild.systemChannelId;
  const channel = id ? await guild.channels.fetch(id).catch(() => null) : null;
  return channel && channel.isTextBased() && 'send' in channel ? channel : null;
}

async function onJoin(member: GuildMember) {
  if (member.user.bot || !secret()) return;
  const signals = await loadSignals(member.guild.id);
  if (!signals.length) return;
  const candidate = {
    ...buildEvasionSignals(member.guild.id, member.user),
    createdTimestamp: member.user.createdTimestamp,
  };
  const match = bestEvasionMatch(candidate, signals);
  if (!match) return;
  let autoBanned = false;
  if (match.score >= BAN_EVASION_AUTOBAN_SCORE && (await getAutoBanEnabled(member.guild.id))) {
    if (member.bannable) {
      await member
        .ban({ reason: 'Hexguard: ban evasion (score ' + match.score + ', opt-in auto-ban)' })
        .then(() => (autoBanned = true))
        .catch(() => undefined);
    }
  }
  const channel = await logChannel(member.guild);
  if (channel)
    await channel.send({
      ...buildEvasionAlert(member, match, autoBanned),
      allowedMentions: { parse: [] },
    });
}

export function registerBanEvasion(client: Client) {
  client.on(Events.GuildBanAdd, (ban) => {
    void storeEvasionSignal(ban.guild.id, ban.user, 'ban').catch((error) =>
      console.error('Ban-evasion store failed', error),
    );
  });
  client.on(Events.GuildMemberRemove, async (member) => {
    try {
      const guild = member.guild;
      if (!guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog)) return;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.MemberKick, limit: 3 });
      const entry = logs.entries.find(
        (e) => e.targetId === member.id && Date.now() - e.createdTimestamp < 10_000,
      );
      if (entry) await storeEvasionSignal(guild.id, member.user, 'kick');
    } catch (error) {
      console.error('Ban-evasion kick check failed', error);
    }
  });
  client.on(Events.GuildMemberAdd, (member) => {
    void onJoin(member).catch((error) => console.error('Ban-evasion join check failed', error));
  });
  const timer = setInterval(
    () => void purgeExpiredEvasionSignals().catch(() => undefined),
    6 * 60 * 60 * 1000,
  );
  timer.unref();
}

export async function handleBanEvasionButton(i: ButtonInteraction) {
  const [, action, userId] = i.customId.split(':');
  if (!i.inCachedGuild() || !userId) return;
  if (!i.memberPermissions.has(PermissionFlagsBits.BanMembers)) {
    await i.reply({ content: 'You need the Ban Members permission.', ephemeral: true });
    return;
  }
  if (action === 'ban') {
    try {
      await i.guild.members.ban(userId, {
        reason: 'Hexguard ban-evasion alert, confirmed by ' + i.user.username,
      });
    } catch (error) {
      await i.reply({
        content: 'Ban failed: ' + (error instanceof Error ? error.message : 'unknown error'),
        ephemeral: true,
      });
      return;
    }
  }
  await i.update({
    content:
      action === 'ban'
        ? emoji('shieldOk') + ' Banned by <@' + i.user.id + '>.'
        : emoji('ok') + ' Ignored by <@' + i.user.id + '>.',
    components: [],
    allowedMentions: { parse: [] },
  });
}

export async function handleBanEvasionCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'banevasion') return false;
  const guild = i.guild;
  if (!guild) return true;
  const sub = i.options.getSubcommand();
  try {
    if (sub === 'autoban') {
      const on = i.options.getBoolean('enabled', true);
      await setAutoBan(guild.id, on, i.user.id);
      await i.editReply(
        on
          ? 'Auto-ban is ON. Hexguard will ban only very strong matches (score ≥ ' +
              BAN_EVASION_AUTOBAN_SCORE +
              ') and still post the alert with its reasons.'
          : 'Auto-ban is OFF. Hexguard only alerts moderators.',
      );
      return true;
    }
    const auto = await getAutoBanEnabled(guild.id);
    const count = (await loadSignals(guild.id)).length;
    await i.editReply(
      '**Ban-evasion detection** (this server only)\n' +
        '• Stored signals: ' +
        count +
        ' (kept ' +
        BAN_EVASION_RETENTION_DAYS +
        ' days)\n' +
        '• Alert score: ≥ ' +
        BAN_EVASION_ALERT_SCORE +
        '\n• Auto-ban: ' +
        (auto ? 'on (score ≥ ' + BAN_EVASION_AUTOBAN_SCORE + ')' : 'off (alert only)'),
    );
  } catch (error) {
    await i.editReply(
      'Ban-evasion settings are not available yet: ' +
        (error instanceof Error ? error.message : 'unknown error'),
    );
  }
  return true;
}
