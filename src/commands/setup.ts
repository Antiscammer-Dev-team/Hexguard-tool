/** Setup and configuration commands. */
import { ChannelType, InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { manage, names, descriptions } from './helpers.js';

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
          .setDescription(
            'From /snapshot list. Omit the number to restore the latest non-incident snapshot',
          )
          .setDescriptionLocalizations(
            descriptions(
              'From /snapshot list. Omit the number to restore the latest non-incident snapshot',
              'De /snapshot list. Sin número, restaura el último snapshot que no sea de incidente',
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
