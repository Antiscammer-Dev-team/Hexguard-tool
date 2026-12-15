import {INVITE_LINKS} from "./invites.js";
import "dotenv/config";
import {startDashboardServer,saveAuditHistory} from "./dashboard-api.js";
import {ActionRowBuilder,AttachmentBuilder,ButtonBuilder,ButtonStyle,ChannelType,Client,EmbedBuilder,Events,GatewayIntentBits,MessageFlags,PermissionFlagsBits,PermissionsBitField,REST,type ButtonInteraction,type Guild} from "discord.js";
import {collect} from "./collect.js";
import {filterFindings,runAudit} from "./audit.js";
import {buildAuditPages} from "./embed.js";
import {buildHelpEmbed} from "./commandHelp.js";
import {commands} from "./commands.js";
import {registerCommands} from "./registerCommands.js";
import {buildFixActions,type FixAction,type GuildSetting} from "./fix.js";

const token=process.env.DISCORD_TOKEN;if(!token)throw new Error("Falta DISCORD_TOKEN en .env");
if(process.env.REGISTER_COMMANDS==="true"){const clientId=process.env.CLIENT_ID;if(!clientId)console.warn("REGISTER_COMMANDS=true, pero falta CLIENT_ID; se omite el registro.");else void registerCommands(new REST().setToken(token),clientId)}
const presences=process.env.ENABLE_PRESENCES==="true";const intents=[GatewayIntentBits.Guilds,GatewayIntentBits.GuildMembers];if(presences)intents.push(GatewayIntentBits.GuildPresences);
const client=new Client({intents});
client.once(Events.ClientReady,c=>console.log("Conectado como "+c.user.tag));
const commandAliases:Record<string,string>={auditoria:"audit",comprobar:"check",puntuacion:"score",informe:"report",arreglar:"fix",ajustes:"settings",ayuda:"help"};
const subcommandAliases:Record<string,string>={completa:"full",canales:"channels",ajustes:"settings",rol:"role",canal:"channel",exportar:"export"};
const normalizeCommand=(name:string)=>commandAliases[name]??name;
const normalizeSubcommand=(name:string)=>subcommandAliases[name]??name;


type AppliedFix=
 | {kind:"guild-setting";setting:GuildSetting;before:number;after:number;title:string}
 | {kind:"role-permissions";roleId:string;before:string;after:string;title:string};
type PendingFix={guildId:string;userId:string;logChannelId:string;actions:FixAction[];createdAt:number};
type PendingUndo={guildId:string;userId:string;logChannelId:string;applied:AppliedFix;createdAt:number};
const pendingFixes=new Map<string,PendingFix>();
const auditReports=new Map<string,{pages:EmbedBuilder[];expiresAt:number}>();
const pendingUndos=new Map<string,PendingUndo>();
const guildCommandCooldowns=new Map<string,number>();
const COMMAND_COOLDOWN=10_000;
const FIX_TTL=10*60*1000;
const cleanupTimer=setInterval(()=>{const now=Date.now();for(const[token,pending]of pendingFixes)if(now-pending.createdAt>FIX_TTL)pendingFixes.delete(token);for(const[token,pending]of pendingUndos)if(now-pending.createdAt>FIX_TTL)pendingUndos.delete(token);for(const[token,report]of auditReports)if(now>report.expiresAt)auditReports.delete(token);for(const[guildId,last]of guildCommandCooldowns)if(now-last>60*60*1000)guildCommandCooldowns.delete(guildId);},60_000);cleanupTimer.unref();

function getGuildSetting(guild:Guild,setting:GuildSetting):number{return guild.explicitContentFilter;}
async function setGuildSetting(guild:Guild,setting:GuildSetting,value:number,reason:string){return guild.setExplicitContentFilter(value as 0|1|2,reason);}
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
 const members=await guild.members.fetch();
 const role=await guild.roles.fetch(action.roleId);
 if(!role)throw new Error("El rol ya no existe.");
 const owner=members.get(guild.ownerId)??await guild.members.fetch(guild.ownerId);
 if(owner.roles.cache.has(role.id))throw new Error("Protección: no se pueden retirar permisos de un rol asignado al propietario.");
 const humans=[...members.values()].filter(member=>!member.user.bot);
 const assignedHumans=humans.filter(member=>member.roles.cache.has(role.id)).length;
 const broad=role.id===guild.id||(humans.length>0&&assignedHumans/humans.length>=0.25);
 if(!broad)throw new Error("El rol ya no cumple el umbral de alcance amplio; vuelve a ejecutar /fix.");
 const topHumanRole=guild.roles.cache.filter(candidate=>!candidate.managed&&humans.some(member=>member.roles.cache.has(candidate.id))).sort((a,b)=>b.position-a.position).first();
 if(topHumanRole?.id===role.id&&role.permissions.has(PermissionFlagsBits.Administrator))throw new Error("Protección: no se puede retirar Administrator al rol humano de mayor jerarquía.");
 const me=guild.members.me??await guild.members.fetchMe();
 if(!me.permissions.has(PermissionFlagsBits.ManageRoles)||!role.editable)throw new Error("El bot necesita Gestionar roles y una jerarquía superior al rol seleccionado.");
 const flags=action.permissions.map(name=>PermissionFlagsBits[name as keyof typeof PermissionFlagsBits]);
 if(action.permissions.some(name=>!role.permissions.has(PermissionFlagsBits[name as keyof typeof PermissionFlagsBits])))throw new Error("Los permisos del rol han cambiado desde la vista previa; ejecuta /fix de nuevo.");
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
 const members=await guild.members.fetch();
 const role=await guild.roles.fetch(applied.roleId);
 if(!role)throw new Error("El rol ya no existe.");
 if(applied.before!==applied.after&&((BigInt(applied.before)&PermissionFlagsBits.Administrator)!==0n)){
  const owner=members.get(guild.ownerId)??await guild.members.fetch(guild.ownerId);
  if(owner.roles.cache.has(role.id))throw new Error("Protección: no se restaurará Administrator en un rol del propietario.");
  const humans=[...members.values()].filter(member=>!member.user.bot);
  const topHumanRole=guild.roles.cache.filter(candidate=>!candidate.managed&&humans.some(member=>member.roles.cache.has(candidate.id))).sort((a,b)=>b.position-a.position).first();
  if(topHumanRole?.id===role.id)throw new Error("Protección: no se restaurará Administrator en el rol humano de mayor jerarquía.");
 }
 const me=guild.members.me??await guild.members.fetchMe();
 if(!me.permissions.has(PermissionFlagsBits.ManageRoles)||!role.editable)throw new Error("El bot ya no puede gestionar este rol.");
 if(role.permissions.bitfield.toString()!==applied.after)throw new Error("Los permisos del rol cambiaron después de la corrección; no se sobrescribirán.");
 await role.setPermissions(BigInt(applied.before),reason);
}
function auditPageComponents(reportId:string,page:number,total:number){
 if(total<=1)return [];
 return [new ActionRowBuilder<ButtonBuilder>().addComponents(
  new ButtonBuilder().setCustomId("audit:page:"+reportId+":"+(page-1)).setLabel("◀").setStyle(ButtonStyle.Secondary).setDisabled(page<=0),
  new ButtonBuilder().setCustomId("audit:page:"+reportId+":"+(page+1)).setLabel("▶").setStyle(ButtonStyle.Secondary).setDisabled(page>=total-1)
 )];
}
function rowsForFixes(actions:FixAction[],token:string){
 const rows:ActionRowBuilder<ButtonBuilder>[]=[];
 for(let offset=0;offset<Math.min(actions.length,25);offset+=5){
  const row=new ActionRowBuilder<ButtonBuilder>();
  row.addComponents(actions.slice(offset,offset+5).map((action,index)=>new ButtonBuilder().setCustomId("fix:preview:"+token+":"+(offset+index)).setLabel(((offset+index+1)+". "+action.title).slice(0,80)).setStyle(ButtonStyle.Primary)));
  rows.push(row);
 }
 return rows;
}
async function handleFixButton(i:ButtonInteraction){
 if(!i.inGuild()||!i.guild)return;
 const parts=i.customId.split(":");const mode=parts[1];const token=parts[2];
 if(!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)){await i.reply({content:i.locale.toLowerCase().startsWith("es")?"Necesitas el permiso Gestionar servidor.":"You need the Manage Server permission.",flags:MessageFlags.Ephemeral});return;}
 if(mode==="preview"||mode==="admin-review"){
  const index=Number(parts[3]);const pending=pendingFixes.get(token);
  if(!pending||pending.guildId!==i.guild.id||pending.userId!==i.user.id||Date.now()-pending.createdAt>FIX_TTL){pendingFixes.delete(token);await i.reply({content:i.locale.toLowerCase().startsWith("es")?"La sesión ha caducado por reinicio o vencimiento. Ejecuta /fix de nuevo.":"This session expired after a restart or timeout. Run /fix again.",flags:MessageFlags.Ephemeral});return;}
  const action=pending.actions[index];if(!action){await i.reply({content:"La acción ya no está disponible.",flags:MessageFlags.Ephemeral});return;}
  const spanish=i.locale.toLowerCase().startsWith("es");
  if(action.kind==="role-permissions"&&action.requiresDoubleConfirmation&&mode==="preview"){
   const first=new ButtonBuilder().setCustomId("fix:admin-review:"+token+":"+index).setLabel(spanish?"Entiendo el riesgo":"I understand the risk").setStyle(ButtonStyle.Danger);
   const cancel=new ButtonBuilder().setCustomId("fix:cancel:"+token).setLabel(spanish?"Cancelar":"Cancel").setStyle(ButtonStyle.Secondary);
   await i.update({content:(spanish?"**Doble confirmación requerida**\n\n":"**Double confirmation required**\n\n")+(spanish?"Vas a retirar Administrator. Esto puede bloquear acciones administrativas del rol.":"You are about to remove Administrator. This may prevent this role from performing administrative actions.")+"\n\n"+action.title+"\n"+action.description,components:[new ActionRowBuilder<ButtonBuilder>().addComponents(first,cancel)]});return;
  }
  const confirm=new ButtonBuilder().setCustomId("fix:confirm:"+token+":"+index).setLabel(spanish?"Confirmar cambio":"Confirm change").setStyle(ButtonStyle.Danger);
  const cancel=new ButtonBuilder().setCustomId("fix:cancel:"+token).setLabel(spanish?"Cancelar":"Cancel").setStyle(ButtonStyle.Secondary);
  await i.update({content:(spanish?"**Vista previa — no se ha cambiado nada**":"**Preview — no changes have been made**")+"\n\n"+action.title+"\n"+action.description+"\n\n**"+(spanish?"Canal de registro":"Log channel")+"**: <#"+pending.logChannelId+">\n\n"+(spanish?"Confirma solo si este cambio exacto es el que quieres.":"Confirm only if this exact change is intended."),components:[new ActionRowBuilder<ButtonBuilder>().addComponents(confirm,cancel)]});
  return;
 }
 if(mode==="cancel"){
  const pending=pendingFixes.get(token);if(!pending||pending.userId!==i.user.id){await i.reply({content:"Solo quien inició esta corrección puede cancelarla.",flags:MessageFlags.Ephemeral});return;}pendingFixes.delete(token);
  await i.update({content:i.locale.toLowerCase().startsWith("es")?"Cancelado. No se ha cambiado nada.":"Cancelled. No server changes were made.",components:[]});return;
 }
 if(mode==="confirm"){
  const pending=pendingFixes.get(token);
  if(!pending||pending.guildId!==i.guild.id||pending.userId!==i.user.id||Date.now()-pending.createdAt>FIX_TTL){pendingFixes.delete(token);await i.reply({content:i.locale.toLowerCase().startsWith("es")?"La sesión ha caducado por reinicio o vencimiento. Ejecuta /fix de nuevo.":"This session expired after a restart or timeout. Run /fix again.",flags:MessageFlags.Ephemeral});return;}
  await i.deferUpdate();
  try{
   const index=Number(parts[3]);const action=pending.actions[index];if(!action)throw new Error("La acción ya no está disponible.");
   if(action.kind==="role-permissions"&&!i.memberPermissions.has(PermissionFlagsBits.ManageRoles))throw new Error("Tu cuenta necesita Gestionar roles para confirmar este cambio. No se ha modificado nada.");
   const log=await getLogChannel(i.guild,pending.logChannelId);
   const applied=await applyAction(i.guild,action,i.user.id);pendingFixes.delete(token);
   const undoToken=i.id+String(index);
   pendingUndos.set(undoToken,{guildId:i.guild.id,userId:i.user.id,logChannelId:pending.logChannelId,applied,createdAt:Date.now()});
   let logStatus=i.locale.toLowerCase().startsWith("es")?"Registrado en <#"+pending.logChannelId+">.":"Logged in <#"+pending.logChannelId+">.";
   try{await log.send({embeds:[new EmbedBuilder().setTitle(i.locale.toLowerCase().startsWith("es")?"Hexguard · cambio aplicado":"Hexguard · change applied").setDescription("**"+applied.title+"**\n"+(i.locale.toLowerCase().startsWith("es")?"Autor":"Actor")+": <@"+i.user.id+">\n"+(i.locale.toLowerCase().startsWith("es")?"Acción reversible registrada.":"Reversible action recorded.")).setColor(0xe67e22).setTimestamp()]});}catch{logStatus=i.locale.toLowerCase().startsWith("es")?"El cambio se aplicó, pero no se pudo enviar el registro.":"The change was applied, but the log message could not be delivered.";}
   const undo=new ButtonBuilder().setCustomId("fix:undo:"+undoToken).setLabel(i.locale.toLowerCase().startsWith("es")?"Deshacer cambio":"Undo change").setStyle(ButtonStyle.Secondary);
   await i.message.edit({content:i.locale.toLowerCase().startsWith("es")?"**Cambio aplicado.**\n"+applied.title+"\n"+logStatus+" Puedes deshacerlo si nadie ha modificado ese ajuste o rol desde entonces.":"**Change applied.**\n"+applied.title+"\n"+logStatus+" You can undo it if no one has changed the same setting or role since.",components:[new ActionRowBuilder<ButtonBuilder>().addComponents(undo)]});
  }catch(error){await i.message.edit({content:(i.locale.toLowerCase().startsWith("es")?"**No se completó ningún cambio.** ":"**No change completed.** ")+(error instanceof Error?error.message:"Unexpected error"),components:[]});}
  return;
 }
 if(mode==="undo"){
  const pending=pendingUndos.get(token);
  if(!pending||pending.guildId!==i.guild.id||pending.userId!==i.user.id||Date.now()-pending.createdAt>FIX_TTL){pendingUndos.delete(token);await i.reply({content:i.locale.toLowerCase().startsWith("es")?"La sesión para deshacer caducó por reinicio o vencimiento. Ejecuta /fix de nuevo.":"The undo session expired after a restart or timeout. Run /fix again.",flags:MessageFlags.Ephemeral});return;}
  if(pending.applied.kind==="role-permissions"&&!i.memberPermissions.has(PermissionFlagsBits.ManageRoles)){await i.reply({content:i.locale.toLowerCase().startsWith("es")?"Necesitas Gestionar roles para deshacer este cambio.":"You need Manage Roles to undo this change.",flags:MessageFlags.Ephemeral});return;}
  await i.deferUpdate();
  try{
   const log=await getLogChannel(i.guild,pending.logChannelId);await undoAction(i.guild,pending.applied,i.user.id);pendingUndos.delete(token);
   let logStatus=i.locale.toLowerCase().startsWith("es")?"La reversión quedó registrada.":"The reversal was logged.";
   try{await log.send({embeds:[new EmbedBuilder().setTitle(i.locale.toLowerCase().startsWith("es")?"Hexguard · cambio revertido":"Hexguard · change reverted").setDescription("**"+pending.applied.title+"**\nActor: <@"+i.user.id+">").setColor(0x2ecc71).setTimestamp()]});}catch{logStatus=i.locale.toLowerCase().startsWith("es")?"El cambio se revirtió, pero no se pudo enviar el registro.":"The change was reverted, but the log message could not be delivered.";}
   await i.message.edit({content:i.locale.toLowerCase().startsWith("es")?"**Cambio revertido:** "+pending.applied.title+"\n"+logStatus:"**Change reverted:** "+pending.applied.title+"\n"+logStatus,components:[]});
  }catch(error){await i.message.edit({content:(i.locale.toLowerCase().startsWith("es")?"**No se pudo deshacer.** ":"**Could not undo.** ")+(error instanceof Error?error.message:"Unexpected error"),components:[]});}
 }
}

client.on(Events.InteractionCreate,async i=>{
 if(i.isButton()){
  if(i.customId.startsWith("fix:")){await handleFixButton(i);return;}
  if(i.customId.startsWith("audit:page:")){
   const parts=i.customId.split(":");const reportId=parts[2];const page=Number(parts[3]);const report=auditReports.get(reportId);
   if(!report||Date.now()>report.expiresAt||!Number.isInteger(page)||page<0||page>=report.pages.length){auditReports.delete(reportId);await i.reply({content:i.locale.toLowerCase().startsWith("es")?"El informe ha caducado. Ejecuta /audit de nuevo.":"This report expired. Run /audit again.",flags:MessageFlags.Ephemeral});return;}
   await i.update({embeds:[report.pages[page]],components:auditPageComponents(reportId,page,report.pages.length)});return;
  }
  return;
 }
 if(!i.isChatInputCommand()||!i.inGuild()||!i.guild)return;
 if(!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild)){await i.reply({content:i.locale.toLowerCase().startsWith("es")?"Necesitas el permiso Gestionar servidor.":"You need the Manage Server permission.",flags:MessageFlags.Ephemeral});return}
 const now=Date.now(),lastCommand=guildCommandCooldowns.get(i.guild.id)??0;if(now-lastCommand<COMMAND_COOLDOWN){const seconds=Math.ceil((COMMAND_COOLDOWN-(now-lastCommand))/1000);await i.reply({content:i.locale.toLowerCase().startsWith("es")?"Espera "+seconds+" s antes de volver a ejecutar un comando en este servidor.":"Wait "+seconds+" s before running another command in this server.",flags:MessageFlags.Ephemeral});return;}guildCommandCooldowns.set(i.guild.id,now);
 await i.deferReply({flags:MessageFlags.Ephemeral});
 try{
  const commandName=normalizeCommand(i.commandName);
  if(commandName==="help"){await i.editReply({embeds:[buildHelpEmbed(commands,i.locale.toLowerCase().startsWith("es"))]});return}
  if(commandName==="fix"){
   const logChannel=i.options.getChannel(i.options.get("log_channel")?"log_channel":"canal_registro",true);
   if(logChannel.type!==ChannelType.GuildText&&logChannel.type!==ChannelType.GuildAnnouncement){await i.editReply("Selecciona un canal de texto del servidor.");return}
   const spanish=i.locale.toLowerCase().startsWith("es");const snap=await collect(i.guild,presences);const actions=buildFixActions(snap,spanish?"es":"en");
   if(!actions.length){await i.editReply(spanish?"No hay correcciones automáticas reversibles disponibles en esta auditoría. Los demás hallazgos requieren revisión manual.":"No reversible automatic fixes are available in this audit. Remaining findings require manual review.");return}
   const token=i.id;pendingFixes.set(token,{guildId:i.guild.id,userId:i.user.id,logChannelId:logChannel.id,actions,createdAt:Date.now()});
   const rows=rowsForFixes(actions,token);
   await i.editReply({content:spanish?actions.length+" corrección(es) reversibles disponibles.\nSelecciona un hallazgo para revisar el cambio exacto. No se modificará nada hasta confirmar.\n\nCanal de registro: <#"+logChannel.id+">\n\nLas correcciones de roles requieren Gestionar roles para quien confirma y jerarquía superior del bot.":actions.length+" reversible fix(es) available.\nChoose a finding to inspect the exact change. Nothing changes until confirmed.\n\nLog channel: <#"+logChannel.id+">\n\nRole fixes require Manage Roles for the confirming user and a higher bot role.",components:rows});
   return;
  }
  const snap=await collect(i.guild,presences);const result=runAudit(snap);
  if(commandName==="audit"){
   const sub=normalizeSubcommand(i.options.getSubcommand());const category=sub==="full"?null:sub;const findings=category?filterFindings(result.findings,category as "roles"|"channels"|"bots"|"webhooks"|"settings"):result.findings;if(!category)void saveAuditHistory(i.guild.id,i.guild.name,result.score,result.findings);const pages=buildAuditPages(i.guild.name,{score:result.score,findings},i.locale.toLowerCase().startsWith("es"));
   auditReports.set(i.id,{pages,expiresAt:Date.now()+30*60*1000});
   await i.editReply({embeds:[pages[0]],components:auditPageComponents(i.id,0,pages.length)});return
  }
  if(commandName==="score"){await i.editReply("**Puntuación de configuración: "+result.score+"/100**\n"+result.findings.filter(f=>f.severity==="critical").length+" críticos · "+result.findings.filter(f=>f.severity==="warning").length+" avisos · "+result.findings.filter(f=>f.severity==="ok").length+" correctos.\nPonderación según severidad y alcance de roles.");return}
  if(commandName==="report"&&normalizeSubcommand(i.options.getSubcommand())==="export"){const file=new AttachmentBuilder(Buffer.from(JSON.stringify({server:i.guild.name,generatedAt:new Date().toISOString(),score:result.score,findings:result.findings},null,2)),{name:"hexguard-audit.json"});await i.editReply({content:"Informe de auditoría exportado. Solo contiene datos de configuración.",files:[file]});return}
  if(commandName==="settings"){
   const es=i.locale.toLowerCase().startsWith("es");
   const verification=(es?["Ninguno","Bajo","Medio","Alto","Muy alto"]:["None","Low","Medium","High","Very high"])[snap.verificationLevel]??String(snap.verificationLevel);
   const mfa=snap.mfaLevel===undefined?(es?"No disponible":"Unavailable"):snap.mfaLevel===0?(es?"Desactivado":"Disabled"):(es?"Activado":"Enabled");
   const filter=snap.explicitContentFilter===undefined?(es?"No disponible":"Unavailable"):(es?["Desactivado","Miembros sin roles","Todos los miembros"][snap.explicitContentFilter]:["Disabled","Members without roles","All members"][snap.explicitContentFilter])??String(snap.explicitContentFilter);
   const notifications=snap.defaultMessageNotifications===undefined?(es?"No disponible":"Unavailable"):snap.defaultMessageNotifications===0?(es?"Todos los mensajes":"All messages"):(es?"Solo menciones":"Mentions only");
   const label=es?"**Niveles de acceso del bot**":"**Bot access levels**";
   const levels=es?"[Solo lectura · 0 permisos]("+INVITE_LINKS.readOnly+")\n[Revisión completa]("+INVITE_LINKS.fullReview+")\n[Activar arreglos]("+INVITE_LINKS.activateFixes+")":"[Read-only · 0 permissions]("+INVITE_LINKS.readOnly+")\n[Full review]("+INVITE_LINKS.fullReview+")\n[Activate fixes]("+INVITE_LINKS.activateFixes+")";
   await i.editReply((es?"**Ajustes del servidor**":"**Server settings**")+"\n"+(es?"Verificación: ":"Verification: ")+verification+"\n"+(es?"2FA de moderación: ":"Moderation 2FA: ")+mfa+"\n"+(es?"Filtro de contenido: ":"Explicit content filter: ")+filter+"\nAutoMod: "+(snap.automodRules??(es?"no disponible":"unavailable"))+" "+(es?"reglas":"rules")+"\n"+(es?"Notificaciones: ":"Notifications: ")+notifications+"\n"+(es?"Webhooks: ":"Webhooks: ")+(snap.webhookCount??(es?"no disponible":"unavailable"))+" · "+(es?"Integraciones: ":"Integrations: ")+(snap.integrationNames?.length??(es?"no disponible":"unavailable"))+"\n\n"+label+"\n"+levels);return
  }
  if(commandName==="check"){
   const es=i.locale.toLowerCase().startsWith("es");const sub=normalizeSubcommand(i.options.getSubcommand());
   const labels:Record<string,[string,string]>={CreateInstantInvite:["Create Invite","Crear invitación"],KickMembers:["Kick Members","Expulsar miembros"],BanMembers:["Ban Members","Banear miembros"],Administrator:["Administrator","Administrador"],ManageChannels:["Manage Channels","Gestionar canales"],ManageGuild:["Manage Server","Gestionar servidor"],AddReactions:["Add Reactions","Añadir reacciones"],ViewAuditLog:["View Audit Log","Ver registro de auditoría"],PrioritySpeaker:["Priority Speaker","Prioridad de voz"],Stream:["Video","Vídeo"],ViewChannel:["View Channel","Ver canal"],SendMessages:["Send Messages","Enviar mensajes"],SendTTSMessages:["Send TTS Messages","Enviar mensajes TTS"],ManageMessages:["Manage Messages","Gestionar mensajes"],EmbedLinks:["Embed Links","Insertar enlaces"],AttachFiles:["Attach Files","Adjuntar archivos"],ReadMessageHistory:["Read Message History","Leer historial"],MentionEveryone:["Mention @everyone","Mencionar @everyone"],UseExternalEmojis:["Use External Emojis","Usar emojis externos"],ViewGuildInsights:["View Server Insights","Ver estadísticas del servidor"],Connect:["Connect","Conectar"],Speak:["Speak","Hablar"],MuteMembers:["Mute Members","Silenciar miembros"],DeafenMembers:["Deafen Members","Ensordecer miembros"],MoveMembers:["Move Members","Mover miembros"],UseVAD:["Use Voice Activity","Usar actividad de voz"],ChangeNickname:["Change Nickname","Cambiar apodo"],ManageNicknames:["Manage Nicknames","Gestionar apodos"],ManageRoles:["Manage Roles","Gestionar roles"],ManageWebhooks:["Manage Webhooks","Gestionar webhooks"],ManageGuildExpressions:["Manage Expressions","Gestionar expresiones"],UseApplicationCommands:["Use Application Commands","Usar comandos de aplicaciones"],RequestToSpeak:["Request to Speak","Solicitar turno de palabra"],ManageEvents:["Manage Events","Gestionar eventos"],ManageThreads:["Manage Threads","Gestionar hilos"],CreatePublicThreads:["Create Public Threads","Crear hilos públicos"],CreatePrivateThreads:["Create Private Threads","Crear hilos privados"],UseExternalStickers:["Use External Stickers","Usar stickers externos"],SendMessagesInThreads:["Send Messages in Threads","Enviar mensajes en hilos"],UseEmbeddedActivities:["Use Activities","Usar actividades"],ModerateMembers:["Timeout Members","Aplicar timeout a miembros"],ViewCreatorMonetizationAnalytics:["View Creator Analytics","Ver analíticas de creadores"],UseSoundboard:["Use Soundboard","Usar caja de sonidos"],CreateGuildExpressions:["Create Expressions","Crear expresiones"],CreateEvents:["Create Events","Crear eventos"],UseExternalSounds:["Use External Sounds","Usar sonidos externos"],SendVoiceMessages:["Send Voice Messages","Enviar mensajes de voz"],SendPolls:["Create Polls","Crear encuestas"],UseExternalApps:["Use External Apps","Usar aplicaciones externas"]};
   const permissionName=(name:string)=>labels[name]?.[es?1:0]??name;
   if(sub==="role"){
    const role=i.options.getRole(i.options.get("role")?"role":"rol",true);const data=snap.roles.find(r=>r.id===role.id);
    const related=result.findings.filter(f=>f.roleId===role.id&&f.severity!=="ok");
    const summary=related.length?related.map(f=>"⚠️ "+f.title+" — "+f.detail).join("\n"):(es?"Sin hallazgos vinculados a este rol.":"No findings linked to this role.");
    await i.editReply(data?(es?"**Rol: ":"**Role: ")+data.name+"**\n"+(es?"Miembros: ":"Members: ")+data.memberCount+"\n"+(es?"Posición: ":"Position: ")+data.position+"\n"+(es?"Permisos: ":"Permissions: ")+(data.permissions.map(permissionName).join(", ")||(es?"ninguno":"none"))+"\n"+(es?"Hallazgos: ":"Findings: ")+"\n"+summary.slice(0,1400):(es?"No se pudo recuperar el rol.":"Could not retrieve the role."));return;
   }
   const channel=i.options.getChannel(i.options.get("channel")?"channel":"canal",true);const data=snap.channels.find(c=>c.id===channel.id);
   if(!data){await i.editReply(es?"No se pudo recuperar el canal.":"Could not retrieve the channel.");return;}
   const overwrites=data.overwrites.map(o=>{
    const target=o.type==="role"?(snap.roles.find(r=>r.id===o.targetId)?.name??(es?"Rol":"Role")):(snap.members.find(m=>m.id===o.targetId)?.name??(es?"Miembro":"Member"));
    return"**"+target+"**\n"+(es?"Permite: ":"Allow: ")+(o.allow.map(permissionName).join(", ")||(es?"ninguno":"none"))+"\n"+(es?"Deniega: ":"Deny: ")+(o.deny.map(permissionName).join(", ")||(es?"ninguno":"none"));
   }).join("\n\n");
   const risks=result.findings.filter(f=>f.channelId===data.id&&f.severity!=="ok");
   const riskText=risks.length?risks.map(f=>"🔴 "+f.title+" — "+f.detail).join("\n"):(es?"Sin riesgos detectados por las reglas actuales.":"No risks detected by current checks.");
   await i.editReply((es?"**Canal: #":"**Channel: #")+data.name+"**\n"+(es?"Permisos por sobrescritura: ":"Permission overwrites: ")+data.overwrites.length+"\n\n"+(es?"Riesgos:":"Risks:")+"\n"+riskText+"\n\n"+(es?"Detalle de permisos:":"Permission details:")+"\n"+(overwrites|| (es?"Sin sobrescrituras específicas.":"No specific overwrites.")).slice(0,1700));return;
  }
 }catch(e){console.error(e);if(i.deferred||i.replied)await i.editReply("No se pudo completar la consulta. Comprueba los permisos del bot y los intents necesarios.");}
});
startDashboardServer(client);client.login(token);
