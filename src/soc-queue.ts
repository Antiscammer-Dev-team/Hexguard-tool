import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type TextChannel,
} from 'discord.js';
import {
  buildTicketSummary,
  getTicketCase,
  getTicketSettings,
  updateTicketCase,
  type TicketCase,
} from './tickets.js';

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
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('tickets:close:' + ticketId)
      .setLabel('Close')
      .setStyle(ButtonStyle.Secondary),
  );
}

function queueEmbed(ticket: TicketCase, spanish = false) {
  return buildTicketSummary(ticket, spanish).addFields(
    {
      name: spanish ? 'Estado de la cola SOC' : 'SOC queue status',
      value: ticket.status.toUpperCase(),
      inline: true,
    },
    {
      name: spanish ? 'Responsable' : 'Assigned staff',
      value: ticket.assigned_staff_id ? '<@' + ticket.assigned_staff_id + '>' : 'Unassigned',
      inline: true,
    },
  );
}

export async function handleSocQueueCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'soc-queue') return false;
  if (!i.guild) {
    await i.editReply('This command requires a server.');
    return true;
  }
  if (!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await i.editReply('Manage Server is required.');
    return true;
  }
  try {
    const sub = i.options.getSubcommand();
    if (sub === 'setup') {
      const option = i.options.getChannel('channel', true);
      const channel = await i.guild.channels.fetch(option.id).catch(() => null);
      if (!channel || channel.type !== ChannelType.GuildText) {
        await i.editReply('Choose an existing text channel for the private SOC queue.');
        return true;
      }
      const settings = await getTicketSettings(i.guild.id);
      if (!settings.staff_role_ids.length) {
        await i.editReply('Configure ticket staff roles first with /tickets setup.');
        return true;
      }
      const bot = i.guild.members.me ?? (await i.guild.members.fetchMe());
      if (!bot.permissions.has(PermissionFlagsBits.ManageChannels)) {
        await i.editReply('Hexguard needs Manage Channels to secure the SOC queue channel.');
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
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId('socqueue:cancel:' + i.id)
          .setLabel('Cancel')
          .setStyle(ButtonStyle.Secondary),
      );
      await i.editReply({
        content:
          'Preview only — no permissions have changed. On confirmation, @everyone will lose View Channel; configured ticket staff roles and Hexguard will receive access. New security-report tickets will appear here. Existing channel overwrites are otherwise preserved.',
        components: [row],
      });
      return true;
    }
    if (sub === 'disable') {
      await setSocQueueChannel(i.guild.id, null);
      await i.editReply(
        'SOC queue disabled. The channel and its private permission overwrites are retained; no messages or tickets were deleted.',
      );
      return true;
    }
    const settings = await getTicketSettings(i.guild.id);
    await i.editReply(
      settings.soc_queue_channel_id
        ? 'Private SOC queue: <#' + settings.soc_queue_channel_id + '>\nNew security-report tickets are mirrored there.'
        : 'Private SOC queue is not configured.',
    );
  } catch (error) {
    console.error('SOC queue command failed:', error);
    await i.editReply(
      'SOC queue could not complete the operation. Check the tickets schema and bot permissions.',
    );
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
    await i.update({ content: 'SOC queue setup cancelled. No permissions were changed.', components: [] });
    return;
  }
  await i.deferUpdate();
  try {
    const channel = await i.guild.channels.fetch(preview.channelId);
    if (!channel || channel.type !== ChannelType.GuildText) {
      throw new Error('The selected text channel no longer exists.');
    }
    const settings = await getTicketSettings(i.guild.id);
    if (!settings.staff_role_ids.length) {
      throw new Error('No ticket staff roles are configured.');
    }
    const bot = i.guild.members.me ?? (await i.guild.members.fetchMe());
    if (!bot.permissions.has(PermissionFlagsBits.ManageChannels)) {
      throw new Error('Hexguard needs Manage Channels.');
    }
    const roles = await Promise.all(
      settings.staff_role_ids.map((id) => i.guild!.roles.fetch(id)),
    );
    if (roles.some((role) => !role || role.id === i.guild!.id || role.managed)) {
      throw new Error('One or more configured staff roles are missing or not assignable.');
    }
    await channel.permissionOverwrites.edit(i.guild.id, { ViewChannel: false });
    for (const role of roles) {
      await channel.permissionOverwrites.edit(role!.id, {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        EmbedLinks: true,
      });
    }
    await channel.permissionOverwrites.edit(bot.id, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
      EmbedLinks: true,
      ManageMessages: true,
    });
    await setSocQueueChannel(i.guild.id, channel.id);
    await i.message.edit({
      content:
        'Private SOC queue enabled in <#' +
        channel.id +
        '>. @everyone is denied channel access; configured ticket staff roles and Hexguard are allowed.',
      components: [],
    });
  } catch (error) {
    await i.message.edit({
      content:
        'SOC queue setup failed: ' +
        (error instanceof Error ? error.message : 'Unexpected error') +
        '. Check the channel overwrites before retrying.',
      components: [],
    });
  }
}

export async function publishSocQueueTicket(
  guild: Guild,
  ticket: TicketCase,
  spanish = false,
) {
  if (ticket.department_key !== 'report') return;
  const settings = await getTicketSettings(guild.id);
  if (!settings.soc_queue_channel_id) return;
  const channel = await guild.channels
    .fetch(settings.soc_queue_channel_id)
    .catch(() => null);
  if (!channel || channel.type !== ChannelType.GuildText) return;
  const message = await (channel as TextChannel).send({
    embeds: [queueEmbed(ticket, spanish)],
    components: [controls(ticket.id)],
    allowedMentions: { parse: [] },
  });
  await updateTicketCase(ticket.id, { queue_message_id: message.id });
}

export async function syncSocQueueTicket(guild: Guild, ticketId: number) {
  const ticket = await getTicketCase(ticketId);
  if (!ticket?.queue_message_id) return;
  const settings = await getTicketSettings(guild.id);
  if (!settings.soc_queue_channel_id) return;
  const channel = await guild.channels
    .fetch(settings.soc_queue_channel_id)
    .catch(() => null);
  if (!channel || channel.type !== ChannelType.GuildText) return;
  const message = await (channel as TextChannel).messages
    .fetch(ticket.queue_message_id)
    .catch(() => null);
  if (!message) return;
  const active = ticket.status === 'open' || ticket.status === 'claimed';
  await message.edit({
    embeds: [queueEmbed(ticket)],
    components: active ? [controls(ticket.id)] : [],
    allowedMentions: { parse: [] },
  });
}

async function setSocQueueChannel(guildId: string, channelId: string | null) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Supabase service-role configuration is required.');
  const response = await fetch(
    base.replace(/\/$/, '') +
      '/rest/v1/tickets_settings?guild_id=eq.' +
      encodeURIComponent(guildId),
    {
      method: 'PATCH',
      headers: {
        apikey: key,
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({
        soc_queue_channel_id: channelId,
        updated_at: new Date().toISOString(),
      }),
    },
  );
  if (!response.ok) {
    throw new Error('Could not save SOC queue settings (' + response.status + ').');
  }
}
