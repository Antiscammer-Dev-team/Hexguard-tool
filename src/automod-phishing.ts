import { recordDashboardChange } from './dashboard-api.js';
import {
  ActionRowBuilder,
  AutoModerationActionType,
  AutoModerationRuleEventType,
  AutoModerationRuleTriggerType,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
} from 'discord.js';
import { buttonEmoji } from './emojis.js';
import { replyError, replyWarn } from './reply.js';

type ActionMode = 'block' | 'alert' | 'block_and_alert';
type SavedRules = {
  guild_id: string;
  rule_ids: string[];
  alert_channel_id: string | null;
  action_mode: ActionMode;
  enabled: boolean;
  updated_by: string;
};
type PendingPreview = {
  guildId: string;
  actorId: string;
  actionMode: ActionMode;
  alertChannelId: string | null;
  createdAt: number;
};
const PREVIEW_TTL_MS = 5 * 60_000;
const pending = new Map<string, PendingPreview>();

export const PHISHING_PRESETS = [
  {
    key: 'phishing-links',
    name: 'Hexguard · Phishing links',
    keywords: [
      'discord nitro free',
      'free discord nitro',
      'discord gift nitro',
      'discord.com.gift',
      'discord gift claim',
      'claim your nitro',
      'verify your discord account',
      'discord account suspended',
      'discord support team',
      'discord security team',
      'steam gift claim',
      'free steam gift',
      'claim your reward',
      'account verification required',
      'wallet connect to claim',
      'connect your wallet',
      'enter your seed phrase',
      'share your recovery phrase',
      'seed phrase verification',
    ],
  },
  {
    key: 'scam-impersonation',
    name: 'Hexguard · Scam & impersonation',
    keywords: [
      'double your crypto',
      'guaranteed crypto returns',
      'send crypto to receive',
      'exclusive token airdrop',
      'claim your airdrop',
      'limited time airdrop',
      'free bitcoin giveaway',
      'free ethereum giveaway',
      'investment recovery agent',
      'recover your stolen crypto',
      'urgent account security check',
      'moderator will contact you',
      'staff will never ask for your password',
      'verify wallet ownership',
      'claim unclaimed tokens',
    ],
  },
] as const;

export function buildAutoModActions(mode: ActionMode, alertChannelId: string | null) {
  const actions = [];
  if (mode === 'block' || mode === 'block_and_alert') {
    actions.push({
      type: AutoModerationActionType.BlockMessage,
      metadata: {
        customMessage:
          'Hexguard: this message matched a phishing/scam protection rule. ' +
          'If you believe this is a mistake, contact a moderator.',
      },
    });
  }
  if ((mode === 'alert' || mode === 'block_and_alert') && alertChannelId) {
    actions.push({
      type: AutoModerationActionType.SendAlertMessage,
      metadata: { channel: alertChannelId },
    });
  }
  return actions;
}

async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) {
    throw new Error('Supabase service-role configuration is required for AutoMod Phishing.');
  }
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
  if (!response.ok) {
    throw new Error(
      'AutoMod Phishing storage failed (' +
        response.status +
        '): ' +
        (await response.text()).slice(0, 300),
    );
  }
  const body = await response.text();
  return body ? JSON.parse(body) : null;
}

async function getSaved(guildId: string): Promise<SavedRules | null> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const rows = (await db(
    'automod_phishing_settings?guild_id=eq.' + encodeURIComponent(guildId) + '&select=*',
  )) as SavedRules[];
  return rows[0] ?? null;
}

async function saveSaved(value: SavedRules) {
  await db('automod_phishing_settings?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ ...value, updated_at: new Date().toISOString() }),
  });
}

export function autoModStatusMessage(saved: SavedRules | null, liveManagedCount: number) {
  return saved
    ? 'Hexguard phishing AutoMod: ' +
        (saved.enabled ? 'enabled' : 'disabled') +
        '\nManaged rules: ' +
        liveManagedCount +
        '\nAction: ' +
        saved.action_mode +
        '\nAlert channel: ' +
        (saved.alert_channel_id ? '<#' + saved.alert_channel_id + '>' : 'none')
    : 'No Hexguard phishing AutoMod rules are configured.';
}

export function autoModAccessFailure(spanish: boolean) {
  return spanish
    ? 'Hexguard no puede consultar las reglas de AutoMod sin Gestionar servidor.'
    : "Can't check AutoMod rules without Manage Server.";
}

export function autoModPreviewFailure(error: unknown, spanish: boolean) {
  const reason = error instanceof Error ? error.message : String(error);
  return (
    (spanish ? 'La vista previa de AutoMod ha fallado: ' : 'AutoMod preview failed: ') + reason
  );
}

function canManage(i: ButtonInteraction | ChatInputCommandInteraction) {
  return i.memberPermissions?.has(PermissionFlagsBits.ManageGuild) === true;
}

function confirmRow(id: string) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('automodphishing:confirm:' + id)
      .setLabel('Apply rules')
      .setEmoji(buttonEmoji('firewall'))
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('automodphishing:cancel:' + id)
      .setLabel('Cancel')
      .setEmoji(buttonEmoji('no'))
      .setStyle(ButtonStyle.Secondary),
  );
}

async function applyRules(guild: Guild, preview: PendingPreview) {
  const saved = await getSaved(guild.id);
  const bot = guild.members.me ?? (await guild.members.fetchMe());
  if (!bot.permissions.has(PermissionFlagsBits.ManageGuild)) {
    throw new Error(autoModAccessFailure(false));
  }
  const fetched = await guild.autoModerationRules.fetch();
  const actions = buildAutoModActions(preview.actionMode, preview.alertChannelId);
  if (!actions.length) throw new Error('Select at least one supported AutoMod action.');
  const ruleIds: string[] = [];
  for (const [index, preset] of PHISHING_PRESETS.entries()) {
    const trackedId = saved?.rule_ids[index];
    const owned = trackedId ? fetched.get(trackedId) : undefined;
    const triggerMetadata = {
      keywordFilter: [...preset.keywords],
      allowList: [] as string[],
    };
    const options = {
      name: preset.name,
      eventType: AutoModerationRuleEventType.MessageSend,
      triggerType: AutoModerationRuleTriggerType.Keyword,
      triggerMetadata,
      actions,
      enabled: true,
      reason: 'Hexguard phishing/scam protection confirmed by ' + preview.actorId,
    };
    const rule = owned
      ? await owned.edit(options)
      : await guild.autoModerationRules.create(options);
    ruleIds.push(rule.id);
    await saveSaved({
      guild_id: guild.id,
      rule_ids: [...ruleIds],
      alert_channel_id: preview.alertChannelId,
      action_mode: preview.actionMode,
      enabled: false,
      updated_by: preview.actorId,
    });
  }
  await saveSaved({
    guild_id: guild.id,
    rule_ids: ruleIds,
    alert_channel_id: preview.alertChannelId,
    action_mode: preview.actionMode,
    enabled: true,
    updated_by: preview.actorId,
  });
  return ruleIds;
}

export function getHexguardManagedRulesToRemove<T extends { id: string }>(
  registeredRuleIds: readonly string[],
  existingRules: ReadonlyMap<string, T>,
) {
  return registeredRuleIds
    .map((id) => existingRules.get(id))
    .filter((rule): rule is T => rule !== undefined);
}

export async function handleAutoModPhishingCommand(
  i: ChatInputCommandInteraction,
): Promise<boolean> {
  if (i.commandName !== 'automod-phishing') return false;
  const spanish = i.locale.toLowerCase().startsWith('es');
  if (!i.guild) {
    await replyError(i, {
      en: 'This command requires a server.',
      es: 'Este comando requiere un servidor.',
    });
    return true;
  }
  if (!canManage(i)) {
    await replyError(i, {
      en: 'Manage Server is required.',
      es: 'Necesitas el permiso Gestionar servidor.',
    });
    return true;
  }
  const sub = i.options.getSubcommand();
  try {
    if (sub === 'preview') {
      const actionMode = (i.options.getString('action', true) ?? 'block') as ActionMode;
      const channelOption = i.options.getChannel('alert_channel');
      const alertChannel = channelOption
        ? await i.guild.channels.fetch(channelOption.id).catch(() => null)
        : null;
      if (
        (actionMode === 'alert' || actionMode === 'block_and_alert') &&
        (!alertChannel ||
          (alertChannel.type !== ChannelType.GuildText &&
            alertChannel.type !== ChannelType.GuildAnnouncement))
      ) {
        await replyWarn(i, {
          en: 'Choose a text channel for AutoMod alert actions.',
          es: 'Selecciona un canal de texto para las alertas de AutoMod.',
        });
        return true;
      }
      if (alertChannel) {
        const bot = i.guild.members.me ?? (await i.guild.members.fetchMe());
        if (
          !alertChannel
            .permissionsFor(bot)
            ?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])
        ) {
          await replyError(i, {
            en: 'Hexguard needs View Channel and Send Messages in the alert channel.',
            es: 'Hexguard necesita Ver canal y Enviar mensajes en el canal de alertas.',
          });
          return true;
        }
      }
      if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
        await replyError(i, {
          en: 'Database configuration is required to track and safely remove Hexguard-managed rules.',
          es: 'Se necesita configurar la base de datos para registrar y eliminar de forma segura las reglas gestionadas por Hexguard.',
        });
        return true;
      }
      const bot = i.guild.members.me ?? (await i.guild.members.fetchMe());
      if (!bot.permissions.has(PermissionFlagsBits.ManageGuild)) {
        await replyError(i, {
          en: autoModAccessFailure(false),
          es: autoModAccessFailure(true),
        });
        return true;
      }
      const existing = await getSaved(i.guild.id);
      const fetchedRules = await i.guild.autoModerationRules.fetch();
      const managedIds = new Set(existing?.rule_ids ?? []);
      const unownedCount = [...fetchedRules.keys()].filter((id) => !managedIds.has(id)).length;
      if (unownedCount > 4) {
        await replyWarn(i, {
          en: 'Discord allows at most 6 AutoMod rules per server. Free at least two slots before applying these presets.',
          es: 'Discord permite un máximo de 6 reglas de AutoMod por servidor. Libera al menos dos espacios antes de aplicar estos ajustes.',
        });
        return true;
      }
      pending.set(i.id, {
        guildId: i.guild.id,
        actorId: i.user.id,
        actionMode,
        alertChannelId: alertChannel?.id ?? null,
        createdAt: Date.now(),
      });
      const actionLabel =
        actionMode === 'block'
          ? 'Block matching messages'
          : actionMode === 'alert'
            ? 'Send moderator alerts only'
            : 'Block matching messages and send moderator alerts';
      const details = PHISHING_PRESETS.map(
        (preset) => '• ' + preset.name + ' (' + preset.keywords.length + ' keyword patterns)',
      ).join('\n');
      await i.editReply({
        content:
          (spanish
            ? 'Vista previa: no se ha cambiado ninguna regla.'
            : 'Preview only: no AutoMod rules have been changed.') +
          '\n\n' +
          details +
          '\n\nAction: ' +
          actionLabel +
          (alertChannel ? '\nAlert channel: <#' + alertChannel.id + '>' : '') +
          '\n\nDiscord evaluates message content with native AutoMod. Hexguard does not receive or inspect message content.',
        components: [confirmRow(i.id)],
      });
      return true;
    }
    if (sub === 'remove') {
      const saved = await getSaved(i.guild.id);
      if (!saved?.rule_ids?.length) {
        await replyError(i, {
          en: 'No Hexguard-managed phishing AutoMod rules are recorded.',
          es: 'No hay registradas reglas de AutoMod contra phishing gestionadas por Hexguard.',
        });
        return true;
      }
      const fetched = await i.guild.autoModerationRules.fetch();
      let removed = 0;
      for (const rule of getHexguardManagedRulesToRemove(saved.rule_ids, fetched)) {
        await rule.delete('Remove Hexguard-managed phishing/scam AutoMod rule by ' + i.user.id);
        removed += 1;
      }
      await saveSaved({ ...saved, rule_ids: [], enabled: false, updated_by: i.user.id });
      await recordDashboardChange(
        i.guild.id,
        { id: i.user.id, username: i.user.username },
        'automod_phishing.removed',
        'Hexguard-managed phishing AutoMod rules removed',
        { removed },
      );
      await i.editReply(
        'Removed ' +
          removed +
          ' Hexguard-managed AutoMod rule(s). Unrelated server rules were not touched.',
      );
      return true;
    }
    const bot = i.guild.members.me ?? (await i.guild.members.fetchMe());
    if (!bot.permissions.has(PermissionFlagsBits.ManageGuild)) {
      await replyError(i, {
        en: autoModAccessFailure(false),
        es: autoModAccessFailure(true),
      });
      return true;
    }
    const currentRules = await i.guild.autoModerationRules.fetch();
    const saved = await getSaved(i.guild.id);
    const registered = new Set(saved?.rule_ids ?? []);
    const liveManagedCount = [...currentRules.keys()].filter((id) => registered.has(id)).length;
    await i.editReply(autoModStatusMessage(saved, liveManagedCount));
  } catch (error) {
    console.error('AutoMod phishing command failed:', error);
    await replyError(i, {
      en:
        sub === 'preview'
          ? autoModPreviewFailure(error, false)
          : 'AutoMod phishing could not complete the operation. No success is assumed; inspect the rules in Discord before retrying. ' +
            (error instanceof Error ? error.message : String(error)),
      es:
        sub === 'preview'
          ? autoModPreviewFailure(error, true)
          : 'AutoMod contra phishing no ha podido completar la operación. No se puede confirmar el éxito; revisa las reglas en Discord antes de volver a intentarlo. ' +
            (error instanceof Error ? error.message : String(error)),
    });
  }
  return true;
}

export async function handleAutoModPhishingButton(i: ButtonInteraction) {
  const [, mode, id] = i.customId.split(':');
  if (!i.guild || !canManage(i)) {
    await i.reply({
      content: 'Manage Server is required in the originating server.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const preview = pending.get(id);
  if (
    !preview ||
    preview.guildId !== i.guild.id ||
    preview.actorId !== i.user.id ||
    Date.now() - preview.createdAt > PREVIEW_TTL_MS
  ) {
    pending.delete(id);
    await i.reply({
      content:
        'This AutoMod preview expired or belongs to another moderator. ' + 'Run the preview again.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  pending.delete(id);
  if (mode === 'cancel') {
    await i.update({ content: 'AutoMod setup cancelled. No rules were changed.', components: [] });
    return;
  }
  await i.deferUpdate();
  try {
    const ruleIds = await applyRules(i.guild, preview);
    await recordDashboardChange(
      i.guild.id,
      { id: i.user.id, username: i.user.username },
      'automod_phishing.applied',
      'Hexguard phishing AutoMod rules applied',
      {
        ruleCount: ruleIds.length,
        actionMode: preview.actionMode,
        alertChannelId: preview.alertChannelId,
      },
    );
    await i.editReply({
      content:
        'Hexguard phishing/scam AutoMod enabled. Updated or created ' +
        ruleIds.length +
        ' native Discord rules. Hexguard does not inspect message content.',
      components: [],
    });
  } catch (error) {
    await i.editReply({
      content:
        'AutoMod apply failed: ' +
        (error instanceof Error ? error.message : 'Unexpected error') +
        '. Check Discord rules before retrying.',
      components: [],
    });
  }
}
