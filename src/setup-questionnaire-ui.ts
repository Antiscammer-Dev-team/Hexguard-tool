import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  EmbedBuilder,
  StringSelectMenuBuilder,
  type ChatInputCommandInteraction,
  type MessageComponentInteraction,
} from 'discord.js';
import { buttonEmoji, emoji } from './emojis.js';
import { getSecurityPresetConfiguration } from './dashboard-api.js';
import { describeSecurityPresetChanges } from './security-presets.js';
import { buildQuickSetupEmbed, runQuickSetup } from './quick-setup.js';
import {
  NEEDS,
  NEED_LABELS,
  SERVER_SIZES,
  SERVER_TYPES,
  SIZE_LABELS,
  STRICTNESS,
  STRICTNESS_LABELS,
  TYPE_LABELS,
  buildQuestionnaireProfile,
  buildQuestionnaireTarget,
  buildQuestionnaireTodos,
  type Need,
  type QuestionnaireAnswers,
  type ServerSize,
  type ServerType,
  type Strictness,
} from './setup-questionnaire.js';

const TIMEOUT_MS = 180_000;

function menus(answers: QuestionnaireAnswers, locale: 'en' | 'es') {
  const pick = <K extends string>(
    id: string,
    placeholder: string,
    keys: readonly K[],
    labels: Record<K, { en: string; es: string }>,
    selected: K[],
    multi = false,
  ) => {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(id)
      .setPlaceholder(placeholder)
      .addOptions(
        keys.map((key) => ({
          label: (multi ? labels[key][locale] : `${placeholder}: ${labels[key][locale]}`).slice(
            0,
            100,
          ),
          value: key,
          default: selected.includes(key),
        })),
      );
    if (multi) menu.setMinValues(0).setMaxValues(keys.length);
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
  };
  const es = locale === 'es';
  return [
    pick('setupq:type', es ? 'Tipo de servidor' : 'Server type', SERVER_TYPES, TYPE_LABELS, [
      answers.type,
    ]),
    pick('setupq:size', es ? 'Tamaño' : 'Size', SERVER_SIZES, SIZE_LABELS, [answers.size]),
    pick('setupq:strict', es ? 'Rigor' : 'Strictness', STRICTNESS, STRICTNESS_LABELS, [
      answers.strictness,
    ]),
    pick(
      'setupq:needs',
      es ? 'Necesidades (opcional, varias)' : 'Needs (optional, pick any)',
      NEEDS,
      NEED_LABELS,
      answers.needs,
      true,
    ),
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('setupq:review')
        .setLabel(es ? 'Revisar' : 'Review')
        .setEmoji(buttonEmoji('audit'))
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('setupq:cancel')
        .setLabel(es ? 'Cancelar' : 'Cancel')
        .setEmoji(buttonEmoji('no'))
        .setStyle(ButtonStyle.Secondary),
    ),
  ];
}

export async function runSetupQuestionnaire(i: ChatInputCommandInteraction): Promise<void> {
  const guild = i.guild!;
  const locale: 'en' | 'es' = i.locale.toLowerCase().startsWith('es') ? 'es' : 'en';
  const es = locale === 'es';
  const answers: QuestionnaireAnswers = {
    type: 'community',
    size:
      guild.memberCount >= 10_000
        ? 'huge'
        : guild.memberCount >= 1_000
          ? 'large'
          : guild.memberCount >= 100
            ? 'medium'
            : 'small',
    strictness: 'balanced',
    needs: [],
  };
  const header = es
    ? '**Cuestionario de seguridad**\nElige las opciones y pulsa **Revisar**. Todavía no se cambia nada.'
    : '**Security questionnaire**\nPick your answers, then press **Review**. Nothing is changed yet.';
  const message = await i.editReply({
    content: header,
    embeds: [],
    components: menus(answers, locale),
  });
  const filter = (c: MessageComponentInteraction) => c.user.id === i.user.id;

  // Collect answers until Review/Cancel.
  for (;;) {
    const c = await message.awaitMessageComponent({ filter, time: TIMEOUT_MS }).catch(() => null);
    if (!c) {
      await i.editReply({
        content: es
          ? 'El cuestionario ha caducado. No se ha cambiado nada.'
          : 'The questionnaire expired. Nothing was changed.',
        components: [],
      });
      return;
    }
    if (c.componentType === ComponentType.StringSelect && c.isStringSelectMenu()) {
      const v = c.values;
      if (c.customId === 'setupq:type' && v[0]) answers.type = v[0] as ServerType;
      if (c.customId === 'setupq:size' && v[0]) answers.size = v[0] as ServerSize;
      if (c.customId === 'setupq:strict' && v[0]) answers.strictness = v[0] as Strictness;
      if (c.customId === 'setupq:needs') answers.needs = v as Need[];
      await c.update({ components: menus(answers, locale) });
      continue;
    }
    await c.deferUpdate();
    if (c.customId === 'setupq:cancel') {
      await i.editReply({
        content: es ? 'Cancelado. No se ha cambiado nada.' : 'Cancelled. Nothing was changed.',
        components: [],
      });
      return;
    }
    break;
  }

  // Preview.
  let current: Awaited<ReturnType<typeof getSecurityPresetConfiguration>>;
  try {
    current = await getSecurityPresetConfiguration(guild.id);
  } catch {
    await i.editReply({
      content: es
        ? 'No se pudo leer la configuración. No se ha cambiado nada.'
        : 'The security configuration could not be read. Nothing was changed.',
      components: [],
    });
    return;
  }
  const previewLog =
    current.snapshot.antiNuke.logChannelId ?? current.snapshot.raid.logChannelId ?? 'pending';
  const { target, profile } = buildQuestionnaireTarget(current.snapshot, previewLog, answers);
  const changes = describeSecurityPresetChanges(current.snapshot, target).filter(
    (change) => change.setting !== 'Alert log channel',
  );
  const extra: string[] = [];
  const b = current.snapshot.raid;
  if (target.raid.joinThreshold !== b.joinThreshold)
    extra.push('• Join-burst threshold: ' + b.joinThreshold + ' → ' + target.raid.joinThreshold);
  const ba = current.snapshot.antiNuke;
  if (target.antiNuke.channelDeleteThreshold !== ba.channelDeleteThreshold)
    extra.push(
      '• Anti-nuke thresholds (channel/role delete, ban-kick): ' +
        [ba.channelDeleteThreshold, ba.roleDeleteThreshold, ba.banKickThreshold].join('/') +
        ' → ' +
        [
          target.antiNuke.channelDeleteThreshold,
          target.antiNuke.roleDeleteThreshold,
          target.antiNuke.banKickThreshold,
        ].join('/'),
    );
  const todos = buildQuestionnaireTodos(answers, es);
  const embed = new EmbedBuilder()
    .setColor(0x3b82f6)
    .setTitle(emoji('shieldOk') + ' ' + (es ? 'Perfil: ' : 'Profile: ') + profile.name)
    .setDescription(
      (es
        ? 'Esto es lo que se aplicará. Nunca se rebaja un ajuste que ya sea más fuerte.\n\n'
        : 'This is what will be applied. Stronger settings you already have are never lowered.\n\n') +
        ([
          ...changes.map((c) => '• ' + c.setting + ': ' + c.before + ' → ' + c.after),
          ...extra,
        ].join('\n') ||
          (es
            ? 'Nada cambia: ya estás igual o más fuerte.'
            : 'Nothing changes: you are already at this level or stronger.')),
    )
    .addFields(
      {
        name: emoji('info') + ' ' + (es ? 'Respuestas' : 'Answers'),
        value: [
          TYPE_LABELS[answers.type][locale],
          SIZE_LABELS[answers.size][locale],
          STRICTNESS_LABELS[answers.strictness][locale],
          answers.needs.map((n) => NEED_LABELS[n][locale]).join(', ') ||
            (es ? 'Sin extras' : 'No extras'),
        ]
          .join(' · ')
          .slice(0, 1024),
      },
      {
        name: emoji('patch') + ' ' + (es ? 'Tareas manuales' : 'Manual to-dos'),
        value: todos
          .map((t) => '• ' + t)
          .join('\n')
          .slice(0, 1024),
      },
    );
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('setupq:apply')
      .setLabel(es ? 'Aplicar' : 'Apply')
      .setEmoji(buttonEmoji('ok'))
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('setupq:cancel')
      .setLabel(es ? 'Cancelar' : 'Cancel')
      .setEmoji(buttonEmoji('no'))
      .setStyle(ButtonStyle.Secondary),
  );
  const preview = await i.editReply({
    content: '',
    embeds: [embed],
    components: [row],
    allowedMentions: { parse: [] },
  });
  const choice = await preview
    .awaitMessageComponent({ filter, time: TIMEOUT_MS })
    .catch(() => null);
  if (!choice || choice.customId !== 'setupq:apply') {
    if (choice) await choice.deferUpdate();
    await i.editReply({
      content: es ? 'No se ha aplicado ningún cambio.' : 'No changes were applied.',
      embeds: [],
      components: [],
    });
    return;
  }
  await choice.deferUpdate();
  await i.editReply({ content: es ? 'Aplicando…' : 'Applying…', embeds: [], components: [] });
  const result = await runQuickSetup(
    guild,
    { id: i.user.id, username: i.user.username },
    locale,
    (before, logChannelId) => buildQuestionnaireTarget(before, logChannelId, answers),
  );
  if (!result.ok) {
    await i.editReply({ content: result.error.slice(0, 2000), embeds: [], components: [] });
    return;
  }
  const done = buildQuickSetupEmbed(result, locale).addFields({
    name: emoji('patch') + ' ' + (es ? 'Tareas manuales' : 'Manual to-dos'),
    value: todos
      .map((t) => '• ' + t)
      .join('\n')
      .slice(0, 1024),
  });
  done.setTitle(done.data.title + ' · ' + buildQuestionnaireProfile(answers).name);
  await i.editReply({
    content: '',
    embeds: [done],
    components: [],
    allowedMentions: { parse: [] },
  });
}
