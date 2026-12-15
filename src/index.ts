import "dotenv/config";
import {startHealthServer} from "./health.js";
import {ActionRowBuilder,AttachmentBuilder,ButtonBuilder,ButtonStyle,ChannelType,Client,EmbedBuilder,Events,GatewayIntentBits,MessageFlags,PermissionFlagsBits,PermissionsBitField,REST,type ButtonInteraction,type Guild} from "discord.js";
import {collect} from "./collect.js";
import {filterFindings,runAudit} from "./audit.js";
import {buildEmbeds} from "./embed.js";
import {commands} from "./commands.js";
import {registerCommands} from "./registerCommands.js";
import {buildFixActions,type FixAction,type GuildSetting} from "./fix.js";

const token=process.env.DISCORD_TOKEN;if(!token)throw new Error("Falta DISCORD_TOKEN en .env");
if(process.env.REGISTER_COMMANDS==="true"){const clientId=process.env.CLIENT_ID;if(!clientId)console.warn("REGISTER_COMMANDS=true, pero falta CLIENT_ID; se omite el registro.");else void registerCommands(new REST().setToken(token),clientId)}
const presences=process.env.ENABLE_PRESENCES==="true";const intents=[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers];if(presences)intents.push(GatewayIntentBits.GuildPresences);
const client=new Client({intents});
client.once(Events.ClientReady,c=>console.log("Conectado como "+c.user.tag));

type AppliedFix=
 | {kind:"guild-setting";setting:GuildSetting;before:number;after:number;title:string}
 | {kind:"role-permissions";roleId:string;before:string;after:string;title:string};
type PendingFix={guildId:string;userId:string;logChannelId:string;actions:FixAction[];createdAt:number};
type PendingUndo={guildId:string;userId:string;logChannelId:string;applied:AppliedFix;createdAt:number};
const pendingFixes=new Map<string,PendingFix>();
const auditReports=new Map<string,{guildName:string;findings:ReturnType<typeof runAudit>["findings"]}>();
const pendingUndos=new Map<string,PendingUndo>();
const FIX_TTL=10*60*1000;

function getGuildSetting(guild:Guild,setting:GuildSetting):number{
 if(setting==="explicitContentFilter")return guild.explicitContentFilter;
 if(setting==="defaultMessageNotifications")return guild.defaultMessageNotifications;
 return guild.afkTimeout;
}
async function setGuildSetting(guild:Guild,setting:GuildSetting,value:number,reason:string){
 if(setting==="explicitContentFilter")return guild.setExplicitContentFilter(value as 0|1|2,reason);
 if(setting==="defaultMessageNotifications")return guild.setDefaultMessageNotifications(value as 0|1,reason);
 return guild.setAFKTimeout(value,reason);
}
async function getLogChannel(guild:Guild,id:string){
 const channel=await guild.channels.fetch(id);
 if(!channel||!channel.isTextBased()||!("send" in channel))throw new Error("El canal de registro ya no existe o no admite mensajes.");
 const me=guild.members.me??await guild.members.fetchMe();
 if(!me.permissionsIn(channel).has([PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.EmbedLinks]))throw new Error("El bot necesita Ver canal, Enviar mensajes e Insertar enlaces en el canal de registro.");
 return channel as typeof channel & {send:(payload:{embeds:EmbedBuilder[]})=>Promise<unknown>};
}
async function applyAction(guild:Guild,action:FixAction,userId:string):Promise<AppliedFix>{
 const reason="Hexguard: cambio confirmado por "+userId;
 if(action.kind==="guild-setting"){
  const current=getGuildSetting(guild,action.setting);
  if(current!==action.before)throw new Error("El ajuste cambió desde la vista previa. Ejecuta /fix de nuevo.");
  await setGuildSetting(guild,action.setting,action.after,reason);
  return{kind:"guild-setting",setting:action.setting,before:action.before,after:action.after,title:action.title};
 }
 const role=await guild.roles.fetch(action.roleId);
 if(!role)throw new Error("El rol ya no existe.");
 const me=guild.members.me??await guild.members.fetchMe();
 if(!me.permissions.has(PermissionFlagsBits.ManageRoles)||!role.editable)throw new Error("Para este cambio el bot necesita Gestionar roles y una jerarquía superior al rol seleccionado.");
 const flags=action.permissions.map(name=>PermissionFlagsBits[name as keyof typeof PermissionFlagsBits]);
 const before=role.permissions.bitfield;
 const after=role.permissions.remove(...flags).bitfield;
 if(before===after)throw new Error("Los permisos ya cambiaron desde la vista previa. Ejecuta /fix de nuevo.");
 await role.setPermissions(after,reason);
 return{kind:"role-permissions",roleId:role.id,before:before.toString(),after:after.toString(),title:action.title};
}
async function undoAction(guild:Guild,applied:AppliedFix,userId:string){
 const reason="Hexguard: reversión confirmada por "+userId;
 if(applied.kind==="guild-setting"){
  if(getGuildSetting(guild,applied.setting)!==applied.after)throw new Error("El ajuste cambió después de la corrección; no se sobrescribirá el cambio más reciente.");
  await setGuildSetting(guild,applied.setting,applied.before,reason);
  return;
 }
 const role=await guild.roles.fetch(applied.roleId);
 if(!role)throw new Error("El rol ya no existe.");
 const me=guild.members.me??await guild.members.fetchMe();
 if(!me.permissions.has(PermissionFlagsBits.ManageRoles)||!role.editable)throw new Error("El bot ya no puede gestionar este rol.");
 if(role.permissions.bitfield.toString()!==applied.after)throw new Error("Los permisos del rol cambiaron después de la corrección; no se sobrescribirán.");
 await role.setPermissions(BigInt(applied.before),reason);
}
function rowsForFixes(actions:FixAction[],token:string){
 const rows:ActionRowBuilder<ButtonBuilder>[]=[];
 for(let offset=0;offset<Math.min(actions.length,25);offset+=5){
  const row=new ActionRowBuilder<ButtonBuilder>();
  row.addComponents(actions.slice(offset,offset+5).map((action,index)=>new ButtonBuilder().setCustomId("fix:preview:"+token+":"+(offset+index)).setLabel("Fix "+(offset+index+1)).setStyle(ButtonStyle.Primary)));
  rows.push(row);
 }
 return rows;
}
async function handleFixButton(i:ButtonInteraction){
 if(!i.inGuild()||!i.guild)return;
 const parts=i.customId.split(":");const mode=parts[1];const token=parts[2];
 if(!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)){await i.reply({content:"Necesitas el permiso Gestionar servidor.",flags:MessageFlags.Ephemeral});return;}
 if(mode==="preview"){
  const index=Number(parts[3]);const pending=pendingFixes.get(token);
  if(!pending||pending.guildId!==i.guild.id||pending.userId!==i.user.id||Date.now()-pending.createdAt>FIX_TTL){pendingFixes.delete(token);await i.reply({content:"Esta vista previa ha caducado. Ejecuta /fix de nuevo.",flags:MessageFlags.Ephemeral});return;}
  const action=pending.actions[index];if(!action){await i.reply({content:"La acción ya no está disponible.",flags:MessageFlags.Ephemeral});return;}
  const confirm=new ButtonBuilder().setCustomId("fix:confirm:"+token+":"+index).setLabel("Confirm change").setStyle(ButtonStyle.Danger);
  const cancel=new ButtonBuilder().setCustomId("fix:cancel:"+token).setLabel("Cancel").setStyle(ButtonStyle.Secondary);
  await i.update({content:"**Preview — no changes have been made**\n\n"+action.title+"\n"+action.description+"\n\n**Log channel:** <#"+pending.logChannelId+">\n\nConfirm only if this exact change is intended.",components:[new ActionRowBuilder<ButtonBuilder>().addComponents(confirm,cancel)]});
  return;
 }
 if(mode==="cancel"){
  const pending=pendingFixes.get(token);if(!pending||pending.userId!==i.user.id){await i.reply({content:"Solo quien inició esta corrección puede cancelarla.",flags:MessageFlags.Ephemeral});return;}pendingFixes.delete(token);
  await i.update({content:"Cancelled. No server changes were made.",components:[]});return;
 }
 if(mode==="confirm"){
  const pending=pendingFixes.get(token);
  if(!pending||pending.guildId!==i.guild.id||pending.userId!==i.user.id||Date.now()-pending.createdAt>FIX_TTL){pendingFixes.delete(token);await i.reply({content:"Esta confirmación ha caducado. Ejecuta /fix de nuevo.",flags:MessageFlags.Ephemeral});return;}
  await i.deferUpdate();
  try{
   const index=Number(parts[3]);const action=pending.actions[index];if(!action)throw new Error("La acción ya no está disponible.");
   if(action.kind==="role-permissions"&&!i.memberPermissions.has(PermissionFlagsBits.ManageRoles))throw new Error("Tu cuenta necesita Gestionar roles para confirmar este cambio. No se ha modificado nada.");
   const log=await getLogChannel(i.guild,pending.logChannelId);
   const applied=await applyAction(i.guild,action,i.user.id);pendingFixes.delete(token);
   const undoToken=i.id+String(index);
   pendingUndos.set(undoToken,{guildId:i.guild.id,userId:i.user.id,logChannelId:pending.logChannelId,applied,createdAt:Date.now()});
   let logStatus="Logged in <#"+pending.logChannelId+">.";
   try{await log.send({embeds:[new EmbedBuilder().setTitle("Hexguard · change applied").setDescription("**"+applied.title+"**\nActor: <@"+i.user.id+">\nReversible action recorded.").setColor(0xe67e22).setTimestamp()]});}catch{logStatus="The change was applied, but the log message could not be delivered.";}
   const undo=new ButtonBuilder().setCustomId("fix:undo:"+undoToken).setLabel("Undo change").setStyle(ButtonStyle.Secondary);
   await i.message.edit({content:"**Change applied.**\n"+applied.title+"\n"+logStatus+" You can undo it if no one has changed the same setting or role since.",components:[new ActionRowBuilder<ButtonBuilder>().addComponents(undo)]});
  }catch(error){await i.message.edit({content:"**No change completed.** "+(error instanceof Error?error.message:"Unexpected error"),components:[]});}
  return;
 }
 if(mode==="undo"){
  const pending=pendingUndos.get(token);
  if(!pending||pending.guildId!==i.guild.id||pending.userId!==i.user.id||Date.now()-pending.createdAt>FIX_TTL){pendingUndos.delete(token);await i.reply({content:"La opción de deshacer ha caducado o ya no está disponible.",flags:MessageFlags.Ephemeral});return;}
  if(pending.applied.kind==="role-permissions"&&!i.memberPermissions.has(PermissionFlagsBits.ManageRoles)){await i.reply({content:"Necesitas Gestionar roles para deshacer este cambio.",flags:MessageFlags.Ephemeral});return;}
  await i.deferUpdate();
  try{
   const log=await getLogChannel(i.guild,pending.logChannelId);await undoAction(i.guild,pending.applied,i.user.id);pendingUndos.delete(token);
   let logStatus="The reversal was logged.";
   try{await log.send({embeds:[new EmbedBuilder().setTitle("Hexguard · change reverted").setDescription("**"+pending.applied.title+"**\nActor: <@"+i.user.id+">").setColor(0x2ecc71).setTimestamp()]});}catch{logStatus="The change was reverted, but the log message could not be delivered.";}
   await i.message.edit({content:"**Change reverted:** "+pending.applied.title+"\n"+logStatus,components:[]});
  }catch(error){await i.message.edit({content:"**Could not undo.** "+(error instanceof Error?error.message:"Unexpected error"),components:[]});}
 }
}

client.on(Events.InteractionCreate,async i=>{
 if(i.isButton()){
  if(i.customId.startsWith("fix:")){await handleFixButton(i);return;}
  if(i.customId.startsWith("audit:all:")){
   const reportId=i.customId.slice("audit:all:".length);const report=auditReports.get(reportId);
   if(!report){await i.reply({content:"Este informe ha caducado. Ejecuta /audit de nuevo.",flags:MessageFlags.Ephemeral});return;}
   const lines=report.findings.map((finding,index)=>`${index+1}. [${finding.severity.toUpperCase()}] ${finding.title}\n${finding.detail}${finding.fixHint?"\n↳ "+finding.fixHint:""}`);
   const chunks:string[]=[];let current="";
   for(const line of lines){if(current.length+line.length+2>1850){chunks.push(current);current="";}current+=(current?"\n\n":"")+line;}
   if(current)chunks.push(current);
   await i.reply({content:"**Todos los hallazgos · "+report.guildName+"**\n"+(chunks[0]??"No hay hallazgos."),flags:MessageFlags.Ephemeral});
   for(let page=1;page<chunks.length;page++)await i.followUp({content:"**Hallazgos · continuación "+(page+1)+"/"+chunks.length+"**\n"+chunks[page],flags:MessageFlags.Ephemeral});
   return;
  }
  return;
 }
 if(!i.isChatInputCommand()||!i.inGuild()||!i.guild)return;
 if(!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)){await i.reply({content:"Necesitas el permiso Gestionar servidor.",flags:MessageFlags.Ephemeral});return}
 await i.deferReply({flags:MessageFlags.Ephemeral});
 try{
  if(i.commandName==="help"){await i.editReply("**Hexguard · auditoría de configuración de seguridad**\n/audit full · /audit category · /check role · /check channel · /score · /report export · /fix · /settings · /help");return}
  if(i.commandName==="fix"){
   const logChannel=i.options.getChannel("log_channel",true);
   if(logChannel.type!==ChannelType.GuildText&&logChannel.type!==ChannelType.GuildAnnouncement){await i.editReply("Selecciona un canal de texto del servidor.");return}
   const snap=await collect(i.guild,presences);const actions=buildFixActions(snap);
   if(!actions.length){await i.editReply("No hay correcciones automáticas reversibles disponibles en esta auditoría. Los demás hallazgos requieren revisión manual.");return}
   const token=i.id;pendingFixes.set(token,{guildId:i.guild.id,userId:i.user.id,logChannelId:logChannel.id,actions,createdAt:Date.now()});
   const rows=rowsForFixes(actions,token);
   await i.editReply({content:actions.length+" reversible fix(es) available.\nChoose a finding to inspect its exact change. Nothing is changed until you press Confirm.\n\nLog channel: <#"+logChannel.id+">\n\nOnly the selected action's additional permissions are checked at confirmation time."+ (actions.length>25?"\nShowing the first 25 of "+actions.length+" actions. Rerun /fix for remaining actions.":""),components:rows});
   return;
  }
  const snap=await collect(i.guild,presences);const result=runAudit(snap);
  if(i.commandName==="audit"){
   const sub=i.options.getSubcommand();const category=sub==="category"?i.options.getString("category",true):(sub==="full"?null:sub);
   const findings=category?filterFindings(result.findings,category as "roles"|"channels"|"bots"|"webhooks"|"settings"):result.findings;
   auditReports.set(i.id,{guildName:i.guild.name,findings});
   const showAll=new ButtonBuilder().setCustomId("audit:all:"+i.id).setLabel("Ver todos los hallazgos").setStyle(ButtonStyle.Secondary);
   await i.editReply({embeds:buildEmbeds(i.guild.name,{score:result.score,findings}),components:[new ActionRowBuilder<ButtonBuilder>().addComponents(showAll)]});return
  }
  if(i.commandName==="score"){await i.editReply("**Puntuación de configuración: "+result.score+"/100**\n"+result.findings.filter(f=>f.severity==="critical").length+" críticos · "+result.findings.filter(f=>f.severity==="warning").length+" avisos · "+result.findings.filter(f=>f.severity==="ok").length+" correctos.\nPonderación según severidad y alcance de roles.");return}
  if(i.commandName==="report"&&i.options.getSubcommand()==="export"){const file=new AttachmentBuilder(Buffer.from(JSON.stringify({server:i.guild.name,generatedAt:new Date().toISOString(),score:result.score,findings:result.findings},null,2)),{name:"hexguard-audit.json"});await i.editReply({content:"Informe de auditoría exportado. Solo contiene datos de configuración.",files:[file]});return}
  if(i.commandName==="settings"){await i.editReply("**Ajustes del servidor**\nVerificación: "+snap.verificationLevel+"/4\n2FA moderación: "+(snap.mfaLevel??"no disponible")+"\nFiltro explícito: "+(snap.explicitContentFilter??"no disponible")+"\nAutoMod: "+(snap.automodRules??"no disponible")+" reglas\nNotificaciones: "+(snap.defaultMessageNotifications??"no disponible")+"\nComunidad: "+(snap.communityEnabled?"activada":"no activada")+"\nWebhooks: "+(snap.webhookCount??"no disponible")+" · Integraciones: "+(snap.integrationNames?.length??"no disponible"));return}
  if(i.commandName==="check"){
   const sub=i.options.getSubcommand();
   if(sub==="role"){const role=i.options.getRole("role",true);const data=snap.roles.find(r=>r.id===role.id);await i.editReply(data?"**Rol: "+data.name+"**\nMiembros: "+data.memberCount+"\nPosición: "+data.position+"\nPermisos: "+(data.permissions.join(", ")||"ninguno")+"\nHallazgos relacionados: "+result.findings.filter(f=>f.title.includes(data.name)).length:"No se pudo recuperar el rol.");return}
   const channel=i.options.getChannel("channel",true);const data=snap.channels.find(c=>c.id===channel.id);await i.editReply(data?"**Canal: #"+data.name+"**\nOverwrites: "+data.overwrites.length+"\n"+data.overwrites.map(o=>o.type+" "+o.targetId+": +"+o.allow.join(", ")+" / -"+o.deny.join(", ")).join("\n").slice(0,1400):"No se pudo recuperar el canal.");return
  }
 }catch(e){console.error(e);if(i.deferred||i.replied)await i.editReply("No se pudo completar la consulta. Comprueba los permisos del bot y los intents necesarios.");}
});
startHealthServer();client.login(token);
