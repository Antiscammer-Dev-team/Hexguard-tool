import {
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  type Guild,
  type GuildBasedChannel,
  type OverwriteResolvable,
} from 'discord.js';
import { emoji } from './emojis.js';
import {
  applySecurityPresetFromWizard,
  getGuildSnapshotSettings,
  getSecurityPresetConfiguration,
  setGuildSnapshotEnabled,
} from './dashboard-api.js';
import {
  describeSecurityPresetChanges,
  getSecurityPresetRequirementErrors,
  type SecurityPresetName,
  type SecurityPresetSnapshot,
} from './security-presets.js';
import { formatSnapshotTooLargeError, saveSnapshot, SnapshotTooLargeError } from './snapshots.js';
import { checkGuildHierarchy, formatHierarchyWarning } from './role-hierarchy.js';
import { fullInviteHint } from './invite-permissions.js';

export const QUICK_SETUP_LOG_CHANNEL = 'hex-logs';

export type LogChannelSource = 'kept' | 'found' | 'created';

/**
 * Recommended one-click target. Turns monitoring on for Anti-nuke and Raid Mode and makes
 * Anti-nuke act (remove the attacker's roles, with the bot kick fallback). It never weakens
 * a stronger response that is already configured and keeps every threshold, trusted list,
 * rollback mode and raid option as it is.
 */
export function buildQuickSetupTarget(
  before: SecurityPresetSnapshot,
  logChannelId: string,
): { target: SecurityPresetSnapshot; preset: SecurityPresetName } {
  const acting =
    before.antiNuke.actionsEnabled &&
    !before.antiNuke.dryRun &&
    before.antiNuke.responseAction !== 'none';
  const antiNuke = {
    ...before.antiNuke,
    enabled: true,
    logChannelId,
    ...(acting
      ? {}
      : { actionsEnabled: true, dryRun: false, responseAction: 'remove-roles' as const }),
  };
  const raid = { ...before.raid, enabled: true, logChannelId };
  const preset: SecurityPresetName =
    antiNuke.responseAction === 'quarantine' ? 'bunker' : 'protect';
  return { target: { antiNuke, raid }, preset };
}

function isTextLog(channel: GuildBasedChannel | undefined | null) {
  return (
    !!channel &&
    (channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement)
  );
}

/** Picks the channel to reuse, in order: saved Anti-nuke log, saved Raid log, an existing #hex-logs. */
export function pickExistingLogChannel(
  before: SecurityPresetSnapshot,
  channels: readonly { id: string; name: string; text: boolean }[],
): { id: string; source: Exclude<LogChannelSource, 'created'> } | null {
  const byId = (id: string | null | undefined) =>
    id ? channels.find((channel) => channel.id === id && channel.text) : undefined;
  const saved = byId(before.antiNuke.logChannelId) ?? byId(before.raid.logChannelId);
  if (saved) return { id: saved.id, source: 'kept' };
  const named = channels.find(
    (channel) => channel.text && channel.name === QUICK_SETUP_LOG_CHANNEL,
  );
  return named ? { id: named.id, source: 'found' } : null;
}

async function createPrivateLogChannel(guild: Guild) {
  const me = guild.members.me!;
  const overwrites: OverwriteResolvable[] = [
    { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
    {
      id: me.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.ReadMessageHistory,
      ],
    },
  ];
  // Administrators see every channel anyway; also let Manage Server staff read the logs.
  for (const role of guild.roles.cache.values()) {
    if (role.id === guild.id || role.managed) continue;
    if (
      role.permissions.has(PermissionFlagsBits.ManageGuild) &&
      !role.permissions.has(PermissionFlagsBits.Administrator)
    ) {
      overwrites.push({
        id: role.id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
      });
    }
  }
  return guild.channels.create({
    name: QUICK_SETUP_LOG_CHANNEL,
    type: ChannelType.GuildText,
    topic: 'Hexguard security alerts (Anti-nuke, Raid Mode, rollbacks). Admins only.',
    permissionOverwrites: overwrites.slice(0, 100),
    reason: 'Hexguard one-click setup: private security log channel',
  });
}

export type QuickSetupResult =
  | { ok: false; error: string }
  | {
      ok: true;
      logChannelId: string;
      logChannelSource: LogChannelSource;
      settingsChanged: boolean;
      manageServer: boolean;
      changes: { setting: string; before: string; after: string }[];
      target: SecurityPresetSnapshot;
      snapshots: 'enabled' | 'already' | 'failed';
      snapshotError?: string;
      hierarchyWarning: string;
    };

export async function runQuickSetup(
  guild: Guild,
  actor: { id: string; username: string },
  locale: 'en' | 'es',
  buildTarget: (
    before: SecurityPresetSnapshot,
    logChannelId: string,
  ) => { target: SecurityPresetSnapshot; preset: SecurityPresetName } = buildQuickSetupTarget,
): Promise<QuickSetupResult> {
  const es = locale === 'es';
  const me = guild.members.me;
  if (!me)
    return {
      ok: false,
      error: es ? 'Hexguard no está en el servidor.' : 'Hexguard is not in this server.',
    };
  let current: Awaited<ReturnType<typeof getSecurityPresetConfiguration>>;
  try {
    current = await getSecurityPresetConfiguration(guild.id);
  } catch {
    return {
      ok: false,
      error: es
        ? 'No se pudo leer la configuración de seguridad. No se ha cambiado nada.'
        : 'The security configuration could not be read. Nothing was changed.',
    };
  }
  const before = current.snapshot;
  const channels = [...guild.channels.cache.values()].map((channel) => ({
    id: channel.id,
    name: channel.name,
    text: isTextLog(channel),
  }));
  const existing = pickExistingLogChannel(before, channels);
  let logChannelId: string;
  let logChannelSource: LogChannelSource;
  if (existing) {
    logChannelId = existing.id;
    logChannelSource = existing.source;
  } else {
    if (!me.permissions.has(PermissionFlagsBits.ManageChannels)) {
      return {
        ok: false,
        error: es
          ? 'Falta el permiso Gestionar canales para crear #hex-logs. Dáselo a Hexguard o elige un canal con /setup sin la opción rápida. No se ha cambiado nada.'
          : 'Missing Manage Channels to create #hex-logs. Grant it to Hexguard, or pick a channel with the guided /setup. Nothing was changed.',
      };
    }
    try {
      const created = await createPrivateLogChannel(guild);
      logChannelId = created.id;
      logChannelSource = 'created';
    } catch (error) {
      return {
        ok: false,
        error:
          (es ? 'No se pudo crear #hex-logs: ' : 'Could not create #hex-logs: ') +
          (error instanceof Error ? error.message : 'unexpected error') +
          (es ? '. No se ha cambiado nada.' : '. Nothing was changed.'),
      };
    }
  }

  const { target, preset } = buildTarget(before, logChannelId);
  const missing = getSecurityPresetRequirementErrors(guild, target);
  if (missing.length) {
    return {
      ok: false,
      error:
        (es ? 'Faltan permisos o requisitos:\n' : 'Missing permissions or requirements:\n') +
        missing.map((item) => '• ' + item).join('\n') +
        (es
          ? '\nNo se ha cambiado ningún ajuste. Corrígelo y vuelve a ejecutar /setup quick.'
          : '\nNo settings were changed. Fix this and run /setup quick again.'),
    };
  }
  const changes = describeSecurityPresetChanges(before, target);
  const settingsChanged = JSON.stringify(before) !== JSON.stringify(target);
  if (settingsChanged) {
    try {
      await applySecurityPresetFromWizard(
        guild,
        guild.id,
        actor,
        preset,
        before,
        current.state,
        target,
      );
    } catch (error) {
      return {
        ok: false,
        error:
          (es ? 'No se ha aplicado la configuración: ' : 'The configuration was not applied: ') +
          (error instanceof Error ? error.message : 'unexpected error'),
      };
    }
  }

  let snapshots: 'enabled' | 'already' | 'failed' = 'already';
  let snapshotError: string | undefined;
  try {
    const settings = await getGuildSnapshotSettings(guild.id);
    if (!settings?.enabled) {
      await setGuildSnapshotEnabled(guild.id, true, actor.id);
      try {
        await saveSnapshot(guild);
      } catch (error) {
        await setGuildSnapshotEnabled(guild.id, false, actor.id).catch(() => undefined);
        throw error;
      }
      snapshots = 'enabled';
    }
  } catch (error) {
    snapshots = 'failed';
    snapshotError =
      error instanceof SnapshotTooLargeError
        ? formatSnapshotTooLargeError(error, locale)
        : error instanceof Error
          ? error.message
          : 'unexpected error';
  }

  const hierarchy = checkGuildHierarchy(guild);
  const hierarchyWarning =
    hierarchy && !hierarchy.ok ? formatHierarchyWarning(hierarchy, locale) : '';
  return {
    ok: true,
    logChannelId,
    logChannelSource,
    settingsChanged,
    manageServer: me.permissions.has(PermissionFlagsBits.ManageGuild),
    changes,
    target,
    snapshots,
    snapshotError,
    hierarchyWarning,
  };
}

const RESPONSE_LABELS: Record<string, { en: string; es: string }> = {
  'remove-roles': { en: "Remove the attacker's roles", es: 'Quitar los roles del atacante' },
  quarantine: { en: 'Quarantine', es: 'Cuarentena' },
  timeout: { en: 'Timeout', es: 'Aislamiento' },
  kick: { en: 'Kick', es: 'Expulsar' },
  ban: { en: 'Ban', es: 'Banear' },
  none: { en: 'Alert only', es: 'Solo alertas' },
};

export function buildQuickSetupEmbed(
  result: Extract<QuickSetupResult, { ok: true }>,
  locale: 'en' | 'es',
): EmbedBuilder {
  const es = locale === 'es';
  const t = (en: string, esText: string) => (es ? esText : en);
  const channelNote =
    result.logChannelSource === 'created'
      ? t('created, private to admins', 'creado, privado para admins')
      : result.logChannelSource === 'found'
        ? t('existing channel reused', 'canal existente reutilizado')
        : t('already set', 'ya configurado');
  const response = result.target.antiNuke.responseAction;
  const rollback = result.target.antiNuke.rollbackMode;
  const rollbackLabel =
    rollback === 'off'
      ? t('Off (kept as you set it)', 'Desactivado (lo dejas así)')
      : rollback === 'cleanup'
        ? t('Clean up what the attacker created', 'Limpiar lo que creó el atacante')
        : t('Clean up + restore deleted channels', 'Limpiar + restaurar canales borrados');
  const snapshotLabel =
    result.snapshots === 'enabled'
      ? t('On · first snapshot saved', 'Activados · primera captura guardada')
      : result.snapshots === 'already'
        ? t('On (already enabled)', 'Activados (ya lo estaban)')
        : t('Could not enable: ', 'No se pudieron activar: ') + (result.snapshotError ?? '');
  const embed = new EmbedBuilder()
    .setColor(result.hierarchyWarning ? 0xf5a524 : 0x2ecc71)
    .setTitle(
      (result.hierarchyWarning ? emoji('warning') : emoji('shieldOk')) +
        ' ' +
        (result.hierarchyWarning
          ? t('Hexguard is set up, one fix needed', 'Hexguard configurado, falta un arreglo')
          : t('Hexguard is set up', 'Hexguard configurado')),
    )
    .setDescription(
      (result.settingsChanged
        ? t(
            'Recommended protection applied. Your thresholds, trusted users and other options were kept.',
            'Protección recomendada aplicada. Se han mantenido tus umbrales, usuarios de confianza y demás opciones.',
          )
        : t(
            'Everything was already set up this way. Nothing changed.',
            'Todo estaba ya configurado así. No ha cambiado nada.',
          )) + (result.manageServer ? '' : '\n\n' + fullInviteHint(es).trim()),
    )
    .addFields(
      {
        name: emoji('terminal') + ' ' + t('Log channel', 'Canal de registros'),
        value: '<#' + result.logChannelId + '> · ' + channelNote,
      },
      {
        name: emoji('nuke') + ' Anti-nuke',
        value:
          t('On · response: ', 'Activado · respuesta: ') +
          (RESPONSE_LABELS[response]?.[locale] ?? response),
        inline: true,
      },
      {
        name: emoji('raid') + ' Anti-raid',
        value: t('On · join, flood and spam protection', 'Activado · entradas, flood y spam'),
        inline: true,
      },
      {
        name: emoji('restore') + ' ' + t('Auto-rollback', 'Rollback automático'),
        value: rollbackLabel,
      },
      {
        name: emoji('snapshot') + ' ' + t('Daily snapshots', 'Snapshots diarios'),
        value: snapshotLabel.slice(0, 1024),
      },
      {
        name: emoji('key') + ' ' + t('Role hierarchy', 'Jerarquía de roles'),
        value: (
          result.hierarchyWarning ||
          t(
            'OK · Hexguard is above every powerful role',
            'OK · Hexguard está por encima de los roles peligrosos',
          )
        ).slice(0, 1024),
      },
    );
  if (result.changes.length) {
    embed.setFooter({
      text: (
        t('Changed: ', 'Cambiado: ') + result.changes.map((change) => change.setting).join(', ')
      ).slice(0, 2048),
    });
  }
  return embed;
}
