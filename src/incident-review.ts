/**
 * Incident review report: what the attacker deleted, created and changed, what was (or will be)
 * restored, and what cannot be restored. Pure, so the same object feeds the #hex-logs embed and
 * the dashboard (it is persisted inside the case's rollback data).
 */
import { AuditLogEvent, EmbedBuilder } from 'discord.js';
import type { IncidentAuditRecord, IncidentRollbackPlan } from './incident-rollback.js';
import { emoji } from './emojis.js';

export type IncidentReview = {
  mode: 'off' | 'cleanup' | 'cleanup_and_restore';
  deleted: string[];
  created: string[];
  changed: string[];
  restored: string[];
  pending: string[];
  cannotRestore: string[];
  failures: string[];
};

type Counts = {
  channelsDeleted?: number;
  rolesDeleted?: number;
  webhooksDeleted?: number;
  invitesDeleted?: number;
  emojisDeleted?: number;
  stickersDeleted?: number;
  messagesDeleted?: number;
};
type Restoration = {
  channelsCreated?: number;
  rolesCreated?: number;
  rolesUpdated?: number;
  overwritesRestored?: number;
  membersUpdated?: number;
  guildSettingsRestored?: number;
} | null;

function nameOf(entry: IncidentAuditRecord): string {
  const name = entry.changes.find((c) => c.key === 'name');
  const value = (name?.old ?? name?.new) as unknown;
  return typeof value === 'string' && value
    ? value
    : entry.targetId
      ? '`' + entry.targetId + '`'
      : 'unknown';
}

const plural = (n: number, word: string) => n + ' ' + word + (n === 1 ? '' : 's');

export function buildIncidentReview(input: {
  mode: IncidentReview['mode'];
  plan: IncidentRollbackPlan;
  cleanup: Counts;
  restoration: Restoration;
  failures: string[];
  bannedOrKicked?: number;
}): IncidentReview {
  const { plan, cleanup, restoration } = input;
  const by = (action: number) => plan.restore.filter((e) => e.action === action);
  const deletedChannels = by(AuditLogEvent.ChannelDelete);
  const deletedRoles = by(AuditLogEvent.RoleDelete);
  const deleted = [
    ...deletedChannels.map((e) => 'Channel #' + nameOf(e)),
    ...deletedRoles.map((e) => 'Role @' + nameOf(e)),
  ];
  const createdCounts = new Map<string, number>();
  for (const target of plan.cleanup)
    createdCounts.set(target.resource, (createdCounts.get(target.resource) ?? 0) + 1);
  const created = [...createdCounts].map(([resource, n]) => plural(n, resource));
  const changed: string[] = [];
  const channelUpdates = by(AuditLogEvent.ChannelUpdate).length;
  const roleUpdates = by(AuditLogEvent.RoleUpdate).length;
  const guildUpdates = by(AuditLogEvent.GuildUpdate).length;
  if (channelUpdates) changed.push(plural(channelUpdates, 'channel edit'));
  if (roleUpdates) changed.push(plural(roleUpdates, 'role edit'));
  if (guildUpdates) changed.push(plural(guildUpdates, 'server setting change'));
  if (plan.memberRoleChanges.length)
    changed.push('Roles of ' + plural(plan.memberRoleChanges.length, 'member') + ' changed');

  const restored: string[] = [];
  const cleaned = [
    ['channel', cleanup.channelsDeleted],
    ['role', cleanup.rolesDeleted],
    ['webhook', cleanup.webhooksDeleted],
    ['invite', cleanup.invitesDeleted],
    ['emoji', cleanup.emojisDeleted],
    ['sticker', cleanup.stickersDeleted],
    ['spam message', cleanup.messagesDeleted],
  ] as const;
  for (const [word, n] of cleaned)
    if (n) restored.push('Removed ' + plural(n, word) + ' the attacker created');
  if (restoration) {
    if (restoration.channelsCreated)
      restored.push('Recreated ' + plural(restoration.channelsCreated, 'deleted channel'));
    if (restoration.rolesCreated)
      restored.push('Recreated ' + plural(restoration.rolesCreated, 'deleted role'));
    const reverted =
      (restoration.rolesUpdated ?? 0) +
      (restoration.overwritesRestored ?? 0) +
      (restoration.guildSettingsRestored ?? 0);
    if (reverted) restored.push('Reverted ' + plural(reverted, 'setting/permission change'));
    if (restoration.membersUpdated)
      restored.push('Fixed roles for ' + plural(restoration.membersUpdated, 'member'));
  }

  const pending: string[] = [];
  if (input.mode !== 'cleanup_and_restore' && (deleted.length || changed.length)) {
    if (deleted.length) pending.push('Recreate ' + plural(deleted.length, 'deleted item'));
    if (changed.length) pending.push('Revert ' + changed.join(', '));
  }

  const cannotRestore: string[] = [];
  if (deletedChannels.length)
    cannotRestore.push('Messages inside deleted channels (Discord deletes them for good)');
  if (deletedRoles.length)
    cannotRestore.push(
      'Recreated roles get new IDs; bots or integrations that used the old role ID must be updated',
    );
  if (deletedChannels.length || deletedRoles.length)
    cannotRestore.push('Pins, threads, webhooks and invites that lived in deleted channels');
  if (input.bannedOrKicked)
    cannotRestore.push(
      plural(input.bannedOrKicked, 'member') +
        ' kicked/banned: unban is possible, but they must rejoin themselves',
    );
  if (plan.skipped.length)
    cannotRestore.push(
      plural(plan.skipped.length, 'item') + ' left as is because someone else edited it afterwards',
    );
  if (!restoration && input.mode === 'cleanup_and_restore' && deleted.length)
    cannotRestore.push('No restore was possible (no snapshot or the rollback was skipped)');

  return {
    mode: input.mode,
    deleted: deleted.slice(0, 50),
    created,
    changed,
    restored,
    pending,
    cannotRestore,
    failures: input.failures.slice(0, 10),
  };
}

function list(items: string[], empty: string, max = 1024) {
  if (!items.length) return empty;
  const lines: string[] = [];
  let size = 0;
  for (const [index, item] of items.entries()) {
    const line = '• ' + item;
    if (size + line.length + 30 > max) {
      lines.push('… and ' + (items.length - index) + ' more');
      break;
    }
    lines.push(line);
    size += line.length + 1;
  }
  return lines.join('\n');
}

export function buildIncidentReviewEmbed(
  review: IncidentReview,
  actorId: string,
  caseNumber?: number,
  /** Tag + ID captured before containment; falls back to a mention. */
  actorLabel?: string,
) {
  const bad = review.failures.length > 0;
  return new EmbedBuilder()
    .setColor(bad ? 0xe67e22 : 0x2ecc71)
    .setTitle(emoji('restore') + ' Incident review' + (caseNumber ? ' · case #' + caseNumber : ''))
    .setDescription(
      'Attacker: ' +
        (actorLabel ?? '<@' + actorId + '> (`' + actorId + '`)') +
        ' · rollback mode: `' +
        review.mode +
        '`',
    )
    .addFields(
      { name: emoji('nuke') + ' Deleted', value: list(review.deleted, 'Nothing') },
      { name: emoji('bug') + ' Created', value: list(review.created, 'Nothing'), inline: true },
      { name: emoji('patch') + ' Changed', value: list(review.changed, 'Nothing'), inline: true },
      { name: emoji('ok') + ' Restored', value: list(review.restored, 'Nothing yet') },
      ...(review.pending.length
        ? [
            {
              name: emoji('undo') + ' Not restored yet (owner can apply)',
              value: list(review.pending, ''),
            },
          ]
        : []),
      { name: emoji('no') + " Can't be restored", value: list(review.cannotRestore, 'Nothing') },
      ...(review.failures.length
        ? [{ name: emoji('warning') + ' Problems', value: list(review.failures, '') }]
        : []),
    )
    .setTimestamp();
}
