/**
 * Safe moderation phase 2: the member gets the reason by DM before a ban, kick or timeout, with an
 * appeal button for bans and timeouts. The appeal opens a form in DMs and lands in the staff log
 * channel with Accept / Deny buttons. Servers can turn DMs or appeals off with /modroles notices.
 * No DMs while panic or a raid lockdown is on, or when moderation turns into a burst.
 */
import {
  ActionRowBuilder,
  AuditLogEvent,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Client,
  type Guild,
  type ModalSubmitInteraction,
} from 'discord.js';
import { disableAllButtons } from './button-utils.js';
import { emoji } from './emojis.js';
import { getTempMode, logChannel } from './guild-modes.js';
import { attributeBotAction, isModerator, setBeforeModerationAction } from './moderation.js';
import {
  claimAppeal,
  closeOpenCases,
  getModCase,
  getModSettings,
  listModRoles,
  resolveAppeal,
  updateModCase,
  type ModCase,
  type ModCaseKind,
} from './moderation-store.js';
import { getActiveRaidLockdown } from './raid-store.js';
import { getTicketDepartment, getTicketSettings, isTicketStaffMember } from './tickets.js';

export const NOTICE_BURST_LIMIT = 5;
export const NOTICE_BURST_WINDOW_MS = 60_000;
export const MAX_APPEAL_LENGTH = 1000;

const recentNotices = new Map<string, number[]>();

/** True when this guild already sent NOTICE_BURST_LIMIT notices in the last minute. */
export function noticeBurst(guildId: string, now = Date.now()): boolean {
  const list = (recentNotices.get(guildId) ?? []).filter((t) => now - t < NOTICE_BURST_WINDOW_MS);
  if (list.length >= NOTICE_BURST_LIMIT) {
    recentNotices.set(guildId, list);
    return true;
  }
  list.push(now);
  recentNotices.set(guildId, list);
  return false;
}

export function canAppeal(kind: ModCaseKind) {
  return kind === 'ban' || kind === 'timeout';
}

const guildEs = (guild: Guild) => guild.preferredLocale?.toLowerCase().startsWith('es') ?? false;

export function buildNoticeEmbed(input: {
  guildName: string;
  kind: ModCaseKind;
  reason: string | null;
  caseNumber: number;
  expiresAt: Date | null;
  es: boolean;
  appealable: boolean;
}) {
  const { es } = input;
  const title: Partial<Record<ModCaseKind, [string, string]>> = {
    ban: ['You were banned from ', 'Te han baneado de '],
    kick: ['You were kicked from ', 'Te han expulsado de '],
    timeout: ['You were timed out in ', 'Te han aislado en '],
  };
  const lines = [
    (es ? 'Motivo: ' : 'Reason: ') + (input.reason ?? (es ? 'no se indicó' : 'none given')),
    (es ? 'Caso: #' : 'Case: #') + input.caseNumber,
  ];
  if (input.expiresAt)
    lines.push(
      (es ? 'Termina: ' : 'Ends: ') + '<t:' + Math.floor(input.expiresAt.getTime() / 1000) + ':R>',
    );
  lines.push(
    input.appealable
      ? es
        ? 'Si crees que es un error, puedes apelar una vez con el botón de abajo.'
        : 'If you think this is a mistake, you can appeal once with the button below.'
      : input.kind === 'kick'
        ? es
          ? 'Puedes volver a entrar si tienes una invitación.'
          : 'You can rejoin if you have an invite.'
        : '',
  );
  return new EmbedBuilder()
    .setColor(input.kind === 'kick' ? 0xe67e22 : input.kind === 'ban' ? 0xe74c3c : 0xf1c40f)
    .setTitle(((title[input.kind] ?? ['', ''])[es ? 1 : 0] + input.guildName).slice(0, 256))
    .setDescription(lines.filter(Boolean).join('\n'))
    .setFooter({
      text: es
        ? 'Mensaje automático de Hexguard en nombre del staff del servidor'
        : "Automatic message from Hexguard on behalf of the server's staff",
    });
}

export const appealOpenId = (guildId: string, caseNumber: number) =>
  'modappeal:open:' + guildId + ':' + caseNumber;

async function appealsOpen(guild: Guild) {
  const settings = await getModSettings(guild.id).catch(() => ({ dmNotices: true, appeals: true }));
  if (!settings.appeals) return false;
  // Reuses the ticket appeal department: if staff paused appeals there, the button is not offered.
  const dept = await getTicketDepartment(guild.id, 'appeal').catch(() => null);
  return !dept || dept.status !== 'paused';
}

/** Sends the reason DM before the action. Returns 'sent' | 'failed' | 'off' | null (skipped). */
export async function sendModerationNotice(input: {
  guild: Guild;
  kind: ModCaseKind;
  targetId: string;
  reason: string | null;
  caseNumber: number;
  expiresAt: Date | null;
}): Promise<string | null> {
  const { guild } = input;
  const settings = await getModSettings(guild.id).catch(() => ({ dmNotices: true, appeals: true }));
  if (!settings.dmNotices) return 'off';
  // Mass raids: no DM storms from the bot (and no help to raiders probing the server).
  if (getTempMode(guild.id, 'panic')) return null;
  if (await getActiveRaidLockdown(guild.id).catch(() => null)) return null;
  if (noticeBurst(guild.id)) return null;
  const user = await guild.client.users.fetch(input.targetId).catch(() => null);
  if (!user || user.bot) return null;
  const es = guildEs(guild);
  const appealable = canAppeal(input.kind) && (await appealsOpen(guild));
  const components = appealable
    ? [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(appealOpenId(guild.id, input.caseNumber))
            .setStyle(ButtonStyle.Secondary)
            .setLabel(es ? 'Apelar' : 'Appeal'),
        ),
      ]
    : [];
  const sent = await user
    .send({
      embeds: [
        buildNoticeEmbed({
          guildName: guild.name,
          kind: input.kind,
          reason: input.reason,
          caseNumber: input.caseNumber,
          expiresAt: input.expiresAt,
          es,
          appealable,
        }),
      ],
      components,
      allowedMentions: { parse: [] },
    })
    .catch(() => null);
  return sent ? 'sent' : 'failed';
}

export function installModerationNotices() {
  setBeforeModerationAction(sendModerationNotice);
}

// ---------- appeal interactions ----------

function parseId(customId: string) {
  const [, action, a, b] = customId.split(':');
  return { action, a, b };
}

async function caseFor(client: Client, guildId: string, caseNumber: number) {
  const guild = client.guilds.cache.get(guildId) ?? null;
  const modCase = guild ? await getModCase(guildId, caseNumber).catch(() => null) : null;
  return { guild, modCase };
}

const userEs = (locale: string) => locale.toLowerCase().startsWith('es');

export async function handleModAppealInteraction(
  i: ButtonInteraction | ModalSubmitInteraction,
): Promise<boolean> {
  if (!i.customId.startsWith('modappeal:')) return false;
  const { action, a, b } = parseId(i.customId);
  const es = userEs(i.locale);
  try {
    if (action === 'open' && i.isButton()) await openAppeal(i, a, Number(b), es);
    else if (action === 'submit' && i.isModalSubmit()) await submitAppeal(i, a, Number(b), es);
    else if ((action === 'accept' || action === 'deny') && i.isButton())
      await decideAppeal(i, action, Number(a), es);
  } catch (error) {
    console.warn('Moderation appeal interaction failed:', error);
    const content =
      emoji('warning') +
      (es ? ' No se pudo completar. Inténtalo más tarde.' : " Couldn't complete that. Try later.");
    if (i.deferred || i.replied) await i.editReply({ content }).catch(() => undefined);
    else await i.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => undefined);
  }
  return true;
}

function appealRefusal(modCase: ModCase | null, userId: string, es: boolean): string | null {
  if (!modCase || modCase.targetId !== userId || !canAppeal(modCase.kind))
    return es ? 'Este caso ya no existe.' : 'This case no longer exists.';
  if (modCase.appealStatus)
    return es ? 'Ya apelaste este caso.' : 'You already appealed this case.';
  if (modCase.expiredAt) return es ? 'Esta medida ya terminó.' : 'This action already ended.';
  return null;
}

async function openAppeal(i: ButtonInteraction, guildId: string, caseNumber: number, es: boolean) {
  const { guild, modCase } = await caseFor(i.client, guildId, caseNumber);
  const refusal = guild
    ? appealRefusal(modCase, i.user.id, es)
    : es
      ? 'Servidor no disponible.'
      : 'Server unavailable.';
  if (refusal || !guild || !(await appealsOpen(guild))) {
    await i.reply({
      content:
        emoji('info') +
        ' ' +
        (refusal ??
          (es ? 'Las apelaciones están cerradas ahora mismo.' : 'Appeals are closed right now.')),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  await i.showModal(
    new ModalBuilder()
      .setCustomId('modappeal:submit:' + guildId + ':' + caseNumber)
      .setTitle((es ? 'Apelar caso #' : 'Appeal case #') + caseNumber)
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder()
            .setCustomId('text')
            .setLabel(es ? '¿Por qué debería revisarse?' : 'Why should it be reviewed?')
            .setStyle(TextInputStyle.Paragraph)
            .setMinLength(20)
            .setMaxLength(MAX_APPEAL_LENGTH)
            .setRequired(true),
        ),
      ),
  );
}

export function appealDecisionRow(caseNumber: number, es: boolean, disabled = false) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('modappeal:accept:' + caseNumber)
      .setStyle(ButtonStyle.Success)
      .setLabel(es ? 'Aceptar y retirar' : 'Accept and lift')
      .setDisabled(disabled),
    new ButtonBuilder()
      .setCustomId('modappeal:deny:' + caseNumber)
      .setStyle(ButtonStyle.Danger)
      .setLabel(es ? 'Denegar' : 'Deny')
      .setDisabled(disabled),
  );
}

async function submitAppeal(
  i: ModalSubmitInteraction,
  guildId: string,
  caseNumber: number,
  es: boolean,
) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const { guild, modCase } = await caseFor(i.client, guildId, caseNumber);
  const refusal = guild
    ? appealRefusal(modCase, i.user.id, es)
    : es
      ? 'Servidor no disponible.'
      : 'Server unavailable.';
  if (refusal || !guild || !modCase) {
    await i.editReply({ content: emoji('info') + ' ' + refusal });
    return;
  }
  const channel = await logChannel(guild).catch(() => null);
  if (!channel) {
    await i.editReply({
      content:
        emoji('warning') +
        (es
          ? ' Este servidor no tiene canal para recibir apelaciones. Contacta con su staff.'
          : 'This server has no channel to receive appeals. Contact its staff.'),
    });
    return;
  }
  if (!(await claimAppeal(modCase))) {
    await i.editReply({
      content:
        emoji('info') + (es ? ' Ya apelaste este caso.' : ' You already appealed this case.'),
    });
    return;
  }
  const text = i.fields.getTextInputValue('text').trim().slice(0, MAX_APPEAL_LENGTH);
  const staffEs = guildEs(guild);
  await channel.send({
    embeds: [
      new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle((staffEs ? 'Apelación · caso #' : 'Appeal · case #') + caseNumber)
        .setDescription(
          [
            (staffEs ? 'Miembro: ' : 'Member: ') + '<@' + i.user.id + '> (' + i.user.id + ')',
            (staffEs ? 'Medida: ' : 'Action: ') + modCase.kind,
            (staffEs ? 'Motivo original: ' : 'Original reason: ') + (modCase.reason ?? '-'),
            '',
            text,
          ].join('\n'),
        )
        .setTimestamp(),
    ],
    components: [appealDecisionRow(caseNumber, staffEs)],
    allowedMentions: { parse: [] },
  });
  await i.editReply({
    content:
      emoji('ok') +
      (es
        ? ' Apelación enviada al staff. Recibirás su respuesta por DM.'
        : ' Appeal sent to the staff. You will get their answer by DM.'),
  });
}

async function decideAppeal(
  i: ButtonInteraction,
  decision: 'accept' | 'deny',
  caseNumber: number,
  es: boolean,
) {
  const guild = i.guild;
  if (!guild) return;
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const member = await guild.members.fetch(i.user.id).catch(() => null);
  const modRoleIds = await listModRoles(guild.id).catch(() => [] as string[]);
  const ticketStaff = await getTicketSettings(guild.id)
    .then((s) => s.staff_role_ids)
    .catch(() => [] as string[]);
  const roleIds = member ? [...member.roles.cache.keys()] : [];
  const allowed =
    isModerator({
      actorId: i.user.id,
      ownerId: guild.ownerId,
      actorIsAdmin: Boolean(member?.permissions.has(PermissionFlagsBits.Administrator)),
      actorHasNativePermission: Boolean(member?.permissions.has(PermissionFlagsBits.BanMembers)),
      actorRoleIds: roleIds,
      modRoleIds,
      actorTopPosition: 0,
      botId: guild.client.user.id,
      botTopPosition: 0,
    }) || isTicketStaffMember(ticketStaff, roleIds);
  if (!allowed) {
    await i.editReply({
      content:
        emoji('no') +
        (es ? ' Solo el staff puede decidir apelaciones.' : ' Only staff can decide appeals.'),
    });
    return;
  }
  const modCase = await getModCase(guild.id, caseNumber);
  if (!modCase || !(await resolveAppeal(modCase, decision === 'accept' ? 'accepted' : 'denied'))) {
    await i.editReply({
      content:
        emoji('info') +
        (es ? ' Esta apelación ya está resuelta.' : ' This appeal was already decided.'),
    });
    await i.message
      .edit({ components: disableAllButtons(i.message.components) })
      .catch(() => undefined);
    return;
  }
  let lifted = false;
  if (decision === 'accept' && !modCase.expiredAt) {
    const audit = ('Hexguard appeal accepted by ' + i.user.tag + ' · case #' + caseNumber).slice(
      0,
      512,
    );
    if (modCase.kind === 'ban') {
      attributeBotAction(guild.id, AuditLogEvent.MemberBanRemove, modCase.targetId, i.user.id);
      lifted = Boolean(await guild.bans.remove(modCase.targetId, audit).catch(() => null));
      if (lifted) await closeOpenCases(guild.id, modCase.targetId, 'ban').catch(() => undefined);
    } else if (modCase.kind === 'timeout') {
      const target = await guild.members.fetch(modCase.targetId).catch(() => null);
      attributeBotAction(guild.id, AuditLogEvent.MemberUpdate, modCase.targetId, i.user.id);
      lifted = Boolean(target && (await target.timeout(null, audit).catch(() => null)));
      if (lifted)
        await closeOpenCases(guild.id, modCase.targetId, 'timeout').catch(() => undefined);
    }
    await updateModCase(modCase, {
      expired_at: lifted ? new Date().toISOString() : modCase.expiredAt,
      notes: [
        ...modCase.notes,
        {
          by: i.user.id,
          at: new Date().toISOString(),
          text: 'Appeal accepted' + (lifted ? '; action lifted.' : '.'),
        },
      ],
    }).catch(() => undefined);
  } else {
    await updateModCase(modCase, {
      notes: [
        ...modCase.notes,
        {
          by: i.user.id,
          at: new Date().toISOString(),
          text: 'Appeal ' + (decision === 'accept' ? 'accepted.' : 'denied.'),
        },
      ],
    }).catch(() => undefined);
  }
  const memberEs = guildEs(guild);
  const user = await guild.client.users.fetch(modCase.targetId).catch(() => null);
  const dm = await user
    ?.send({
      content:
        decision === 'accept'
          ? memberEs
            ? emoji('ok') +
              ' Tu apelación del caso #' +
              caseNumber +
              ' en ' +
              guild.name +
              ' fue aceptada' +
              (lifted ? ' y la medida se ha retirado.' : '.')
            : emoji('ok') +
              ' Your appeal for case #' +
              caseNumber +
              ' in ' +
              guild.name +
              ' was accepted' +
              (lifted ? ' and the action was lifted.' : '.')
          : memberEs
            ? emoji('no') +
              ' Tu apelación del caso #' +
              caseNumber +
              ' en ' +
              guild.name +
              ' fue denegada.'
            : emoji('no') +
              ' Your appeal for case #' +
              caseNumber +
              ' in ' +
              guild.name +
              ' was denied.',
      allowedMentions: { parse: [] },
    })
    .catch(() => null);
  await i.message
    .edit({ components: disableAllButtons(i.message.components) })
    .catch(() => undefined);
  await i.message
    .reply({
      content:
        (decision === 'accept' ? emoji('ok') : emoji('no')) +
        ' ' +
        (decision === 'accept'
          ? memberEs
            ? 'Aceptada'
            : 'Accepted'
          : memberEs
            ? 'Denegada'
            : 'Denied') +
        (memberEs ? ' por ' : ' by ') +
        '<@' +
        i.user.id +
        '>' +
        (decision === 'accept' && !lifted && !modCase.expiredAt
          ? memberEs
            ? ' · no se pudo retirar la medida, revísalo a mano'
            : " · couldn't lift the action, check it by hand"
          : '') +
        (dm
          ? ''
          : memberEs
            ? ' · no se le pudo avisar por DM'
            : " · they couldn't be notified by DM"),
      allowedMentions: { parse: [] },
    })
    .catch(() => undefined);
  await i.editReply({ content: emoji('ok') + (es ? ' Hecho.' : ' Done.') });
}
