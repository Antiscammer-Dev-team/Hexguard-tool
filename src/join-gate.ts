import { isJoinGateForcedStrict } from './guild-modes.js';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  Events,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ModalSubmitInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
  type TextChannel,
} from 'discord.js';
import { recordDashboardChange } from './dashboard-api.js';
import { buttonEmoji } from './emojis.js';
import { replyError, replyOk } from './reply.js';

type Settings = {
  guild_id: string;
  enabled: boolean;
  pending_role_id: string;
  verification_channel_id: string;
  timeout_minutes: number;
  kick_on_timeout: boolean;
  risk_only?: boolean;
  risk_threshold?: number;
  modal_challenge?: boolean;
  updated_by: string;
};
type Pending = {
  guild_id: string;
  user_id: string;
  pending_since: string;
  alerted_at: string | null;
};

export const JOIN_GATE_PENDING_RETENTION_DAYS = 7;
export const JOIN_GATE_DEFAULT_RISK_THRESHOLD = 3;
export const JOIN_GATE_MAX_CHALLENGE_FAILS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Risk points for a join, computed in memory and never stored:
 * account < 1 day = 3, < 7 days = 2, < 30 days = 1; default avatar = 1; join burst = 2.
 */
export function joinRiskScore(input: {
  accountCreatedAt: number;
  hasCustomAvatar: boolean;
  recentJoins: number;
  now?: number;
}) {
  const age = (input.now ?? Date.now()) - input.accountCreatedAt;
  let score = 0;
  if (age < DAY_MS) score += 3;
  else if (age < 7 * DAY_MS) score += 2;
  else if (age < 30 * DAY_MS) score += 1;
  if (!input.hasCustomAvatar) score += 1;
  if (input.recentJoins >= JOIN_BURST_COUNT) score += 2;
  return score;
}

export function shouldGateJoin(
  settings: Pick<Settings, 'risk_only' | 'risk_threshold'>,
  score: number,
) {
  if (!settings.risk_only) return true;
  return score >= (settings.risk_threshold ?? JOIN_GATE_DEFAULT_RISK_THRESHOLD);
}

/** In-memory join counter per guild (IDs are not kept, only timestamps). */
export const JOIN_BURST_COUNT = 5;
export const JOIN_BURST_WINDOW_MS = 60_000;
const joinTimes = new Map<string, number[]>();
export function recordJoin(guildId: string, now = Date.now()) {
  const list = (joinTimes.get(guildId) ?? []).filter((t) => now - t < JOIN_BURST_WINDOW_MS);
  list.push(now);
  joinTimes.set(guildId, list);
  return list.length;
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const WORDS_ES = [
  'cero',
  'uno',
  'dos',
  'tres',
  'cuatro',
  'cinco',
  'seis',
  'siete',
  'ocho',
  'nueve',
];
/** A tiny sum written in words, so copy-paste scripts can't just read a number. */
export function makeChallenge(random = Math.random) {
  const a = 1 + Math.floor(random() * 9);
  const b = 1 + Math.floor(random() * 9);
  return {
    en: 'What is ' + WORDS[a] + ' plus ' + WORDS[b] + '?',
    es: '¿Cuánto es ' + WORDS_ES[a] + ' más ' + WORDS_ES[b] + '?',
    answer: String(a + b),
  };
}
export function isChallengeAnswerCorrect(expected: string, given: string) {
  return given.trim().replace(/\s+/g, '') === expected;
}
/** Expected answers live only in memory for 10 minutes, keyed by server and member. */
const challenges = new Map<string, { answer: string; fails: number; expiresAt: number }>();

export function shouldKickOnJoinGateTimeout(settings: Pick<Settings, 'kick_on_timeout'>) {
  return settings.kick_on_timeout === true;
}

export function shouldRemovePendingRole(memberHasPendingRole: boolean) {
  return memberHasPendingRole;
}

export function isPendingRoleBelowBot(botHighestPosition: number, pendingRolePosition: number) {
  return botHighestPosition > pendingRolePosition;
}

export function canPendingViewVerificationChannel(canViewChannel: boolean) {
  return canViewChannel;
}

export function getJoinGatePendingCutoff(now = new Date()) {
  return new Date(
    now.getTime() - JOIN_GATE_PENDING_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
}

export async function purgeExpiredJoinGatePending(now = new Date()) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  await db(
    'join_gate_pending?pending_since=lt.' + encodeURIComponent(getJoinGatePendingCutoff(now)),
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
  );
}

async function db(path: string, init: RequestInit = {}) {
  const base = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || !key) {
    throw new Error('Supabase service-role configuration is required for Join Gate.');
  }
  const response = await fetch(base.replace(/\/$/, '') + '/rest/v1/' + path, {
    signal: AbortSignal.timeout(10_000),
    ...init,
    headers: {
      apikey: key,
      Authorization: 'Bearer ' + key,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  if (!response.ok) {
    throw new Error(
      'Join Gate storage failed (' +
        response.status +
        '): ' +
        (await response.text()).slice(0, 300),
    );
  }
  const body = await response.text();
  return body ? JSON.parse(body) : null;
}

async function getSettings(guildId: string): Promise<Settings | null> {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const rows = (await db(
    'join_gate_settings?guild_id=eq.' + encodeURIComponent(guildId) + '&select=*',
  )) as Settings[];
  return rows[0] ?? null;
}

/** For events: storage trouble must not open the gate, so the last settings read are used. */
const lastSettings = new Map<string, Settings | null>();
async function getSettingsOrLast(guildId: string) {
  try {
    const settings = await getSettings(guildId);
    lastSettings.set(guildId, settings);
    return settings;
  } catch (error) {
    if (!lastSettings.has(guildId)) throw error;
    console.error('Join Gate settings could not be read; using the last known ones:', error);
    return lastSettings.get(guildId) ?? null;
  }
}

async function saveSettings(settings: Settings) {
  await db('join_gate_settings?on_conflict=guild_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ ...settings, updated_at: new Date().toISOString() }),
  });
}

async function addPending(guildId: string, userId: string) {
  await db('join_gate_pending?on_conflict=guild_id,user_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      guild_id: guildId,
      user_id: userId,
      pending_since: new Date().toISOString(),
      alerted_at: null,
    }),
  });
}

export async function removePending(guildId: string, userId: string) {
  await db(
    'join_gate_pending?guild_id=eq.' +
      encodeURIComponent(guildId) +
      '&user_id=eq.' +
      encodeURIComponent(userId),
    { method: 'DELETE', headers: { Prefer: 'return=minimal' } },
  );
}

function verificationRow(guildId: string) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('joingate:verify:' + guildId)
      .setLabel('Verify / Verificar')
      .setEmoji(buttonEmoji('verified'))
      .setStyle(ButtonStyle.Success),
  );
}

function isTextChannel(channel: unknown): channel is TextChannel {
  return (
    !!channel && typeof channel === 'object' && 'send' in channel && 'permissionsFor' in channel
  );
}

async function alertTimeout(member: GuildMember, settings: Settings) {
  const channel = await member.guild.channels
    .fetch(settings.verification_channel_id)
    .catch(() => null);
  if (isTextChannel(channel)) {
    await channel
      .send({
        content:
          'Join Gate: <@' +
          member.id +
          '> has not completed verification. ' +
          (settings.kick_on_timeout
            ? 'The configured opt-in kick action was attempted.'
            : 'No automatic kick was taken; moderator review is required.'),
        allowedMentions: { users: [member.id] },
      })
      .catch(() => undefined);
  }
}

async function processTimeouts(client: Client) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  const settingsRows = (await db('join_gate_settings?enabled=eq.true&select=*')) as Settings[];
  for (const settings of settingsRows) {
    const cutoff = new Date(Date.now() - settings.timeout_minutes * 60_000).toISOString();
    const pending = (await db(
      'join_gate_pending?guild_id=eq.' +
        encodeURIComponent(settings.guild_id) +
        '&pending_since=lte.' +
        encodeURIComponent(cutoff) +
        '&alerted_at=is.null&select=*',
    )) as Pending[];
    const guild = client.guilds.cache.get(settings.guild_id);
    if (!guild) continue;
    for (const entry of pending) {
      const member = await guild.members.fetch(entry.user_id).catch(() => null);
      if (!member) {
        await removePending(settings.guild_id, entry.user_id).catch(() => undefined);
        continue;
      }
      if (!member.roles.cache.has(settings.pending_role_id)) {
        // Already verified (or let in by a moderator).
        await removePending(settings.guild_id, entry.user_id).catch(() => undefined);
        continue;
      }
      await alertTimeout(member, settings);
      if (shouldKickOnJoinGateTimeout(settings) && member.id !== guild.ownerId) {
        const bot = guild.members.me ?? (await guild.members.fetchMe());
        if (bot.permissions.has(PermissionFlagsBits.KickMembers) && member.kickable) {
          await member
            .kick('Join Gate verification timeout (explicit opt-in)')
            .catch(() => undefined);
        }
      }
      await db(
        'join_gate_pending?guild_id=eq.' +
          encodeURIComponent(settings.guild_id) +
          '&user_id=eq.' +
          encodeURIComponent(entry.user_id),
        {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ alerted_at: new Date().toISOString() }),
        },
      ).catch((error) => console.error('Join Gate timeout record failed:', error));
    }
  }
}

export function registerJoinGate(client: Client) {
  client.on(Events.GuildMemberAdd, async (member) => {
    if (member.user.bot) return;
    try {
      const settings = await getSettingsOrLast(member.guild.id);
      if (!settings?.enabled) return;
      const recentJoins = recordJoin(member.guild.id);
      const score = joinRiskScore({
        accountCreatedAt: member.user.createdTimestamp,
        hasCustomAvatar: member.user.avatar !== null,
        recentJoins,
      });
      if (!isJoinGateForcedStrict(member.guild.id) && !shouldGateJoin(settings, score)) return;
      const role = await member.guild.roles.fetch(settings.pending_role_id).catch(() => null);
      const channel = await member.guild.channels
        .fetch(settings.verification_channel_id)
        .catch(() => null);
      if (!role || !isTextChannel(channel)) return;
      const bot = member.guild.members.me ?? (await member.guild.members.fetchMe());
      if (
        !bot.permissions.has(PermissionFlagsBits.ManageRoles) ||
        !isPendingRoleBelowBot(bot.roles.highest.position, role.position)
      ) {
        console.error(
          'Join Gate cannot assign the configured Pending role in guild ' + member.guild.id,
        );
        return;
      }
      await member.roles.add(role, 'Join Gate: member awaiting button verification');
      // Without the row only the timeout is lost; the member still needs the button to get in.
      await addPending(member.guild.id, member.id).catch((error) =>
        console.error('Join Gate pending member could not be saved:', error),
      );
      await channel.send({
        content:
          '<@' +
          member.id +
          '> welcome! Press the button below to verify. / ¡Bienvenido! Pulsa el botón para verificarte.',
        components: [verificationRow(member.guild.id)],
        allowedMentions: { users: [member.id] },
      });
    } catch (error) {
      console.error('Join Gate member onboarding failed:', error);
    }
  });
  client.on(Events.GuildMemberRemove, async (member) => {
    await removePending(member.guild.id, member.id).catch((error) =>
      console.error('Join Gate departed-member cleanup failed:', error),
    );
  });
  client.once(Events.ClientReady, () => {
    const sweep = async () => {
      const now = Date.now();
      for (const [key, value] of challenges) if (value.expiresAt < now) challenges.delete(key);
      await purgeExpiredJoinGatePending().catch((error) =>
        console.error('Join Gate retention cleanup failed:', error),
      );
      await processTimeouts(client).catch((error) =>
        console.error('Join Gate timeout sweep failed:', error),
      );
    };
    void sweep();
    setInterval(() => void sweep(), 60_000).unref();
  });
}

export async function handleJoinGateButton(i: ButtonInteraction) {
  if (!i.guild || !i.customId.startsWith('joingate:verify:')) return;
  const settings = await getSettingsOrLast(i.guild.id);
  if (!settings?.enabled || settings.guild_id !== i.guild.id) {
    await i.reply({
      content: 'Verification is currently unavailable.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const member = await i.guild.members.fetch(i.user.id).catch(() => null);
  if (!member) {
    await i.reply({
      content: 'You are no longer a member of this server.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (!member.roles.cache.has(settings.pending_role_id)) {
    await i.reply({
      content: 'You are already verified or do not have the Pending role.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  if (settings.modal_challenge) {
    const key = i.guild.id + ':' + member.id;
    const previous = challenges.get(key);
    if (
      previous &&
      previous.expiresAt > Date.now() &&
      previous.fails >= JOIN_GATE_MAX_CHALLENGE_FAILS
    ) {
      await i.reply({
        content: i.locale.toLowerCase().startsWith('es')
          ? 'Demasiados intentos fallidos. Prueba otra vez <t:' +
            Math.ceil(previous.expiresAt / 1000) +
            ':R>.'
          : 'Too many wrong answers. Try again <t:' + Math.ceil(previous.expiresAt / 1000) + ':R>.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const challenge = makeChallenge();
    challenges.set(key, {
      answer: challenge.answer,
      fails: previous && previous.expiresAt > Date.now() ? previous.fails : 0,
      expiresAt: Date.now() + 10 * 60_000,
    });
    const es = i.locale.toLowerCase().startsWith('es');
    await i.showModal(
      new ModalBuilder()
        .setCustomId('joingate:challenge:' + i.guild.id)
        .setTitle(es ? 'Verificación' : 'Verification')
        .addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder()
              .setCustomId('answer')
              .setLabel((es ? challenge.es : challenge.en).slice(0, 45))
              .setStyle(TextInputStyle.Short)
              .setPlaceholder(es ? 'Con números, p. ej. 12' : 'Digits, e.g. 12')
              .setMinLength(1)
              .setMaxLength(3)
              .setRequired(true),
          ),
        ),
    );
    return;
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  await i.editReply(
    (await completeVerification(member, settings))
      ? 'Verification complete. Welcome!'
      : VERIFICATION_FAILED,
  );
}

const VERIFICATION_FAILED =
  'Hexguard could not remove the Pending role. Ask a moderator for help. / Hexguard no pudo quitar el rol Pending. Pide ayuda a un moderador.';
async function completeVerification(member: GuildMember, settings: Settings) {
  try {
    await member.roles.remove(settings.pending_role_id, 'Join Gate: member completed verification');
  } catch (error) {
    console.error('Join Gate could not remove the Pending role in ' + member.guild.id, error);
    return false;
  }
  // The member is in; a leftover row is dropped by the timeout sweep.
  await removePending(member.guild.id, member.id).catch(() => undefined);
  return true;
}

export async function handleJoinGateModal(i: ModalSubmitInteraction) {
  if (!i.guild || !i.customId.startsWith('joingate:challenge:')) return;
  const es = i.locale.toLowerCase().startsWith('es');
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const settings = await getSettingsOrLast(i.guild.id);
  const member = await i.guild.members.fetch(i.user.id).catch(() => null);
  if (!settings?.enabled || !member || !member.roles.cache.has(settings.pending_role_id)) {
    await i.editReply({
      content: es ? 'No hay nada que verificar.' : 'There is nothing to verify.',
    });
    return;
  }
  const key = i.guild.id + ':' + member.id;
  const entry = challenges.get(key);
  if (!entry || entry.expiresAt < Date.now() || entry.fails >= JOIN_GATE_MAX_CHALLENGE_FAILS) {
    await i.editReply({
      content: es
        ? 'La pregunta ha caducado. Pulsa el botón otra vez.'
        : 'The question expired. Press the button again.',
    });
    return;
  }
  if (isChallengeAnswerCorrect(entry.answer, i.fields.getTextInputValue('answer'))) {
    challenges.delete(key);
    const verified = await completeVerification(member, settings);
    await i.editReply(
      !verified
        ? VERIFICATION_FAILED
        : es
          ? 'Verificado. ¡Bienvenido!'
          : 'Verification complete. Welcome!',
    );
    return;
  }
  entry.fails += 1;
  if (entry.fails < JOIN_GATE_MAX_CHALLENGE_FAILS) {
    await i.editReply({
      content:
        (es ? 'Respuesta incorrecta. Intentos restantes: ' : 'Wrong answer. Attempts left: ') +
        (JOIN_GATE_MAX_CHALLENGE_FAILS - entry.fails) +
        (es ? '. Pulsa el botón otra vez.' : '. Press the button again.'),
    });
    return;
  }
  // Kept until it expires, so pressing the button again does not give three fresh attempts.
  const kick = shouldKickOnJoinGateTimeout(settings) && member.id !== i.guild.ownerId;
  await i.editReply({
    content: es ? 'Has fallado la verificación.' : 'Verification failed.',
  });
  if (kick && member.kickable) {
    await member.kick('Join Gate: failed the verification question 3 times').catch(() => undefined);
    await removePending(i.guild.id, member.id).catch(() => undefined);
  }
  const channel = await i.guild.channels.fetch(settings.verification_channel_id).catch(() => null);
  if (isTextChannel(channel))
    await channel
      .send({
        content:
          'Join Gate: <@' +
          member.id +
          '> failed the verification question 3 times. ' +
          (kick
            ? 'The configured opt-in kick action was attempted.'
            : 'Moderator review is required.'),
        allowedMentions: { users: [] },
      })
      .catch(() => undefined);
}

export async function handleJoinGateCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'joingate') return false;
  const guild = i.guild;
  const spanish = i.locale.toLowerCase().startsWith('es');
  if (!guild) {
    await replyError(i, {
      en: 'This command requires a server.',
      es: 'Este comando requiere un servidor.',
    });
    return true;
  }
  const sub = i.options.getSubcommand();
  try {
    if (sub === 'on') {
      const channelOption = i.options.getChannel('channel', true);
      const channel = await guild.channels.fetch(channelOption.id).catch(() => null);
      if (
        !channel ||
        (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement)
      ) {
        await i.editReply(spanish ? 'Selecciona un canal de texto.' : 'Choose a text channel.');
        return true;
      }
      const bot = guild.members.me ?? (await guild.members.fetchMe());
      if (
        !bot.permissions.has([
          PermissionFlagsBits.ManageRoles,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ViewChannel,
        ])
      ) {
        await replyError(i, {
          en: 'Hexguard needs Manage Roles, View Channel and Send Messages.',
          es: 'Hexguard necesita Gestionar roles, Ver canal y Enviar mensajes.',
        });
        return true;
      }
      let role = i.options.getRole('pending_role');
      const existing = await getSettings(guild.id);
      if (role) {
        role = await guild.roles.fetch(role.id).catch(() => null);
      } else if (existing?.pending_role_id) {
        role = await guild.roles.fetch(existing.pending_role_id).catch(() => null);
      }
      if (!role) {
        role = await guild.roles.create({
          name: 'Pending',
          permissions: [],
          reason: 'Join Gate Pending verification role',
        });
      }
      if (
        role.id === guild.id ||
        role.managed ||
        !isPendingRoleBelowBot(bot.roles.highest.position, role.position)
      ) {
        await replyError(i, {
          en: 'The Pending role must be a normal, manageable role below Hexguard.',
          es: 'El rol Pending debe ser un rol normal, gestionable y situado por debajo del rol de Hexguard.',
        });
        return true;
      }
      if (
        !canPendingViewVerificationChannel(
          channel.permissionsFor(role)?.has(PermissionFlagsBits.ViewChannel) ?? false,
        )
      ) {
        await replyError(i, {
          en: 'The Pending role must be able to view the verification channel. Add a View Channel allow overwrite for Pending and try again.',
          es: 'El rol Pending debe poder ver el canal de verificación. Añade una sobrescritura que permita Ver canal a Pending e inténtalo de nuevo.',
        });
        return true;
      }
      const timeout = i.options.getInteger('timeout_minutes') ?? 30;
      const kick = i.options.getBoolean('kick_on_timeout') ?? false;
      const riskOnly = i.options.getBoolean('risk_only') ?? existing?.risk_only ?? false;
      const riskThreshold =
        i.options.getInteger('risk_threshold') ??
        existing?.risk_threshold ??
        JOIN_GATE_DEFAULT_RISK_THRESHOLD;
      const challenge = i.options.getBoolean('challenge') ?? existing?.modal_challenge ?? true;
      if (kick && !bot.permissions.has(PermissionFlagsBits.KickMembers)) {
        await replyError(i, {
          en: 'Kick opt-in requires Hexguard to have Kick Members.',
          es: 'La expulsión opcional requiere que Hexguard tenga el permiso Expulsar miembros.',
        });
        return true;
      }
      const permissions = channel.permissionsFor(bot);
      if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
        await replyError(i, {
          en: 'Hexguard needs View Channel and Send Messages in the verification channel.',
          es: 'Hexguard necesita Ver canal y Enviar mensajes en el canal de verificación.',
        });
        return true;
      }
      await saveSettings({
        guild_id: guild.id,
        enabled: true,
        pending_role_id: role.id,
        verification_channel_id: channel.id,
        timeout_minutes: timeout,
        kick_on_timeout: kick,
        risk_only: riskOnly,
        risk_threshold: riskThreshold,
        modal_challenge: challenge,
        updated_by: i.user.id,
      });
      await recordDashboardChange(
        guild.id,
        { id: i.user.id, username: i.user.username },
        'joingate.enabled',
        'Join Gate enabled',
        {
          channelId: channel.id,
          pendingRoleId: role.id,
          timeoutMinutes: timeout,
          kickOnTimeout: kick,
          riskOnly,
          riskThreshold,
          challenge,
        },
      );
      await i.editReply(
        (spanish ? 'Join Gate activado.' : 'Join Gate enabled.') +
          '\nPending role: <@&' +
          role.id +
          '>\nVerification: <#' +
          channel.id +
          '>\nTimeout: ' +
          timeout +
          ' min\n' +
          (kick ? 'Kick: opt-in enabled.' : 'Timeout action: alert only.') +
          '\n' +
          (riskOnly
            ? 'Gate: risky joins only (score ≥ ' + riskThreshold + ')'
            : 'Gate: every new member') +
          '\nChallenge: ' +
          (challenge ? 'on' : 'off'),
      );
      return true;
    }
    if (sub === 'off') {
      const settings = await getSettings(guild.id);
      if (!settings) {
        await replyError(i, {
          en: 'Join Gate is not configured.',
          es: 'Join Gate no está configurado.',
        });
        return true;
      }
      const members = await guild.members.fetch();
      const pendingRole = await guild.roles.fetch(settings.pending_role_id).catch(() => null);
      if (pendingRole) {
        for (const member of members.values()) {
          if (shouldRemovePendingRole(member.roles.cache.has(pendingRole.id))) {
            await member.roles
              .remove(pendingRole, 'Join Gate disabled: remove Pending status')
              .catch((error) =>
                console.error('Join Gate could not remove Pending role from ' + member.id, error),
              );
          }
        }
      }
      await saveSettings({
        ...settings,
        enabled: false,
        kick_on_timeout: false,
        updated_by: i.user.id,
      });
      await db('join_gate_pending?guild_id=eq.' + encodeURIComponent(guild.id), {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' },
      });
      await recordDashboardChange(
        guild.id,
        { id: i.user.id, username: i.user.username },
        'joingate.disabled',
        'Join Gate disabled',
        {},
      );
      await replyOk(i, {
        en: 'Join Gate disabled. Pending was removed from current members; the role itself was retained for manual reuse.',
        es: 'Join Gate se ha desactivado. Se ha retirado Pending de los miembros actuales; el rol se conserva para reutilizarlo manualmente.',
      });
      return true;
    }
    const settings = await getSettings(guild.id);
    await i.editReply(
      settings
        ? 'Join Gate: ' +
            (settings.enabled ? 'enabled' : 'disabled') +
            '\nPending: <@&' +
            settings.pending_role_id +
            '>\nChannel: <#' +
            settings.verification_channel_id +
            '>\nTimeout: ' +
            settings.timeout_minutes +
            ' min\nKick on timeout: ' +
            (settings.kick_on_timeout ? 'opt-in enabled' : 'off') +
            '\nGate: ' +
            (settings.risk_only
              ? 'risky joins only (score ≥ ' +
                (settings.risk_threshold ?? JOIN_GATE_DEFAULT_RISK_THRESHOLD) +
                ')'
              : 'every new member') +
            '\nChallenge: ' +
            (settings.modal_challenge ? 'on' : 'off')
        : 'Join Gate is not configured (default: off).',
    );
  } catch (error) {
    console.error('Join Gate command failed:', error);
    await replyError(i, {
      en: 'Join Gate could not complete the operation. Nothing was partially set up; please try again later.',
      es: 'Join Gate no pudo completar la operación. No se ha aplicado nada a medias; inténtalo de nuevo más tarde.',
    });
  }
  return true;
}
