import { postRaidLog, raidLogChannelId } from './raid-runtime.js';
import { fullInviteHint } from './invite-permissions.js';
import { BUILD_INFO } from './build-info.js';
import { isInvitePaused, pauseInvites, resumeInvites } from './invite-pause.js';
import { randomUUID } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
} from 'discord.js';
import { restoreExactRoles } from './bot-screening.js';
import {
  applyChannelLockdownSnapshots,
  isLockableChannel,
  restoreChannelLockdownSnapshots,
} from './raid-runtime.js';
import { formatSecurityTactic, type SecurityTactic } from './tactics.js';
import { buttonEmoji } from './emojis.js';
import { replyError } from './reply.js';

export type PlaybookKey = 'contain-nuke' | 'contain-raid' | 'suspicious-bot';

type Step = 'remove-roles' | 'lockdown' | 'pause-invites';

type ChannelSnapshot = {
  channelId: string;
  existed: boolean;
  allow: string;
  deny: string;
};

type Snapshot = {
  previousRoleIds: string[];
  removedRoleIds: string[];
  expectedRoleIds: string[];
  channels: ChannelSnapshot[];
  invitesWereDisabled: boolean;
  invitePauseAvailable: boolean;
};

type Run = {
  id: string;
  guild_id: string;
  playbook_key: PlaybookKey;
  tactic: SecurityTactic;
  actor_id: string;
  target_id: string | null;
  status: string;
  snapshot: Snapshot;
  applied_steps: Step[];
};

type Pending = {
  guildId: string;
  actorId: string;
  key: PlaybookKey;
  targetId: string | null;
  createdAt: number;
};

const pending = new Map<string, Pending>();
const PLAYBOOK_KEYS: PlaybookKey[] = ['contain-nuke', 'contain-raid', 'suspicious-bot'];

/** Encode the preview state in the button so it survives restarts and other instances. */
export function encodePlaybookState(id: string, entry: Pending): string {
  return [
    id,
    PLAYBOOK_KEYS.indexOf(entry.key),
    entry.targetId ?? '-',
    entry.actorId,
    entry.createdAt.toString(36),
  ].join(':');
}

export function decodePlaybookState(
  parts: string[],
  guildId: string,
): { id: string; entry: Pending } | null {
  const [id, keyIndex, targetId, actorId, created] = parts;
  const key = PLAYBOOK_KEYS[Number(keyIndex)];
  const createdAt = parseInt(created ?? '', 36);
  if (!id || !key || !actorId || !/^\d{5,25}$/.test(actorId) || !Number.isFinite(createdAt))
    return null;
  if (targetId !== '-' && !/^\d{5,25}$/.test(targetId ?? '')) return null;
  return {
    id,
    entry: { guildId, actorId, key, targetId: targetId === '-' ? null : targetId!, createdAt },
  };
}
const PREVIEW_TTL_MS = 10 * 60_000;
/** Previews already confirmed or cancelled in this process (no double-apply via encoded state). */
const consumed = new Set<string>();
const RETENTION_DAYS = 30;

const DEFINITIONS: Record<
  PlaybookKey,
  {
    en: string;
    es: string;
    tactic: SecurityTactic;
    steps: Step[];
    needsTarget: boolean;
    targetBot: boolean;
  }
> = {
  'contain-nuke': {
    en: 'Contain nuke',
    es: 'Contener nuke',
    tactic: 'permission-escalation',
    steps: ['remove-roles', 'lockdown', 'pause-invites'],
    needsTarget: true,
    targetBot: false,
  },
  'contain-raid': {
    en: 'Contain raid',
    es: 'Contener raid',
    tactic: 'join-flood',
    steps: ['lockdown', 'pause-invites'],
    needsTarget: false,
    targetBot: false,
  },
  'suspicious-bot': {
    en: 'Suspicious bot',
    es: 'Bot sospechoso',
    tactic: 'rogue-bot',
    steps: ['remove-roles'],
    needsTarget: true,
    targetBot: true,
  },
};

function isDatabaseConfigured() {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

async function databaseRequest(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) {
    throw new Error('Supabase service-role configuration is required for playbooks.');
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
      'Playbook storage request failed (' +
        response.status +
        '): ' +
        (await response.text()).slice(0, 400),
    );
  }

  const body = await response.text();
  return body ? JSON.parse(body) : null;
}

async function saveRun(run: Run) {
  const now = new Date().toISOString();
  await databaseRequest('security_playbooks?expires_at=lt.' + encodeURIComponent(now), {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });

  await databaseRequest('security_playbooks', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      ...run,
      expires_at: new Date(Date.now() + RETENTION_DAYS * 86_400_000).toISOString(),
    }),
  });
}

async function updateRun(
  id: string,
  guildId: string,
  patch: Partial<Pick<Run, 'status' | 'applied_steps'>>,
) {
  await databaseRequest(
    'security_playbooks?id=eq.' +
      encodeURIComponent(id) +
      '&guild_id=eq.' +
      encodeURIComponent(guildId),
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        ...patch,
        updated_at: new Date().toISOString(),
      }),
    },
  );
}

/**
 * Takes the run for undoing in one database step, so two clicks cannot undo it twice. A run left
 * in `reverting` by a crash can be taken again after 10 minutes (every undo step is repeatable).
 */
async function claimRunForUndo(id: string, guildId: string): Promise<boolean> {
  const stale = new Date(Date.now() - 10 * 60_000).toISOString();
  const rows = await databaseRequest(
    'security_playbooks?id=eq.' +
      encodeURIComponent(id) +
      '&guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&or=' +
      encodeURIComponent(
        '(status.in.(applied,partial),and(status.eq.reverting,updated_at.lt."' + stale + '"))',
      ),
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ status: 'reverting', updated_at: new Date().toISOString() }),
    },
  );
  return Array.isArray(rows) && rows.length > 0;
}

async function getRun(id: string, guildId: string): Promise<Run | null> {
  const rows = await databaseRequest(
    'security_playbooks?id=eq.' +
      encodeURIComponent(id) +
      '&guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&expires_at=gt.' +
      encodeURIComponent(new Date().toISOString()) +
      '&select=*',
  );

  const row = rows[0];
  if (!row || !row.snapshot || typeof row.snapshot !== 'object') return null;

  return {
    id: row.id,
    guild_id: row.guild_id,
    playbook_key: row.playbook_key,
    tactic: row.tactic,
    actor_id: row.actor_id,
    target_id: row.target_id ?? null,
    status: row.status,
    snapshot: row.snapshot,
    applied_steps: Array.isArray(row.applied_steps) ? row.applied_steps : [],
  };
}

function getDefinition(key: PlaybookKey, locale: 'es' | 'en') {
  const item = DEFINITIONS[key];
  return { ...item, label: item[locale] };
}

export function buildPlaybookPlan(key: PlaybookKey, canPauseServerInvites = true): Step[] {
  return DEFINITIONS[key].steps.filter((step) => step !== 'pause-invites' || canPauseServerInvites);
}

export function getPlaybookTactic(key: PlaybookKey): SecurityTactic {
  return DEFINITIONS[key].tactic;
}

export function isSameRoleSnapshot(current: string[], expected: string[]) {
  return [...current].sort().join(':') === [...expected].sort().join(':');
}

async function resolveTarget(guild: Guild, key: PlaybookKey, targetId: string | null) {
  if (!DEFINITIONS[key].needsTarget || !targetId) return null;

  const member = await guild.members.fetch(targetId).catch(() => null);
  if (!member) {
    throw new Error('The selected target is no longer a member of this server.');
  }
  if (member.id === guild.ownerId) {
    throw new Error('The server owner is protected and cannot be targeted.');
  }
  if (DEFINITIONS[key].targetBot !== member.user.bot) {
    throw new Error(
      DEFINITIONS[key].targetBot
        ? 'Select a bot account for this playbook.'
        : 'Select a human member for this playbook.',
    );
  }

  return member;
}

async function createSnapshot(
  guild: Guild,
  key: PlaybookKey,
  target: GuildMember | null,
): Promise<Snapshot> {
  await guild.fetch();

  const bot = guild.members.me ?? (await guild.members.fetchMe());
  const invitePauseAvailable = bot.permissions.has(PermissionFlagsBits.ManageGuild);
  const steps = buildPlaybookPlan(key, invitePauseAvailable);
  const snapshot: Snapshot = {
    previousRoleIds: [],
    removedRoleIds: [],
    expectedRoleIds: [],
    channels: [],
    invitesWereDisabled: invitePauseAvailable ? await isInvitePaused(guild) : false,
    invitePauseAvailable,
  };

  if (steps.includes('remove-roles')) {
    if (!bot.permissions.has(PermissionFlagsBits.ManageRoles)) {
      throw new Error('Hexguard needs Manage Roles.');
    }
    if (!target) throw new Error('A target member is required.');

    snapshot.previousRoleIds = target.roles.cache.map((role) => role.id);
    snapshot.removedRoleIds = target.roles.cache
      .filter(
        (role) =>
          role.id !== guild.id && !role.managed && bot.roles.highest.comparePositionTo(role) > 0,
      )
      .map((role) => role.id);

    if (!snapshot.removedRoleIds.length) {
      throw new Error('No manageable roles can be removed from this target.');
    }

    snapshot.expectedRoleIds = snapshot.previousRoleIds.filter(
      (id) => !snapshot.removedRoleIds.includes(id),
    );
  }

  if (steps.includes('lockdown')) {
    if (
      !bot.permissions.has(PermissionFlagsBits.ManageChannels) ||
      !bot.permissions.has(PermissionFlagsBits.ManageRoles)
    ) {
      throw new Error('Hexguard needs Manage Channels and Manage Roles for a reversible lockdown.');
    }

    const channels = await guild.channels.fetch();
    // Same as /lockdown: keep the log channel writable so Hexguard can still post there.
    const logChannelId = await raidLogChannelId(guild);
    for (const channel of channels.values()) {
      if (!channel) continue;
      if (channel.id === logChannelId) continue;
      if (!isLockableChannel(channel, bot)) continue;

      const previous = channel.permissionOverwrites.cache.get(guild.roles.everyone.id);
      const allow = previous?.allow.bitfield ?? 0n;
      const deny = previous?.deny.bitfield ?? 0n;

      snapshot.channels.push({
        channelId: channel.id,
        existed: Boolean(previous),
        allow: allow.toString(),
        deny: deny.toString(),
      });
    }
  }

  return snapshot;
}

async function undoStep(
  guild: Guild,
  step: Step,
  snapshot: Snapshot,
  targetId: string | null,
  actorId: string,
) {
  const reason = 'Hexguard playbook reverted by ' + actorId;

  if (step === 'pause-invites') {
    await guild.fetch();
    if (snapshot.invitesWereDisabled || !(await isInvitePaused(guild))) return;
    await resumeInvites(guild);
    return;
  }

  if (step === 'lockdown') {
    const channelSnapshots = snapshot.channels.map(({ channelId, existed, allow, deny }) => ({
      channelId,
      existed,
      allow,
      deny,
    }));
    await restoreChannelLockdownSnapshots(guild, channelSnapshots, reason);
    return;
  }

  if (targetId && snapshot.removedRoleIds.length) {
    const target = await guild.members.fetch(targetId).catch(() => null);
    if (!target) {
      throw new Error('The target member is unavailable; roles were not restored.');
    }
    if (
      !isSameRoleSnapshot(
        target.roles.cache.map((role) => role.id),
        snapshot.expectedRoleIds,
      )
    ) {
      throw new Error('The target roles changed after the playbook; no roles were overwritten.');
    }

    const restoration = await restoreExactRoles(
      target,
      snapshot.removedRoleIds,
      actorId,
      'Hexguard playbook reverted by ' + actorId,
      snapshot.expectedRoleIds,
    );
    if (restoration.unavailable.length) {
      throw new Error('One or more removed roles are no longer manageable.');
    }
  }
}

async function applyStep(
  guild: Guild,
  step: Step,
  snapshot: Snapshot,
  targetId: string | null,
  actorId: string,
) {
  const reason = 'Hexguard playbook confirmed by ' + actorId;

  if (step === 'remove-roles') {
    const target = targetId ? await guild.members.fetch(targetId) : null;
    if (!target) throw new Error('The target member is unavailable.');
    if (
      !isSameRoleSnapshot(
        target.roles.cache.map((role) => role.id),
        snapshot.previousRoleIds,
      )
    ) {
      throw new Error(
        'The target roles changed after the preview. No role changes were made; preview again.',
      );
    }

    await target.roles.remove(snapshot.removedRoleIds, reason);
    return;
  }

  if (step === 'lockdown') {
    const channelSnapshots = snapshot.channels.map(({ channelId, existed, allow, deny }) => ({
      channelId,
      existed,
      allow,
      deny,
    }));
    await applyChannelLockdownSnapshots(guild, channelSnapshots, reason);
    return;
  }

  await guild.fetch();
  if ((await isInvitePaused(guild)) !== snapshot.invitesWereDisabled) {
    throw new Error(
      'Invite state changed after the preview. Preview again before pausing invitations.',
    );
  }
  if (!snapshot.invitesWereDisabled)
    await pauseInvites(guild, new Date(Date.now() + 24 * 60 * 60 * 1000));
}

/** Diagnostic suffix so a stale process or a decoding issue is visible to testers. */
function expiryRef(id: string, entry: Pending | undefined, i: ButtonInteraction) {
  const reason = !entry
    ? consumed.has(id)
      ? 'used'
      : 'no-state'
    : entry.guildId !== i.guild?.id
      ? 'guild'
      : entry.actorId !== i.user.id
        ? 'actor'
        : 'ttl';
  console.warn(
    'Playbook preview rejected (' + reason + ', build ' + BUILD_INFO.commit + '): ' + i.customId,
  );
  return '\n-# ref: ' + reason + ' · ' + BUILD_INFO.commit;
}

/** Replace the preview embed's "Preview only" text with the real outcome. */
function outcomeEmbeds(i: ButtonInteraction, text: string) {
  const original = i.message.embeds[0];
  if (!original) return [];
  return [
    EmbedBuilder.from(original)
      .setDescription(text.slice(0, 4000))
      .setColor(/fail|falló|could not|no se pudo|parcial/i.test(text) ? 0xe74c3c : 0x2ecc71),
  ];
}

async function editOutcome(
  i: ButtonInteraction,
  payload: { content: string } & Record<string, unknown>,
) {
  await i.editReply({ ...payload, embeds: outcomeEmbeds(i, payload.content) });
  if (i.guild)
    await postRaidLog(
      i.guild,
      'Hexguard · Playbook ' + (i.customId.split(':')[1] === 'undo' ? 'undo' : 'run'),
      'Actor: <@' + i.user.id + '>\n' + payload.content,
      /fail|falló|could not|no se pudo|parcial|partial/i.test(payload.content)
        ? 0xe74c3c
        : 0x2ecc71,
    );
}

function buttonRow(customId: string, label: string, style: ButtonStyle) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style),
  );
}

function canManage(i: ButtonInteraction | ChatInputCommandInteraction) {
  return i.memberPermissions?.has(PermissionFlagsBits.ManageGuild) === true;
}

export async function handlePlaybookCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'playbook') return false;

  const guild = i.guild;
  const isSpanish = i.locale.toLowerCase().startsWith('es');
  if (!guild) {
    await i.editReply(
      isSpanish ? 'Este comando requiere un servidor.' : 'This command requires a server.',
    );
    return true;
  }
  if (!canManage(i)) {
    await i.editReply(
      isSpanish
        ? 'Necesitas Gestionar servidor en el servidor de origen para usar este comando.'
        : 'Manage Server access in the originating server is required to use this command.',
    );
    return true;
  }
  if (!isDatabaseConfigured()) {
    await i.editReply(
      isSpanish
        ? 'Supabase no está configurado; no se ha modificado nada.'
        : 'Supabase is not configured; no changes were made.',
    );
    return true;
  }

  const subcommand = i.options.getSubcommand();
  if (subcommand === 'undo') {
    const spanish = i.locale.toLowerCase().startsWith('es');
    try {
      const runId = i.options.getString('run_id', true);
      const run = await getRun(runId, guild.id);
      if (!run || !['applied', 'partial', 'reverting'].includes(run.status)) {
        throw new Error(
          spanish
            ? 'Este playbook no está disponible, ha caducado o ya se ha revertido.'
            : 'This playbook is unavailable, expired, or already reverted.',
        );
      }
      if (run.actor_id !== i.user.id && i.user.id !== guild.ownerId) {
        throw new Error(
          spanish
            ? 'Solo quien confirmó este playbook o el propietario del servidor puede deshacerlo.'
            : 'Only the moderator who confirmed this playbook or the server owner can undo it.',
        );
      }
      if (
        run.applied_steps.includes('pause-invites') &&
        !i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
      ) {
        throw new Error(
          spanish
            ? 'Necesitas Gestionar servidor para reanudar las invitaciones.'
            : 'Manage Server is required to resume invitations.',
        );
      }
      if (
        run.applied_steps.includes('lockdown') &&
        (!i.memberPermissions?.has(PermissionFlagsBits.ManageChannels) ||
          !i.memberPermissions?.has(PermissionFlagsBits.ManageRoles))
      ) {
        throw new Error(
          spanish
            ? 'Necesitas Gestionar canales y Gestionar roles para restaurar el bloqueo.'
            : 'Manage Channels and Manage Roles are required to restore the lockdown.',
        );
      }
      if (
        run.applied_steps.includes('remove-roles') &&
        !i.memberPermissions?.has(PermissionFlagsBits.ManageRoles)
      ) {
        throw new Error(
          spanish
            ? 'Necesitas Gestionar roles para restaurar los roles del objetivo.'
            : 'Manage Roles is required to restore the target roles.',
        );
      }
      if (!(await claimRunForUndo(run.id, guild.id)))
        throw new Error(
          spanish
            ? 'Este playbook ya se está deshaciendo o ya se deshizo.'
            : 'This playbook is already being undone or was undone.',
        );
      const remaining: Step[] = [];
      const failures: string[] = [];
      for (const step of [...run.applied_steps].reverse()) {
        try {
          await undoStep(guild, step, run.snapshot, run.target_id, i.user.id);
        } catch (error) {
          failures.push(step + ': ' + (error instanceof Error ? error.message : 'restore failed'));
          remaining.push(step);
        }
      }
      await updateRun(run.id, guild.id, {
        status: failures.length ? 'partial' : 'reverted',
        applied_steps: [...remaining].reverse(),
      });
      await i.editReply(
        failures.length
          ? (spanish
              ? 'Playbook revertido parcialmente. Los pasos restantes requieren revisión manual: '
              : 'Playbook partially reverted. Remaining steps need manual review: ') +
              failures.join('; ')
          : spanish
            ? 'Playbook revertido correctamente. Todos los cambios se restauraron en orden inverso.'
            : 'Playbook reverted successfully. All changes were restored in reverse order.',
      );
    } catch (error) {
      await i.editReply(
        (spanish ? 'No se pudo deshacer el playbook: ' : 'Could not undo playbook: ') +
          (error instanceof Error ? error.message : 'Unexpected error'),
      );
    }
    return true;
  }
  const key = i.options.getString('name', true) as PlaybookKey;
  if (!(key in DEFINITIONS)) {
    await replyError(i, { en: 'Unknown playbook.', es: 'Playbook desconocido.' });
    return true;
  }
  const steps = buildPlaybookPlan(key);
  const needsRoles = steps.includes('remove-roles') || steps.includes('lockdown');
  const needsChannels = steps.includes('lockdown');
  if (
    (needsRoles && !i.memberPermissions?.has(PermissionFlagsBits.ManageRoles)) ||
    (needsChannels && !i.memberPermissions?.has(PermissionFlagsBits.ManageChannels))
  ) {
    await i.editReply(
      isSpanish
        ? 'Este playbook requiere Gestionar roles' +
            (needsChannels ? ' y Gestionar canales' : '') +
            ' para ejecutarse de forma reversible.'
        : 'This playbook requires Manage Roles' +
            (needsChannels ? ' and Manage Channels' : '') +
            ' to run reversibly.',
    );
    return true;
  }

  const targetOption = i.options.getUser('target');
  if (DEFINITIONS[key].needsTarget && !targetOption) {
    await i.editReply(
      isSpanish
        ? 'Este playbook necesita un miembro objetivo: Contener nuke requiere una persona; ' +
            'Bot sospechoso requiere una cuenta de bot. Contener raid se aplica a todo el servidor.'
        : 'This playbook needs a target member: Contain nuke requires a human; ' +
            'Suspicious bot requires a bot account. Contain raid applies to the whole server.',
    );
    return true;
  }
  try {
    const target = await resolveTarget(guild, key, targetOption?.id ?? null);
    const snapshot = await createSnapshot(guild, key, target);
    pending.set(i.id, {
      guildId: guild.id,
      actorId: i.user.id,
      key,
      targetId: target?.id ?? null,
      createdAt: Date.now(),
    });

    const item = getDefinition(key, isSpanish ? 'es' : 'en');
    const labels: Record<Step, string> = {
      'remove-roles': isSpanish
        ? 'Cuarentena: retirar roles gestionables del objetivo'
        : 'Quarantine: remove manageable roles from target',
      lockdown: isSpanish
        ? 'Bloquear escritura en canales compatibles'
        : 'Lock down writable channels',
      'pause-invites': isSpanish ? 'Pausar invitaciones del servidor' : 'Pause server invitations',
    };
    const description = isSpanish
      ? 'Vista previa. Nada se ha modificado. La confirmación volverá a validar los permisos ' +
        'y el estado actual.'
      : 'Preview only. Nothing has changed. Confirmation will revalidate permissions ' +
        'and current state.';
    const planText = buildPlaybookPlan(key, snapshot.invitePauseAvailable)
      .map((step, index) => index + 1 + '. ' + labels[step])
      .join('\n');
    const skippedInviteNotice =
      !snapshot.invitePauseAvailable && DEFINITIONS[key].steps.includes('pause-invites')
        ? isSpanish
          ? 'Pausa de invitaciones omitida: Hexguard no tiene Gestionar servidor (opcional).' +
            fullInviteHint(true)
          : 'Invite pausing skipped: Hexguard does not have Manage Server (optional).' +
            fullInviteHint(false)
        : '';
    const embed = new EmbedBuilder()
      .setColor(0xe67e22)
      .setTitle('Hexguard · ' + item.label)
      .setDescription([description, planText, skippedInviteNotice].filter(Boolean).join('\n\n'))
      .addFields(
        {
          name: isSpanish ? 'Táctica' : 'Tactic',
          value: formatSecurityTactic(item.tactic, isSpanish ? 'es' : 'en'),
          inline: true,
        },
        {
          name: isSpanish ? 'Roles a retirar' : 'Roles to remove',
          value: String(snapshot.removedRoleIds.length),
          inline: true,
        },
        {
          name: isSpanish ? 'Canales' : 'Channels',
          value: String(snapshot.channels.length),
          inline: true,
        },
        {
          name: isSpanish ? 'Objetivo' : 'Target',
          value: target ? '<@' + target.id + '>' : isSpanish ? 'Servidor completo' : 'Whole server',
          inline: true,
        },
      )
      .setFooter({
        text: isSpanish
          ? 'Manual por defecto · Nunca se ejecuta automáticamente'
          : 'Manual by default · Never runs automatically',
      });

    await i.editReply({
      embeds: [embed],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId('playbook:apply:' + encodePlaybookState(i.id, pending.get(i.id)!))
            .setLabel(isSpanish ? 'Aplicar' : 'Apply')
            .setEmoji(buttonEmoji('ok'))
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId('playbook:cancel:' + encodePlaybookState(i.id, pending.get(i.id)!))
            .setLabel(isSpanish ? 'Cancelar' : 'Cancel')
            .setEmoji(buttonEmoji('no'))
            .setStyle(ButtonStyle.Secondary),
        ),
      ],
    });
  } catch (error) {
    await i.editReply(
      (isSpanish ? 'No se pudo preparar el playbook: ' : 'Could not prepare playbook: ') +
        (error instanceof Error ? error.message : 'Unexpected error'),
    );
  }

  return true;
}

export async function handlePlaybookButton(i: ButtonInteraction) {
  const [, mode, id, ...stateParts] = i.customId.split(':');
  const decoded = i.guild ? decodePlaybookState([id, ...stateParts], i.guild.id) : null;
  // Prefer in-memory state; fall back to the state encoded in the button.
  const lookup = (key: string) =>
    pending.get(key) ?? (decoded && !consumed.has(key) ? decoded.entry : undefined);
  const isSpanish = i.locale.toLowerCase().startsWith('es');
  if (!i.guild || !canManage(i)) {
    await i.reply({
      content: isSpanish
        ? 'Necesitas Gestionar servidor en el servidor de origen.'
        : 'Manage Server access in the originating server is required.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (mode === 'cancel') {
    const entry = lookup(id);
    if (!entry || entry.actorId !== i.user.id) {
      await i.reply({
        content: isSpanish
          ? 'Esta vista previa no está disponible o pertenece a otro moderador.'
          : 'This playbook preview is unavailable or belongs to another moderator.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    pending.delete(id);
    consumed.add(id);
    await i.update({
      content: isSpanish
        ? 'Playbook cancelado. No se ha cambiado nada en el servidor.'
        : 'Playbook cancelled. No server changes were made.',
      embeds: [],
      components: [],
    });
    return;
  }

  if (mode === 'apply') {
    const entry = lookup(id);
    const spanish = i.locale.toLowerCase().startsWith('es');
    if (
      !entry ||
      entry.guildId !== i.guild.id ||
      entry.actorId !== i.user.id ||
      Date.now() - entry.createdAt > PREVIEW_TTL_MS
    ) {
      pending.delete(id);
      await i.reply({
        content: spanish
          ? 'La vista previa ha caducado. Ejecuta /playbook preview de nuevo.' +
            expiryRef(id, entry, i)
          : 'This preview expired. Run /playbook preview again.' + expiryRef(id, entry, i),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await i.update({
      content: spanish
        ? 'Confirma expresamente la aplicación del playbook. Todavía no se ha cambiado nada.'
        : 'Explicitly confirm applying this playbook. No changes have been made yet.',
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId('playbook:confirm:' + encodePlaybookState(id, entry))
            .setLabel(spanish ? 'Confirmar aplicación' : 'Confirm apply')
            .setEmoji(buttonEmoji('ok'))
            .setStyle(ButtonStyle.Danger),
          new ButtonBuilder()
            .setCustomId('playbook:cancel:' + encodePlaybookState(id, entry))
            .setLabel(spanish ? 'Cancelar' : 'Cancel')
            .setEmoji(buttonEmoji('no'))
            .setStyle(ButtonStyle.Secondary),
        ),
      ],
    });
    return;
  }

  if (mode === 'confirm') {
    const entry = lookup(id);
    if (
      !entry ||
      entry.guildId !== i.guild.id ||
      entry.actorId !== i.user.id ||
      Date.now() - entry.createdAt > PREVIEW_TTL_MS
    ) {
      pending.delete(id);
      await i.reply({
        content: isSpanish
          ? 'La vista previa ha caducado. Ejecuta /playbook preview de nuevo.' +
            expiryRef(id, entry, i)
          : 'This preview expired. Run /playbook preview again.' + expiryRef(id, entry, i),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const requiredSteps = buildPlaybookPlan(entry.key);
    if (
      (requiredSteps.includes('lockdown') &&
        (!i.memberPermissions?.has(PermissionFlagsBits.ManageChannels) ||
          !i.memberPermissions?.has(PermissionFlagsBits.ManageRoles))) ||
      (requiredSteps.includes('remove-roles') &&
        !i.memberPermissions?.has(PermissionFlagsBits.ManageRoles))
    ) {
      await i.reply({
        content: isSpanish
          ? 'Necesitas Gestionar canales y Gestionar roles para confirmar este playbook.'
          : 'Manage Channels and Manage Roles are required to confirm this playbook.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    pending.delete(id);
    consumed.add(id);
    await i.deferUpdate();
    let run: Run | null = null;
    const applied: Step[] = [];

    try {
      const target = await resolveTarget(i.guild, entry.key, entry.targetId);
      const snapshot = await createSnapshot(i.guild, entry.key, target);
      run = {
        id: randomUUID(),
        guild_id: i.guild.id,
        playbook_key: entry.key,
        tactic: getPlaybookTactic(entry.key),
        actor_id: i.user.id,
        target_id: entry.targetId,
        status: 'prepared',
        snapshot,
        applied_steps: [],
      };

      // Persist every before-state before the first Discord mutation.
      await saveRun(run);
      await updateRun(run.id, i.guild.id, { status: 'applying' });
      for (const step of buildPlaybookPlan(entry.key, snapshot.invitePauseAvailable)) {
        await applyStep(i.guild, step, snapshot, entry.targetId, i.user.id);
        applied.push(step);
        await updateRun(run.id, i.guild.id, { applied_steps: [...applied] });
      }
      await updateRun(run.id, i.guild.id, {
        status: 'applied',
        applied_steps: [...applied],
      });

      const label = getDefinition(
        entry.key,
        i.locale.toLowerCase().startsWith('es') ? 'es' : 'en',
      ).label;
      await editOutcome(i, {
        content:
          (isSpanish ? 'Playbook aplicado: ' : 'Playbook applied: ') +
          label +
          '. ' +
          (isSpanish ? 'ID de ejecución: ' : 'Run ID: ') +
          run.id,
        embeds: i.message.embeds,
        components: [
          buttonRow(
            'playbook:undo:' + run.id,
            isSpanish ? 'Deshacer playbook' : 'Undo playbook',
            ButtonStyle.Success,
          ),
        ],
      });
    } catch (error) {
      const failures: string[] = [];
      if (run) {
        for (const step of [...applied].reverse()) {
          try {
            await undoStep(i.guild, step, run.snapshot, run.target_id, i.user.id);
          } catch (undoError) {
            failures.push(
              step + ': ' + (undoError instanceof Error ? undoError.message : 'rollback failed'),
            );
          }
        }
        await updateRun(run.id, i.guild.id, {
          status: failures.length ? 'partial' : 'rolled_back',
          applied_steps: failures.length ? [...applied] : [],
        }).catch(() => undefined);
      }

      await editOutcome(i, {
        content:
          (isSpanish ? 'Falló el playbook: ' : 'Playbook failed: ') +
          (error instanceof Error ? error.message : 'Unexpected error') +
          (failures.length
            ? (isSpanish ? '\nLa reversión quedó incompleta: ' : '\nRollback incomplete: ') +
              failures.join('; ')
            : isSpanish
              ? '\nLos pasos aplicados se revirtieron cuando fue posible.'
              : '\nApplied steps were rolled back where possible.'),
        embeds: i.message.embeds,
        components:
          failures.length && run
            ? [
                buttonRow(
                  'playbook:undo:' + run.id,
                  isSpanish ? 'Deshacer playbook' : 'Undo playbook',
                  ButtonStyle.Success,
                ),
              ]
            : [],
      });
    }
    return;
  }

  if (mode === 'undo') {
    await i.deferUpdate();
    try {
      const run = await getRun(id, i.guild.id);
      if (!run || !['applied', 'partial', 'reverting'].includes(run.status)) {
        throw new Error(
          isSpanish
            ? 'Este playbook no está disponible, ha caducado o ya se ha revertido.'
            : 'This playbook is unavailable, expired, or already reverted.',
        );
      }
      if (run.actor_id !== i.user.id && i.user.id !== i.guild.ownerId) {
        throw new Error(
          isSpanish
            ? 'Solo quien confirmó este playbook o el propietario del servidor puede deshacerlo.'
            : 'Only the moderator who confirmed this playbook or the server owner can undo it.',
        );
      }

      if (!(await claimRunForUndo(run.id, i.guild.id)))
        throw new Error(
          isSpanish
            ? 'Este playbook ya se está deshaciendo o ya se deshizo.'
            : 'This playbook is already being undone or was undone.',
        );
      const remaining: Step[] = [];
      const failures: string[] = [];
      for (const step of [...run.applied_steps].reverse()) {
        try {
          await undoStep(i.guild, step, run.snapshot, run.target_id, i.user.id);
        } catch (error) {
          failures.push(step + ': ' + (error instanceof Error ? error.message : 'restore failed'));
          remaining.push(step);
        }
      }

      await updateRun(run.id, i.guild.id, {
        status: failures.length ? 'partial' : 'reverted',
        applied_steps: [...remaining].reverse(),
      });
      await editOutcome(i, {
        content: failures.length
          ? (isSpanish
              ? 'Playbook revertido parcialmente. Los pasos restantes requieren revisión manual: '
              : 'Playbook partially reverted. Remaining steps need manual review: ') +
            failures.join('; ')
          : isSpanish
            ? 'Playbook revertido. Todos los cambios se restauraron en orden inverso.'
            : 'Playbook reverted successfully. All changes were restored in reverse order.',
        embeds: i.message.embeds,
        components: failures.length
          ? [
              buttonRow(
                'playbook:undo:' + run.id,
                isSpanish ? 'Deshacer playbook' : 'Undo playbook',
                ButtonStyle.Success,
              ),
            ]
          : [],
      });
    } catch (error) {
      await editOutcome(i, {
        content:
          (isSpanish ? 'No se pudo deshacer el playbook: ' : 'Could not undo playbook: ') +
          (error instanceof Error ? error.message : 'Unexpected error'),
        embeds: i.message.embeds,
        components: [],
      });
    }
  }
}

/** Undoable playbook runs for /playbook undo autocomplete, newest first. */
export async function listUndoablePlaybookRuns(
  guildId: string,
): Promise<{ id: string; playbook_key: string; created_at: string }[]> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return [];
  const rows = await databaseRequest(
    'security_playbooks?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&status=in.(applied,partial)&expires_at=gt.' +
      encodeURIComponent(new Date().toISOString()) +
      '&select=id,playbook_key,created_at&order=created_at.desc&limit=25',
  );
  return Array.isArray(rows) ? rows : [];
}
