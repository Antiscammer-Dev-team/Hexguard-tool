import 'dotenv/config';
import { REST, Routes } from 'discord.js';
import { commands } from './commands.js';

const { DISCORD_TOKEN, CLIENT_ID, GUILD_ID } = process.env;
if (!DISCORD_TOKEN || !CLIENT_ID || !GUILD_ID) throw new Error('Faltan DISCORD_TOKEN, CLIENT_ID o GUILD_ID');
await new REST()
  .setToken(DISCORD_TOKEN)
  .put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), {
    body: commands.map((command) => command.toJSON()),
  });
console.log(commands.length + ' comandos registrados en', GUILD_ID);
