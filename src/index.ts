import "dotenv/config";
import { startHealthServer } from "./health.js";
import { Client, Events, GatewayIntentBits, MessageFlags, PermissionFlagsBits, REST } from "discord.js";
import { collect } from "./collect.js";
import { runAudit } from "./audit.js";
import { buildEmbeds } from "./embed.js";
import { auditCommand } from "./commands.js";
import { registerCommands } from "./registerCommands.js";

const token = process.env.DISCORD_TOKEN;
if (!token) throw new Error("Falta DISCORD_TOKEN en .env");

if (process.env.REGISTER_COMMANDS === "true") {
  const clientId = process.env.CLIENT_ID;
  if (!clientId) {
    console.warn("REGISTER_COMMANDS=true, pero falta CLIENT_ID; se omite el registro.");
  } else {
    void registerCommands(new REST().setToken(token), clientId);
  }
}

const presences = process.env.ENABLE_PRESENCES === "true";
const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers];
if (presences) intents.push(GatewayIntentBits.GuildPresences);
const client = new Client({ intents });
client.once(Events.ClientReady, c => console.log(`Conectado como ${c.user.tag}`));
client.on(Events.InteractionCreate, async i => {
  if (!i.isChatInputCommand() || i.commandName !== "audit" || !i.inGuild() || !i.guild) return;
  if (!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await i.reply({ content: "Necesitas el permiso Gestionar servidor.", flags: MessageFlags.Ephemeral });
    return;
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const snap = await collect(i.guild, presences);
    await i.editReply({ embeds: buildEmbeds(i.guild.name, runAudit(snap)) });
  } catch (e) {
    console.error(e);
    await i.editReply("No he podido completar la auditoría. Revisa Server Members Intent y los permisos del bot.");
  }
});
startHealthServer();
client.login(token);
