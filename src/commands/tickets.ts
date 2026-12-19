/** Tickets command. */
import { ChannelType, InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { manage, names, descriptions } from './helpers.js';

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
