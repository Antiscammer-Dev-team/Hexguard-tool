import {
  AutoModerationActionType,
  AutoModerationRuleEventType,
  AutoModerationRuleTriggerType,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type Guild,
} from 'discord.js';
import { getRaidSettings } from './raid-store.js';
import { recordDashboardChange } from './dashboard-api.js';
import { replyError } from './reply.js';

export const RAID_AUTOMOD_REGEX_PATTERNS = [
  '(?:https?://)?(?:www\\.)?discord\\.gg/[A-Za-z0-9-]+',
  '(?:https?://)?(?:www\\.)?discord\\.com/invite/[A-Za-z0-9-]+',
  '(?:https?://)?(?:www\\.)?discordapp\\.com/invite/[A-Za-z0-9-]+',
  '(?:https?://)?(?:www\\.)?(?:discordgift|discord-nitro|nitro-gift|steamcommunity\\.com\\.gift)[^\\s]*',
] as const;

export function isRaidAutoModContentMatch(content: string, allowList: string[] = []): boolean {
  for (const pattern of RAID_AUTOMOD_REGEX_PATTERNS.slice(0, 3)) {
    const match = content.match(new RegExp(pattern, 'i'));
    if (!match) continue;
    const code = match[0].split('/').filter(Boolean).at(-1)?.toLowerCase();
    if (code && allowList.some((item) => item.toLowerCase() === code)) continue;
    return true;
  }

  return RAID_AUTOMOD_REGEX_PATTERNS.slice(3).some((pattern) =>
    new RegExp(pattern, 'i').test(content),
  );
}

const RULES = [
  { name: 'Hexguard · Mention spam', triggerType: AutoModerationRuleTriggerType.MentionSpam },
  { name: 'Hexguard · Message spam', triggerType: AutoModerationRuleTriggerType.Spam },
  { name: 'Hexguard · Invite links', triggerType: AutoModerationRuleTriggerType.Keyword },
] as const;

export function buildRaidAutoModActions(channelId: string | null) {
  const actions = [
    {
      type: AutoModerationActionType.BlockMessage,
      metadata: {
        customMessage: 'Hexguard: this message was blocked by the server anti-raid policy.',
      },
    },
  ];
  if (channelId)
    actions.push({
      type: AutoModerationActionType.SendAlertMessage,
      metadata: { channel: channelId },
    } as unknown as (typeof actions)[number]);
  return actions;
}

export async function ownInviteCodes(guild: Guild): Promise<string[]> {
  const codes = new Set<string>();
  if (guild.vanityURLCode) codes.add(guild.vanityURLCode);
  try {
    for (const invite of (await guild.invites.fetch()).values()) codes.add(invite.code);
  } catch {
    /* Manage Server may be unavailable; vanity remains allow-listed. */
  }
  return [...codes].slice(0, 100);
}

export async function applyRaidAutoMod(guild: Guild, actorId: string) {
  const settings = await getRaidSettings(guild.id);
  const bot = guild.members.me ?? (await guild.members.fetchMe());
  if (!bot.permissions.has(PermissionFlagsBits.ManageGuild))
    throw new Error('Hexguard needs Manage Server to manage AutoMod rules.');

  const existing = await guild.autoModerationRules.fetch();
  const actions = buildRaidAutoModActions(settings.logChannelId ?? guild.systemChannelId);
  const inviteCodes = await ownInviteCodes(guild);
  if (!settings.mentionRaidProtectionEnabled) {
    const mentionRule = existing.find((rule) => rule.name === RULES[0].name);
    if (mentionRule) await mentionRule.delete('Disable Hexguard mention raid protection');
  }

  const options = [
    ...(settings.mentionRaidProtectionEnabled
      ? [
          {
            name: RULES[0].name,
            eventType: AutoModerationRuleEventType.MessageSend,
            triggerType: RULES[0].triggerType,
            triggerMetadata: { mentionTotalLimit: settings.mentionTotalLimit },
            actions,
            enabled: true,
          },
        ]
      : []),
    {
      name: RULES[1].name,
      eventType: AutoModerationRuleEventType.MessageSend,
      triggerType: RULES[1].triggerType,
      triggerMetadata: {},
      actions,
      enabled: true,
    },
    {
      name: RULES[2].name,
      eventType: AutoModerationRuleEventType.MessageSend,
      triggerType: RULES[2].triggerType,
      triggerMetadata: {
        regexPatterns: [...RAID_AUTOMOD_REGEX_PATTERNS],
        allowList: inviteCodes,
      },
      actions,
      enabled: true,
    },
  ];

  const ids: string[] = [];
  for (const option of options) {
    const current = existing.find((rule) => rule.name === option.name);
    const rule = current
      ? await current.edit({ ...option, reason: 'Hexguard anti-raid configuration by ' + actorId })
      : await guild.autoModerationRules.create({
          ...option,
          reason: 'Hexguard anti-raid configuration by ' + actorId,
        });
    ids.push(rule.id);
  }

  await recordDashboardChange(
    guild.id,
    { id: actorId, username: 'Discord moderator' },
    'raid.automod.applied',
    'Hexguard anti-raid AutoMod rules applied',
    { ruleCount: ids.length, allowListedInviteCodes: inviteCodes.length },
  );
  return { ids, inviteCodes };
}

export async function removeRaidAutoMod(guild: Guild, actorId: string) {
  const existing = await guild.autoModerationRules.fetch();
  const managed = [...existing.values()].filter((rule) =>
    RULES.some((entry) => entry.name === rule.name),
  );
  for (const rule of managed)
    await rule.delete('Remove Hexguard anti-raid AutoMod rules by ' + actorId);

  await recordDashboardChange(
    guild.id,
    { id: actorId, username: 'Discord moderator' },
    'raid.automod.removed',
    'Hexguard anti-raid AutoMod rules removed',
    { removed: managed.length },
  );
  return managed.length;
}

export async function handleRaidAutoModCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'raid') return false;
  const sub = i.options.getSubcommand();
  if (sub !== 'automod-on' && sub !== 'automod-off') return false;
  if (!i.guild) {
    await replyError(i, {
      en: 'This command requires a server.',
      es: 'Este comando requiere un servidor.',
    });
    return true;
  }
  if (!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await replyError(i, {
      en: 'Manage Server is required.',
      es: 'Necesitas el permiso Gestionar servidor.',
    });
    return true;
  }

  try {
    if (sub === 'automod-on') {
      const result = await applyRaidAutoMod(i.guild, i.user.id);
      await i.editReply(
        'Native anti-raid AutoMod enabled: ' +
          result.ids.length +
          ' rules updated or created. ' +
          result.inviteCodes.length +
          ' own invite code(s) allow-listed.',
      );
    } else {
      const removed = await removeRaidAutoMod(i.guild, i.user.id);
      await i.editReply('Removed ' + removed + ' Hexguard-managed anti-raid AutoMod rule(s).');
    }
  } catch (error) {
    await i.editReply(
      'AutoMod operation failed: ' +
        (error instanceof Error ? error.message : 'Unexpected error') +
        '. Check Discord rule state before retrying.',
    );
  }
  return true;
}
