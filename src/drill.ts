import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  Events,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type Guild,
  type TextChannel,
} from 'discord.js';
import { disableAllButtons } from './button-utils.js';
import { getAntiNukeSettings } from './dashboard-api.js';
import { buildPostMortem } from './postmortem.js';
import { raidLogChannelId } from './raid-runtime.js';
import { replyError } from './reply.js';
import { formatCommandCooldownMessage } from './raid.js';

/**
 * /drill: a safe live fire-drill. Hexguard creates a hidden disposable channel, "nukes" it itself
 * on behalf of a synthetic attacker (no real member is ever touched), re-creates it like a
 * rollback, DMs the owner the real Yes/No/Undo prompt marked [DRILL], posts the incident report
 * with the ID receipt and deletes the test channel on its own.
 */
export const DRILL_CHANNEL_NAME = 'hexguard-drill';
export const DRILL_TOPIC_PREFIX = '[DRILL]';
export const DRILL_COOLDOWN_MS = 10 * 60_000;
export const DRILL_CLEANUP_MS = 5 * 60_000;
export const DRILL_SYNTHETIC_ACTOR = 'Drill attacker (synthetic, not a real member)';

const lastDrill = new Map<string, number>();
const drillCooldownKey = (guildId: string, userId: string) => guildId + ':' + userId;
const running = new Set<string>();
const pendingDrills = new Set<string>();
const active = new Map<string, { channelId: string; timer: ReturnType<typeof setTimeout> }>();

export function drillCooldownLeft(guildId: string, userId: string, now = Date.now()) {
  const last = lastDrill.get(drillCooldownKey(guildId, userId));
  return last === undefined ? 0 : Math.max(0, last + DRILL_COOLDOWN_MS - now);
}

function pruneDrillCooldowns(now = Date.now()) {
  for (const [key, last] of lastDrill) if (now - last > 60 * 60 * 1000) lastDrill.delete(key);
}

export function markDrillCompleted(guildId: string, userId: string, now = Date.now()) {
  pruneDrillCooldowns(now);
  lastDrill.set(drillCooldownKey(guildId, userId), now);
}

export function isDrillChannel(channel: { name: string; topic?: string | null }) {
  return (
    channel.name.startsWith(DRILL_CHANNEL_NAME) &&
    typeof channel.topic === 'string' &&
    channel.topic.startsWith(DRILL_TOPIC_PREFIX)
  );
}

export function drillConfirmationButtons(
  guildId: string,
  interactionId: string,
  es: boolean,
  disabled = false,
) {
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('drill-confirm:' + guildId + ':' + interactionId + ':confirm')
      .setLabel(es ? 'Confirmar simulacro' : 'Confirm drill')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('drill-confirm:' + guildId + ':' + interactionId + ':cancel')
      .setLabel(es ? 'Cancelar' : 'Cancel')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(disabled),
  );
  return row;
}

export function drillButtons(guildId: string, drillId: string, es: boolean) {
  const id = (action: string) => 'drill:' + action + ':' + guildId + ':' + drillId;
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(id('yes'))
      .setLabel(es ? '[DRILL] Sí, era un ataque' : '[DRILL] Yes, it was an attack')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(id('no'))
      .setLabel(es ? '[DRILL] No, falsa alarma' : '[DRILL] No, false alarm')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(id('undo'))
      .setLabel(es ? '[DRILL] Deshacer' : '[DRILL] Undo')
      .setStyle(ButtonStyle.Secondary),
  );
}

async function cleanup(guild: Guild) {
  const entry = active.get(guild.id);
  if (!entry) return false;
  clearTimeout(entry.timer);
  active.delete(guild.id);
  const channel = await guild.channels.fetch(entry.channelId).catch(() => null);
  if (channel && 'topic' in channel && isDrillChannel(channel)) {
    await channel.delete('Hexguard drill cleanup').catch(() => undefined);
    return true;
  }
  return false;
}

async function logTarget(guild: Guild) {
  const anti = await getAntiNukeSettings(guild.id).catch(() => null);
  const id = anti?.logChannelId ?? (await raidLogChannelId(guild).catch(() => null));
  const channel = id ? await guild.channels.fetch(id).catch(() => null) : null;
  return channel && channel.isTextBased() && 'send' in channel ? channel : null;
}

export async function handleDrillCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'drill') return false;
  const guild = i.guild;
  const es = i.locale.toLowerCase().startsWith('es');
  pruneDrillCooldowns();
  if (!guild) return true;
  if (i.user.id !== guild.ownerId) {
    await replyError(i, {
      en: 'Only the server owner can run a drill (the prompt goes to the owner by DM).',
      es: 'Solo el dueño del servidor puede lanzar un simulacro (el aviso llega al dueño por DM).',
    });
    return true;
  }
  const left = drillCooldownLeft(guild.id, i.user.id);
  if (running.has(guild.id) || active.has(guild.id)) {
    await replyError(i, { en: 'A drill is already running.', es: 'Ya hay un drill en curso.' });
    return true;
  }
  if (left > 0) {
    await replyError(i, {
      en: formatCommandCooldownMessage(Math.ceil((Date.now() + left) / 1000), false),
      es: formatCommandCooldownMessage(Math.ceil((Date.now() + left) / 1000), true),
    });
    return true;
  }
  const me = guild.members.me ?? (await guild.members.fetchMe());
  if (!me.permissions.has(PermissionFlagsBits.ManageChannels)) {
    await replyError(i, {
      en: 'Hexguard needs Manage Channels to create the disposable test channel.',
      es: 'Hexguard necesita Gestionar canales para crear el canal de prueba.',
    });
    return true;
  }
  if (pendingDrills.has(guild.id)) {
    await replyError(i, {
      en: 'A drill confirmation is already pending.',
      es: 'Ya hay una confirmación de simulacro pendiente.',
    });
    return true;
  }
  pendingDrills.add(guild.id);
  try {
    const message = await i.editReply({
      content: es
        ? '[DRILL] Vas a crear, borrar y recrear un canal temporal de prueba. Ningún miembro ni canal real será afectado. El canal temporal se eliminará automáticamente. ¿Quieres continuar?'
        : '[DRILL] This will create, delete and re-create a temporary test channel. No real member or existing channel will be affected. The temporary channel is deleted automatically. Continue?',
      components: [drillConfirmationButtons(guild.id, i.id, es)],
    });
    const collector = message.createMessageComponentCollector({ time: 60_000 });
    collector.on('collect', async (button) => {
      if (button.user.id !== guild!.ownerId) {
        await button.reply({
          content: es
            ? 'Solo el dueño puede confirmar el simulacro.'
            : 'Only the server owner can confirm the drill.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (button.customId.endsWith(':cancel')) {
        pendingDrills.delete(guild!.id);
        await button.update({
          content: es
            ? '[DRILL] Simulacro cancelado. No se ha creado ni modificado ningún canal.'
            : '[DRILL] Drill cancelled. No channel was created or changed.',
          components: [],
        });
        collector.stop('cancelled');
        return;
      }
      if (!button.customId.endsWith(':confirm')) return;
      pendingDrills.delete(guild!.id);
      const remaining = drillCooldownLeft(guild!.id, i.user.id);
      if (running.has(guild!.id) || active.has(guild!.id) || remaining > 0) {
        await button.update({
          content:
            remaining > 0
              ? es
                ? 'El tiempo de espera del simulacro sigue activo.'
                : 'The drill cooldown is still active.'
              : es
                ? 'Ya hay un simulacro en curso.'
                : 'A drill is already running.',
          components: [],
        });
        collector.stop('unavailable');
        return;
      }
      await button.deferUpdate();
      collector.stop('confirmed');
      await executeDrill(i, guild!, es, me);
    });
    collector.on('end', (_collected, reason) => {
      pendingDrills.delete(guild!.id);
      if (reason === 'time') {
        void message
          .edit({
            content: es
              ? '[DRILL] La confirmación ha caducado. No se ha modificado ningún canal.'
              : '[DRILL] Confirmation expired. No channel was changed.',
            components: [drillConfirmationButtons(guild!.id, i.id, es, true)],
          })
          .catch(() => undefined);
      }
    });
    return true;
  } catch (error) {
    pendingDrills.delete(guild.id);
    throw error;
  }
}

export async function handleDrillButton(i: ButtonInteraction) {
  const [, action, guildId] = i.customId.split(':');
  const es = i.locale.toLowerCase().startsWith('es');
  const guild = i.client.guilds.cache.get(guildId ?? '');
  if (!guild || i.user.id !== guild.ownerId) {
    await i.reply({
      content: es ? '[DRILL] Solo el dueño puede responder.' : '[DRILL] Only the owner can answer.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  let text: string;
  if (action === 'undo') {
    const removed = await cleanup(guild);
    text = es
      ? '[DRILL] En un incidente real, Deshacer revierte la restauración y libera la contención. En este simulacro, el canal de prueba ya se ha borrado' +
        (removed ? '.' : ' (ya no existía).')
      : '[DRILL] In a real incident, Undo reverses the rollback and releases containment. In this drill, the test channel has already been deleted' +
        (removed ? '.' : ' (it was already gone).');
  } else if (action === 'yes') {
    text = es
      ? '[DRILL] En un incidente real, Sí confirma el caso y mantiene al atacante contenido.'
      : '[DRILL] In a real incident, Yes confirms the case and keeps the attacker contained.';
  } else {
    text = es
      ? '[DRILL] En un incidente real, No libera al miembro contenido y marca el caso como falsa alarma.'
      : '[DRILL] In a real incident, No releases the contained member and marks the case as a false alarm.';
  }
  // Answer once: the DM's Yes/No/Undo buttons are disabled after the first press.
  await i.update({ components: disableAllButtons(i.message.components) });
  await i.followUp({ content: text });
}

/** After a restart, delete any drill channel left behind. */
export function registerDrillCleanup(client: Client) {
  client.once(Events.ClientReady, (ready) => {
    for (const guild of ready.guilds.cache.values()) {
      for (const channel of guild.channels.cache.values()) {
        if (
          channel.type === ChannelType.GuildText &&
          isDrillChannel(channel) &&
          Date.now() - channel.createdTimestamp > DRILL_CLEANUP_MS
        )
          void channel.delete('Hexguard drill cleanup after restart').catch(() => undefined);
      }
    }
  });
}

async function executeDrill(
  i: ChatInputCommandInteraction,
  guild: Guild,
  es: boolean,
  me: NonNullable<Guild['members']['me']>,
) {
  running.add(guild.id);
  const drillId = Date.now().toString(36);
  try {
    // 1) Disposable channel, hidden from members.
    const topic =
      DRILL_TOPIC_PREFIX + ' Disposable channel for a Hexguard fire-drill. Deleted automatically.';
    const original = (await guild.channels.create({
      name: DRILL_CHANNEL_NAME,
      type: ChannelType.GuildText,
      topic,
      reason: '[DRILL] Hexguard fire-drill',
      permissionOverwrites: [
        { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        {
          id: me.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ManageChannels,
          ],
        },
      ],
    })) as TextChannel;
    const oldId = original.id;
    // 2) The synthetic "nuke": Hexguard deletes its own test channel. Self-actions never count
    // against Anti-nuke, and no member, role or real channel is involved.
    const damageAt = Date.now();
    await original.delete('[DRILL] simulated nuke on a synthetic target');
    const detectedAt = Date.now();
    // 3) Containment is simulated: the attacker is synthetic.
    const containedAt = Date.now();
    // 4) Rollback: re-create the channel exactly as it was (new ID, like a real restore).
    const rollbackStartedAt = Date.now();
    const restored = (await guild.channels.create({
      name: DRILL_CHANNEL_NAME,
      type: ChannelType.GuildText,
      topic,
      reason: '[DRILL] Hexguard rollback',
      permissionOverwrites: original.permissionOverwrites.cache.map((o) => ({
        id: o.id,
        allow: o.allow.bitfield,
        deny: o.deny.bitfield,
        type: o.type,
      })),
    })) as TextChannel;
    const completedAt = Date.now();
    const timer = setTimeout(() => void cleanup(guild), DRILL_CLEANUP_MS);
    timer.unref?.();
    active.set(guild.id, { channelId: restored.id, timer });
    await restored
      .send(
        es
          ? '[DRILL] El simulacro borró y recreó este canal. Se eliminará automáticamente en 5 minutos.'
          : '[DRILL] This channel was deleted and re-created by the drill. It will be deleted automatically in 5 minutes.',
      )
      .catch(() => undefined);

    const locale = guild.preferredLocale?.toLowerCase().startsWith('es') ? 'es' : 'en';
    const report = buildPostMortem({
      locale,
      drill: true,
      actorLabel: DRILL_SYNTHETIC_ACTOR,
      trigger: locale === 'es' ? 'borrado de canal (simulado)' : 'channel deletion (simulated)',
      detectedAt,
      containedAt,
      containSummary:
        locale === 'es'
          ? 'atacante sintético en cuarentena (simulado, ningún miembro real)'
          : 'synthetic attacker quarantined (simulated, no real member)',
      rollbackStartedAt,
      completedAt,
      auditEntries: [{ action: 12, createdTimestamp: damageAt }],
      cleanup: null,
      restoration: { channelsCreated: 1, channelIdMap: { [oldId]: restored.id } },
      names: { [oldId]: DRILL_CHANNEL_NAME },
      failures: [],
    });
    const log = await logTarget(guild);
    if (log)
      await log
        .send({
          content: report.summary,
          files: [
            {
              attachment: Buffer.from(report.text, 'utf8'),
              name: 'hexguard-drill-' + drillId + '.txt',
            },
          ],
          allowedMentions: { parse: [] },
        })
        .catch(() => undefined);
    // 5) The real owner DM, clearly marked as a drill.
    const owner = await guild.fetchOwner().catch(() => null);
    const embed = new EmbedBuilder()
      .setColor(0x3498db)
      .setTitle(es ? '[DRILL] Hexguard · Simulacro de nuke' : '[DRILL] Hexguard · Nuke drill')
      .setDescription(
        (es
          ? 'Esto es un simulacro en **' +
            guild.name +
            '**. Así será el aviso real: elige Sí, No o Deshacer.\n'
          : 'This is a drill in **' +
            guild.name +
            '**. This is what the real alert will look like: choose Yes, No or Undo.\n') +
          (es ? 'Contención en: ' : 'Contained in: ') +
          ((containedAt - damageAt) / 1000).toFixed(1) +
          ' s · ' +
          (es ? 'restauración: ' : 'rollback: ') +
          ((completedAt - rollbackStartedAt) / 1000).toFixed(1) +
          ' s\n' +
          (es ? 'Mapa de IDs: `' : 'ID mapping: `') +
          oldId +
          '` → `' +
          restored.id +
          '`',
      )
      .setTimestamp();
    const dmOk = owner
      ? await owner
          .send({ embeds: [embed], components: [drillButtons(guild.id, drillId, es)] })
          .then(() => true)
          .catch(() => false)
      : false;
    await i.editReply(
      (es ? '[DRILL] Simulacro hecho en ' : '[DRILL] Drill done in ') +
        ((completedAt - damageAt) / 1000).toFixed(1) +
        ' s.\n' +
        (es
          ? '• Canal de prueba borrado y recreado: `'
          : '• Test channel deleted and re-created: `') +
        oldId +
        '` → <#' +
        restored.id +
        '>\n' +
        (dmOk
          ? es
            ? '• Te he mandado el aviso por DM con Sí/No/Deshacer.'
            : '• The Yes/No/Undo alert was sent to your DMs.'
          : es
            ? '• No pude mandarte el DM: abre tus mensajes directos para este servidor.'
            : '• Could not DM you: allow direct messages from this server.') +
        '\n' +
        (log
          ? es
            ? '• Informe con línea temporal en <#' + log.id + '>.'
            : '• Timeline report posted in <#' + log.id + '>.'
          : es
            ? '• No hay canal de logs configurado para el informe.'
            : '• No log channel is set for the report.') +
        '\n' +
        (es
          ? '• Ningún miembro real ha sido afectado. El canal se eliminará automáticamente en 5 minutos.'
          : '• No real member was affected. The channel will be deleted automatically in 5 minutes.'),
    );
    markDrillCompleted(guild.id, i.user.id);
  } catch (error) {
    await cleanup(guild).catch(() => undefined);
    await replyError(i, {
      en: 'The drill stopped: ' + (error instanceof Error ? error.message : 'unknown error'),
      es: 'El simulacro se detuvo: ' + (error instanceof Error ? error.message : 'error'),
    });
  } finally {
    running.delete(guild.id);
  }
}
