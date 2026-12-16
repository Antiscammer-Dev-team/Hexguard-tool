import { REST, Routes } from 'discord.js';
import { commands } from './commands.js';
export async function registerCommands(
  rest: Pick<REST, 'put'>,
  clientId: string,
  logger: Pick<Console, 'log' | 'error'> = console,
): Promise<number | null> {
  const body = commands.map((command) => command.toJSON());
  try {
    await rest.put(Routes.applicationCommands(clientId), { body });
    logger.log(`Comandos globales registrados: ${body.length}`);
    return body.length;
  } catch (error) {
    logger.error('Error al registrar los comandos globales:', error);
    return null;
  }
}
