import {
  checksOwnPermissions,
  handleModerationCommand,
  takeBotActionAttribution,
} from './moderation.js';
import { deleteExpiredModCases } from './moderation-store.js';
import { startModerationExpirySweeper } from './moderation-expiry.js';
import { handleModAppealInteraction, installModerationNotices } from './moderation-notices.js';
import { startPhishingListRefresh } from './phishing-list.js';
import { isLowTrust, preNukeChain } from './prenuke-chain.js';
import {
  buildNearLimitLogLine,
  describeContainment,
  describeReversibility,
  confirmButtonLabels,
  formatActorLabel,
  isRollbackUndoAvailable,
} from './actor-label.js';
import { buildPostMortem } from './postmortem.js';
import { handleSecurityCommand } from './security-status.js';
import { formatScoreSummary } from './audit-localization.js';
import { formatOptionalSettingsLines } from './settings-summary.js';
import { handleTicketStaffRoleMenu, TICKET_STAFF_ROLES_ID } from './tickets-interactions.js';
import { handleInviteAuditComponent, handleNewCommands } from './new-commands.js';
import { dmHelpReply, handleUserAppCommand } from './user-app.js';
import { handleAutocomplete } from './autocomplete.js';
import { handleHardeningButton, handleHardeningCommand, registerHardening } from './hardening.js';
import {
  handleHardening2Button,
  handleHardening2Command,
  registerHardening2,
  requireOwnerApproval,
} from './hardening2.js';
import { auditReportExportMessage, replyError, replyOk, replyWarn } from './reply.js';
import { BUILD_INFO, runtimeStatus } from './build-info.js';
import { extractJsonObject, runWorkersAi } from './workers-ai.js';
import { randomBytes } from 'node:crypto';
import {
  claimEarlySupporterSlot,
  parsePositiveInteger,
  shouldRemoveBetaTesterRole,
} from './community-roles.js';
import { INVITE_LINKS, fullInviteHint } from './invite-permissions.js';
import {
  channelAccessFailureNotice,
  channelVisibilityNotice,
  dedupePermissionNamesByBit,
  humanizePermissionName,
} from './check-visibility.js';
import 'dotenv/config';
import { flushTelemetry, initializeSentry } from './telemetry.js';
import {
  startDashboardServer,
  saveAuditHistory,
  markBaseFindings,
  consumeDmAiQuota,
  saveDmAiConsent,
  hasDmAiConsent,
  revokeDmAiConsent,
  getGuildModules,
  getAntiNukeSettings,
  setAntiNukeRollbackMode,
  createAntiNukeCase,
  updateAntiNukeCase,
  getAntiNukeCase,
  getAntiNukeCaseById,
  onAntiNukeUnprotected,
  addAntiNukeTrustedUser,
  deleteExpiredAntiNukeCases,
  clearGuildDeparture,
  markGuildDeparture,
  purgeDepartedGuilds,
  recordMissedDepartures,
  purgeExpiredRetentionData,
  getGhostPingSettings,
  saveGhostPingSettings,
  recordDashboardChange,
} from './dashboard-api.js';
import {
  ActionRowBuilder,
  AuditLogEvent,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  Events,
  MessageFlags,
  Partials,
  PermissionFlagsBits,
  REST,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type Guild,
  type GuildMember,
} from 'discord.js';
import { collect } from './collect.js';
import {
  planAntiNukeAction,
  executeAntiNukeAction,
  undoAntiNukeAction,
  isAntiNukeMemberTrusted,
  type AntiNukeResponseAction,
  type AntiNukeActionResult,
} from './antinuke-actions.js';
import {
  AntiNukeTestModeManager,
  buildAntiNukeTestModeLogCopy,
  isAntiNukeTestModeOwner,
} from './antinuke-test-mode.js';
import {
  AntiNukeWindow,
  getAntiNukeSeverity,
  shouldSendAntiNukeReminder,
  getTemporaryTrustedExpiry,
  classifyAntiNukeEntry,
  isAntiNukeTrusted,
  isSelfAction,
  type AntiNukeAlert,
  type AntiNukeNearLimit,
} from './antinuke.js';
import { filterFindings, runAudit } from './audit.js';
import { buildAuditPages } from './embed.js';
import { buildHelpEmbed, buildHelpMenu, HELP_MENU_ID, isHelpCategory } from './commandHelp.js';
import { commands } from './commands.js';
import { handleSetupWizard } from './setup-wizard.js';
import { registerHierarchyMonitor } from './hierarchy-monitor.js';
import { checkGuildHierarchy, formatHierarchyWarning } from './role-hierarchy.js';
import { registerCommands } from './registerCommands.js';
import { buildFixActions, type FixAction } from './fix.js';
import { isFixActionModuleEnabled } from './fix-modules.js';
import {
  applyFixAction,
  undoFixAction,
  getFixLogChannel,
  encodeAppliedFix,
  grantablePermissions,
  guildGrantable,
  withoutEmptyRoleFixes,
  decodeAppliedFix,
  type AppliedFix,
} from './fix-executor.js';
import {
  DM_AI_POLICY_VERSION,
  isSpanishRequest,
  noFixesReply,
  selectAllowedFixIds,
} from './dm-assistant.js';
import { isDmAiEnabled } from './dm-ai-config.js';
import {
  getTicketSchemaErrorMessage,
  getTicketSetupErrorMessage,
  getTicketStatusErrorMessage,
  runTicketHandlerSafely,
  type TicketErrorInteraction,
} from './ticket-safety.js';
import {
  handleTicketButton,
  handleTicketFaqMenu,
  handleTicketModal,
  setupTicketPanels,
  updateTicketDepartmentStatusCommand,
} from './tickets-interactions.js';
import {
  handleSocQueueButton,
  handleSocQueueCommand,
  purgeExpiredSocQueueMessages,
  syncSocQueuePanel,
} from './soc-queue.js';
import {
  applyPanicLockdown,
  handleRaidCommand,
  handleRaidModeCommand,
  registerRaidProtection,
  handleRaidUnlockButton,
  handleLockdownButton,
} from './raid-runtime.js';
import { getRaidSettings } from './raid-store.js';
import { panicPolicy } from './panic-tiers.js';
import {
  notifyPanicActivation,
  scheduleAnalysisReport,
  type PanicLockdownState,
} from './panic-notify.js';
import { registerMessageFloodProtection } from './message-flood-runtime.js';
import { handleRaidAutoModCommand } from './raid-automod.js';
import { handlePlaybookButton, handlePlaybookCommand } from './playbooks.js';
import { findMatchingDeleteExecutor, GhostPingMonitor } from './ghost-pings.js';
import { formatSecurityTactic, getAntiNukeTactic } from './tactics.js';
import {
  CommandCooldowns,
  commandCooldownKey,
  formatCommandCooldownMessage,
  isRaidCommandCooldownExempt,
} from './raid.js';
import {
  deleteExpiredCounterBaselineSamples,
  recordCounterBaselineEvent,
} from './counter-baselines.js';
import {
  handleBanEvasionButton,
  handleBanEvasionCommand,
  registerBanEvasion,
} from './ban-evasion.js';
import {
  registerJoinGate,
  handleJoinGateButton,
  handleJoinGateCommand,
  handleJoinGateModal,
} from './join-gate.js';
import { registerHoneypot, handleHoneypotCommand } from './honeypot.js';
import {
  applyTempModesToAntiNuke,
  handlePanicCommand,
  handleTempModeButton,
  registerTempModes,
  startStrictMode,
} from './guild-modes.js';
import { handleDrillButton, handleDrillCommand, registerDrillCleanup } from './drill.js';
import { handleAutoModPhishingButton, handleAutoModPhishingCommand } from './automod-phishing.js';
import {
  formatSnapshotTooLargeError,
  handleSnapshotCommand,
  maintainDailySnapshots,
  SnapshotTooLargeError,
} from './snapshots.js';
import { handleSnapshotRestoreButton } from './snapshot-restore.js';
import { canRestore, handleDelegateCommand, logPrivilegedAction } from './restore-delegates.js';
import { restoreIncidentStructure, undoIncidentRollback } from './incident-rollback.js';
import { getGuildSnapshot } from './dashboard-api.js';
import {
  claimRollbackAction,
  incidentAuditJournal,
  releaseRollbackAction,
  runIncidentRollback,
  withGuildRollbackLock,
} from './incident-rollback-runner.js';
import { limitsFor } from './plans.js';
import { isPro, syncEntitlement } from './entitlements.js';
import {
  handleBotScreeningButton,
  handleBotScreeningCommand,
  registerBotScreening,
} from './bot-screening.js';
import { buttonEmoji, emoji, syncAppEmojis } from './emojis.js';
import {
  handleAnnounceCommand,
  registerAnnounceCommand,
  startReleaseAnnouncer,
} from './release-announcer.js';
import { baseIntents, loginWithOptionalContent } from './intents.js';
import {
  handleFoundingClaimCommand,
  handleFoundingCommand,
  registerFoundingCommand,
} from './founding.js';
import {
  BOT_LIST_STATS_INTERVAL_MS,
  DISCORDFORGE_HEARTBEAT_INTERVAL_MS,
  formatBotListResults,
  postBotListStats,
  postDiscordForgeHeartbeat,
} from './bot-list-stats.js';

initializeSentry();

const token = process.env.DISCORD_TOKEN;
if (!token) throw new Error('Falta DISCORD_TOKEN en .env');
// Global commands are synchronised on every start (a hash check skips unchanged sets).
// Set REGISTER_COMMANDS=never only to opt out explicitly.
if (process.env.REGISTER_COMMANDS !== 'never') {
  const clientId = process.env.CLIENT_ID;
  if (!clientId) console.warn('Falta CLIENT_ID; se omite el registro global de comandos.');
  else
    void registerCommands(new REST().setToken(token), clientId).then((count) => {
      runtimeStatus.commands = count;
    });
}
console.log('Hexguard build ' + BUILD_INFO.version + ' (' + BUILD_INFO.commit + ')');
const presences = process.env.ENABLE_PRESENCES === 'true';
const intents = baseIntents(presences);
const client = new Client({ intents, partials: [Partials.Channel, Partials.Message] });
registerJoinGate(client);
registerHoneypot(client);
registerTempModes(client);
registerDrillCleanup(client);
registerHierarchyMonitor(client, {
  getLogChannelId: async (guildId) => (await getAntiNukeSettings(guildId)).logChannelId ?? null,
});
const ghostPingMonitor = new GhostPingMonitor();
const ghostPingAlertBatches = new Map<
  string,
  {
    snapshots: NonNullable<ReturnType<GhostPingMonitor['take']>>[];
    timer: ReturnType<typeof setTimeout>;
  }
>();
process.on('unhandledRejection', (reason) => console.error('Unhandled promise rejection:', reason));
process.on('uncaughtException', (error) => {
  // State may be corrupt after an uncaught exception: log, flush telemetry, then restart cleanly.
  console.error('Uncaught exception, exiting for a clean restart:', error);
  void flushTelemetry(2_000).finally(() => process.exit(1));
});
client.on('error', (error) => console.error('Discord client error:', error));
client.on('shardError', (error) => console.error('Discord shard error:', error));
client.once(Events.ClientReady, async (c) => {
  startPhishingListRefresh();
  console.log('Conectado como ' + c.user.tag);
  void syncAppEmojis(c)
    .then((r) =>
      console.log(
        'Application emojis: ' +
          r.known +
          ' ready, ' +
          r.created.length +
          ' uploaded' +
          (r.failed.length ? ', ' + r.failed.length + ' failed' : '') +
          (r.skipped ? ' (' + r.skipped + ')' : ''),
      ),
    )
    .catch((error) => console.error('Application emoji sync failed:', error));
  const purgeExpiredAntiNukeCases = () => {
    void deleteExpiredAntiNukeCases().catch((error) => {
      console.error('Expired Anti-nuke case retention cleanup failed:', error);
    });
  };
  purgeExpiredAntiNukeCases();
  const purgeExpiredModCases = () => {
    void deleteExpiredModCases().catch((error) => {
      console.error('Expired moderation case cleanup failed:', error);
    });
  };
  purgeExpiredModCases();
  installModerationNotices();
  startModerationExpirySweeper(client);
  setInterval(purgeExpiredModCases, 60 * 60 * 1000).unref();
  setInterval(purgeExpiredAntiNukeCases, 60 * 60 * 1000).unref();
  const purgeExpiredCounterSamples = () => {
    void deleteExpiredCounterBaselineSamples().catch((error) => {
      console.error('Expired Anti-nuke counter baseline cleanup failed:', error);
    });
  };
  purgeExpiredCounterSamples();
  setInterval(purgeExpiredCounterSamples, 60 * 60 * 1000).unref();
  const runRetentionPurges = () => {
    void purgeExpiredRetentionData().catch((error) => {
      console.error('Bounded data retention purge failed:', error);
    });
    const isMember = (guildId: string) => c.guilds.cache.has(guildId);
    // Servers that removed Hexguard while it was offline never emitted GuildDelete.
    void (c.guilds.cache.size ? recordMissedDepartures(isMember) : Promise.resolve())
      .catch((error) => console.error('Missed server departures could not be recorded:', error))
      .then(() => purgeDepartedGuilds(isMember))
      .catch((error) => {
        console.error('Departed-server data purge failed:', error);
      });
  };
  runRetentionPurges();
  setInterval(runRetentionPurges, 6 * 60 * 60 * 1000).unref();
  const maintainSocQueue = () => {
    void purgeExpiredSocQueueMessages(c).catch((error) => {
      console.error('SOC queue 45-day retention cleanup failed:', error);
    });
    for (const guild of c.guilds.cache.values()) {
      void syncSocQueuePanel(guild).catch((error) => {
        console.error('SOC queue metrics panel refresh failed for ' + guild.id + ':', error);
      });
    }
  };
  maintainSocQueue();
  setInterval(maintainSocQueue, 60 * 60 * 1000).unref();
  // Render's free tier stops instances after ~15 min without inbound HTTP traffic, which also
  // drops the Discord gateway connection. A light self-ping through the public URL keeps it up.
  const keepAliveUrl = process.env.KEEPALIVE_URL ?? process.env.RENDER_EXTERNAL_URL;
  if (keepAliveUrl && process.env.DISABLE_KEEPALIVE !== 'true') {
    setInterval(
      () => {
        void fetch(keepAliveUrl.replace(/\/$/, '') + '/health', {
          signal: AbortSignal.timeout(10_000),
        }).catch(() => undefined);
      },
      10 * 60 * 1000,
    ).unref();
  }
  const runDailySnapshots = () => {
    void maintainDailySnapshots(c).catch((error) => {
      console.error('Daily structure snapshot scheduler failed:', error);
    });
  };
  runDailySnapshots();
  setInterval(runDailySnapshots, 60 * 60 * 1000).unref();

  // Public server count for bot directories (top.gg, discordbotlist, discord.bots.gg, DiscordForge).
  // Each one is skipped until its token env var is set.
  const postDirectoryStats = () => {
    const userCount = c.guilds.cache.reduce((sum, g) => sum + (g.memberCount ?? 0), 0);
    void postBotListStats(c.user.id, {
      guildCount: c.guilds.cache.size,
      userCount,
      shardCount: c.shard?.count ?? 1,
    })
      .then((results) => {
        if (results.length) console.log('Bot directory stats: ' + formatBotListResults(results));
      })
      .catch((error) => console.error('Bot directory stats failed:', error));
  };
  setTimeout(postDirectoryStats, 60_000).unref();
  setInterval(postDirectoryStats, BOT_LIST_STATS_INTERVAL_MS).unref();
  const sendForgeHeartbeat = () => {
    void postDiscordForgeHeartbeat()
      .then((r) => {
        if (r && !r.ok) console.warn('DiscordForge heartbeat: ' + formatBotListResults([r]));
      })
      .catch(() => undefined);
  };
  sendForgeHeartbeat();
  setInterval(sendForgeHeartbeat, DISCORDFORGE_HEARTBEAT_INTERVAL_MS).unref();

  // GitHub Releases → branded embed in the official server's announcements channel.
  startReleaseAnnouncer(c);
  void registerAnnounceCommand(c)
    .then(() => registerFoundingCommand(c))
    .catch((error) =>
      console.error('Could not register owner commands in the official server:', error),
    );

  const savedGhostPingSettings = await getGhostPingSettings();
  for (const setting of savedGhostPingSettings) {
    if (c.guilds.cache.has(setting.guild_id) && setting.log_channel_id) {
      ghostPingMonitor.configure(setting.guild_id, setting.log_channel_id);
    }
  }
  console.log(
    'Restored Ghost Ping opt-in settings for ' + savedGhostPingSettings.length + ' server(s).',
  );
});

const communityGuildId = process.env.COMMUNITY_GUILD_ID;
const earlySupporterRoleId = process.env.EARLY_SUPPORTER_ROLE_ID;
const betaTesterRoleId = process.env.BETA_TESTER_ROLE_ID;
let betaRoleQueue = Promise.resolve();

client.on(Events.GuildMemberAdd, async (member) => {
  if (member.user.bot || !communityGuildId || member.guild.id !== communityGuildId) {
    return;
  }
  if (!earlySupporterRoleId) {
    console.warn('Early Supporter is disabled: EARLY_SUPPORTER_ROLE_ID is missing.');
    return;
  }
  try {
    const claimed = await claimEarlySupporterSlot(member.id);
    if (claimed && !member.roles.cache.has(earlySupporterRoleId)) {
      await member.roles.add(
        earlySupporterRoleId,
        'Early Supporter: one of the first 1,500 human members',
      );
    }
  } catch (error) {
    console.error('Early Supporter assignment failed:', error);
  }
});

client.on(Events.GuildMemberUpdate, (oldMember, newMember) => {
  if (
    newMember.user.bot ||
    !communityGuildId ||
    newMember.guild.id !== communityGuildId ||
    !betaTesterRoleId ||
    oldMember.roles.cache.has(betaTesterRoleId) ||
    !newMember.roles.cache.has(betaTesterRoleId)
  ) {
    return;
  }

  betaRoleQueue = betaRoleQueue
    .then(async () => {
      try {
        const cap = parsePositiveInteger(process.env.BETA_TESTER_CAP, 100);
        const members = await newMember.guild.members.fetch();
        const betaCount = members.filter(
          (member) => !member.user.bot && member.roles.cache.has(betaTesterRoleId),
        ).size;
        if (!shouldRemoveBetaTesterRole(betaCount, cap)) return;

        await newMember.roles.remove(betaTesterRoleId, 'Beta Tester capacity has been reached');
        try {
          await newMember.send(
            'Beta Tester spots are full right now. Your role has been removed, but you can try again when a spot becomes available.',
          );
        } catch {
          // DMs may be closed; role removal is the only required action.
        }
      } catch (error) {
        console.error('Beta Tester capacity check failed:', error);
      }
    })
    .catch((error) => console.error('Beta Tester queue failed:', error));
});

const antiNukeWindow = new AntiNukeWindow();
const antiNukeTestMode = new AntiNukeTestModeManager();
const configuredReminderMinutes = Number(process.env.ANTINUKE_OWNER_REMINDER_MINUTES ?? 30);
const OWNER_REMINDER_MS =
  Number.isSafeInteger(configuredReminderMinutes) &&
  configuredReminderMinutes >= 1 &&
  configuredReminderMinutes <= 1440
    ? configuredReminderMinutes * 60_000
    : 30 * 60_000;
const ownerReminderTimers = new Map<string, ReturnType<typeof setTimeout>>();

type BurstAccomplice = {
  actorId: string;
  member: GuildMember | null;
  caseRecord: Awaited<ReturnType<typeof createAntiNukeCase>>;
  result: AntiNukeActionResult;
};

/**
 * Contains one extra actor from a multi-actor guild burst with the guild's configured response.
 * Containment only: rollback runs later (after every actor is stopped) via rollbackBurstAccomplice.
 * Each accomplice gets its own case so Confirm/Deny/Undo work per member.
 */
async function containBurstAccomplice(
  guild: Guild,
  actorId: string,
  settings: Awaited<ReturnType<typeof getAntiNukeSettings>>,
  actionSettings: Parameters<typeof planAntiNukeAction>[0],
  alert: AntiNukeAlert,
): Promise<BurstAccomplice | null> {
  if (
    isAntiNukeTrusted(actorId, guild.ownerId, settings.trustedUserIds, true, guild.client.user?.id)
  )
    return null;
  const member = await guild.members.fetch(actorId).catch(() => null);
  if (member && isAntiNukeMemberTrusted(member, guild.ownerId, settings.trustedRoleIds, true))
    return null;
  const plan = planAntiNukeAction(actionSettings, member, guild);
  if (plan.status !== 'applied') return null;
  if (!antiNukeWindow.claimAction(guild.id, actorId, settings.cooldownSeconds)) return null;
  // Act before writing the case: storage latency must never delay containment.
  const result = await executeAntiNukeAction(
    actionSettings,
    member,
    guild,
    'Hexguard Anti-nuke multi-actor burst',
  );
  if (result.status === 'blocked' && result.transient)
    antiNukeWindow.releaseAction(guild.id, actorId);
  const caseRecord = await createAntiNukeCase({
    guildId: guild.id,
    executorId: actorId,
    targetId: null,
    eventKind: alert.kind,
    tactic: getAntiNukeTactic(alert.kind),
    eventCount: alert.count,
    threshold: alert.threshold,
    windowSeconds: alert.windowSeconds,
    severity: getAntiNukeSeverity(alert),
    action: result.action,
    actionStatus: result.status,
    actionReason: 'Part of a multi-actor deletion burst. ' + result.reason,
    dryRun: false,
    undoData: result.undoData ?? null,
  }).catch(() => null);
  return { actorId, member, caseRecord, result };
}

/** Contains every other actor listed in a guild-burst alert, in parallel. */
async function containBurstAccomplices(
  guild: Guild,
  settings: Awaited<ReturnType<typeof getAntiNukeSettings>>,
  actionSettings: Parameters<typeof planAntiNukeAction>[0],
  alert: AntiNukeAlert,
  primaryActorId: string,
): Promise<BurstAccomplice[]> {
  const ids = (alert.burstActorIds ?? []).filter((id) => id !== primaryActorId);
  if (!ids.length) return [];
  // Batches of 5 keep a big burst from hitting Discord's rate limits all at once.
  const contained: BurstAccomplice[] = [];
  for (const batch of chunkIds(ids, BURST_CONTAIN_BATCH_SIZE)) {
    const results = await Promise.all(
      batch.map((id) =>
        containBurstAccomplice(guild, id, settings, actionSettings, alert).catch((error) => {
          console.warn('Burst accomplice containment failed in ' + guild.id + ':', error);
          return null;
        }),
      ),
    );
    contained.push(...results.filter((item): item is BurstAccomplice => item !== null));
  }
  return contained;
}

export const BURST_CONTAIN_BATCH_SIZE = 5;
export const BURST_DM_SUMMARY_THRESHOLD = 3;

export function chunkIds<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** One owner DM (and log post) listing every accomplice case, with up to 20 Undo buttons. */
async function notifyBurstSummary(
  guild: Guild,
  settings: Awaited<ReturnType<typeof getAntiNukeSettings>>,
  finished: { item: BurstAccomplice; result: AntiNukeActionResult }[],
  primaryCaseNumber: number | null,
) {
  const locale = guild.preferredLocale.toLowerCase().startsWith('es') ? 'es' : 'en';
  const lines = finished.map(
    ({ item, result }) =>
      (item.caseRecord ? '#' + item.caseRecord.caseNumber : '—') +
      ' · <@' +
      item.actorId +
      '> · ' +
      result.status +
      ' · ' +
      result.action,
  );
  const embed = new EmbedBuilder()
    .setColor(0xe67e22)
    .setTitle(
      locale === 'es'
        ? 'Hexguard · ' + finished.length + ' cuentas más contenidas (ataque con varias cuentas)'
        : 'Hexguard · ' + finished.length + ' more accounts contained (multi-actor attack)',
    )
    .setDescription(
      (primaryCaseNumber !== null
        ? (locale === 'es' ? 'Caso principal: #' : 'Main case: #') + primaryCaseNumber + '\n'
        : '') + lines.join('\n').slice(0, 3900),
    )
    .setTimestamp(new Date());
  const undoable = finished
    .filter(
      ({ item, result }) => item.caseRecord && result.status === 'applied' && result.reversible,
    )
    .slice(0, 20);
  const components = chunkIds(undoable, 5).map((row) =>
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      ...row.map(({ item }) =>
        new ButtonBuilder()
          .setCustomId('antinuke:undo:' + item.caseRecord!.id)
          .setLabel((locale === 'es' ? 'Deshacer #' : 'Undo #') + item.caseRecord!.caseNumber)
          .setStyle(ButtonStyle.Secondary),
      ),
    ),
  );
  const logChannel = settings.logChannelId ? guild.channels.cache.get(settings.logChannelId) : null;
  if (logChannel?.isTextBased() && 'send' in logChannel)
    await logChannel.send({ embeds: [embed] }).catch(() => undefined);
  const owner = await guild.fetchOwner();
  await owner.send({ embeds: [embed], components });
}

/** Runs the accomplice's rollback (serialized per guild by the runner) and DMs the owner its case. */
async function rollbackBurstAccomplice(
  guild: Guild,
  settings: Awaited<ReturnType<typeof getAntiNukeSettings>>,
  accomplice: BurstAccomplice,
  primaryCaseNumber: number | null,
  notify = true,
) {
  let result = accomplice.result;
  const { caseRecord } = accomplice;
  if (caseRecord && result.status === 'applied' && settings.rollbackMode !== 'off') {
    result = await runIncidentRollback(guild, accomplice.actorId, caseRecord, settings, result, {
      actorJoinedAt: accomplice.member?.joinedTimestamp ?? null,
    });
  }
  if (!caseRecord || !notify) return result;
  const locale = guild.preferredLocale.toLowerCase().startsWith('es') ? 'es' : 'en';
  const embed = new EmbedBuilder()
    .setColor(0xe67e22)
    .setTitle(
      locale === 'es'
        ? 'Hexguard · caso #' + caseRecord.caseNumber + ' (ataque con varias cuentas)'
        : 'Hexguard · case #' + caseRecord.caseNumber + ' (multi-actor attack)',
    )
    .setDescription(
      'Actor: ' +
        formatActorLabel({
          id: accomplice.actorId,
          tag: accomplice.member?.user.tag,
          bot: accomplice.member?.user.bot ?? false,
        }) +
        '\n' +
        (locale === 'es' ? 'Acción: ' : 'Action: ') +
        result.status +
        ' · ' +
        result.action +
        (primaryCaseNumber !== null
          ? '\n' + (locale === 'es' ? 'Caso principal: #' : 'Main case: #') + primaryCaseNumber
          : ''),
    )
    .setTimestamp(new Date());
  const labels = confirmButtonLabels(locale === 'es', accomplice.member?.user.bot ?? false);
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('antinuke:confirm:' + caseRecord.id)
      .setLabel(labels.yes)
      .setEmoji(buttonEmoji('ok'))
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('antinuke:deny:' + caseRecord.id)
      .setLabel(labels.no)
      .setEmoji(buttonEmoji('siren'))
      .setStyle(ButtonStyle.Danger),
  );
  if (result.status === 'applied' && result.reversible)
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('antinuke:undo:' + caseRecord.id)
        .setLabel(locale === 'es' ? 'Deshacer' : 'Undo')
        .setEmoji(buttonEmoji('undo'))
        .setStyle(ButtonStyle.Secondary),
    );
  const logChannel = settings.logChannelId ? guild.channels.cache.get(settings.logChannelId) : null;
  if (logChannel?.isTextBased() && 'send' in logChannel)
    await logChannel.send({ embeds: [embed] }).catch(() => undefined);
  await guild
    .fetchOwner()
    .then((owner) => owner.send({ embeds: [embed], components: [row] }))
    .catch(() => undefined);
  return result;
}

function scheduleAntiNukeOwnerReminder(
  caseId: string,
  guildId: string,
  ownerId: string,
  caseNumber: number,
  payload: object,
  locale: 'en' | 'es',
) {
  if (ownerReminderTimers.has(caseId)) {
    return;
  }
  const timer = setTimeout(async () => {
    ownerReminderTimers.delete(caseId);
    const latest = await getAntiNukeCase(caseId, guildId);
    if (!latest || !shouldSendAntiNukeReminder(latest.owner_response, latest.reminded_at)) return;
    if (!(await updateAntiNukeCase(caseId, { reminded_at: new Date().toISOString() }, guildId))) {
      return;
    }
    const owner = await client.users.fetch(ownerId).catch(() => null);
    if (!owner) {
      return;
    }
    try {
      await owner.send({
        ...payload,
        content:
          locale === 'es'
            ? 'Recordatorio único: el caso #' +
              caseNumber +
              ' sigue pendiente de tu respuesta. No se enviarán más recordatorios.'
            : 'One-time reminder: case #' +
              caseNumber +
              ' is still awaiting your response. No further reminders will be sent.',
      });
    } catch (error) {
      console.warn('Anti-nuke owner reminder could not be delivered for case ' + caseId, error);
    }
  }, OWNER_REMINDER_MS);
  timer.unref();
  ownerReminderTimers.set(caseId, timer);
}

/** Fallback incident report when the automatic rollback crashed: who, what, when, why. */
async function postIncidentFallbackReport(
  guild: Guild,
  settings: Awaited<ReturnType<typeof getAntiNukeSettings>>,
  input: {
    executorId: string;
    actorLabel: string;
    trigger: string;
    detectedAt: number;
    containedAt: number | null;
    containSummary: string;
    failure: string;
    caseId: string;
  },
) {
  const logChannel =
    (settings.logChannelId ? guild.channels.cache.get(settings.logChannelId) : null) ??
    guild.channels.cache.find((channel) => channel.name === 'hex-logs') ??
    null;
  if (!logChannel?.isTextBased() || !('send' in logChannel)) return;
  const now = Date.now();
  const postMortem = buildPostMortem({
    locale: guild.preferredLocale?.toLowerCase().startsWith('es') ? 'es' : 'en',
    actorLabel: input.actorLabel,
    trigger: input.trigger,
    detectedAt: input.detectedAt,
    containedAt: input.containedAt,
    containSummary: input.containSummary,
    rollbackStartedAt: null,
    completedAt: now,
    auditEntries: incidentAuditJournal.get(
      guild.id,
      input.executorId,
      input.detectedAt - settings.windowSeconds * 1000,
      now,
    ),
    cleanup: null,
    restoration: null,
    failures: [input.failure],
  });
  await logChannel
    .send({
      content: postMortem.summary,
      files: [
        {
          attachment: Buffer.from(postMortem.text, 'utf8'),
          name: 'hexguard-incident-' + input.caseId.slice(0, 8) + '.txt',
        },
      ],
      allowedMentions: { parse: [] },
    })
    .catch((error) => console.warn('Incident fallback report could not be delivered:', error));
}

const nearLimitWarned = new Map<string, number>();
/** Limit−1: tell the actor (and the log) they are one action away from being contained. */
async function warnNearLimit(
  guild: Guild,
  executorId: string,
  executor: GuildMember | null,
  near: AntiNukeNearLimit,
  settings: Awaited<ReturnType<typeof getAntiNukeSettings>>,
) {
  const k = guild.id + ':' + executorId;
  const now = Date.now();
  if ((nearLimitWarned.get(k) ?? 0) > now - 10 * 60_000) return;
  nearLimitWarned.set(k, now);
  if (nearLimitWarned.size > 5000)
    for (const [key, at] of nearLimitWarned)
      if (at < now - 10 * 60_000) nearLimitWarned.delete(key);
  const es = guild.preferredLocale?.toLowerCase().startsWith('es') ?? false;
  const what = near.kind.replace(/-/g, ' ');
  const isBot = executor?.user.bot ?? false;
  // Captured now: once contained, a kicked account renders as @unknown-user in the log.
  const actorLabel = formatActorLabel({ id: executorId, tag: executor?.user.tag, bot: isBot });
  const dm = es
    ? '⚠️ **' +
      guild.name +
      '**: llevas ' +
      near.count +
      ' acciones de tipo «' +
      what +
      '» seguidas. Una más y Hexguard te aislará automáticamente por seguridad. Si es una tarea legítima, espera ' +
      settings.windowSeconds +
      ' s o pide al dueño que te añada como usuario de confianza.'
    : '⚠️ **' +
      guild.name +
      '**: you have done ' +
      near.count +
      ' "' +
      what +
      '" actions in a row. One more and Hexguard will contain you automatically for safety. If this is legitimate work, wait ' +
      settings.windowSeconds +
      ' s or ask the owner to add you as a trusted user.';
  const delivery = isBot
    ? ('bot' as const)
    : executor
      ? await executor.send(dm).then(
          () => 'sent' as const,
          () => 'failed' as const,
        )
      : ('none' as const);
  const logChannel = settings.logChannelId ? guild.channels.cache.get(settings.logChannelId) : null;
  if (logChannel?.isTextBased() && 'send' in logChannel)
    await logChannel
      .send({
        content: buildNearLimitLogLine({
          es,
          actorLabel,
          count: near.count,
          threshold: near.threshold,
          what,
          delivery,
        }),
        allowedMentions: { parse: [] },
      })
      .catch(() => undefined);
}

client.on(Events.GuildAuditLogEntryCreate, async (entry, guild) => {
  try {
    incidentAuditJournal.record(guild.id, {
      id: entry.id,
      action: entry.action,
      executorId: entry.executorId,
      targetId: entry.targetId,
      createdTimestamp: entry.createdTimestamp,
      changes: entry.changes.map((change) => ({
        key: change.key,
        old: change.old,
        new: change.new,
      })),
    });
    // The bot's own actions are skipped, except moderation it ran for a mod: those count
    // against that mod, so a hijacked mod account can't mass-ban through Hexguard.
    const attributedModId = isSelfAction(entry.executorId, guild.client.user?.id)
      ? takeBotActionAttribution(guild.id, entry.action, entry.targetId)
      : null;
    if (isSelfAction(entry.executorId, guild.client.user?.id) && !attributedModId) return;
    const classification = classifyAntiNukeEntry(entry, guild);
    if (!classification) return;
    void recordCounterBaselineEvent(guild.id, classification.kind).catch((error) => {
      console.warn('Anti-nuke counter baseline sample could not be recorded:', error);
    });
    const detectedAt = Date.now();
    // Panic (zero tolerance) and the post-burst strict window tighten the limits temporarily.
    const settings = applyTempModesToAntiNuke(await getAntiNukeSettings(guild.id), guild.id);
    if (!settings.enabled) return;
    if (
      entry.action === AuditLogEvent.MemberRoleUpdate &&
      entry.targetId &&
      (classification.kind === 'administrator-grant' ||
        classification.kind === 'dangerous-permission-grant')
    ) {
      // Recorded even when the granter is trusted: the risk is what the grantee does next.
      const grantee = await guild.members.fetch(entry.targetId).catch(() => null);
      if (grantee && !grantee.user.bot)
        preNukeChain.recordPrivilegedGrant(
          guild.id,
          grantee.id,
          isLowTrust({
            createdTimestamp: grantee.user.createdTimestamp,
            joinedTimestamp: grantee.joinedTimestamp,
          }),
        );
    }
    const testMode = antiNukeTestMode.isActive(guild.id);
    const executorId = attributedModId ?? entry.executorId;
    if (
      !executorId ||
      isAntiNukeTrusted(
        executorId,
        guild.ownerId,
        settings.trustedUserIds,
        !testMode,
        guild.client.user?.id,
      )
    )
      return;
    const executor = await guild.members.fetch(executorId).catch(() => null);
    if (
      executor &&
      isAntiNukeMemberTrusted(executor, guild.ownerId, settings.trustedRoleIds, !testMode)
    )
      return;
    // Captured before containment: a kicked/banned actor renders as @unknown-user afterwards.
    const actorLabel = formatActorLabel({
      id: executorId,
      tag: executor?.user.tag,
      bot: executor?.user.bot ?? false,
    });
    const detection = antiNukeWindow.recordEvent(
      guild.id,
      executorId,
      classification.kind,
      settings,
      Date.now(),
      entry.targetId ?? null,
      classification.immediate,
    );
    const actionSettings = {
      actionsEnabled: settings.actionsEnabled,
      dryRun: testMode || settings.dryRun,
      forceDryRun: testMode,
      responseAction: settings.responseAction,
      quarantineRoleId: settings.quarantineRoleId,
      timeoutMinutes: settings.timeoutMinutes,
      trustedRoleIds: settings.trustedRoleIds,
    };
    if (detection.nearLimit && !testMode)
      void warnNearLimit(guild, executorId, executor, detection.nearLimit, settings);
    const plan = planAntiNukeAction(actionSettings, executor, guild);
    const actionClaimed =
      detection.qualified &&
      plan.status === 'applied' &&
      !testMode &&
      antiNukeWindow.claimAction(guild.id, executorId, settings.cooldownSeconds);
    if (!detection.alert && !actionClaimed) return;

    const alert = detection.event ?? detection.alert!;
    const actionPlan =
      plan.status === 'applied' && !testMode && !actionClaimed
        ? {
            ...plan,
            status: 'skipped' as const,
            reason:
              'An automatic response was already attempted for this executor within the configured window.',
          }
        : plan;
    const preNuke = alert.kind === 'bot-add' && preNukeChain.isChain(guild.id, executorId);
    const severity = preNuke ? ('S1' as const) : getAntiNukeSeverity(alert);
    if (preNuke)
      console.warn('Pre-nuke chain in ' + guild.id + ': new privileged account added a bot');
    // Act first, persist second: database latency must never delay stopping the attacker.
    let containResult: AntiNukeActionResult | null = null;
    let containedAt: number | null = null;
    let burstAccomplices: BurstAccomplice[] = [];
    if (actionPlan.status === 'applied' && !testMode) {
      containResult = await executeAntiNukeAction(
        actionSettings,
        executor,
        guild,
        'Hexguard Anti-nuke (' + alert.kind + ')',
      );
      containedAt = Date.now();
      // A 429/5xx must not burn the cooldown: let the attacker's next event retry containment.
      if (containResult.status === 'blocked' && containResult.transient)
        antiNukeWindow.releaseAction(guild.id, executorId);
      // Stop every burst actor before any (slow) rollback starts.
      if (containResult.status === 'applied')
        void startStrictMode(guild.client, guild, alert.count + ' × ' + alert.kind).catch((error) =>
          console.warn('Strict mode could not start for ' + guild.id + ':', error),
        );
      burstAccomplices = await containBurstAccomplices(
        guild,
        settings,
        actionSettings,
        alert,
        executorId,
      );
    }
    const caseRecord = await createAntiNukeCase({
      guildId: guild.id,
      executorId,
      targetId: entry.targetId ?? null,
      eventKind: alert.kind,
      tactic: getAntiNukeTactic(alert.kind),
      eventCount: alert.count,
      threshold: alert.threshold,
      windowSeconds: alert.windowSeconds,
      severity,
      action: actionPlan.action,
      actionStatus: actionPlan.status === 'applied' ? 'pending' : actionPlan.status,
      actionReason: actionPlan.reason,
      dryRun: actionSettings.dryRun,
      undoData: null,
    });
    if (actionClaimed && (severity === 'S1' || severity === 'S2')) {
      // Panic: opt-in server lockdown + owner/admin alerts. Fire-and-forget: never delays containment.
      const policy = panicPolicy(severity, 'nuke');
      const event = {
        threat: 'nuke' as const,
        // Plain label, not a mention: a kicked attacker renders as a raw <@id> in embeds and DMs.
        summary: alert.count + ' × ' + alert.kind + ' by ' + actorLabel,
        caseNumber: caseRecord?.caseNumber,
      };
      let lockdownState: PanicLockdownState = 'failed';
      void getRaidSettings(guild.id)
        .then(async (raid) => {
          if (!raid.autoLockdown) {
            lockdownState = 'off';
            return;
          }
          if (await applyPanicLockdown(guild.client, guild, policy, 'panic-auto'))
            lockdownState = 'applied';
        })
        .catch((error) => console.warn('Panic lockdown skipped for ' + guild.id + ':', error))
        .finally(() => {
          void notifyPanicActivation(guild, policy, event, lockdownState).catch(() => undefined);
          scheduleAnalysisReport(guild, policy, event);
        });
    }
    let actionResult = actionPlan;
    const trigger = alert.count + ' × ' + alert.kind + ' (limit ' + alert.threshold + ')';
    const containSummary = containResult
      ? describeContainment({
          es: guild.preferredLocale?.toLowerCase().startsWith('es') ?? false,
          action: containResult.action,
          status: containResult.status,
          bot: executor?.user.bot ?? false,
        })
      : '';
    if (actionPlan.status === 'applied' && !testMode) {
      if (!caseRecord) {
        // Contain first, log second: a storage outage (e.g. a paused free-tier database) must
        // never stop Hexguard from stopping an active nuke. Rollback needs a case, so it is skipped.
        actionResult = containResult!;
        actionResult = {
          ...actionResult,
          reason:
            actionResult.reason +
            ' Case storage was unavailable, so this case was not saved and automatic rollback was skipped.',
        };
        console.warn(
          'Anti-nuke case storage unavailable in ' + guild.id + '; contained without a case.',
        );
        if (actionResult.status === 'applied')
          await postIncidentFallbackReport(guild, settings, {
            executorId,
            actorLabel,
            trigger,
            detectedAt,
            containedAt,
            containSummary,
            failure: 'Case storage was unavailable, so automatic rollback was skipped.',
            caseId: 'no-case-' + detectedAt,
          });
      } else {
        actionResult = containResult!;
        if (actionResult.status === 'applied' && settings.rollbackMode !== 'off') {
          // One fallback per incident: the crash and timeout paths never both post.
          let fallbackPosted = false;
          try {
            actionResult = await runIncidentRollback(
              guild,
              executorId,
              caseRecord,
              settings,
              actionResult,
              {
                actorJoinedAt: executor?.joinedTimestamp ?? null,
                detectedAt,
                containedAt,
                trigger,
                actorLabel,
                containSummary,
              },
            );
          } catch (error) {
            // A crash inside the rollback must never swallow the incident report.
            console.error('Incident rollback crashed in ' + guild.id + ':', error);
            const reason =
              actionResult.reason +
              ' Automatic rollback failed: ' +
              (error instanceof Error ? error.message : String(error));
            actionResult = { ...actionResult, reason };
            await updateAntiNukeCase(
              caseRecord.id,
              {
                action_status: actionResult.status,
                action_reason: reason,
                undo_data: actionResult.undoData,
              },
              guild.id,
            ).catch(() => false);
            await postIncidentFallbackReport(guild, settings, {
              executorId,
              actorLabel,
              trigger,
              detectedAt,
              containedAt,
              containSummary,
              failure: reason,
              caseId: caseRecord.id,
            });
            fallbackPosted = true;
          }
          if (
            !fallbackPosted &&
            actionResult.reason.includes('Automatic rollback did not finish within')
          ) {
            // Interim report; the runner posts the full review if it still finishes later.
            await postIncidentFallbackReport(guild, settings, {
              executorId,
              actorLabel,
              trigger,
              detectedAt,
              containedAt,
              containSummary,
              failure:
                'Automatic rollback is taking longer than expected; a full review follows when it finishes.',
              caseId: caseRecord.id,
            });
          }
        } else {
          await updateAntiNukeCase(
            caseRecord.id,
            {
              action_status: actionResult.status,
              action_reason: actionResult.reason,
              undo_data: actionResult.undoData,
            },
            guild.id,
          );
          if (actionResult.status === 'applied')
            await postIncidentFallbackReport(guild, settings, {
              executorId,
              actorLabel,
              trigger,
              detectedAt,
              containedAt,
              containSummary,
              failure: 'Automatic rollback is off for this server; nothing was cleaned up.',
              caseId: caseRecord.id,
            });
        }
      }
    }

    // Accomplice rollbacks run after the main one (the runner serializes rollbacks per guild).
    const accomplices = burstAccomplices.map((item) => item.actorId);
    if (burstAccomplices.length)
      void (async () => {
        // More than 3 accomplices: one summary DM instead of one DM per case.
        const perCase = burstAccomplices.length <= BURST_DM_SUMMARY_THRESHOLD;
        const finished: { item: BurstAccomplice; result: AntiNukeActionResult }[] = [];
        for (const item of burstAccomplices) {
          const result = await rollbackBurstAccomplice(
            guild,
            settings,
            item,
            caseRecord?.caseNumber ?? null,
            perCase,
          ).catch((error) => {
            console.warn('Burst accomplice rollback failed in ' + guild.id + ':', error);
            return item.result;
          });
          finished.push({ item, result });
        }
        if (!perCase)
          await notifyBurstSummary(guild, settings, finished, caseRecord?.caseNumber ?? null).catch(
            (error) => console.warn('Burst summary DM failed in ' + guild.id + ':', error),
          );
      })();
    const locale = guild.preferredLocale.toLowerCase().startsWith('es') ? 'es' : 'en';
    const timestamp = new Date();
    const embed = new EmbedBuilder()
      .setColor(
        severity === 'S1'
          ? 0xe74c3c
          : severity === 'S2'
            ? 0xe67e22
            : severity === 'S3'
              ? 0xf1c40f
              : 0x7289da,
      )
      .setTitle(
        (testMode ? '[TEST] ' : '') +
          (locale === 'es'
            ? 'Hexguard · informe de caso Anti-nuke'
            : 'Hexguard · Anti-nuke case report'),
      )
      .addFields(
        {
          name: 'Case #',
          value: caseRecord ? '#' + caseRecord.caseNumber : 'Not persisted',
          inline: true,
        },
        { name: 'Severity', value: severity, inline: true },
        {
          name: locale === 'es' ? 'Táctica' : 'Tactic',
          value: formatSecurityTactic(getAntiNukeTactic(alert.kind), locale),
          inline: true,
        },
        {
          name: 'Actor',
          value:
            actorLabel +
            (accomplices.length
              ? '\n' +
                (locale === 'es' ? 'También contenidos: ' : 'Also contained: ') +
                accomplices.map((id) => '<@' + id + '>').join(', ')
              : ''),
          inline: false,
        },
        {
          name: 'Detected activity',
          value: alert.kind + ' · ' + alert.count + ' events in ' + alert.windowSeconds + 's',
          inline: false,
        },
        {
          name: 'Action taken',
          value:
            actionResult.status +
            ' · ' +
            actionResult.action +
            ': ' +
            actionResult.reason.slice(0, 700),
          inline: false,
        },
        {
          name: 'Reversible',
          value: describeReversibility({
            actionReversible: actionResult.status === 'applied' && actionResult.reversible,
            rollbackUndoAvailable: isRollbackUndoAvailable(actionResult.undoData),
          }),
          inline: true,
        },
        {
          name: 'Time',
          value: '<t:' + Math.floor(timestamp.getTime() / 1000) + ':F>',
          inline: true,
        },
      )
      .setTimestamp(timestamp);
    const payload = { embeds: [embed], allowedMentions: { parse: [] as never[] } };
    const logChannel = settings.logChannelId
      ? guild.channels.cache.get(settings.logChannelId)
      : null;
    if (detection.alert && logChannel?.isTextBased() && 'send' in logChannel) {
      try {
        await logChannel.send(payload);
      } catch (error) {
        console.error('Anti-nuke log alert could not be delivered:', error);
      }
    } else if (detection.alert) {
      console.warn('Anti-nuke alert channel is unavailable for guild ' + guild.id);
    }
    try {
      const owner = await guild.fetchOwner();
      const components = [];
      if (caseRecord) {
        const labels = confirmButtonLabels(
          locale === 'es',
          executor?.user.bot ?? entry.executor?.bot ?? false,
        );
        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId('antinuke:confirm:' + caseRecord.id)
            .setLabel(labels.yes)
            .setEmoji(buttonEmoji('ok'))
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId('antinuke:deny:' + caseRecord.id)
            .setLabel(labels.no)
            .setEmoji(buttonEmoji('siren'))
            .setStyle(ButtonStyle.Danger),
        );
        if (actionResult.status === 'applied' && actionResult.reversible) {
          row.addComponents(
            new ButtonBuilder()
              .setCustomId('antinuke:undo:' + caseRecord.id)
              .setLabel(locale === 'es' ? 'Deshacer' : 'Undo')
              .setEmoji(buttonEmoji('undo'))
              .setStyle(ButtonStyle.Secondary),
          );
        }
        if (isRollbackUndoAvailable(actionResult.undoData)) {
          row.addComponents(
            new ButtonBuilder()
              .setCustomId('antinuke:rollback-undo:' + caseRecord.id)
              .setLabel(locale === 'es' ? 'Deshacer rollback' : 'Undo rollback')
              .setEmoji(buttonEmoji('undo'))
              .setStyle(ButtonStyle.Secondary),
          );
        }
        components.push(row);
      }
      await owner.send({ ...payload, components });
      if (caseRecord) {
        scheduleAntiNukeOwnerReminder(
          caseRecord.id,
          guild.id,
          owner.id,
          caseRecord.caseNumber,
          { ...payload, components },
          locale,
        );
      }
    } catch (error) {
      console.warn('Anti-nuke owner DM could not be delivered for guild ' + guild.id, error);
    }
  } catch (error) {
    console.error('Anti-nuke audit alert handler failed:', error);
  }
});

const commandAliases: Record<string, string> = {
  auditoria: 'audit',
  comprobar: 'check',
  puntuacion: 'score',
  informe: 'report',
  arreglar: 'fix',
  ajustes: 'settings',
  ayuda: 'help',
};
const subcommandAliases: Record<string, string> = {
  completa: 'full',
  canales: 'channels',
  ajustes: 'settings',
  rol: 'role',
  canal: 'channel',
  exportar: 'export',
};
const normalizeCommand = (name: string) => commandAliases[name] ?? name;
const normalizeSubcommand = (name: string) => subcommandAliases[name] ?? name;

type PendingFix = {
  guildId: string;
  userId: string;
  logChannelId: string;
  actions: FixAction[];
  createdAt: number;
};
type PendingUndo = {
  guildId: string;
  userId: string;
  logChannelId: string;
  applied: AppliedFix;
  createdAt: number;
};
const pendingFixes = new Map<string, PendingFix>();
const auditReports = new Map<string, { pages: EmbedBuilder[]; expiresAt: number }>();
const pendingUndos = new Map<string, PendingUndo>();
const guildCommandCooldowns = new CommandCooldowns();
const COMMAND_COOLDOWN = 10_000;
const dmSessions = new Map<
  string,
  {
    guildId?: string;
    logChannelId?: string;
    stage: 'consent' | 'server' | 'log' | 'prompt' | 'processing' | 'confirm' | 'undo';
    adultConfirmed?: boolean;
    consentedToAi?: boolean;
    actionIds?: string[];
    summary?: string;
    createdAt: number;
  }
>();
const dmUndoPlans = new Map<
  string,
  {
    guildId: string;
    logChannelId: string;
    actions: AppliedFix[];
    userId: string;
    createdAt: number;
  }
>();
const DM_AI_ENABLED = isDmAiEnabled();
const DM_SESSION_TTL = 30 * 60 * 1000;
const FIX_TTL = 10 * 60 * 1000;
const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [token, pending] of pendingFixes)
    if (now - pending.createdAt > FIX_TTL) pendingFixes.delete(token);
  for (const [token, pending] of pendingUndos)
    if (now - pending.createdAt > FIX_TTL) pendingUndos.delete(token);
  for (const [token, report] of auditReports)
    if (now > report.expiresAt) auditReports.delete(token);
  guildCommandCooldowns.prune(now);
}, 60_000);
cleanupTimer.unref();

function auditPageComponents(reportId: string, page: number, total: number, scope = 'full') {
  if (total <= 1) return [];
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId('audit:page:' + reportId + ':' + (page - 1) + ':' + scope)
        .setLabel('◀')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page <= 0),
      new ButtonBuilder()
        .setCustomId('audit:page:' + reportId + ':' + (page + 1) + ':' + scope)
        .setLabel('▶')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page >= total - 1),
    ),
  ];
}
function rowsForFixes(actions: FixAction[], token: string) {
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let offset = 0; offset < Math.min(actions.length, 25); offset += 5) {
    const row = new ActionRowBuilder<ButtonBuilder>();
    row.addComponents(
      actions.slice(offset, offset + 5).map((action, index) =>
        new ButtonBuilder()
          .setCustomId('fix:preview:' + token + ':' + (offset + index))
          .setLabel((offset + index + 1 + '. ' + action.title).slice(0, 80))
          .setStyle(ButtonStyle.Primary),
      ),
    );
    rows.push(row);
  }
  return rows;
}
async function handleFixButton(i: ButtonInteraction) {
  if (!i.inGuild() || !i.guild) return;
  const parts = i.customId.split(':');
  const mode = parts[1];
  const token = parts[2];
  if (!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await i.reply({
      content: i.locale.toLowerCase().startsWith('es')
        ? 'Necesitas el permiso Gestionar servidor.'
        : 'You need the Manage Server permission.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (mode === 'preview' || mode === 'admin-review') {
    const index = Number(parts[3]);
    const pending = pendingFixes.get(token);
    if (
      !pending ||
      pending.guildId !== i.guild.id ||
      pending.userId !== i.user.id ||
      Date.now() - pending.createdAt > FIX_TTL
    ) {
      pendingFixes.delete(token);
      await i.reply({
        content: i.locale.toLowerCase().startsWith('es')
          ? 'La sesión ha caducado por reinicio o vencimiento. Ejecuta /fix de nuevo.'
          : 'This session expired after a restart or timeout. Run /fix again.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const action = pending.actions[index];
    if (!action) {
      await i.reply({ content: 'La acción ya no está disponible.', flags: MessageFlags.Ephemeral });
      return;
    }
    const spanish = i.locale.toLowerCase().startsWith('es');
    if (
      action.kind === 'role-permissions' &&
      action.requiresDoubleConfirmation &&
      mode === 'preview'
    ) {
      const first = new ButtonBuilder()
        .setCustomId('fix:admin-review:' + token + ':' + index)
        .setLabel(spanish ? 'Entiendo el riesgo' : 'I understand the risk')
        .setEmoji(buttonEmoji('warning'))
        .setStyle(ButtonStyle.Danger);
      const cancel = new ButtonBuilder()
        .setCustomId('fix:cancel:' + token)
        .setLabel(spanish ? 'Cancelar' : 'Cancel')
        .setEmoji(buttonEmoji('no'))
        .setStyle(ButtonStyle.Secondary);
      await i.update({
        content:
          (spanish
            ? '**Doble confirmación requerida**\n\n'
            : '**Double confirmation required**\n\n') +
          (spanish
            ? 'Vas a retirar Administrator. Esto puede bloquear acciones administrativas del rol.'
            : 'You are about to remove Administrator. This may prevent this role from performing administrative actions.') +
          '\n\n' +
          action.title +
          '\n' +
          action.description,
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(first, cancel)],
      });
      return;
    }
    const botMember = i.guild.members.me;
    const unrestorable =
      action.kind === 'role-permissions' && botMember
        ? (() => {
            const grantable = grantablePermissions(
              [...botMember.roles.cache.values()].map((r) => ({
                id: r.id,
                permissions: r.permissions.bitfield,
              })),
              i.guild.id,
            );
            return action.permissions.filter(
              (name) =>
                (grantable & PermissionFlagsBits[name as keyof typeof PermissionFlagsBits]) === 0n,
            );
          })()
        : [];
    const unrestorableNote = unrestorable.length
      ? (spanish
          ? '\n\n' + emoji('warning') + ' No se retirará (Hexguard no podría restaurarlo): '
          : '\n\n' + emoji('warning') + " Won't be removed (Hexguard couldn't restore it): ") +
        unrestorable.join(', ')
      : '';
    if (action.kind === 'role-permissions' && unrestorable.length === action.permissions.length) {
      await i.update({
        content:
          emoji('info') +
          ' ' +
          (spanish
            ? 'No hay nada que Hexguard pueda retirar de forma segura en ' +
              action.roleName +
              ': no podría restaurar ' +
              unrestorable.join(', ') +
              '. Revísalo manualmente. No se ha cambiado nada.'
            : 'Nothing Hexguard can safely remove from ' +
              action.roleName +
              ": it couldn't restore " +
              unrestorable.join(', ') +
              '. Review it manually. No changes were made.'),
        components: [],
      });
      return;
    }
    const confirm = new ButtonBuilder()
      .setCustomId('fix:confirm:' + token + ':' + index)
      .setLabel(spanish ? 'Confirmar cambio' : 'Confirm change')
      .setEmoji(buttonEmoji('ok'))
      .setStyle(ButtonStyle.Danger);
    const cancel = new ButtonBuilder()
      .setCustomId('fix:cancel:' + token)
      .setLabel(spanish ? 'Cancelar' : 'Cancel')
      .setEmoji(buttonEmoji('no'))
      .setStyle(ButtonStyle.Secondary);
    await i.update({
      content:
        (spanish
          ? '**Vista previa — no se ha cambiado nada**'
          : '**Preview — no changes have been made**') +
        '\n\n' +
        action.title +
        '\n' +
        (unrestorable.length && action.kind === 'role-permissions'
          ? (() => {
              const removable = action.permissions.filter((p) => !unrestorable.includes(p));
              return spanish
                ? 'Se retirarán únicamente: ' +
                    removable.join(', ') +
                    '. Los demás permisos del rol no cambiarán.'
                : 'Remove only: ' +
                    removable.join(', ') +
                    '. Other role permissions remain unchanged.';
            })()
          : action.description) +
        unrestorableNote +
        '\n\n**' +
        (spanish ? 'Canal de registro' : 'Log channel') +
        '**: <#' +
        pending.logChannelId +
        '>\n\n' +
        (spanish
          ? 'Confirma solo si este cambio exacto es el que quieres.'
          : 'Confirm only if this exact change is intended.'),
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(confirm, cancel)],
    });
    return;
  }
  if (mode === 'cancel') {
    const pending = pendingFixes.get(token);
    if (!pending || pending.userId !== i.user.id) {
      await i.reply({
        content: 'Solo quien inició esta corrección puede cancelarla.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    pendingFixes.delete(token);
    await i.update({
      content: i.locale.toLowerCase().startsWith('es')
        ? 'Cancelado. No se ha cambiado nada.'
        : 'Cancelled. No server changes were made.',
      components: [],
    });
    return;
  }
  if (mode === 'confirm') {
    const pending = pendingFixes.get(token);
    if (
      !pending ||
      pending.guildId !== i.guild.id ||
      pending.userId !== i.user.id ||
      Date.now() - pending.createdAt > FIX_TTL
    ) {
      pendingFixes.delete(token);
      await i.reply({
        content: i.locale.toLowerCase().startsWith('es')
          ? 'La sesión ha caducado por reinicio o vencimiento. Ejecuta /fix de nuevo.'
          : 'This session expired after a restart or timeout. Run /fix again.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await i.deferUpdate();
    try {
      const index = Number(parts[3]);
      const action = pending.actions[index];
      if (!action) throw new Error('La acción ya no está disponible.');
      if (
        action.kind === 'role-permissions' &&
        !i.memberPermissions.has(PermissionFlagsBits.ManageRoles)
      )
        throw new Error(
          'Tu cuenta necesita Gestionar roles para confirmar este cambio. No se ha modificado nada.',
        );
      const log = await getFixLogChannel(i.guild, pending.logChannelId);
      const applied = await applyFixAction(i.guild, action, i.user.id);
      void recordDashboardChange(
        i.guild.id,
        { id: i.user.id, username: i.user.username },
        'fix.applied',
        applied.title,
        { source: 'discord', kind: applied.kind },
      );
      pendingFixes.delete(token);
      const undoToken = BigInt(i.id).toString(36) + String(index);
      pendingUndos.set(undoToken, {
        guildId: i.guild.id,
        userId: i.user.id,
        logChannelId: pending.logChannelId,
        applied,
        createdAt: Date.now(),
      });
      let logStatus = i.locale.toLowerCase().startsWith('es')
        ? 'Registrado en <#' + pending.logChannelId + '>.'
        : 'Logged in <#' + pending.logChannelId + '>.';
      try {
        await log.send({
          embeds: [
            new EmbedBuilder()
              .setTitle(
                i.locale.toLowerCase().startsWith('es')
                  ? 'Hexguard · cambio aplicado'
                  : 'Hexguard · change applied',
              )
              .setDescription(
                '**' +
                  applied.title +
                  '**\n' +
                  (i.locale.toLowerCase().startsWith('es') ? 'Autor' : 'Actor') +
                  ': <@' +
                  i.user.id +
                  '>\n' +
                  (i.locale.toLowerCase().startsWith('es')
                    ? 'Acción reversible registrada.'
                    : 'Reversible action recorded.'),
              )
              .setColor(0xe67e22)
              .setTimestamp(),
          ],
        });
      } catch {
        logStatus = i.locale.toLowerCase().startsWith('es')
          ? 'El cambio se aplicó, pero no se pudo enviar el registro.'
          : 'The change was applied, but the log message could not be delivered.';
      }
      const undo = new ButtonBuilder()
        .setCustomId('fix:undo:' + undoToken + ':' + encodeAppliedFix(applied, i.user.id))
        .setLabel(i.locale.toLowerCase().startsWith('es') ? 'Deshacer cambio' : 'Undo change')
        .setEmoji(buttonEmoji('undo'))
        .setStyle(ButtonStyle.Secondary);
      await i.editReply({
        content: i.locale.toLowerCase().startsWith('es')
          ? '**Cambio aplicado.**\n' +
            applied.title +
            '\n' +
            logStatus +
            ' Puedes deshacerlo si nadie ha modificado ese ajuste o rol desde entonces.'
          : '**Change applied.**\n' +
            applied.title +
            '\n' +
            logStatus +
            ' You can undo it if no one has changed the same setting or role since.',
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(undo)],
      });
    } catch (error) {
      console.warn('Fix confirm failed for ' + i.guild.id + ':', error);
      await i.editReply({
        content:
          (i.locale.toLowerCase().startsWith('es')
            ? '**No se completó ningún cambio.** '
            : '**No change completed.** ') +
          (error instanceof Error ? error.message : 'Unexpected error'),
        components: [],
      });
    }
    return;
  }
  if (mode === 'undo') {
    const decoded = decodeAppliedFix(parts.slice(3));
    // In-memory session first; after a restart, rebuild it from the button (state is re-checked before undo).
    const pending: PendingUndo | undefined =
      pendingUndos.get(token) ??
      (decoded
        ? {
            guildId: i.guild.id,
            userId: decoded.userId,
            logChannelId: '',
            applied: decoded.applied,
            createdAt: Date.now(),
          }
        : undefined);
    if (
      !pending ||
      pending.guildId !== i.guild.id ||
      pending.userId !== i.user.id ||
      Date.now() - pending.createdAt > FIX_TTL
    ) {
      pendingUndos.delete(token);
      await i.reply({
        content: i.locale.toLowerCase().startsWith('es')
          ? 'La sesión para deshacer caducó por reinicio o vencimiento. Ejecuta /fix de nuevo.'
          : 'The undo session expired after a restart or timeout. Run /fix again.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (
      pending.applied.kind === 'role-permissions' &&
      !i.memberPermissions.has(PermissionFlagsBits.ManageRoles)
    ) {
      await i.reply({
        content: i.locale.toLowerCase().startsWith('es')
          ? 'Necesitas Gestionar roles para deshacer este cambio.'
          : 'You need Manage Roles to undo this change.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await i.deferUpdate();
    try {
      const log = pending.logChannelId
        ? await getFixLogChannel(i.guild, pending.logChannelId).catch(() => null)
        : null;
      await undoFixAction(i.guild, pending.applied, i.user.id);
      void recordDashboardChange(
        i.guild.id,
        { id: i.user.id, username: i.user.username },
        'fix.undone',
        pending.applied.title,
        { source: 'discord', kind: pending.applied.kind },
      );
      pendingUndos.delete(token);
      let logStatus = i.locale.toLowerCase().startsWith('es')
        ? 'La reversión quedó registrada.'
        : 'The reversal was logged.';
      try {
        if (!log) throw new Error('no log channel');
        await log.send({
          embeds: [
            new EmbedBuilder()
              .setTitle(
                i.locale.toLowerCase().startsWith('es')
                  ? 'Hexguard · cambio revertido'
                  : 'Hexguard · change reverted',
              )
              .setDescription('**' + pending.applied.title + '**\nActor: <@' + i.user.id + '>')
              .setColor(0x2ecc71)
              .setTimestamp(),
          ],
        });
      } catch {
        logStatus = i.locale.toLowerCase().startsWith('es')
          ? 'El cambio se revirtió, pero no se pudo enviar el registro.'
          : 'The change was reverted, but the log message could not be delivered.';
      }
      await i.editReply({
        content: i.locale.toLowerCase().startsWith('es')
          ? '**Cambio revertido:** ' + pending.applied.title + '\n' + logStatus
          : '**Change reverted:** ' + pending.applied.title + '\n' + logStatus,
        components: [],
      });
    } catch (error) {
      console.warn('Fix undo failed for ' + i.guild.id + ':', error);
      if (pending.logChannelId)
        await getFixLogChannel(i.guild, pending.logChannelId)
          .then((log) =>
            log.send({
              embeds: [
                new EmbedBuilder()
                  .setTitle('Hexguard · undo failed')
                  .setDescription(
                    '**' +
                      pending.applied.title +
                      '**\nActor: <@' +
                      i.user.id +
                      '>\n' +
                      (error instanceof Error ? error.message : 'Unexpected error'),
                  )
                  .setColor(0xe74c3c)
                  .setTimestamp(),
              ],
            }),
          )
          .catch(() => undefined);
      await i.editReply({
        content:
          (i.locale.toLowerCase().startsWith('es')
            ? '**No se pudo deshacer.** '
            : '**Could not undo.** ') +
          (error instanceof Error ? error.message : 'Unexpected error') +
          (i.locale.toLowerCase().startsWith('es')
            ? '\nPuedes volver a intentarlo.'
            : '\nYou can try again.'),
        // Keep the Undo button so a transient failure (e.g. rate limit) can be retried.
        components: i.message.components as never,
      });
    }
  }
}

async function dmEligibleGuilds(userId: string) {
  const eligible: Guild[] = [];
  for (const guild of client.guilds.cache.values()) {
    const member = await guild.members.fetch(userId).catch(() => null);
    if (member?.permissions.has(PermissionFlagsBits.ManageGuild)) eligible.push(guild);
  }
  return eligible;
}
function dmSession(userId: string) {
  const session = dmSessions.get(userId);
  if (!session || Date.now() - session.createdAt > DM_SESSION_TTL) {
    dmSessions.delete(userId);
    return null;
  }
  return session;
}
async function dmBuildActions(guild: Guild) {
  const snapshot = await collect(guild, presences);
  const modules = await getGuildModules(guild.id);
  return withoutEmptyRoleFixes(
    buildFixActions(snapshot, 'en').filter((action) => isFixActionModuleEnabled(action, modules)),
    guildGrantable(guild),
  );
}
/** /fix action text for the DM plan: never list permissions Hexguard couldn't give back. */
function dmActionText(guild: Guild, a: Awaited<ReturnType<typeof dmBuildActions>>[number]) {
  let desc = a.description;
  let note = '';
  const me = guild.members.me;
  if (a.kind === 'role-permissions' && me) {
    const grantable = grantablePermissions(
      [...me.roles.cache.values()].map((r) => ({
        id: r.id,
        permissions: r.permissions.bitfield,
      })),
      guild.id,
    );
    const kept = a.permissions.filter(
      (name) => (grantable & PermissionFlagsBits[name as keyof typeof PermissionFlagsBits]) === 0n,
    );
    if (kept.length) {
      const removable = a.permissions.filter((name) => !kept.includes(name));
      desc = removable.length
        ? 'Remove only: ' + removable.join(', ') + '. Other role permissions remain unchanged.'
        : 'No permissions will be removed.';
      note =
        '\n' +
        emoji('warning') +
        " Won't be removed (Hexguard couldn't restore it): " +
        kept.join(', ');
    }
  }
  return { desc, note };
}
async function dmGeneratePlan(
  userId: string,
  guild: Guild,
  request: string,
  channel: import('discord.js').DMChannel,
) {
  const session = dmSession(userId);
  if (!session?.adultConfirmed || !session.consentedToAi) {
    throw new Error(
      'Confirm that you are 14 or older and agree to Cloudflare Workers AI processing first.',
    );
  }
  if (!(await hasDmAiConsent(userId))) {
    dmSessions.delete(userId);
    throw new Error(
      'Your AI assistant consent is no longer active. Start a new DM to review the notice again.',
    );
  }
  if (!session.logChannelId) throw new Error('Choose a log channel first.');
  if (!process.env.CLOUDFLARE_ACCOUNT_ID || !process.env.CLOUDFLARE_AI_TOKEN)
    throw new Error('The assistant is not configured yet.');
  session.stage = 'processing';
  session.createdAt = Date.now();
  dmSessions.set(userId, session);
  const actions = await dmBuildActions(guild);
  if (!actions.length) {
    session.stage = 'prompt';
    session.createdAt = Date.now();
    dmSessions.set(userId, session);
    const audit = runAudit(
      await collect(guild, presences),
      undefined,
      await getGuildModules(guild.id),
    );
    const spanish = isSpanishRequest(request);
    await channel.send(noFixesReply(audit.score, spanish));
    return;
  }
  // Free = 10/day (unchanged). Pro limits only apply when PRO_ENABLED=true.
  const dmDailyLimit = limitsFor(await isPro(guild.id)).dmAiDailyPerUser;
  if (!(await consumeDmAiQuota(userId, dmDailyLimit)))
    throw new Error(
      'Daily assistant limit reached (' + dmDailyLimit + ' requests). Try again tomorrow.',
    );
  const catalog = actions.map((a) => ({
    id: a.id,
    title: a.title,
    description: dmActionText(guild, a).desc,
    requiresDoubleConfirmation: a.kind === 'role-permissions' && a.requiresDoubleConfirmation,
  }));
  const prompt =
    "You are Hexguard's constrained Discord server security assistant. Select ONLY from the exact action IDs in the supplied catalog. Never invent, modify, or describe an operation that is not one of those IDs. User request: " +
    request.slice(0, 1200) +
    '\nAvailable /fix actions (JSON): ' +
    JSON.stringify(catalog) +
    '\nReturn ONLY JSON with shape {"summary":"short plan in English","actionIds":["exact-id"]}. Select at most 5 relevant IDs. If none match, return actionIds []. Do not output commands or free-form operations.';
  const raw = await runWorkersAi(prompt);
  let parsed: { summary?: string; actionIds?: unknown };
  try {
    parsed = extractJsonObject(raw) as { summary?: string; actionIds?: unknown };
  } catch {
    throw new Error('The assistant returned an invalid plan. Please rephrase the request.');
  }
  const allowed = new Map(actions.map((a) => [a.id, a]));
  const unique = selectAllowedFixIds(
    parsed.actionIds,
    actions.map((a) => a.id),
  );
  if (!unique)
    throw new Error('The proposed plan contained an unsupported action and was rejected.');
  if (!unique.length) {
    session.stage = 'prompt';
    session.createdAt = Date.now();
    dmSessions.set(userId, session);
    await channel.send(
      (parsed.summary || 'No matching automatic fix is available.') +
        '\n\nNo server changes were made. The assistant can only use existing /fix actions.',
    );
    return;
  }
  session.actionIds = unique;
  session.summary = String(parsed.summary ?? 'Apply the selected existing /fix actions.').slice(
    0,
    900,
  );
  session.stage = 'confirm';
  session.createdAt = Date.now();
  const requiresDouble = unique.some((id) => {
    const a = allowed.get(id);
    return a?.kind === 'role-permissions' && a.requiresDoubleConfirmation;
  });
  const logChannel = await guild.channels.fetch(session.logChannelId);
  session.summary +=
    '\n\n' +
    unique
      .map((id, n) => {
        const a = allowed.get(id)!;
        const { desc, note } = dmActionText(guild, a);
        return n + 1 + '. ' + a.title + ' — ' + desc + note;
      })
      .join('\n') +
    '\n\nLog channel: #' +
    (logChannel && 'name' in logChannel ? logChannel.name : 'configured');
  dmSessions.set(userId, session);
  const confirm = new ButtonBuilder()
    .setCustomId('dm:review')
    .setLabel(requiresDouble ? 'Review high-impact change' : 'Confirm plan')
    .setEmoji(buttonEmoji('ok'))
    .setStyle(ButtonStyle.Danger);
  const cancel = new ButtonBuilder()
    .setCustomId('dm:cancel')
    .setLabel('Cancel')
    .setEmoji(buttonEmoji('no'))
    .setStyle(ButtonStyle.Secondary);
  await channel.send({
    content:
      '**Proposed plan — nothing has changed yet**\n' +
      session.summary +
      (requiresDouble
        ? '\n\nThis plan includes removing Administrator and requires an additional confirmation.'
        : ''),
    components: [new ActionRowBuilder<ButtonBuilder>().addComponents(confirm, cancel)],
    allowedMentions: { parse: [] },
  });
}
async function handleDmMessage(message: import('discord.js').Message) {
  if (message.author.bot || message.guild || message.channel.type !== ChannelType.DM) return;
  const channel = message.channel as import('discord.js').DMChannel;
  if (!DM_AI_ENABLED) {
    const help = dmHelpReply(message.author.id);
    if (help) await channel.send({ content: help, allowedMentions: { parse: [] } });
    return;
  }
  if (message.partial) message = await message.fetch();
  const text = message.content.trim();
  if (!text) return;
  if (text.toLowerCase() === 'reset') {
    dmSessions.delete(message.author.id);
    try {
      await revokeDmAiConsent(message.author.id);
      await channel.send(
        'Session cleared and AI assistant consent withdrawn. Send a new message if you want to review the notice again.',
      );
    } catch (error) {
      console.error('Could not withdraw DM assistant consent:', error);
      await channel.send(
        'Session cleared, but the consent record could not be updated. Please contact support.',
      );
    }
    return;
  }
  const session = dmSession(message.author.id);
  if (!session) {
    const accept = new ButtonBuilder()
      .setCustomId('dm:consent-accept')
      .setLabel('I am 14+ and agree')
      .setEmoji(buttonEmoji('ok'))
      .setStyle(ButtonStyle.Success);
    const decline = new ButtonBuilder()
      .setCustomId('dm:consent-decline')
      .setLabel('Decline')
      .setEmoji(buttonEmoji('no'))
      .setStyle(ButtonStyle.Secondary);
    dmSessions.set(message.author.id, { stage: 'consent', createdAt: Date.now() });
    await channel.send({
      content:
        'Before using the optional AI assistant, confirm that you are **14 or older** and agree that the messages you send for this feature, together with the available /fix action catalogue, will be transmitted to **Cloudflare Workers AI** to prepare a plan. Hexguard keeps the active session in memory for up to 30 minutes and does not save the DM conversation transcript. Cloudflare does not use this content to train models and does not keep it after the request (Cloudflare DPA). Do not submit sensitive or confidential information. You can decline or send **reset** at any time.',
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(accept, decline)],
    });
    return;
  }
  if (session.stage === 'consent') {
    await channel.send('Please use the consent buttons above, or send **reset** to cancel.');
    return;
  }
  if (session.stage === 'server') {
    const guilds = await dmEligibleGuilds(message.author.id);
    if (!guilds.length) {
      await channel.send(
        'I can only help users with **Manage Server** in a server where Hexguard is installed.',
      );
      return;
    }
    const select = new StringSelectMenuBuilder()
      .setCustomId('dm:server')
      .setPlaceholder('Choose a server')
      .addOptions(guilds.slice(0, 25).map((g) => ({ label: g.name.slice(0, 100), value: g.id })));
    dmSessions.set(message.author.id, {
      stage: 'server',
      adultConfirmed: session.adultConfirmed,
      consentedToAi: session.consentedToAi,
      createdAt: Date.now(),
    });
    await channel.send({
      content: 'Choose the server you want help with:',
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
    });
    return;
  }
  if (session.stage === 'log') {
    await channel.send('Choose a log channel using the selector above.');
    return;
  }
  if (session.stage === 'processing') {
    await channel.send('I am preparing your plan. Please wait for the result.');
    return;
  }
  if (session.stage === 'confirm') {
    await channel.send(
      'There is already a pending plan. Confirm or cancel it before requesting another.',
    );
    return;
  }
  if (session.stage === 'undo') {
    await channel.send('Undo the previous plan or send reset to choose another server.');
    return;
  }
  const guild = session.guildId ? client.guilds.cache.get(session.guildId) : null;
  if (!guild) {
    dmSessions.delete(message.author.id);
    await channel.send('That server is no longer available. Send another message to choose again.');
    return;
  }
  const member = await guild.members.fetch(message.author.id).catch(() => null);
  if (!member?.permissions.has(PermissionFlagsBits.ManageGuild)) {
    dmSessions.delete(message.author.id);
    await channel.send('Your Manage Server permission could not be verified. Session closed.');
    return;
  }
  try {
    await dmGeneratePlan(message.author.id, guild, text, channel);
  } catch (error) {
    const active = dmSession(message.author.id);
    if (active) {
      active.stage = 'prompt';
      active.createdAt = Date.now();
      dmSessions.set(message.author.id, active);
    }
    await channel.send(
      'I could not prepare a safe plan: ' +
        (error instanceof Error ? error.message : 'Unexpected error'),
    );
  }
}
async function handleDmComponent(
  i: ButtonInteraction | import('discord.js').StringSelectMenuInteraction,
) {
  const userId = i.user.id,
    session = dmSession(userId);
  if (i.isStringSelectMenu()) {
    if (i.customId === 'dm:server') {
      if (!session?.adultConfirmed || !session.consentedToAi || !(await hasDmAiConsent(userId))) {
        await i.reply({
          content:
            'Confirm the age (14+) and Cloudflare Workers AI processing notice before continuing.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const guildId = i.values[0],
        guild = client.guilds.cache.get(guildId),
        member = guild ? await guild.members.fetch(userId).catch(() => null) : null;
      if (!guild || !member?.permissions.has(PermissionFlagsBits.ManageGuild)) {
        await i.reply({
          content: 'You need Manage Server in a server where Hexguard is installed.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await guild.channels.fetch();
      const channels = guild.channels.cache
        .filter(
          (ch) =>
            ch.isTextBased() &&
            !ch.isDMBased() &&
            'send' in ch &&
            guild.members.me
              ?.permissionsIn(ch)
              .has([
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.EmbedLinks,
              ]),
        )
        .first(25);
      if (!channels.length) {
        await i.reply({
          content: 'The bot has no accessible text channel for audit logs in that server.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const select = new StringSelectMenuBuilder()
        .setCustomId('dm:log')
        .setPlaceholder('Choose a log channel')
        .addOptions(channels.map((ch) => ({ label: ('#' + ch.name).slice(0, 100), value: ch.id })));
      dmSessions.set(userId, {
        guildId,
        stage: 'log',
        adultConfirmed: true,
        consentedToAi: true,
        createdAt: Date.now(),
      });
      await i.update({
        content:
          'Server selected: **' +
          guild.name +
          '**. Now choose where confirmed changes and undo events will be logged.',
        components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
      });
      return;
    }
    if (i.customId === 'dm:log') {
      if (!session?.consentedToAi || !(await hasDmAiConsent(userId))) {
        dmSessions.delete(userId);
        await i.reply({
          content:
            'Your AI assistant consent is no longer active. Start again to review the notice.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (!session?.guildId) {
        await i.reply({
          content: 'Your DM session expired. Send a new message to start again.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const guild = client.guilds.cache.get(session.guildId),
        member = guild ? await guild.members.fetch(userId).catch(() => null) : null;
      if (!guild || !member?.permissions.has(PermissionFlagsBits.ManageGuild)) {
        dmSessions.delete(userId);
        await i.reply({
          content: 'Manage Server permission could not be verified.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const channel = await getFixLogChannel(guild, i.values[0]).catch(() => null);
      if (!channel) {
        await i.reply({
          content: 'That channel is not usable for logs. Choose another channel.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      dmSessions.set(userId, {
        guildId: guild.id,
        logChannelId: i.values[0],
        stage: 'prompt',
        adultConfirmed: true,
        consentedToAi: true,
        createdAt: Date.now(),
      });
      await i.update({
        content:
          'Log channel: <#' +
          i.values[0] +
          ">. Now send me a description of what you want to improve. I'll only propose existing /fix actions; nothing changes without confirmation.",
        components: [],
      });
      return;
    }
  }
  const mode = i.customId.split(':')[1];
  if (mode === 'consent-accept' || mode === 'consent-decline') {
    if (!session || session.stage !== 'consent') {
      await i.reply({
        content: 'This consent request has expired. Send a new DM to start again.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (mode === 'consent-decline') {
      dmSessions.delete(userId);
      await i.update({
        content: 'Declined. The AI assistant will not process your messages.',
        components: [],
      });
      return;
    }
    try {
      await saveDmAiConsent(userId, DM_AI_POLICY_VERSION);
    } catch (error) {
      await i.reply({
        content:
          'The consent record could not be saved, so the AI assistant remains unavailable. Please contact support.',
        flags: MessageFlags.Ephemeral,
      });
      console.error('Could not persist DM assistant consent:', error);
      return;
    }
    dmSessions.set(userId, {
      stage: 'server',
      adultConfirmed: true,
      consentedToAi: true,
      createdAt: Date.now(),
    });
    // Show the server picker right away instead of asking for another DM.
    await i.deferUpdate();
    const guilds = await dmEligibleGuilds(userId);
    const confirmed =
      'Thank you. You confirmed that you are 14 or older and agreed to Cloudflare Workers AI processing.';
    if (!guilds.length) {
      await i.editReply({
        content:
          confirmed +
          '\n\nI can only help users with **Manage Server** in a server where Hexguard is installed.',
        components: [],
      });
      return;
    }
    const select = new StringSelectMenuBuilder()
      .setCustomId('dm:server')
      .setPlaceholder('Choose a server')
      .addOptions(guilds.slice(0, 25).map((g) => ({ label: g.name.slice(0, 100), value: g.id })));
    await i.editReply({
      content: confirmed + '\n\nChoose the server you want help with:',
      components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)],
    });
    return;
  }
  if (mode !== 'cancel' && session?.consentedToAi && !(await hasDmAiConsent(userId))) {
    dmSessions.delete(userId);
    await i.update({
      content: 'Your AI assistant consent is no longer active. No further action was taken.',
      components: [],
    });
    return;
  }
  if (mode === 'cancel') {
    dmSessions.delete(userId);
    await i.update({ content: 'Cancelled. No server changes were made.', components: [] });
    return;
  }
  if (mode === 'review') {
    if (
      !session?.guildId ||
      !session.logChannelId ||
      !session.actionIds?.length ||
      session.stage !== 'confirm'
    ) {
      await i.reply({
        content: 'This plan expired. Send a new DM request.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const guild = client.guilds.cache.get(session.guildId),
      member = guild ? await guild.members.fetch(userId).catch(() => null) : null;
    if (!guild || !member?.permissions.has(PermissionFlagsBits.ManageGuild)) {
      dmSessions.delete(userId);
      await i.reply({
        content: 'Manage Server permission could not be verified. No changes were made.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const actions = await dmBuildActions(guild),
      selected = session.actionIds
        .map((id) => actions.find((a) => a.id === id))
        .filter((a): a is FixAction => !!a);
    if (selected.length !== session.actionIds.length) {
      dmSessions.delete(userId);
      await i.reply({
        content:
          'The available fixes changed since the plan was created. No changes were made; ask for a new plan.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const hasRoleChanges = selected.some((a) => a.kind === 'role-permissions');
    if (hasRoleChanges && !member.permissions.has(PermissionFlagsBits.ManageRoles)) {
      await i.reply({
        content: 'Your account needs Manage Roles to confirm role changes. No changes were made.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const highImpact = selected.some(
      (a) => a.kind === 'role-permissions' && a.requiresDoubleConfirmation,
    );
    if (highImpact && !session.summary?.includes('Double confirmation accepted')) {
      session.summary = (session.summary ?? '') + '\nDouble confirmation accepted';
      session.createdAt = Date.now();
      const confirm = new ButtonBuilder()
        .setCustomId('dm:review')
        .setLabel('I understand — apply plan')
        .setEmoji(buttonEmoji('warning'))
        .setStyle(ButtonStyle.Danger);
      const cancel = new ButtonBuilder()
        .setCustomId('dm:cancel')
        .setLabel('Cancel')
        .setEmoji(buttonEmoji('no'))
        .setStyle(ButtonStyle.Secondary);
      await i.update({
        content:
          '**Second confirmation required**\nThis plan removes Administrator from a role. Confirm only if you understand the impact.',
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(confirm, cancel)],
      });
      return;
    }
    await i.deferUpdate();
    const applied: AppliedFix[] = [];
    try {
      for (const action of selected) {
        if (
          action.kind === 'role-permissions' &&
          !member.permissions.has(PermissionFlagsBits.ManageRoles)
        )
          throw new Error('Your account needs Manage Roles to confirm role changes.');
        const log = await getFixLogChannel(guild, session.logChannelId);
        const result = await applyFixAction(guild, action, userId);
        applied.push(result);
        await log.send({
          embeds: [
            new EmbedBuilder()
              .setTitle('Hexguard · DM assistant change')
              .setDescription(
                '**' + result.title + '**\nActor: <@' + userId + '>\nConfirmed via DM assistant.',
              )
              .setColor(0xe67e22)
              .setTimestamp(),
          ],
        });
      }
      const token = randomBytes(8).toString('hex');
      dmUndoPlans.set(token, {
        guildId: guild.id,
        logChannelId: session.logChannelId,
        actions: applied,
        userId,
        createdAt: Date.now(),
      });
      session.stage = 'undo';
      session.actionIds = [];
      session.createdAt = Date.now();
      const undo = new ButtonBuilder()
        .setCustomId('dm:undo:' + token)
        .setLabel('Undo plan')
        .setEmoji(buttonEmoji('undo'))
        .setStyle(ButtonStyle.Secondary);
      await i.editReply({
        content:
          '**Plan applied.** All applied changes were logged in <#' +
          session.logChannelId +
          '>. You can undo them while the affected settings have not changed again.',
        components: [new ActionRowBuilder<ButtonBuilder>().addComponents(undo)],
      });
    } catch (error) {
      let components: ActionRowBuilder<ButtonBuilder>[] = [];
      let note = '';
      if (applied.length) {
        const undoToken = randomBytes(8).toString('hex');
        dmUndoPlans.set(undoToken, {
          guildId: guild.id,
          logChannelId: session.logChannelId,
          actions: applied,
          userId,
          createdAt: Date.now(),
        });
        components = [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId('dm:undo:' + undoToken)
              .setLabel('Undo completed part')
              .setEmoji(buttonEmoji('undo'))
              .setStyle(ButtonStyle.Secondary),
          ),
        ];
        note =
          ' ' + applied.length + ' action(s) were already applied; use the undo button if needed.';
      }
      await i.editReply({
        content:
          'The plan stopped: ' +
          (error instanceof Error ? error.message : 'Unexpected error') +
          '.' +
          note,
        components,
      });
    }
    return;
  }
  if (mode === 'undo') {
    const token = i.customId.split(':')[2],
      pending = dmUndoPlans.get(token);
    if (!pending || pending.userId !== userId || Date.now() - pending.createdAt > DM_SESSION_TTL) {
      dmUndoPlans.delete(token);
      await i.reply({
        content: 'Undo session expired. No changes were reverted.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const guild = client.guilds.cache.get(pending.guildId),
      member = guild ? await guild.members.fetch(userId).catch(() => null) : null;
    if (!guild || !member?.permissions.has(PermissionFlagsBits.ManageGuild)) {
      await i.reply({
        content: 'Manage Server permission could not be verified.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (
      pending.actions.some((a) => a.kind === 'role-permissions') &&
      !member.permissions.has(PermissionFlagsBits.ManageRoles)
    ) {
      await i.reply({
        content: 'Manage Roles is required to undo role changes.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await i.deferUpdate();
    try {
      for (const action of [...pending.actions].reverse()) {
        const log = await getFixLogChannel(guild, pending.logChannelId);
        await undoFixAction(guild, action, userId);
        await log.send({
          embeds: [
            new EmbedBuilder()
              .setTitle('Hexguard · DM assistant undo')
              .setDescription('**' + action.title + '**\nActor: <@' + userId + '>')
              .setColor(0x2ecc71)
              .setTimestamp(),
          ],
        });
      }
      dmUndoPlans.delete(token);
      dmSessions.delete(userId);
      await i.editReply({
        content: '**Plan reverted.** All successful reversions were logged.',
        components: [],
      });
    } catch (error) {
      await i.editReply({
        content: 'Undo stopped: ' + (error instanceof Error ? error.message : 'Unexpected error'),
        components: [],
      });
    }
    return;
  }
}

// Hexguard Pro entitlements. syncEntitlement is a no-op while PRO_ENABLED is off.
client.on(Events.EntitlementCreate, (e) => {
  syncEntitlement(e).catch((error) => console.error('Entitlement sync failed:', error));
});
client.on(Events.EntitlementUpdate, (_old, e) => {
  syncEntitlement(e).catch((error) => console.error('Entitlement sync failed:', error));
});
client.on(Events.EntitlementDelete, (e) => {
  syncEntitlement(e, true).catch((error) => console.error('Entitlement sync failed:', error));
});
client.on(Events.InteractionCreate, async (i) => {
  if (i.isAutocomplete()) {
    await handleAutocomplete(i);
    return;
  }
  if ((i.isButton() || i.isModalSubmit()) && i.customId.startsWith('modappeal:')) {
    await handleModAppealInteraction(i);
    return;
  }
  if (i.isButton() && i.customId.startsWith('tempmode:end:')) {
    await handleTempModeButton(i);
    return;
  }
  if (i.isButton() && i.customId.startsWith('drill:')) {
    await handleDrillButton(i);
    return;
  }
  if (i.isButton() && i.customId.startsWith('lockdown:')) {
    await handleLockdownButton(i);
    return;
  }
  if (i.isButton() && i.customId.startsWith('raid:unlock:')) {
    await handleRaidUnlockButton(i);
    return;
  }
  if (i.isButton() && /^(breakglass|compbot):/.test(i.customId)) {
    await handleHardening2Button(i);
    return;
  }
  if (i.isButton() && i.customId.startsWith('drift:')) {
    await handleHardeningButton(i);
    return;
  }
  if (i.isButton() && i.customId.startsWith('banevasion:')) {
    await handleBanEvasionButton(i);
    return;
  }
  if (i.isModalSubmit() && i.customId.startsWith('joingate:challenge:')) {
    await handleJoinGateModal(i);
    return;
  }
  if (i.isButton() && i.customId.startsWith('joingate:verify:')) {
    await handleJoinGateButton(i);
    return;
  }
  if (i.isButton() && i.customId.startsWith('automodphishing:')) {
    await handleAutoModPhishingButton(i);
    return;
  }
  if (i.isButton() && i.customId.startsWith('snaprestore:')) {
    await handleSnapshotRestoreButton(i);
    return;
  }
  if (i.isButton() && i.customId.startsWith('playbook:')) {
    await handlePlaybookButton(i);
    return;
  }
  if (i.isButton() && i.customId.startsWith('botscreen:')) {
    await handleBotScreeningButton(i);
    return;
  }
  if (i.isButton() && i.customId.startsWith('antinuke:')) {
    const [, mode, caseId] = i.customId.split(':');
    const inGuild = i.inGuild() && Boolean(i.guild);
    let record = caseId && inGuild ? await getAntiNukeCase(caseId, i.guild!.id) : null;
    if (caseId && !inGuild) record = await getAntiNukeCaseById(caseId);
    const caseGuild = inGuild ? i.guild : record ? client.guilds.cache.get(record.guild_id) : null;
    if (!record || !caseGuild) {
      await i.reply({
        content:
          'This Anti-nuke case is unavailable or the bot is no longer in the originating server.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (mode === 'confirm' || mode === 'deny') {
      if (i.user.id !== caseGuild.ownerId) {
        await i.reply({
          content: 'Only the server owner can answer this security check.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await updateAntiNukeCase(
        caseId!,
        {
          owner_response: mode === 'confirm' ? 'confirmed' : 'not-recognized',
          owner_responded_by: i.user.id,
          owner_responded_at: new Date().toISOString(),
        },
        caseGuild.id,
      );
      if (mode === 'confirm') {
        const trustRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId('antinuke:trust:' + caseId)
            .setLabel('Add actor to trusted users for 24h')
            .setEmoji(buttonEmoji('verified'))
            .setStyle(ButtonStyle.Secondary),
        );
        await i.update({
          content:
            'Owner confirmed this activity. Case #' +
            record.case_number +
            ' is recognized. The actor has not been trusted automatically.',
          embeds: i.message.embeds,
          components: [trustRow],
        });
      } else {
        await i.update({
          content:
            'Owner did not recognize this activity. Case #' +
            record.case_number +
            ' has been escalated for review.',
          embeds: i.message.embeds,
          components: [],
        });
      }
      return;
    }
    if (mode === 'rollback-apply') {
      if (!(await canRestore(caseGuild, i.user.id))) {
        await i.reply({
          content: 'Only the server owner or a trusted admin can apply a restore.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      void logPrivilegedAction(caseGuild, i.user.id, 'Applied incident restore for case ' + caseId);
      const undoData = record.undo_data as Record<string, unknown> | null;
      const data = undoData?.incidentRollback as Record<string, unknown> | undefined;
      if (!data?.plan || data.appliedRestoreAt) {
        await i.reply({
          content: data?.appliedRestoreAt
            ? 'This restore was already applied.'
            : 'Restore data is unavailable for this case.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (!claimRollbackAction(caseId!)) {
        await i.reply({
          content: 'A restore or undo for this case is already running.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await i.deferUpdate();
      try {
        // Another click may have finished between loading the case and claiming it.
        const fresh = await getAntiNukeCase(caseId!, caseGuild.id);
        if (
          (
            (fresh?.undo_data as Record<string, unknown> | null)?.incidentRollback as
              Record<string, unknown> | undefined
          )?.appliedRestoreAt
        )
          throw new Error('This restore was already applied.');
        const snapshotId =
          typeof data.preIncidentSnapshotId === 'string' ? data.preIncidentSnapshotId : null;
        const snapshot = snapshotId
          ? await getGuildSnapshot(caseGuild.id, snapshotId).catch(() => null)
          : null;
        const report = await withGuildRollbackLock(caseGuild.id, () =>
          restoreIncidentStructure(
            caseGuild,
            data.plan as Parameters<typeof restoreIncidentStructure>[1],
            snapshot?.snapshot ?? null,
          ),
        );
        await updateAntiNukeCase(
          caseId!,
          {
            undo_data: {
              ...undoData,
              incidentRollback: {
                ...data,
                restoration: report,
                appliedRestoreAt: new Date().toISOString(),
                appliedBy: i.user.id,
              },
            },
          },
          caseGuild.id,
        );
        await i.followUp({
          content:
            'Restore applied: ' +
            report.channelsCreated +
            ' channels and ' +
            report.rolesCreated +
            ' roles recreated' +
            (report.failures.length
              ? '. Problems: ' + report.failures.slice(0, 5).join('; ')
              : '.'),
          allowedMentions: { parse: [] },
        });
      } catch (error) {
        await i.followUp({
          content:
            'Restore failed: ' + (error instanceof Error ? error.message : 'Discord API error'),
          flags: MessageFlags.Ephemeral,
        });
      } finally {
        releaseRollbackAction(caseId!);
      }
      return;
    }
    if (mode === 'rollback-undo') {
      if (!(await canRestore(caseGuild, i.user.id))) {
        await i.reply({
          content:
            'Only the server owner or a trusted admin can undo an automatic incident rollback.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      void logPrivilegedAction(
        caseGuild,
        i.user.id,
        'Undo of incident rollback for case ' + caseId,
      );
      const undoData = record.undo_data as Record<string, unknown> | null;
      const rollbackData = undoData?.incidentRollback;
      if (!rollbackData || typeof rollbackData !== 'object') {
        await i.reply({
          content: 'Rollback undo data is unavailable for this case.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (undoData?.incidentRollbackUndo || !claimRollbackAction(caseId!)) {
        await i.reply({
          content: undoData?.incidentRollbackUndo
            ? 'This rollback was already undone.'
            : 'A restore or undo for this case is already running.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await i.deferUpdate();
      try {
        const result = await withGuildRollbackLock(caseGuild.id, () =>
          undoIncidentRollback(caseGuild, rollbackData as Record<string, unknown>),
        );
        const report = result.restored;
        const nonRestorable = result.nonRestorable.length
          ? ' Not restorable: ' + result.nonRestorable.join(', ') + '.'
          : '';
        const summary =
          'Undo rollback finished. Restored ' +
          report.channelsCreated +
          ' channels and ' +
          report.rolesCreated +
          ' roles; removed ' +
          result.removedRestoredChannels +
          ' restored channels and ' +
          result.removedRestoredRoles +
          ' restored roles.' +
          nonRestorable +
          (report.failures.length ? ' Failures: ' + report.failures.slice(0, 5).join('; ') : '');
        await updateAntiNukeCase(
          caseId!,
          {
            undo_data: {
              ...undoData,
              incidentRollbackUndo: { at: new Date().toISOString(), summary },
            },
          },
          caseGuild.id,
        );
        await i.editReply({ content: summary.slice(0, 1900), components: [] });
        const settings = await getAntiNukeSettings(caseGuild.id);
        const log = settings.logChannelId
          ? caseGuild.channels.cache.get(settings.logChannelId)
          : caseGuild.channels.cache.find((channel) => channel.name === 'hex-logs');
        if (log?.isTextBased() && 'send' in log) {
          await log
            .send({
              embeds: [
                new EmbedBuilder()
                  .setTitle('Hexguard · Incident rollback undo')
                  .setDescription(summary.slice(0, 3500))
                  .setColor(report.failures.length ? 0xe67e22 : 0x2ecc71)
                  .setTimestamp(),
              ],
              allowedMentions: { parse: [] },
            })
            .catch(() => undefined);
        }
      } catch (error) {
        await i.editReply({
          content:
            'Undo rollback failed: ' +
            (error instanceof Error ? error.message : 'Discord API error'),
          components: i.message.components as never,
        });
      }
      return;
    }
    if (mode === 'trust') {
      if (i.user.id !== caseGuild.ownerId || record.owner_response !== 'confirmed') {
        await i.reply({
          content:
            'Only the server owner can add the confirmed actor to the temporary trusted list.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const expiresAt = getTemporaryTrustedExpiry();
      const added = await addAntiNukeTrustedUser(record.guild_id, record.executor_id, expiresAt);
      if (added === 'permanent') {
        await i.update({
          content: 'This actor is already permanently trusted. No change was made.',
          embeds: i.message.embeds,
          components: [],
        });
        return;
      }
      if (added === 'error') {
        await i.reply({
          content: 'The temporary trusted entry could not be saved. No change was made.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await i.update({
        content:
          'Actor added to the trusted-user list for 24 hours. ' +
          'This was a separate, explicit owner action.',
        embeds: i.message.embeds,
        components: [],
      });
      return;
    }
    if (mode === 'undo') {
      if (
        i.user.id !== caseGuild.ownerId &&
        (!inGuild || !i.memberPermissions?.has(PermissionFlagsBits.ManageGuild))
      ) {
        await i.reply({
          content: 'Manage Server or server-owner access is required to undo this case.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (
        record.action_status !== 'applied' ||
        !record.undo_data ||
        typeof record.undo_data !== 'object'
      ) {
        await i.reply({
          content: 'This case has no reversible action to undo.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (!inGuild && i.user.id !== caseGuild.ownerId) {
        await i.reply({
          content: 'Only the server owner can undo a case from direct messages.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      const isBan = record.action === 'ban';
      const target = isBan
        ? null
        : await caseGuild.members.fetch(record.executor_id).catch(() => null);
      if (!target && !isBan) {
        await i.reply({
          content:
            'The affected member is no longer in this server; automatic reversal is unavailable.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await i.deferUpdate();
      const undone = await undoAntiNukeAction(
        record.action as AntiNukeResponseAction,
        target,
        record.undo_data as Record<string, unknown>,
        i.user.id,
        caseGuild,
      );
      if (!undone.ok) {
        await i.followUp({ content: undone.reason, flags: MessageFlags.Ephemeral });
        return;
      }
      await updateAntiNukeCase(
        caseId!,
        {
          action_status: 'reverted',
          reverted_by: i.user.id,
          reverted_at: new Date().toISOString(),
        },
        caseGuild.id,
      );
      await i.editReply({ components: [] });
      await i.followUp({
        content: 'Anti-nuke case #' + record.case_number + ' was reverted and logged.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await i.reply({
      content: 'Unknown Anti-nuke case action.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (i.isModalSubmit() && i.customId.startsWith('tickets:')) {
    await runTicketHandlerSafely(
      i as unknown as TicketErrorInteraction,
      'Ticket modal failed',
      () => handleTicketModal(i),
      getTicketSchemaErrorMessage,
    );
    return;
  }
  if (i.isButton() && i.customId.startsWith('socqueue:')) {
    await handleSocQueueButton(i);
    return;
  }
  if (i.isButton() && i.customId.startsWith('tickets:')) {
    await runTicketHandlerSafely(
      i as unknown as TicketErrorInteraction,
      'Ticket button failed',
      () => handleTicketButton(i),
      getTicketSchemaErrorMessage,
    );
    return;
  }
  if ((i.isButton() || i.isStringSelectMenu()) && i.customId.startsWith('invaudit:')) {
    await handleInviteAuditComponent(i);
    return;
  }
  if (i.isStringSelectMenu() && i.customId === HELP_MENU_ID) {
    const spanish = i.locale.toLowerCase().startsWith('es');
    const value = i.values[0] ?? 'overview';
    const category = isHelpCategory(value) ? value : 'overview';
    const botMember = i.inCachedGuild()
      ? (i.guild.members.me ?? (await i.guild.members.fetchMe()))
      : null;
    const needsFullInvite =
      botMember !== null && !botMember.permissions.has(PermissionFlagsBits.ManageGuild);
    await i.update({
      embeds: [buildHelpEmbed(commands, spanish, category, needsFullInvite)],
      components: [buildHelpMenu(spanish, category)],
    });
    return;
  }
  if (i.isRoleSelectMenu() && i.customId === TICKET_STAFF_ROLES_ID) {
    await handleTicketStaffRoleMenu(i);
    return;
  }
  if (i.isStringSelectMenu() && i.customId.startsWith('tickets:faq:')) {
    await runTicketHandlerSafely(
      i as unknown as TicketErrorInteraction,
      'Ticket FAQ failed',
      () => handleTicketFaqMenu(i),
      getTicketSchemaErrorMessage,
    );
    return;
  }
  if (i.isButton() && i.customId.startsWith('dm:')) {
    if (!DM_AI_ENABLED) {
      await i.reply({
        content: 'The Hexguard DM AI assistant is currently disabled.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await handleDmComponent(i);
    return;
  }
  if (i.isStringSelectMenu() && i.customId.startsWith('dm:')) {
    if (!DM_AI_ENABLED) {
      await i.reply({
        content: 'The Hexguard DM AI assistant is currently disabled.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    await handleDmComponent(i);
    return;
  }
  if (i.isButton()) {
    if (i.customId.startsWith('fix:')) {
      await handleFixButton(i);
      return;
    }
    if (i.customId.startsWith('audit:page:')) {
      const parts = i.customId.split(':');
      const reportId = parts[2];
      const page = Number(parts[3]);
      const scope = parts[4] ?? 'full';
      let report = auditReports.get(reportId);
      if ((!report || Date.now() > report.expiresAt) && i.inCachedGuild() && parts[4]) {
        // Reports live in memory; after a restart or on another instance, rebuild from the live server.
        const result = runAudit(
          await collect(i.guild, presences),
          undefined,
          await getGuildModules(i.guild.id),
          i.locale.toLowerCase().startsWith('es') ? 'es' : 'en',
        );
        const findings =
          scope === 'full'
            ? result.findings
            : filterFindings(
                result.findings,
                scope as 'roles' | 'channels' | 'bots' | 'webhooks' | 'settings',
              );
        report = {
          pages: buildAuditPages(
            i.guild.name,
            { score: result.score, findings },
            i.locale.toLowerCase().startsWith('es'),
          ),
          expiresAt: Date.now() + 30 * 60 * 1000,
        };
        auditReports.set(reportId, report);
      }
      if (
        !report ||
        Date.now() > report.expiresAt ||
        !Number.isInteger(page) ||
        page < 0 ||
        page >= report.pages.length
      ) {
        auditReports.delete(reportId);
        await i.reply({
          content: i.locale.toLowerCase().startsWith('es')
            ? 'El informe ha caducado. Ejecuta /audit de nuevo.'
            : 'This report expired. Run /audit again.',
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await i.update({
        embeds: [report.pages[page]],
        components: auditPageComponents(reportId, page, report.pages.length, scope),
      });
      return;
    }
    return;
  }
  if (i.isChatInputCommand() && (await handleUserAppCommand(i))) return;
  if (!i.isChatInputCommand() || !i.inGuild() || !i.guild) return;
  if (i.commandName === 'announce') {
    await handleAnnounceCommand(i);
    return;
  }
  if (i.commandName === 'founding') {
    await handleFoundingCommand(i);
    return;
  }
  // /ban, /kick, /timeout, /unban and /case check Hexguard mod roles on their own.
  if (
    !checksOwnPermissions(i.commandName) &&
    !i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
  ) {
    await i.reply({
      content: i.locale.toLowerCase().startsWith('es')
        ? 'Necesitas el permiso Gestionar servidor.'
        : 'You need the Manage Server permission.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const now = Date.now(),
    cooldownKey = commandCooldownKey(i.guild.id, i.user.id, i.commandName),
    cooldownExempt = isRaidCommandCooldownExempt(i.commandName),
    cooldownLeft = cooldownExempt
      ? 0
      : guildCommandCooldowns.remaining(cooldownKey, COMMAND_COOLDOWN, now);
  if (cooldownLeft > 0) {
    const retryAt = Math.ceil((now + cooldownLeft) / 1000);
    await i.reply({
      content: formatCommandCooldownMessage(retryAt, i.locale.toLowerCase().startsWith('es')),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (!cooldownExempt) guildCommandCooldowns.claim(cooldownKey, COMMAND_COOLDOWN, now);
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    if (i.commandName === 'snapshot') {
      try {
        await handleSnapshotCommand(i);
      } catch (error) {
        if (!(error instanceof SnapshotTooLargeError)) throw error;
        await i.editReply(formatSnapshotTooLargeError(error, i.locale));
      }
      return;
    }
    if (i.commandName === 'ghost-pings') {
      const guild = i.guild;
      const spanish = i.locale.toLowerCase().startsWith('es');
      if (!guild) {
        await i.editReply(
          spanish ? 'Este comando requiere un servidor.' : 'This command requires a server.',
        );
        return;
      }
      const subcommand = i.options.getSubcommand();
      if (subcommand === 'on') {
        const selectedOption = i.options.getChannel('log_channel', true);
        const selected = await guild.channels.fetch(selectedOption.id).catch(() => null);
        if (
          !selected ||
          (selected.type !== ChannelType.GuildText &&
            selected.type !== ChannelType.GuildAnnouncement)
        ) {
          await i.editReply(spanish ? 'Selecciona un canal de texto.' : 'Choose a text channel.');
          return;
        }
        const botMember = guild.members.me ?? (await guild.members.fetchMe());
        const permissions = selected.permissionsFor(botMember);
        if (
          !permissions?.has([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.EmbedLinks,
          ])
        ) {
          await i.editReply(
            spanish
              ? 'Hexguard necesita Ver canal, Enviar mensajes e Insertar enlaces en el canal elegido.'
              : 'Hexguard needs View Channel, Send Messages and Embed Links in the selected channel.',
          );
          return;
        }
        try {
          await saveGhostPingSettings(guild.id, true, selected.id, i.user.id);
        } catch (error) {
          console.error('Ghost Ping settings could not be persisted:', error);
          await i.editReply(
            spanish
              ? 'No se pudo guardar la configuración. La detección no se ha activado; inténtalo de nuevo más tarde.'
              : 'Settings could not be saved. Detection was not enabled; please try again later.',
          );
          return;
        }
        ghostPingMonitor.configure(guild.id, selected.id);
        await recordDashboardChange(
          guild.id,
          { id: i.user.id, username: i.user.username },
          'ghost_pings.enabled',
          'Ghost Ping detection enabled',
          { logChannelId: selected.id },
        );
        await i.editReply(
          spanish
            ? 'Detección de ghost pings activada y configuración guardada. Solo los IDs de menciones se mantienen en memoria durante un máximo de 2 minutos; no se guarda contenido de mensajes.'
            : 'Ghost Ping detection enabled and settings saved. Mention IDs remain in memory for up to 2 minutes; message content is never stored.',
        );
        return;
      }
      if (subcommand === 'off') {
        ghostPingMonitor.disable(guild.id);
        for (const [key, batch] of ghostPingAlertBatches) {
          if (!key.startsWith(guild.id + ':')) continue;
          clearTimeout(batch.timer);
          ghostPingAlertBatches.delete(key);
        }
        try {
          await saveGhostPingSettings(guild.id, false, null, i.user.id);
        } catch (error) {
          console.error('Ghost Ping opt-out could not be persisted:', error);
          await i.editReply(
            spanish
              ? 'La detección se ha desactivado en esta sesión, pero no se pudo guardar el cambio. Podría reactivarse tras un reinicio; vuelve a intentarlo cuando Supabase esté disponible.'
              : 'Detection is disabled for this session, but the opt-out could not be saved. It may be restored after a restart; retry when Supabase is available.',
          );
          return;
        }
        await recordDashboardChange(
          guild.id,
          { id: i.user.id, username: i.user.username },
          'ghost_pings.disabled',
          'Ghost Ping detection disabled',
          {},
        );
        await i.editReply(
          spanish
            ? 'Detección de ghost pings desactivada y cambio guardado.'
            : 'Ghost Ping detection disabled and opt-out saved.',
        );
        return;
      }
      const status = ghostPingMonitor.getSettings(guild.id);
      await i.editReply(
        spanish
          ? 'Detección: ' +
              (status.enabled ? 'activada' : 'desactivada') +
              '\nCanal de alertas: ' +
              (status.logChannelId ? '<#' + status.logChannelId + '>' : 'no configurado') +
              '\nLa configuración se conserva entre reinicios; los metadatos de menciones no.'
          : 'Detection: ' +
              (status.enabled ? 'enabled' : 'disabled') +
              '\nAlert channel: ' +
              (status.logChannelId ? '<#' + status.logChannelId + '>' : 'not configured') +
              '\nSettings persist across restarts; mention metadata does not.',
      );
      return;
    }
    if (await handleJoinGateCommand(i)) return;
    if (await handleAutoModPhishingCommand(i)) return;
    if (await handleHoneypotCommand(i)) return;
    if (await handlePanicCommand(i)) return;
    if (await handleDrillCommand(i)) return;
    if (await handleFoundingClaimCommand(i)) return;
    if (await handleModerationCommand(i)) return;
    if (await handleRaidAutoModCommand(i)) return;
    if (await handleRaidCommand(i)) return;
    if (await handleRaidModeCommand(i)) return;
    if (await handleBanEvasionCommand(i)) return;
    if (await handleSecurityCommand(i)) return;
    if (await handleDelegateCommand(i)) return;
    if (await handleNewCommands(i)) return;
    if (await handleHardeningCommand(i)) return;
    if (await handleHardening2Command(i)) return;
    if (await handleBotScreeningCommand(i)) return;
    if (await handlePlaybookCommand(i)) return;
    if (await handleSocQueueCommand(i)) return;
    const commandName = normalizeCommand(i.commandName);
    if (commandName === 'antinuke' && i.options.getSubcommand() === 'rollback-mode') {
      const guild = i.guild;
      if (!guild || !(await canRestore(guild, i.user.id))) {
        await replyError(i, {
          en: 'Only the server owner or a trusted admin can change rollback mode.',
          es: 'Solo el propietario o un admin de confianza puede cambiar el modo de rollback.',
        });
        return;
      }
      const mode = i.options.getString('mode', true) as 'off' | 'cleanup' | 'cleanup_and_restore';
      const modeLabel = {
        off: { en: 'off', es: 'desactivado' },
        cleanup: { en: 'cleanup only', es: 'solo limpieza' },
        cleanup_and_restore: { en: 'cleanup and restore', es: 'limpieza y restauración' },
      }[mode];
      try {
        if (mode === 'off') {
          // Break-glass: a trusted admin turning rollback off needs the owner's approval.
          const ranNow = await requireOwnerApproval(i, 'turn automatic rollback off', async () => {
            await setAntiNukeRollbackMode(guild.id, mode);
            await logPrivilegedAction(guild, i.user.id, 'Rollback mode set to off');
          });
          if (!ranNow) return;
        } else {
          await setAntiNukeRollbackMode(guild.id, mode);
          await logPrivilegedAction(guild, i.user.id, 'Rollback mode set to ' + mode);
        }
        await replyOk(i, {
          en: 'Automatic post-incident rollback mode set to **' + modeLabel.en + '**.',
          es: 'Modo de rollback automático tras incidentes: **' + modeLabel.es + '**.',
        });
      } catch (error) {
        console.error('Rollback mode could not be saved:', error);
        await replyError(i, {
          en: 'Could not save the rollback mode. Nothing was changed; please try again later.',
          es: 'No se pudo guardar el modo de rollback. No se ha cambiado nada; inténtalo de nuevo más tarde.',
        });
      }
      return;
    }
    if (commandName === 'antinuke' && i.options.getSubcommand() === 'test-mode') {
      const guild = i.guild;
      if (!guild || !isAntiNukeTestModeOwner(i.user.id, guild.ownerId)) {
        await i.editReply(
          i.locale.toLowerCase().startsWith('es')
            ? 'Solo el propietario del servidor puede iniciar o detener el modo de prueba Anti-nuke.'
            : 'Only the server owner can start or stop Anti-nuke test mode.',
        );
        return;
      }
      const locale = i.locale.toLowerCase().startsWith('es') ? 'es' : 'en';
      const settings = await getAntiNukeSettings(guild.id);
      if (antiNukeTestMode.isActive(guild.id)) {
        const stopped = antiNukeTestMode.stop(guild.id);
        if (stopped && settings.logChannelId) {
          try {
            const log = await getFixLogChannel(guild, settings.logChannelId);
            const copy = buildAntiNukeTestModeLogCopy('stopped', locale);
            await log.send({
              embeds: [
                new EmbedBuilder()
                  .setTitle(copy.title)
                  .setDescription(copy.description)
                  .setColor(0x7289da)
                  .setTimestamp(),
              ],
            });
          } catch (error) {
            console.warn('Anti-nuke test-mode stop could not be logged:', error);
          }
        }
        await i.editReply(
          locale === 'es'
            ? 'Modo de prueba Anti-nuke detenido. No se han aplicado acciones de moderación.'
            : 'Anti-nuke test mode stopped. No moderation actions were applied.',
        );
        return;
      }
      if (!settings.enabled) {
        await i.editReply(
          locale === 'es'
            ? 'Activa Anti-nuke primero desde el panel. El modo de prueba no cambia la configuración.'
            : 'Enable Anti-nuke in the dashboard first. Test mode does not change saved settings.',
        );
        return;
      }
      if (!settings.logChannelId) {
        await i.editReply(
          locale === 'es'
            ? 'Configura primero un canal de alertas Anti-nuke.'
            : 'Configure an Anti-nuke alert channel first.',
        );
        return;
      }
      const log = await getFixLogChannel(guild, settings.logChannelId);
      const copy = buildAntiNukeTestModeLogCopy('started', locale);
      await log.send({
        embeds: [
          new EmbedBuilder()
            .setTitle(copy.title)
            .setDescription(copy.description)
            .setColor(0xf1c40f)
            .setTimestamp(),
        ],
      });
      const session = antiNukeTestMode.start(guild.id, i.user.id, (expired) => {
        const expiredCopy = buildAntiNukeTestModeLogCopy('expired', locale);
        void log
          .send({
            embeds: [
              new EmbedBuilder()
                .setTitle(expiredCopy.title)
                .setDescription(expiredCopy.description)
                .addFields({
                  name: locale === 'es' ? 'Duración' : 'Duration',
                  value: locale === 'es' ? '15 minutos' : '15 minutes',
                })
                .setColor(0x7289da)
                .setTimestamp(new Date(expired.expiresAt)),
            ],
          })
          .catch((error) => console.warn('Anti-nuke test-mode expiry could not be logged:', error));
      });
      await i.editReply(
        locale === 'es'
          ? 'Modo de prueba activado durante 15 minutos. El propietario queda incluido en la vigilancia y dry-run está forzado. Caduca <t:' +
              Math.floor(session.expiresAt / 1000) +
              ':R>. Ejecuta /antinuke test-mode de nuevo para detenerlo antes.'
          : 'Test mode enabled for 15 minutes. The owner is included in monitoring and dry-run is forced. Expires <t:' +
              Math.floor(session.expiresAt / 1000) +
              ':R>. Run /antinuke test-mode again to stop it early.',
      );
      return;
    }
    if (commandName === 'setup') {
      await handleSetupWizard(i);
      return;
    }
    if (commandName === 'tickets' && i.options.getSubcommand() === 'setup') {
      await runTicketHandlerSafely(
        i as unknown as TicketErrorInteraction,
        'Ticket setup failed',
        () => setupTicketPanels(i),
        getTicketSetupErrorMessage,
      );
      return;
    }
    if (commandName === 'tickets' && i.options.getSubcommand() === 'status') {
      await runTicketHandlerSafely(
        i as unknown as TicketErrorInteraction,
        'Ticket status failed',
        () => updateTicketDepartmentStatusCommand(i),
        getTicketStatusErrorMessage,
      );
      return;
    }
    if (commandName === 'help') {
      const spanish = i.locale.toLowerCase().startsWith('es');
      const botMember = i.guild?.members.me ?? (i.guild ? await i.guild.members.fetchMe() : null);
      const needsFullInvite =
        botMember !== null && !botMember.permissions.has(PermissionFlagsBits.ManageGuild);
      await i.editReply({
        embeds: [buildHelpEmbed(commands, spanish, 'overview', needsFullInvite)],
        components: [buildHelpMenu(spanish)],
      });
      return;
    }
    if (commandName === 'fix') {
      const logChannel = i.options.getChannel(
        i.options.get('log_channel') ? 'log_channel' : 'canal_registro',
        true,
      );
      if (
        logChannel.type !== ChannelType.GuildText &&
        logChannel.type !== ChannelType.GuildAnnouncement
      ) {
        await replyWarn(i, {
          en: 'Choose a text channel in this server.',
          es: 'Selecciona un canal de texto del servidor.',
        });
        return;
      }
      const spanish = i.locale.toLowerCase().startsWith('es');
      const snap = await collect(i.guild, presences);
      const actions = withoutEmptyRoleFixes(
        buildFixActions(snap, spanish ? 'es' : 'en'),
        guildGrantable(i.guild),
      );
      if (!actions.length) {
        await i.editReply(
          spanish
            ? 'No hay correcciones automáticas reversibles disponibles en esta auditoría. Los demás hallazgos requieren revisión manual.'
            : 'No reversible automatic fixes are available in this audit. Remaining findings require manual review.',
        );
        return;
      }
      const token = i.id;
      pendingFixes.set(token, {
        guildId: i.guild.id,
        userId: i.user.id,
        logChannelId: logChannel.id,
        actions,
        createdAt: Date.now(),
      });
      const rows = rowsForFixes(actions, token);
      await i.editReply({
        content: spanish
          ? actions.length +
            ' corrección(es) reversibles disponibles.\nSelecciona un hallazgo para revisar el cambio exacto. No se modificará nada hasta confirmar.\n\nCanal de registro: <#' +
            logChannel.id +
            '>\n\nLas correcciones de roles requieren Gestionar roles para quien confirma y jerarquía superior del bot.'
          : actions.length +
            ' reversible fix(es) available.\nChoose a finding to inspect the exact change. Nothing changes until confirmed.\n\nLog channel: <#' +
            logChannel.id +
            '>\n\nRole fixes require Manage Roles for the confirming user and a higher bot role.',
        components: rows,
      });
      return;
    }
    const snap = await collect(i.guild, presences);
    const auditLocale = i.locale.toLowerCase().startsWith('es') ? 'es' : 'en';
    const result = runAudit(snap, undefined, await getGuildModules(i.guild.id), auditLocale);
    if (commandName === 'audit') {
      const sub = normalizeSubcommand(i.options.getSubcommand());
      const category = sub === 'full' ? null : sub;
      const findings = category
        ? filterFindings(
            result.findings,
            category as 'roles' | 'channels' | 'bots' | 'webhooks' | 'settings',
          )
        : result.findings;
      // Save the base (unlocalized) findings so the dashboard can show them in each reader's language.
      if (!category) {
        const base = runAudit(snap, undefined, await getGuildModules(i.guild.id));
        void saveAuditHistory(
          i.guild.id,
          i.guild.name,
          base.score,
          markBaseFindings(base.findings),
        );
      }
      const pages = buildAuditPages(
        i.guild.name,
        { score: result.score, findings },
        i.locale.toLowerCase().startsWith('es'),
      );
      auditReports.set(i.id, { pages, expiresAt: Date.now() + 30 * 60 * 1000 });
      const hierarchy = checkGuildHierarchy(i.guild);
      const hierarchyNotice =
        hierarchy && !hierarchy.ok
          ? formatHierarchyWarning(
              hierarchy,
              i.locale.toLowerCase().startsWith('es') ? 'es' : 'en',
              {
                prefix: emoji('warning'),
              },
            ).slice(0, 2000)
          : undefined;
      await i.editReply({
        ...(hierarchyNotice ? { content: hierarchyNotice, allowedMentions: { parse: [] } } : {}),
        embeds: [pages[0]],
        components: auditPageComponents(i.id, 0, pages.length, category ?? 'full'),
      });
      return;
    }
    if (commandName === 'score') {
      await i.editReply(formatScoreSummary(result.score, result.findings, auditLocale));
      return;
    }
    if (commandName === 'report' && normalizeSubcommand(i.options.getSubcommand()) === 'export') {
      const file = new AttachmentBuilder(
        Buffer.from(
          JSON.stringify(
            {
              server: i.guild.name,
              generatedAt: new Date().toISOString(),
              score: result.score,
              findings: result.findings,
            },
            null,
            2,
          ),
        ),
        { name: 'hexguard-audit.json' },
      );
      await i.editReply({
        content: auditReportExportMessage(i.locale),
        files: [file],
      });
      return;
    }
    if (commandName === 'settings') {
      const es = i.locale.toLowerCase().startsWith('es');
      const verification =
        (es
          ? ['Ninguno', 'Bajo', 'Medio', 'Alto', 'Muy alto']
          : ['None', 'Low', 'Medium', 'High', 'Very high'])[snap.verificationLevel] ??
        String(snap.verificationLevel);
      const mfa =
        snap.mfaLevel === undefined
          ? es
            ? 'No disponible'
            : 'Unavailable'
          : snap.mfaLevel === 0
            ? es
              ? 'Desactivado'
              : 'Disabled'
            : es
              ? 'Activado'
              : 'Enabled';
      const filter =
        snap.explicitContentFilter === undefined
          ? es
            ? 'No disponible'
            : 'Unavailable'
          : ((es
              ? ['Desactivado', 'Miembros sin roles', 'Todos los miembros'][
                  snap.explicitContentFilter
                ]
              : ['Disabled', 'Members without roles', 'All members'][snap.explicitContentFilter]) ??
            String(snap.explicitContentFilter));
      const notifications =
        snap.defaultMessageNotifications === undefined
          ? es
            ? 'No disponible'
            : 'Unavailable'
          : snap.defaultMessageNotifications === 0
            ? es
              ? 'Todos los mensajes'
              : 'All messages'
            : es
              ? 'Solo menciones'
              : 'Mentions only';
      const label = es ? '**Niveles de acceso del bot**' : '**Bot access levels**';
      const levels = es
        ? '[Solo auditoría](' +
          INVITE_LINKS.auditOnly +
          ')\n[Recomendado](' +
          INVITE_LINKS.recommended +
          ')\n[Completo](' +
          INVITE_LINKS.full +
          ')'
        : '[Audit-only](' +
          INVITE_LINKS.auditOnly +
          ')\n[Recommended](' +
          INVITE_LINKS.recommended +
          ')\n[Full](' +
          INVITE_LINKS.full +
          ')';
      await i.editReply(
        (es ? '**Ajustes del servidor**' : '**Server settings**') +
          '\n' +
          (es ? 'Verificación: ' : 'Verification: ') +
          verification +
          '\n' +
          (es ? '2FA de moderación: ' : 'Moderation 2FA: ') +
          mfa +
          '\n' +
          (es ? 'Filtro de contenido: ' : 'Explicit content filter: ') +
          filter +
          '\n' +
          formatOptionalSettingsLines(snap.automodRules, snap.webhookCount, es).join('\n') +
          '\n' +
          (es ? 'Notificaciones: ' : 'Notifications: ') +
          notifications +
          '\n' +
          (es ? 'Integraciones: ' : 'Integrations: ') +
          (snap.integrationNames?.length ??
            (es
              ? 'no disponible (necesita Gestionar servidor, opcional).' + fullInviteHint(true)
              : 'unavailable (needs Manage Server, optional).' + fullInviteHint(false))) +
          '\n\n' +
          label +
          '\n' +
          levels,
      );
      return;
    }
    if (commandName === 'check') {
      const es = i.locale.toLowerCase().startsWith('es');
      const sub = normalizeSubcommand(i.options.getSubcommand());
      const labels: Record<string, [string, string]> = {
        CreateInstantInvite: ['Create Invite', 'Crear invitación'],
        KickMembers: ['Kick Members', 'Expulsar miembros'],
        BanMembers: ['Ban Members', 'Banear miembros'],
        Administrator: ['Administrator', 'Administrador'],
        ManageChannels: ['Manage Channels', 'Gestionar canales'],
        ManageGuild: ['Manage Server', 'Gestionar servidor'],
        AddReactions: ['Add Reactions', 'Añadir reacciones'],
        ViewAuditLog: ['View Audit Log', 'Ver registro de auditoría'],
        PrioritySpeaker: ['Priority Speaker', 'Prioridad de voz'],
        Stream: ['Video', 'Vídeo'],
        ViewChannel: ['View Channel', 'Ver canal'],
        SendMessages: ['Send Messages', 'Enviar mensajes'],
        SendTTSMessages: ['Send TTS Messages', 'Enviar mensajes TTS'],
        ManageMessages: ['Manage Messages', 'Gestionar mensajes'],
        EmbedLinks: ['Embed Links', 'Insertar enlaces'],
        AttachFiles: ['Attach Files', 'Adjuntar archivos'],
        ReadMessageHistory: ['Read Message History', 'Leer historial'],
        MentionEveryone: ['Mention @everyone', 'Mencionar @everyone'],
        UseExternalEmojis: ['Use External Emojis', 'Usar emojis externos'],
        ViewGuildInsights: ['View Server Insights', 'Ver estadísticas del servidor'],
        Connect: ['Connect', 'Conectar'],
        Speak: ['Speak', 'Hablar'],
        MuteMembers: ['Mute Members', 'Silenciar miembros'],
        DeafenMembers: ['Deafen Members', 'Ensordecer miembros'],
        MoveMembers: ['Move Members', 'Mover miembros'],
        UseVAD: ['Use Voice Activity', 'Usar actividad de voz'],
        ChangeNickname: ['Change Nickname', 'Cambiar apodo'],
        ManageNicknames: ['Manage Nicknames', 'Gestionar apodos'],
        ManageRoles: ['Manage Roles', 'Gestionar roles'],
        ManageWebhooks: ['Manage Webhooks', 'Gestionar webhooks'],
        ManageGuildExpressions: ['Manage Expressions', 'Gestionar expresiones'],
        UseApplicationCommands: ['Use Application Commands', 'Usar comandos de aplicaciones'],
        RequestToSpeak: ['Request to Speak', 'Solicitar turno de palabra'],
        ManageEvents: ['Manage Events', 'Gestionar eventos'],
        ManageThreads: ['Manage Threads', 'Gestionar hilos'],
        CreatePublicThreads: ['Create Public Threads', 'Crear hilos públicos'],
        CreatePrivateThreads: ['Create Private Threads', 'Crear hilos privados'],
        UseExternalStickers: ['Use External Stickers', 'Usar stickers externos'],
        SendMessagesInThreads: ['Send Messages in Threads', 'Enviar mensajes en hilos'],
        UseEmbeddedActivities: ['Use Activities', 'Usar actividades'],
        ModerateMembers: ['Timeout Members', 'Aplicar timeout a miembros'],
        ViewCreatorMonetizationAnalytics: ['View Creator Analytics', 'Ver analíticas de creadores'],
        UseSoundboard: ['Use Soundboard', 'Usar caja de sonidos'],
        CreateGuildExpressions: ['Create Expressions', 'Crear expresiones'],
        CreateEvents: ['Create Events', 'Crear eventos'],
        UseExternalSounds: ['Use External Sounds', 'Usar sonidos externos'],
        SendVoiceMessages: ['Send Voice Messages', 'Enviar mensajes de voz'],
        SendPolls: ['Create Polls', 'Crear encuestas'],
        UseExternalApps: ['Use External Apps', 'Usar aplicaciones externas'],
      };
      const permissionName = (name: string) =>
        labels[name]?.[es ? 1 : 0] ?? humanizePermissionName(name, es);
      if (sub === 'role') {
        const role = i.options.getRole(i.options.get('role') ? 'role' : 'rol', true);
        const data = snap.roles.find((r) => r.id === role.id);
        const related = result.findings.filter((f) => f.roleId === role.id && f.severity !== 'ok');
        const summary = related.length
          ? related.map((f) => emoji('warning') + ' ' + f.title + ' — ' + f.detail).join('\n')
          : es
            ? 'Sin hallazgos vinculados a este rol.'
            : 'No findings linked to this role.';
        await i.editReply(
          data
            ? (es ? '**Rol: ' : '**Role: ') +
                data.name +
                '**\n' +
                (es ? 'Miembros: ' : 'Members: ') +
                data.memberCount +
                '\n' +
                (es ? 'Posición: ' : 'Position: ') +
                data.position +
                '\n' +
                (es ? 'Permisos: ' : 'Permissions: ') +
                (dedupePermissionNamesByBit(
                  data.permissions,
                  (name) => PermissionFlagsBits[name as keyof typeof PermissionFlagsBits],
                )
                  .map(permissionName)
                  .join(', ') || (es ? 'ninguno' : 'none')) +
                '\n' +
                (es ? 'Hallazgos: ' : 'Findings: ') +
                '\n' +
                summary.slice(0, 1400)
            : es
              ? 'No se pudo recuperar el rol.'
              : 'Could not retrieve the role.',
        );
        return;
      }
      const selectedChannel = i.options.getChannel(
        i.options.get('channel') ? 'channel' : 'canal',
        true,
      );
      let channel = null;
      let channelFetchFailed = false;
      try {
        channel = await i.guild.channels.fetch(selectedChannel.id);
      } catch {
        channelFetchFailed = true;
      }
      const data = snap.channels.find((c) => c.id === selectedChannel.id);
      const botMember = i.guild.members.me ?? (await i.guild.members.fetchMe());
      const botCanViewChannel =
        !channelFetchFailed &&
        channel?.permissionsFor(botMember)?.has(PermissionFlagsBits.ViewChannel) === true;
      const accessNotice = channelAccessFailureNotice(channelFetchFailed, botCanViewChannel, es);
      if (accessNotice) {
        await i.editReply(accessNotice);
        return;
      }
      if (!data || !channel) {
        await i.editReply(
          es ? 'No se pudo recuperar el canal.' : 'Could not retrieve the channel.',
        );
        return;
      }
      const overwrites = data.overwrites
        .map((o) => {
          const target =
            o.type === 'role'
              ? (snap.roles.find((r) => r.id === o.targetId)?.name ?? (es ? 'Rol' : 'Role'))
              : (snap.members.find((m) => m.id === o.targetId)?.name ??
                (es ? 'Miembro' : 'Member'));
          return (
            '**' +
            target +
            '**\n' +
            (es ? 'Permite: ' : 'Allow: ') +
            (o.allow.map(permissionName).join(', ') || (es ? 'ninguno' : 'none')) +
            '\n' +
            (es ? 'Deniega: ' : 'Deny: ') +
            (o.deny.map(permissionName).join(', ') || (es ? 'ninguno' : 'none'))
          );
        })
        .join('\n\n');
      const risks = result.findings.filter((f) => f.channelId === data.id && f.severity !== 'ok');
      const riskText = risks.length
        ? risks.map((f) => emoji('critical') + ' ' + f.title + ' — ' + f.detail).join('\n')
        : es
          ? 'Sin riesgos detectados por las reglas actuales.'
          : 'No risks detected by current checks.';
      await i.editReply(
        (es ? '**Canal: #' : '**Channel: #') +
          data.name +
          '**\n' +
          (es ? 'Permisos por sobrescritura: ' : 'Permission overwrites: ') +
          data.overwrites.length +
          '\n' +
          (channelVisibilityNotice(data.overwrites, i.guildId ?? '', botCanViewChannel, es) ?? '') +
          '\n' +
          (es ? 'Riesgos:' : 'Risks:') +
          '\n' +
          riskText +
          '\n\n' +
          (es ? 'Detalle de permisos:' : 'Permission details:') +
          '\n' +
          (
            overwrites || (es ? 'Sin sobrescrituras específicas.' : 'No specific overwrites.')
          ).slice(0, 1700),
      );
      return;
    }
  } catch (e) {
    console.error(e);
    if (i.deferred || i.replied)
      await i
        .editReply(
          i.locale?.toLowerCase().startsWith('es')
            ? 'No se pudo completar la consulta. Comprueba los permisos del bot y los intents necesarios.'
            : "Couldn't complete that request. Check the bot's permissions and required intents.",
        )
        .catch(() => undefined);
  }
});
client.on(Events.MessageCreate, async (message) => {
  if (message.guildId && ghostPingMonitor.getSettings(message.guildId).enabled) {
    ghostPingMonitor.record({
      guildId: message.guildId,
      messageId: message.id,
      channelId: message.channelId,
      authorId: message.author.id,
      authorIsBot: message.author.bot,
      userIds: message.mentions.users.keys(),
      roleIds: message.mentions.roles.keys(),
      mentionEveryone: message.mentions.everyone,
    });
  }
  try {
    await handleDmMessage(message);
  } catch (error) {
    console.error('DM assistant error:', error);
  }
});

client.on(Events.MessageDelete, async (message) => {
  const guildId = message.guildId;
  if (!guildId || !ghostPingMonitor.getSettings(guildId).enabled) return;
  const snapshot = ghostPingMonitor.take(guildId, message.id);
  if (!snapshot) return;
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;

  try {
    const audit = await guild.fetchAuditLogs({ type: AuditLogEvent.MessageDelete, limit: 10 });
    const executorId = findMatchingDeleteExecutor(
      audit.entries.map((entry) => ({
        targetId: entry.targetId,
        executorId: entry.executorId,
        channelId: (entry.extra as { channel?: { id?: string } } | null)?.channel?.id ?? null,
        createdTimestamp: entry.createdTimestamp,
      })),
      snapshot.authorId,
      snapshot.channelId,
    );
    if (executorId) {
      const moderator = await guild.members.fetch(executorId).catch(() => null);
      if (
        moderator?.permissions.has(PermissionFlagsBits.ManageMessages) ||
        moderator?.permissions.has(PermissionFlagsBits.Administrator)
      ) {
        return;
      }
    }
  } catch (error) {
    console.warn('Ghost Ping moderator attribution unavailable for guild ' + guildId, error);
  }

  const key = guildId + ':' + snapshot.channelId;
  const batch = ghostPingAlertBatches.get(key);
  if (batch) {
    batch.snapshots.push(snapshot);
    return;
  }

  const snapshots = [snapshot];
  const timer = setTimeout(async () => {
    ghostPingAlertBatches.delete(key);
    const settings = ghostPingMonitor.getSettings(guildId);
    if (!settings.enabled || !settings.logChannelId) return;
    const logChannel = await guild.channels.fetch(settings.logChannelId).catch(() => null);
    if (!logChannel?.isTextBased() || !('send' in logChannel)) return;

    const items = snapshots
      .slice(0, 5)
      .map(
        (item) =>
          'Message `' +
          item.messageId +
          '` · author `' +
          item.authorId +
          '` · users ' +
          (item.userIds.map((id) => '`' + id + '`').join(', ') || '—') +
          ' · roles ' +
          (item.roleIds.map((id) => '`' + id + '`').join(', ') || '—') +
          (item.mentionEveryone ? ' · @everyone/@here' : ''),
      );
    const omitted =
      snapshots.length > 5 ? '\n… +' + (snapshots.length - 5) + ' more deleted message(s).' : '';
    const embed = new EmbedBuilder()
      .setColor(0xe67e22)
      .setTitle(
        snapshots.length > 1 ? 'Hexguard · Possible Ghost Pings' : 'Hexguard · Possible Ghost Ping',
      )
      .setDescription(
        snapshots.length +
          ' message(s) with mention metadata were deleted within the 2-minute observation window. This is an indicative signal, not proof of malicious intent.' +
          '\nChannel: <#' +
          snapshots[0].channelId +
          '>\n' +
          items.join('\n') +
          omitted,
      )
      .setTimestamp();
    await logChannel
      .send({ embeds: [embed], allowedMentions: { parse: [] } })
      .catch((error) =>
        console.warn('Ghost Ping alert delivery failed for guild ' + guildId, error),
      );
  }, 2_000);
  timer.unref();
  ghostPingAlertBatches.set(key, { snapshots, timer });
});
setInterval(() => {
  const now = Date.now();
  for (const [id, s] of dmSessions) if (now - s.createdAt > DM_SESSION_TTL) dmSessions.delete(id);
  for (const [id, s] of dmUndoPlans) if (now - s.createdAt > DM_SESSION_TTL) dmUndoPlans.delete(id);
}, 60_000).unref();
startDashboardServer(client);
const unprotectedNotices = new Map<string, number>();
onAntiNukeUnprotected((guildId) => {
  console.error('Anti-nuke is OFF for guild ' + guildId + ': its settings cannot be loaded.');
  if (Date.now() - (unprotectedNotices.get(guildId) ?? 0) < 60 * 60_000) return;
  unprotectedNotices.set(guildId, Date.now());
  const guild = client.guilds.cache.get(guildId);
  const channel = guild?.channels.cache.find((c) => c.name === 'hex-logs');
  if (!guild || !channel?.isTextBased()) return;
  void channel
    .send({
      content: guild.preferredLocale.toLowerCase().startsWith('es')
        ? '⚠️ Hexguard no puede leer su configuración ahora mismo. Si usas Anti-nuke, está desactivado hasta que vuelva el almacenamiento.'
        : '⚠️ Hexguard cannot read its settings right now. If you use Anti-nuke, it is off until storage is back.',
      allowedMentions: { parse: [] },
    })
    .catch(() => undefined);
});
registerRaidProtection(client);
registerBanEvasion(client);
registerMessageFloodProtection(client);
registerBotScreening(client);
registerHardening(client);
registerHardening2(client);
client.on(Events.GuildDelete, (guild) => {
  // Discord also emits GuildDelete for outages: only a real removal is unavailable=false.
  if (guild.available === false) return;
  void markGuildDeparture(guild.id).catch((error) => {
    console.error('Could not schedule data purge for departed server ' + guild.id + ':', error);
  });
});
client.on(Events.GuildCreate, (guild) => {
  void clearGuildDeparture(guild.id).catch(() => undefined);
});
void loginWithOptionalContent(client, token).catch((error) => {
  console.error('Discord login failed:', error);
  process.exit(1);
});
