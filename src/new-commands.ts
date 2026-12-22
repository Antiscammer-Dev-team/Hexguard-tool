import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  PermissionFlagsBits,
  SnowflakeUtil,
  StringSelectMenuBuilder,
  UserFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
  type Invite,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { listApprovedInvitesIfInstalled } from './approved-invites.js';
import { emoji } from './emojis.js';
import { getAntiNukeSettings, getGuildSnapshot, listGuildSnapshots } from './dashboard-api.js';
import { formatReply, isSpanishLocale, replyError, replyInfo } from './reply.js';
import { getPartnerBot } from './partner-bots.js';
import { optionalPermissionMessage } from './commands/helpers.js';

const COLOR = 0x172b3a;
const MAX_FIELD = 1024;

/** Joins lines into one embed field value, adding "+N more" instead of cutting a line. */
export function fitLines(lines: string[], spanish: boolean, max = MAX_FIELD): string {
  if (!lines.length) return '—';
  const out: string[] = [];
  let length = 0;
  for (let index = 0; index < lines.length; index++) {
    const rest = lines.length - index;
    const more = '\n' + (spanish ? '+' + rest + ' más' : '+' + rest + ' more');
    if (length + lines[index].length + 1 + more.length > max) {
      out.push(more.trim());
      break;
    }
    out.push(lines[index]);
    length += lines[index].length + 1;
  }
  return out.join('\n');
}

// ---------------------------------------------------------------- /whocan

export const WHOCAN_PERMISSIONS = {
  Administrator: { en: 'Administrator', es: 'Administrador' },
  BanMembers: { en: 'Ban Members', es: 'Banear miembros' },
  KickMembers: { en: 'Kick Members', es: 'Expulsar miembros' },
  ManageRoles: { en: 'Manage Roles', es: 'Gestionar roles' },
  ManageChannels: { en: 'Manage Channels', es: 'Gestionar canales' },
  ManageWebhooks: { en: 'Manage Webhooks', es: 'Gestionar webhooks' },
  ManageGuild: { en: 'Manage Server', es: 'Gestionar servidor' },
} as const;
export type WhoCanPermission = keyof typeof WHOCAN_PERMISSIONS;

/** True when the bitfield grants the permission directly or through Administrator. */
export function grants(bits: bigint, permission: WhoCanPermission): boolean {
  const flag = PermissionFlagsBits[permission];
  return (bits & PermissionFlagsBits.Administrator) !== 0n || (bits & flag) === flag;
}

/** Explains when a member listing is incomplete after a best-effort fetch. */
export function memberCacheNotice(
  memberCount: number,
  cachedCount: number,
  spanish: boolean,
): string | null {
  if (memberCount <= cachedCount) return null;
  return spanish
    ? 'Recuento incompleto: faltan miembros en caché.'
    : 'Incomplete count: some members are not cached.';
}

async function handleWhoCan(i: ChatInputCommandInteraction, guild: Guild) {
  const spanish = isSpanishLocale(i.locale);
  const permission = i.options.getString('permission', true) as WhoCanPermission;
  if (!(permission in WHOCAN_PERMISSIONS)) {
    await replyError(i, { en: 'Unknown permission.', es: 'Permiso desconocido.' });
    return;
  }
  const label = WHOCAN_PERMISSIONS[permission];
  const [roles, members] = await Promise.all([
    guild.roles.fetch().catch(() => guild.roles.cache),
    guild.members.fetch().catch(() => guild.members.cache),
  ]);
  const roleLines = [...roles.values()]
    .filter((role) => role.id !== guild.id && grants(role.permissions.bitfield, permission))
    .sort((a, b) => b.position - a.position)
    .map(
      (role) =>
        '<@&' +
        role.id +
        '>' +
        (role.managed ? (spanish ? ' · rol de bot' : ' · bot role') : '') +
        (role.permissions.has(PermissionFlagsBits.Administrator) && permission !== 'Administrator'
          ? spanish
            ? ' · vía Administrador'
            : ' · via Administrator'
          : ''),
    );
  const everyone = roles.get(guild.id);
  const holders = [...members.values()].filter(
    (member) => member.id === guild.ownerId || grants(member.permissions.bitfield, permission),
  );
  const describe = (member: GuildMember) =>
    '<@' +
    member.id +
    '>' +
    (member.id === guild.ownerId ? (spanish ? ' · propietario' : ' · owner') : '');
  const humans = holders.filter((member) => !member.user.bot).map(describe);
  const bots = holders.filter((member) => member.user.bot).map(describe);
  const uncachedNotice = memberCacheNotice(guild.memberCount, members.size, spanish);
  const uncachedField = uncachedNotice
    ? [{ name: spanish ? 'Miembros no en caché' : 'Members not cached', value: uncachedNotice }]
    : [];
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(
      emoji('key') +
        ' ' +
        (spanish ? '¿Quién puede: ' : 'Who can: ') +
        (spanish ? label.es : label.en) +
        (spanish ? '?' : ''),
    )
    .setDescription(
      (everyone && grants(everyone.permissions.bitfield, permission)
        ? emoji('critical') +
          (spanish
            ? ' **@everyone tiene este permiso: cualquiera puede usarlo.**\n\n'
            : ' **@everyone has this permission: anyone can use it.**\n\n')
        : '') +
        (spanish
          ? 'Cuantas menos cuentas lo tengan, menos daño puede hacer una cuenta robada.'
          : 'The fewer accounts hold it, the less damage a stolen account can do.'),
    )
    .addFields(
      {
        name: (spanish ? 'Roles' : 'Roles') + ' (' + roleLines.length + ')',
        value: fitLines(roleLines, spanish),
      },
      {
        name: (spanish ? 'Miembros' : 'Members') + ' (' + humans.length + ')',
        value: fitLines(humans, spanish),
      },
      { name: 'Bots (' + bots.length + ')', value: fitLines(bots, spanish) },
      ...uncachedField,
    );
  await i.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
}

// ---------------------------------------------------------------- /botcheck

const DANGEROUS_INVITE_BITS: { flag: bigint; en: string; es: string }[] = [
  { flag: PermissionFlagsBits.Administrator, en: 'Administrator', es: 'Administrador' },
  { flag: PermissionFlagsBits.ManageGuild, en: 'Manage Server', es: 'Gestionar servidor' },
  { flag: PermissionFlagsBits.ManageRoles, en: 'Manage Roles', es: 'Gestionar roles' },
  { flag: PermissionFlagsBits.ManageChannels, en: 'Manage Channels', es: 'Gestionar canales' },
  { flag: PermissionFlagsBits.BanMembers, en: 'Ban Members', es: 'Banear miembros' },
  { flag: PermissionFlagsBits.KickMembers, en: 'Kick Members', es: 'Expulsar miembros' },
  { flag: PermissionFlagsBits.ManageWebhooks, en: 'Manage Webhooks', es: 'Gestionar webhooks' },
  { flag: PermissionFlagsBits.MentionEveryone, en: 'Mention @everyone', es: 'Mencionar @everyone' },
];

/** Reads client_id and permissions from a Discord OAuth2 invite URL. */
export function parseBotInvite(
  url: string,
): { clientId: string | null; permissions: bigint | null } | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (!/(^|\.)discord(app)?\.com$/i.test(parsed.hostname)) return null;
  const clientId = parsed.searchParams.get('client_id');
  const raw = parsed.searchParams.get('permissions');
  return {
    clientId: clientId && /^\d{17,20}$/.test(clientId) ? clientId : null,
    permissions: raw && /^\d{1,20}$/.test(raw) ? BigInt(raw) : null,
  };
}

export function dangerousInviteBits(bits: bigint, spanish: boolean): string[] {
  return DANGEROUS_INVITE_BITS.filter((d) => (bits & d.flag) === d.flag).map((d) =>
    spanish ? d.es : d.en,
  );
}

export function accountAgeDays(id: string, now = Date.now()): number {
  return Math.floor((now - Number(SnowflakeUtil.timestampFrom(id))) / 86_400_000);
}

/** User-facing partner recognition line shared by guild and user-install botcheck. */
export function botCheckPartnerLine(id: string, spanish: boolean): string | null {
  const partner = getPartnerBot(id);
  if (!partner) return null;
  return spanish
    ? '🤝 **Partner de Hexguard: de confianza para el equipo de Hexguard desde ' +
        partner.since +
        '**'
    : '🤝 **Hexguard partner: trusted by the Hexguard team since ' + partner.since + '**';
}

/** /botcheck. `guild` is null when run from a DM or a server without Hexguard (user install). */
export async function handleBotCheck(
  i: ChatInputCommandInteraction,
  guild: Guild | null,
  extraLine?: string,
) {
  const spanish = isSpanishLocale(i.locale);
  const inviteUrl = i.options.getString('invite_url');
  const invite = inviteUrl ? parseBotInvite(inviteUrl) : null;
  if (inviteUrl && !invite) {
    await replyError(i, {
      en: 'That is not a discord.com invite link.',
      es: 'Eso no es un enlace de invitación de discord.com.',
    });
    return;
  }
  const id = (i.options.getString('bot_id') ?? invite?.clientId ?? '').trim();
  if (!/^\d{17,20}$/.test(id)) {
    await replyError(i, {
      en: 'Give a bot ID (17–20 digits) or an invite link that contains client_id.',
      es: 'Indica un ID de bot (17–20 dígitos) o un enlace de invitación con client_id.',
    });
    return;
  }
  const user = await i.client.users.fetch(id, { force: true }).catch(() => null);
  if (!user) {
    await replyError(i, {
      en: 'No Discord account found with that ID.',
      es: 'No existe ninguna cuenta de Discord con ese ID.',
    });
    return;
  }
  const notes: string[] = [];
  const partnerLine = botCheckPartnerLine(user.id, spanish);
  if (partnerLine) notes.push(partnerLine);
  const age = accountAgeDays(user.id);
  const verified = user.flags?.has(UserFlags.VerifiedBot) ?? false;
  if (!user.bot)
    notes.push(
      emoji('critical') +
        (spanish
          ? ' **No es un bot**: es una cuenta de usuario.'
          : ' **Not a bot**: this is a user account.'),
    );
  notes.push(
    (verified ? emoji('verified') : emoji('warning')) +
      ' ' +
      (verified
        ? spanish
          ? 'Bot verificado por Discord.'
          : 'Verified by Discord.'
        : spanish
          ? 'No verificado (normal en bots pequeños, pero revisa quién lo hizo).'
          : 'Not verified (normal for small bots, but check who made it).'),
  );
  notes.push(
    (age < 30 ? emoji('warning') : emoji('ok')) +
      ' ' +
      (spanish ? 'Cuenta creada hace ' + age + ' días.' : 'Account created ' + age + ' days ago.') +
      (age < 30 ? (spanish ? ' Muy nueva: más cuidado.' : ' Very new: take extra care.') : ''),
  );
  if (
    guild &&
    (guild.members.cache.has(user.id) || (await guild.members.fetch(user.id).catch(() => null)))
  )
    notes.push(
      emoji('info') + (spanish ? ' Ya está en este servidor.' : ' Already in this server.'),
    );
  if (invite?.clientId && invite.clientId !== user.id)
    notes.push(
      emoji('critical') +
        (spanish
          ? ' El enlace es de **otro** bot distinto al ID.'
          : ' The invite link is for a **different** bot than the ID.'),
    );
  if (invite?.permissions !== null && invite?.permissions !== undefined) {
    const risky = dangerousInviteBits(invite.permissions, spanish);
    notes.push(
      (risky.length ? emoji('warning') : emoji('ok')) +
        ' ' +
        (risky.length
          ? (spanish
              ? 'El enlace pide permisos peligrosos: '
              : 'The link asks for dangerous permissions: ') +
            risky.join(', ') +
            '.'
          : spanish
            ? 'El enlace no pide permisos peligrosos.'
            : 'The link asks for no dangerous permissions.'),
    );
    if ((invite.permissions & PermissionFlagsBits.Administrator) !== 0n)
      notes.push(
        emoji('info') +
          (spanish
            ? ' Casi ningún bot necesita Administrador. Si lo añades, quita esa casilla en la pantalla de invitación.'
            : ' Almost no bot needs Administrator. If you add it, untick that box on the invite screen.'),
      );
  } else if (!inviteUrl) {
    notes.push(
      emoji('info') +
        (spanish
          ? ' Pega también su enlace de invitación en `invite_url` para revisar los permisos que pide.'
          : ' Also paste its invite link in `invite_url` to review the permissions it asks for.'),
    );
  }
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(emoji('bot') + ' ' + (spanish ? 'Revisión de bot: ' : 'Bot check: ') + user.username)
    .setThumbnail(user.displayAvatarURL())
    .setDescription((extraLine ? [...notes, '', extraLine] : notes).join('\n'))
    .setFooter({ text: 'ID ' + user.id });
  await i.editReply({ embeds: [embed] });
}

// ---------------------------------------------------------------- /invites audit

const STAFF_BITS = [
  PermissionFlagsBits.Administrator,
  PermissionFlagsBits.ManageGuild,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.ModerateMembers,
];

export function isStaffBits(bits: bigint): boolean {
  return STAFF_BITS.some((flag) => (bits & flag) === flag);
}

export type InviteClass = 'revoke' | 'staff-permanent' | 'ok';

/**
 * Revoke offers go only to permanent or unlimited invites whose creator left or is not staff.
 * Permanent or unlimited invites from current staff are never auto-offered: the owner decides,
 * since they may be published on a website or YouTube.
 */
export function classifyInvite(input: {
  permanent: boolean;
  unlimited: boolean;
  creatorPresent: boolean;
  creatorIsStaff: boolean;
  /** Approved in the dashboard: never offered for revoking. */
  approved?: boolean;
}): InviteClass {
  if (input.approved) return 'ok';
  const risky = input.permanent || input.unlimited;
  if (!risky) return 'ok';
  if (!input.creatorPresent || !input.creatorIsStaff) return 'revoke';
  return 'staff-permanent';
}

type PendingRevoke = { guildId: string; userId: string; codes: string[]; createdAt: number };
const pendingRevokes = new Map<string, PendingRevoke>();
const REVOKE_TTL = 10 * 60 * 1000;

function prunePending(now = Date.now()) {
  for (const [token, pending] of pendingRevokes)
    if (now - pending.createdAt > REVOKE_TTL) pendingRevokes.delete(token);
}

function inviteLine(invite: Invite, spanish: boolean): string {
  const tags = [
    invite.maxAge === 0 ? (spanish ? 'permanente' : 'permanent') : null,
    invite.maxUses === 0 ? (spanish ? 'usos ilimitados' : 'unlimited uses') : null,
    (invite.uses ?? 0) + (spanish ? ' usos' : ' uses'),
  ].filter(Boolean);
  return (
    '`' +
    invite.code +
    '` · ' +
    (invite.inviterId
      ? '<@' + invite.inviterId + '>'
      : spanish
        ? 'creador desconocido'
        : 'unknown creator') +
    (invite.channelId ? ' · <#' + invite.channelId + '>' : '') +
    ' · ' +
    tags.join(', ')
  );
}

async function logToHexLogs(guild: Guild, text: string) {
  try {
    const settings = await getAntiNukeSettings(guild.id);
    if (!settings.logChannelId) return;
    const channel = await guild.channels.fetch(settings.logChannelId).catch(() => null);
    if (channel?.isTextBased())
      await channel.send({ content: text, allowedMentions: { parse: [] } });
  } catch (error) {
    console.warn('Invite audit log failed:', error);
  }
}

async function handleInvitesAudit(i: ChatInputCommandInteraction, guild: Guild) {
  const spanish = isSpanishLocale(i.locale);
  const me = guild.members.me ?? (await guild.members.fetchMe());
  if (!me.permissions.has(PermissionFlagsBits.ManageGuild)) {
    await i.editReply(optionalPermissionMessage('Manage Server', spanish));
    return;
  }
  const invites = [...(await guild.invites.fetch()).values()];
  if (!invites.length) {
    await replyInfo(i, {
      en: 'This server has no active invites.',
      es: 'Este servidor no tiene invitaciones activas.',
    });
    return;
  }
  // An unreadable list stops the command: an approved invite must never be offered for revoking.
  const approved = await listApprovedInvitesIfInstalled(guild.id);
  const members = await guild.members.fetch();
  const revoke: Invite[] = [];
  const staffPermanent: Invite[] = [];
  for (const invite of invites) {
    if (invite.inviterId === i.client.user.id) continue;
    const creator = invite.inviterId ? members.get(invite.inviterId) : undefined;
    const kind = classifyInvite({
      permanent: invite.maxAge === 0,
      unlimited: invite.maxUses === 0,
      creatorPresent: Boolean(creator),
      creatorIsStaff: creator ? isStaffBits(creator.permissions.bitfield) : false,
      approved: approved.has(invite.code),
    });
    if (kind === 'revoke') revoke.push(invite);
    if (kind === 'staff-permanent') staffPermanent.push(invite);
  }
  const top = [...invites].sort((a, b) => (b.uses ?? 0) - (a.uses ?? 0)).slice(0, 5);
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(emoji('invite') + ' ' + (spanish ? 'Auditoría de invitaciones' : 'Invite audit'))
    .setDescription(
      spanish
        ? invites.length +
            (invites.length === 1 ? ' invitación activa' : ' invitaciones activas') +
            '. Nada se borra sin tu confirmación.'
        : invites.length +
            (invites.length === 1 ? ' active invite' : ' active invites') +
            '. Nothing is revoked without your confirmation.',
    )
    .addFields(
      {
        name:
          emoji('warning') +
          ' ' +
          (spanish ? 'Recomendado revocar' : 'Suggested to revoke') +
          ' (' +
          revoke.length +
          ')',
        value: fitLines(
          revoke.map((invite) => inviteLine(invite, spanish)),
          spanish,
        ),
      },
      {
        name:
          emoji('info') +
          ' ' +
          (spanish
            ? 'Permanentes o ilimitadas del staff'
            : 'Permanent or unlimited staff invites') +
          ' (' +
          staffPermanent.length +
          ')',
        value: fitLines(
          staffPermanent.map((invite) => inviteLine(invite, spanish)),
          spanish,
        ),
      },
      {
        name: spanish ? 'Más usadas' : 'Most used',
        value: fitLines(
          top.map((invite) => inviteLine(invite, spanish)),
          spanish,
        ),
      },
    );
  if (staffPermanent.length)
    embed.setFooter({
      text: spanish
        ? 'Las permanentes o ilimitadas del staff pueden estar en una web o en YouTube: solo el propietario decide si se revocan.'
        : 'Permanent or unlimited staff invites may be on a website or YouTube: only the owner decides whether to revoke them.',
    });
  prunePending();
  const token = i.id;
  const rows: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] = [];
  if (revoke.length) {
    pendingRevokes.set(token, {
      guildId: guild.id,
      userId: i.user.id,
      codes: revoke.map((x) => x.code),
      createdAt: Date.now(),
    });
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId('invaudit:revoke:' + token)
          .setStyle(ButtonStyle.Danger)
          .setLabel(
            (spanish ? 'Revocar ' : 'Revoke ') +
              revoke.length +
              (spanish ? ' recomendadas' : ' suggested'),
          ),
      ),
    );
  }
  if (staffPermanent.length)
    rows.push(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('invaudit:staff')
          .setPlaceholder(
            spanish ? 'Propietario: ¿revocar alguna del staff?' : 'Owner: revoke any staff invite?',
          )
          .setMinValues(1)
          .setMaxValues(Math.min(staffPermanent.length, 25))
          .addOptions(
            staffPermanent.slice(0, 25).map((invite) => ({
              label: invite.code,
              value: invite.code,
              description: (
                (invite.inviter?.username ?? '?') +
                ' · ' +
                (invite.uses ?? 0) +
                (spanish ? ' usos' : ' uses')
              ).slice(0, 100),
            })),
          ),
      ),
    );
  await i.editReply({ embeds: [embed], components: rows, allowedMentions: { parse: [] } });
}

async function revokeCodes(guild: Guild, codes: string[], actorId: string, spanish: boolean) {
  const done: string[] = [];
  const failed: string[] = [];
  for (const code of codes) {
    try {
      await guild.invites.delete(code, 'Hexguard invite audit, confirmed by ' + actorId);
      done.push(code);
    } catch {
      failed.push(code);
    }
  }
  if (done.length)
    await logToHexLogs(
      guild,
      emoji('invite') +
        ' Invite audit: <@' +
        actorId +
        '> revoked ' +
        done.length +
        ' invite(s): ' +
        done.map((c) => '`' + c + '`').join(', '),
    );
  return (
    emoji(failed.length ? 'warning' : 'ok') +
    ' ' +
    (spanish ? 'Revocadas: ' + done.length + '.' : 'Revoked: ' + done.length + '.') +
    (failed.length ? (spanish ? ' Fallaron: ' : ' Failed: ') + failed.join(', ') : '')
  );
}

export async function handleInviteAuditComponent(
  i: ButtonInteraction | StringSelectMenuInteraction,
): Promise<boolean> {
  if (!i.customId.startsWith('invaudit:') || !i.guild) return false;
  const spanish = isSpanishLocale(i.locale);
  if (i.isStringSelectMenu() && i.customId === 'invaudit:staff') {
    if (i.user.id !== i.guild.ownerId) {
      await i.reply({
        content: formatReply('no', i.locale, {
          en: 'Only the server owner can revoke staff invites.',
          es: 'Solo el propietario del servidor puede revocar invitaciones del staff.',
        }),
        ephemeral: true,
      });
      return true;
    }
    // Discord drops the interaction after 3 s, and each revoke is its own request.
    await i.deferUpdate();
    await i.editReply({
      content: await revokeCodes(i.guild, i.values, i.user.id, spanish),
      embeds: [],
      components: [],
    });
    return true;
  }
  if (i.isButton() && i.customId.startsWith('invaudit:revoke:')) {
    prunePending();
    const pending = pendingRevokes.get(i.customId.slice('invaudit:revoke:'.length));
    if (
      !pending ||
      pending.guildId !== i.guild.id ||
      pending.userId !== i.user.id ||
      !i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
    ) {
      await i.reply({
        content: formatReply('no', i.locale, {
          en: 'This preview expired or belongs to someone else. Run /invites audit again.',
          es: 'Esta vista previa ha caducado o es de otra persona. Vuelve a usar /invites audit.',
        }),
        ephemeral: true,
      });
      return true;
    }
    pendingRevokes.delete(i.customId.slice('invaudit:revoke:'.length));
    await i.deferUpdate();
    // Checked again: an invite may have been approved after this preview was made.
    const approved = await listApprovedInvitesIfInstalled(i.guild.id).catch((error) => {
      console.warn('Approved invites could not be read before revoking:', error);
      return null;
    });
    await i.editReply({
      content: approved
        ? await revokeCodes(
            i.guild,
            pending.codes.filter((code) => !approved.has(code)),
            i.user.id,
            spanish,
          )
        : formatReply('no', i.locale, {
            en: 'The approved invites could not be checked, so nothing was revoked. Try again later.',
            es: 'No se pudieron comprobar las invitaciones aprobadas, así que no se revocó nada. Inténtalo más tarde.',
          }),
      embeds: [],
      components: [],
    });
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- /snapshot export

/** Removes per-member overwrites so the export holds structure only, never member data. */
export function structureOnly(snapshot: any): any {
  const copy = JSON.parse(JSON.stringify(snapshot ?? {}));
  for (const channel of copy.channels ?? [])
    if (Array.isArray(channel.overwrites))
      channel.overwrites = channel.overwrites.filter((o: { type: number }) => o.type === 0);
  return copy;
}

export async function handleSnapshotExport(i: ChatInputCommandInteraction): Promise<void> {
  const guild = i.guild;
  if (!guild) return;
  if (i.user.id !== guild.ownerId) {
    await replyError(i, {
      en: 'Only the server owner can export snapshots.',
      es: 'Solo el propietario del servidor puede exportar snapshots.',
    });
    return;
  }
  const index = i.options.getInteger('number') ?? 1;
  const meta = (await listGuildSnapshots(guild.id))[index - 1];
  if (!meta) {
    await replyError(i, {
      en: 'There is no snapshot number ' + index + '. Use /snapshot list.',
      es: 'No hay snapshot número ' + index + '. Usa /snapshot list.',
    });
    return;
  }
  const record = await getGuildSnapshot(guild.id, meta.id);
  if (!record) {
    await replyError(i, { en: 'Snapshot not found.', es: 'No se encontró el snapshot.' });
    return;
  }
  const body = JSON.stringify(
    {
      exportedBy: 'Hexguard',
      guildId: guild.id,
      createdAt: meta.created_at,
      snapshot: structureOnly(record.snapshot),
    },
    null,
    2,
  );
  if (Buffer.byteLength(body) > 8 * 1024 * 1024) {
    await replyError(i, {
      en: 'This snapshot is too large to send.',
      es: 'Este snapshot es demasiado grande para enviarlo.',
    });
    return;
  }
  const date = meta.created_at.slice(0, 10);
  await i.editReply({
    content: formatReply('ok', i.locale, {
      en: 'Structure-only backup (channels, roles, permissions). No messages or member data. Keep it somewhere safe.',
      es: 'Copia solo de estructura (canales, roles, permisos). Sin mensajes ni datos de miembros. Guárdala en un sitio seguro.',
    }),
    files: [
      new AttachmentBuilder(Buffer.from(body), {
        name: 'hexguard-snapshot-' + guild.id + '-' + date + '.json',
      }),
    ],
  });
}

// ---------------------------------------------------------------- /history

type HistoryItem = { at: string; text: string };

async function rest(path: string): Promise<any[]> {
  const base = process.env.SUPABASE_URL,
    key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) throw new Error('Supabase is not configured');
  const r = await fetch(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    signal: AbortSignal.timeout(10_000),
    headers: { apikey: key, Authorization: 'Bearer ' + key },
  });
  if (!r.ok) throw new Error('History query failed (' + r.status + ')');
  const rows = await r.json();
  return Array.isArray(rows) ? rows : [];
}

const RAID_EVENT_LABELS: Record<string, { en: string; es: string }> = {
  'lockdown.applied': { en: 'Channels locked', es: 'Canales bloqueados' },
  'lockdown.unlocked': { en: 'Channels unlocked', es: 'Canales desbloqueados' },
  'lockdown.auto_unlocked': {
    en: 'Channels unlocked automatically',
    es: 'Canales desbloqueados automáticamente',
  },
  'raid.enabled': { en: 'Anti-raid turned on', es: 'Anti-raid activado' },
  'raid.disabled': { en: 'Anti-raid turned off', es: 'Anti-raid desactivado' },
  'raid.join_burst': { en: 'Join burst detected', es: 'Ráfaga de entradas detectada' },
  'raid.join_cluster': {
    en: 'Similar accounts joined together',
    es: 'Entraron cuentas parecidas a la vez',
  },
  'raid.new_account': { en: 'Very new account joined', es: 'Entró una cuenta muy nueva' },
  'raid.lockdown.enabled': { en: 'Raid lockdown on', es: 'Bloqueo por raid activado' },
  'raid.lockdown.disabled': { en: 'Raid lockdown off', es: 'Bloqueo por raid desactivado' },
  'raid.automod.applied': { en: 'Raid AutoMod rule added', es: 'Regla AutoMod de raid añadida' },
  'raid.automod.removed': { en: 'Raid AutoMod rule removed', es: 'Regla AutoMod de raid quitada' },
  'raid.message_protection.updated': {
    en: 'Message protection changed',
    es: 'Protección de mensajes cambiada',
  },
};
const KIND_LABELS: Record<string, { en: string; es: string }> = {
  'channel-delete': { en: 'channels deleted', es: 'canales borrados' },
  'channel-create': { en: 'channels created', es: 'canales creados' },
  'channel-update': { en: 'channels renamed', es: 'canales renombrados' },
  'role-delete': { en: 'roles deleted', es: 'roles borrados' },
  'role-create': { en: 'roles created', es: 'roles creados' },
  'ban-kick': { en: 'bans/kicks', es: 'baneos/expulsiones' },
  'bot-add': { en: 'bot added', es: 'bot añadido' },
  'guild-setting': { en: 'server settings changed', es: 'ajustes del servidor cambiados' },
  'role-permissions': { en: 'role permissions changed', es: 'permisos de rol cambiados' },
  'webhook-create': { en: 'webhooks created', es: 'webhooks creados' },
};
const STATUS_LABELS: Record<string, { en: string; es: string }> = {
  'dry-run': { en: 'test mode, no action taken', es: 'modo prueba, sin acción' },
  disabled: { en: 'no action (off)', es: 'sin acción (desactivado)' },
  skipped: { en: 'no action needed', es: 'sin acción necesaria' },
  blocked: { en: 'action blocked', es: 'acción bloqueada' },
  pending: { en: 'pending', es: 'pendiente' },
  applied: { en: 'action applied', es: 'acción aplicada' },
  reverted: { en: 'undone', es: 'deshecho' },
};
const pick = (map: Record<string, { en: string; es: string }>, key: string, spanish: boolean) =>
  map[key] ? (spanish ? map[key].es : map[key].en) : key.replace(/[._-]+/g, ' ');

export function historyLines(
  data: { cases: any[]; raid: any[]; screening: any[]; banEvasion: any[] },
  userId: string,
  spanish: boolean,
): HistoryItem[] {
  const items: HistoryItem[] = [];
  for (const c of data.cases)
    items.push({
      at: c.created_at,
      text:
        emoji('nuke') +
        ' ' +
        (spanish ? 'Anti-nuke #' : 'Anti-nuke #') +
        c.case_number +
        ': ' +
        pick(KIND_LABELS, String(c.event_kind).replace(/_/g, '-'), spanish) +
        (c.executor_id === userId
          ? spanish
            ? ' (lo hizo)'
            : ' (did it)'
          : spanish
            ? ' (afectado)'
            : ' (affected)') +
        ' · ' +
        pick(STATUS_LABELS, c.action_status, spanish),
    });
  for (const e of data.raid)
    items.push({
      at: e.created_at,
      text: emoji('raid') + ' ' + pick(RAID_EVENT_LABELS, e.event_type, spanish),
    });
  for (const s of data.screening)
    items.push({
      at: s.created_at,
      text: emoji('bot') + ' ' + (spanish ? 'Revisión de bot: ' : 'Bot screening: ') + s.status,
    });
  for (const b of data.banEvasion)
    items.push({
      at: b.created_at,
      text:
        emoji('ban') +
        ' ' +
        (b.kind === 'ban' ? (spanish ? 'Baneado' : 'Banned') : spanish ? 'Expulsado' : 'Kicked'),
    });
  items.sort((a, b) => b.at.localeCompare(a.at));
  // Merge same-text entries on the same day into one line with a count.
  const merged: (HistoryItem & { count: number })[] = [];
  for (const item of items) {
    const last = merged[merged.length - 1];
    if (last && last.text === item.text && last.at.slice(0, 10) === item.at.slice(0, 10))
      last.count++;
    else merged.push({ ...item, count: 1 });
  }
  return merged.map((m) => ({ at: m.at, text: m.text + (m.count > 1 ? ' ×' + m.count : '') }));
}

async function handleHistory(i: ChatInputCommandInteraction, guild: Guild) {
  const spanish = isSpanishLocale(i.locale);
  const user = i.options.getUser('member', true);
  const g = encodeURIComponent(guild.id),
    u = encodeURIComponent(user.id);
  const safe = (p: Promise<any[]>) => p.catch(() => [] as any[]);
  let data;
  try {
    data = {
      cases: await rest(
        'antinuke_cases?guild_id=eq.' +
          g +
          '&or=(executor_id.eq.' +
          u +
          ',target_id.eq.' +
          u +
          ')&select=case_number,event_kind,executor_id,action,action_status,created_at&order=created_at.desc&limit=25',
      ),
      raid: await safe(
        rest(
          'raid_events?guild_id=eq.' +
            g +
            '&or=(member_id.eq.' +
            u +
            ',actor_id.eq.' +
            u +
            ')&select=event_type,created_at&order=created_at.desc&limit=25',
        ),
      ),
      screening: await safe(
        rest(
          'bot_screening_cases?guild_id=eq.' +
            g +
            '&bot_id=eq.' +
            u +
            '&select=status,created_at&order=created_at.desc&limit=10',
        ),
      ),
      banEvasion: await safe(
        rest(
          'ban_evasion_signals?guild_id=eq.' +
            g +
            '&source_user_id=eq.' +
            u +
            '&select=kind,created_at&order=created_at.desc&limit=10',
        ),
      ),
    };
  } catch (error) {
    console.error('History lookup failed:', error);
    await replyError(i, {
      en: 'History is not available right now. Try again later.',
      es: 'El historial no está disponible ahora. Inténtalo más tarde.',
    });
    return;
  }
  const items = historyLines(data, user.id, spanish);
  const lines = items.map(
    (item) => '<t:' + Math.floor(new Date(item.at).getTime() / 1000) + ':d> ' + item.text,
  );
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(
      emoji('audit') +
        ' ' +
        (spanish ? 'Historial en Hexguard: ' : 'Hexguard history: ') +
        user.username,
    )
    .setDescription(
      lines.length
        ? fitLines(lines, spanish, 4000)
        : spanish
          ? 'Sin casos de Hexguard para este miembro.'
          : 'No Hexguard cases for this member.',
    )
    .setFooter({
      text: spanish
        ? 'Solo lo que Hexguard registró en este servidor.'
        : 'Only what Hexguard recorded in this server.',
    });
  await i.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
}

// ---------------------------------------------------------------- dispatcher

export async function handleNewCommands(i: ChatInputCommandInteraction): Promise<boolean> {
  const name = i.commandName;
  if (!['whocan', 'botcheck', 'invites', 'history'].includes(name)) return false;
  const guild = i.guild;
  if (!guild) {
    await replyError(i, {
      en: 'This command requires a server.',
      es: 'Este comando requiere un servidor.',
    });
    return true;
  }
  if (name === 'whocan') await handleWhoCan(i, guild);
  else if (name === 'botcheck') await handleBotCheck(i, guild);
  else if (name === 'invites') await handleInvitesAudit(i, guild);
  else if (name === 'history') {
    if (!i.memberPermissions?.has(PermissionFlagsBits.ModerateMembers)) {
      await replyError(i, {
        en: 'You need Timeout Members to view history.',
        es: 'Necesitas Aislar temporalmente a miembros para ver el historial.',
      });
      return true;
    }
    await handleHistory(i, guild);
  }
  return true;
}
