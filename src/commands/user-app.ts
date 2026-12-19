/** User-installable lookups and other audit utilities. */
import {
  ApplicationIntegrationType,
  ChannelType,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { manage, names, descriptions } from './helpers.js';

export const USER_APP_INTEGRATIONS = [
  ApplicationIntegrationType.GuildInstall,
  ApplicationIntegrationType.UserInstall,
];
export const USER_APP_CONTEXTS = [
  InteractionContextType.Guild,
  InteractionContextType.BotDM,
  InteractionContextType.PrivateChannel,
];

export const checkLinkCommand = new SlashCommandBuilder()
  .setName('check-link')
  .setNameLocalizations(names('revisar-enlace'))
  .setDescription('Check if a link or message looks like a scam (works in DMs too)')
  .setDescriptionLocalizations(
    descriptions(
      'Check if a link or message looks like a scam (works in DMs too)',
      'Comprueba si un enlace o mensaje parece una estafa (también en DMs)',
    ),
  )
  .setIntegrationTypes(USER_APP_INTEGRATIONS)
  .setContexts(USER_APP_CONTEXTS)
  .addStringOption((o) =>
    o
      .setName('url')
      .setNameLocalizations(names('enlace'))
      .setDescription('The link, or the whole suspicious message')
      .setDescriptionLocalizations(
        descriptions(
          'The link, or the whole suspicious message',
          'El enlace o el mensaje sospechoso entero',
        ),
      )
      .setMaxLength(1000)
      .setRequired(true),
  );

export const checkInviteCommand = new SlashCommandBuilder()
  .setName('check-invite')
  .setNameLocalizations(names('revisar-invitacion'))
  .setDescription('Check a Discord server invite before you join (works in DMs too)')
  .setDescriptionLocalizations(
    descriptions(
      'Check a Discord server invite before you join (works in DMs too)',
      'Revisa una invitación a un servidor antes de entrar (también en DMs)',
    ),
  )
  .setIntegrationTypes(USER_APP_INTEGRATIONS)
  .setContexts(USER_APP_CONTEXTS)
  .addStringOption((o) =>
    o
      .setName('invite')
      .setNameLocalizations(names('invitacion'))
      .setDescription('The invite link or code (discord.gg/...)')
      .setDescriptionLocalizations(
        descriptions(
          'The invite link or code (discord.gg/...)',
          'El enlace o código de invitación (discord.gg/...)',
        ),
      )
      .setMaxLength(200)
      .setRequired(true),
  );

export const botCheckCommand = new SlashCommandBuilder()
  .setName('botcheck')
  .setNameLocalizations(names('revisarbot'))
  .setDescription('Check a bot before adding it: verified, age, requested permissions')
  .setDescriptionLocalizations(
    descriptions(
      'Check a bot before adding it: verified, age, requested permissions',
      'Revisa un bot antes de añadirlo: verificado, antigüedad, permisos que pide',
    ),
  )
  .setIntegrationTypes(USER_APP_INTEGRATIONS)
  .setContexts(USER_APP_CONTEXTS)
  .addStringOption((o) =>
    o
      .setName('bot_id')
      .setNameLocalizations(names('id_bot'))
      .setDescription("The bot's user ID")
      .setDescriptionLocalizations(descriptions("The bot's user ID", 'ID de usuario del bot'))
      .setMinLength(17)
      .setMaxLength(20),
  )
  .addStringOption((o) =>
    o
      .setName('invite_url')
      .setNameLocalizations(names('enlace'))
      .setDescription('Its invite link, to review the permissions it asks for')
      .setDescriptionLocalizations(
        descriptions(
          'Its invite link, to review the permissions it asks for',
          'Su enlace de invitación, para revisar los permisos que pide',
        ),
      )
      .setMaxLength(500),
  );

export const invitesCommand = new SlashCommandBuilder()
  .setName('invites')
  .setNameLocalizations(names('invitaciones'))
  .setDescription('Review risky invites and revoke them with a preview')
  .setDescriptionLocalizations(
    descriptions(
      'Review risky invites and revoke them with a preview',
      'Revisa invitaciones de riesgo y revócalas con vista previa',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((subcommand) =>
    subcommand
      .setName('audit')
      .setNameLocalizations(names('auditar'))
      .setDescription('List permanent, unlimited and most-used invites')
      .setDescriptionLocalizations(
        descriptions(
          'List permanent, unlimited and most-used invites',
          'Lista invitaciones permanentes, ilimitadas y más usadas',
        ),
      ),
  );

export const historyCommand = new SlashCommandBuilder()
  .setName('history')
  .setNameLocalizations(names('historial'))
  .setDescription("A member's Hexguard cases in this server")
  .setDescriptionLocalizations(
    descriptions(
      "A member's Hexguard cases in this server",
      'Casos de Hexguard de un miembro en este servidor',
    ),
  )
  .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .setContexts(InteractionContextType.Guild)
  .addUserOption((o) =>
    o
      .setName('member')
      .setNameLocalizations(names('miembro'))
      .setDescription('Member or bot to look up')
      .setDescriptionLocalizations(
        descriptions('Member or bot to look up', 'Miembro o bot que quieres consultar'),
      )
      .setRequired(true),
  );

export const webhooksCommand = new SlashCommandBuilder()
  .setName('webhooks')
  .setNameLocalizations(names('webhooks'))
  .setDescription('Review webhooks: who made them, where, and how old')
  .setDescriptionLocalizations(
    descriptions(
      'Review webhooks: who made them, where, and how old',
      'Revisa los webhooks: quién los creó, dónde y su antigüedad',
    ),
  )
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageWebhooks)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('audit')
      .setNameLocalizations(names('auditar'))
      .setDescription('List every webhook in this server')
      .setDescriptionLocalizations(
        descriptions('List every webhook in this server', 'Lista todos los webhooks del servidor'),
      ),
  );

export const automodPackCommand = new SlashCommandBuilder()
  .setName('automod-pack')
  .setNameLocalizations(names('paquete-automod'))
  .setDescription('Native AutoMod rule that blocks disguised links')
  .setDescriptionLocalizations(
    descriptions(
      'Native AutoMod rule that blocks disguised links',
      'Regla nativa de AutoMod que bloquea enlaces disfrazados',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('install')
      .setNameLocalizations(names('instalar'))
      .setDescription('Install or update the obfuscated-link rule')
      .setDescriptionLocalizations(
        descriptions(
          'Install or update the obfuscated-link rule',
          'Instala o actualiza la regla de enlaces ocultos',
        ),
      )
      .addChannelOption((o) =>
        o
          .setName('alert_channel')
          .setNameLocalizations(names('canal_alertas'))
          .setDescription('Optional channel for AutoMod alerts')
          .setDescriptionLocalizations(
            descriptions(
              'Optional channel for AutoMod alerts',
              'Canal opcional para alertas de AutoMod',
            ),
          )
          .addChannelTypes(ChannelType.GuildText),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('status')
      .setNameLocalizations(names('estado'))
      .setDescription('Show whether the rule is installed')
      .setDescriptionLocalizations(
        descriptions('Show whether the rule is installed', 'Muestra si la regla está instalada'),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('remove')
      .setNameLocalizations(names('quitar'))
      .setDescription('Remove the rule')
      .setDescriptionLocalizations(descriptions('Remove the rule', 'Quita la regla')),
  );

export const staff2faCommand = new SlashCommandBuilder()
  .setName('staff-2fa')
  .setNameLocalizations(names('2fa-staff'))
  .setDescription('Check 2FA for moderation and who has staff permissions')
  .setDescriptionLocalizations(
    descriptions(
      'Check 2FA for moderation and who has staff permissions',
      'Comprueba el 2FA de moderación y quién tiene permisos de staff',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild);

export const scamTipsCommand = new SlashCommandBuilder()
  .setName('scam-tips')
  .setNameLocalizations(names('consejos-estafas'))
  .setDescription('Post a short guide that teaches members to spot Discord scams')
  .setDescriptionLocalizations(
    descriptions(
      'Post a short guide that teaches members to spot Discord scams',
      'Publica una guía corta para que los miembros detecten estafas en Discord',
    ),
  )
  .addStringOption((o) =>
    o
      .setName('language')
      .setNameLocalizations(names('idioma'))
      .setDescription('Language of the guide')
      .setDescriptionLocalizations(descriptions('Language of the guide', 'Idioma de la guía'))
      .addChoices({ name: 'English', value: 'en' }, { name: 'Español', value: 'es' }),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild);
