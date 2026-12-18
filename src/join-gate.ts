import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Events,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
  type TextChannel,
} from 'discord.js';
import { recordDashboardChange } from './dashboard-api.js';
import { buttonEmoji } from './emojis.js';
import { replyError, replyOk } from './reply.js';

type Settings = {
  guild_id: string;
  enabled: boolean;
  pending_role_id: string;
  verification_channel_id: string;
  timeout_minutes: number;
  kick_on_timeout: boolean;
  updated_by: string;
};
type Pending = {
  guild_id: string;
  user_id: string;
  pending_since: string;
  alerted_at: string | null;
};

export const JOIN_GATE_PENDING_RETENTION_DAYS = 7;

export function shouldKickOnJoinGateTimeout(settings: Pick<Settings, 'kick_on_timeout'>) {
  return settings.kick_on_timeout === true;
}

export function shouldRemovePendingRole(memberHasPendingRole: boolean) {
  return memberHasPendingRole;
}

export function isPendingRoleBelowBot(botHighestPosition: number, pendingRolePosition: number) {
  return botHighestPosition > pendingRolePosition;
}

export function canPendingViewVerificationChannel(canViewChannel: boolean) {
  return canViewChannel;
}

export function getJoinGatePendingCutoff(now = new Date()) {
  return new Date(
    now.getTime() - JOIN_GATE_PENDING_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
}

export async function purgeExpiredJoinGatePending(now = new Date()) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  await db(
    'join_gate_pending?pending_since=lt.' + encodeURIComponent(getJoinGatePendingCutoff(now)),
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
  );
}

async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) {
    throw new Error('Supabase service-role configuration is required for Join Gate.');
  }
  const response = await fetch(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    ...init,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok) {
    throw new Error(
      'Join Gate storage failed (' +
        response.status +
        '): ' +
        (await response.text()).slice(0, 300),
    );
  }
  const body = await response.text();
  return body ? JSON.parse(body) : null;
}

async function getSettings(guildId: string): Promise<Settings | null> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const rows = (await db(
    'join_gate_settings?guild_id=eq.' + encodeURIComponent(guildId) + '&select=*',
  )) as Settings[];
  return rows[0] ?? null;
}

async function saveSettings(settings: Settings) {
  await db('join_gate_settings?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ ...settings, updated_at: new Date().toISOString() }),
  });
}

async function addPending(guildId: string, userId: string) {
  await db('join_gate_pending?on_conflict=guild_id,user_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      guild_id: guildId,
      user_id: userId,
      pending_since: new Date().toISOString(),
      alerted_at: null,
    }),
  });
}

export async function removePending(guildId: string, userId: string) {
  await db(
    'join_gate_pending?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&user_id=eq.' +
      encodeURIComponent(userId),
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
  );
}

function verificationRow(guildId: string) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('joingate:verify:' + guildId)
      .setLabel('Verify / Verificar')
      .setEmoji(buttonEmoji('verified'))
      .setStyle(ButtonStyle.Success),
  );
}

function isTextChannel(channel: unknown): channel is TextChannel {
  return (
    !!channel && typeof channel === 'object' && 'send' in channel && 'permissionsFor' in channel
  );
}

async function alertTimeout(member: GuildMember, settings: Settings) {
  const channel = await member.guild.channels
    .fetch(settings.verification_channel_id)
    .catch(() => null);
  if (isTextChannel(channel)) {
    await channel
      .send({
        content:
          'Join Gate: <@' +
          member.id +
          '> has not completed verification. ' +
          (settings.kick_on_timeout
            ? 'The configured opt-in kick action was attempted.'
            : 'No automatic kick was taken; moderator review is required.'),
        allowedMentions: { users: [member.id] },
      })
      .catch(() => undefined);
  }
}

async function processTimeouts(client: Client) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  const settingsRows = (await db('join_gate_settings?enabled=eq.true&select=*')) as Settings[];
  for (const settings of settingsRows) {
    const cutoff = new Date(Date.now() - settings.timeout_minutes * 60_000).toISOString();
    const pending = (await db(
      'join_gate_pending?guild_id=eq.' +
        encodeURIComponent(settings.guild_id) +
        '&pending_since=lte.' +
        encodeURIComponent(cutoff) +
        '&alerted_at=is.null&select=*',
    )) as Pending[];
    const guild = client.guilds.cache.get(settings.guild_id);
    if (!guild) continue;
    for (const entry of pending) {
      const member = await guild.members.fetch(entry.user_id).catch(() => null);
      if (!member) {
        await removePending(settings.guild_id, entry.user_id).catch(() => undefined);
        continue;
      }
      await alertTimeout(member, settings);
      if (shouldKickOnJoinGateTimeout(settings) && member.id !== guild.ownerId) {
        const bot = guild.members.me ?? (await guild.members.fetchMe());
        if (bot.permissions.has(PermissionFlagsBits.KickMembers) && member.kickable) {
          await member
            .kick('Join Gate verification timeout (explicit opt-in)')
            .catch(() => undefined);
        }
      }
      await db(
        'join_gate_pending?guild_id=eq.' +
          encodeURIComponent(settings.guild_id) +
          '&user_id=eq.' +
          encodeURIComponent(entry.user_id),
        {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ alerted_at: new Date().toISOString() }),
        },
      ).catch((error) => console.error('Join Gate timeout record failed:', error));
    }
  }
}

export function registerJoinGate(client: Client) {
  client.on(Events.GuildMemberAdd, async (member) => {
    if (member.user.bot) return;
    try {
      const settings = await getSettings(member.guild.id);
      if (!settings?.enabled) return;
      const role = await member.guild.roles.fetch(settings.pending_role_id).catch(() => null);
      const channel = await member.guild.channels
        .fetch(settings.verification_channel_id)
        .catch(() => null);
      if (!role || !isTextChannel(channel)) return;
      const bot = member.guild.members.me ?? (await member.guild.members.fetchMe());
      if (
        !bot.permissions.has(PermissionFlagsBits.ManageRoles) ||
        !isPendingRoleBelowBot(bot.roles.highest.position, role.position)
      ) {
        console.error(
          'Join Gate cannot assign the configured Pending role in guild ' + member.guild.id,
        );
        return;
      }
      await member.roles.add(role, 'Join Gate: member awaiting button verification');
      await addPending(member.guild.id, member.id);
      await channel.send({
        content:
          '<@' + member.id + '> — welcome. Press the button below to verify your membership.',
        components: [verificationRow(member.guild.id)],
        allowedMentions: { users: [member.id] },
      });
    } catch (error) {
      console.error('Join Gate member onboarding failed:', error);
    }
  });
  client.on(Events.GuildMemberRemove, async (member) => {
    await removePending(member.guild.id, member.id).catch((error) =>
      console.error('Join Gate departed-member cleanup failed:', error),
    );
  });
  client.once(Events.ClientReady, () => {
    const sweep = async () => {
      await purgeExpiredJoinGatePending().catch((error) =>
        console.error('Join Gate retention cleanup failed:', error),
      );
      await processTimeouts(client).catch((error) =>
        console.error('Join Gate timeout sweep failed:', error),
      );
    };
    void sweep();
    setInterval(() => void sweep(), 60_000).unref();
  });
}

export async function handleJoinGateButton(i: ButtonInteraction) {
  if (!i.guild || !i.customId.startsWith('joingate:verify:')) return;
  const settings = await getSettings(i.guild.id);
  if (!settings?.enabled || settings.guild_id !== i.guild.id) {
    await i.reply({
      content: 'Verification is currently unavailable.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const member = await i.guild.members.fetch(i.user.id).catch(() => null);
  if (!member) {
    await i.reply({
      content: 'You are no longer a member of this server.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (!member.roles.cache.has(settings.pending_role_id)) {
    await i.reply({
      content: 'You are already verified or do not have the Pending role.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  await member.roles.remove(
    settings.pending_role_id,
    'Join Gate: member completed button verification',
  );
  await removePending(i.guild.id, member.id);
  await i.reply({ content: 'Verification complete. Welcome!', flags: MessageFlags.Ephemeral });
}

export async function handleJoinGateCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'joingate') return false;
  const guild = i.guild;
  const spanish = i.locale.toLowerCase().startsWith('es');
  if (!guild) {
    await replyError(i, {
      en: 'This command requires a server.',
      es: 'Este comando requiere un servidor.',
    });
    return true;
  }
  const sub = i.options.getSubcommand();
  try {
    if (sub === 'on') {
      const channelOption = i.options.getChannel('channel', true);
      const channel = await guild.channels.fetch(channelOption.id).catch(() => null);
      if (
        !channel ||
        (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement)
      ) {
        await i.editReply(spanish ? 'Selecciona un canal de texto.' : 'Choose a text channel.');
        return true;
      }
      const bot = guild.members.me ?? (await guild.members.fetchMe());
      if (
        !bot.permissions.has([
          PermissionFlagsBits.ManageRoles,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ViewChannel,
        ])
      ) {
        await replyError(i, {
          en: 'Hexguard needs Manage Roles, View Channel and Send Messages.',
          es: 'Hexguard necesita Gestionar roles, Ver canal y Enviar mensajes.',
        });
        return true;
      }
      let role = i.options.getRole('pending_role');
      const existing = await getSettings(guild.id);
      if (role) {
        role = await guild.roles.fetch(role.id).catch(() => null);
      } else if (existing?.pending_role_id) {
        role = await guild.roles.fetch(existing.pending_role_id).catch(() => null);
      }
      if (!role) {
        role = await guild.roles.create({
          name: 'Pending',
          permissions: [],
          reason: 'Join Gate Pending verification role',
        });
      }
      if (
        role.id === guild.id ||
        role.managed ||
        !isPendingRoleBelowBot(bot.roles.highest.position, role.position)
      ) {
        await replyError(i, {
          en: 'The Pending role must be a normal, manageable role below Hexguard.',
          es: 'El rol Pending debe ser un rol normal, gestionable y situado por debajo del rol de Hexguard.',
        });
        return true;
      }
      if (
        !canPendingViewVerificationChannel(
          channel.permissionsFor(role)?.has(PermissionFlagsBits.ViewChannel) ?? false,
        )
      ) {
        await replyError(i, {
          en: 'The Pending role must be able to view the verification channel. Add a View Channel allow overwrite for Pending and try again.',
          es: 'El rol Pending debe poder ver el canal de verificación. Añade una sobrescritura que permita Ver canal a Pending e inténtalo de nuevo.',
        });
        return true;
      }
      const timeout = i.options.getInteger('timeout_minutes') ?? 30;
      const kick = i.options.getBoolean('kick_on_timeout') ?? false;
      if (kick && !bot.permissions.has(PermissionFlagsBits.KickMembers)) {
        await replyError(i, {
          en: 'Kick opt-in requires Hexguard to have Kick Members.',
          es: 'La expulsión opcional requiere que Hexguard tenga el permiso Expulsar miembros.',
        });
        return true;
      }
      const permissions = channel.permissionsFor(bot);
      if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
        await replyError(i, {
          en: 'Hexguard needs View Channel and Send Messages in the verification channel.',
          es: 'Hexguard necesita Ver canal y Enviar mensajes en el canal de verificación.',
        });
        return true;
      }
      await saveSettings({
        guild_id: guild.id,
        enabled: true,
        pending_role_id: role.id,
        verification_channel_id: channel.id,
        timeout_minutes: timeout,
        kick_on_timeout: kick,
        updated_by: i.user.id,
      });
      await recordDashboardChange(
        guild.id,
        { id: i.user.id, username: i.user.username },
        'joingate.enabled',
        'Join Gate enabled',
        {
          channelId: channel.id,
          pendingRoleId: role.id,
          timeoutMinutes: timeout,
          kickOnTimeout: kick,
        },
      );
      await i.editReply(
        (spanish ? 'Join Gate activado.' : 'Join Gate enabled.') +
          '\nPending role: <@&' +
          role.id +
          '>\nVerification: <#' +
          channel.id +
          '>\nTimeout: ' +
          timeout +
          ' min\n' +
          (kick ? 'Kick: opt-in enabled.' : 'Timeout action: alert only.'),
      );
      return true;
    }
    if (sub === 'off') {
      const settings = await getSettings(guild.id);
      if (!settings) {
        await replyError(i, {
          en: 'Join Gate is not configured.',
          es: 'Join Gate no está configurado.',
        });
        return true;
      }
      const members = await guild.members.fetch();
      const pendingRole = await guild.roles.fetch(settings.pending_role_id).catch(() => null);
      if (pendingRole) {
        for (const member of members.values()) {
          if (shouldRemovePendingRole(member.roles.cache.has(pendingRole.id))) {
            await member.roles
              .remove(pendingRole, 'Join Gate disabled: remove Pending status')
              .catch((error) =>
                console.error('Join Gate could not remove Pending role from ' + member.id, error),
              );
          }
        }
      }
      await saveSettings({
        ...settings,
        enabled: false,
        kick_on_timeout: false,
        updated_by: i.user.id,
      });
      await db('join_gate_pending?guild_id=eq.' + encodeURIComponent(guild.id), {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' },
      });
      await recordDashboardChange(
        guild.id,
        { id: i.user.id, username: i.user.username },
        'joingate.disabled',
        'Join Gate disabled',
        {},
      );
      await replyOk(i, {
        en: 'Join Gate disabled. Pending was removed from current members; the role itself was retained for manual reuse.',
        es: 'Join Gate se ha desactivado. Se ha retirado Pending de los miembros actuales; el rol se conserva para reutilizarlo manualmente.',
      });
      return true;
    }
    const settings = await getSettings(guild.id);
    await i.editReply(
      settings
        ? 'Join Gate: ' +
            (settings.enabled ? 'enabled' : 'disabled') +
            '\nPending: <@&' +
            settings.pending_role_id +
            '>\nChannel: <#' +
            settings.verification_channel_id +
            '>\nTimeout: ' +
            settings.timeout_minutes +
            ' min\nKick on timeout: ' +
            (settings.kick_on_timeout ? 'opt-in enabled' : 'off')
        : 'Join Gate is not configured (default: off).',
    );
  } catch (error) {
    console.error('Join Gate command failed:', error);
    await replyError(i, {
      en: 'Join Gate could not complete the operation. Nothing was partially set up; please try again later.',
      es: 'Join Gate no pudo completar la operación. No se ha aplicado nada a medias; inténtalo de nuevo más tarde.',
    });
  }
  return true;
}
