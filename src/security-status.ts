import {
  EmbedBuilder,
  GuildMFALevel,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type Guild,
} from 'discord.js';
import { getAntiNukeSettings } from './dashboard-api.js';
import { getRaidSettings, getActiveRaidLockdown } from './raid-store.js';
import { getAutoBanEnabled } from './ban-evasion.js';
import { listRestoreDelegates } from './restore-delegates.js';
import { BUILD_INFO } from './build-info.js';
import { emoji } from './emojis.js';
import { fullInviteHint } from './invite-permissions.js';
import { isSpanishLocale } from './reply.js';

export const securityCommand = new SlashCommandBuilder()
  .setName('security')
  .setNameLocalizations({ 'es-ES': 'seguridad' })
  .setDescription('One-screen overview of Hexguard protection in this server')
  .setDescriptionLocalizations({
    'en-US': 'One-screen overview of Hexguard protection in this server',
    'es-ES': 'Resumen en una pantalla de la protección de Hexguard en este servidor',
  })
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('status')
      .setNameLocalizations({ 'es-ES': 'estado' })
      .setDescription('Show protections, permissions and open risks')
      .setDescriptionLocalizations({
        'en-US': 'Show protections, permissions and open risks',
        'es-ES': 'Muestra protecciones, permisos y riesgos abiertos',
      }),
  );

export type StatusInput = {
  antiNuke: { enabled: boolean; actionsEnabled: boolean; dryRun: boolean; rollbackMode: string };
  raid: { enabled: boolean; autoLockdown: boolean; logChannelId: string | null };
  lockdownUntil: string | null;
  autoBan: boolean;
  delegates: number;
  missingPermissions: string[];
  botIsAdmin: boolean;
  roleBelowDangerous: boolean;
  manageServer: boolean;
  twoFactorRequired: boolean;
  administratorRoles: number;
  spanish: boolean;
};

const REQUIRED: Array<[keyof typeof PermissionFlagsBits, string]> = [
  ['ViewAuditLog', 'View Audit Log'],
  ['ManageChannels', 'Manage Channels'],
  ['ManageRoles', 'Manage Roles'],
  ['ManageWebhooks', 'Manage Webhooks'],
  ['KickMembers', 'Kick Members'],
  ['BanMembers', 'Ban Members'],
  ['ModerateMembers', 'Moderate Members'],
  ['ManageMessages', 'Manage Messages'],
];

/** Counts human-managed roles that grant Administrator, excluding @everyone and integration roles. */
export function countAdministratorRoles(
  roles: Iterable<{ id: string; managed: boolean; permissions: { bitfield: bigint } }>,
  guildId: string,
): number {
  return [...roles].filter(
    (role) =>
      role.id !== guildId &&
      !role.managed &&
      (role.permissions.bitfield & PermissionFlagsBits.Administrator) !== 0n,
  ).length;
}

/** Pure: returns status lines and open to-dos. Exported for tests. */
export function buildSecurityStatus(s: StatusInput) {
  const on = (v: boolean) => (v ? emoji('ok') + ' on' : emoji('no') + ' off');
  const anti = !s.antiNuke.enabled
    ? emoji('no') + ' off'
    : s.antiNuke.dryRun || !s.antiNuke.actionsEnabled
      ? emoji('warning') + ' alert only (no automatic response)'
      : emoji('ok') + ' on, responds automatically';
  const lines = [
    s.spanish
      ? 'La puntuación de configuración de protección mide cuánto de la protección de Hexguard está configurado; es distinta de la puntuación de auditoría de seguridad del servidor de `/audit`.'
      : "Protection setup score measures how much of Hexguard's protection is configured; it differs from the server security audit score in `/audit`.",
    '**Anti-nuke:** ' + anti,
    '**Rollback:** ' + s.antiNuke.rollbackMode.replace(/_/g, ' '),
    '**Raid protection:** ' + on(s.raid.enabled) + ' · auto-lockdown ' + on(s.raid.autoLockdown),
    '**Lockdown:** ' +
      (s.lockdownUntil ? emoji('lock') + ' active until ' + s.lockdownUntil : 'inactive'),
    '**Ban-evasion auto-ban:** ' + (s.autoBan ? 'on' : 'off (alerts only)'),
    '**Trusted admins for restore:** ' + s.delegates,
    '**Log channel:** ' + (s.raid.logChannelId ? '<#' + s.raid.logChannelId + '>' : 'not set'),
    (s.spanish ? '**2FA para moderación:** ' : '**Moderation 2FA:** ') +
      (s.twoFactorRequired
        ? s.spanish
          ? 'obligatoria'
          : 'required'
        : s.spanish
          ? 'no obligatoria'
          : 'not required'),
    (s.spanish ? '**Gestionar servidor:** ' : '**Manage Server:** ') +
      (s.manageServer
        ? s.spanish
          ? 'disponible'
          : 'available'
        : s.spanish
          ? 'no concedido (opcional)'
          : 'not granted (optional)'),
    (s.spanish ? '**Roles con Administrator:** ' : '**Roles with Administrator:** ') +
      s.administratorRoles,
    ...(s.manageServer ? [] : [fullInviteHint(s.spanish)]),
  ];
  const todos: string[] = [];
  if (!s.antiNuke.enabled) todos.push('Turn on Anti-nuke: `/setup`');
  else if (s.antiNuke.dryRun || !s.antiNuke.actionsEnabled)
    todos.push('Anti-nuke only alerts. Enable an automatic response in `/setup` or the dashboard.');
  if (!s.raid.enabled) todos.push('Turn on raid protection: `/setup`');
  else if (!s.raid.autoLockdown)
    todos.push(
      s.spanish
        ? 'Activa el bloqueo automático de incursiones en `/setup` o en el panel.'
        : 'Enable automatic raid lockdown in `/setup` or the dashboard.',
    );
  if (!s.raid.logChannelId) todos.push('Set a private log channel: `/setup`');
  if (s.missingPermissions.length)
    todos.push('Hexguard is missing: ' + s.missingPermissions.join(', '));
  if (s.roleBelowDangerous)
    todos.push('Move the Hexguard role above roles with dangerous permissions.');
  if (s.botIsAdmin)
    todos.push(
      'Hexguard has Administrator. It does not need it; the Recommended invite is enough.',
    );
  if (!s.twoFactorRequired)
    todos.push(
      s.spanish
        ? 'Exige 2FA para las acciones de moderación en Ajustes del servidor → Configuración de seguridad.'
        : 'Require 2FA for moderator actions in Server Settings → Safety Setup.',
    );
  if (s.administratorRoles > 0)
    todos.push(
      s.spanish
        ? s.administratorRoles + ' rol(es) conceden Administrator. Revisa y reduce este acceso.'
        : s.administratorRoles + ' role(s) grant Administrator. Review and reduce this access.',
    );
  const score = Math.max(0, 100 - todos.length * 10);
  return { lines, todos, score };
}

async function collect(guild: Guild, spanish: boolean): Promise<StatusInput> {
  const [antiNuke, raid, lockdown, autoBan, delegates] = await Promise.all([
    getAntiNukeSettings(guild.id),
    getRaidSettings(guild.id),
    getActiveRaidLockdown(guild.id).catch(() => null),
    getAutoBanEnabled(guild.id).catch(() => false),
    listRestoreDelegates(guild.id).catch(() => [] as string[]),
  ]);
  const me = guild.members.me ?? (await guild.members.fetchMe());
  const roles = await guild.roles.fetch().catch(() => guild.roles.cache);
  const missingPermissions = REQUIRED.filter(
    ([flag]) => !me.permissions.has(PermissionFlagsBits[flag]),
  ).map(([, label]) => label);
  const dangerous =
    PermissionFlagsBits.Administrator |
    PermissionFlagsBits.ManageGuild |
    PermissionFlagsBits.ManageRoles |
    PermissionFlagsBits.BanMembers;
  const top = me.roles.highest.position;
  const roleBelowDangerous = roles.some(
    (r) => r.position > top && !r.managed && (r.permissions.bitfield & dangerous) !== 0n,
  );
  return {
    antiNuke,
    raid,
    lockdownUntil: lockdown?.active ? lockdown.expiresAt : null,
    autoBan,
    delegates: delegates.length,
    missingPermissions,
    botIsAdmin: me.permissions.has(PermissionFlagsBits.Administrator),
    roleBelowDangerous,
    manageServer: me.permissions.has(PermissionFlagsBits.ManageGuild),
    twoFactorRequired: guild.mfaLevel === GuildMFALevel.Elevated,
    administratorRoles: countAdministratorRoles(roles.values(), guild.id),
    spanish,
  };
}

export function protectionSetupScoreLabel(spanish: boolean): string {
  return spanish ? 'Puntuación de configuración de protección' : 'Protection setup score';
}

export async function handleSecurityCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'security') return false;
  if (!i.guild) return true;
  try {
    const spanish = isSpanishLocale(i.locale);
    const status = buildSecurityStatus(await collect(i.guild, spanish));
    const embed = new EmbedBuilder()
      .setTitle(
        emoji('shieldOk') +
          ' Hexguard · ' +
          protectionSetupScoreLabel(spanish) +
          ' · ' +
          status.score +
          '/100',
      )
      .setDescription(status.lines.join('\n'))
      .setColor(status.score >= 85 ? 0x2ecc71 : status.score >= 55 ? 0xe67e22 : 0xe74c3c)
      .setFooter({ text: 'Hexguard ' + BUILD_INFO.version + ' · ' + BUILD_INFO.commit });
    if (status.todos.length)
      embed.addFields({
        name: emoji('warning') + ' To do',
        value: status.todos
          .map((t) => '• ' + t)
          .join('\n')
          .slice(0, 1024),
      });
    await i.editReply({ embeds: [embed] });
  } catch (error) {
    console.error('Security status failed:', error);
    await i.editReply('Could not load the security status right now. Nothing was changed.');
  }
  return true;
}
