import { getCounterBaselineSuggestions } from './counter-baselines.js';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  type ChatInputCommandInteraction,
  type MessageComponentInteraction,
} from 'discord.js';
import { applySecurityPresetFromWizard, getSecurityPresetConfiguration } from './dashboard-api.js';
import {
  buildSecurityPresetSnapshot,
  describeSecurityPresetChanges,
  getSecurityPresetRequirementErrors,
  type SecurityPresetName,
} from './security-presets.js';
import { buttonEmoji } from './emojis.js';
import { buildQuickSetupEmbed, runQuickSetup } from './quick-setup.js';
import { runSetupQuestionnaire } from './setup-questionnaire-ui.js';
import { replyWarn } from './reply.js';
import { fullInviteHint } from './invite-permissions.js';

const WIZARD_TIMEOUT_MS = 120_000;

const PRESET_LABELS = {
  watch: { en: 'Watch', es: 'Vigilar' },
  protect: { en: 'Protect', es: 'Proteger' },
  bunker: { en: 'Bunker', es: 'Búnker' },
} as const;

export function buildSetupInviteHint(manageServer: boolean, spanish: boolean): string {
  return manageServer ? '' : '\n\n' + fullInviteHint(spanish).trim();
}

export async function handleSetupWizard(i: ChatInputCommandInteraction): Promise<void> {
  const guild = i.guild;
  if (!guild || !i.inGuild()) {
    await replyWarn(i, {
      en: 'Run /setup in a server where Hexguard is installed.',
      es: 'Ejecuta /setup en un servidor donde Hexguard esté instalado.',
    });
    return;
  }
  const spanish = i.locale.toLowerCase().startsWith('es');
  if (i.options.getBoolean('quick')) {
    await replyQuickSetup(i);
    return;
  }
  const channels = guild.channels.cache
    .filter(
      (channel) =>
        channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement,
    )
    .sort((a, b) => a.name.localeCompare(b.name))
    .first(25);
  if (!channels.length) {
    await i.editReply(
      spanish
        ? 'No hay canales de texto disponibles para los registros de seguridad.'
        : 'There are no text channels available for security logs.',
    );
    return;
  }

  const filter = (component: MessageComponentInteraction) => component.user.id === i.user.id;
  const channelMenu = new StringSelectMenuBuilder()
    .setCustomId('setup:channel')
    .setPlaceholder(spanish ? 'Elige el canal de registro' : 'Choose the log channel')
    .addOptions(
      channels.map((channel) => ({
        label: channel.name.slice(0, 100),
        value: channel.id,
      })),
    );
  const quickRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('setup:quick')
      .setLabel(spanish ? 'Configuración rápida (recomendada)' : 'Quick setup (recommended)')
      .setEmoji(buttonEmoji('shieldOk'))
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('setup:tailored')
      .setLabel(spanish ? 'Cuestionario (a medida)' : 'Questionnaire (tailored)')
      .setEmoji(buttonEmoji('think'))
      .setStyle(ButtonStyle.Primary),
  );
  let message = await i.editReply({
    content: spanish
      ? '**Configuración de seguridad · Paso 1/3**\nElige el canal donde Hexguard enviará las alertas de Anti-nuke y Raid.\nO pulsa **Configuración rápida**: crea un #hex-logs privado y activa la protección recomendada en un clic.\nO pulsa **Cuestionario**: responde 4 preguntas rápidas y recibe protección a medida.'
      : '**Security setup · Step 1/3**\nChoose the channel where Hexguard will send Anti-nuke and Raid alerts.\nOr press **Quick setup**: it creates a private #hex-logs and turns on the recommended protection in one click.\nOr press **Questionnaire**: answer 4 quick questions and get protection tailored to your server.',
    components: [
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(channelMenu),
      quickRow,
    ],
  });

  const channelChoice = await message
    .awaitMessageComponent({ filter, time: WIZARD_TIMEOUT_MS })
    .catch(() => null);
  if (channelChoice?.isButton() && channelChoice.customId === 'setup:quick') {
    await channelChoice.deferUpdate();
    await replyQuickSetup(i);
    return;
  }
  if (channelChoice?.isButton() && channelChoice.customId === 'setup:tailored') {
    await channelChoice.deferUpdate();
    await runSetupQuestionnaire(i);
    return;
  }
  if (!channelChoice || !channelChoice.isStringSelectMenu()) {
    await i.editReply({
      content: spanish
        ? 'El asistente ha caducado. No se ha aplicado ningún cambio.'
        : 'The setup wizard expired. No changes were applied.',
      components: [],
    });
    return;
  }
  const logChannelId = channelChoice.values[0];
  await channelChoice.deferUpdate();

  const presetMenu = new StringSelectMenuBuilder()
    .setCustomId('setup:preset')
    .setPlaceholder(spanish ? 'Elige un modo de protección' : 'Choose a security preset')
    .addOptions(
      {
        label: PRESET_LABELS.watch[spanish ? 'es' : 'en'],
        value: 'watch',
        description: spanish
          ? 'Supervisión y alertas, sin acciones automáticas.'
          : 'Monitoring and alerts; no automatic actions.',
      },
      {
        label: PRESET_LABELS.protect[spanish ? 'es' : 'en'],
        value: 'protect',
        description: spanish
          ? 'Retirada reversible de roles, sin dry-run.'
          : 'Reversible role removal, with dry-run off.',
      },
      {
        label: PRESET_LABELS.bunker[spanish ? 'es' : 'en'],
        value: 'bunker',
        description: spanish
          ? 'Cuarentena y bloqueo anti-raid reversible.'
          : 'Quarantine and reversible raid lockdown.',
      },
    );
  message = await i.editReply({
    content: spanish
      ? '**Configuración de seguridad · Paso 2/3**\nCanal elegido: <#' +
        logChannelId +
        '>\nElige el nivel de protección. Todavía no se ha cambiado ningún ajuste.'
      : '**Security setup · Step 2/3**\nSelected channel: <#' +
        logChannelId +
        '>\nChoose the protection level. No settings have been changed.',
    components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(presetMenu)],
  });
  const presetChoice = await message
    .awaitMessageComponent({ filter, time: WIZARD_TIMEOUT_MS })
    .catch(() => null);
  if (!presetChoice || !presetChoice.isStringSelectMenu()) {
    await i.editReply({
      content: spanish
        ? 'El asistente ha caducado. No se ha aplicado ningún cambio.'
        : 'The setup wizard expired. No changes were applied.',
      components: [],
    });
    return;
  }
  const preset = presetChoice.values[0] as SecurityPresetName;
  await presetChoice.deferUpdate();

  let quarantineRoleId: string | null = null;
  if (preset === 'bunker') {
    const bot = guild.members.me;
    const roles = guild.roles.cache
      .filter(
        (role) =>
          role.id !== guild.id &&
          !role.managed &&
          Boolean(bot && bot.roles.highest.comparePositionTo(role) > 0),
      )
      .sort((a, b) => b.position - a.position)
      .first(25);
    if (!roles.length) {
      await i.editReply({
        content: spanish
          ? 'No hay roles de cuarentena válidos por debajo del rol de Hexguard. Ajusta la jerarquía y vuelve a ejecutar /setup. No se ha aplicado ningún cambio.'
          : 'There are no valid quarantine roles below Hexguard. Adjust the role hierarchy and run /setup again. No changes were applied.',
        components: [],
      });
      return;
    }
    const roleMenu = new StringSelectMenuBuilder()
      .setCustomId('setup:quarantine-role')
      .setPlaceholder(spanish ? 'Elige el rol de cuarentena' : 'Choose the quarantine role')
      .addOptions(roles.map((role) => ({ label: role.name.slice(0, 100), value: role.id })));
    message = await i.editReply({
      content: spanish
        ? '**Configuración de seguridad · Paso 3/3**\nElige un rol de cuarentena. Debe estar por debajo del rol más alto de Hexguard.'
        : '**Security setup · Step 3/3**\nChoose a quarantine role. It must be below Hexguard’s highest role.',
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(roleMenu)],
    });
    const roleChoice = await message
      .awaitMessageComponent({ filter, time: WIZARD_TIMEOUT_MS })
      .catch(() => null);
    if (!roleChoice || !roleChoice.isStringSelectMenu()) {
      await i.editReply({
        content: spanish
          ? 'El asistente ha caducado. No se ha aplicado ningún cambio.'
          : 'The setup wizard expired. No changes were applied.',
        components: [],
      });
      return;
    }
    quarantineRoleId = roleChoice.values[0] ?? null;
    await roleChoice.deferUpdate();
  }

  let before: Awaited<ReturnType<typeof getSecurityPresetConfiguration>>['snapshot'];
  let beforeState: Awaited<ReturnType<typeof getSecurityPresetConfiguration>>['state'];
  try {
    const current = await getSecurityPresetConfiguration(guild.id);
    before = current.snapshot;
    beforeState = current.state;
  } catch {
    await i.editReply({
      content: spanish
        ? 'No se pudo leer la configuración de seguridad. Comprueba que quien aloja el bot haya aplicado las migraciones SQL necesarias. No se ha cambiado nada.'
        : 'The security configuration could not be read. Check that the bot host has applied the required SQL migrations. Nothing was changed.',
      components: [],
    });
    return;
  }

  const target = buildSecurityPresetSnapshot(before, preset, {
    logChannelId,
    quarantineRoleId,
  });
  const missing = getSecurityPresetRequirementErrors(guild, target);
  if (missing.length) {
    await i.editReply({
      content:
        (spanish
          ? '**Faltan permisos o requisitos:**\n'
          : '**Missing permissions or requirements:**\n') +
        missing.map((item) => '• ' + item).join('\n') +
        (spanish
          ? '\n\nNo se ha aplicado ningún cambio. Corrige los requisitos y vuelve a ejecutar /setup.'
          : '\n\nNo changes were applied. Fix these requirements and run /setup again.'),
      components: [],
    });
    return;
  }

  const changes = describeSecurityPresetChanges(before, target);
  const baselineSuggestions = await getCounterBaselineSuggestions(
    guild.id,
    before.antiNuke.windowSeconds,
  );
  const baselineLabels = {
    'channel-delete': spanish ? 'Eliminación de canales' : 'Channel deletions',
    'channel-create': spanish ? 'Creación de canales' : 'Channel creations',
    'role-delete': spanish ? 'Eliminación de roles' : 'Role deletions',
    'role-create': spanish ? 'Creación de roles' : 'Role creations',
    'ban-kick': spanish ? 'Baneos / expulsiones' : 'Bans / kicks',
  } as const;
  const baselineSummary = baselineSuggestions.length
    ? '\n\n' +
      (spanish
        ? '**Sugerencias de umbral · referencia móvil de 30 días (no aplicadas):**\n'
        : '**Threshold suggestions · 30-day rolling baseline (not applied):**\n') +
      baselineSuggestions
        .map(
          (item) =>
            '• ' +
            baselineLabels[item.eventKind] +
            ': ' +
            item.suggestedThreshold +
            (spanish ? ' (media de ' : ' (average ') +
            item.averageEventsPerMinute +
            (spanish ? ' eventos/minuto; ' : ' events/minute; ') +
            item.sampleBuckets +
            (spanish ? ' intervalos activos)' : ' active-minute buckets)'),
        )
        .join('\n') +
      (spanish
        ? '\nEstas cifras son orientativas; no se modifica ningún umbral automáticamente.'
        : '\nThese values are advisory; no threshold is changed automatically.')
    : spanish
      ? '\n\nAún no hay suficientes datos de actividad para sugerir umbrales. ' +
        'No se cambiará ningún umbral automáticamente.'
      : '\n\nThere is not enough activity history to suggest thresholds yet. ' +
        'No threshold will be changed automatically.';
  const presetLabel = PRESET_LABELS[preset][spanish ? 'es' : 'en'];
  const bot = guild.members.me ?? (await guild.members.fetchMe());
  const inviteHint = buildSetupInviteHint(
    bot.permissions.has(PermissionFlagsBits.ManageGuild),
    spanish,
  );
  const summary =
    (spanish
      ? '**Revisión final · Nada se ha aplicado todavía**\n'
      : '**Final review · Nothing has been applied yet**\n') +
    (spanish ? 'Canal: ' : 'Log channel: ') +
    '<#' +
    logChannelId +
    '>\n' +
    (spanish ? 'Modo: ' : 'Preset: ') +
    presetLabel +
    (quarantineRoleId
      ? '\n' +
        (spanish ? 'Rol de cuarentena: ' : 'Quarantine role: ') +
        '<@&' +
        quarantineRoleId +
        '>'
      : '') +
    '\n\n' +
    (changes.length
      ? changes
          .map((change) => '• ' + change.setting + ': ' + change.before + ' → ' + change.after)
          .join('\n')
      : spanish
        ? 'No hay diferencias de configuración.'
        : 'There are no configuration differences.') +
    baselineSummary +
    (spanish
      ? '\n\nConfirma expresamente para aplicar estos ajustes.'
      : '\n\nExplicitly confirm to apply these settings.') +
    inviteHint;
  const confirmRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('setup:confirm')
      .setLabel(spanish ? 'Confirmar y aplicar' : 'Confirm and apply')
      .setEmoji(buttonEmoji('ok'))
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('setup:cancel')
      .setLabel(spanish ? 'Cancelar' : 'Cancel')
      .setEmoji(buttonEmoji('no'))
      .setStyle(ButtonStyle.Secondary),
  );
  message = await i.editReply({ content: summary, components: [confirmRow] });
  const finalChoice = await message
    .awaitMessageComponent({ filter, time: WIZARD_TIMEOUT_MS })
    .catch(() => null);
  if (!finalChoice || !finalChoice.isButton()) {
    await i.editReply({
      content: spanish
        ? 'El asistente ha caducado. No se ha aplicado ningún cambio.'
        : 'The setup wizard expired. No changes were applied.',
      components: [],
    });
    return;
  }
  await finalChoice.deferUpdate();
  if (finalChoice.customId === 'setup:cancel') {
    await i.editReply({
      content: spanish
        ? 'Configuración cancelada. No se ha aplicado ningún cambio.'
        : 'Setup cancelled. No changes were applied.',
      components: [],
    });
    return;
  }
  try {
    await applySecurityPresetFromWizard(
      guild,
      guild.id,
      { id: i.user.id, username: i.user.username },
      preset,
      before,
      beforeState,
      target,
    );
    await i.editReply({
      content: spanish
        ? 'Configuración aplicada correctamente.'
        : 'Security setup applied successfully.',
      components: [],
    });
  } catch (error) {
    await i.editReply({
      content:
        (spanish ? 'No se ha aplicado la configuración: ' : 'The configuration was not applied: ') +
        (error instanceof Error ? error.message : 'Unexpected error'),
      components: [],
    });
  }
}

async function replyQuickSetup(i: ChatInputCommandInteraction): Promise<void> {
  const guild = i.guild!;
  const locale = i.locale.toLowerCase().startsWith('es') ? 'es' : 'en';
  await i.editReply({
    content:
      locale === 'es'
        ? 'Aplicando la configuración recomendada…'
        : 'Applying the recommended setup…',
    components: [],
  });
  const result = await runQuickSetup(guild, { id: i.user.id, username: i.user.username }, locale);
  if (!result.ok) {
    await i.editReply({ content: result.error.slice(0, 2000), embeds: [], components: [] });
    return;
  }
  await i.editReply({
    content: '',
    embeds: [buildQuickSetupEmbed(result, locale)],
    components: [],
    allowedMentions: { parse: [] },
  });
}
