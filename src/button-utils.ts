import { ActionRowBuilder, ButtonBuilder, ComponentType, type TopLevelComponent } from 'discord.js';

/** Copies a message's button rows with every button disabled, so used buttons can't be pressed again. */
export function disableAllButtons(
  rows: readonly TopLevelComponent[],
): ActionRowBuilder<ButtonBuilder>[] {
  const out: ActionRowBuilder<ButtonBuilder>[] = [];
  for (const row of rows) {
    if (row.type !== ComponentType.ActionRow) continue;
    const buttons = row.components
      .filter((c) => c.type === ComponentType.Button)
      .map((c) => ButtonBuilder.from(c.toJSON() as never).setDisabled(true));
    if (buttons.length) out.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons));
  }
  return out;
}
