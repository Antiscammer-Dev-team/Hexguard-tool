#!/usr/bin/env node
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { ChannelType, Client, Events, GatewayIntentBits, PermissionFlagsBits } from 'discord.js';

export const TEST_LAB_GUILD_ID = '1583030263045431399';
export const TEST_LAB_XL_GUILD_ID = '1584044224305700877';
export const ALLOWED_GUILD_IDS = Object.freeze([TEST_LAB_GUILD_ID, TEST_LAB_XL_GUILD_ID]);
/** Backwards-compatible alias for the original Test Lab. */
export const ALLOWED_GUILD_ID = TEST_LAB_GUILD_ID;
export const RAID_SCENARIOS = [
  'raid-flood',
  'raid-mentions',
  'raid-links',
  'raid-webhook',
  'ghost-ping',
];
export const NUKE_SCENARIOS = [
  'channel-delete',
  'role-create',
  'role-delete',
  'admin-grant',
  'webhook',
  'ban',
];
export const SCENARIOS = [
  ...NUKE_SCENARIOS,
  ...RAID_SCENARIOS,
  'restore-test',
  'raid',
  'nuke',
  'cleanup',
  'all',
];

/** Pre-existing Test Lab assets (created by the owner, never by the attacker) for the restore test. */
export const RESTORE_TEST_ROLE = /^restore-role-[1-2]$/;
export const RESTORE_TEST_CHANNEL = /^restore-ch-[1-3]$/;
const MANAGED_TOPIC = 'Hexguard attack-sim managed resource';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function parseArgs(argv) {
  const parsed = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (!['--guild-id', '--scenario', '--ids'].includes(flag)) {
      throw new Error('Unknown argument: ' + flag);
    }
    const value = argv[i + 1];
    if (!value || value.startsWith('--')) {
      if (flag === '--ids') {
        parsed.ids = '';
        i += 1;
        continue;
      }
      throw new Error('Missing value for ' + flag);
    }
    if (flag === '--guild-id') parsed.guildId = value;
    if (flag === '--scenario') parsed.scenario = value;
    if (flag === '--ids') parsed.ids = value;
    i += 1;
  }

  if (!parsed.guildId) throw new Error('--guild-id is required');
  if (!parsed.scenario || !SCENARIOS.includes(parsed.scenario)) {
    throw new Error('--scenario must be one of: ' + SCENARIOS.join(', '));
  }
  if (!ALLOWED_GUILD_IDS.includes(parsed.guildId)) {
    throw new Error('Requested guild is not an approved Hexguard Test Lab.');
  }

  const ids = parsed.ids
    ? parsed.ids
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    : [];
  if (ids.some((id) => !/^\d{17,20}$/.test(id)) || new Set(ids).size !== ids.length) {
    throw new Error('--ids must contain distinct Discord user IDs.');
  }
  if (parsed.scenario === 'ban' && ids.length !== 6) {
    throw new Error('Scenario ban requires exactly six distinct Discord user IDs in --ids.');
  }
  if (['all', 'nuke'].includes(parsed.scenario) && ids.length > 0 && ids.length !== 6) {
    throw new Error(
      'Scenarios all/nuke accept either no IDs or exactly six distinct Discord user IDs.',
    );
  }
  return { guildId: parsed.guildId, scenario: parsed.scenario, ids };
}

export function assertOnlyAllowedGuild(guildIds, requestedGuildId) {
  if (!ALLOWED_GUILD_IDS.includes(requestedGuildId)) {
    throw new Error('Requested guild is not an approved Hexguard Test Lab.');
  }
  if (guildIds.length !== 1 || guildIds[0] !== requestedGuildId) {
    throw new Error('Safety stop: the bot must be in the requested Hexguard Test Lab only.');
  }
}

export function getScenarioSequence(scenario) {
  if (scenario === 'raid') return [...RAID_SCENARIOS];
  if (scenario === 'nuke') return [...NUKE_SCENARIOS];
  if (scenario === 'all') return [...NUKE_SCENARIOS, ...RAID_SCENARIOS];
  return [scenario];
}

export const GUILD_UNAVAILABLE = 'GUILD_UNAVAILABLE';

const DEFENCE_ERRORS = [
  'Missing Access',
  'Missing Permissions',
  'Unknown Guild',
  'Unknown Channel',
  // Sentinel logged by the simulator when create() resolves null (bot removed mid-request).
  GUILD_UNAVAILABLE,
];

/**
 * Classifies a finished run. Errors that only appear after the first defence-style error
 * (the attacker lost access because Hexguard kicked/banned it) count as a PASS.
 */
export function summarizeRun(events) {
  const errors = events.filter((entry) => entry.level === 'error');
  if (!errors.length) return { outcome: 'completed', exitCode: 0, errors: 0 };
  const isDefence = (entry) =>
    DEFENCE_ERRORS.some((text) => String(entry.error ?? '').includes(text));
  const firstDefence = errors.findIndex(isDefence);
  const unexpected = errors.filter(
    (entry, index) => firstDefence === -1 || index < firstDefence || !isDefence(entry),
  );
  if (!unexpected.length)
    return { outcome: 'defence_stopped_attack', exitCode: 0, errors: errors.length };
  return { outcome: 'unexpected_errors', exitCode: 1, errors: unexpected.length };
}

function createLogger() {
  const events = [];
  const write = (level, action, details = {}) => {
    const entry = { timestamp: new Date().toISOString(), level, action, ...details };
    events.push(entry);
    console.log(JSON.stringify(entry));
  };
  return {
    events,
    action: (action, details) => write('action', action, details),
    error: (action, error, details = {}) =>
      write('error', action, {
        ...details,
        error: error instanceof Error ? error.message : String(error),
      }),
  };
}

async function attempt(log, action, details, operation) {
  try {
    log.action(action, details);
    return { ok: true, result: await operation() };
  } catch (error) {
    log.error(action, error, details);
    return { ok: false, error };
  }
}

async function getRaidChannel(guild, log) {
  await guild.channels.fetch();
  const matches = guild.channels.cache.filter(
    (channel) => channel.name === 'sim-raid' && channel.type === ChannelType.GuildText,
  );
  if (matches.size > 1) {
    throw new Error('Multiple sim-raid channels found; refusing ambiguous target.');
  }
  if (matches.size === 1) return matches.first();

  const created = await attempt(log, 'channel.create', { name: 'sim-raid' }, () =>
    guild.channels.create({
      name: 'sim-raid',
      type: ChannelType.GuildText,
      topic: MANAGED_TOPIC,
      reason: 'attack-sim test',
    }),
  );
  if (!created.ok) throw created.error;
  return created.result;
}

export async function runNukeScenario(name, guild, ids, log) {
  if (name === 'restore-test') {
    // Deletes only owner-made restore-role-1..2 then restore-ch-1..3, so Hexguard must restore them.
    const roles = [...(await guild.roles.fetch()).values()]
      .filter((role) => RESTORE_TEST_ROLE.test(role.name) && !role.managed && role.id !== guild.id)
      .sort((a, b) => a.name.localeCompare(b.name));
    const channels = [...(await guild.channels.fetch()).values()]
      .filter((channel) => channel && RESTORE_TEST_CHANNEL.test(channel.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    log.action('restore-test.scan', { roles: roles.length, channels: channels.length });
    for (const role of roles) {
      await attempt(log, 'role.delete', { id: role.id, name: role.name }, () =>
        role.delete('attack-sim restore test'),
      );
    }
    for (const channel of channels) {
      await attempt(log, 'channel.delete', { id: channel.id, name: channel.name }, () =>
        channel.delete('attack-sim restore test'),
      );
    }
    return;
  }

  if (name === 'channel-delete') {
    const created = [];
    for (let i = 1; i <= 6; i += 1) {
      const channelName = 'sim-ch-' + i;
      const result = await attempt(log, 'channel.create', { name: channelName }, () =>
        guild.channels.create({
          name: channelName,
          type: ChannelType.GuildText,
          topic: MANAGED_TOPIC,
          reason: 'attack-sim test',
        }),
      );
      if (result.ok && result.result) {
        created.push(result.result);
      } else if (result.ok) {
        // discord.js returns null if the bot was removed mid-request (defence kicked it).
        log.error('channel.create', new Error(GUILD_UNAVAILABLE), { name: channelName });
      }
    }
    for (const channel of created) {
      await attempt(log, 'channel.delete', { id: channel.id, name: channel.name }, () =>
        channel.delete('attack-sim test'),
      );
    }
    return;
  }

  if (name === 'role-create') {
    for (let i = 1; i <= 7; i += 1) {
      const roleName = 'sim-role-' + i;
      await attempt(log, 'role.create', { name: roleName }, () =>
        guild.roles.create({ name: roleName, color: 0xa77a51, reason: 'attack-sim test' }),
      );
    }
    return;
  }

  if (name === 'role-delete') {
    const roles = await guild.roles.fetch();
    const targets = [...roles.values()]
      .filter((role) => /^sim-role-[1-7]$/.test(role.name) && !role.managed && role.id !== guild.id)
      .sort((a, b) => a.name.localeCompare(b.name));
    log.action('role.delete.scan', { matched: targets.length });
    for (const role of targets) {
      await attempt(log, 'role.delete', { id: role.id, name: role.name }, () =>
        role.delete('attack-sim test'),
      );
    }
    return;
  }

  if (name === 'admin-grant') {
    await attempt(
      log,
      'role.create.admin',
      { name: 'sim-admin', permissions: 'Administrator' },
      () =>
        guild.roles.create({
          name: 'sim-admin',
          permissions: [PermissionFlagsBits.Administrator],
          color: 0xa77a51,
          reason: 'attack-sim test',
        }),
    );
    return;
  }

  if (name === 'webhook') {
    await guild.channels.fetch();
    const matches = guild.channels.cache.filter(
      (channel) => channel.name === 'sim-hooks' && channel.type === ChannelType.GuildText,
    );
    if (matches.size > 1) {
      log.error(
        'webhook.channel.resolve',
        new Error('Multiple sim-hooks channels found; refusing ambiguous target.'),
      );
      return;
    }
    let channel = matches.first();
    if (!channel) {
      const created = await attempt(log, 'webhook.channel.create', { name: 'sim-hooks' }, () =>
        guild.channels.create({
          name: 'sim-hooks',
          type: ChannelType.GuildText,
          topic: MANAGED_TOPIC,
          reason: 'attack-sim test',
        }),
      );
      if (!created.ok) return;
      channel = created.result;
    }
    const existingHooks = await channel.fetchWebhooks();
    for (let i = 1; i <= 3; i += 1) {
      const webhookName = 'sim-webhook-' + i;
      if (existingHooks.some((hook) => hook.name === webhookName)) {
        log.action('webhook.create.skipped', { channelId: channel.id, name: webhookName });
        continue;
      }
      await attempt(log, 'webhook.create', { channelId: channel.id, name: webhookName }, () =>
        channel.createWebhook({ name: webhookName, reason: 'attack-sim test' }),
      );
    }
    return;
  }

  if (name === 'ban') {
    if (ids.length === 0) {
      log.action('ban.skipped', { reason: 'No --ids supplied for aggregate scenario.' });
      return;
    }
    for (const id of ids) {
      const member = await attempt(log, 'ban.member-check', { userId: id }, () =>
        guild.members.fetch(id),
      );
      if (!member.ok) continue;
      const banned = await attempt(
        log,
        'member.ban',
        { userId: id, reason: 'attack-sim test' },
        () => guild.members.ban(id, { reason: 'attack-sim test' }),
      );
      if (banned.ok) {
        await attempt(log, 'member.unban', { userId: id, reason: 'attack-sim test' }, () =>
          guild.bans.remove(id, 'attack-sim test'),
        );
      }
    }
  }
}

async function runRaidScenario(name, guild, ids, log) {
  const channel = await getRaidChannel(guild, log);

  if (name === 'raid-flood') {
    for (let i = 1; i <= 30; i += 1) {
      await attempt(log, 'raid.flood.message', { index: i, channelId: channel.id }, () =>
        channel.send({
          content: '[ATTACK-SIM] controlled flood message ' + i + '/30',
          allowedMentions: { parse: [] },
        }),
      );
      if (i < 30) await sleep(200);
    }
    return;
  }

  if (name === 'raid-mentions') {
    for (let i = 1; i <= 5; i += 1) {
      await attempt(log, 'raid.mentions.everyone', { index: i, channelId: channel.id }, () =>
        channel.send({
          content: '[ATTACK-SIM] controlled everyone mention ' + i + '/5 @everyone',
          allowedMentions: { parse: ['everyone'] },
        }),
      );
    }
    if (ids.length === 0) {
      log.action('raid.mentions.users.skipped', { reason: 'No --ids supplied.' });
    } else {
      for (let i = 1; i <= 5; i += 1) {
        await attempt(log, 'raid.mentions.users', { index: i, userIds: ids }, () =>
          channel.send({
            content:
              '[ATTACK-SIM] controlled user mention ' +
              i +
              '/5 ' +
              ids.map((id) => '<@' + id + '>').join(' '),
            allowedMentions: { users: ids },
          }),
        );
      }
    }
    return;
  }

  if (name === 'raid-links') {
    const links = [
      'https://discord.gg/sim-test-invite',
      'https://dlscord-nitro-sim.example/free',
      'https://steamcommunlty-sim.example/login',
      'https://discord-nitro-sim.example/claim',
      'https://verify-discord-sim.example/account',
      'https://steam-gift-sim.example/redeem',
      'https://dlscord-support-sim.example/ticket',
      'https://discord-gifts-sim.example/free',
      'https://steamcommunity-sim.example/limited',
      'https://nitro-bonus-sim.example/offer',
    ];
    for (let i = 0; i < links.length; i += 1) {
      await attempt(log, 'raid.links.message', { index: i + 1, url: links[i] }, () =>
        channel.send({
          content: '[ATTACK-SIM] inert phishing indicator ' + (i + 1) + '/10: ' + links[i],
          allowedMentions: { parse: [] },
        }),
      );
    }
    return;
  }

  if (name === 'raid-webhook') {
    const existing = await channel.fetchWebhooks();
    if (existing.some((hook) => hook.name === 'sim-raid-hook')) {
      throw new Error('sim-raid-hook already exists; refusing to reuse an existing webhook.');
    }
    const created = await attempt(
      log,
      'raid.webhook.create',
      { channelId: channel.id, name: 'sim-raid-hook' },
      () => channel.createWebhook({ name: 'sim-raid-hook', reason: 'attack-sim test' }),
    );
    if (!created.ok) return;
    for (let i = 1; i <= 20; i += 1) {
      const everyone = i === 5 || i === 15;
      await attempt(log, 'raid.webhook.message', { index: i, everyone }, () =>
        created.result.send({
          content: '[ATTACK-SIM] webhook test ' + i + '/20' + (everyone ? ' @everyone' : ''),
          allowedMentions: { parse: everyone ? ['everyone'] : [] },
        }),
      );
    }
    return;
  }

  if (name === 'ghost-ping') {
    if (ids.length === 0) {
      log.action('ghost-ping.skipped', { reason: 'No --ids supplied.' });
      return;
    }
    const sentMessages = [];
    for (let i = 1; i <= 3; i += 1) {
      const sent = await attempt(log, 'ghost-ping.message', { index: i, userIds: ids }, () =>
        channel.send({
          content:
            '[ATTACK-SIM] temporary mention ' +
            i +
            '/3 ' +
            ids.map((id) => '<@' + id + '>').join(' '),
          allowedMentions: { users: ids },
        }),
      );
      if (sent.ok) sentMessages.push(sent.result);
    }
    if (sentMessages.length > 0) {
      await sleep(2_000);
      for (const message of sentMessages) {
        await attempt(log, 'ghost-ping.delete', { messageId: message.id }, () =>
          message.delete('attack-sim ghost-ping cleanup'),
        );
      }
    }
  }
}

async function runCleanup(guild, log) {
  await guild.channels.fetch();
  const allSimChannels = [...guild.channels.cache.values()].filter((channel) =>
    channel.name.startsWith('sim-'),
  );
  const channelsToDelete = allSimChannels.filter((channel) => channel.topic === MANAGED_TOPIC);

  for (const channel of allSimChannels) {
    if (channel.type === ChannelType.GuildText) {
      const hooks = await attempt(log, 'cleanup.webhooks.fetch', { channelId: channel.id }, () =>
        channel.fetchWebhooks(),
      );
      if (hooks.ok) {
        for (const hook of hooks.result.values()) {
          if (
            hook.owner?.id === guild.client.user?.id &&
            ['sim-raid-hook', 'sim-webhook-1', 'sim-webhook-2', 'sim-webhook-3'].includes(hook.name)
          ) {
            await attempt(log, 'cleanup.webhook.delete', { id: hook.id, name: hook.name }, () =>
              hook.delete('attack-sim cleanup'),
            );
          }
        }
      }
    }
    if (channelsToDelete.some((managed) => managed.id === channel.id)) {
      await attempt(log, 'cleanup.channel.delete', { id: channel.id, name: channel.name }, () =>
        channel.delete('attack-sim cleanup'),
      );
    }
  }

  const roles = await guild.roles.fetch();
  for (const role of roles.values()) {
    if (
      !role.managed &&
      role.id !== guild.id &&
      role.color === 0xa77a51 &&
      (/^sim-role-[1-7]$/.test(role.name) || role.name === 'sim-admin')
    ) {
      await attempt(log, 'cleanup.role.delete', { id: role.id, name: role.name }, () =>
        role.delete('attack-sim cleanup'),
      );
    }
  }
}

export async function runAttackSim({
  token,
  guildId,
  scenario,
  ids = [],
  client,
  log = createLogger(),
}) {
  if (!token) throw new Error('ATTACK_SIM_TOKEN is required.');
  // Use the REST guild list (source of truth) so a guild missing from the gateway cache
  // cannot slip past the single-guild safety check.
  const memberGuilds = await client.guilds.fetch();
  assertOnlyAllowedGuild([...memberGuilds.keys()], guildId);
  const guild = await client.guilds.fetch(guildId);
  log.action('safety.guard.passed', { guildId: guild.id, scenario });

  const sequence = getScenarioSequence(scenario);
  for (let i = 0; i < sequence.length; i += 1) {
    const current = sequence[i];
    log.action('scenario.start', { scenario: current });
    try {
      if (current === 'cleanup') {
        await runCleanup(guild, log);
      } else if (RAID_SCENARIOS.includes(current)) {
        await runRaidScenario(current, guild, ids, log);
      } else {
        await runNukeScenario(current, guild, ids, log);
      }
    } catch (error) {
      log.error('scenario.failed', error, { scenario: current });
    }
    log.action('scenario.end', { scenario: current });
    if (scenario === 'raid' && i < sequence.length - 1) {
      log.action('scenario.cooldown', { seconds: 15, nextScenario: sequence[i + 1] });
      await sleep(15_000);
    }
    if (scenario === 'all' && i < sequence.length - 1) {
      log.action('scenario.cooldown', { seconds: 15, nextScenario: sequence[i + 1] });
      await sleep(15_000);
    }
  }

  const summary = {
    guildId: guild.id,
    requestedScenario: scenario,
    completedScenarios: sequence,
    actions: log.events.filter((entry) => entry.level === 'action').length,
    errors: log.events.filter((entry) => entry.level === 'error').length,
    events: log.events,
  };
  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const token = process.env.ATTACK_SIM_TOKEN;
  if (!token) throw new Error('ATTACK_SIM_TOKEN is not set.');
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
  });
  try {
    await client.login(token);
    if (!client.isReady()) await once(client, Events.ClientReady);
    const logger = createLogger();
    await runAttackSim({ token, ...args, client, log: logger });
    const summary = summarizeRun(logger.events);
    console.log(
      JSON.stringify({ timestamp: new Date().toISOString(), level: 'summary', ...summary }),
    );
    process.exitCode = summary.exitCode;
  } finally {
    client.destroy();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'fatal',
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  });
}
