import { AuditLogEvent } from 'discord.js';

/**
 * Plain-language incident post-mortem: one chronological timeline after containment and rollback,
 * plus the old→new ID receipt for anything Hexguard re-created. Pure: no Discord calls.
 */
export type PostMortemInput = {
  locale: 'en' | 'es';
  drill?: boolean;
  caseLabel?: string;
  actorLabel: string;
  trigger: string;
  detectedAt: number;
  containedAt?: number | null;
  containSummary: string;
  rollbackStartedAt?: number | null;
  completedAt: number;
  auditEntries: { action: number; createdTimestamp: number }[];
  cleanup?: {
    channelsDeleted?: number;
    rolesDeleted?: number;
    webhooksDeleted?: number;
    invitesDeleted?: number;
    messagesDeleted?: number;
  } | null;
  restoration?: {
    channelsCreated?: number;
    rolesCreated?: number;
    channelIdMap?: Record<string, string>;
    roleIdMap?: Record<string, string>;
  } | null;
  /** Names of deleted channels/roles by their old ID, for the receipt. */
  names?: Record<string, string>;
  failures: string[];
};

const LABELS: Record<number, [string, string]> = {
  [AuditLogEvent.ChannelCreate]: ['channel created', 'canal creado'],
  [AuditLogEvent.ChannelUpdate]: ['channel edited', 'canal editado'],
  [AuditLogEvent.ChannelDelete]: ['channel deleted', 'canal borrado'],
  [AuditLogEvent.ChannelOverwriteCreate]: ['channel permission added', 'permiso de canal añadido'],
  [AuditLogEvent.ChannelOverwriteUpdate]: ['channel permission edited', 'permiso de canal editado'],
  [AuditLogEvent.ChannelOverwriteDelete]: [
    'channel permission removed',
    'permiso de canal quitado',
  ],
  [AuditLogEvent.MemberKick]: ['member kicked', 'miembro expulsado'],
  [AuditLogEvent.MemberBanAdd]: ['member banned', 'miembro baneado'],
  [AuditLogEvent.MemberRoleUpdate]: ['member roles changed', 'roles de miembro cambiados'],
  [AuditLogEvent.BotAdd]: ['bot added', 'bot añadido'],
  [AuditLogEvent.RoleCreate]: ['role created', 'rol creado'],
  [AuditLogEvent.RoleUpdate]: ['role edited', 'rol editado'],
  [AuditLogEvent.RoleDelete]: ['role deleted', 'rol borrado'],
  [AuditLogEvent.WebhookCreate]: ['webhook created', 'webhook creado'],
  [AuditLogEvent.WebhookDelete]: ['webhook deleted', 'webhook borrado'],
  [AuditLogEvent.InviteCreate]: ['invite created', 'invitación creada'],
  [AuditLogEvent.GuildUpdate]: ['server settings changed', 'ajustes del servidor cambiados'],
  [AuditLogEvent.EmojiDelete]: ['emoji deleted', 'emoji borrado'],
  [AuditLogEvent.MessageDelete]: ['messages deleted', 'mensajes borrados'],
};

export function actionLabel(action: number, es: boolean) {
  const pair = LABELS[action];
  if (pair) return es ? pair[1] : pair[0];
  const name = (AuditLogEvent as unknown as Record<number, string>)[action];
  return name ? name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase() : 'action ' + action;
}

/** Groups the actor's audit entries by type, in the order they first happened. */
export function summarizeActions(entries: PostMortemInput['auditEntries'], es: boolean) {
  const groups = new Map<number, { count: number; first: number; last: number }>();
  for (const entry of [...entries].sort((a, b) => a.createdTimestamp - b.createdTimestamp)) {
    const group = groups.get(entry.action);
    if (group) {
      group.count += 1;
      group.last = Math.max(group.last, entry.createdTimestamp);
    } else
      groups.set(entry.action, {
        count: 1,
        first: entry.createdTimestamp,
        last: entry.createdTimestamp,
      });
  }
  return [...groups.entries()]
    .sort((a, b) => a[1].first - b[1].first)
    .map(([action, g]) => ({ ...g, label: actionLabel(action, es) }));
}

export function idReceipt(input: Pick<PostMortemInput, 'restoration' | 'names'>) {
  const rows: { kind: 'channel' | 'role'; name: string; oldId: string; newId: string }[] = [];
  for (const [oldId, newId] of Object.entries(input.restoration?.channelIdMap ?? {})) {
    if (oldId !== newId)
      rows.push({ kind: 'channel', name: input.names?.[oldId] ?? '?', oldId, newId });
  }
  for (const [oldId, newId] of Object.entries(input.restoration?.roleIdMap ?? {})) {
    if (oldId !== newId)
      rows.push({ kind: 'role', name: input.names?.[oldId] ?? '?', oldId, newId });
  }
  return rows;
}

const hhmmss = (ms: number) => new Date(ms).toISOString().slice(11, 19);
const dTime = (ms: number) => '<t:' + Math.floor(ms / 1000) + ':T>';
const seconds = (from: number, to: number) => Math.max(0, (to - from) / 1000).toFixed(1) + ' s';

export function buildPostMortem(input: PostMortemInput): { summary: string; text: string } {
  const es = input.locale === 'es';
  const tag = input.drill ? '[DRILL] ' : '';
  const actions = summarizeActions(input.auditEntries, es);
  const firstAt = actions.length ? Math.min(...actions.map((a) => a.first)) : input.detectedAt;
  type Step = { at: number; text: string };
  const steps: Step[] = [];
  if (actions.length) {
    for (const a of actions)
      steps.push({
        at: a.first,
        text: input.actorLabel + ': ' + a.count + ' × ' + a.label,
      });
  }
  steps.push({
    at: input.detectedAt,
    text: (es ? 'Hexguard lo detecta: ' : 'Hexguard detects it: ') + input.trigger,
  });
  if (input.containedAt)
    steps.push({
      at: input.containedAt,
      text: (es ? 'Contención: ' : 'Containment: ') + input.containSummary,
    });
  if (input.rollbackStartedAt)
    steps.push({
      at: input.rollbackStartedAt,
      text: es ? 'Empieza el rollback' : 'Rollback starts',
    });
  const c = input.cleanup;
  const r = input.restoration;
  const cleanedBits = [
    c?.channelsDeleted ? c.channelsDeleted + (es ? ' canales' : ' channels') : '',
    c?.rolesDeleted ? c.rolesDeleted + (es ? ' roles' : ' roles') : '',
    c?.webhooksDeleted ? c.webhooksDeleted + ' webhooks' : '',
    c?.invitesDeleted ? c.invitesDeleted + (es ? ' invitaciones' : ' invites') : '',
    c?.messagesDeleted ? c.messagesDeleted + (es ? ' mensajes' : ' messages') : '',
  ].filter(Boolean);
  const restoredBits = [
    r?.channelsCreated ? r.channelsCreated + (es ? ' canales' : ' channels') : '',
    r?.rolesCreated ? r.rolesCreated + (es ? ' roles' : ' roles') : '',
  ].filter(Boolean);
  steps.push({
    at: input.completedAt,
    text:
      (es ? 'Terminado. ' : 'Done. ') +
      (cleanedBits.length
        ? (es ? 'Limpiado: ' : 'Cleaned: ') + cleanedBits.join(', ') + '. '
        : '') +
      (restoredBits.length
        ? (es ? 'Recuperado: ' : 'Restored: ') + restoredBits.join(', ') + '.'
        : es
          ? 'Nada que recrear.'
          : 'Nothing to re-create.'),
  });
  steps.sort((a, b) => a.at - b.at);
  const receipt = idReceipt(input);
  const head =
    tag +
    (es ? 'Informe del incidente' : 'Incident report') +
    (input.caseLabel ? ' · ' + input.caseLabel : '');
  const containmentDuration = input.containedAt
    ? seconds(firstAt, input.containedAt)
    : es
      ? 'no aplicado'
      : 'not applied';
  const speed =
    (es ? 'Tiempo hasta la contención: ' : 'Time to contain: ') +
    containmentDuration +
    (es ? ' · Total: ' : ' · Total: ') +
    seconds(firstAt, input.completedAt);
  const nextStep = input.drill
    ? es
      ? 'Simulacro: ningún miembro real ha sido afectado ' + 'y el canal de prueba se borra solo.'
      : 'Drill: no real member was touched and the test channel deletes itself.'
    : es
      ? 'Siguiente paso: confirma, rechaza o deshaz desde el DM del dueño.'
      : 'Next step: confirm, deny or undo from the owner DM.';
  const summaryLines = ['**' + head + '**', ...steps.map((s) => dTime(s.at) + ' ' + s.text), speed];
  if (receipt.length) {
    const mappingLabel = es ? '**Mapa de IDs** (antiguo → nuevo)' : '**ID mapping** (old → new)';
    summaryLines.push(mappingLabel);
    for (const row of receipt.slice(0, 8))
      summaryLines.push(
        (row.kind === 'channel' ? '#' : '@') +
          row.name +
          ': `' +
          row.oldId +
          '` → ' +
          (row.kind === 'channel' ? '<#' + row.newId + '>' : '`' + row.newId + '`'),
      );
    if (receipt.length > 8)
      summaryLines.push(
        (es ? '…y ' : '…and ') +
          (receipt.length - 8) +
          (es ? ' más en el .txt' : ' more in the .txt'),
      );
  }
  if (input.failures.length)
    summaryLines.push(
      (es ? '⚠️ No se pudo: ' : '⚠️ Could not: ') + input.failures.slice(0, 3).join('; '),
    );
  summaryLines.push(nextStep);
  let summary = summaryLines.join('\n');
  if (summary.length > 1900) summary = summary.slice(0, 1890) + '…';

  const textLines = [
    head,
    '='.repeat(head.length),
    (es ? 'Actor: ' : 'Actor: ') + input.actorLabel,
    (es ? 'Disparador: ' : 'Trigger: ') + input.trigger,
    '',
    es ? 'Línea temporal (UTC)' : 'Timeline (UTC)',
    ...steps.map((s) => hhmmss(s.at) + '  ' + s.text.replace(/<[@#&]+(\d+)>/g, '$1')),
    '',
    speed,
  ];
  if (receipt.length) {
    textLines.push('', es ? 'Mapa de IDs (antiguo -> nuevo)' : 'ID mapping (old -> new)');
    for (const row of receipt)
      textLines.push(row.kind + '  ' + row.name + '  ' + row.oldId + ' -> ' + row.newId);
    textLines.push(
      es
        ? 'Actualiza bots, webhooks y paneles que usaban los IDs antiguos.'
        : 'Update bots, webhooks and panels that used the old IDs.',
    );
  }
  if (input.failures.length) {
    textLines.push('', es ? 'Problemas' : 'Problems');
    for (const failure of input.failures) textLines.push('- ' + failure);
  }
  textLines.push('', nextStep);
  return { summary, text: textLines.join('\n') + '\n' };
}
