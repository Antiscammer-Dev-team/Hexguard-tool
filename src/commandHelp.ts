import { EmbedBuilder } from 'discord.js';
type CommandLike = { toJSON: () => any };
export function buildHelpEmbed(commands: CommandLike[], spanish = false): EmbedBuilder {
  const lines = commands.map((command) => {
    const item = command.toJSON() as any;
    const name = spanish ? (item.name_localizations?.['es-ES'] ?? item.name) : item.name;
    const description = spanish
      ? (item.description_localizations?.['es-ES'] ?? item.description)
      : item.description;
    // Only subcommands (1) and groups (2) are listed; plain options belong to their command.
    const subcommands = (item.options ?? [])
      .filter((option: any) => option.type === 1 || option.type === 2)
      .map((option: any) => {
        const subName = spanish
          ? (option.name_localizations?.['es-ES'] ?? option.name)
          : option.name;
        const subDescription = spanish
          ? (option.description_localizations?.['es-ES'] ?? option.description)
          : option.description;
        return '  • /' + name + ' ' + subName + ' — ' + subDescription;
      });
    return ['**/' + name + '** — ' + description, ...subcommands].join('\n');
  });
  return new EmbedBuilder()
    .setTitle(spanish ? 'Hexguard · ayuda' : 'Hexguard · command help')
    .setDescription(lines.join('\n\n').slice(0, 4000))
    .setColor(0x172b3a);
}
