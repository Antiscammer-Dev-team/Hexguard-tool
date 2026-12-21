import {
  ChannelType,
  EmbedBuilder,
  Events,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
  type GuildMember,
  type Message,
} from 'discord.js';
import { getAntiNukeSettings, recordDashboardChange } from './dashboard-api.js';
import { getRaidSettings } from './raid-store.js';
import { replyError } from './reply.js';

/** Honeypot (trap) channel: anyone who posts there is treated as an automated spammer. */
export type HoneypotAction = 'softban' | 'timeout';
export type HoneypotSettings = {
  guildId: string;
  enabled: boolean;
  channelId: string | null;
  action: HoneypotAction;
  timeoutMinutes: number;
};

type Row = {
  guild_id: string;
  enabled: boolean;
  channel_id: string | null;
  action: string;
  timeout_minutes: number;
};

export const HONEYPOT_DEFAULTS: Omit<HoneypotSettings, 'guildId'> = {
  enabled: false,
  channelId: null,
  action: 'timeout',
  timeoutMinutes: 60,
};
/** Messages from the last hour are purged by the softban. */
export const HONEYPOT_SOFTBAN_PURGE_SECONDS = 3600;
const CACHE_MS = 60_000;
const cache = new Map<string, { value: HoneypotSettings; expiresAt: number }>();
/** Stops one spammer posting 10 messages from triggering 10 bans. */
const recentlyHandled = new Map<string, number>();

/** Staff-level permissions: members holding any of these are never trapped. */
export const HONEYPOT_STAFF_PERMISSIONS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.BanMembers,
] as const;

export function rowToHoneypot(guildId: string, row: Row | undefined): HoneypotSettings {
  if (!row) return { guildId, ...HONEYPOT_DEFAULTS };
  return {
    guildId,
    enabled: row.enabled === true && typeof row.channel_id === 'string',
    channelId: typeof row.channel_id === 'string' ? row.channel_id : null,
    action: row.action === 'softban' ? 'softban' : 'timeout',
    timeoutMinutes: clampTimeout(row.timeout_minutes),
  };
}

export function clampTimeout(minutes: unknown) {
  const value = typeof minutes === 'number' && Number.isFinite(minutes) ? Math.round(minutes) : 60;
  return Math.min(10080, Math.max(1, value));
}

/** Who the trap ignores: the owner, bots/webhooks, trusted users/roles and anyone with staff perms. */
export function isHoneypotExempt(input: {
  authorId: string;
  ownerId: string;
  isBot: boolean;
  isWebhook: boolean;
  roleIds: string[];
  trustedUserIds: string[];
  trustedRoleIds: string[];
  hasStaffPermission: boolean;
}) {
  return (
    input.isBot ||
    input.isWebhook ||
    input.authorId === input.ownerId ||
    input.trustedUserIds.includes(input.authorId) ||
    input.roleIds.some((id) => input.trustedRoleIds.includes(id)) ||
    input.hasStaffPermission
  );
}

async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Supabase service-role configuration is required.');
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
      'Honeypot storage failed (' + response.status + '): ' + (await response.text()).slice(0, 200),
    );
  const body = await response.text();
  return body ? JSON.parse(body) : null;
}

export async function getHoneypotSettings(guildId: string): Promise<HoneypotSettings> {
  const hit = cache.get(guildId);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY)
    return { guildId, ...HONEYPOT_DEFAULTS };
  let value: HoneypotSettings;
  try {
    const rows = (await db(
      'honeypot_settings?guild_id=eq.' + encodeURIComponent(guildId) + '&select=*',
    )) as Row[];
    value = rowToHoneypot(guildId, rows[0]);
  } catch (error) {
    // Fail closed: if storage is down the trap is simply off (never punish on a guess).
    console.warn('Honeypot settings unavailable for ' + guildId + ':', error);
    value = hit?.value ?? { guildId, ...HONEYPOT_DEFAULTS };
  }
  cache.set(guildId, { value, expiresAt: Date.now() + CACHE_MS });
  return value;
}

async function saveHoneypotSettings(settings: HoneypotSettings, updatedBy: string) {
  await db('honeypot_settings?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      guild_id: settings.guildId,
      enabled: settings.enabled,
      channel_id: settings.channelId,
      action: settings.action,
      timeout_minutes: settings.timeoutMinutes,
      updated_by: updatedBy,
      updated_at: new Date().toISOString(),
    }),
  });
  cache.delete(settings.guildId);
}

export function honeypotWarningText() {
  return (
    '⚠️ **Do not post in this channel.** It is a trap for spam bots. Any message here is deleted ' +
    'and its author is automatically removed or timed out by Hexguard.\n' +
    '⚠️ **No escribas en este canal.** Es una trampa para bots de spam. Cualquier mensaje aquí se ' +
    'borra y Hexguard expulsa o silencia automáticamente a su autor.'
  );
}

async function logChannelFor(guild: Guild) {
  const [raid, antiNuke] = await Promise.all([
    getRaidSettings(guild.id).catch(() => null),
    getAntiNukeSettings(guild.id).catch(() => null),
  ]);
  const id = raid?.logChannelId ?? antiNuke?.logChannelId ?? null;
  const channel = id ? guild.channels.cache.get(id) : null;
  return channel?.isTextBased() && 'send' in channel ? channel : null;
}

export async function handleHoneypotMessage(message: Message) {
  if (!message.guild || !message.guildId || message.system) return;
  const settings = await getHoneypotSettings(message.guildId);
  if (!settings.enabled || message.channelId !== settings.channelId) return;
  const guild = message.guild;
  if (message.author.id === guild.client.user?.id) return;
  const member: GuildMember | null =
    message.member ?? (await guild.members.fetch(message.author.id).catch(() => null));
  const antiNuke = await getAntiNukeSettings(guild.id).catch(() => null);
  if (
    isHoneypotExempt({
      authorId: message.author.id,
      ownerId: guild.ownerId,
      isBot: message.author.bot,
      isWebhook: Boolean(message.webhookId),
      roleIds: member ? Array.from(member.roles.cache.keys()) : [],
      trustedUserIds: antiNuke?.trustedUserIds ?? [],
      trustedRoleIds: antiNuke?.trustedRoleIds ?? [],
      hasStaffPermission: member
        ? HONEYPOT_STAFF_PERMISSIONS.some((flag) => member.permissions.has(flag))
        : false,
    })
  )
    return;
  const key = guild.id + ':' + message.author.id;
  const last = recentlyHandled.get(key) ?? 0;
  await message.delete().catch(() => undefined);
  if (Date.now() - last < 30_000) return;
  recentlyHandled.set(key, Date.now());
  if (recentlyHandled.size > 5000) recentlyHandled.clear();

  let outcome: string;
  if (settings.action === 'softban') {
    try {
      await guild.members.ban(message.author.id, {
        deleteMessageSeconds: HONEYPOT_SOFTBAN_PURGE_SECONDS,
        reason: 'Hexguard honeypot: posted in the trap channel (softban)',
      });
      await guild.members.unban(message.author.id, 'Hexguard honeypot: softban release');
      outcome = 'softbanned (messages from the last hour purged, ban lifted)';
    } catch (error) {
      outcome = 'softban failed: ' + (error instanceof Error ? error.message : 'unknown error');
    }
  } else if (member?.moderatable) {
    outcome = await member
      .timeout(settings.timeoutMinutes * 60_000, 'Hexguard honeypot: posted in the trap channel')
      .then(() => 'timed out for ' + settings.timeoutMinutes + ' min')
      .catch((error) => 'timeout failed: ' + (error instanceof Error ? error.message : 'unknown'));
  } else {
    outcome = 'timeout not possible (member above Hexguard or missing)';
  }
  const log = await logChannelFor(guild);
  if (log)
    await log
      .send({
        embeds: [
          new EmbedBuilder()
            .setColor(0xe67e22)
            .setTitle('Hexguard · Honeypot')
            .setDescription(
              '<@' +
                message.author.id +
                '> (' +
                message.author.id +
                ') posted in <#' +
                message.channelId +
                '>.\nMessage deleted · ' +
                outcome,
            )
            .setTimestamp(new Date()),
        ],
        allowedMentions: { parse: [] },
      })
      .catch(() => undefined);
}

export function registerHoneypot(client: Client) {
  client.on(Events.MessageCreate, (message) => {
    void handleHoneypotMessage(message).catch((error) =>
      console.warn('Honeypot handler failed:', error),
    );
  });
}

export async function handleHoneypotCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'raid') return false;
  const sub = i.options.getSubcommand();
  if (sub !== 'honeypot-on' && sub !== 'honeypot-off' && sub !== 'honeypot-status') return false;
  const guild = i.guild;
  const es = i.locale.toLowerCase().startsWith('es');
  if (!guild) {
    await replyError(i, {
      en: 'This command requires a server.',
      es: 'Este comando requiere un servidor.',
    });
    return true;
  }
  if (!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await replyError(i, {
      en: 'Manage Server is required.',
      es: 'Necesitas el permiso Gestionar servidor.',
    });
    return true;
  }
  try {
    const current = await getHoneypotSettings(guild.id);
    if (sub === 'honeypot-status') {
      await i.editReply(
        current.enabled
          ? (es ? 'Canal trampa: activado en <#' : 'Honeypot: enabled in <#') +
              current.channelId +
              '>\n' +
              (es ? 'Acción: ' : 'Action: ') +
              (current.action === 'softban'
                ? 'softban'
                : 'timeout ' + current.timeoutMinutes + ' min')
          : es
            ? 'Canal trampa: desactivado (por defecto).'
            : 'Honeypot: off (default).',
      );
      return true;
    }
    if (sub === 'honeypot-off') {
      await saveHoneypotSettings({ ...current, enabled: false }, i.user.id);
      await recordDashboardChange(
        guild.id,
        { id: i.user.id, username: i.user.username },
        'honeypot.disabled',
        'Honeypot disabled',
        {},
      );
      await i.editReply(
        es
          ? 'Canal trampa desactivado. El canal no se ha borrado.'
          : 'Honeypot disabled. The channel was not deleted.',
      );
      return true;
    }
    const option = i.options.getChannel('channel', true);
    const channel = await guild.channels.fetch(option.id).catch(() => null);
    if (!channel || channel.type !== ChannelType.GuildText) {
      await i.editReply(es ? 'Elige un canal de texto.' : 'Choose a text channel.');
      return true;
    }
    const action: HoneypotAction =
      i.options.getString('action') === 'softban' ? 'softban' : 'timeout';
    const timeoutMinutes = clampTimeout(i.options.getInteger('timeout_minutes') ?? 60);
    const bot = guild.members.me ?? (await guild.members.fetchMe());
    const perms = channel.permissionsFor(bot);
    const needed = [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ManageMessages,
    ];
    if (!perms?.has(needed)) {
      await replyError(i, {
        en: 'Hexguard needs View Channel, Send Messages and Manage Messages in that channel.',
        es: 'Hexguard necesita Ver canal, Enviar mensajes y Gestionar mensajes en ese canal.',
      });
      return true;
    }
    const actionPerm =
      action === 'softban' ? PermissionFlagsBits.BanMembers : PermissionFlagsBits.ModerateMembers;
    if (!bot.permissions.has(actionPerm)) {
      await replyError(i, {
        en: action === 'softban' ? 'Softban needs Ban Members.' : 'Timeout needs Moderate Members.',
        es:
          action === 'softban'
            ? 'El softban necesita Banear miembros.'
            : 'El timeout necesita Aislar temporalmente a miembros.',
      });
      return true;
    }
    await saveHoneypotSettings(
      { guildId: guild.id, enabled: true, channelId: channel.id, action, timeoutMinutes },
      i.user.id,
    );
    await channel.send({ content: honeypotWarningText(), allowedMentions: { parse: [] } });
    await recordDashboardChange(
      guild.id,
      { id: i.user.id, username: i.user.username },
      'honeypot.enabled',
      'Honeypot enabled',
      { channelId: channel.id, action, timeoutMinutes },
    );
    await i.editReply(
      (es ? 'Canal trampa activado en <#' : 'Honeypot enabled in <#') +
        channel.id +
        '>.\n' +
        (es ? 'Acción: ' : 'Action: ') +
        (action === 'softban' ? 'softban' : 'timeout ' + timeoutMinutes + ' min') +
        '\n' +
        (es
          ? 'El dueño, el staff y los roles de confianza quedan excluidos. Se ha publicado un aviso en el canal.'
          : 'The owner, staff and trusted roles are excluded. A warning was posted in the channel.'),
    );
  } catch (error) {
    console.error('Honeypot command failed:', error);
    await replyError(i, {
      en: 'The honeypot could not be updated. Please try again later.',
      es: 'No se pudo actualizar el canal trampa. Inténtalo de nuevo más tarde.',
    });
  }
  return true;
}
