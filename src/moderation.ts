/**
 * Safe moderation: /ban /kick /timeout /unban /case /modroles.
 *
 * Hexguard performs the action, so a mod role needs no Ban/Kick/Moderate permission of its own.
 * Every action the bot takes for a mod is attributed back to that mod in Anti-nuke, so a
 * compromised mod account cannot mass-ban through the bot: it hits the same limits as a manual
 * ban and is contained the same way.
 */
import {
  AuditLogEvent,
  EmbedBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
} from 'discord.js';
import { emoji } from './emojis.js';
import { emptyCaseHistoryMessage } from './reply.js';
import { CommandCooldowns, commandCooldownKey, formatCommandCooldownMessage } from './raid.js';
import { logChannel } from './guild-modes.js';
import {
  addModCaseNote,
  addModRole,
  cleanReason,
  closeOpenCases,
  createModCase,
  getModCase,
  getModSettings,
  setModSettings,
  listModRoles,
  listUserCases,
  removeModRole,
  updateModCase,
  type ModCase,
  type ModCaseKind,
} from './moderation-store.js';

export const MODERATION_COMMANDS = ['ban', 'kick', 'timeout', 'unban', 'case', 'modroles'] as const;
/** Commands that check mod roles themselves, so the global Manage Server gate must let them pass. */
export function checksOwnPermissions(commandName: string) {
  return (
    commandName !== 'modroles' && (MODERATION_COMMANDS as readonly string[]).includes(commandName)
  );
}
export const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;
export const MAX_TEMP_BAN_MS = 365 * 24 * 60 * 60 * 1000;
export const MIN_TEMP_BAN_MS = 60 * 1000;
const MODROLES_COOLDOWN_MS = 10_000;
const modRolesCooldowns = new CommandCooldowns();

// ---------- Anti-nuke attribution ----------

const ATTRIBUTION_TTL_MS = 60_000;
const attributions = new Map<string, { modId: string; at: number }>();
const attributionKey = (guildId: string, action: AuditLogEvent, targetId: string) =>
  guildId + ':' + action + ':' + targetId;

/** Remember that the bot's next audit-log action on this target was requested by a mod. */
export function attributeBotAction(
  guildId: string,
  action: AuditLogEvent,
  targetId: string,
  modId: string,
  now = Date.now(),
) {
  for (const [key, value] of attributions)
    if (now - value.at > ATTRIBUTION_TTL_MS) attributions.delete(key);
  attributions.set(attributionKey(guildId, action, targetId), { modId, at: now });
}

/** The mod behind one of the bot's own audit-log entries, if any (consumed once). */
export function takeBotActionAttribution(
  guildId: string,
  action: AuditLogEvent,
  targetId: string | null | undefined,
  now = Date.now(),
): string | null {
  if (!targetId) return null;
  const key = attributionKey(guildId, action, targetId);
  const found = attributions.get(key);
  attributions.delete(key);
  return found && now - found.at <= ATTRIBUTION_TTL_MS ? found.modId : null;
}

// ---------- permission checks ----------

export type ModCheckInput = {
  actorId: string;
  ownerId: string;
  actorIsAdmin: boolean;
  actorHasNativePermission: boolean;
  actorRoleIds: string[];
  modRoleIds: string[];
  actorTopPosition: number;
  botId: string;
  botTopPosition: number;
  botHasPermission: boolean;
  target: { id: string; topPosition: number; isMember: boolean } | null;
};

export type ModCheckFailure =
  | 'not-mod'
  | 'bot-missing-permission'
  | 'self'
  | 'owner'
  | 'bot'
  | 'above-actor'
  | 'above-bot'
  | 'not-member';

export function isModerator(input: Omit<ModCheckInput, 'target' | 'botHasPermission'>): boolean {
  return (
    input.actorId === input.ownerId ||
    input.actorIsAdmin ||
    input.actorHasNativePermission ||
    input.actorRoleIds.some((id) => input.modRoleIds.includes(id))
  );
}

export function checkModeration(
  input: ModCheckInput,
  requireMember: boolean,
): ModCheckFailure | null {
  if (!isModerator(input)) return 'not-mod';
  if (!input.botHasPermission) return 'bot-missing-permission';
  const target = input.target;
  if (!target) return requireMember ? 'not-member' : null;
  if (target.id === input.actorId) return 'self';
  if (target.id === input.ownerId) return 'owner';
  if (target.id === input.botId) return 'bot';
  if (!target.isMember) return requireMember ? 'not-member' : null;
  if (input.actorId !== input.ownerId && target.topPosition >= input.actorTopPosition)
    return 'above-actor';
  if (target.topPosition >= input.botTopPosition) return 'above-bot';
  return null;
}

const failureText: Record<ModCheckFailure, [string, string]> = {
  'not-mod': [
    'Only the owner, admins or a Hexguard mod role can do this. An admin can add one with /modroles add.',
    'Solo el dueño, los admins o un rol de mod de Hexguard pueden hacerlo. Un admin puede añadirlo con /modroles add.',
  ],
  'bot-missing-permission': [
    'Hexguard is missing the Discord permission for this action.',
    'A Hexguard le falta el permiso de Discord para esta acción.',
  ],
  self: ["You can't do this to yourself.", 'No puedes hacerte esto a ti mismo.'],
  owner: ["The server owner can't be moderated.", 'Al dueño del servidor no se le puede moderar.'],
  bot: ["Hexguard can't moderate itself.", 'Hexguard no puede moderarse a sí mismo.'],
  'above-actor': [
    'Their highest role is equal to or above yours.',
    'Su rol más alto es igual o superior al tuyo.',
  ],
  'above-bot': [
    "Their highest role is equal to or above Hexguard's. Move Hexguard's role higher.",
    'Su rol más alto es igual o superior al de Hexguard. Sube el rol de Hexguard.',
  ],
  'not-member': ['That user is not in this server.', 'Ese usuario no está en este servidor.'],
};

// ---------- durations ----------

/** "10m", "2h", "3d", "1w", "90s" or a bare number of minutes. Returns ms, 0, or null if invalid. */
export function parseDuration(input: string): number | null {
  const text = input.trim().toLowerCase().replace(/\s+/g, '');
  if (text === '0') return 0;
  const match = /^(\d{1,5})(s|m|min|h|d|w)?$/.exec(text);
  if (!match) return null;
  const value = Number(match[1]);
  const unit = match[2] ?? 'm';
  const ms =
    unit === 's'
      ? value * 1000
      : unit === 'h'
        ? value * 3_600_000
        : unit === 'd'
          ? value * 86_400_000
          : unit === 'w'
            ? value * 604_800_000
            : value * 60_000;
  return ms > 0 ? ms : null;
}

export function formatDuration(ms: number, es: boolean): string {
  const units: [number, string, string, string, string][] = [
    [604_800_000, 'week', 'weeks', 'semana', 'semanas'],
    [86_400_000, 'day', 'days', 'día', 'días'],
    [3_600_000, 'hour', 'hours', 'hora', 'horas'],
    [60_000, 'minute', 'minutes', 'minuto', 'minutos'],
    [1000, 'second', 'seconds', 'segundo', 'segundos'],
  ];
  for (const [size, en1, enN, es1, esN] of units)
    if (ms >= size && ms % size === 0) {
      const n = ms / size;
      return n + ' ' + (es ? (n === 1 ? es1 : esN) : n === 1 ? en1 : enN);
    }
  return Math.round(ms / 60_000) + (es ? ' minutos' : ' minutes');
}

// ---------- helpers ----------

const kindLabel: Record<ModCaseKind, [string, string]> = {
  ban: ['Ban', 'Baneo'],
  kick: ['Kick', 'Expulsión'],
  timeout: ['Timeout', 'Aislamiento'],
  unban: ['Unban', 'Desbaneo'],
  untimeout: ['Timeout removed', 'Aislamiento retirado'],
};

const kindColor: Record<ModCaseKind, number> = {
  ban: 0xe74c3c,
  kick: 0xe67e22,
  timeout: 0xf1c40f,
  unban: 0x2ecc71,
  untimeout: 0x2ecc71,
};

function auditReason(modTag: string, modId: string, reason: string | null) {
  return ('Hexguard mod: ' + modTag + ' (' + modId + ')' + (reason ? ' · ' + reason : '')).slice(
    0,
    512,
  );
}

export function caseEmbed(modCase: ModCase, es: boolean) {
  const label = kindLabel[modCase.kind][es ? 1 : 0];
  const lines = [
    (es ? 'Miembro: ' : 'Member: ') + '<@' + modCase.targetId + '> (' + modCase.targetId + ')',
    (es ? 'Mod: ' : 'Mod: ') + '<@' + modCase.moderatorId + '>',
    (es ? 'Motivo: ' : 'Reason: ') + (modCase.reason ?? (es ? 'sin motivo' : 'no reason given')),
  ];
  if (modCase.expiresAt)
    lines.push(
      (es ? 'Hasta: ' : 'Until: ') +
        '<t:' +
        Math.floor(new Date(modCase.expiresAt).getTime() / 1000) +
        ':f>' +
        (modCase.expiredAt ? (es ? ' (terminado)' : ' (ended)') : ''),
    );
  if (modCase.dmStatus)
    lines.push((es ? 'Aviso por DM: ' : 'DM notice: ') + dmStatusText(modCase.dmStatus, es));
  const embed = new EmbedBuilder()
    .setColor(kindColor[modCase.kind])
    .setTitle((es ? 'Caso #' : 'Case #') + modCase.caseNumber + ' · ' + label)
    .setDescription(lines.join('\n'))
    .setTimestamp(new Date(modCase.createdAt));
  if (modCase.notes.length)
    embed.addFields({
      name: es ? 'Notas del staff' : 'Staff notes',
      value: modCase.notes
        .slice(-5)
        .map(
          (n) => '• <@' + n.by + '> <t:' + Math.floor(Date.parse(n.at) / 1000) + ':R>: ' + n.text,
        )
        .join('\n')
        .slice(0, 1024),
    });
  return embed;
}

function dmStatusText(status: string, es: boolean) {
  if (status === 'sent') return es ? 'enviado' : 'sent';
  if (status === 'off') return es ? 'desactivado' : 'off';
  return es ? 'no se pudo entregar' : 'could not be delivered';
}

async function postCaseLog(guild: Guild, modCase: ModCase) {
  const channel = await logChannel(guild).catch(() => null);
  if (!channel) return;
  const es = guild.preferredLocale?.toLowerCase().startsWith('es') ?? false;
  await channel
    .send({ embeds: [caseEmbed(modCase, es)], allowedMentions: { parse: [] } })
    .catch(() => undefined);
}

function topPosition(member: GuildMember | null | undefined) {
  return member?.roles.highest.position ?? 0;
}

async function reply(i: ChatInputCommandInteraction, content: string, embeds: EmbedBuilder[] = []) {
  const payload = { content, embeds, allowedMentions: { parse: [] as [] } };
  if (i.deferred || i.replied) await i.editReply(payload);
  else await i.reply({ ...payload, flags: MessageFlags.Ephemeral });
}

// ---------- the action hook (phase 2 adds the DM before the action) ----------

export type BeforeActionHook = (input: {
  guild: Guild;
  kind: ModCaseKind;
  targetId: string;
  reason: string | null;
  caseNumber: number;
  expiresAt: Date | null;
}) => Promise<string | null>;

let beforeAction: BeforeActionHook | null = null;
/** Lets the notice module DM the member before the action (once kicked, a DM often fails). */
export function setBeforeModerationAction(hook: BeforeActionHook | null) {
  beforeAction = hook;
}

// ---------- command handler ----------

export async function handleModerationCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (!(MODERATION_COMMANDS as readonly string[]).includes(i.commandName)) return false;
  const guild = i.guild;
  if (!guild) return true;
  const es = i.locale.toLowerCase().startsWith('es');
  const modRolesKey = commandCooldownKey(guild.id, i.user.id, i.commandName);
  if (i.commandName === 'modroles') {
    modRolesCooldowns.prune();
    const left = modRolesCooldowns.remaining(modRolesKey, MODROLES_COOLDOWN_MS);
    if (left > 0) {
      await reply(
        i,
        emoji('warning') +
          ' ' +
          formatCommandCooldownMessage(Math.ceil((Date.now() + left) / 1000), es),
      );
      return true;
    }
  }
  if (!i.deferred && !i.replied) await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    if (i.commandName === 'modroles') {
      const succeeded = await handleModRoles(i, guild, es);
      if (succeeded && ['add', 'remove'].includes(i.options.getSubcommand()))
        modRolesCooldowns.claim(modRolesKey, MODROLES_COOLDOWN_MS);
    } else if (i.commandName === 'case') await handleCase(i, guild, es);
    else await handleAction(i, guild, es);
  } catch (error) {
    console.warn('Moderation command failed in ' + guild.id + ':', error);
    await reply(
      i,
      emoji('warning') +
        (es
          ? ' No se pudo completar. Inténtalo de nuevo en un momento.'
          : " Couldn't complete that. Try again in a moment."),
    ).catch(() => undefined);
  }
  return true;
}

async function actorContext(i: ChatInputCommandInteraction, guild: Guild) {
  const actor = await guild.members.fetch(i.user.id).catch(() => null);
  const me = guild.members.me ?? (await guild.members.fetchMe());
  const modRoleIds = await listModRoles(guild.id).catch(() => [] as string[]);
  return { actor, me, modRoleIds };
}

async function handleAction(i: ChatInputCommandInteraction, guild: Guild, es: boolean) {
  const command = i.commandName as 'ban' | 'kick' | 'timeout' | 'unban';
  const reason = cleanReason(i.options.getString('reason'));
  const { actor, me, modRoleIds } = await actorContext(i, guild);
  const needed =
    command === 'kick'
      ? PermissionFlagsBits.KickMembers
      : command === 'timeout'
        ? PermissionFlagsBits.ModerateMembers
        : PermissionFlagsBits.BanMembers;

  let targetId: string;
  let targetMember: GuildMember | null = null;
  if (command === 'unban') {
    targetId = (i.options.getString('user_id', true) ?? '').trim();
    if (!/^\d{17,20}$/.test(targetId)) {
      await reply(i, emoji('no') + (es ? ' Ese ID no es válido.' : " That ID isn't valid."));
      return;
    }
  } else {
    const user = i.options.getUser('user', true);
    targetId = user.id;
    targetMember = await guild.members.fetch(user.id).catch(() => null);
  }

  let durationMs = 0;
  if (command === 'timeout') {
    const parsed = parseDuration(i.options.getString('duration', true));
    if (parsed === null || parsed > MAX_TIMEOUT_MS) {
      await reply(
        i,
        emoji('no') +
          (es
            ? ' Duración no válida. Usa por ejemplo 10m, 2h o 3d, hasta 28 días (0 lo quita).'
            : ' Invalid duration. Use e.g. 10m, 2h or 3d, up to 28 days (0 removes it).'),
      );
      return;
    }
    durationMs = parsed;
  }

  let banMs = 0;
  if (command === 'ban') {
    const raw = i.options.getString('duration');
    if (raw && raw.trim()) {
      const parsed = parseDuration(raw);
      if (parsed === null || parsed < MIN_TEMP_BAN_MS || parsed > MAX_TEMP_BAN_MS) {
        await reply(
          i,
          emoji('no') +
            (es
              ? ' Duración no válida. Usa por ejemplo 1d, 7d o 2w, de 1 minuto a 365 días, o déjalo vacío para un baneo permanente.'
              : ' Invalid duration. Use e.g. 1d, 7d or 2w, from 1 minute to 365 days, or leave it empty for a permanent ban.'),
        );
        return;
      }
      banMs = parsed;
    }
  }

  const failure = checkModeration(
    {
      actorId: i.user.id,
      ownerId: guild.ownerId,
      actorIsAdmin: Boolean(actor?.permissions.has(PermissionFlagsBits.Administrator)),
      actorHasNativePermission: Boolean(actor?.permissions.has(needed)),
      actorRoleIds: actor ? [...actor.roles.cache.keys()] : [],
      modRoleIds,
      actorTopPosition: topPosition(actor),
      botId: me.id,
      botTopPosition: topPosition(me),
      botHasPermission: me.permissions.has(needed),
      target:
        command === 'unban'
          ? null
          : { id: targetId, topPosition: topPosition(targetMember), isMember: !!targetMember },
    },
    command === 'kick' || command === 'timeout',
  );
  if (failure) {
    await reply(i, emoji('no') + ' ' + failureText[failure][es ? 1 : 0]);
    return;
  }

  const kind: ModCaseKind =
    command === 'timeout' && durationMs === 0 ? 'untimeout' : (command as ModCaseKind);
  const expiresAt =
    command === 'timeout' && durationMs > 0
      ? new Date(Date.now() + durationMs)
      : command === 'ban' && banMs > 0
        ? new Date(Date.now() + banMs)
        : null;

  if (command === 'unban') {
    const ban = await guild.bans.fetch(targetId).catch(() => null);
    if (!ban) {
      await reply(
        i,
        emoji('info') + (es ? ' Ese usuario no está baneado.' : " That user isn't banned."),
      );
      return;
    }
  }

  // Number the case first so the DM and the audit log can name it.
  const modCase = await createModCase({
    guildId: guild.id,
    kind,
    targetId,
    moderatorId: i.user.id,
    reason,
    expiresAt,
  }).catch((error) => {
    console.warn('Moderation case could not be saved in ' + guild.id + ':', error);
    return null;
  });

  let dmStatus: string | null = null;
  if (beforeAction && modCase && (kind === 'ban' || kind === 'kick' || kind === 'timeout'))
    dmStatus = await beforeAction({
      guild,
      kind,
      targetId,
      reason,
      caseNumber: modCase.caseNumber,
      expiresAt,
    }).catch(() => 'failed');

  const audit = auditReason(i.user.tag, i.user.id, reason);
  try {
    if (command === 'ban') {
      attributeBotAction(guild.id, AuditLogEvent.MemberBanAdd, targetId, i.user.id);
      const days = i.options.getInteger('delete_days') ?? 0;
      await guild.bans.create(targetId, {
        reason: audit,
        deleteMessageSeconds: Math.max(0, Math.min(7, days)) * 86_400,
      });
    } else if (command === 'kick') {
      attributeBotAction(guild.id, AuditLogEvent.MemberKick, targetId, i.user.id);
      await targetMember!.kick(audit);
    } else if (command === 'timeout') {
      attributeBotAction(guild.id, AuditLogEvent.MemberUpdate, targetId, i.user.id);
      await targetMember!.timeout(durationMs > 0 ? durationMs : null, audit);
      if (durationMs === 0)
        await closeOpenCases(guild.id, targetId, 'timeout').catch(() => undefined);
    } else {
      attributeBotAction(guild.id, AuditLogEvent.MemberBanRemove, targetId, i.user.id);
      await guild.bans.remove(targetId, audit);
      await closeOpenCases(guild.id, targetId, 'ban').catch(() => undefined);
    }
  } catch (error) {
    console.warn('Moderation action failed in ' + guild.id + ':', error);
    for (const action of [
      AuditLogEvent.MemberBanAdd,
      AuditLogEvent.MemberKick,
      AuditLogEvent.MemberUpdate,
      AuditLogEvent.MemberBanRemove,
    ])
      takeBotActionAttribution(guild.id, action, targetId);
    if (modCase)
      await updateModCase(modCase, {
        notes: [
          ...modCase.notes,
          { by: me.id, at: new Date().toISOString(), text: 'Discord refused the action.' },
        ],
        expired_at: new Date().toISOString(),
      }).catch(() => undefined);
    await reply(
      i,
      emoji('warning') +
        (es
          ? ' Discord rechazó la acción. Revisa la jerarquía de roles y los permisos de Hexguard.'
          : " Discord refused the action. Check the role order and Hexguard's permissions."),
    );
    return;
  }

  // A new ban or timeout replaces any earlier temporary one, so an old expiry can't lift it.
  if (modCase && (kind === 'ban' || kind === 'timeout'))
    await closeOpenCases(guild.id, targetId, kind, fetch, modCase.id).catch(() => undefined);

  let saved = modCase;
  if (modCase && dmStatus)
    saved = (await updateModCase(modCase, { dm_status: dmStatus }).catch(() => null)) ?? modCase;
  if (saved) await postCaseLog(guild, saved);

  const who = '<@' + targetId + '>';
  const done: Record<ModCaseKind, [string, string]> = {
    ban: banMs
      ? [
          'Banned ' + who + ' for ' + formatDuration(banMs, false),
          'Baneado ' + who + ' durante ' + formatDuration(banMs, true),
        ]
      : ['Banned ' + who, 'Baneado ' + who],
    kick: ['Kicked ' + who, 'Expulsado ' + who],
    timeout: [
      'Timed out ' + who + ' for ' + formatDuration(durationMs, false),
      'Aislado ' + who + ' durante ' + formatDuration(durationMs, true),
    ],
    unban: ['Unbanned ' + who, 'Desbaneado ' + who],
    untimeout: ['Removed the timeout for ' + who, 'Quitado el aislamiento de ' + who],
  };
  await reply(
    i,
    emoji('ok') +
      ' ' +
      done[kind][es ? 1 : 0] +
      (saved
        ? (es ? ' · caso #' : ' · case #') + saved.caseNumber
        : es
          ? ' · el caso no se pudo guardar'
          : ' · the case could not be saved') +
      (dmStatus === 'failed'
        ? es
          ? ' · no se le pudo avisar por DM'
          : " · their DMs are closed, so they weren't notified"
        : dmStatus === 'sent'
          ? es
            ? ' · avisado por DM'
            : ' · notified by DM'
          : '') +
      '.',
  );
}

async function handleCase(i: ChatInputCommandInteraction, guild: Guild, es: boolean) {
  const { actor, me, modRoleIds } = await actorContext(i, guild);
  const allowed = isModerator({
    actorId: i.user.id,
    ownerId: guild.ownerId,
    actorIsAdmin: Boolean(actor?.permissions.has(PermissionFlagsBits.Administrator)),
    actorHasNativePermission: Boolean(
      actor?.permissions.any([
        PermissionFlagsBits.BanMembers,
        PermissionFlagsBits.KickMembers,
        PermissionFlagsBits.ModerateMembers,
      ]),
    ),
    actorRoleIds: actor ? [...actor.roles.cache.keys()] : [],
    modRoleIds,
    actorTopPosition: topPosition(actor),
    botId: me.id,
    botTopPosition: topPosition(me),
  });
  if (!allowed) {
    await reply(i, emoji('no') + ' ' + failureText['not-mod'][es ? 1 : 0]);
    return;
  }
  const sub = i.options.getSubcommand();
  if (sub === 'history') {
    const user = i.options.getUser('user', true);
    const cases = await listUserCases(guild.id, user.id, 10);
    if (!cases.length) {
      await reply(i, emoji('info') + ' ' + emptyCaseHistoryMessage(user.id, es));
      return;
    }
    const lines = cases.map(
      (c) =>
        '**#' +
        c.caseNumber +
        '** ' +
        kindLabel[c.kind][es ? 1 : 0] +
        ' · <t:' +
        Math.floor(Date.parse(c.createdAt) / 1000) +
        ':f> · ' +
        (c.reason ?? (es ? 'sin motivo' : 'no reason')).slice(0, 80),
    );
    await reply(i, '', [
      new EmbedBuilder()
        .setColor(0x35dfca)
        .setTitle((es ? 'Casos de ' : 'Cases for ') + user.username + ' (' + cases.length + ')')
        .setDescription(lines.join('\n').slice(0, 4000)),
    ]);
    return;
  }
  const number = i.options.getInteger('number', true);
  const modCase = await getModCase(guild.id, number);
  if (!modCase) {
    await reply(
      i,
      emoji('info') +
        (es
          ? ' No hay caso #' + number + ' (los casos se borran a los 90 días).'
          : ' There is no case #' + number + ' (cases are deleted after 90 days).'),
    );
    return;
  }
  if (sub === 'view') {
    await reply(i, '', [caseEmbed(modCase, es)]);
    return;
  }
  if (sub === 'note') {
    const result = await addModCaseNote(modCase, i.user.id, i.options.getString('text', true));
    if (result === 'full') {
      await reply(
        i,
        emoji('warning') +
          (es ? ' El caso ya tiene el máximo de 20 notas.' : ' This case already has 20 notes.'),
      );
      return;
    }
    await reply(
      i,
      emoji('ok') + (es ? ' Nota añadida al caso #' : ' Note added to case #') + number + '.',
      result ? [caseEmbed(result, es)] : [],
    );
    return;
  }
  const updated = await updateModCase(modCase, {
    reason: cleanReason(i.options.getString('reason', true)),
  });
  await reply(
    i,
    emoji('ok') +
      (es ? ' Motivo del caso #' : ' Reason updated on case #') +
      number +
      (es ? ' actualizado.' : '.'),
    updated ? [caseEmbed(updated, es)] : [],
  );
}

async function handleModRoles(
  i: ChatInputCommandInteraction,
  guild: Guild,
  es: boolean,
): Promise<boolean> {
  const actor = await guild.members.fetch(i.user.id).catch(() => null);
  if (i.user.id !== guild.ownerId && !actor?.permissions.has(PermissionFlagsBits.ManageGuild)) {
    await reply(
      i,
      emoji('no') + (es ? ' Necesitas Gestionar servidor.' : ' You need Manage Server.'),
    );
    return false;
  }
  const sub = i.options.getSubcommand();
  if (sub === 'notices') {
    const dm = i.options.getBoolean('dm');
    const appeals = i.options.getBoolean('appeals');
    const patch: { dmNotices?: boolean; appeals?: boolean } = {};
    if (dm !== null) patch.dmNotices = dm;
    if (appeals !== null) patch.appeals = appeals;
    const now = Object.keys(patch).length
      ? await setModSettings(guild.id, patch, i.user.id)
      : await getModSettings(guild.id);
    const on = (v: boolean) => (v ? (es ? 'activado' : 'on') : es ? 'desactivado' : 'off');
    await reply(
      i,
      emoji('info') +
        (es ? ' DM con el motivo: ' : ' Reason DM: ') +
        on(now.dmNotices) +
        (es ? ' · Apelaciones: ' : ' · Appeals: ') +
        on(now.appeals) +
        (es
          ? '\nLas apelaciones llegan al canal de alertas de Hexguard. No se envían DMs durante panic, un lockdown de raid o ráfagas de moderación.'
          : '\nAppeals arrive in the Hexguard alert channel. No DMs are sent during panic, a raid lockdown or moderation bursts.'),
    );
    return true;
  }
  if (sub === 'list') {
    const roles = await listModRoles(guild.id);
    await reply(
      i,
      roles.length
        ? emoji('info') +
            (es ? ' Roles de mod (' : ' Mod roles (') +
            roles.length +
            '): ' +
            roles.map((r) => '<@&' + r + '>').join(', ') +
            (es
              ? '\nPueden usar /ban, /kick, /timeout, /unban y /case sin permisos peligrosos en el rol. Sus acciones cuentan para los límites de Anti-nuke.'
              : '\nThey can use /ban, /kick, /timeout, /unban and /case without dangerous permissions on the role. Their actions count toward Anti-nuke limits.')
        : emoji('info') +
            (es
              ? ' Todavía no hay roles de mod. Añade uno con /modroles add.'
              : ' No mod roles yet. Add one with /modroles add.'),
    );
    return true;
  }
  const role = i.options.getRole('role', true);
  if (role.id === guild.id || ('managed' in role && role.managed)) {
    await reply(
      i,
      emoji('no') +
        (es
          ? ' Elige un rol normal (no @everyone ni el rol de un bot).'
          : ' Pick a normal role (not @everyone or a bot role).'),
    );
    return false;
  }
  if (sub === 'add') {
    // A mod role can ban through Hexguard, so Manage Server alone must not hand it out.
    if (i.user.id !== guild.ownerId && !actor?.permissions.has(PermissionFlagsBits.Administrator)) {
      await reply(
        i,
        emoji('no') +
          (es
            ? ' Solo el dueño o un administrador puede añadir un rol de mod.'
            : ' Only the owner or an administrator can add a mod role.'),
      );
      return false;
    }
    const result = await addModRole(guild.id, role.id, i.user.id);
    const text: Record<typeof result, [string, string]> = {
      added: [
        'Added <@&' +
          role.id +
          '> as a mod role. It needs no Ban/Kick permissions: Hexguard acts for it, and every action counts toward Anti-nuke limits.',
        'Añadido <@&' +
          role.id +
          '> como rol de mod. No necesita permisos de banear/expulsar: Hexguard actúa por él y cada acción cuenta para los límites de Anti-nuke.',
      ],
      exists: [
        '<@&' + role.id + '> is already a mod role.',
        '<@&' + role.id + '> ya es un rol de mod.',
      ],
      full: ['You can have up to 10 mod roles.', 'Puedes tener hasta 10 roles de mod.'],
    };
    await reply(
      i,
      (result === 'added' ? emoji('ok') : emoji('info')) + ' ' + text[result][es ? 1 : 0],
    );
    return result === 'added';
  }
  const removed = await removeModRole(guild.id, role.id);
  await reply(
    i,
    removed
      ? emoji('ok') +
          (es ? ' Quitado <@&' : ' Removed <@&') +
          role.id +
          (es ? '> de los roles de mod.' : '> from the mod roles.')
      : emoji('info') +
          ' <@&' +
          role.id +
          (es ? '> no era un rol de mod.' : "> wasn't a mod role."),
  );
  return removed;
}
