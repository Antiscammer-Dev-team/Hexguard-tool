import { describe, it, expect } from 'vitest';
import * as commandExports from '../src/commands.js';
import {
  commands,
  antiNukeCommand,
  auditCommand,
  ticketsCommand,
  setupCommand,
  snapshotCommand,
} from '../src/commands.js';
import { buildHelpEmbed, buildHelpMenu, helpCategoryOf } from '../src/commandHelp.js';
import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { INVITE_LINKS } from '../src/invite-permissions.js';

describe('slash command registry', () => {
  it('registers every exported slash command builder, including tickets', () => {
    const exportedCommands = Object.entries(commandExports).filter(
      ([name, value]) => name.endsWith('Command') && value instanceof SlashCommandBuilder,
    );

    expect(exportedCommands.length).toBeGreaterThan(0);
    for (const [, command] of exportedCommands) expect(commands).toContain(command);
    expect(commands.map((command) => command.name)).toContain('tickets');
  });

  it('registers the opt-in structure snapshot command and all management subcommands', () => {
    const json = snapshotCommand.toJSON();
    expect(json.options?.map((option) => option.name)).toEqual([
      'enable',
      'disable',
      'now',
      'list',
      'restore',
      'export',
      'status',
    ]);
    expect(commands).toContain(snapshotCommand);
  });

  it('registers the guided setup command without configuration side effects', () => {
    const json = setupCommand.toJSON();
    expect(json.name).toBe('setup');
    expect(json.name_localizations?.['es-ES']).toBe('configurar');
    expect(
      json.options?.map((option) => [option.name, option.type, option.required ?? false]),
    ).toEqual([['quick', 5, false]]);
    expect(json.options?.[0]?.name_localizations?.['es-ES']).toBe('rapido');
    expect(commands).toContain(setupCommand);
  });

  it('registers the owner-only Anti-nuke test-mode command', () => {
    const json = antiNukeCommand.toJSON();
    expect(json.name).toBe('antinuke');
    expect(json.options?.map((option) => option.name)).toEqual([
      'delegate',
      'rollback-mode',
      'test-mode',
    ]);
    const rollback = json.options?.find((option) => option.name === 'rollback-mode') as any;
    expect(rollback?.name_localizations?.['es-ES']).toBe('modo-rollback');
    expect(rollback?.options?.[0].choices?.map((choice: any) => choice.value)).toEqual([
      'off',
      'cleanup',
      'cleanup_and_restore',
    ]);
    expect(
      json.options?.find((option) => option.name === 'test-mode')?.name_localizations?.['es-ES'],
    ).toBe('modo_prueba');
    expect(commands).toContain(antiNukeCommand);
  });

  it('removes the redundant audit category subcommand', () => {
    expect(auditCommand.toJSON().options?.map((option) => option.name)).not.toContain('category');
  });

  it('uses guild contexts and Spanish command name localizations', () => {
    for (const command of commands) {
      const json = command.toJSON();
      expect(json.contexts).toContain(InteractionContextType.Guild);
      expect(json.name_localizations?.['es-ES']).toBeTruthy();
      expect(json.description_localizations?.['es-ES']).toBeTruthy();
    }
  });

  it('registers bilingual tickets setup and status subcommands', () => {
    const json = ticketsCommand.toJSON();
    expect(json.name_localizations?.['es-ES']).toBe('tickets');
    expect(json.options?.map((option) => option.name)).toEqual(['setup', 'status']);
    const setup = json.options?.find((option) => option.name === 'setup');
    const reports = setup?.options?.find((option) => option.name === 'reports');
    const support = setup?.options?.find((option) => option.name === 'support');
    expect(reports?.name_localizations?.['es-ES']).toBe('informes');
    expect(support?.name_localizations?.['es-ES']).toBe('soporte');
    expect(json.options?.[1].options?.map((option) => option.name)).toEqual([
      'department',
      'status',
    ]);
    for (const subcommand of json.options ?? []) {
      if (subcommand.type !== 1) continue;
      for (const option of subcommand.options ?? []) {
        expect(option.name_localizations?.['es-ES']).toBeTruthy();
      }
    }
  });

  it('generates /help from the registered command builders', () => {
    const help = buildHelpEmbed(commands, true);
    const description = help.data.description ?? '';
    for (const command of commands)
      expect(description).toContain(command.toJSON().name_localizations?.['es-ES'] ?? command.name);
  });

  it('shows the Full invite in /help only when Manage Server is missing', () => {
    const english = buildHelpEmbed(commands, false, 'overview', true).data.description ?? '';
    const spanish = buildHelpEmbed(commands, true, 'overview', true).data.description ?? '';
    const normal = buildHelpEmbed(commands, false, 'overview', false).data.description ?? '';
    expect(english).toContain('[Full invite](' + INVITE_LINKS.full + ')');
    expect(spanish).toContain('[Invitación Full](' + INVITE_LINKS.full + ')');
    expect(normal).not.toContain(INVITE_LINKS.full);
  });

  it('splits /help into category pages that all fit Discord limits', () => {
    for (const spanish of [false, true])
      for (const category of [
        'overview',
        'protection',
        'recovery',
        'setup',
        'audit',
        'tickets',
      ] as const) {
        const description = buildHelpEmbed(commands, spanish, category).data.description ?? '';
        expect(description.length).toBeGreaterThan(0);
        expect(description.length).toBeLessThanOrEqual(4000);
      }
    for (const command of commands)
      expect(
        buildHelpEmbed(commands, false, helpCategoryOf(command.name)).data.description,
      ).toContain('/' + command.name);
    expect(buildHelpMenu(true).toJSON().components[0]).toMatchObject({ custom_id: 'help:menu' });
  });
});
