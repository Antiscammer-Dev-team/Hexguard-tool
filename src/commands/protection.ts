/** Protection commands: anti-nuke, raid, panic, drill, lockdown, bot screening. */
import {
  ChannelType,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { manage, names, descriptions } from './helpers.js';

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
