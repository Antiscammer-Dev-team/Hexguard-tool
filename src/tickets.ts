import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
  type ColorResolvable,
} from 'discord.js';
import { buttonEmoji, emoji } from './emojis.js';

export function isSocQueuePrincipalAllowed(
  principalId: string,
  guildId: string,
  botId: string,
  staffRoleIds: readonly string[],
) {
  const allowedIds = new Set([botId, ...staffRoleIds]);
  return principalId !== guildId && allowedIds.has(principalId);
}

export function isSocQueueChannelAllowed(
  channelId: string,
  publicPanelChannelIds: readonly string[],
) {
  return !publicPanelChannelIds.includes(channelId);
}

export function hasUnconfiguredAdministratorRole(
  administratorRoleIds: Iterable<string>,
  staffRoleIds: readonly string[],
) {
  return [...administratorRoleIds].some((roleId) => !staffRoleIds.includes(roleId));
}

export type TicketDepartmentKey = 'appeal' | 'report' | 'support';
export type TicketStatus = 'open' | 'claimed' | 'closed' | 'approved' | 'denied' | 'error';
export type TicketDepartmentStatus = 'open' | 'paused';

export const SOC_QUEUE_RETENTION_DAYS = 45;

export function getSocQueueRetentionCutoff(now = new Date()) {
  return new Date(now.getTime() - SOC_QUEUE_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

export function countSocQueueMetrics(
  cases: readonly { status: TicketStatus; closed_at: string | null }[],
  now = new Date(),
) {
  const cutoff = new Date(getSocQueueRetentionCutoff(now)).getTime();
  return {
    open: cases.filter((item) => item.status === 'open' || item.status === 'error').length,
    claimed: cases.filter((item) => item.status === 'claimed').length,
    resolved: cases.filter(
      (item) =>
        (item.status === 'closed' || item.status === 'approved' || item.status === 'denied') &&
        item.closed_at !== null &&
        new Date(item.closed_at).getTime() >= cutoff,
    ).length,
  };
}

export class TicketsNotEnabledError extends Error {
  constructor() {
    super('The tickets module is not enabled yet. Apply supabase/tickets.sql first.');
    this.name = 'TicketsNotEnabledError';
  }
}

export function isMissingTicketsSchemaError(error: unknown): boolean {
  if (error instanceof TicketsNotEnabledError) return true;
  if (!(error instanceof Error)) return false;
  const message = error.message.toLowerCase();
  return (
    message.includes('pgrst205') ||
    message.includes('42p01') ||
    (message.includes('404') && message.includes('tickets_')) ||
    (message.includes('does not exist') && message.includes('tickets_')) ||
    (message.includes('could not find the table') && message.includes('tickets_'))
  );
}

export function isTicketStaffMember(roleIds: string[], memberRoleIds: Iterable<string>): boolean {
  const memberRoles = new Set(memberRoleIds);
  return roleIds.some((roleId) => memberRoles.has(roleId));
}

export function hasManageServer(
  permissionFlags: { has(permission: bigint): boolean } | null | undefined,
): boolean {
  return !!permissionFlags?.has(32n);
}

export function getTicketCooldownRemaining(
  lastClosedAt: string | null,
  cooldownSeconds: number,
  now = Date.now(),
): number {
  if (!lastClosedAt || !Number.isFinite(cooldownSeconds) || cooldownSeconds <= 0) return 0;
  const elapsed = now - new Date(lastClosedAt).getTime();
  if (!Number.isFinite(elapsed)) return 0;
  return Math.max(0, Math.ceil((cooldownSeconds * 1000 - elapsed) / 1000));
}

export type TicketCase = {
  id: number;
  case_number: string;
  guild_id: string;
  department_key: TicketDepartmentKey;
  user_id: string;
  username: string;
  subject: string;
  details: string;
  status: TicketStatus;
  thread_id: string | null;
  queue_message_id?: string | null;
  assigned_staff_id: string | null;
  decision_reason: string | null;
  closed_at: string | null;
  created_at?: string;
};

export const ticketDepartments: Array<{
  key: TicketDepartmentKey;
  title: { en: string; es: string };
  description: { en: string; es: string };
  requirements: { en: string[]; es: string[] };
  color: ColorResolvable;
}> = [
  {
    key: 'appeal',
    title: { en: 'Ban appeal', es: 'Apelación de baneo' },
    description: {
      en: 'Request a review of a moderation action. Include the context needed to understand what happened.',
      es: 'Solicita una revisión de una medida de moderación. Incluye el contexto necesario para entender lo ocurrido.',
    },
    requirements: {
      en: [
        'Your Discord username and relevant account details.',
        'Why you believe the action should be reviewed.',
        'Be respectful and provide accurate information.',
      ],
      es: [
        'Tu nombre de usuario de Discord y los datos relevantes de la cuenta.',
        'Por qué consideras que debe revisarse la medida.',
        'Mantén el respeto y aporta información veraz.',
      ],
    },
    color: 0x5865f2,
  },
  {
    key: 'report',
    title: {
      en: 'Report a raid, scam or compromised account',
      es: 'Reportar raid, estafa o cuenta comprometida',
    },
    description: {
      en: 'Report a security incident. Do not share passwords, tokens or recovery codes.',
      es: 'Informa de un incidente de seguridad. No compartas contraseñas, tokens ni códigos de recuperación.',
    },
    requirements: {
      en: [
        'Describe what happened and when.',
        'Include usernames, message links or other evidence when safe.',
        'Never send passwords, tokens or recovery codes.',
      ],
      es: [
        'Describe qué ha ocurrido y cuándo.',
        'Incluye usuarios, enlaces a mensajes u otras pruebas cuando sea seguro.',
        'Nunca envíes contraseñas, tokens ni códigos de recuperación.',
      ],
    },
    color: 0xe67e22,
  },
  {
    key: 'support',
    title: { en: 'Support', es: 'Soporte' },
    description: {
      en: 'Get help with a Hexguard or server-related issue.',
      es: 'Obtén ayuda con un problema relacionado con Hexguard o el servidor.',
    },
    requirements: {
      en: [
        'Explain the issue clearly.',
        'List the steps to reproduce it, if applicable.',
        'Do not share sensitive credentials.',
      ],
      es: [
        'Explica el problema con claridad.',
        'Indica los pasos para reproducirlo, si procede.',
        'No compartas credenciales sensibles.',
      ],
    },
    color: 0x2ecc71,
  },
];

export function buildPublicTicketDecisionEmbed(input: {
  caseNumber: string;
  requesterUsername: string;
  requesterMention: string;
  reason: string;
  approved: boolean;
  nextAppealAt: string | null;
  appealApplicable: boolean;
  spanish: boolean;
}) {
  const dateLabel = !input.appealApplicable
    ? input.spanish
      ? 'No aplicable'
      : 'Not applicable'
    : input.nextAppealAt
      ? new Date(input.nextAppealAt).toLocaleString(input.spanish ? 'es-ES' : 'en-US', {
          timeZone: 'UTC',
        }) + ' UTC'
      : input.spanish
        ? 'Disponible inmediatamente'
        : 'Available immediately';
  return new EmbedBuilder()
    .setColor(input.approved ? 0x2ecc71 : 0xe74c3c)
    .setTitle(
      input.approved
        ? input.spanish
          ? 'Caso aprobado'
          : 'Ticket approved'
        : input.spanish
          ? 'Caso denegado'
          : 'Ticket denied',
    )
    .setDescription((input.spanish ? 'Solicitante: ' : 'Requester: ') + input.requesterMention)
    .addFields(
      { name: input.spanish ? 'Caso' : 'Case', value: input.caseNumber, inline: true },
      {
        name: input.spanish ? 'Solicitante' : 'Requester',
        value: input.requesterUsername,
        inline: true,
      },
      { name: input.spanish ? 'Motivo' : 'Reason', value: input.reason.slice(0, 1024) },
      {
        name: input.spanish ? 'Puede volver a apelar' : 'Next appeal',
        value: dateLabel,
      },
    )
    .setTimestamp();
}

export function buildTicketDepartmentStatusEmbed(
  key: TicketDepartmentKey,
  status: TicketDepartmentStatus,
  spanish: boolean,
) {
  const department = ticketDepartments.find((item) => item.key === key);
  const paused = status === 'paused';
  return new EmbedBuilder()
    .setColor(paused ? 0xe67e22 : 0x2ecc71)
    .setTitle(
      'Hexguard · ' +
        (department?.title[spanish ? 'es' : 'en'] ?? key) +
        (spanish ? ' · Estado' : ' · Status'),
    )
    .setDescription(
      paused
        ? spanish
          ? emoji('lock') + ' **PAUSADO** · No se aceptan nuevas solicitudes temporalmente.'
          : emoji('lock') + ' **PAUSED** · New requests are temporarily unavailable.'
        : spanish
          ? emoji('unlock') + ' **ABIERTO** · Se aceptan nuevas solicitudes.'
          : emoji('unlock') + ' **OPEN** · New requests are being accepted.',
    )
    .setTimestamp();
}

export function isSpanish(locale: string) {
  return locale.toLowerCase().startsWith('es');
}

export type TicketFaqKey =
  | 'response_time'
  | 'evidence'
  | 'appeal_cooldown'
  | 'after_submit'
  | 'compromised_account';

export const ticketFaqs: Record<
  TicketDepartmentKey,
  Array<{ value: TicketFaqKey; label: { en: string; es: string } }>
> = {
  appeal: [
    {
      value: 'response_time',
      label: { en: 'How long does a review take?', es: '¿Cuánto tarda una revisión?' },
    },
    {
      value: 'evidence',
      label: { en: 'What evidence should I provide?', es: '¿Qué pruebas debo aportar?' },
    },
    {
      value: 'appeal_cooldown',
      label: { en: 'When can I appeal again?', es: '¿Cuándo puedo volver a apelar?' },
    },
    {
      value: 'compromised_account',
      label: { en: 'My account was compromised', es: 'Han comprometido mi cuenta' },
    },
  ],
  report: [
    {
      value: 'response_time',
      label: { en: 'How long does a report take?', es: '¿Cuánto tarda un informe?' },
    },
    {
      value: 'evidence',
      label: { en: 'What evidence should I provide?', es: '¿Qué pruebas debo aportar?' },
    },
    {
      value: 'after_submit',
      label: {
        en: 'What happens after I submit my case?',
        es: '¿Qué pasa después de enviar mi caso?',
      },
    },
    {
      value: 'compromised_account',
      label: { en: 'Report a compromised account', es: 'Reportar una cuenta comprometida' },
    },
  ],
  support: [
    {
      value: 'response_time',
      label: { en: 'How long does support take?', es: '¿Cuánto tarda soporte?' },
    },
    {
      value: 'evidence',
      label: { en: 'What details should I include?', es: '¿Qué información debo incluir?' },
    },
    {
      value: 'after_submit',
      label: {
        en: 'What happens after I submit my case?',
        es: '¿Qué pasa después de enviar mi caso?',
      },
    },
    {
      value: 'compromised_account',
      label: { en: 'My account was compromised', es: 'Han comprometido mi cuenta' },
    },
  ],
};

export function buildTicketFaqMenu(department: TicketDepartmentKey, spanish: boolean) {
  const language = spanish ? 'es' : 'en';
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('tickets:faq:' + department)
      .setPlaceholder(spanish ? 'Preguntas frecuentes' : 'Frequently asked questions')
      .addOptions(
        ticketFaqs[department].map((faq) => ({
          label: faq.label[language],
          value: faq.value,
        })),
      ),
  );
}

function formatFaqDuration(seconds: number, spanish: boolean) {
  if (!Number.isFinite(seconds) || seconds <= 0) return spanish ? '0 segundos' : '0 seconds';
  const units: Array<[number, string, string]> = [
    [86400, 'día', 'day'],
    [3600, 'hora', 'hour'],
    [60, 'minuto', 'minute'],
  ];
  let remaining = Math.floor(seconds);
  const parts: string[] = [];
  for (const [size, es, en] of units) {
    const count = Math.floor(remaining / size);
    if (count > 0) {
      parts.push(
        count + ' ' + (spanish ? es + (count === 1 ? '' : 's') : en + (count === 1 ? '' : 's')),
      );
      remaining %= size;
    }
  }
  if (remaining > 0 || parts.length === 0) {
    parts.push(remaining + (spanish ? ' segundo' : ' second') + (remaining === 1 ? '' : 's'));
  }
  return parts.join(spanish ? ' ' : ' ');
}

export function buildTicketFaqAnswer(
  department: TicketDepartmentKey,
  faq: TicketFaqKey,
  appealCooldownSeconds: number,
  spanish: boolean,
) {
  if (faq === 'appeal_cooldown') {
    if (appealCooldownSeconds <= 0) {
      return spanish
        ? 'No hay un tiempo de espera adicional configurado para volver a apelar. Si tu caso sigue abierto, espera a que el equipo lo resuelva.'
        : 'No additional waiting period is configured before appealing again. If your case is still open, wait for the team to resolve it.';
    }
    return spanish
      ? 'El tiempo de espera configurado para nuevas apelaciones es de ' +
          formatFaqDuration(appealCooldownSeconds, true) +
          ' desde el cierre del último caso. El sistema comprobará el tiempo restante automáticamente.'
      : 'The configured waiting period for new appeals is ' +
          formatFaqDuration(appealCooldownSeconds, false) +
          ' from the previous case closing. The system checks the remaining time automatically.';
  }
  const answers: Record<Exclude<TicketFaqKey, 'appeal_cooldown'>, { en: string; es: string }> = {
    response_time: {
      en: 'The team reviews requests as soon as staff availability allows. Response times vary; submitting multiple tickets will not speed up the review.',
      es: 'El equipo revisa las solicitudes según la disponibilidad del personal. El tiempo puede variar; enviar varios tickets no acelera la revisión.',
    },
    evidence: {
      en: 'Include a clear timeline, relevant usernames, message links, screenshots and any steps already taken. Share only information relevant to the case; never send passwords, tokens or recovery codes.',
      es: 'Incluye una cronología clara, nombres de usuario, enlaces a mensajes, capturas y las medidas que ya hayas tomado. Comparte solo información relevante; nunca envíes contraseñas, tokens ni códigos de recuperación.',
    },
    after_submit: {
      en: 'After you submit your case, the team reviews the information and may ask for additional details. You can follow updates in your ticket thread; please avoid opening duplicate cases.',
      es: 'Después de enviar tu caso, el equipo revisará la información y puede pedirte más detalles. Puedes seguir las novedades en el hilo de tu ticket; evita abrir casos duplicados.',
    },
    compromised_account: {
      en: 'If your account is compromised, secure the email account first, change your Discord password, enable MFA, review active sessions and revoke suspicious authorized apps. Tell the team what happened, but never share passwords, tokens or recovery codes.',
      es: 'Si han comprometido tu cuenta, protege primero el correo asociado, cambia la contraseña de Discord, activa la autenticación multifactor, revisa las sesiones y revoca aplicaciones autorizadas sospechosas. Explica al equipo lo ocurrido, pero nunca compartas contraseñas, tokens ni códigos de recuperación.',
    },
  };
  return answers[faq][spanish ? 'es' : 'en'];
}

export function buildTicketPanel(department: (typeof ticketDepartments)[number], spanish: boolean) {
  const embed = new EmbedBuilder()
    .setColor(department.color)
    .setTitle('Hexguard · ' + department.title[spanish ? 'es' : 'en'])
    .setDescription(department.description[spanish ? 'es' : 'en'])
    .addFields({
      name: spanish ? 'Antes de abrir un caso' : 'Before opening a case',
      value: department.requirements[spanish ? 'es' : 'en'].map((item) => '• ' + item).join('\n'),
    })
    .setFooter({
      text: spanish
        ? 'El equipo revisará tu solicitud de forma privada.'
        : 'The team will review your request privately.',
    });

  const button = new ButtonBuilder()
    .setCustomId('tickets:open:' + department.key)
    .setLabel(spanish ? 'Abrir solicitud' : 'Open a ticket')
    .setEmoji(buttonEmoji('key'))
    .setStyle(ButtonStyle.Primary);

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(button),
      buildTicketFaqMenu(department.key, spanish),
    ],
  };
}

export function buildTicketSummary(ticket: TicketCase, spanish: boolean) {
  const department = ticketDepartments.find((item) => item.key === ticket.department_key);
  const statusLabels: Record<TicketStatus, { en: string; es: string }> = {
    open: { en: 'Open', es: 'Abierto' },
    claimed: { en: 'Claimed', es: 'Reclamado' },
    closed: { en: 'Closed', es: 'Cerrado' },
    approved: { en: 'Approved', es: 'Aprobado' },
    denied: { en: 'Denied', es: 'Denegado' },
    error: { en: 'Needs review', es: 'Requiere revisión' },
  };
  const language = spanish ? 'es' : 'en';

  return new EmbedBuilder()
    .setColor(department?.color ?? 0x5865f2)
    .setTitle('Hexguard · ' + ticket.case_number)
    .setDescription(
      '**' +
        (spanish ? 'Departamento' : 'Department') +
        ':** ' +
        (department?.title[language] ?? ticket.department_key) +
        '\n**' +
        (spanish ? 'Solicitante' : 'Requester') +
        ':** ' +
        ticket.username +
        '\n**' +
        (spanish ? 'Estado' : 'Status') +
        ':** ' +
        statusLabels[ticket.status][language] +
        '\n\n**' +
        (spanish ? 'Asunto' : 'Subject') +
        ':** ' +
        ticket.subject +
        '\n' +
        ticket.details,
    )
    .setTimestamp();
}

export function buildTicketStaffControls(ticketId: number, spanish: boolean) {
  const buttons = [
    new ButtonBuilder()
      .setCustomId('tickets:claim:' + ticketId)
      .setLabel(spanish ? 'Reclamar' : 'Claim')
      .setEmoji(buttonEmoji('salute'))
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('tickets:close:' + ticketId)
      .setLabel(spanish ? 'Cerrar' : 'Close')
      .setEmoji(buttonEmoji('lock'))
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('tickets:approve:' + ticketId)
      .setLabel(spanish ? 'Aprobar' : 'Approve')
      .setEmoji(buttonEmoji('ok'))
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('tickets:deny:' + ticketId)
      .setLabel(spanish ? 'Denegar' : 'Deny')
      .setEmoji(buttonEmoji('no'))
      .setStyle(ButtonStyle.Danger),
  ];

  return [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)];
}

async function ticketsDb(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) {
    throw new Error('Tickets require SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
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
    const detail = await response.text();
    const databaseError = new Error(
      'Tickets database request failed (' + response.status + '): ' + detail.slice(0, 300),
    );
    if (isMissingTicketsSchemaError(databaseError)) throw new TicketsNotEnabledError();
    throw databaseError;
  }

  const body = await response.text();
  return body ? (JSON.parse(body) as unknown) : null;
}

export async function saveTicketSetup(
  guildId: string,
  staffRoleIds: string[],
  departments: Array<{ key: TicketDepartmentKey; channelId: string }>,
  decisionsChannelId: string | null = null,
) {
  await ticketsDb('tickets_settings?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      guild_id: guildId,
      staff_role_ids: staffRoleIds,
      decisions_channel_id: decisionsChannelId,
    }),
  });

  for (const department of departments) {
    await ticketsDb('tickets_departments?on_conflict=guild_id,department_key', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        guild_id: guildId,
        department_key: department.key,
        panel_channel_id: department.channelId,
        enabled: true,
      }),
    });
  }
}

/** Updates only the ticket staff roles (1–5 IDs), leaving every other ticket setting as it is. */
export async function setTicketStaffRoles(guildId: string, staffRoleIds: string[]) {
  await ticketsDb('tickets_settings?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ guild_id: guildId, staff_role_ids: staffRoleIds.slice(0, 5) }),
  });
}

export async function getTicketSettings(guildId: string): Promise<{
  staff_role_ids: string[];
  cooldowns: Record<string, number>;
  decisions_channel_id: string | null;
  soc_queue_channel_id: string | null;
  soc_queue_enabled: boolean;
  soc_queue_panel_message_id: string | null;
}> {
  const rows = await ticketsDb(
    'tickets_settings?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&select=staff_role_ids,cooldowns,decisions_channel_id,soc_queue_channel_id,soc_queue_enabled,soc_queue_panel_message_id',
  );
  const row = Array.isArray(rows)
    ? (rows[0] as
        | {
            staff_role_ids?: string[];
            cooldowns?: Record<string, number>;
            decisions_channel_id?: string | null;
            soc_queue_channel_id?: string | null;
            soc_queue_enabled?: boolean;
            soc_queue_panel_message_id?: string | null;
          }
        | undefined)
    : undefined;

  return {
    staff_role_ids: Array.isArray(row?.staff_role_ids) ? row.staff_role_ids : [],
    cooldowns: row?.cooldowns && typeof row.cooldowns === 'object' ? row.cooldowns : {},
    decisions_channel_id: row?.decisions_channel_id ?? null,
    soc_queue_channel_id: row?.soc_queue_channel_id ?? null,
    soc_queue_enabled: row?.soc_queue_enabled === true,
    soc_queue_panel_message_id: row?.soc_queue_panel_message_id ?? null,
  };
}

export async function getSocQueueMetrics(guildId: string, now = new Date()) {
  const rows = await ticketsDb(
    'tickets_cases?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&department_key=eq.report&select=status,closed_at',
  );
  const cases = Array.isArray(rows)
    ? (rows as Array<{ status: TicketStatus; closed_at: string | null }>)
    : [];
  return countSocQueueMetrics(cases, now);
}

export async function getExpiredSocQueueCases(
  cutoff: string,
): Promise<Array<{ id: number; guild_id: string; queue_message_id: string }>> {
  const rows = await ticketsDb(
    'tickets_cases?department_key=eq.report&queue_message_id=not.is.null&created_at=lt.' +
      encodeURIComponent(cutoff) +
      '&select=id,guild_id,queue_message_id&order=created_at.asc&limit=500',
  );
  return Array.isArray(rows)
    ? (rows as Array<{ id: number; guild_id: string; queue_message_id: string }>)
    : [];
}

export async function getTicketPanelChannelIds(guildId: string): Promise<string[]> {
  const rows = await ticketsDb(
    'tickets_departments?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&enabled=eq.true&select=panel_channel_id',
  );
  return Array.isArray(rows)
    ? rows
        .map((row) => (row as { panel_channel_id?: string }).panel_channel_id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    : [];
}

export async function getTicketDepartment(
  guildId: string,
  key: TicketDepartmentKey,
): Promise<{
  panel_channel_id: string;
  status: TicketDepartmentStatus;
  status_message_id: string | null;
} | null> {
  const rows = await ticketsDb(
    'tickets_departments?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&department_key=eq.' +
      encodeURIComponent(key) +
      '&enabled=eq.true&select=panel_channel_id,status,status_message_id',
  );

  return Array.isArray(rows)
    ? ((rows[0] as
        | {
            panel_channel_id: string;
            status: TicketDepartmentStatus;
            status_message_id: string | null;
          }
        | undefined) ?? null)
    : null;
}

export async function getActiveTicketCase(
  guildId: string,
  userId: string,
  department: TicketDepartmentKey,
): Promise<TicketCase | null> {
  const rows = await ticketsDb(
    'tickets_cases?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&user_id=eq.' +
      encodeURIComponent(userId) +
      '&department_key=eq.' +
      encodeURIComponent(department) +
      '&status=in.(open,claimed)&select=id&limit=1',
  );
  return Array.isArray(rows) ? ((rows[0] as TicketCase | undefined) ?? null) : null;
}

export async function getLastClosedTicketCase(
  guildId: string,
  userId: string,
  department: TicketDepartmentKey,
): Promise<{ closed_at: string | null } | null> {
  const rows = await ticketsDb(
    'tickets_cases?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&user_id=eq.' +
      encodeURIComponent(userId) +
      '&department_key=eq.' +
      encodeURIComponent(department) +
      '&closed_at=not.is.null&select=closed_at&order=closed_at.desc&limit=1',
  );
  return Array.isArray(rows)
    ? ((rows[0] as { closed_at: string | null } | undefined) ?? null)
    : null;
}

export async function createTicketCase(input: {
  guildId: string;
  department: TicketDepartmentKey;
  userId: string;
  username: string;
  subject: string;
  details: string;
}): Promise<TicketCase> {
  const rows = await ticketsDb('tickets_cases', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      guild_id: input.guildId,
      department_key: input.department,
      user_id: input.userId,
      username: input.username,
      subject: input.subject,
      details: input.details,
    }),
  });

  if (!Array.isArray(rows) || !rows[0]) {
    throw new Error('The ticket case could not be created.');
  }

  return rows[0] as TicketCase;
}

export async function claimTicketCase(id: number, staffId: string): Promise<boolean> {
  const rows = await ticketsDb(
    'tickets_cases?id=eq.' + id + '&status=eq.open&assigned_staff_id=is.null',
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        status: 'claimed',
        assigned_staff_id: staffId,
        updated_at: new Date().toISOString(),
      }),
    },
  );

  return Array.isArray(rows) && rows.length > 0;
}

export async function updateTicketCase(
  id: number,
  changes: Partial<
    Pick<
      TicketCase,
      | 'status'
      | 'thread_id'
      | 'queue_message_id'
      | 'assigned_staff_id'
      | 'decision_reason'
      | 'closed_at'
    >
  >,
) {
  await ticketsDb('tickets_cases?id=eq.' + id, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ ...changes, updated_at: new Date().toISOString() }),
  });
}

export async function getTicketCase(id: number): Promise<TicketCase | null> {
  const rows = await ticketsDb('tickets_cases?id=eq.' + id + '&select=*');

  return Array.isArray(rows) ? ((rows[0] as TicketCase | undefined) ?? null) : null;
}

export async function updateTicketDepartmentStatus(
  guildId: string,
  key: TicketDepartmentKey,
  status: TicketDepartmentStatus,
  statusMessageId: string,
) {
  await ticketsDb(
    'tickets_departments?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&department_key=eq.' +
      encodeURIComponent(key),
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        status,
        status_message_id: statusMessageId,
        updated_at: new Date().toISOString(),
      }),
    },
  );
}

export async function createTicketTranscript(
  caseId: number,
  content: string,
  messageCount: number,
) {
  await ticketsDb('tickets_transcripts', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ case_id: caseId, content, message_count: messageCount }),
  });
}
