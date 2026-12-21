/**
 * Actor labels and containment wording for Anti-nuke reports. Pure: no Discord calls.
 * Labels are captured before containment, because a kicked or banned account renders as
 * "@unknown-user" once it has left the server.
 */
export type ActorInfo = { id: string; tag?: string | null; bot?: boolean };

function isInvisible(code: number): boolean {
  return (
    code < 0x20 ||
    code === 0x7f ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069) ||
    code === 0xfeff
  );
}

export function formatActorLabel(actor: ActorInfo): string {
  // Usernames are user-controlled: drop markdown, mention, link and control/bidi characters.
  const tag = [...(actor.tag ?? '')]
    .filter((ch) => !isInvisible(ch.codePointAt(0) ?? 0))
    .join('')
    .replace(/[`*_~|<>@\\[\]()!:/]/g, '')
    .trim()
    .slice(0, 64);
  return (tag ? '**' + tag + '** ' : '') + (actor.bot ? '[bot] ' : '') + '(`' + actor.id + '`)';
}

export type NearLimitDelivery = 'sent' | 'failed' | 'bot' | 'none';

export function buildNearLimitLogLine(input: {
  es: boolean;
  actorLabel: string;
  count: number;
  threshold: number;
  what: string;
  delivery: NearLimitDelivery;
}): string {
  const { es } = input;
  const note =
    input.delivery === 'bot'
      ? es
        ? 'Es un bot: a los bots no se les puede enviar DM, así que no se ha enviado aviso.'
        : "It is a bot: bots can't be DMed, so no warning DM was sent."
      : input.delivery === 'none'
        ? es
          ? 'No está en el servidor, así que no se ha enviado DM.'
          : 'Not in the server, so no warning DM was sent.'
        : input.delivery === 'sent'
          ? es
            ? 'Se le ha avisado por DM.'
            : 'They were warned by DM.'
          : es
            ? 'No se pudo entregar el DM de aviso.'
            : 'The warning DM could not be delivered.';
  return (
    (es ? '⚠️ Aviso límite−1: ' : '⚠️ Limit−1 warning: ') +
    input.actorLabel +
    ' ' +
    input.count +
    '/' +
    input.threshold +
    ' × ' +
    input.what +
    '. ' +
    note
  );
}

const CONTAIN_COPY: Record<string, [string, string]> = {
  kick: ['member kicked', 'miembro expulsado'],
  ban: ['member banned', 'miembro baneado'],
  quarantine: [
    'quarantined (removable roles stripped)',
    'en cuarentena (roles retirables quitados)',
  ],
  'remove-roles': ['removable roles removed', 'roles retirables quitados'],
  timeout: ['member timed out', 'miembro silenciado (timeout)'],
};

/** Human containment summary for the incident report (bots lose their integration on kick/ban). */
export function describeContainment(input: {
  es: boolean;
  action: string;
  status: string;
  bot: boolean;
}): string {
  const { es } = input;
  if (input.status !== 'applied')
    return (es ? 'no aplicada: ' : 'not applied: ') + input.action + ' (' + input.status + ')';
  if (input.bot && (input.action === 'kick' || input.action === 'ban'))
    return input.action === 'kick'
      ? es
        ? 'bot expulsado; Discord retira su integración y su rol gestionado'
        : 'bot kicked; Discord removes its integration and managed role'
      : es
        ? 'bot baneado; Discord retira su integración y su rol gestionado'
        : 'bot banned; Discord removes its integration and managed role';
  const copy = CONTAIN_COPY[input.action];
  return copy ? (es ? copy[1] : copy[0]) : input.action;
}

/** True when the case holds a saved rollback that the owner can undo (same rule as the button). */
export function isRollbackUndoAvailable(undoData: unknown): boolean {
  const rollback = (undoData as Record<string, unknown> | null | undefined)?.incidentRollback;
  if (!rollback || typeof rollback !== 'object') return false;
  const data = rollback as Record<string, unknown>;
  return Boolean(data.automaticSnapshotId) && data.undoAvailable !== false;
}

/** Case-report wording that matches the Undo / Undo rollback buttons actually offered. */
export function describeReversibility(input: {
  actionReversible: boolean;
  rollbackUndoAvailable: boolean;
}): string {
  if (input.actionReversible && input.rollbackUndoAvailable)
    return 'Yes: Undo (action) and Undo rollback';
  if (input.actionReversible) return 'Yes: Undo';
  if (input.rollbackUndoAvailable)
    return 'Rollback only: use Undo rollback (the kick/ban itself cannot be undone)';
  return 'No';
}

/** Owner confirm/deny button labels; a bot cannot be "me", so bot actors ask about authorisation. */
export function confirmButtonLabels(es: boolean, bot: boolean): { yes: string; no: string } {
  if (bot)
    return es
      ? { yes: 'Lo autoricé yo', no: 'No lo autoricé' }
      : { yes: 'I authorised it', no: 'Not authorised' };
  return es ? { yes: 'Sí, fui yo', no: 'No fui yo' } : { yes: 'Yes, it was me', no: 'No, not me' };
}
