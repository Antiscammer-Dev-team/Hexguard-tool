import { securityCommand } from './security-status.js';
import {
  ApplicationIntegrationType,
  ChannelType,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
export { securityCommand };
const manage = PermissionFlagsBits.ManageGuild;
const names = (es: string) => ({ 'es-ES': es });
const descriptions = (en: string, es: string) => ({ 'en-US': en, 'es-ES': es });
export const auditCommand = new SlashCommandBuilder()
  .setName('audit')
  .setNameLocalizations(names('auditoria'))
  .setDescription('Audit server security configuration')
  .setDescriptionLocalizations(
    descriptions(
      'Audit server security configuration',
      'Audita la configuración de seguridad del servidor',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('full')
      .setNameLocalizations(names('completa'))
      .setDescription('Run the full server audit')
      .setDescriptionLocalizations(
        descriptions('Run the full server audit', 'Ejecuta la auditoría completa del servidor'),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('roles')
      .setNameLocalizations(names('roles'))
      .setDescription('Audit roles and permissions')
      .setDescriptionLocalizations(
        descriptions('Audit roles and permissions', 'Audita roles y permisos'),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('channels')
      .setNameLocalizations(names('canales'))
      .setDescription('Audit channels and permission overwrites')
      .setDescriptionLocalizations(
        descriptions(
          'Audit channels and permission overwrites',
          'Audita canales y sobrescrituras de permisos',
        ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('bots')
      .setNameLocalizations(names('bots'))
      .setDescription('List bots, integrations and permissions')
      .setDescriptionLocalizations(
        descriptions(
          'List bots, integrations and permissions',
          'Lista bots, integraciones y permisos',
        ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('webhooks')
      .setNameLocalizations(names('webhooks'))
      .setNameLocalizations(names('webhooks'))
      .setDescription('Audit server webhooks')
      .setDescriptionLocalizations(
        descriptions('Audit server webhooks', 'Audita los webhooks del servidor'),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('settings')
      .setNameLocalizations(names('ajustes'))
      .setDescription('Audit server security settings')
      .setDescriptionLocalizations(
        descriptions(
          'Audit server security settings',
          'Audita los ajustes de seguridad del servidor',
        ),
      ),
  );
export const checkCommand = new SlashCommandBuilder()
  .setName('check')
  .setNameLocalizations(names('comprobar'))
  .setDescription('Inspect one specific role or channel')
  .setDescriptionLocalizations(
    descriptions('Inspect one specific role or channel', 'Inspecciona un rol o canal concreto'),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('role')
      .setNameLocalizations(names('rol'))
      .setDescription("Review a role's permissions")
      .setDescriptionLocalizations(
        descriptions("Review a role's permissions", 'Revisa los permisos de un rol'),
      )
      .addRoleOption((o) =>
        o
          .setName('role')
          .setNameLocalizations(names('rol'))
          .setDescription('Role to inspect')
          .setDescriptionLocalizations(descriptions('Role to inspect', 'Rol que quieres revisar'))
          .setRequired(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('channel')
      .setNameLocalizations(names('canal'))
      .setDescription("Review a channel's visibility and overwrites")
      .setDescriptionLocalizations(
        descriptions(
          "Review a channel's visibility and overwrites",
          'Revisa la visibilidad y los permisos de un canal',
        ),
      )
      .addChannelOption((o) =>
        o
          .setName('channel')
          .setNameLocalizations(names('canal'))
          .setDescription('Channel to inspect')
          .setDescriptionLocalizations(
            descriptions('Channel to inspect', 'Canal que quieres revisar'),
          )
          .addChannelTypes(
            ChannelType.GuildText,
            ChannelType.GuildAnnouncement,
            ChannelType.GuildForum,
            ChannelType.GuildVoice,
          )
          .setRequired(true),
      ),
  );
export const scoreCommand = new SlashCommandBuilder()
  .setName('score')
  .setNameLocalizations(names('puntuacion'))
  .setDescription('Show the server security configuration score')
  .setDescriptionLocalizations(
    descriptions(
      'Show the server security configuration score',
      'Muestra la puntuación de seguridad del servidor',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild);
export const reportCommand = new SlashCommandBuilder()
  .setName('report')
  .setNameLocalizations(names('informe'))
  .setDescription('Export the server audit report')
  .setDescriptionLocalizations(
    descriptions('Export the server audit report', 'Exporta el informe de auditoría del servidor'),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('export')
      .setNameLocalizations(names('exportar'))
      .setDescription('Export the complete report as JSON')
      .setDescriptionLocalizations(
        descriptions('Export the complete report as JSON', 'Exporta el informe completo en JSON'),
      ),
  );
export const fixCommand = new SlashCommandBuilder()
  .setName('fix')
  .setNameLocalizations(names('arreglar'))
  .setDescription('Preview and confirm reversible security fixes')
  .setDescriptionLocalizations(
    descriptions(
      'Preview and confirm reversible security fixes',
      'Previsualiza y confirma arreglos de seguridad reversibles',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addChannelOption((o) =>
    o
      .setName('log_channel')
      .setNameLocalizations(names('canal_registro'))
      .setDescription('Channel for logging confirmed changes')
      .setDescriptionLocalizations(
        descriptions(
          'Channel for logging confirmed changes',
          'Canal donde registrar los cambios confirmados',
        ),
      )
      .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
      .setRequired(true),
  );
export const settingsCommand = new SlashCommandBuilder()
  .setName('settings')
  .setNameLocalizations(names('ajustes'))
  .setDescription('Show relevant server configuration settings')
  .setDescriptionLocalizations(
    descriptions(
      'Show relevant server configuration settings',
      'Muestra los ajustes relevantes del servidor',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild);
export const helpCommand = new SlashCommandBuilder()
  .setName('help')
  .setNameLocalizations(names('ayuda'))
  .setDescription('Show the Hexguard command overview')
  .setDescriptionLocalizations(
    descriptions('Show the Hexguard command overview', 'Muestra los comandos de Hexguard'),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild);

export const ticketsCommand = new SlashCommandBuilder()
  .setName('tickets')
  .setNameLocalizations(names('tickets'))
  .setDescription('Set up private security support tickets')
  .setDescriptionLocalizations(
    descriptions(
      'Set up private security support tickets',
      'Configura los tickets privados de seguridad',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('setup')
      .setNameLocalizations(names('configurar'))
      .setDescription('Create the department panels')
      .setDescriptionLocalizations(
        descriptions('Create the department panels', 'Crea los paneles por departamento'),
      )
      .addChannelOption((o) =>
        o
          .setName('appeals')
          .setNameLocalizations(names('apelaciones'))
          .setDescription('Read-only channel for ban appeals')
          .setDescriptionLocalizations(
            descriptions(
              'Read-only channel for ban appeals',
              'Canal de solo lectura para apelaciones',
            ),
          )
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      )
      .addChannelOption((o) =>
        o
          .setName('reports')
          .setNameLocalizations(names('informes'))
          .setDescription('Read-only channel for security reports')
          .setDescriptionLocalizations(
            descriptions(
              'Read-only channel for security reports',
              'Canal de solo lectura para informes',
            ),
          )
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      )
      .addChannelOption((o) =>
        o
          .setName('support')
          .setNameLocalizations(names('soporte'))
          .setDescription('Read-only channel for support')
          .setDescriptionLocalizations(
            descriptions('Read-only channel for support', 'Canal de solo lectura para soporte'),
          )
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      )
      .addChannelOption((o) =>
        o
          .setName('decisions_channel')
          .setNameLocalizations(names('canal_decisiones'))
          .setDescription('Optional public channel for ticket decisions')
          .setDescriptionLocalizations(
            descriptions(
              'Optional public channel for ticket decisions',
              'Canal público opcional para decisiones',
            ),
          )
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setRequired(false),
      )
      .addRoleOption((o) =>
        o
          .setName('staff_role_1')
          .setNameLocalizations(names('rol_staff_1'))
          .setDescription('Ticket staff role (you can pick up to 5 in a menu after setup)')
          .setDescriptionLocalizations(
            descriptions(
              'Ticket staff role (you can pick up to 5 in a menu after setup)',
              'Rol del staff (después puedes elegir hasta 5 en un menú)',
            ),
          )
          .setRequired(false),
      )
      .addRoleOption((o) =>
        o
          .setName('staff_role_2')
          .setNameLocalizations(names('rol_staff_2'))
          .setDescription('Additional staff role')
          .setDescriptionLocalizations(
            descriptions('Additional staff role', 'Rol adicional del equipo'),
          )
          .setRequired(false),
      )
      .addRoleOption((o) =>
        o
          .setName('staff_role_3')
          .setNameLocalizations(names('rol_staff_3'))
          .setDescription('Additional staff role')
          .setDescriptionLocalizations(
            descriptions('Additional staff role', 'Rol adicional del equipo'),
          )
          .setRequired(false),
      )
      .addRoleOption((o) =>
        o
          .setName('staff_role_4')
          .setNameLocalizations(names('rol_staff_4'))
          .setDescription('Additional staff role')
          .setDescriptionLocalizations(
            descriptions('Additional staff role', 'Rol adicional del equipo'),
          )
          .setRequired(false),
      )
      .addRoleOption((o) =>
        o
          .setName('staff_role_5')
          .setNameLocalizations(names('rol_staff_5'))
          .setDescription('Additional staff role')
          .setDescriptionLocalizations(
            descriptions('Additional staff role', 'Rol adicional del equipo'),
          )
          .setRequired(false),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('status')
      .setNameLocalizations(names('estado'))
      .setDescription('Set a department status and update its status embed')
      .setDescriptionLocalizations(
        descriptions(
          'Set a department status and update its status embed',
          'Cambia el estado de un departamento y actualiza su embed',
        ),
      )
      .addStringOption((o) =>
        o
          .setName('department')
          .setNameLocalizations(names('departamento'))
          .setDescription('Ticket department')
          .setDescriptionLocalizations(descriptions('Ticket department', 'Departamento de tickets'))
          .setRequired(true)
          .addChoices(
            { name: 'Ban appeal', value: 'appeal' },
            { name: 'Security report', value: 'report' },
            { name: 'Support', value: 'support' },
          ),
      )
      .addStringOption((o) =>
        o
          .setName('status')
          .setNameLocalizations(names('estado'))
          .setDescription('Department availability')
          .setDescriptionLocalizations(
            descriptions('Department availability', 'Disponibilidad del departamento'),
          )
          .setRequired(true)
          .addChoices({ name: 'Open', value: 'open' }, { name: 'Paused', value: 'paused' }),
      ),
  );

export const antiNukeCommand = new SlashCommandBuilder()
  .setName('antinuke')
  .setNameLocalizations(names('antinuke'))
  .setDescription('Run a safe 15-minute Anti-nuke test mode')
  .setDescriptionLocalizations(
    descriptions(
      'Run a safe 15-minute Anti-nuke test mode',
      'Ejecuta un modo de prueba Anti-nuke seguro durante 15 minutos',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((subcommand) =>
    subcommand
      .setName('delegate')
      .setNameLocalizations({ 'es-ES': 'delegar' })
      .setDescription('Owner only: let trusted admins apply restores and undo')
      .setDescriptionLocalizations(
        descriptions(
          'Owner only: let trusted admins apply restores and undo',
          'Solo propietario: permite a admins de confianza aplicar restauraciones y deshacer',
        ),
      )
      .addStringOption((option) =>
        option
          .setName('action')
          .setNameLocalizations({ 'es-ES': 'accion' })
          .setDescription('Grant, revoke or list')
          .setDescriptionLocalizations(
            descriptions('Grant, revoke or list', 'Conceder, retirar o listar'),
          )
          .setRequired(true)
          .addChoices(
            { name: 'Grant', value: 'grant', name_localizations: { 'es-ES': 'Conceder' } },
            { name: 'Revoke', value: 'revoke', name_localizations: { 'es-ES': 'Retirar' } },
            { name: 'List', value: 'list', name_localizations: { 'es-ES': 'Listar' } },
          ),
      )
      .addUserOption((option) =>
        option
          .setName('user')
          .setNameLocalizations({ 'es-ES': 'usuario' })
          .setDescription('Member to grant or revoke')
          .setDescriptionLocalizations(
            descriptions('Member to grant or revoke', 'Miembro al que conceder o retirar'),
          ),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('rollback-mode')
      .setNameLocalizations({ 'es-ES': 'modo-rollback' })
      .setDescription('Set automatic post-incident rollback mode')
      .setDescriptionLocalizations({
        'en-US': 'Set automatic post-incident rollback mode',
        'es-ES': 'Configura el modo de rollback posterior al incidente',
      })
      .addStringOption((option) =>
        option
          .setName('mode')
          .setDescription('Off, cleanup only, or cleanup and restore')
          .setDescriptionLocalizations(
            descriptions(
              'Off, cleanup only, or cleanup and restore',
              'Desactivado, solo limpieza, o limpieza y restauración',
            ),
          )
          .setRequired(true)
          .addChoices(
            { name: 'Off', value: 'off', name_localizations: { 'es-ES': 'Desactivado' } },
            {
              name: 'Cleanup only',
              value: 'cleanup',
              name_localizations: { 'es-ES': 'Solo limpieza' },
            },
            {
              name: 'Cleanup and restore',
              value: 'cleanup_and_restore',
              name_localizations: { 'es-ES': 'Limpieza y restauración' },
            },
          ),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('test-mode')
      .setNameLocalizations(names('modo_prueba'))
      .setDescription('Toggle owner-inclusive, forced dry-run testing for 15 minutes')
      .setDescriptionLocalizations(
        descriptions(
          'Toggle owner-inclusive, forced dry-run testing for 15 minutes',
          'Activa o detiene una prueba de 15 minutos que incluye al propietario y fuerza dry-run',
        ),
      ),
  );

export const raidModeCommand = new SlashCommandBuilder()
  .setName('raidmode')
  .setNameLocalizations(names('modo-raid'))
  .setDescription('Temporary raid modes')
  .setDescriptionLocalizations(descriptions('Temporary raid modes', 'Modos temporales anti-raid'))
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('announce')
      .setNameLocalizations(names('anuncio'))
      .setDescription('Expect a join spike: raise join thresholds, keep cluster detection')
      .setDescriptionLocalizations(
        descriptions(
          'Expect a join spike: raise join thresholds, keep cluster detection',
          'Esperas muchas entradas: sube umbrales y mantiene la detección de grupos',
        ),
      )
      .addStringOption((o) =>
        o
          .setName('duration')
          .setNameLocalizations(names('duracion'))
          .setDescription('For example 30m or 2h (max 24h)')
          .setDescriptionLocalizations(
            descriptions('For example 30m or 2h (max 24h)', 'Por ejemplo 30m o 2h (máx. 24h)'),
          )
          .setRequired(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('off')
      .setNameLocalizations(names('desactivar'))
      .setDescription('End announcement mode now')
      .setDescriptionLocalizations(
        descriptions('End announcement mode now', 'Termina el modo anuncio ahora'),
      ),
  );

export const banEvasionCommand = new SlashCommandBuilder()
  .setName('banevasion')
  .setNameLocalizations(names('evasion-baneo'))
  .setDescription('Per-server ban-evasion alerts')
  .setDescriptionLocalizations(
    descriptions('Per-server ban-evasion alerts', 'Alertas de evasión de baneo en este servidor'),
  )
  .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('status')
      .setNameLocalizations(names('estado'))
      .setDescription('Show ban-evasion detection status')
      .setDescriptionLocalizations(
        descriptions('Show ban-evasion detection status', 'Muestra el estado de la detección'),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('autoban')
      .setNameLocalizations(names('autoban'))
      .setDescription('Opt in or out of auto-ban for very strong matches (off by default)')
      .setDescriptionLocalizations(
        descriptions(
          'Opt in or out of auto-ban for very strong matches (off by default)',
          'Activa o desactiva el auto-ban para coincidencias muy fuertes (desactivado por defecto)',
        ),
      )
      .addBooleanOption((o) =>
        o
          .setName('enabled')
          .setNameLocalizations(names('activado'))
          .setDescription('On or off')
          .setDescriptionLocalizations(descriptions('On or off', 'Activado o desactivado'))
          .setRequired(true),
      ),
  );

export const raidCommand = new SlashCommandBuilder()
  .setName('raid')
  .setNameLocalizations(names('raid'))
  .setDescription('Configure Raid Mode monitoring')
  .setDescriptionLocalizations(
    descriptions(
      'Configure Raid Mode monitoring',
      'Configura la vigilancia anti-raid y el bloqueo preventivo',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('on')
      .setNameLocalizations(names('activar'))
      .setDescription('Enable Raid Mode')
      .setDescriptionLocalizations(descriptions('Enable Raid Mode', 'Activa Raid Mode'))
      .addIntegerOption((o) =>
        o
          .setName('join_threshold')
          .setDescription('Joins needed to detect a burst (default 8)')
          .setDescriptionLocalizations(
            descriptions(
              'Joins needed to detect a burst (default 8)',
              'Entradas necesarias para detectar un pico (por defecto 8)',
            ),
          )
          .setMinValue(2)
          .setMaxValue(50),
      )
      .addIntegerOption((o) =>
        o
          .setName('window_seconds')
          .setDescription('Join window in seconds (default 10)')
          .setDescriptionLocalizations(
            descriptions(
              'Join window in seconds (default 10)',
              'Ventana de entradas en segundos (por defecto 10)',
            ),
          )
          .setMinValue(5)
          .setMaxValue(60),
      )
      .addIntegerOption((o) =>
        o
          .setName('min_account_age_days')
          .setDescription('Minimum account age in days (default 7)')
          .setDescriptionLocalizations(
            descriptions(
              'Minimum account age in days (default 7)',
              'Antigüedad mínima de la cuenta en días (por defecto 7)',
            ),
          )
          .setMinValue(0)
          .setMaxValue(365),
      )
      .addChannelOption((o) =>
        o
          .setName('log_channel')
          .setDescription('Channel for Raid Mode alerts')
          .setDescriptionLocalizations(
            descriptions('Channel for Raid Mode alerts', 'Canal para las alertas de Raid Mode'),
          )
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      )
      .addBooleanOption((o) =>
        o
          .setName('auto_lockdown')
          .setDescription('Automatically lock on a detected join burst (default off)')
          .setDescriptionLocalizations(
            descriptions(
              'Automatically lock on a detected join burst (default off)',
              'Bloquear automáticamente ante un pico de entradas (por defecto no)',
            ),
          ),
      )
      .addStringOption((o) =>
        o
          .setName('new_account_action')
          .setDescription('Response to accounts below the age limit')
          .setDescriptionLocalizations(
            descriptions(
              'Response to accounts below the age limit',
              'Respuesta a cuentas por debajo de la antigüedad mínima',
            ),
          )
          .addChoices(
            {
              name: 'Alerts only',
              value: 'alert_only',
              name_localizations: { 'es-ES': 'Solo alertas' },
            },
            {
              name: '10-minute timeout',
              value: 'timeout',
              name_localizations: { 'es-ES': 'Aislamiento de 10 minutos' },
            },
          ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('off')
      .setNameLocalizations(names('desactivar'))
      .setDescription('Disable Raid Mode')
      .setDescriptionLocalizations(descriptions('Disable Raid Mode', 'Desactiva Raid Mode')),
  )
  .addSubcommand((s) =>
    s
      .setName('config')
      .setNameLocalizations(names('config'))
      .setDescription('Configure message and webhook flood protection')
      .setDescriptionLocalizations(
        descriptions(
          'Configure message and webhook flood protection',
          'Configura la protección contra inundaciones de mensajes y webhooks',
        ),
      )
      .addIntegerOption((o) =>
        o
          .setName('mention_limit')
          .setDescription('AutoMod mention total limit (default 5)')
          .setDescriptionLocalizations(
            descriptions(
              'AutoMod mention total limit (default 5)',
              'Límite total de menciones en AutoMod (por defecto 5)',
            ),
          )
          .setMinValue(1)
          .setMaxValue(50),
      )
      .addBooleanOption((o) =>
        o
          .setName('mention_protection_enabled')
          .setDescription('Enable native mention spam protection')
          .setDescriptionLocalizations(
            descriptions(
              'Enable native mention spam protection',
              'Activa la protección nativa contra spam de menciones',
            ),
          ),
      )
      .addIntegerOption((o) =>
        o
          .setName('message_threshold')
          .setDescription('Messages in the burst window (default 6)')
          .setDescriptionLocalizations(
            descriptions(
              'Messages in the burst window (default 6)',
              'Mensajes en la ventana de ráfaga (por defecto 6)',
            ),
          )
          .setMinValue(2)
          .setMaxValue(30),
      )
      .addIntegerOption((o) =>
        o
          .setName('message_window')
          .setDescription('Burst window in seconds (default 5)')
          .setDescriptionLocalizations(
            descriptions(
              'Burst window in seconds (default 5)',
              'Ventana de ráfaga en segundos (por defecto 5)',
            ),
          )
          .setMinValue(2)
          .setMaxValue(60),
      )
      .addIntegerOption((o) =>
        o
          .setName('repeat_threshold')
          .setDescription('Identical messages (default 4)')
          .setDescriptionLocalizations(
            descriptions('Identical messages (default 4)', 'Mensajes idénticos (por defecto 4)'),
          )
          .setMinValue(2)
          .setMaxValue(20),
      )
      .addIntegerOption((o) =>
        o
          .setName('repeat_window')
          .setDescription('Repeated-message window in seconds (default 10)')
          .setDescriptionLocalizations(
            descriptions(
              'Repeated-message window in seconds (default 10)',
              'Ventana de mensajes repetidos en segundos (por defecto 10)',
            ),
          )
          .setMinValue(2)
          .setMaxValue(60),
      )
      .addIntegerOption((o) =>
        o
          .setName('timeout_minutes')
          .setDescription('Timeout in minutes; 0 disables it (default 10)')
          .setDescriptionLocalizations(
            descriptions(
              'Timeout in minutes; 0 disables it (default 10)',
              'Aislamiento en minutos; 0 lo desactiva (por defecto 10)',
            ),
          )
          .setMinValue(0)
          .setMaxValue(1440),
      )
      .addIntegerOption((o) =>
        o
          .setName('webhook_threshold')
          .setDescription('Webhook messages in its window (default 6)')
          .setDescriptionLocalizations(
            descriptions(
              'Webhook messages in its window (default 6)',
              'Mensajes de webhook en su ventana (por defecto 6)',
            ),
          )
          .setMinValue(2)
          .setMaxValue(30),
      )
      .addIntegerOption((o) =>
        o
          .setName('webhook_window')
          .setDescription('Webhook window in seconds (default 5)')
          .setDescriptionLocalizations(
            descriptions(
              'Webhook window in seconds (default 5)',
              'Ventana de webhook en segundos (por defecto 5)',
            ),
          )
          .setMinValue(2)
          .setMaxValue(60),
      )
      .addStringOption((o) =>
        o
          .setName('webhook_action')
          .setDescription('Webhook spam response')
          .setDescriptionLocalizations(
            descriptions('Webhook spam response', 'Respuesta al spam de webhooks'),
          )
          .addChoices(
            {
              name: 'Delete webhook',
              value: 'delete-webhook',
              name_localizations: { 'es-ES': 'Borrar webhook' },
            },
            {
              name: 'Alert only',
              value: 'alert_only',
              name_localizations: { 'es-ES': 'Solo alerta' },
            },
          ),
      )
      .addBooleanOption((o) =>
        o
          .setName('message_flood_enabled')
          .setDescription('Enable or disable message flood detection')
          .setDescriptionLocalizations(
            descriptions(
              'Enable or disable message flood detection',
              'Activa o desactiva la detección de flood de mensajes',
            ),
          ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('automod-on')
      .setNameLocalizations(names('automodactivar'))
      .setDescription('Create or update native Discord anti-raid AutoMod rules')
      .setDescriptionLocalizations(
        descriptions(
          'Create or update native Discord anti-raid AutoMod rules',
          'Crea o actualiza las reglas nativas de AutoMod anti-raid de Discord',
        ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('automod-off')
      .setNameLocalizations(names('automoddesactivar'))
      .setDescription('Remove Hexguard-managed anti-raid AutoMod rules')
      .setDescriptionLocalizations(
        descriptions(
          'Remove Hexguard-managed anti-raid AutoMod rules',
          'Elimina las reglas anti-raid de AutoMod gestionadas por Hexguard',
        ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('status')
      .setNameLocalizations(names('estado'))
      .setDescription('Show Raid Mode status')
      .setDescriptionLocalizations(
        descriptions('Show Raid Mode status', 'Muestra el estado de Raid Mode'),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('honeypot-on')
      .setNameLocalizations(names('trampa-activar'))
      .setDescription('Turn a channel into a spam-bot trap (off by default)')
      .setDescriptionLocalizations(
        descriptions(
          'Turn a channel into a spam-bot trap (off by default)',
          'Convierte un canal en trampa para bots de spam (desactivado por defecto)',
        ),
      )
      .addChannelOption((o) =>
        o
          .setName('channel')
          .setNameLocalizations(names('canal'))
          .setDescription('Trap channel (nobody should post here)')
          .setDescriptionLocalizations(
            descriptions(
              'Trap channel (nobody should post here)',
              'Canal trampa (nadie debería escribir aquí)',
            ),
          )
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      )
      .addStringOption((o) =>
        o
          .setName('action')
          .setNameLocalizations(names('accion'))
          .setDescription('What happens to whoever posts (default timeout)')
          .setDescriptionLocalizations(
            descriptions(
              'What happens to whoever posts (default timeout)',
              'Qué pasa con quien escriba (por defecto timeout)',
            ),
          )
          .addChoices(
            { name: 'Timeout', value: 'timeout', name_localizations: { 'es-ES': 'Timeout' } },
            {
              name: 'Softban (ban + unban, purges last hour)',
              value: 'softban',
              name_localizations: { 'es-ES': 'Softban (ban + unban, borra la última hora)' },
            },
          ),
      )
      .addIntegerOption((o) =>
        o
          .setName('timeout_minutes')
          .setNameLocalizations(names('minutos_timeout'))
          .setDescription('Timeout length in minutes (1–10080; default 60)')
          .setDescriptionLocalizations(
            descriptions(
              'Timeout length in minutes (1–10080; default 60)',
              'Duración del timeout en minutos (1–10080; por defecto 60)',
            ),
          )
          .setMinValue(1)
          .setMaxValue(10080),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('honeypot-off')
      .setNameLocalizations(names('trampa-desactivar'))
      .setDescription('Turn the trap channel off')
      .setDescriptionLocalizations(
        descriptions('Turn the trap channel off', 'Desactiva el canal trampa'),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('honeypot-status')
      .setNameLocalizations(names('trampa-estado'))
      .setDescription('Show the trap channel settings')
      .setDescriptionLocalizations(
        descriptions('Show the trap channel settings', 'Muestra la configuración del canal trampa'),
      ),
  );
export const panicCommand = new SlashCommandBuilder()
  .setName('panic')
  .setNameLocalizations(names('panico'))
  .setDescription('Emergency mode for 15-60 min that restores itself')
  .setDescriptionLocalizations(
    descriptions(
      'Emergency mode for 15-60 min that restores itself',
      'Modo emergencia de 15-60 min que se restaura solo',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) => {
    s.setName('start')
      .setNameLocalizations(names('activar'))
      .setDescription('Lock channels, strict Join Gate, zero-tolerance Anti-nuke')
      .setDescriptionLocalizations(
        descriptions(
          'Lock channels, strict Join Gate, zero-tolerance Anti-nuke',
          'Bloquea canales, Join Gate estricto y Anti-nuke a tolerancia cero',
        ),
      )
      .addIntegerOption((o) =>
        o
          .setName('minutes')
          .setNameLocalizations(names('minutos'))
          .setDescription('How long before everything restores')
          .setDescriptionLocalizations(
            descriptions('How long before everything restores', 'Cuánto dura antes de restaurarse'),
          )
          .setRequired(true)
          .addChoices(
            { name: '15', value: 15 },
            { name: '30', value: 30 },
            { name: '60', value: 60 },
          ),
      )
      .addBooleanOption((o) =>
        o
          .setName('lock_all')
          .setNameLocalizations(names('bloquear_todo'))
          .setDescription('Lock every text channel (when no channel is picked)')
          .setDescriptionLocalizations(
            descriptions(
              'Lock every text channel (when no channel is picked)',
              'Bloquea todos los canales de texto (si no eliges ninguno)',
            ),
          ),
      )
      .addBooleanOption((o) =>
        o
          .setName('join_gate_strict')
          .setNameLocalizations(names('join_gate_estricto'))
          .setDescription('Send every new member through the Join Gate (default yes)')
          .setDescriptionLocalizations(
            descriptions(
              'Send every new member through the Join Gate (default yes)',
              'Todos los nuevos pasan por el Join Gate (por defecto sí)',
            ),
          ),
      )
      .addBooleanOption((o) =>
        o
          .setName('zero_tolerance')
          .setNameLocalizations(names('tolerancia_cero'))
          .setDescription('One destructive action triggers Anti-nuke (default yes)')
          .setDescriptionLocalizations(
            descriptions(
              'One destructive action triggers Anti-nuke (default yes)',
              'Una acción destructiva activa Anti-nuke (por defecto sí)',
            ),
          ),
      );
    for (let n = 1; n <= 5; n += 1)
      s.addChannelOption((o) =>
        o
          .setName('channel_' + n)
          .setNameLocalizations(names('canal_' + n))
          .setDescription('Channel to lock')
          .setDescriptionLocalizations(descriptions('Channel to lock', 'Canal que bloquear'))
          .addChannelTypes(
            ChannelType.GuildText,
            ChannelType.GuildAnnouncement,
            ChannelType.GuildForum,
          ),
      );
    return s;
  })
  .addSubcommand((s) =>
    s
      .setName('end')
      .setNameLocalizations(names('terminar'))
      .setDescription('End panic now and restore everything')
      .setDescriptionLocalizations(
        descriptions('End panic now and restore everything', 'Termina el pánico y restaura todo'),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('status')
      .setNameLocalizations(names('estado'))
      .setDescription('Show panic and strict mode timers')
      .setDescriptionLocalizations(
        descriptions('Show panic and strict mode timers', 'Muestra pánico y modo estricto'),
      ),
  );

export const foundingClaimCommand = new SlashCommandBuilder()
  .setName('founding-claim')
  .setNameLocalizations(names('reclamar-founding'))
  .setDescription('Claim a Founding 100 spot for this server (owner only)')
  .setDescriptionLocalizations(
    descriptions(
      'Claim a Founding 100 spot for this server (owner only)',
      'Reclama una plaza Founding 100 para este servidor (solo dueño)',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild);

export const drillCommand = new SlashCommandBuilder()
  .setName('drill')
  .setNameLocalizations(names('simulacro'))
  .setDescription('Safe live fire-drill on a disposable channel (owner only)')
  .setDescriptionLocalizations(
    descriptions(
      'Safe live fire-drill on a disposable channel (owner only)',
      'Simulacro real y seguro en un canal desechable (solo dueño)',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild);

export const lockdownCommand = new SlashCommandBuilder()
  .setName('lockdown')
  .setNameLocalizations(names('bloqueo'))
  .setDescription('Apply or undo a temporary server lockdown')
  .setDescriptionLocalizations(
    descriptions(
      'Apply or undo a temporary server lockdown',
      'Activa o deshace un bloqueo temporal',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('on')
      .setNameLocalizations(names('activar'))
      .setDescription('Block writing and pause invites for 30 minutes')
      .setDescriptionLocalizations(
        descriptions(
          'Block writing and pause invites for 30 minutes',
          'Bloquea escritura y pausa invitaciones durante 30 minutos',
        ),
      )
      .addStringOption((o) =>
        o
          .setName('level')
          .setNameLocalizations(names('nivel'))
          .setDescription('Panic level: sets auto-revert (S1 60 min, S2 30 min, S3 15 min)')
          .setDescriptionLocalizations(
            descriptions(
              'Panic level: sets auto-revert (S1 60 min, S2 30 min, S3 15 min)',
              'Nivel de pánico: fija la reversión automática (S1 60 min, S2 30 min, S3 15 min)',
            ),
          )
          .addChoices(
            {
              name: 'S1 · critical (60 min)',
              value: 'S1',
              name_localizations: { 'es-ES': 'S1 · crítico (60 min)' },
            },
            {
              name: 'S2 · nuke (30 min)',
              value: 'S2',
              name_localizations: { 'es-ES': 'S2 · nuke (30 min)' },
            },
            {
              name: 'S3 · contained (15 min)',
              value: 'S3',
              name_localizations: { 'es-ES': 'S3 · contenido (15 min)' },
            },
          ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('off')
      .setNameLocalizations(names('desactivar'))
      .setDescription('Undo the active lockdown and restore previous settings')
      .setDescriptionLocalizations(
        descriptions(
          'Undo the active lockdown and restore previous settings',
          'Deshace el bloqueo y restaura los ajustes anteriores',
        ),
      ),
  );

export const botScreeningCommand = new SlashCommandBuilder()
  .setName('botscreening')
  .setNameLocalizations(names('revisionbots'))
  .setDescription('Configure screening for newly added bots')
  .setDescriptionLocalizations(
    descriptions(
      'Configure screening for newly added bots',
      'Configura la vigilancia de nuevos bots',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('on')
      .setNameLocalizations(names('activar'))
      .setDescription('Enable Bot Screening (alerts only by default)')
      .setDescriptionLocalizations(
        descriptions(
          'Enable Bot Screening (alerts only by default)',
          'Activa Bot Screening (solo alertas por defecto)',
        ),
      )
      .addBooleanOption((o) =>
        o
          .setName('auto_quarantine')
          .setDescription(
            'Remove manageable roles when dangerous permissions are detected (opt-in)',
          )
          .setDescriptionLocalizations(
            descriptions(
              'Remove manageable roles when dangerous permissions are detected (opt-in)',
              'Retira los roles gestionables si se detectan permisos peligrosos (opcional)',
            ),
          ),
      )
      .addBooleanOption((o) =>
        o
          .setName('ignore_owner_added')
          .setDescription(
            'Never automatically act on bots added by the server owner (default true)',
          )
          .setDescriptionLocalizations(
            descriptions(
              'Never automatically act on bots added by the server owner (default true)',
              'No actuar automáticamente sobre bots añadidos por el propietario (activado por defecto)',
            ),
          ),
      )
      .addChannelOption((o) =>
        o
          .setName('log_channel')
          .setDescription('Optional channel for screening alerts')
          .setDescriptionLocalizations(
            descriptions(
              'Optional channel for screening alerts',
              'Canal opcional para alertas de vigilancia',
            ),
          )
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('off')
      .setNameLocalizations(names('desactivar'))
      .setDescription('Disable Bot Screening and automatic quarantine')
      .setDescriptionLocalizations(
        descriptions(
          'Disable Bot Screening and automatic quarantine',
          'Desactiva Bot Screening y la cuarentena automática',
        ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('status')
      .setNameLocalizations(names('estado'))
      .setDescription('Show Bot Screening configuration')
      .setDescriptionLocalizations(
        descriptions(
          'Show Bot Screening configuration',
          'Muestra la configuración de Bot Screening',
        ),
      ),
  );

export const setupCommand = new SlashCommandBuilder()
  .setName('setup')
  .setNameLocalizations(names('configurar'))
  .setDescription('Start the guided server security setup')
  .setDescriptionLocalizations(
    descriptions(
      'Start the guided server security setup',
      'Inicia el asistente guiado de configuración de seguridad',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addBooleanOption((o) =>
    o
      .setName('quick')
      .setNameLocalizations(names('rapido'))
      .setDescription('One-click recommended setup: #hex-logs, Anti-nuke, Anti-raid, snapshots')
      .setDescriptionLocalizations(
        descriptions(
          'One-click recommended setup: #hex-logs, Anti-nuke, Anti-raid, snapshots',
          'Configuración recomendada en 1 clic: #hex-logs, Anti-nuke, Anti-raid, snapshots',
        ),
      ),
  );

export const ghostPingsCommand = new SlashCommandBuilder()
  .setName('ghost-pings')
  .setNameLocalizations(names('ghost-pings'))
  .setDescription('Opt in to short-lived Ghost Ping detection')
  .setDescriptionLocalizations(
    descriptions(
      'Opt in to short-lived Ghost Ping detection',
      'Activa la detección temporal de ghost pings',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('on')
      .setNameLocalizations(names('activar'))
      .setDescription('Enable detection and choose its alert channel')
      .setDescriptionLocalizations(
        descriptions(
          'Enable detection and choose its alert channel',
          'Activa la detección y elige el canal de alertas',
        ),
      )
      .addChannelOption((o) =>
        o
          .setName('log_channel')
          .setNameLocalizations(names('canal_registro'))
          .setDescription('Channel for Ghost Ping alerts')
          .setDescriptionLocalizations(
            descriptions('Channel for Ghost Ping alerts', 'Canal para alertas de ghost pings'),
          )
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setRequired(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('off')
      .setNameLocalizations(names('desactivar'))
      .setDescription('Disable Ghost Ping detection')
      .setDescriptionLocalizations(
        descriptions('Disable Ghost Ping detection', 'Desactiva la detección de ghost pings'),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('status')
      .setNameLocalizations(names('estado'))
      .setDescription('Show Ghost Ping detection status')
      .setDescriptionLocalizations(
        descriptions(
          'Show Ghost Ping detection status',
          'Muestra el estado de la detección de ghost pings',
        ),
      ),
  );

export const playbookCommand = new SlashCommandBuilder()
  .setName('playbook')
  .setNameLocalizations(names('playbook'))
  .setDescription('Preview and confirm a reversible security playbook')
  .setDescriptionLocalizations(
    descriptions(
      'Preview and confirm a reversible security playbook',
      'Previsualiza y confirma un playbook de seguridad reversible',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('preview')
      .setNameLocalizations(names('previsualizar'))
      .setDescription('Preview a named playbook')
      .setDescriptionLocalizations(
        descriptions('Preview a named playbook', 'Previsualiza un playbook'),
      )
      .addStringOption((o) =>
        o
          .setName('name')
          .setNameLocalizations(names('nombre'))
          .setDescription('Playbook to preview')
          .setDescriptionLocalizations(
            descriptions('Playbook to preview', 'Playbook que quieres previsualizar'),
          )
          .addChoices(
            {
              name: 'Contain nuke',
              name_localizations: { 'es-ES': 'Contener nuke', 'es-419': 'Contener nuke' },
              value: 'contain-nuke',
            },
            {
              name: 'Contain raid',
              name_localizations: { 'es-ES': 'Contener raid', 'es-419': 'Contener raid' },
              value: 'contain-raid',
            },
            {
              name: 'Suspicious bot',
              name_localizations: { 'es-ES': 'Bot sospechoso', 'es-419': 'Bot sospechoso' },
              value: 'suspicious-bot',
            },
          )
          .setRequired(true),
      )
      .addUserOption((o) =>
        o
          .setName('target')
          .setNameLocalizations(names('objetivo'))
          .setDescription('Human target for nuke containment or bot target for screening')
          .setDescriptionLocalizations(
            descriptions(
              'Human target for nuke containment or bot target for screening',
              'Objetivo humano para nuke o bot para vigilancia',
            ),
          ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('undo')
      .setNameLocalizations(names('deshacer'))
      .setDescription('Undo a previously applied playbook by its run ID')
      .setDescriptionLocalizations(
        descriptions(
          'Undo a previously applied playbook by its run ID',
          'Deshace un playbook aplicado mediante su ID de ejecución',
        ),
      )
      .addStringOption((o) =>
        o
          .setName('run_id')
          .setNameLocalizations(names('id_ejecucion'))
          .setDescription('Run ID shown after a playbook is applied')
          .setDescriptionLocalizations(
            descriptions(
              'Run ID shown after a playbook is applied',
              'ID mostrado al aplicar el playbook',
            ),
          )
          .setRequired(true)
          .setAutocomplete(true),
      ),
  );

export const joinGateCommand = new SlashCommandBuilder()
  .setName('joingate')
  .setNameLocalizations(names('controlacceso'))
  .setDescription('Configure opt-in member verification')
  .setDescriptionLocalizations(
    descriptions(
      'Configure opt-in member verification',
      'Configura la verificación opcional de miembros',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('on')
      .setNameLocalizations(names('activar'))
      .setDescription('Enable member verification (opt-in)')
      .setDescriptionLocalizations(
        descriptions('Enable member verification (opt-in)', 'Activa la verificación de miembros'),
      )
      .addChannelOption((o) =>
        o
          .setName('channel')
          .setNameLocalizations(names('canal'))
          .setDescription('Verification channel')
          .setDescriptionLocalizations(
            descriptions('Verification channel', 'Canal de verificación'),
          )
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setRequired(true),
      )
      .addRoleOption((o) =>
        o
          .setName('pending_role')
          .setNameLocalizations(names('rol_pendiente'))
          .setDescription('Existing Pending role (created automatically if omitted)')
          .setDescriptionLocalizations(
            descriptions(
              'Existing Pending role (created automatically if omitted)',
              'Rol Pending existente (se crea automáticamente si se omite)',
            ),
          ),
      )
      .addIntegerOption((o) =>
        o
          .setName('timeout_minutes')
          .setNameLocalizations(names('minutos_limite'))
          .setDescription('Timeout before alert (1–1440; default 30)')
          .setDescriptionLocalizations(
            descriptions(
              'Timeout before alert (1–1440; default 30)',
              'Tiempo antes del aviso (1–1440; por defecto 30)',
            ),
          )
          .setMinValue(1)
          .setMaxValue(1440),
      )
      .addBooleanOption((o) =>
        o
          .setName('kick_on_timeout')
          .setNameLocalizations(names('expulsar_tras_limite'))
          .setDescription('Kick members who fail the check or time out (default false)')
          .setDescriptionLocalizations(
            descriptions(
              'Kick members who fail the check or time out (default false)',
              'Expulsa a quien falle la prueba o agote el tiempo (desactivado por defecto)',
            ),
          ),
      )
      .addBooleanOption((o) =>
        o
          .setName('risk_only')
          .setNameLocalizations(names('solo_riesgo'))
          .setDescription('Only gate risky joins (new account, default avatar, join burst)')
          .setDescriptionLocalizations(
            descriptions(
              'Only gate risky joins (new account, default avatar, join burst)',
              'Solo filtra entradas de riesgo (cuenta nueva, avatar por defecto, oleada)',
            ),
          ),
      )
      .addIntegerOption((o) =>
        o
          .setName('risk_threshold')
          .setNameLocalizations(names('umbral_riesgo'))
          .setDescription('Risk points needed to gate a join (1–6; default 3)')
          .setDescriptionLocalizations(
            descriptions(
              'Risk points needed to gate a join (1–6; default 3)',
              'Puntos de riesgo para filtrar una entrada (1–6; por defecto 3)',
            ),
          )
          .setMinValue(1)
          .setMaxValue(6),
      )
      .addBooleanOption((o) =>
        o
          .setName('challenge')
          .setNameLocalizations(names('reto'))
          .setDescription('Ask a short question in a pop-up before verifying (default on)')
          .setDescriptionLocalizations(
            descriptions(
              'Ask a short question in a pop-up before verifying (default on)',
              'Hace una pregunta corta en una ventana antes de verificar (activado por defecto)',
            ),
          ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('off')
      .setNameLocalizations(names('desactivar'))
      .setDescription('Disable Join Gate and remove Pending from members')
      .setDescriptionLocalizations(
        descriptions(
          'Disable Join Gate and remove Pending from members',
          'Desactiva Join Gate y retira Pending de los miembros',
        ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('status')
      .setNameLocalizations(names('estado'))
      .setDescription('Show Join Gate configuration')
      .setDescriptionLocalizations(
        descriptions('Show Join Gate configuration', 'Muestra la configuración de Join Gate'),
      ),
  );

export const autoModPhishingCommand = new SlashCommandBuilder()
  .setName('automod-phishing')
  .setNameLocalizations(names('automodphishing'))
  .setDescription('Preview and manage native Discord phishing/scam AutoMod rules')
  .setDescriptionLocalizations(
    descriptions(
      'Preview and manage native Discord phishing/scam AutoMod rules',
      'Previsualiza y gestiona reglas nativas de AutoMod contra phishing y estafas',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('preview')
      .setNameLocalizations(names('previsualizar'))
      .setDescription('Preview curated phishing/scam rules before applying')
      .setDescriptionLocalizations(
        descriptions(
          'Preview curated phishing/scam rules before applying',
          'Previsualiza reglas seleccionadas contra phishing y estafas',
        ),
      )
      .addStringOption((o) =>
        o
          .setName('action')
          .setNameLocalizations(names('accion'))
          .setDescription('Native AutoMod response')
          .setDescriptionLocalizations(
            descriptions('Native AutoMod response', 'Respuesta nativa de AutoMod'),
          )
          .setRequired(true)
          .addChoices(
            { name: 'Block matching messages', value: 'block' },
            { name: 'Alert moderators only', value: 'alert' },
            { name: 'Block and alert', value: 'block_and_alert' },
          ),
      )
      .addChannelOption((o) =>
        o
          .setName('alert_channel')
          .setNameLocalizations(names('canal_alertas'))
          .setDescription('Required for alert actions')
          .setDescriptionLocalizations(
            descriptions('Required for alert actions', 'Obligatorio para acciones de alerta'),
          )
          .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('remove')
      .setNameLocalizations(names('eliminar'))
      .setDescription('Remove only AutoMod rules created by Hexguard')
      .setDescriptionLocalizations(
        descriptions(
          'Remove only AutoMod rules created by Hexguard',
          'Elimina únicamente las reglas de AutoMod creadas por Hexguard',
        ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('status')
      .setNameLocalizations(names('estado'))
      .setDescription('Show Hexguard phishing AutoMod status')
      .setDescriptionLocalizations(
        descriptions(
          'Show Hexguard phishing AutoMod status',
          'Muestra el estado de AutoMod contra phishing de Hexguard',
        ),
      ),
  );

export const socQueueCommand = new SlashCommandBuilder()
  .setName('soc-queue')
  .setNameLocalizations(names('cola_soc'))
  .setDescription('Configure the private SOC incident queue')
  .setDescriptionLocalizations(
    descriptions(
      'Configure the private SOC incident queue',
      'Configura la cola privada de incidentes del SOC',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('setup')
      .setNameLocalizations(names('configurar'))
      .setDescription('Preview and secure a private SOC queue channel')
      .setDescriptionLocalizations(
        descriptions(
          'Preview and secure a private SOC queue channel',
          'Previsualiza y protege un canal privado para la cola SOC',
        ),
      )
      .addChannelOption((o) =>
        o
          .setName('channel')
          .setNameLocalizations(names('canal'))
          .setDescription('Text channel to secure and use as the SOC queue')
          .setDescriptionLocalizations(
            descriptions(
              'Text channel to secure and use as the SOC queue',
              'Canal de texto que se protegerá y usará como cola SOC',
            ),
          )
          .addChannelTypes(ChannelType.GuildText)
          .setRequired(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('disable')
      .setNameLocalizations(names('desactivar'))
      .setDescription('Disable queue mirroring without deleting cases or channel')
      .setDescriptionLocalizations(
        descriptions(
          'Disable queue mirroring without deleting cases or channel',
          'Desactiva la cola sin borrar casos ni el canal',
        ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('status')
      .setNameLocalizations(names('estado'))
      .setDescription('Show private SOC queue status')
      .setDescriptionLocalizations(
        descriptions('Show private SOC queue status', 'Muestra el estado de la cola SOC privada'),
      ),
  );

export const snapshotCommand = new SlashCommandBuilder()
  .setName('snapshot')
  .setNameLocalizations(names('snapshot'))
  .setDescription('Manage daily structure-only server snapshots')
  .setDescriptionLocalizations(
    descriptions(
      'Manage daily structure-only server snapshots',
      'Gestiona snapshots diarios de la estructura del servidor',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('enable')
      .setNameLocalizations(names('activar'))
      .setDescription('Opt in to daily snapshots (disabled by default)')
      .setDescriptionLocalizations(
        descriptions(
          'Opt in to daily snapshots (disabled by default)',
          'Activa los snapshots diarios (desactivados por defecto)',
        ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('disable')
      .setNameLocalizations(names('desactivar'))
      .setDescription('Disable automatic daily snapshots')
      .setDescriptionLocalizations(
        descriptions('Disable automatic daily snapshots', 'Desactiva los snapshots diarios'),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('now')
      .setNameLocalizations(names('ahora'))
      .setDescription('Save a structure-only snapshot now')
      .setDescriptionLocalizations(
        descriptions(
          'Save a structure-only snapshot now',
          'Guarda un snapshot de estructura ahora',
        ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('list')
      .setNameLocalizations(names('lista'))
      .setDescription('List the latest retained snapshots')
      .setDescriptionLocalizations(
        descriptions(
          'List the latest retained snapshots',
          'Lista los últimos snapshots conservados',
        ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('restore')
      .setNameLocalizations(names('restaurar'))
      .setDescription('Preview and confirm a guided restore from a snapshot')
      .setDescriptionLocalizations(
        descriptions(
          'Preview and confirm a guided restore from a snapshot',
          'Previsualiza y confirma una restauración guiada desde un snapshot',
        ),
      )
      .addIntegerOption((o) =>
        o
          .setName('number')
          .setNameLocalizations(names('numero'))
          .setDescription('Snapshot number from /snapshot list (1 = latest)')
          .setDescriptionLocalizations(
            descriptions(
              'Snapshot number from /snapshot list (1 = latest)',
              'Número del snapshot en /snapshot list (1 = el último)',
            ),
          )
          .setMinValue(1)
          .setMaxValue(7)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('export')
      .setNameLocalizations(names('exportar'))
      .setDescription('Owner only: download a structure-only JSON backup')
      .setDescriptionLocalizations(
        descriptions(
          'Owner only: download a structure-only JSON backup',
          'Solo propietario: descarga una copia JSON solo de estructura',
        ),
      )
      .addIntegerOption((option) =>
        option
          .setName('number')
          .setNameLocalizations(names('numero'))
          .setDescription('Snapshot number from /snapshot list (1 = latest)')
          .setDescriptionLocalizations(
            descriptions(
              'Snapshot number from /snapshot list (1 = latest)',
              'Número de /snapshot lista (1 = el más reciente)',
            ),
          )
          .setMinValue(1)
          .setMaxValue(7)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('status')
      .setNameLocalizations(names('estado'))
      .setDescription('Show snapshot opt-in and retention status')
      .setDescriptionLocalizations(
        descriptions(
          'Show snapshot opt-in and retention status',
          'Muestra el estado y la conservación de snapshots',
        ),
      ),
  );

export const whoCanCommand = new SlashCommandBuilder()
  .setName('whocan')
  .setNameLocalizations(names('quienpuede'))
  .setDescription('See every role, member and bot holding a dangerous permission')
  .setDescriptionLocalizations(
    descriptions(
      'See every role, member and bot holding a dangerous permission',
      'Mira qué roles, miembros y bots tienen un permiso peligroso',
    ),
  )
  .setDefaultMemberPermissions(manage)
  .setContexts(InteractionContextType.Guild)
  .addStringOption((o) =>
    o
      .setName('permission')
      .setNameLocalizations(names('permiso'))
      .setDescription('Permission to look up')
      .setDescriptionLocalizations(
        descriptions('Permission to look up', 'Permiso que quieres consultar'),
      )
      .setRequired(true)
      .addChoices(
        {
          name: 'Administrator',
          value: 'Administrator',
          name_localizations: { 'es-ES': 'Administrador' },
        },
        {
          name: 'Ban Members',
          value: 'BanMembers',
          name_localizations: { 'es-ES': 'Banear miembros' },
        },
        {
          name: 'Kick Members',
          value: 'KickMembers',
          name_localizations: { 'es-ES': 'Expulsar miembros' },
        },
        {
          name: 'Manage Roles',
          value: 'ManageRoles',
          name_localizations: { 'es-ES': 'Gestionar roles' },
        },
        {
          name: 'Manage Channels',
          value: 'ManageChannels',
          name_localizations: { 'es-ES': 'Gestionar canales' },
        },
        {
          name: 'Manage Webhooks',
          value: 'ManageWebhooks',
          name_localizations: { 'es-ES': 'Gestionar webhooks' },
        },
        {
          name: 'Manage Server',
          value: 'ManageGuild',
          name_localizations: { 'es-ES': 'Gestionar servidor' },
        },
      ),
  );

/** User-installable commands: work in servers (guild or user install), DMs and group DMs. */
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

export const commands = [
  joinGateCommand,
  autoModPhishingCommand,
  socQueueCommand,
  snapshotCommand,
  botScreeningCommand,
  playbookCommand,
  ghostPingsCommand,
  setupCommand,
  auditCommand,
  checkCommand,
  scoreCommand,
  reportCommand,
  fixCommand,
  settingsCommand,
  helpCommand,
  ticketsCommand,
  antiNukeCommand,
  raidCommand,
  raidModeCommand,
  banEvasionCommand,
  lockdownCommand,
  panicCommand,
  drillCommand,
  foundingClaimCommand,
  whoCanCommand,
  botCheckCommand,
  checkLinkCommand,
  checkInviteCommand,
  invitesCommand,
  historyCommand,
  webhooksCommand,
  automodPackCommand,
  staff2faCommand,
  scamTipsCommand,
  securityCommand,
];
