import {
  Events,
  PermissionFlagsBits,
  type Client,
  type Message,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import { MessageFloodMonitor } from './message-flood.js';
import { getRaidSettings } from './raid-store.js';
import { createAntiNukeCase, getAntiNukeSettings, updateAntiNukeCase } from './dashboard-api.js';
import {
  executeAntiNukeAction,
  isAntiNukeMemberTrusted,
  planAntiNukeAction,
} from './antinuke-actions.js';
import type { AntiNukeSettings } from './antinuke.js';
import type { RaidSettings } from './raid.js';
import { getAntiNukeTactic } from './tactics.js';
import { isRaidAutoModContentMatch, ownInviteCodes } from './raid-automod.js';
import { postRaidLog } from './raid-runtime.js';
import { StaleSettingsCache } from './stale-settings-cache.js';
import { runIncidentRollback } from './incident-rollback-runner.js';

const monitor = new MessageFloodMonitor();
const cooldowns = new Map<string, number>();
const webhookNotFoundAlerts = new Map<string, number>();
const inviteCodeCache = new Map<string, { codes: string[]; expiresAt: number }>();
const raidSettingsCache = new StaleSettingsCache<RaidSettings>(10_000, 60_000);
const antiNukeSettingsCache = new StaleSettingsCache<AntiNukeSettings>(10_000, 60_000);

export function shouldLogWebhookNotFound(webhookId: string, now = Date.now()): boolean {
  if ((webhookNotFoundAlerts.get(webhookId) ?? 0) > now) return false;
  webhookNotFoundAlerts.set(webhookId, now + 5 * 60_000);
  while (webhookNotFoundAlerts.size > 2_000)
    webhookNotFoundAlerts.delete(webhookNotFoundAlerts.keys().next().value!);
  return true;
}

async function allowedInviteCodes(message: Message): Promise<string[]> {
  const guild = message.guild!;
  const cached = inviteCodeCache.get(guild.id);
  if (cached && cached.expiresAt > Date.now()) return cached.codes;
  const codes = await ownInviteCodes(guild).catch(() => []);
  inviteCodeCache.set(guild.id, { codes, expiresAt: Date.now() + 5 * 60_000 });
  return codes;
}

async function deleteBurstMessages(
  message: Message,
  refs: Array<{ id: string; channelId: string }>,
): Promise<{ deleted: number; missingPermission: boolean }> {
  const grouped = new Map<string, string[]>();
  for (const ref of refs)
    grouped.set(ref.channelId, [...(grouped.get(ref.channelId) ?? []), ref.id]);

  let deleted = 0;
  let missingPermission = false;
  for (const [channelId, ids] of grouped) {
    const fetchedChannel =
      channelId === message.channelId
        ? message.channel
        : await message.client.channels.fetch(channelId).catch(() => null);
    if (!fetchedChannel || !('messages' in fetchedChannel) || !('bulkDelete' in fetchedChannel))
      continue;

    const channel = fetchedChannel as TextChannel | ThreadChannel;
    const bot = message.guild?.members.me;
    if (!bot || !channel.permissionsFor(bot)?.has(PermissionFlagsBits.ManageMessages)) {
      missingPermission = true;
      continue;
    }

    const fetched = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    if (!fetched) continue;
    const targets = fetched.filter((entry) => ids.includes(entry.id));
    if (!targets.size) continue;

    try {
      await channel.bulkDelete(targets, true);
      deleted += targets.size;
    } catch {
      for (const entry of targets.values()) {
        if (
          await entry
            .delete()
            .then(() => true)
            .catch(() => false)
        )
          deleted++;
      }
    }
  }

  return { deleted, missingPermission };
}

async function antiNukeBotResponse(
  message: Message,
  member: NonNullable<Message['member']>,
  settings: AntiNukeSettings,
): Promise<string> {
  if (!settings.enabled) return 'Anti-nuke monitoring disabled';

  const actionSettings = {
    actionsEnabled: settings.actionsEnabled,
    dryRun: settings.dryRun,
    responseAction: settings.responseAction === 'none' ? 'kick' : settings.responseAction,
    quarantineRoleId: settings.quarantineRoleId,
    timeoutMinutes: settings.timeoutMinutes,
    trustedRoleIds: settings.trustedRoleIds,
  };
  const plan = planAntiNukeAction(actionSettings, member, message.guild!);
  const caseRecord = await createAntiNukeCase({
    guildId: message.guildId!,
    executorId: member.id,
    targetId: member.id,
    eventKind: 'bot-add',
    tactic: getAntiNukeTactic('bot-add'),
    eventCount: 1,
    threshold: 1,
    windowSeconds: 30,
    severity: 'S2',
    action: plan.action,
    actionStatus: plan.status === 'applied' ? 'pending' : plan.status,
    actionReason: plan.reason,
    dryRun: actionSettings.dryRun,
    undoData: null,
  });

  let result = plan;
  if (plan.status === 'applied') {
    if (!caseRecord) {
      result = {
        status: 'blocked',
        action: plan.action,
        reason:
          'Case storage is unavailable; automated action was blocked to preserve an audit trail.',
        reversible: false,
        undoData: null,
      };
    } else {
      result = await executeAntiNukeAction(
        actionSettings,
        member,
        message.guild!,
        'Hexguard Anti-nuke case #' + caseRecord.caseNumber + ': bot-authored message flood',
      );
      const joinedAt = member.joinedTimestamp ?? null;
      if (result.status === 'applied' && settings.rollbackMode !== 'off') {
        // Raid enforcement must also clean up what the bot created (e.g. channels) and restore
        // what it deleted, attributed strictly to this actor via the audit log.
        result = await runIncidentRollback(
          message.guild!,
          member.id,
          caseRecord,
          settings,
          result,
          { actorJoinedAt: joinedAt },
        );
      } else {
        await updateAntiNukeCase(
          caseRecord.id,
          {
            action_status: result.status,
            action_reason: result.reason,
            undo_data: result.undoData,
          },
          message.guild!.id,
        );
      }
    }
  }

  return result.status + ' · ' + result.action + ': ' + result.reason;
}

export function registerMessageFloodProtection(client: Client) {
  client.on(Events.MessageCreate, async (message: Message) => {
    const guild = message.guild;
    if (!guild || message.author.id === client.user?.id) return;

    try {
      const settings = await raidSettingsCache.get(guild.id, () => getRaidSettings(guild.id));
      if (!settings.messageFloodEnabled) return;

      const webhook = Boolean(message.webhookId);
      const anti = await antiNukeSettingsCache.get(guild.id, () => getAntiNukeSettings(guild.id));
      const member = webhook
        ? null
        : (message.member ?? (await guild.members.fetch(message.author.id).catch(() => null)));

      if (
        !webhook &&
        (message.author.id === guild.ownerId || anti.trustedUserIds.includes(message.author.id))
      )
        return;
      if (member && isAntiNukeMemberTrusted(member, guild.ownerId, anti.trustedRoleIds, true))
        return;

      const inviteCodes = await allowedInviteCodes(message);
      const detection = monitor.record(
        {
          guildId: guild.id,
          authorId: message.webhookId ?? message.author.id,
          messageId: message.id,
          channelId: message.channelId,
          content: message.content,
          isWebhook: webhook,
          isBot: message.author.bot,
          mentionEveryone: message.mentions.everyone,
          automodAbuse: !webhook && isRaidAutoModContentMatch(message.content, inviteCodes),
        },
        settings,
      );
      if (!detection) return;

      const key = guild.id + ':' + detection.authorId;
      const withinCooldown = (cooldowns.get(key) ?? 0) > Date.now();
      let deleted = 0;
      let missingManageMessages = false;
      let action = webhook ? 'alert_only' : 'messages_deleted';

      if (!withinCooldown) {
        if (webhook && settings.webhookSpamAction === 'delete-webhook' && message.webhookId) {
          try {
            const hooks = await guild.fetchWebhooks();
            const hook = hooks.get(message.webhookId);
            if (hook) {
              await hook.delete('Hexguard detected webhook spam');
              action = 'webhook_deleted';
            } else {
              action = 'webhook_not_found';
            }
          } catch {
            action = 'webhook_delete_failed_permissions_or_api';
          }
        }

        if (!webhook || settings.webhookSpamAction !== 'alert_only') {
          const deletion = await deleteBurstMessages(message, detection.messageRefs);
          deleted = deletion.deleted;
          missingManageMessages = deletion.missingPermission;
        }
        if (missingManageMessages) action += '; missing Manage Messages';

        if (!webhook && message.author.bot && member) {
          action = await antiNukeBotResponse(message, member, anti);
          if (missingManageMessages) action += '; missing Manage Messages';
        } else if (
          !webhook &&
          !message.author.bot &&
          settings.timeoutMinutes > 0 &&
          member?.moderatable
        ) {
          try {
            await member.timeout(
              settings.timeoutMinutes * 60_000,
              'Hexguard message flood protection',
            );
            action += '; timeout_' + settings.timeoutMinutes + 'm';
          } catch {
            action += '; timeout_failed_permissions_or_api';
          }
        }

        cooldowns.set(key, Date.now() + 30_000);
        while (cooldowns.size > 2_000) cooldowns.delete(cooldowns.keys().next().value!);
      } else {
        action = 'cooldown';
      }

      if (action.includes('webhook_not_found') && message.webhookId) {
        if (!shouldLogWebhookNotFound(message.webhookId)) return;
      }

      await postRaidLog(
        guild,
        'Hexguard · ' + (webhook ? 'Webhook spam detected' : 'Message flood detected'),
        'Author: ' +
          (webhook ? 'webhook ' : '<@') +
          detection.authorId +
          (webhook ? '' : '>') +
          '\nDetection: ' +
          detection.kind +
          '\nMessages detected: ' +
          detection.count +
          '\nMessages deleted: ' +
          deleted +
          '\nResponse: ' +
          action,
      );
    } catch (error) {
      console.error('Message flood protection failed for ' + guild.id, error);
    }
  });
}
