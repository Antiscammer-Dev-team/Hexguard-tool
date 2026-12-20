import { BOT_SCREENING_TACTIC, formatSecurityTactic } from './tactics.js';
import {
  ActionRowBuilder,
  AuditLogEvent,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  Events,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
  type Role,
} from 'discord.js';
import {
  createBotScreeningCase,
  getBotScreeningCase,
  getBotScreeningSettings,
  saveBotScreeningSettings,
  updateBotScreeningCase,
  type BotScreeningSettings,
} from './bot-screening-store.js';
import { buttonEmoji } from './emojis.js';
import { isPartnerBot } from './partner-bots.js';

const DANGEROUS_PERMISSIONS = [
  ['Administrator', PermissionFlagsBits.Administrator],
  ['ManageGuild', PermissionFlagsBits.ManageGuild],
  ['ManageRoles', PermissionFlagsBits.ManageRoles],
  ['ManageChannels', PermissionFlagsBits.ManageChannels],
  ['ManageWebhooks', PermissionFlagsBits.ManageWebhooks],
  ['BanMembers', PermissionFlagsBits.BanMembers],
  ['KickMembers', PermissionFlagsBits.KickMembers],
] as const;

export function getDangerousBotPermissions(member: GuildMember): string[] {
  return DANGEROUS_PERMISSIONS.filter(([, permission]) => member.permissions.has(permission)).map(
    ([name]) => name,
  );
}
export function shouldQuarantineBot(
  settings: BotScreeningSettings,
  adderId: string | null,
  ownerId: string,
  hasManageableRoles: boolean,
  botId?: string,
): boolean {
  return (
    !isPartnerBot(botId ?? '') &&
    settings.enabled &&
    settings.autoQuarantine &&
    hasManageableRoles &&
    !(settings.ignoreOwnerAdded && (adderId === null || adderId === ownerId))
  );
}
export async function persistBotRoleSnapshotBeforeRemoval(
  persist: () => Promise<string>,
  removeRoles: () => Promise<unknown>,
): Promise<string> {
  const caseId = await persist();
  await removeRoles();
  return caseId;
}
export function getScreenableBotRoles(member: GuildMember): Role[] {
  const highest = member.guild.members.me?.roles.highest;
  if (!highest || !member.guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles))
    return [];
  return member.roles.cache
    .filter(
      (role) => role.id !== member.guild.id && !role.managed && highest.comparePositionTo(role) > 0,
    )
    .toJSON();
}
async function findAdder(member: GuildMember): Promise<string | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const logs = await member.guild.fetchAuditLogs({ type: AuditLogEvent.BotAdd, limit: 10 });
      const entry = logs.entries.find(
        (item) =>
          item.targetId === member.id &&
          item.executorId &&
          Date.now() - item.createdTimestamp <= 30_000,
      );
      if (entry?.executorId) return entry.executorId;
    } catch (error) {
      if (attempt === 2) {
        console.warn(
          'Bot Screening could not read the Bot Add audit log for ' + member.guild.id,
          error,
        );
      }
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 700));
  }
  return null;
}
async function notifyOwner(
  member: GuildMember,
  adderId: string | null,
  permissions: string[],
  caseId: string,
  quarantined: boolean,
  ignoredOwner: boolean,
  partner: boolean,
) {
  const owner = await member.guild.fetchOwner();
  const spanish = member.guild.preferredLocale.toLowerCase().startsWith('es');
  const embed = new EmbedBuilder()
    .setColor(quarantined ? 0xe74c3c : 0xf1c40f)
    .setTitle(spanish ? 'Hexguard · Nuevo bot detectado' : 'Hexguard · New bot detected')
    .addFields({
      name: spanish ? 'Táctica' : 'Tactic',
      value: formatSecurityTactic(BOT_SCREENING_TACTIC, spanish ? 'es' : 'en'),
      inline: true,
    })
    .setDescription(
      (spanish ? '¿Lo añadiste tú?\nBot: ' : 'Did you add this bot?\nBot: ') +
        member.user.tag +
        ' (' +
        member.id +
        ')\n' +
        (spanish ? 'Añadido por: ' : 'Added by: ') +
        (adderId
          ? '<@' + adderId + '> (' + adderId + ')'
          : spanish
            ? 'No identificado en el registro de auditoría'
            : 'Not identified in the audit log') +
        '\n' +
        (spanish ? 'Permisos peligrosos: ' : 'Dangerous permissions: ') +
        permissions.join(', ') +
        '\n' +
        (partner
          ? spanish
            ? 'Partner oficial de Hexguard: no se aplicó cuarentena.'
            : 'Known Hexguard partner, not quarantined.'
          : ignoredOwner
            ? spanish
              ? 'Añadido por el dueño: se omitió cualquier acción automática.'
              : 'Added by the owner: automatic action was skipped.'
            : quarantined
              ? spanish
                ? 'Cuarentena aplicada: se retiraron los roles gestionables.'
                : 'Quarantine applied: manageable roles were removed.'
              : spanish
                ? 'Modo alerta: no se modificó ningún rol.'
                : 'Alert-only mode: no roles were changed.'),
    )
    .setTimestamp();
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('botscreen:approve:' + caseId)
      .setLabel(spanish ? 'Aprobar' : 'Approve')
      .setEmoji(buttonEmoji('ok'))
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('botscreen:keep:' + caseId)
      .setLabel(spanish ? 'Mantener en cuarentena' : 'Keep quarantined')
      .setEmoji(buttonEmoji('quarantine'))
      .setStyle(ButtonStyle.Danger)
      .setDisabled(!quarantined),
  );
  await owner.send({ embeds: [embed], components: [row] });
}
export async function restoreExactRoles(
  member: GuildMember,
  roleIds: string[],
  actorId: string,
  reason = 'Bot Screening approved by server owner ' + actorId,
  expectedRoleIds?: string[],
): Promise<{ unavailable: string[] }> {
  const latest = await member.fetch();
  if (
    expectedRoleIds &&
    [...latest.roles.cache.map((role) => role.id)].sort().join(':') !==
      [...expectedRoleIds].sort().join(':')
  ) {
    throw new Error('Member roles changed before the saved role snapshot could be restored.');
  }
  const highest = latest.guild.members.me?.roles.highest;
  const unavailable = roleIds.filter((id) => {
    const role = latest.guild.roles.cache.get(id);
    return !role || role.managed || !highest || highest.comparePositionTo(role) <= 0;
  });
  const restorable = roleIds.filter(
    (id) => !unavailable.includes(id) && !latest.roles.cache.has(id),
  );
  if (restorable.length) {
    await latest.roles.add(restorable, reason);
  }
  return { unavailable };
}
export function registerBotScreening(client: Client) {
  client.on(Events.GuildMemberAdd, async (member) => {
    if (!member.user.bot || member.id === member.client.user?.id) return;
    try {
      const settings = await getBotScreeningSettings(member.guild.id);
      if (!settings.enabled) return;
      const permissions = getDangerousBotPermissions(member);
      if (!permissions.length) return;
      const adderId = await findAdder(member);
      const ignoredOwner = settings.ignoreOwnerAdded && adderId === member.guild.ownerId;
      const roles = getScreenableBotRoles(member);
      const shouldQuarantine = shouldQuarantineBot(
        settings,
        adderId,
        member.guild.ownerId,
        roles.length > 0,
        member.id,
      );
      let caseId = '';
      let quarantined = false;
      const createCase = () =>
        createBotScreeningCase({
          guildId: member.guild.id,
          botId: member.id,
          addedBy: adderId,
          dangerousPermissions: permissions,
          roleIds: shouldQuarantine ? roles.map((role) => role.id) : [],
          status: shouldQuarantine ? 'pending' : 'alerted',
          tactic: BOT_SCREENING_TACTIC,
        });
      if (shouldQuarantine) {
        try {
          caseId = await persistBotRoleSnapshotBeforeRemoval(
            async () => {
              caseId = await createCase();
              return caseId;
            },
            () =>
              member.roles.remove(
                roles.map((role) => role.id),
                'Hexguard Bot Screening: dangerous permissions detected',
              ),
          );
          await updateBotScreeningCase(caseId, 'quarantined');
          quarantined = true;
        } catch (error) {
          if (caseId) {
            const rollback = await restoreExactRoles(
              member,
              roles.map((role) => role.id),
              'system-rollback',
            ).catch((rollbackError) => {
              console.error('Bot Screening rollback failed for ' + member.id, rollbackError);
              return null;
            });
            if (rollback?.unavailable.length) {
              console.error(
                'Bot Screening rollback could not restore roles for ' +
                  member.id +
                  ': ' +
                  rollback.unavailable.join(', '),
              );
            }
            await updateBotScreeningCase(caseId, 'failed');
          }
          console.error('Bot Screening role quarantine failed for ' + member.id, error);
        }
      } else {
        caseId = await createCase();
      }
      try {
        await notifyOwner(
          member,
          adderId,
          permissions,
          caseId,
          quarantined,
          ignoredOwner,
          isPartnerBot(member.id),
        );
      } catch (error) {
        console.warn('Bot Screening owner DM could not be delivered for ' + member.guild.id, error);
      }
      const channel = settings.logChannelId
        ? await member.guild.channels.fetch(settings.logChannelId).catch(() => null)
        : null;
      if (channel?.isTextBased() && 'send' in channel) {
        const spanishLog = member.guild.preferredLocale.toLowerCase().startsWith('es');
        await channel
          .send({
            embeds: [
              new EmbedBuilder()
                .setColor(quarantined ? 0xe74c3c : 0xf1c40f)
                .setTitle('Hexguard · Bot Screening')
                .addFields({
                  name: spanishLog ? 'Táctica' : 'Tactic',
                  value: formatSecurityTactic(BOT_SCREENING_TACTIC, spanishLog ? 'es' : 'en'),
                  inline: true,
                })
                .setDescription(
                  'Detected ' +
                    member.user.tag +
                    ' (' +
                    member.id +
                    '). Added by: ' +
                    (adderId ?? 'unknown') +
                    '. Permissions: ' +
                    permissions.join(', ') +
                    '. ' +
                    (isPartnerBot(member.id)
                      ? 'Known Hexguard partner, not quarantined.'
                      : quarantined
                        ? 'Quarantine applied.'
                        : 'Alert only; no roles were changed.'),
                )
                .setTimestamp(),
            ],
            allowedMentions: { parse: [] },
          })
          .catch((error) => console.warn('Bot Screening log delivery failed:', error));
      }
    } catch (error) {
      console.error('Bot Screening join handler failed for ' + member.guild.id, error);
    }
  });
}
export async function handleBotScreeningCommand(i: ChatInputCommandInteraction): Promise<boolean> {
  if (i.commandName !== 'botscreening') return false;
  const current = await getBotScreeningSettings(i.guild!.id);
  const sub = i.options.getSubcommand();
  if (sub === 'status') {
    await i.editReply(
      'Bot Screening: ' +
        (current.enabled ? 'enabled' : 'disabled') +
        '\nAutomatic quarantine: ' +
        (current.autoQuarantine ? 'enabled' : 'disabled') +
        '\nIgnore bots added by owner: ' +
        (current.ignoreOwnerAdded ? 'yes' : 'no') +
        '\nMode: ' +
        (current.autoQuarantine ? 'quarantine after explicit opt-in' : 'alert only'),
    );
    return true;
  }
  const settings: BotScreeningSettings =
    sub === 'off'
      ? { ...current, enabled: false, autoQuarantine: false }
      : {
          ...current,
          enabled: true,
          autoQuarantine: i.options.getBoolean('auto_quarantine') ?? false,
          ignoreOwnerAdded: i.options.getBoolean('ignore_owner_added') ?? true,
          logChannelId: i.options.getChannel('log_channel')?.id ?? current.logChannelId,
        };
  await saveBotScreeningSettings(i.guild!.id, settings, i.user.id);
  const spanish = i.locale.toLowerCase().startsWith('es');
  await i.editReply(
    (spanish ? 'Bot Screening ' : 'Bot Screening ') +
      (settings.enabled
        ? spanish
          ? 'activado'
          : 'enabled'
        : spanish
          ? 'desactivado'
          : 'disabled') +
      (spanish ? '. Modo: ' : '. Mode: ') +
      (settings.autoQuarantine
        ? spanish
          ? 'cuarentena (activación expresa)'
          : 'quarantine (opt-in)'
        : spanish
          ? 'solo alertas'
          : 'alert only') +
      (spanish ? '. Los bots añadidos por el propietario ' : '. Bots added by the owner are ') +
      (settings.ignoreOwnerAdded
        ? spanish
          ? 'se excluyen de acciones automáticas.'
          : 'excluded from automatic actions.'
        : spanish
          ? 'no se excluyen.'
          : 'not excluded.'),
  );
  return true;
}
export async function handleBotScreeningButton(i: ButtonInteraction): Promise<boolean> {
  if (!i.customId.startsWith('botscreen:')) return false;
  const [, action, caseId] = i.customId.split(':');
  const record = caseId ? await getBotScreeningCase(caseId) : null;
  if (!record) {
    await i.reply({
      content: 'This Bot Screening case is unavailable.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }
  const guild = i.client.guilds.cache.get(record.guildId);
  if (!guild || i.user.id !== guild.ownerId) {
    await i.reply({
      content: 'Only the originating server owner can answer this security check.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }
  if (record.status === 'approved') {
    await i.reply({
      content: 'This Bot Screening decision has already been recorded.',
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }
  if (action === 'approve') {
    const member = await guild.members.fetch(record.botId).catch(() => null);
    if (!member) {
      await i.reply({
        content: 'The bot has left the server; its roles cannot be restored.',
        flags: MessageFlags.Ephemeral,
      });
      return true;
    }
    await i.deferUpdate();
    const restoration = await restoreExactRoles(member, record.roleIds, i.user.id);
    if (restoration.unavailable.length) {
      await updateBotScreeningCase(record.id, 'failed');
      await i.editReply({
        content:
          'Approval could not complete restoration because these saved roles are missing or no longer below Hexguard: ' +
          restoration.unavailable.join(', ') +
          '. Correct the role hierarchy and retry, or restore them manually.',
        embeds: i.message.embeds,
        components: i.message.components,
      });
      return true;
    }
    await updateBotScreeningCase(record.id, 'approved');
    await i.editReply({
      content: 'Bot approved by the server owner. The complete saved role snapshot was restored.',
      embeds: i.message.embeds,
      components: [],
    });
    return true;
  }
  if (action === 'keep') {
    await updateBotScreeningCase(record.id, 'quarantined');
    await i.update({
      content: 'The bot remains in quarantine by owner decision.',
      embeds: i.message.embeds,
      components: [],
    });
    return true;
  }
  await i.reply({ content: 'Unknown Bot Screening action.', flags: MessageFlags.Ephemeral });
  return true;
}
