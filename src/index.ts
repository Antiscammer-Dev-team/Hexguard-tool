import "dotenv/config";
import {startHealthServer} from "./health.js";
import {Client,Events,GatewayIntentBits,MessageFlags,PermissionFlagsBits,REST,AttachmentBuilder} from "discord.js";
import {collect} from "./collect.js";
import {filterFindings,runAudit} from "./audit.js";
import {buildEmbeds} from "./embed.js";
import {commands} from "./commands.js";
import {registerCommands} from "./registerCommands.js";
const token=process.env.DISCORD_TOKEN;if(!token)throw new Error("Falta DISCORD_TOKEN en .env");
if(process.env.REGISTER_COMMANDS==="true"){const clientId=process.env.CLIENT_ID;if(!clientId)console.warn("REGISTER_COMMANDS=true, pero falta CLIENT_ID; se omite el registro.");else void registerCommands(new REST().setToken(token),clientId)}
const presences=process.env.ENABLE_PRESENCES==="true";const intents=[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers];if(presences)intents.push(GatewayIntentBits.GuildPresences);
const client=new Client({intents});
client.once(Events.ClientReady,c=>console.log(`Conectado como ${c.user.tag}`));
client.on(Events.InteractionCreate,async i=>{
 if(!i.isChatInputCommand()||!i.inGuild()||!i.guild)return;
 if(!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)){await i.reply({content:"Necesitas el permiso Gestionar servidor.",flags:MessageFlags.Ephemeral});return}
 await i.deferReply({flags:MessageFlags.Ephemeral});
 try{
  if(i.commandName==="help"){await i.editReply("**Hexguard · auditoría de configuración de seguridad**\n/audit full · /audit category · /check role · /check channel · /score · /report export · /fix · /settings · /help");return}
  if(i.commandName==="fix"){await i.editReply("El modo de arreglos con vista previa, confirmación y registro se implementará en la siguiente fase. Esta versión no modifica el servidor.");return}
  const snap=await collect(i.guild,presences);const result=runAudit(snap);
  if(i.commandName==="audit"){
   const sub=i.options.getSubcommand();const category=sub==="category"?i.options.getString("category",true):(sub==="full"?null:sub);
   const findings=category?filterFindings(result.findings,category as "roles"|"channels"|"bots"|"webhooks"|"settings"):result.findings;
   await i.editReply({embeds:buildEmbeds(i.guild.name,{score:result.score,findings})});return
  }
  if(i.commandName==="score"){await i.editReply(`**Puntuación de configuración: ${result.score}/100**\n${result.findings.filter(f=>f.severity==="critical").length} críticos · ${result.findings.filter(f=>f.severity==="warning").length} avisos · ${result.findings.filter(f=>f.severity==="ok").length} correctos.\nPonderación según severidad y alcance de roles.`);return}
  if(i.commandName==="report"&&i.options.getSubcommand()==="export"){const file=new AttachmentBuilder(Buffer.from(JSON.stringify({server:i.guild.name,generatedAt:new Date().toISOString(),score:result.score,findings:result.findings},null,2)),{name:"hexguard-audit.json"});await i.editReply({content:"Informe de auditoría exportado. Solo contiene datos de configuración.",files:[file]});return}
  if(i.commandName==="settings"){await i.editReply(`**Ajustes del servidor**\nVerificación: ${snap.verificationLevel}/4\n2FA moderación: ${snap.mfaLevel??"no disponible"}\nFiltro explícito: ${snap.explicitContentFilter??"no disponible"}\nAutoMod: ${snap.automodRules??"no disponible"} reglas\nNotificaciones: ${snap.defaultMessageNotifications??"no disponible"}\nComunidad: ${snap.communityEnabled?"activada":"no activada"}\nWebhooks: ${snap.webhookCount??"no disponible"} · Integraciones: ${snap.integrationNames?.length??"no disponible"}`);return}
  if(i.commandName==="check"){
   const sub=i.options.getSubcommand();
   if(sub==="role"){const role=i.options.getRole("role",true);const data=snap.roles.find(r=>r.id===role.id);await i.editReply(data?`**Rol: ${data.name}**\nMiembros: ${data.memberCount}\nPosición: ${data.position}\nPermisos: ${data.permissions.join(", ")||"ninguno"}\nHallazgos relacionados: ${result.findings.filter(f=>f.title.includes(data.name)).length}`:"No se pudo recuperar el rol.");return}
   const channel=i.options.getChannel("channel",true);const data=snap.channels.find(c=>c.id===channel.id);await i.editReply(data?`**Canal: #${data.name}**\nOverwrites: ${data.overwrites.length}\n${data.overwrites.map(o=>`${o.type} ${o.targetId}: +${o.allow.join(", ")} / -${o.deny.join(", ")}`).join("\n").slice(0,1400)}`:"No se pudo recuperar el canal.");return
  }
 }catch(e){console.error(e);if(i.deferred||i.replied)await i.editReply("No se pudo completar la consulta. Comprueba los permisos del bot y los intents necesarios.");}
});
startHealthServer();client.login(token);
