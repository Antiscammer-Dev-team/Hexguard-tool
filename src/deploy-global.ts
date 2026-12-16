import 'dotenv/config';
import { REST } from 'discord.js';
import { registerCommands } from './registerCommands.js';

const { DISCORD_TOKEN, CLIENT_ID } = process.env;

if (!DISCORD_TOKEN) throw new Error('Falta DISCORD_TOKEN');
if (!CLIENT_ID) {
  console.warn('Falta CLIENT_ID; no se pueden registrar los comandos globales.');
} else {
  await registerCommands(new REST().setToken(DISCORD_TOKEN), CLIENT_ID);
}
