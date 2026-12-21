import { EmbedBuilder, PermissionFlagsBits, type Guild } from 'discord.js';
import { emoji } from './emojis.js';
import type { PanicPolicy, ThreatType } from './panic-tiers.js';
import { getActiveRaidLockdown } from './raid-store.js';
import { postRaidLog } from './raid-runtime.js';

const MAX_ADMIN_DMS = 5;
const COLORS = { S1: 0xc0392b, S2: 0xe74c3c, S3: 0xe67e22, S4: 0xf1c40f } as const;

export type PanicEvent = {
  threat: ThreatType;
  summary: string;
  caseNumber?: number;
};

/** What actually happened to the server lockdown, so the alert never announces one that did not run. */
export type PanicLockdownState = 'applied' | 'off' | 'failed';

function lockdownLine(policy: PanicPolicy, state: PanicLockdownState) {
  if (policy.lockdown === 'none') return 'none';
  if (state === 'off')
    return 'not applied (automatic lockdown is off for this server). Use `/lockdown on` to lock now, or turn on `auto_lockdown` in `/raid on`.';
  if (state === 'failed')
    return 'could not be applied (check that Hexguard can manage channels). Use `/lockdown on` to try again.';
  return (
    policy.lockdown +
    ', auto-reverts in ' +
    policy.revertMinutes +
    ' min (exact previous permissions)'
  );
}

/** Pure text builder, exported for tests. */
export function buildPanicActivationText(
  policy: PanicPolicy,
  event: PanicEvent,
  lockdown: PanicLockdownState,
) {
  const lines = [
    '**Level:** ' + policy.level + ' · ' + event.threat,
    '**What happened:** ' + event.summary,
    '**Automatic containment for this level (see the case for what was applied):** ' +
      policy.containment.join('; '),
    '**Lockdown:** ' + lockdownLine(policy, lockdown),
    '**Check now:** review the audit log, roles with dangerous permissions, newly added bots and webhooks.',
    '**Reports:** incident and case reports are posted in the server log channel as soon as containment finishes; panic follow-up in about ' +
      policy.analysisMinutes +
      ' min.',
    '**Can be restored:** deleted channels (with their permission overrides). **Cannot be restored:** deleted messages. **Not restored automatically:** roles (restoration not yet tested) and bans made by other users or bots.',
    '**Restore/undo:** only the server owner or a trusted admin can restore or undo.',
  ];
  if (event.caseNumber) lines.unshift('**Case:** #' + event.caseNumber);
  return lines.join('\n');
}

export function buildPanicReportText(
  policy: PanicPolicy,
  event: PanicEvent,
  lockdown: { active: boolean; expiresAt?: string; channels?: number },
) {
  const channelCount = lockdown.channels ?? 0;
  return [
    '**Level:** ' +
      policy.level +
      ' · ' +
      event.threat +
      (event.caseNumber ? ' · case #' + event.caseNumber : ''),
    '**Summary:** ' + event.summary,
    '**Containment for this level:** ' + policy.containment.join('; '),
    '**Lockdown:** ' +
      (lockdown.active
        ? 'active in ' +
          channelCount +
          (channelCount === 1 ? ' channel' : ' channels') +
          ' until ' +
          (lockdown.expiresAt ?? '?')
        : 'not active'),
    '**Next steps:** review the incident report in this channel or the dashboard; run a restore or undo if needed; use `/lockdown off` to lift the lockdown early.',
  ].join('\n');
}

async function adminRecipients(guild: Guild) {
  const ids = new Set<string>([guild.ownerId]);
  try {
    // Members come from the admin roles, not from a sample of the member list.
    if (guild.members.cache.size < guild.memberCount) await guild.members.fetch();
    const admins = new Map(
      [...guild.roles.cache.values()]
        .filter((role) => role.permissions.has(PermissionFlagsBits.Administrator))
        .flatMap((role) => [...role.members.values()])
        .map((member) => [member.id, member]),
    );
    for (const m of admins.values()) {
      if (ids.size >= MAX_ADMIN_DMS + 1) break;
      if (!m.user.bot) ids.add(m.id);
    }
  } catch {
    // Without the members list only the owner is notified.
  }
  return [...ids];
}

export async function notifyPanicActivation(
  guild: Guild,
  policy: PanicPolicy,
  event: PanicEvent,
  lockdown: PanicLockdownState,
) {
  const icon =
    event.threat === 'nuke'
      ? emoji('nuke')
      : event.threat === 'raid'
        ? emoji('raid')
        : emoji('siren');
  const title = 'Hexguard · Panic ' + policy.level + ' activated';
  const text = buildPanicActivationText(policy, event, lockdown);
  await postRaidLog(guild, title, icon + ' ' + text, COLORS[policy.level]);
  const embed = new EmbedBuilder()
    .setTitle(title + ' in ' + guild.name)
    .setDescription(icon + ' ' + text)
    .setColor(COLORS[policy.level]);
  for (const id of await adminRecipients(guild)) {
    const user = await guild.client.users.fetch(id).catch(() => null);
    await user?.send({ embeds: [embed] }).catch(() => undefined);
  }
}

const timers = new Map<string, NodeJS.Timeout>();

export function scheduleAnalysisReport(guild: Guild, policy: PanicPolicy, event: PanicEvent) {
  const key = guild.id + ':' + policy.level;
  const old = timers.get(key);
  if (old) clearTimeout(old);
  const timer = setTimeout(async () => {
    timers.delete(key);
    const record = await getActiveRaidLockdown(guild.id).catch(() => null);
    const text = buildPanicReportText(policy, event, {
      active: Boolean(record?.active),
      expiresAt: record?.expiresAt,
      channels: record?.overwrites.length,
    });
    await postRaidLog(
      guild,
      'Hexguard · Panic ' + policy.level + ' report',
      emoji('audit') + ' ' + text,
      COLORS[policy.level],
    );
    const owner = await guild.client.users.fetch(guild.ownerId).catch(() => null);
    await owner
      ?.send({
        embeds: [
          new EmbedBuilder()
            .setTitle('Panic ' + policy.level + ' report · ' + guild.name)
            .setDescription(text)
            .setColor(COLORS[policy.level]),
        ],
      })
      .catch(() => undefined);
  }, policy.analysisMinutes * 60_000);
  timer.unref();
  timers.set(key, timer);
}
