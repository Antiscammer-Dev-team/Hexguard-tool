import {
  ActionRowBuilder,
  ChannelType,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  RoleSelectMenuBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  ThreadAutoArchiveDuration,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
  type RoleSelectMenuInteraction,
  type StringSelectMenuInteraction,
  type TextChannel,
  type NewsChannel,
  type ThreadChannel,
} from 'discord.js';
import {
  buildTicketPanel,
  buildTicketFaqAnswer,
  buildPublicTicketDecisionEmbed,
  buildTicketDepartmentStatusEmbed,
  buildTicketStaffControls,
  buildTicketSummary,
  claimTicketCase,
  createTicketTranscript,
  createTicketCase,
  getActiveTicketCase,
  getLastClosedTicketCase,
  getTicketCase,
  getTicketCooldownRemaining,
  getTicketDepartment,
  getTicketSettings,
  hasManageServer,
  isTicketStaffMember,
  isSpanish,
  saveTicketSetup,
  ticketDepartments,
  ticketFaqs,
  updateTicketCase,
  updateTicketDepartmentStatus,
  type TicketDepartmentKey,
  type TicketDepartmentStatus,
  type TicketFaqKey,
  setTicketStaffRoles,
} from './tickets.js';
import { publishSocQueueTicket, syncSocQueueTicket } from './soc-queue.js';

export function getTicketSetupPermissionErrorMessage(
  error: unknown,
  locale: string,
): string | null {
  if (!error || typeof error !== 'object') return null;
  const details = error as { code?: unknown; channelName?: unknown };
  if (details.code !== 50013 && details.code !== 50001) return null;
  const channelName =
    typeof details.channelName === 'string' && details.channelName.length > 0
      ? details.channelName
      : 'unknown';
  return isSpanish(locale)
    ? 'Hexguard no puede configurar el canal #' +
        channelName +
        ' porque Discord ha denegado el acceso. Comprueba que tenga Gestionar permisos y acceso al canal; sube el rol de Hexguard por encima de los demás roles para que pueda aplicar los permisos.'
    : 'Hexguard cannot configure #' +
        channelName +
        ' because Discord denied access. Check that it has Manage Permissions and channel access; move the Hexguard role above the other roles so it can apply the permission overwrites.';
}

export async function setupTicketPanels(i: ChatInputCommandInteraction) {
  if (!i.guild) return;
  if (!hasManageServer(i.memberPermissions)) {
    await i.editReply(
      isSpanish(i.locale)
        ? 'Necesitas el permiso Gestionar servidor para configurar los tickets.'
        : 'You need the Manage Server permission to configure tickets.',
    );
    return;
  }

  const channels = [
    {
      key: 'appeal' as const,
      channel: i.options.getChannel('appeals', true) as TextChannel,
    },
    {
      key: 'report' as const,
      channel: i.options.getChannel('reports', true) as TextChannel,
    },
    {
      key: 'support' as const,
      channel: i.options.getChannel('support', true) as TextChannel,
    },
  ];
  const decisionsChannel = i.options.getChannel('decisions_channel') as
    | TextChannel
    | NewsChannel
    | null;
  const botMember = i.guild.members.me;
  if (!botMember) throw new Error('The bot member could not be resolved.');

  const required = [
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.CreatePrivateThreads,
    PermissionFlagsBits.SendMessagesInThreads,
    PermissionFlagsBits.ManageThreads,
  ];
  const permissionLabels = new Map<bigint, { es: string; en: string }>([
    [PermissionFlagsBits.ManageChannels, { es: 'Gestionar canales', en: 'Manage Channels' }],
    [PermissionFlagsBits.ManageRoles, { es: 'Gestionar permisos', en: 'Manage Permissions' }],
    [PermissionFlagsBits.SendMessages, { es: 'Enviar mensajes', en: 'Send Messages' }],
    [PermissionFlagsBits.EmbedLinks, { es: 'Insertar enlaces', en: 'Embed Links' }],
    [PermissionFlagsBits.ReadMessageHistory, { es: 'Leer historial', en: 'Read Message History' }],
    [
      PermissionFlagsBits.CreatePrivateThreads,
      { es: 'Crear hilos privados', en: 'Create Private Threads' },
    ],
    [
      PermissionFlagsBits.SendMessagesInThreads,
      { es: 'Enviar mensajes en hilos', en: 'Send Messages in Threads' },
    ],
    [PermissionFlagsBits.ManageThreads, { es: 'Gestionar hilos', en: 'Manage Threads' }],
  ]);

  if (decisionsChannel) {
    const permissions = decisionsChannel.permissionsFor(botMember);
    if (
      !permissions?.has([
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
      ])
    ) {
      await i.editReply(
        isSpanish(i.locale)
          ? 'El bot necesita Ver canal, Enviar mensajes e Insertar enlaces en el canal público de decisiones.'
          : 'The bot needs View Channel, Send Messages and Embed Links in the public decisions channel.',
      );
      return;
    }
  }

  for (const item of channels) {
    if (item.channel.type !== ChannelType.GuildText) {
      await i.editReply(
        isSpanish(i.locale)
          ? 'Los tres destinos deben ser canales de texto.'
          : 'All three destinations must be text channels.',
      );
      return;
    }

    const permissions = item.channel.permissionsFor(botMember);
    const missingPermissions = required.filter((permission) => !permissions?.has(permission));
    if (missingPermissions.length > 0) {
      const missingLabels = missingPermissions
        .map((permission) => permissionLabels.get(permission))
        .filter((label): label is { es: string; en: string } => !!label);
      await i.editReply(
        isSpanish(i.locale)
          ? 'Faltan permisos del bot en #' +
              item.channel.name +
              ': ' +
              missingLabels.map((label) => label.es).join(', ') +
              '.'
          : 'The bot is missing permissions in #' +
              item.channel.name +
              ': ' +
              missingLabels.map((label) => label.en).join(', ') +
              '.',
      );
      return;
    }
  }

  const staffRoleIds = [1, 2, 3, 4, 5]
    .map((number) => i.options.getRole('staff_role_' + number)?.id)
    .filter((id): id is string => !!id);

  await saveTicketSetup(
    i.guild.id,
    staffRoleIds,
    channels.map((item) => ({ key: item.key, channelId: item.channel.id })),
    decisionsChannel?.id ?? null,
  );

  for (const item of channels) {
    try {
      await item.channel.permissionOverwrites.edit(i.guild.roles.everyone, {
        SendMessages: false,
        AddReactions: false,
        CreatePublicThreads: false,
        CreatePrivateThreads: false,
      });

      for (const overwrite of item.channel.permissionOverwrites.cache.values()) {
        if (overwrite.id === botMember.id) continue;
        await item.channel.permissionOverwrites.edit(overwrite.id, {
          SendMessages: false,
          AddReactions: false,
          CreatePublicThreads: false,
          CreatePrivateThreads: false,
        });
      }

      await item.channel.permissionOverwrites.edit(botMember.id, {
        ViewChannel: true,
        SendMessages: true,
        EmbedLinks: true,
        ReadMessageHistory: true,
        CreatePrivateThreads: true,
        SendMessagesInThreads: true,
        ManageThreads: true,
      });

      const department = ticketDepartments.find((entry) => entry.key === item.key);
      if (!department) throw new Error('Ticket department definition is missing.');
      await item.channel.send(buildTicketPanel(department, isSpanish(i.locale)));
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === 50013 || code === 50001) {
        throw Object.assign(new Error('Ticket setup permission failure'), {
          code,
          channelName: item.channel.name,
        });
      }
      throw error;
    }
  }

  await i.editReply({
    content:
      (isSpanish(i.locale)
        ? 'Paneles de tickets publicados en los tres canales. Los canales se han configurado como solo lectura para @everyone y los roles existentes.'
        : 'Ticket panels have been posted in all three channels. The channels are read-only for @everyone and existing roles.') +
      '\n' +
      (isSpanish(i.locale)
        ? 'Elige abajo los roles del staff de tickets (hasta 5).'
        : 'Pick the ticket staff roles below (up to 5).'),
    components: [buildStaffRoleMenu(staffRoleIds, isSpanish(i.locale))],
  });
}

export const TICKET_STAFF_ROLES_ID = 'tickets:staffroles';

export function buildStaffRoleMenu(selected: string[], spanish: boolean) {
  return new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(
    new RoleSelectMenuBuilder()
      .setCustomId(TICKET_STAFF_ROLES_ID)
      .setPlaceholder(spanish ? 'Roles del staff de tickets' : 'Ticket staff roles')
      .setMinValues(0)
      .setMaxValues(5)
      .setDefaultRoles(selected.slice(0, 5)),
  );
}

/** Saves the staff roles picked in the setup menu. Needs Manage Server; @everyone and bot roles are refused. */
export async function handleTicketStaffRoleMenu(i: RoleSelectMenuInteraction) {
  const spanish = isSpanish(i.locale);
  if (!i.guild || !i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await i.reply({
      content: spanish ? 'Necesitas Gestionar servidor.' : 'You need Manage Server.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const roles = [...i.roles.values()];
  const refused = roles.filter(
    (role) => role.id === i.guild!.id || ('managed' in role && role.managed),
  );
  const ids = roles.filter((role) => !refused.includes(role)).map((role) => role.id);
  await setTicketStaffRoles(i.guild.id, ids);
  await i.update({
    content:
      (spanish ? 'Staff de tickets guardado: ' : 'Ticket staff saved: ') +
      (ids.length ? ids.map((id) => '<@&' + id + '>').join(', ') : spanish ? 'ninguno' : 'none') +
      (refused.length
        ? spanish
          ? '\n@everyone y roles de bots no se pueden usar como staff.'
          : '\n@everyone and bot roles cannot be ticket staff.'
        : ''),
    components: [buildStaffRoleMenu(ids, spanish)],
    allowedMentions: { parse: [] },
  });
}

export async function isTicketStaff(
  guild: NonNullable<ButtonInteraction['guild']>,
  userId: string,
  roleIds: string[],
): Promise<boolean> {
  if (userId === guild.ownerId) return true;
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return false;
  return (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    isTicketStaffMember(roleIds, member.roles.cache.keys())
  );
}

export async function persistThreadTranscript(thread: ThreadChannel, caseId: number) {
  const collected = [];
  let before: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const batch = await thread.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
    if (batch.size === 0) break;
    collected.push(...batch.values());
    before = batch.last()?.id;
    if (batch.size < 100 || collected.length >= 1000) break;
  }

  const ordered = collected.sort((a, b) => a.createdTimestamp - b.createdTimestamp).slice(0, 1000);
  const content = ordered
    .map((message) => {
      const attachments = [...message.attachments.values()].map((file) => file.url);
      const embedText = message.embeds
        .map((embed) => [embed.title, embed.description].filter(Boolean).join('\n'))
        .filter(Boolean);
      return [
        '[' + message.createdAt.toISOString() + '] ' + message.author.tag,
        message.content,
        ...attachments.map((url) => '[Attachment] ' + url),
        ...embedText,
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n')
    .slice(0, 200000);
  await createTicketTranscript(
    caseId,
    content || 'No messages were available in this thread.',
    ordered.length,
  );
}

export async function updateTicketDepartmentStatusCommand(i: ChatInputCommandInteraction) {
  if (!i.guild) return;
  if (!hasManageServer(i.memberPermissions)) {
    await i.editReply(
      isSpanish(i.locale)
        ? 'Necesitas el permiso Gestionar servidor para cambiar el estado de los tickets.'
        : 'You need the Manage Server permission to change ticket status.',
    );
    return;
  }
  const department = i.options.getString('department', true) as TicketDepartmentKey;
  const status = i.options.getString('status', true) as TicketDepartmentStatus;
  const config = await getTicketDepartment(i.guild.id, department);
  if (!config) {
    await i.editReply(
      isSpanish(i.locale)
        ? 'Este departamento no está configurado.'
        : 'This department is not configured.',
    );
    return;
  }
  const channel = await i.guild.channels.fetch(config.panel_channel_id);
  if (!channel || channel.type !== ChannelType.GuildText) {
    await i.editReply(
      isSpanish(i.locale)
        ? 'No se encuentra el canal del departamento.'
        : 'Department channel not found.',
    );
    return;
  }
  const textChannel = channel as TextChannel;
  const embed = buildTicketDepartmentStatusEmbed(department, status, isSpanish(i.locale));
  const existing = config.status_message_id
    ? await textChannel.messages.fetch(config.status_message_id).catch(() => null)
    : null;
  const message = existing
    ? await existing.edit({ embeds: [embed] })
    : await textChannel.send({ embeds: [embed] });
  await updateTicketDepartmentStatus(i.guild.id, department, status, message.id);
  await i.editReply(
    isSpanish(i.locale)
      ? 'Estado actualizado: ' + (status === 'open' ? 'ABIERTO' : 'PAUSADO') + '.'
      : 'Department status updated: ' + (status === 'open' ? 'OPEN' : 'PAUSED') + '.',
  );
}

export async function handleTicketFaqMenu(i: StringSelectMenuInteraction) {
  if (!i.guild) {
    await i.reply({
      content: isSpanish(i.locale)
        ? 'Este menú solo funciona en un servidor.'
        : 'This menu only works in a server.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const [, action, departmentValue] = i.customId.split(':');
  const department = departmentValue as TicketDepartmentKey;
  if (action !== 'faq' || !ticketDepartments.some((item) => item.key === department)) {
    await i.reply({
      content: isSpanish(i.locale)
        ? 'Esta pregunta frecuente no es válida.'
        : 'This FAQ selection is invalid.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const faq = i.values[0] as TicketFaqKey;
  if (!ticketFaqs[department].some((option) => option.value === faq)) {
    await i.reply({
      content: isSpanish(i.locale)
        ? 'Esta pregunta frecuente no es válida.'
        : 'This FAQ selection is invalid.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const settings = faq === 'appeal_cooldown' ? await getTicketSettings(i.guild.id) : null;
  const cooldown = Number(settings?.cooldowns.appeal ?? 0);
  await i.reply({
    content: buildTicketFaqAnswer(department, faq, cooldown, isSpanish(i.locale)),
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

export async function handleTicketButton(i: ButtonInteraction) {
  if (!i.guild) return;

  const parts = i.customId.split(':');
  const action = parts[1];
  if (action === 'open') {
    const department = parts[2] as TicketDepartmentKey;
    const definition = ticketDepartments.find((item) => item.key === department);
    if (!definition) {
      await i.reply({
        content: isSpanish(i.locale)
          ? 'Este departamento no existe.'
          : 'This department does not exist.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const modal = new ModalBuilder()
      .setCustomId('tickets:form:' + department)
      .setTitle(isSpanish(i.locale) ? 'Nueva solicitud' : 'New ticket');
    const subject = new TextInputBuilder()
      .setCustomId('subject')
      .setLabel(isSpanish(i.locale) ? 'Asunto' : 'Subject')
      .setStyle(TextInputStyle.Short)
      .setMaxLength(100)
      .setRequired(true);
    const details = new TextInputBuilder()
      .setCustomId('details')
      .setLabel(isSpanish(i.locale) ? 'Describe el caso' : 'Describe your case')
      .setStyle(TextInputStyle.Paragraph)
      .setMaxLength(1500)
      .setRequired(true);
    modal.addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(subject),
      new ActionRowBuilder<TextInputBuilder>().addComponents(details),
    );
    await i.showModal(modal);
    return;
  }

  const id = Number(parts[2]);
  if (!Number.isSafeInteger(id) || id <= 0) {
    await i.reply({ content: 'Invalid ticket reference.', flags: MessageFlags.Ephemeral });
    return;
  }

  const ticket = await getTicketCase(id);
  if (!ticket || ticket.guild_id !== i.guild.id || !ticket.thread_id) {
    await i.reply({
      content: isSpanish(i.locale) ? 'No se encuentra este caso.' : 'Ticket not found.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const settings = await getTicketSettings(i.guild.id);
  if (!(await isTicketStaff(i.guild, i.user.id, settings.staff_role_ids))) {
    await i.reply({
      content: isSpanish(i.locale)
        ? 'Solo el equipo de soporte puede usar estos controles.'
        : 'Only ticket staff can use these controls.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (!['open', 'claimed'].includes(ticket.status)) {
    await i.reply({
      content: isSpanish(i.locale)
        ? 'Este caso ya está cerrado o decidido.'
        : 'This ticket is already closed or decided.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (action === 'approve' || action === 'deny') {
    const modal = new ModalBuilder()
      .setCustomId('tickets:decision:' + action + ':' + id)
      .setTitle(
        action === 'approve'
          ? isSpanish(i.locale)
            ? 'Aprobar caso'
            : 'Approve ticket'
          : isSpanish(i.locale)
            ? 'Denegar caso'
            : 'Deny ticket',
      );
    const reason = new TextInputBuilder()
      .setCustomId('reason')
      .setLabel(isSpanish(i.locale) ? 'Motivo' : 'Reason')
      .setStyle(TextInputStyle.Paragraph)
      .setMaxLength(1000)
      .setRequired(true);
    modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(reason));
    await i.showModal(modal);
    return;
  }

  if (action === 'claim') {
    if (ticket.assigned_staff_id && ticket.assigned_staff_id !== i.user.id) {
      await i.reply({
        content: isSpanish(i.locale)
          ? 'Este caso ya lo ha reclamado otro miembro del equipo.'
          : 'Another staff member has already claimed this ticket.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (ticket.assigned_staff_id) {
      await updateTicketCase(id, { status: 'claimed' });
    } else if (!(await claimTicketCase(id, i.user.id))) {
      await i.reply({
        content: isSpanish(i.locale)
          ? 'Otro miembro del equipo acaba de reclamar este caso.'
          : 'Another staff member just claimed this ticket.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const thread = await i.guild.channels.fetch(ticket.thread_id);
    if (thread?.isThread()) {
      const updated = {
        ...ticket,
        status: 'claimed' as const,
        assigned_staff_id: i.user.id,
      };
      await thread.send({
        embeds: [
          new EmbedBuilder()
            .setColor(0x5865f2)
            .setDescription(
              (isSpanish(i.locale) ? 'Caso reclamado por ' : 'Ticket claimed by ') +
                i.user.username +
                '.',
            ),
        ],
      });
      await i.message.edit({
        embeds: [buildTicketSummary(updated, isSpanish(i.locale))],
        components: buildTicketStaffControls(id, isSpanish(i.locale)),
      });
      await syncSocQueueTicket(i.guild, id);
    }
    await i.reply({
      content: isSpanish(i.locale) ? 'Has reclamado este caso.' : 'You claimed this ticket.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (action === 'close') {
    const thread = await i.guild.channels.fetch(ticket.thread_id);
    if (thread?.isThread()) {
      await thread.send({
        embeds: [
          new EmbedBuilder()
            .setColor(0x747f8d)
            .setDescription(
              isSpanish(i.locale)
                ? 'Caso cerrado por ' + i.user.username + '.'
                : 'Ticket closed by ' + i.user.username + '.',
            ),
        ],
      });
      await persistThreadTranscript(thread, id);
      await thread.setLocked(true);
      await thread.setArchived(true);
    }
    await updateTicketCase(id, { status: 'closed', closed_at: new Date().toISOString() });
    await syncSocQueueTicket(i.guild, id);
    await i.reply({
      content: isSpanish(i.locale)
        ? 'Caso cerrado. Transcript guardado.'
        : 'Ticket closed. Transcript saved.',
      flags: MessageFlags.Ephemeral,
    });
  }
}

export async function handleTicketModal(i: ModalSubmitInteraction) {
  if (!i.guild) return;

  const parts = i.customId.split(':');
  if (parts[1] === 'form') {
    const department = parts[2] as TicketDepartmentKey;
    const config = await getTicketDepartment(i.guild.id, department);
    if (!config) {
      await i.reply({
        content: isSpanish(i.locale)
          ? 'Este panel no está configurado.'
          : 'This panel is not configured.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (config.status === 'paused') {
      await i.reply({
        content: isSpanish(i.locale)
          ? 'Este departamento está PAUSADO y no acepta nuevas solicitudes.'
          : 'This department is PAUSED and is not accepting new requests.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const subject = i.fields.getTextInputValue('subject').trim();
    const details = i.fields.getTextInputValue('details').trim();
    if (!subject || !details) {
      await i.editReply(
        isSpanish(i.locale)
          ? 'Completa el asunto y la descripción.'
          : 'Please complete the subject and description.',
      );
      return;
    }

    const settings = await getTicketSettings(i.guild.id);
    const activeTicket = await getActiveTicketCase(i.guild.id, i.user.id, department);
    if (activeTicket) {
      await i.editReply(
        isSpanish(i.locale)
          ? 'Ya tienes un caso abierto o reclamado en este departamento. Espera a que el equipo lo cierre antes de abrir otro.'
          : 'You already have an open or claimed ticket in this department. Wait until staff closes it before opening another.',
      );
      return;
    }

    const cooldownSeconds = Number(settings.cooldowns[department] ?? 0);
    const lastClosed = await getLastClosedTicketCase(i.guild.id, i.user.id, department);
    const remaining = getTicketCooldownRemaining(lastClosed?.closed_at ?? null, cooldownSeconds);
    if (remaining > 0) {
      await i.editReply(
        isSpanish(i.locale)
          ? 'Debes esperar ' +
              remaining +
              ' s antes de volver a abrir un caso en este departamento.'
          : 'You must wait ' + remaining + ' s before opening another ticket in this department.',
      );
      return;
    }

    let ticket;
    try {
      ticket = await createTicketCase({
        guildId: i.guild.id,
        department,
        userId: i.user.id,
        username: i.user.username,
        subject,
        details,
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes('23505')) {
        await i.editReply(
          isSpanish(i.locale)
            ? 'Ya tienes un caso abierto o reclamado en este departamento.'
            : 'You already have an open or claimed ticket in this department.',
        );
        return;
      }
      throw error;
    }
    const parent = await i.guild.channels.fetch(config.panel_channel_id);
    if (!parent || parent.type !== ChannelType.GuildText) {
      await updateTicketCase(ticket.id, { status: 'error' });
      await i.editReply(
        isSpanish(i.locale)
          ? 'No se pudo abrir el hilo. Contacta con el equipo de soporte.'
          : 'The private thread could not be opened. Contact staff.',
      );
      return;
    }

    try {
      const thread = await parent.threads.create({
        name: ticket.case_number + ' · ' + subject.slice(0, 70),
        autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
        type: ChannelType.PrivateThread,
        invitable: false,
        reason: 'Hexguard security ticket ' + ticket.case_number,
      });
      await thread.members.add(i.user.id);

      const settings = await getTicketSettings(i.guild.id);
      const staffMembers = new Map<string, string>();
      for (const roleId of settings.staff_role_ids) {
        const role = i.guild.roles.cache.get(roleId);
        if (!role) continue;
        for (const member of role.members.values()) {
          if (member.id !== i.user.id) staffMembers.set(member.id, member.id);
          if (staffMembers.size >= 25) break;
        }
        if (staffMembers.size >= 25) break;
      }
      for (const memberId of staffMembers.values()) {
        await thread.members.add(memberId).catch(() => undefined);
      }

      await updateTicketCase(ticket.id, { thread_id: thread.id });
      await thread.send({
        content:
          '<@' +
          i.user.id +
          '> · ' +
          (isSpanish(i.locale) ? 'Tu solicitud se ha creado.' : 'Your ticket has been created.'),
        embeds: [buildTicketSummary(ticket, isSpanish(i.locale))],
        components: buildTicketStaffControls(ticket.id, isSpanish(i.locale)),
        allowedMentions: { users: [i.user.id] },
      });
      await publishSocQueueTicket(i.guild, ticket, isSpanish(i.locale));
      await i.editReply(
        (isSpanish(i.locale) ? 'Caso creado: ' : 'Ticket created: ') + ticket.case_number + '.',
      );
    } catch (error) {
      await updateTicketCase(ticket.id, { status: 'error' });
      console.error('Ticket thread creation failed:', error);
      await i.editReply(
        isSpanish(i.locale)
          ? 'No se pudo crear el hilo privado. El caso quedó marcado para revisión del administrador.'
          : 'The private thread could not be created. The case was flagged for administrator review.',
      );
    }
    return;
  }

  if (parts[1] === 'decision') {
    const decision = parts[2] as 'approve' | 'deny';
    const id = Number(parts[3]);
    const ticket = await getTicketCase(id);
    if (!ticket || ticket.guild_id !== i.guild.id || !ticket.thread_id) {
      await i.reply({
        content: isSpanish(i.locale) ? 'No se encuentra este caso.' : 'Ticket not found.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const settings = await getTicketSettings(i.guild.id);
    if (!(await isTicketStaff(i.guild, i.user.id, settings.staff_role_ids))) {
      await i.reply({
        content: isSpanish(i.locale)
          ? 'Solo el equipo de soporte puede decidir este caso.'
          : 'Only ticket staff can decide this ticket.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (!['open', 'claimed'].includes(ticket.status)) {
      await i.reply({
        content: isSpanish(i.locale)
          ? 'Este caso ya no admite decisiones.'
          : 'This ticket can no longer be decided.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const reason = i.fields.getTextInputValue('reason').trim();
    if (!reason) {
      await i.reply({
        content: isSpanish(i.locale) ? 'El motivo es obligatorio.' : 'A reason is required.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const status = decision === 'approve' ? 'approved' : 'denied';
    const closedAt = new Date().toISOString();
    const thread = await i.guild.channels.fetch(ticket.thread_id);
    if (thread?.isThread()) {
      await thread.send({
        embeds: [
          new EmbedBuilder()
            .setColor(decision === 'approve' ? 0x2ecc71 : 0xe74c3c)
            .setTitle(
              decision === 'approve'
                ? isSpanish(i.locale)
                  ? 'Caso aprobado'
                  : 'Ticket approved'
                : isSpanish(i.locale)
                  ? 'Caso denegado'
                  : 'Ticket denied',
            )
            .setDescription(
              '**' +
                (isSpanish(i.locale) ? 'Responsable' : 'Staff') +
                ':** ' +
                i.user.username +
                '\n**' +
                (isSpanish(i.locale) ? 'Motivo' : 'Reason') +
                ':** ' +
                reason,
            )
            .setTimestamp(),
        ],
      });
      await persistThreadTranscript(thread, id);
      await thread.setLocked(true);
      await thread.setArchived(true);
    }
    await updateTicketCase(id, {
      status,
      decision_reason: reason,
      closed_at: closedAt,
    });
    await syncSocQueueTicket(i.guild, id);

    let publicNoticeSent = false;
    if (settings.decisions_channel_id) {
      try {
        const target = await i.guild.channels.fetch(settings.decisions_channel_id);
        if (
          target &&
          (target.type === ChannelType.GuildText || target.type === ChannelType.GuildAnnouncement)
        ) {
          const requester = await i.guild.members.fetch(ticket.user_id).catch(() => null);
          const cooldownSeconds = Number(settings.cooldowns.appeal ?? 0);
          const nextAppealAt =
            ticket.department_key === 'appeal' && cooldownSeconds > 0
              ? new Date(Date.parse(closedAt) + cooldownSeconds * 1000).toISOString()
              : null;
          const notice = buildPublicTicketDecisionEmbed({
            caseNumber: ticket.case_number,
            requesterUsername: requester?.user.username ?? ticket.username,
            requesterMention: requester ? requester.toString() : ticket.username,
            reason,
            approved: decision === 'approve',
            nextAppealAt,
            appealApplicable: ticket.department_key === 'appeal',
            spanish: isSpanish(i.locale),
          });
          await target.send({ embeds: [notice], allowedMentions: { parse: [] } });
          publicNoticeSent = true;
        }
      } catch (error) {
        console.error('Public ticket decision notice failed:', error);
      }
    }
    await i.reply({
      content: isSpanish(i.locale)
        ? publicNoticeSent
          ? 'Decisión guardada y publicada. Transcript guardado.'
          : 'Decisión guardada. No se pudo publicar el aviso público.'
        : publicNoticeSent
          ? 'Decision saved and published. Transcript saved.'
          : 'Decision saved. The public notice could not be posted.',
      flags: MessageFlags.Ephemeral,
    });
  }
}
