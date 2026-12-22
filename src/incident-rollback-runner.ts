import { buildIncidentReview, buildIncidentReviewEmbed } from './incident-review.js';
import { buttonEmoji } from './emojis.js';
import {
  ActionRowBuilder,
  AuditLogEvent,
  ButtonBuilder,
  ButtonStyle,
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
  cleanupIncidentMessages,
  cleanupIncidentResources,
  compactChanges,
  planIncidentRollback,
  restoreIncidentStructure,
} from './incident-rollback.js';
import { buildPostMortem } from './postmortem.js';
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
export function rollbackUndoComponents(caseId: string, available: boolean, canApply = false) {
  if (!available && !canApply) return [];
  const row = new ActionRowBuilder<ButtonBuilder>();
  if (canApply)
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('antinuke:rollback-apply:' + caseId)
        .setLabel('Apply restore')
        .setEmoji(buttonEmoji('restore'))
        .setStyle(ButtonStyle.Success),
    );
  if (available)
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('antinuke:rollback-undo:' + caseId)
        .setLabel('Undo rollback')
        .setEmoji(buttonEmoji('undo'))
        .setStyle(ButtonStyle.Secondary),
    );
  return [row];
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
const guildRollbackLocks = new Map<string, Promise<unknown>>();

/**
 * Serializes work per guild: two rollbacks in the same server (e.g. several actors from one
 * burst) must never rebuild or delete channels at the same time.
 */
export function withGuildRollbackLock<T>(guildId: string, task: () => Promise<T>): Promise<T> {
  const previous = guildRollbackLocks.get(guildId) ?? Promise.resolve();
  const run = previous.then(task, task);
  const tail = run.catch(() => undefined);
  guildRollbackLocks.set(guildId, tail);
  void tail.then(() => {
    if (guildRollbackLocks.get(guildId) === tail) guildRollbackLocks.delete(guildId);
  });
  return run;
}

export type IncidentRollbackOptions = {
  actorJoinedAt?: number | null;
  detectedAt?: number;
  containedAt?: number | null;
  trigger?: string;
  /** Tag + ID captured before containment (a kicked actor renders as @unknown-user). */
  actorLabel?: string;
  containSummary?: string;
};

export function runIncidentRollback(
  guild: Guild,
  executorId: string,
  caseRecord: { id: string },
  settings: AntiNukeSettings,
  inputResult: AntiNukeActionResult,
  options: IncidentRollbackOptions = {},
): Promise<AntiNukeActionResult> {
  return runLockedWithReportTimeout(
    guild.id,
    () =>
      runIncidentRollbackUnlocked(guild, executorId, caseRecord, settings, inputResult, options),
    ROLLBACK_TIMEOUT_MS,
    () => ({
      ...inputResult,
      reason:
        inputResult.reason +
        ' Automatic rollback did not finish within ' +
        ROLLBACK_TIMEOUT_MS / 1000 +
        ' s and is still running. Check the case and use a manual restore if needed.',
    }),
  );
}

/**
 * The caller gets an answer after `reportMs`, but the server stays locked until the work really
 * ends (up to MAX_ROLLBACK_LOCK_MS): Discord calls cannot be aborted, and a second rollback
 * running next to an unfinished one would rebuild and delete the same channels.
 */
export function runLockedWithReportTimeout<T>(
  guildId: string,
  start: () => Promise<T>,
  reportMs: number,
  onTimeout: () => T,
  lockMs = MAX_ROLLBACK_LOCK_MS,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    void withGuildRollbackLock(guildId, async () => {
      const work = start();
      withRollbackTimeout(work, reportMs, onTimeout).then(resolve, reject);
      await withRollbackTimeout<unknown>(work, lockMs, () => undefined).catch(() => undefined);
    });
  });
}

const rollbackActions = new Set<string>();
/** One restore or undo per case at a time (double clicks, two admins). */
export function claimRollbackAction(caseId: string) {
  if (rollbackActions.has(caseId)) return false;
  rollbackActions.add(caseId);
  return true;
}
export function releaseRollbackAction(caseId: string) {
  rollbackActions.delete(caseId);
}

export const ROLLBACK_TIMEOUT_MS = 90_000;
export const MAX_ROLLBACK_LOCK_MS = 10 * 60_000;

/**
 * The actor's audit entries from the current burst only: inside the incident window, and after
 * the last quiet gap longer than the detection window. The audit-log fetch returns the actor's
 * last 100 entries, so without this an earlier test or attack by the same actor would appear in
 * the timeline and inflate time-to-contain.
 */
export function burstEntries<T extends { executorId: string | null; createdTimestamp: number }>(
  entries: T[],
  actorId: string,
  window: { startAt: number; endAt: number; gapMs: number },
): T[] {
  const own = entries
    .filter(
      (entry) =>
        entry.executorId === actorId &&
        entry.createdTimestamp >= window.startAt &&
        entry.createdTimestamp <= window.endAt,
    )
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp);
  let cut = 0;
  for (let n = 1; n < own.length; n++)
    if (own[n]!.createdTimestamp - own[n - 1]!.createdTimestamp > window.gapMs) cut = n;
  return own.slice(cut);
}

/**
 * Stops waiting for `work` after `ms`. The underlying work is not cancelled (Discord calls
 * cannot be aborted safely).
 */
export function withRollbackTimeout<T>(
  work: Promise<T>,
  ms: number,
  onTimeout: () => T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      console.warn('Incident rollback timed out after ' + ms + ' ms.');
      resolve(onTimeout());
    }, ms);
    timer.unref?.();
  });
  work.catch(() => undefined);
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

async function runIncidentRollbackUnlocked(
  guild: Guild,
  executorId: string,
  caseRecord: { id: string },
  settings: AntiNukeSettings,
  inputResult: AntiNukeActionResult,
  options: IncidentRollbackOptions = {},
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
      failures.push(
        'Automatic pre-rollback snapshot exceeded the 256 KiB compressed storage limit; rollback skipped.',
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
    changes: compactChanges(item.changes),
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
    rollbackCaseSaved = await updateAntiNukeCase(
      caseRecord.id,
      {
        action_status: actionResult.status,
        action_reason: actionResult.reason,
        undo_data: { ...(actionResult.undoData ?? {}), incidentRollback: rollbackDraft },
      },
      guild.id,
    );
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
    try {
      // Structure first (attacker channels/roles out, deleted ones back), messages last.
      const cleaned = await cleanupIncidentResources(guild, rollbackPlan, { messages: false });
      if (settings.rollbackMode === 'cleanup_and_restore') {
        restoration = await restoreIncidentStructure(
          guild,
          rollbackPlan,
          preIncidentSnapshot?.snapshot ?? null,
        );
      }
      const resourceFailures = cleaned.failures.length;
      await cleanupIncidentMessages(guild, rollbackPlan, cleaned);
      Object.assign(cleanup, cleaned);
      failures.push(...cleaned.failures.slice(0, resourceFailures));
      if (restoration) failures.push(...restoration.failures);
      failures.push(...cleaned.failures.slice(resourceFailures));
    } catch (error) {
      // Keep going: the report below must still be posted with what happened.
      failures.push(
        'Rollback step failed: ' + (error instanceof Error ? error.message : String(error)),
      );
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
  const review = buildIncidentReview({
    mode: settings.rollbackMode,
    plan: rollbackPlan,
    cleanup,
    restoration,
    failures,
  });
  const rollbackData = {
    review,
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
    let logEmbed: ReturnType<typeof buildIncidentReviewEmbed> | null = null;
    try {
      logEmbed = buildIncidentReviewEmbed(review, executorId, undefined, options.actorLabel);
    } catch (error) {
      // Never lose the timeline because the embed failed validation.
      console.warn('Incident review embed could not be built:', error);
    }
    // One message: the review embed (with its buttons), a plain-language timeline and a .txt copy.
    const names: Record<string, string> = {};
    for (const item of [
      ...rollbackData.preIncidentStructure.roles,
      ...rollbackData.preIncidentStructure.channels,
    ])
      names[item.id] = item.name;
    for (const entry of rollbackPlan.restore) {
      const name = entry.changes.find((change) => change.key === 'name')?.old;
      if (entry.targetId && typeof name === 'string' && !names[entry.targetId])
        names[entry.targetId] = name;
    }
    const restorationMaps = restoration as
      | (typeof restoration & {
          channelIdMap?: Record<string, string>;
          roleIdMap?: Record<string, string>;
        })
      | null;
    const postMortem = buildPostMortem({
      locale: guild.preferredLocale?.toLowerCase().startsWith('es') ? 'es' : 'en',
      actorLabel: options.actorLabel ?? '<@' + executorId + '>',
      trigger: options.trigger ?? 'Anti-nuke limit reached',
      detectedAt: options.detectedAt ?? incidentEndAt,
      containedAt:
        actionResult.status === 'applied' ? (options.containedAt ?? incidentEndAt) : null,
      containSummary:
        options.containSummary ?? actionResult.action + ' (' + actionResult.status + ')',
      rollbackStartedAt: rollbackStartedAt,
      completedAt: Date.now(),
      // Only this burst: older audit entries by the same actor (e.g. an earlier test) are not
      // part of the incident and would distort the timeline and time-to-contain.
      auditEntries: burstEntries(auditJournal, executorId, {
        startAt: incidentStartAt,
        endAt: Date.now(),
        gapMs: Math.max(1, settings.windowSeconds) * 1000,
      }),
      cleanup,
      restoration: restorationMaps,
      names,
      failures,
    });
    await logChannel
      .send({
        content: postMortem.summary,
        files: [
          {
            attachment: Buffer.from(postMortem.text, 'utf8'),
            name: 'hexguard-incident-' + caseRecord.id.slice(0, 8) + '.txt',
          },
        ],
        embeds: logEmbed ? [logEmbed] : [],
        components: rollbackUndoComponents(
          caseRecord.id,
          Boolean(automaticSnapshotId && rollbackCaseSaved),
          review.pending.length > 0 && Boolean(automaticSnapshotId && rollbackCaseSaved),
        ),
        allowedMentions: { parse: [] },
      })
      .catch(async (error) => {
        console.warn(
          'Incident rollback log could not be delivered; retrying as plain text:',
          error,
        );
        // The timeline is what matters: retry without the embed and buttons.
        await logChannel
          .send({
            content: postMortem.summary,
            files: [
              {
                attachment: Buffer.from(postMortem.text, 'utf8'),
                name: 'hexguard-incident-' + caseRecord.id.slice(0, 8) + '.txt',
              },
            ],
            allowedMentions: { parse: [] },
          })
          .catch((retryError) => {
            console.warn('Incident rollback log retry failed:', retryError);
          });
      });
  } else {
    failures.push('No #hex-logs or configured Anti-nuke log channel is available.');
  }
  // Persist the real undo state: write it before saving so the stored case says `true`
  // whenever the snapshot exists, then correct the in-memory copy if the save failed.
  rollbackData.undoAvailable = Boolean(rollbackCaseSaved);
  actionResult = {
    ...actionResult,
    undoData: { ...(actionResult.undoData ?? {}), incidentRollback: rollbackData },
  };
  const rollbackCaseFinalSaved = await updateAntiNukeCase(
    caseRecord.id,
    {
      action_status: actionResult.status,
      action_reason: actionResult.reason,
      undo_data: actionResult.undoData,
    },
    guild.id,
  );
  rollbackData.undoAvailable = rollbackCaseFinalSaved && rollbackCaseSaved;
  actionResult = {
    ...actionResult,
    undoData: { ...(actionResult.undoData ?? {}), incidentRollback: rollbackData },
  };
  return actionResult;
}
