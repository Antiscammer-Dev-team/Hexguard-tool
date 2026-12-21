import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
  type Message,
  type TextChannel,
} from 'discord.js';
import {
  getExpiredSocQueueCases,
  getSocQueueMetrics,
  getSocQueueRetentionCutoff,
  getTicketCase,
  getTicketSettings,
  getTicketPanelChannelIds,
  hasUnconfiguredAdministratorRole,
  isSocQueueChannelAllowed,
  isSocQueuePrincipalAllowed,
  updateTicketCase,
  SOC_QUEUE_RETENTION_DAYS,
  type TicketCase,
} from './tickets.js';
import { buttonEmoji } from './emojis.js';
import { replyError, replyOk, replyWarn } from './reply.js';

type QueuePreview = {
  guildId: string;
  channelId: string;
  actorId: string;
  createdAt: number;
};
const PREVIEW_TTL_MS = 5 * 60_000;
const previews = new Map<string, QueuePreview>();

function controls(ticketId: number) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('tickets:claim:' + ticketId)
      .setLabel('Claim')
      .setEmoji(buttonEmoji('salute'))
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('tickets:close:' + ticketId)
      .setLabel('Close')
      .setEmoji(buttonEmoji('lock'))
      .setStyle(ButtonStyle.Secondary),
  );
}

export function buildSocQueueCaseEmbed(ticket: TicketCase, spanish = false) {
  const labels: Record<TicketCase['status'], string> = {
    open: spanish ? 'Abierto' : 'Open',
    claimed: spanish ? 'En curso' : 'Claimed',
    closed: spanish ? 'Cerrado' : 'Closed',
    approved: spanish ? 'Aprobado' : 'Approved',
    denied: spanish ? 'Denegado' : 'Denied',
    error: spanish ? 'Requiere revisión' : 'Needs review',
  };
  return new EmbedBuilder()
    .setTitle('SOC · ' + ticket.case_number)
    .addFields({
      name: spanish ? 'Estado' : 'Status',
      value: labels[ticket.status],
      inline: true,
    })
    .setTimestamp(ticket.created_at ? new Date(ticket.created_at) : new Date());
}

export function buildSocQueueMetricsEmbed(
  metrics: { open: number; claimed: number; resolved: number },
  spanish = false,
) {
  return new EmbedBuilder()
    .setTitle(spanish ? 'Resumen SOC' : 'SOC overview')
    .setDescription(
      spanish
        ? 'La cola muestra únicamente IDs de caso. Las tarjetas caducan tras ' +
            SOC_QUEUE_RETENTION_DAYS +
            ' días.'
        : 'The queue displays case IDs only. Queue cards expire after ' +
            SOC_QUEUE_RETENTION_DAYS +
            ' days.',
    )
    .addFields(
      {
        name: spanish ? 'Abiertos' : 'Open',
        value: String(metrics.open),
        inline: true,
      },
      {
        name: spanish ? 'En curso' : 'In progress',
        value: String(metrics.claimed),
        inline: true,
      },
      {
        name: spanish
          ? `Resueltos (${SOC_QUEUE_RETENTION_DAYS} días)`
          : `Resolved (${SOC_QUEUE_RETENTION_DAYS} days)`,
        value: String(metrics.resolved),
        inline: true,
      },
    )
    .setTimestamp();
}

function isMissingDiscordResource(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    [10003, 10004, 10008].includes(Number(error.code))
  );
}

export function buildSocQueueStaffRolesSetupMessage(spanish = false) {
  return spanish
    ? 'Primero configura los roles del equipo de soporte con /tickets setup. Después vuelve a ejecutar /soc-queue setup.'
    : 'First configure staff roles with /tickets setup. Then run /soc-queue setup again.';
}

export async function handleSocQueueCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'soc-queue') return false;
  if (!i.guild) {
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
    const sub = i.options.getSubcommand();
    if (sub === 'setup') {
      const option = i.options.getChannel('channel', true);
      const channel = await i.guild.channels.fetch(option.id).catch(() => null);
      if (!channel || channel.type !== ChannelType.GuildText) {
        await replyWarn(i, {
          en: 'Choose an existing text channel for the private SOC queue.',
          es: 'Selecciona un canal de texto existente para la cola privada del SOC.',
        });
        return true;
      }
      const settings = await getTicketSettings(i.guild.id);
      // A disabled queue or a deleted channel must not block choosing a new one.
      const currentQueue =
        settings.soc_queue_enabled &&
        settings.soc_queue_channel_id &&
        settings.soc_queue_channel_id !== channel.id
          ? await i.guild.channels
              .fetch(settings.soc_queue_channel_id)
              .catch((error) => (isMissingDiscordResource(error) ? null : 'unknown'))
          : null;
      if (currentQueue) {
        await replyWarn(i, {
          en: 'A different SOC queue channel is already configured. Reuse it so existing case cards can be retained for 45 days, or run /soc-queue disable first.',
          es: 'Ya hay configurado otro canal para la cola del SOC. Reutilízalo para conservar las tarjetas de casos existentes durante 45 días o ejecuta antes /soc-queue disable.',
        });
        return true;
      }
      const panelChannelIds = await getTicketPanelChannelIds(i.guild.id);
      if (!isSocQueueChannelAllowed(channel.id, panelChannelIds)) {
        await replyError(i, {
          en: 'Use a separate channel; ticket intake panels must remain visible to members.',
          es: 'Utiliza un canal independiente; los paneles de recepción de tickets deben seguir visibles para los miembros.',
        });
        return true;
      }
      if (!settings.staff_role_ids.length) {
        await i.editReply(
          buildSocQueueStaffRolesSetupMessage(i.locale.toLowerCase().startsWith('es')),
        );
        return true;
      }
      const bot = i.guild.members.me ?? (await i.guild.members.fetchMe());
      if (!bot.permissions.has(PermissionFlagsBits.ManageChannels)) {
        await replyError(i, {
          en: 'Hexguard needs Manage Channels to secure the SOC queue channel.',
          es: 'Hexguard necesita Gestionar canales para proteger el canal de la cola del SOC.',
        });
        return true;
      }
      previews.set(i.id, {
        guildId: i.guild.id,
        channelId: channel.id,
        actorId: i.user.id,
        createdAt: Date.now(),
      });
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId('socqueue:confirm:' + i.id)
          .setLabel('Make channel private and enable queue')
          .setEmoji(buttonEmoji('lock'))
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('socqueue:cancel:' + i.id)
          .setLabel('Cancel')
          .setEmoji(buttonEmoji('no'))
          .setStyle(ButtonStyle.Secondary),
      );
      await i.editReply({
        content:
          'Preview only — no permissions have changed. On confirmation, @everyone and existing non-staff role/member overwrites will be denied View Channel; configured ticket staff roles and Hexguard will receive access. New security-report tickets will appear here.',
        components: [row],
      });
      return true;
    }
    if (sub === 'disable') {
      await setSocQueueEnabled(i.guild.id, false);
      await replyOk(i, {
        en: 'SOC queue disabled. The private channel and panel are retained; existing cards remain private and are removed after 45 days.',
        es: 'La cola del SOC se ha desactivado. Se conservan el canal privado y el panel; las tarjetas existentes siguen siendo privadas y se eliminan después de 45 días.',
      });
      return true;
    }
    const settings = await getTicketSettings(i.guild.id);
    await i.editReply(
      settings.soc_queue_enabled && settings.soc_queue_channel_id
        ? 'Private SOC queue: <#' +
            settings.soc_queue_channel_id +
            '>\nNew security-report tickets are mirrored there.'
        : 'Private SOC queue is not enabled.',
    );
  } catch (error) {
    console.error('SOC queue command failed:', error);
    await replyError(i, {
      en: "SOC queue could not complete the operation. Check Hexguard's permissions and try again.",
      es: 'La cola SOC no pudo completar la operación. Revisa los permisos de Hexguard e inténtalo de nuevo.',
    });
  }
  return true;
}

export async function handleSocQueueButton(i: ButtonInteraction) {
  const [, mode, previewId] = i.customId.split(':');
  if (!i.guild || !i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await i.reply({
      content: 'Manage Server is required in the originating server.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const preview = previews.get(previewId);
  if (
    !preview ||
    preview.guildId !== i.guild.id ||
    preview.actorId !== i.user.id ||
    Date.now() - preview.createdAt > PREVIEW_TTL_MS
  ) {
    previews.delete(previewId);
    await i.reply({
      content: 'This SOC queue preview expired or belongs to another moderator. Run setup again.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  previews.delete(previewId);
  if (mode === 'cancel') {
    await i.update({
      content: 'SOC queue setup cancelled. No permissions were changed.',
      components: [],
    });
    return;
  }
  await i.deferUpdate();
  try {
    const channel = await i.guild.channels.fetch(preview.channelId);
    if (!channel || channel.type !== ChannelType.GuildText) {
      throw new Error('The selected text channel no longer exists.');
    }
    const settings = await getTicketSettings(i.guild.id);
    const panelChannelIds = await getTicketPanelChannelIds(i.guild.id);
    if (!isSocQueueChannelAllowed(channel.id, panelChannelIds)) {
      throw new Error('The SOC queue cannot use a public ticket intake panel channel.');
    }
    if (!settings.staff_role_ids.length) {
      throw new Error('No ticket staff roles are configured.');
    }
    const bot = i.guild.members.me ?? (await i.guild.members.fetchMe());
    if (
      !bot.permissions.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles])
    ) {
      throw new Error('Hexguard needs Manage Channels and Manage Roles.');
    }
    const roles = await Promise.all(settings.staff_role_ids.map((id) => i.guild!.roles.fetch(id)));
    if (roles.some((role) => !role || role.id === i.guild!.id || role.managed)) {
      throw new Error('One or more configured staff roles are missing or not assignable.');
    }
    const allRoles = await i.guild.roles.fetch();
    const administratorRoleIds = allRoles
      // Bot roles cannot be staff roles, and their only member is the bot itself.
      .filter((role) => !role.managed && role.permissions.has(PermissionFlagsBits.Administrator))
      .map((role) => role.id);
    if (hasUnconfiguredAdministratorRole(administratorRoleIds, settings.staff_role_ids)) {
      throw new Error(
        'Add every Administrator role to the configured ticket staff roles. Discord Administrator bypasses channel visibility overwrites.',
      );
    }
    // Hexguard and staff first: once @everyone is denied, a bot without its own overwrite can no
    // longer see the channel to finish the setup.
    await channel.permissionOverwrites.edit(bot.id, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
      EmbedLinks: true,
      ManageMessages: true,
    });
    for (const role of roles) {
      await channel.permissionOverwrites.edit(role!.id, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        EmbedLinks: true,
      });
    }
    for (const overwrite of channel.permissionOverwrites.cache.values()) {
      if (!isSocQueuePrincipalAllowed(overwrite.id, i.guild.id, bot.id, settings.staff_role_ids)) {
        await channel.permissionOverwrites.edit(overwrite.id, { ViewChannel: false });
      }
    }
    await channel.permissionOverwrites.edit(i.guild.id, { ViewChannel: false });
    await setSocQueueChannel(i.guild.id, channel.id);
    await syncSocQueuePanel(i.guild).catch((error) => {
      console.error('SOC queue metrics panel could not be initialized:', error);
    });
    await i.editReply({
      content:
        'Private SOC queue enabled in <#' +
        channel.id +
        '>. @everyone is denied channel access; configured ticket staff roles and Hexguard are allowed.',
      components: [],
    });
  } catch (error) {
    await i.editReply({
      content:
        'SOC queue setup failed: ' +
        (error instanceof Error ? error.message : 'Unexpected error') +
        '. Check the channel overwrites before retrying.',
      components: [],
    });
  }
}

export async function publishSocQueueTicket(guild: Guild, ticket: TicketCase, spanish = false) {
  if (ticket.department_key !== 'report') return;
  try {
    const settings = await getTicketSettings(guild.id);
    if (!settings.soc_queue_enabled || !settings.soc_queue_channel_id) return;
    const channel = await guild.channels.fetch(settings.soc_queue_channel_id).catch(() => null);
    if (!channel || channel.type !== ChannelType.GuildText) return;
    const message = await (channel as TextChannel).send({
      embeds: [buildSocQueueCaseEmbed(ticket, spanish)],
      components: [controls(ticket.id)],
      allowedMentions: { parse: [] },
    });
    await updateTicketCase(ticket.id, { queue_message_id: message.id });
    await syncSocQueuePanel(guild);
  } catch (error) {
    console.error('SOC queue could not mirror security report ' + ticket.case_number + ':', error);
  }
}

export async function syncSocQueueTicket(guild: Guild, ticketId: number) {
  try {
    const ticket = await getTicketCase(ticketId);
    if (!ticket?.queue_message_id) return;
    const settings = await getTicketSettings(guild.id);
    if (!settings.soc_queue_enabled || !settings.soc_queue_channel_id) return;
    const channel = await guild.channels.fetch(settings.soc_queue_channel_id).catch(() => null);
    if (!channel || channel.type !== ChannelType.GuildText) return;
    const message = await (channel as TextChannel).messages
      .fetch(ticket.queue_message_id)
      .catch(() => null);
    if (!message) return;
    const active = ticket.status === 'open' || ticket.status === 'claimed';
    await message.edit({
      embeds: [buildSocQueueCaseEmbed(ticket)],
      components: active ? [controls(ticket.id)] : [],
      allowedMentions: { parse: [] },
    });
    await syncSocQueuePanel(guild);
  } catch (error) {
    console.error('SOC queue message sync failed for ticket ' + ticketId + ':', error);
  }
}

export async function syncSocQueuePanel(guild: Guild) {
  const settings = await getTicketSettings(guild.id);
  if (!settings.soc_queue_enabled || !settings.soc_queue_channel_id) return;
  const channel = await guild.channels.fetch(settings.soc_queue_channel_id).catch(() => null);
  if (!channel || channel.type !== ChannelType.GuildText) return;
  const metrics = await getSocQueueMetrics(guild.id);
  const payload = {
    embeds: [buildSocQueueMetricsEmbed(metrics)],
    allowedMentions: { parse: [] as const },
  };
  let existing: Message | null = null;
  if (settings.soc_queue_panel_message_id) {
    existing = await channel.messages.fetch(settings.soc_queue_panel_message_id).catch((error) => {
      if (isMissingDiscordResource(error)) return null;
      throw error;
    });
  }
  if (existing) {
    await existing.edit(payload);
    return;
  }
  const message = await channel.send(payload);
  await setSocQueuePanelMessage(guild.id, message.id);
}

export async function purgeExpiredSocQueueMessages(client: Client, now = new Date()) {
  const expired = await getExpiredSocQueueCases(getSocQueueRetentionCutoff(now));
  let removed = 0;
  for (const ticket of expired) {
    try {
      let guild: Guild | null = client.guilds.cache.get(ticket.guild_id) ?? null;
      if (!guild) {
        guild = await client.guilds.fetch(ticket.guild_id).catch((error) => {
          if (isMissingDiscordResource(error)) return null;
          throw error;
        });
      }
      if (guild) {
        const settings = await getTicketSettings(ticket.guild_id);
        if (settings.soc_queue_channel_id) {
          const channel = await guild.channels
            .fetch(settings.soc_queue_channel_id)
            .catch((error) => {
              if (isMissingDiscordResource(error)) return null;
              throw error;
            });
          if (channel?.type === ChannelType.GuildText) {
            const message = await channel.messages.fetch(ticket.queue_message_id).catch((error) => {
              if (isMissingDiscordResource(error)) return null;
              throw error;
            });
            if (message) await message.delete();
          }
        }
      }
      await updateTicketCase(ticket.id, { queue_message_id: null });
      removed += 1;
    } catch (error) {
      console.error(
        'SOC queue 45-day retention cleanup failed for ticket ' + ticket.id + ':',
        error,
      );
    }
  }
  return removed;
}

async function setSocQueueChannel(guildId: string, channelId: string) {
  const current = await getTicketSettings(guildId);
  let panelMessageId: string | null = null;
  if (current.soc_queue_channel_id === channelId) {
    panelMessageId = current.soc_queue_panel_message_id;
  }
  await updateSocQueueSettings(guildId, {
    soc_queue_channel_id: channelId,
    soc_queue_enabled: true,
    soc_queue_panel_message_id: panelMessageId,
  });
}

async function setSocQueueEnabled(guildId: string, enabled: boolean) {
  await updateSocQueueSettings(guildId, { soc_queue_enabled: enabled });
}

async function setSocQueuePanelMessage(guildId: string, messageId: string) {
  await updateSocQueueSettings(guildId, { soc_queue_panel_message_id: messageId });
}

async function updateSocQueueSettings(
  guildId: string,
  changes: {
    soc_queue_channel_id?: string | null;
    soc_queue_enabled?: boolean;
    soc_queue_panel_message_id?: string | null;
  },
) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Supabase service-role configuration is required.');
  const response = await fetch(
    base.replace(/\/$/, '') +
      '/rest/v1/tickets_settings?guild_id=eq.' +
      encodeURIComponent(guildId),
    {
      signal: AbortSignal.timeout(10_000),
      method: 'PATCH',
      headers: {
        apikey: key,
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        ...changes,
        updated_at: new Date().toISOString(),
      }),
    },
  );
  if (!response.ok) {
    throw new Error('Could not save SOC queue settings (' + response.status + ').');
  }
}
