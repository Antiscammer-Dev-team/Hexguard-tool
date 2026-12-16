import { describe, it, expect } from 'vitest';
import * as commandExports from '../src/commands.js';
import { commands, auditCommand } from '../src/commands.js';
import { buildHelpEmbed } from '../src/commandHelp.js';
import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
describe('slash command registry', () => {
  it('registers every exported slash command builder, including tickets', () => {
    const exportedCommands = Object.entries(commandExports).filter(
      ([name, value]) => name.endsWith('Command') && value instanceof SlashCommandBuilder,
    );

    expect(exportedCommands.length).toBeGreaterThan(0);
    for (const [, command] of exportedCommands) expect(commands).toContain(command);
    expect(commands.map((command) => command.name)).toContain('tickets');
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
  it('generates /help from the registered command builders', () => {
    const help = buildHelpEmbed(commands, true);
    const description = help.data.description ?? '';
    for (const command of commands)
      expect(description).toContain(command.toJSON().name_localizations?.['es-ES'] ?? command.name);
  });
});
