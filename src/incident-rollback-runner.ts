import {
  ActionRowBuilder,
  AuditLogEvent,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type Guild,
} from 'discord.js';
import {
  createGuildSnapshot,
  getGuildSnapshot,
  listGuildSnapshots,
  updateAntiNukeCase,
} from './dashboard-api.js';
import type { AntiNukeSettings } from './antinuke.js';
import type { AntiNukeActionResult } from './antinuke-actions.js';
import {
  IncidentAuditJournal,
  cleanupIncidentResources,
  planIncidentRollback,
  restoreIncidentStructure,
} from './incident-rollback.js';
import { captureGuildStructure, MAX_SNAPSHOT_BYTES, snapshotByteSize } from './snapshots.js';

/**
 * Restore point = newest non-incident snapshot taken before the actor's FIRST destructive action
 * (not before the join-extended window start, which could skip a snapshot taken after joining).
 */
export function selectRestorePoint<
  T extends { id: string; created_at: string; origin?: string | null },
>(
  snapshots: T[],
  plan: { restore: Array<{ createdTimestamp: number }> },
  incidentEndAt: number,
): T | null {
  const firstDamage = plan.restore.reduce(
    (min, entry) => Math.min(min, entry.createdTimestamp),
    incidentEndAt,
  );
  return (
    [...snapshots]
      .filter((item) => item.origin !== 'incident' && Date.parse(item.created_at) < firstDamage)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] ?? null
  );
}

/** "Undo rollback" button for the #hex-logs embed (the handler only lets the owner use it). */
export function rollbackUndoComponents(caseId: string, available: boolean) {
  if (!available) return [];
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('antinuke:rollback-undo:' + caseId)
        .setLabel('Undo rollback')
        .setStyle(ButtonStyle.Secondary),
    ),
  ];
}

/** Shared journal fed by GuildAuditLogEntryCreate; used by every enforcement path. */
export const incidentAuditJournal = new IncidentAuditJournal();

/** Longest look-back for an actor that joined recently (bots/raiders that act right after joining). */
export const MAX_JOIN_LOOKBACK_MS = 30 * 60_000;

/**
 * Incident window start: the detection window, extended back to when the actor joined if that
 * was recently (capped). Attribution stays per actor, so a wider window never touches others.
 */
export function resolveIncidentStartAt(input: {
  now: number;
  windowSeconds: number;
  actorJoinedAt: number | null;
}): number {
  const windowStart = input.now - input.windowSeconds * 1000;
  const floor = input.now - MAX_JOIN_LOOKBACK_MS;
  const joined = input.actorJoinedAt;
  const start =
    joined !== null && Number.isFinite(joined) && joined < windowStart
      ? Math.max(joined, floor)
      : windowStart;
  return Math.max(0, start);
}

/**
 * Runs the automatic post-incident rollback for one actor after an applied response and
 * returns the updated action result (case already persisted).
 */
export async function runIncidentRollback(
  guild: Guild,
  executorId: string,
  caseRecord: { id: string },
  settings: AntiNukeSettings,
  inputResult: AntiNukeActionResult,
  options: { actorJoinedAt?: number | null } = {},
): Promise<AntiNukeActionResult> {
  let actionResult = inputResult;
  const incidentEndAt = Date.now();
  const incidentStartAt = resolveIncidentStartAt({
    now: incidentEndAt,
    windowSeconds: settings.windowSeconds,
    actorJoinedAt: options.actorJoinedAt ?? null,
  });
  let preIncidentSnapshot = null;
  let preIncidentSnapshotId: string | null = null;
  let automaticSnapshotId: string | null = null;
  const failures: string[] = [];
  let availableSnapshots: Awaited<ReturnType<typeof listGuildSnapshots>> = [];
  try {
    availableSnapshots = await listGuildSnapshots(guild.id);
  } catch (error) {
    failures.push(
      'Could not load a pre-incident snapshot: ' +
        (error instanceof Error ? error.message : 'snapshot storage unavailable'),
    );
  }
  let postIncidentSnapshot = null;
  try {
    postIncidentSnapshot = await captureGuildStructure(guild);
    const bytes = snapshotByteSize(postIncidentSnapshot);
    if (bytes <= 256 * 1024) {
      if (bytes <= MAX_SNAPSHOT_BYTES) {
        try {
          const saved = await createGuildSnapshot(
            guild.id,
            { ...postIncidentSnapshot, origin: 'incident' },
            bytes,
          );
          automaticSnapshotId = saved.id;
        } catch (error) {
          automaticSnapshotId = 'case-inline';
          failures.push(
            'Snapshot table write failed; using bounded inline case snapshot: ' +
              (error instanceof Error ? error.message : 'snapshot storage unavailable'),
          );
        }
      } else {
        automaticSnapshotId = 'case-inline';
      }
    } else {
      failures.push(
        'Automatic pre-rollback snapshot exceeded the 256 KiB inline safety limit; rollback skipped.',
      );
    }
  } catch (error) {
    failures.push(
      'Automatic pre-rollback snapshot failed: ' +
        (error instanceof Error ? error.message : 'snapshot storage unavailable'),
    );
  }
  const journalEntries = incidentAuditJournal.get(
    guild.id,
    executorId,
    incidentStartAt,
    incidentEndAt,
  );
  let fetchedEntries: typeof journalEntries = [];
  try {
    const audit = await guild.fetchAuditLogs({ limit: 100, user: executorId });
    fetchedEntries = [...audit.entries.values()].map((item) => ({
      id: item.id,
      action: item.action,
      executorId: item.executorId,
      targetId: item.targetId,
      createdTimestamp: item.createdTimestamp,
      changes: item.changes.map((change) => ({
        key: change.key,
        old: change.old,
        new: change.new,
      })),
    }));
  } catch (error) {
    failures.push(
      'Could not refresh executor audit entries: ' +
        (error instanceof Error ? error.message : 'audit log unavailable'),
    );
  }
  const uniqueEntries = new Map<string, (typeof journalEntries)[number]>();
  for (const item of [...journalEntries, ...fetchedEntries]) uniqueEntries.set(item.id, item);
  const rollbackPlan = planIncidentRollback({
    guildId: guild.id,
    actorId: executorId,
    startAt: incidentStartAt,
    endAt: incidentEndAt,
    entries: [...uniqueEntries.values()],
    foreignTouches: incidentAuditJournal
      .touchesSince(guild.id, executorId, incidentStartAt)
      .filter((touch) => touch.executorId !== guild.client.user?.id),
  });
  const restorePoint = selectRestorePoint(availableSnapshots, rollbackPlan, incidentEndAt);
  if (restorePoint) {
    try {
      preIncidentSnapshotId = restorePoint.id;
      preIncidentSnapshot = await getGuildSnapshot(guild.id, restorePoint.id);
    } catch (error) {
      failures.push(
        'Could not load a pre-incident snapshot: ' +
          (error instanceof Error ? error.message : 'snapshot storage unavailable'),
      );
    }
  }
  const rollbackStartedAt = Date.now();
  const auditJournal = [...uniqueEntries.values()].slice(-100).map((item) => ({
    ...item,
    changes: item.changes.slice(0, 12),
  }));
  const rollbackDraft = {
    mode: settings.rollbackMode,
    auditEntries: auditJournal,
    actorId: executorId,
    startAt: incidentStartAt,
    endAt: incidentEndAt,
    startedAt: rollbackStartedAt,
    automaticSnapshotId,
    preIncidentSnapshotId,
    postIncidentSnapshot,
    plan: rollbackPlan,
    cleanup: null,
    restoration: null,
    failures: [...failures],
  };
  let rollbackCaseSaved = false;
  try {
    rollbackCaseSaved = await updateAntiNukeCase(caseRecord.id, {
      action_status: actionResult.status,
      action_reason: actionResult.reason,
      undo_data: { ...(actionResult.undoData ?? {}), incidentRollback: rollbackDraft },
    });
    if (!rollbackCaseSaved) {
      failures.push(
        'Rollback skipped because the incident snapshot could not be saved to the case.',
      );
    }
  } catch (error) {
    failures.push(
      'Rollback skipped because its snapshot and audit plan could not be persisted to the case: ' +
        (error instanceof Error ? error.message : 'case storage unavailable'),
    );
  }
  const cleanup = {
    channelsDeleted: 0,
    rolesDeleted: 0,
    webhooksDeleted: 0,
    invitesDeleted: 0,
    emojisDeleted: 0,
    stickersDeleted: 0,
    messagesDeleted: 0,
    failures: [] as string[],
  };
  let restoration = null;
  if (!automaticSnapshotId || !rollbackCaseSaved) {
    failures.push('Rollback skipped: the mandatory pre-rollback snapshot could not be persisted.');
  } else {
    const cleaned = await cleanupIncidentResources(guild, rollbackPlan);
    Object.assign(cleanup, cleaned);
    failures.push(...cleaned.failures);
    if (settings.rollbackMode === 'cleanup_and_restore') {
      restoration = await restoreIncidentStructure(
        guild,
        rollbackPlan,
        preIncidentSnapshot?.snapshot ?? null,
      );
      failures.push(...restoration.failures);
    }
  }
  const deletedRoleIds = new Set(
    rollbackPlan.restore
      .filter((item) => item.action === AuditLogEvent.RoleDelete)
      .map((item) => item.targetId)
      .filter((id): id is string => Boolean(id)),
  );
  const deletedChannelIds = new Set(
    rollbackPlan.restore
      .filter((item) => item.action === AuditLogEvent.ChannelDelete)
      .map((item) => item.targetId)
      .filter((id): id is string => Boolean(id)),
  );
  const rollbackData = {
    mode: settings.rollbackMode,
    auditEntries: auditJournal,
    actorId: executorId,
    startAt: incidentStartAt,
    endAt: incidentEndAt,
    startedAt: rollbackStartedAt,
    preIncidentStructure: {
      roles: (preIncidentSnapshot?.snapshot.roles ?? [])
        .filter((item) => deletedRoleIds.has(item.id))
        .map(({ id, name }) => ({ id, name })),
      channels: (preIncidentSnapshot?.snapshot.channels ?? [])
        .filter((item) => deletedChannelIds.has(item.id))
        .map(({ id, name, type, parent_id }) => ({ id, name, type, parent_id })),
    },
    automaticSnapshotId,
    preIncidentSnapshotId,
    postIncidentSnapshot,
    plan: rollbackPlan,
    cleanup,
    restoration,
    failures,
    undoAvailable: false,
    completedAt: new Date().toISOString(),
  };
  actionResult = {
    ...actionResult,
    reversible: actionResult.reversible,
    undoData: { ...(actionResult.undoData ?? {}), incidentRollback: rollbackData },
    reason:
      actionResult.reason +
      ' Automatic rollback: ' +
      cleanup.channelsDeleted +
      ' channels, ' +
      cleanup.rolesDeleted +
      ' roles, ' +
      cleanup.webhooksDeleted +
      ' webhooks and ' +
      cleanup.messagesDeleted +
      ' messages cleaned; ' +
      (restoration?.channelsCreated ?? 0) +
      ' channels and ' +
      (restoration?.rolesCreated ?? 0) +
      ' roles restored.',
  };
  const logChannel =
    (settings.logChannelId ? guild.channels.cache.get(settings.logChannelId) : null) ??
    guild.channels.cache.find((channel) => channel.name === 'hex-logs') ??
    null;
  if (logChannel?.isTextBased() && 'send' in logChannel) {
    const changed =
      (restoration?.rolesUpdated ?? 0) +
      (restoration?.overwritesRestored ?? 0) +
      (restoration?.membersUpdated ?? 0) +
      (restoration?.guildSettingsRestored ?? 0);
    const logEmbed = new EmbedBuilder()
      .setColor(failures.length ? 0xe67e22 : 0x2ecc71)
      .setTitle('Hexguard · Incident rollback')
      .addFields(
        { name: 'Actor', value: executorId, inline: true },
        { name: 'Mode', value: settings.rollbackMode, inline: true },
        {
          name: 'Channels / roles cleaned',
          value: cleanup.channelsDeleted + ' / ' + cleanup.rolesDeleted,
          inline: true,
        },
        {
          name: 'Webhooks / messages cleaned',
          value: cleanup.webhooksDeleted + ' / ' + cleanup.messagesDeleted,
          inline: true,
        },
        {
          name: 'Channels / roles restored',
          value: (restoration?.channelsCreated ?? 0) + ' / ' + (restoration?.rolesCreated ?? 0),
          inline: true,
        },
        { name: 'Changes reverted', value: String(changed), inline: true },
        {
          name: 'Failures',
          value: failures.length ? failures.slice(0, 8).join('\n').slice(0, 1024) : 'None',
          inline: false,
        },
      )
      .setTimestamp();
    await logChannel
      .send({
        embeds: [logEmbed],
        components: rollbackUndoComponents(
          caseRecord.id,
          Boolean(automaticSnapshotId && rollbackCaseSaved),
        ),
        allowedMentions: { parse: [] },
      })
      .catch((error) => {
        console.warn('Incident rollback log could not be delivered:', error);
      });
  } else {
    failures.push('No #hex-logs or configured Anti-nuke log channel is available.');
  }
  const rollbackCaseFinalSaved = await updateAntiNukeCase(caseRecord.id, {
    action_status: actionResult.status,
    action_reason: actionResult.reason,
    undo_data: actionResult.undoData,
  });
  rollbackData.undoAvailable = rollbackCaseFinalSaved && rollbackCaseSaved;
  actionResult = {
    ...actionResult,
    undoData: { ...(actionResult.undoData ?? {}), incidentRollback: rollbackData },
  };
  return actionResult;
}
