/** Safe moderation commands: the bot acts, so mod roles need no dangerous Discord permissions. */
import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { manage, names, descriptions } from './helpers.js';

const reason = (o: any) =>
  o
    .setName('reason')
    .setNameLocalizations(names('motivo'))
    .setDescription('Why (shown in the case and the audit log)')
    .setDescriptionLocalizations(
      descriptions(
        'Why (shown in the case and the audit log)',
        'Por qué (se guarda en el caso y en el registro de auditoría)',
      ),
    )
    .setMaxLength(400);

const member = (o: any, en: string, es: string) =>
  o
    .setName('user')
    .setNameLocalizations(names('usuario'))
    .setDescription(en)
    .setDescriptionLocalizations(descriptions(en, es))
    .setRequired(true);

export const banCommand = new SlashCommandBuilder()
  .setName('ban')
  .setNameLocalizations(names('banear'))
  .setDescription('Ban a member through Hexguard (mods need no Ban permission)')
  .setDescriptionLocalizations(
    descriptions(
      'Ban a member through Hexguard (mods need no Ban permission)',
      'Banea a un miembro con Hexguard (los mods no necesitan el permiso de banear)',
    ),
  )
  .setContexts(InteractionContextType.Guild)
  .addUserOption((o) => member(o, 'Who to ban', 'A quién banear'))
  .addStringOption((o) => reason(o))
  .addStringOption((o) =>
    o
      .setName('duration')
      .setNameLocalizations(names('duracion'))
      .setDescription('Temporary ban, e.g. 1d, 7d, 2w (empty = permanent)')
      .setDescriptionLocalizations(
        descriptions(
          'Temporary ban, e.g. 1d, 7d, 2w (empty = permanent)',
          'Baneo temporal, p. ej. 1d, 7d, 2w (vacío = permanente)',
        ),
      )
      .setMaxLength(12),
  )
  .addIntegerOption((o) =>
    o
      .setName('delete_days')
      .setNameLocalizations(names('borrar_dias'))
      .setDescription('Delete their messages from the last 0-7 days')
      .setDescriptionLocalizations(
        descriptions(
          'Delete their messages from the last 0-7 days',
          'Borra sus mensajes de los últimos 0-7 días',
        ),
      )
      .setMinValue(0)
      .setMaxValue(7),
  );

export const kickCommand = new SlashCommandBuilder()
  .setName('kick')
  .setNameLocalizations(names('expulsar'))
  .setDescription('Kick a member through Hexguard (mods need no Kick permission)')
  .setDescriptionLocalizations(
    descriptions(
      'Kick a member through Hexguard (mods need no Kick permission)',
      'Expulsa a un miembro con Hexguard (los mods no necesitan el permiso de expulsar)',
    ),
  )
  .setContexts(InteractionContextType.Guild)
  .addUserOption((o) => member(o, 'Who to kick', 'A quién expulsar'))
  .addStringOption((o) => reason(o));

export const timeoutCommand = new SlashCommandBuilder()
  .setName('timeout')
  .setNameLocalizations(names('aislar'))
  .setDescription('Time out a member through Hexguard, up to 28 days')
  .setDescriptionLocalizations(
    descriptions(
      'Time out a member through Hexguard, up to 28 days',
      'Aísla temporalmente a un miembro con Hexguard, hasta 28 días',
    ),
  )
  .setContexts(InteractionContextType.Guild)
  .addUserOption((o) => member(o, 'Who to time out', 'A quién aislar'))
  .addStringOption((o) =>
    o
      .setName('duration')
      .setNameLocalizations(names('duracion'))
      .setDescription('For how long, e.g. 10m, 2h, 3d (0 removes the timeout)')
      .setDescriptionLocalizations(
        descriptions(
          'For how long, e.g. 10m, 2h, 3d (0 removes the timeout)',
          'Cuánto tiempo, p. ej. 10m, 2h, 3d (0 quita el aislamiento)',
        ),
      )
      .setRequired(true)
      .setMaxLength(12),
  )
  .addStringOption((o) => reason(o));

export const unbanCommand = new SlashCommandBuilder()
  .setName('unban')
  .setNameLocalizations(names('desbanear'))
  .setDescription('Lift a ban through Hexguard')
  .setDescriptionLocalizations(
    descriptions('Lift a ban through Hexguard', 'Quita un baneo con Hexguard'),
  )
  .setContexts(InteractionContextType.Guild)
  .addStringOption((o) =>
    o
      .setName('user_id')
      .setNameLocalizations(names('id_usuario'))
      .setDescription('The banned user ID')
      .setDescriptionLocalizations(descriptions('The banned user ID', 'El ID del usuario baneado'))
      .setRequired(true)
      .setMinLength(17)
      .setMaxLength(20),
  )
  .addStringOption((o) => reason(o));

const caseNumber = (o: any) =>
  o
    .setName('number')
    .setNameLocalizations(names('numero'))
    .setDescription('Case number')
    .setDescriptionLocalizations(descriptions('Case number', 'Número del caso'))
    .setRequired(true)
    .setMinValue(1);

export const caseCommand = new SlashCommandBuilder()
  .setName('case')
  .setNameLocalizations(names('caso'))
  .setDescription('Look up and annotate moderation cases')
  .setDescriptionLocalizations(
    descriptions('Look up and annotate moderation cases', 'Consulta y anota casos de moderación'),
  )
  .setContexts(InteractionContextType.Guild)
  .addSubcommand((s) =>
    s
      .setName('view')
      .setNameLocalizations(names('ver'))
      .setDescription('Show one case')
      .setDescriptionLocalizations(descriptions('Show one case', 'Muestra un caso'))
      .addIntegerOption((o) => caseNumber(o)),
  )
  .addSubcommand((s) =>
    s
      .setName('history')
      .setNameLocalizations(names('historial'))
      .setDescription("A member's latest cases")
      .setDescriptionLocalizations(
        descriptions("A member's latest cases", 'Los últimos casos de un miembro'),
      )
      .addUserOption((o) => member(o, 'Whose cases', 'De quién')),
  )
  .addSubcommand((s) =>
    s
      .setName('note')
      .setNameLocalizations(names('nota'))
      .setDescription('Add a private staff note to a case')
      .setDescriptionLocalizations(
        descriptions('Add a private staff note to a case', 'Añade una nota interna a un caso'),
      )
      .addIntegerOption((o) => caseNumber(o))
      .addStringOption((o) =>
        o
          .setName('text')
          .setNameLocalizations(names('texto'))
          .setDescription('The note')
          .setDescriptionLocalizations(descriptions('The note', 'La nota'))
          .setRequired(true)
          .setMaxLength(400),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('reason')
      .setNameLocalizations(names('motivo'))
      .setDescription("Change a case's reason")
      .setDescriptionLocalizations(
        descriptions("Change a case's reason", 'Cambia el motivo de un caso'),
      )
      .addIntegerOption((o) => caseNumber(o))
      .addStringOption((o) => reason(o).setRequired(true)),
  );

export const modRolesCommand = new SlashCommandBuilder()
  .setName('modroles')
  .setNameLocalizations(names('rolesmod'))
  .setDescription('Choose which roles can moderate through Hexguard')
  .setDescriptionLocalizations(
    descriptions(
      'Choose which roles can moderate through Hexguard',
      'Elige qué roles pueden moderar con Hexguard',
    ),
  )
  .setContexts(InteractionContextType.Guild)
  .setDefaultMemberPermissions(manage)
  .addSubcommand((s) =>
    s
      .setName('add')
      .setNameLocalizations(names('anadir'))
      .setDescription('Let a role moderate through Hexguard')
      .setDescriptionLocalizations(
        descriptions('Let a role moderate through Hexguard', 'Deja que un rol modere con Hexguard'),
      )
      .addRoleOption((o) =>
        o
          .setName('role')
          .setNameLocalizations(names('rol'))
          .setDescription('The role')
          .setDescriptionLocalizations(descriptions('The role', 'El rol'))
          .setRequired(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('remove')
      .setNameLocalizations(names('quitar'))
      .setDescription('Stop a role from moderating')
      .setDescriptionLocalizations(
        descriptions('Stop a role from moderating', 'Quita a un rol la moderación'),
      )
      .addRoleOption((o) =>
        o
          .setName('role')
          .setNameLocalizations(names('rol'))
          .setDescription('The role')
          .setDescriptionLocalizations(descriptions('The role', 'El rol'))
          .setRequired(true),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('notices')
      .setNameLocalizations(names('avisos'))
      .setDescription('Turn reason DMs and appeals on or off')
      .setDescriptionLocalizations(
        descriptions(
          'Turn reason DMs and appeals on or off',
          'Activa o desactiva los DMs con el motivo y las apelaciones',
        ),
      )
      .addBooleanOption((o) =>
        o
          .setName('dm')
          .setDescription('DM the member the reason before the action')
          .setDescriptionLocalizations(
            descriptions(
              'DM the member the reason before the action',
              'Enviar al miembro el motivo por DM antes de la medida',
            ),
          ),
      )
      .addBooleanOption((o) =>
        o
          .setName('appeals')
          .setNameLocalizations(names('apelaciones'))
          .setDescription('Add an appeal button to ban and timeout DMs')
          .setDescriptionLocalizations(
            descriptions(
              'Add an appeal button to ban and timeout DMs',
              'Añadir un botón de apelación a los DMs de baneo y aislamiento',
            ),
          ),
      ),
  )
  .addSubcommand((s) =>
    s
      .setName('list')
      .setNameLocalizations(names('lista'))
      .setDescription('Show the mod roles')
      .setDescriptionLocalizations(descriptions('Show the mod roles', 'Muestra los roles de mod')),
  );
