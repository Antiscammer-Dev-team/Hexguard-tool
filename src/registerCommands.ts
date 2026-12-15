import { REST, Routes } from "discord.js";
import { auditCommand } from "./commands.js";

export async function registerCommands(
  rest: Pick<REST, "put">,
  clientId: string,
  logger: Pick<Console, "log" | "error"> = console,
): Promise<number | null> {
  const commands = [auditCommand.toJSON()];

  try {
    await rest.put(Routes.applicationCommands(clientId), { body: commands });
    logger.log(`Comandos globales registrados: ${commands.length}`);
    return commands.length;
  } catch (error) {
    logger.error("Error al registrar los comandos globales:", error);
    return null;
  }
}
