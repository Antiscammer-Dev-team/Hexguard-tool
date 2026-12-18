import { EmbedBuilder } from 'discord.js';
type CommandLike = { toJSON: () => any };
export function buildHelpEmbed(commands: CommandLike[], spanish = false): EmbedBuilder {
  const full = renderLines(commands, spanish, false).join('\n\n');
  const text =
    full.length <= 4000 ? full : renderLines(commands, spanish, true).join('\n\n').slice(0, 4000);
  return new EmbedBuilder()
    .setTitle(spanish ? 'Hexguard · ayuda' : 'Hexguard · command help')
    .setDescription(text)
    .setColor(0x172b3a);
}

function renderLines(commands: CommandLike[], spanish: boolean, compact: boolean): string[] {
  return commands.map((command) => {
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
        return compact
          ? '`' + subName + '`'
          : '  • /' + name + ' ' + subName + ' — ' + subDescription;
      });
    if (compact)
      return (
        '**/' +
        name +
        '** — ' +
        description +
        (subcommands.length ? '\n  ' + subcommands.join(' · ') : '')
      );
    return ['**/' + name + '** — ' + description, ...subcommands].join('\n');
  });
}
