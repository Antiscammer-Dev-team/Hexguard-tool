import { ChannelType, PermissionFlagsBits, SlashCommandBuilder } from "discord.js";

const manage = PermissionFlagsBits.ManageGuild;
const bilingual = (en: string, es: string) => ({ "en-US": en, "es-ES": es });

export const auditCommand = new SlashCommandBuilder()
  .setName("audit")
  .setDescription("Auditoría de configuración de seguridad del servidor")
  .setDescriptionLocalizations(bilingual("Audit server security configuration", "Auditoría de configuración de seguridad del servidor"))
  .setDefaultMemberPermissions(manage).setDMPermission(false)
  .addSubcommand(s => s.setName("full").setDescription("Ejecuta la auditoría completa").setDescriptionLocalizations(bilingual("Run the full server audit", "Ejecuta la auditoría completa")))
  .addSubcommand(s => s.setName("roles").setDescription("Audita roles y permisos").setDescriptionLocalizations(bilingual("Audit roles and permissions", "Audita roles y permisos")))
  .addSubcommand(s => s.setName("channels").setDescription("Audita canales y sobrescrituras").setDescriptionLocalizations(bilingual("Audit channels and permission overwrites", "Audita canales y sobrescrituras")))
  .addSubcommand(s => s.setName("bots").setDescription("Lista bots, integraciones y permisos").setDescriptionLocalizations(bilingual("List bots, integrations and permissions", "Lista bots, integraciones y permisos")))
  .addSubcommand(s => s.setName("webhooks").setDescription("Audita los webhooks del servidor").setDescriptionLocalizations(bilingual("Audit server webhooks", "Audita los webhooks del servidor")))
  .addSubcommand(s => s.setName("settings").setDescription("Audita los ajustes de seguridad").setDescriptionLocalizations(bilingual("Audit security settings", "Audita los ajustes de seguridad")))
  .addSubcommand(s => s.setName("category").setDescription("Audita una categoría concreta").setDescriptionLocalizations(bilingual("Audit one selected category", "Audita una categoría concreta"))
    .addStringOption(o => o.setName("category").setDescription("Categoría").setDescriptionLocalizations(bilingual("Category to audit", "Categoría que quieres auditar")).setRequired(true)
      .addChoices({ name: "Roles", value: "roles" }, { name: "Channels", value: "channels" }, { name: "Bots", value: "bots" }, { name: "Webhooks", value: "webhooks" }, { name: "Settings", value: "settings" })));

export const checkCommand = new SlashCommandBuilder()
  .setName("check").setDescription("Comprueba un rol o canal concreto")
  .setDescriptionLocalizations(bilingual("Inspect one specific role or channel", "Comprueba un rol o canal concreto"))
  .setDefaultMemberPermissions(manage).setDMPermission(false)
  .addSubcommand(s => s.setName("role").setDescription("Revisa los permisos de un rol").setDescriptionLocalizations(bilingual("Review the permissions assigned to a role", "Revisa los permisos de un rol"))
    .addRoleOption(o => o.setName("role").setDescription("Rol que quieres revisar").setDescriptionLocalizations(bilingual("Role to inspect", "Rol que quieres revisar")).setRequired(true)))
  .addSubcommand(s => s.setName("channel").setDescription("Revisa la visibilidad de un canal").setDescriptionLocalizations(bilingual("Review a channel's visibility and overwrites", "Revisa la visibilidad de un canal"))
    .addChannelOption(o => o.setName("channel").setDescription("Canal que quieres revisar").setDescriptionLocalizations(bilingual("Channel to inspect", "Canal que quieres revisar")).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildVoice).setRequired(true)));

export const scoreCommand = new SlashCommandBuilder().setName("score").setDescription("Muestra la puntuación de configuración de seguridad")
  .setDescriptionLocalizations(bilingual("Show the server security configuration score", "Muestra la puntuación de configuración de seguridad"))
  .setDefaultMemberPermissions(manage).setDMPermission(false);

export const reportCommand = new SlashCommandBuilder().setName("report").setDescription("Exporta el informe de auditoría")
  .setDescriptionLocalizations(bilingual("Export the server audit report", "Exporta el informe de auditoría"))
  .setDefaultMemberPermissions(manage).setDMPermission(false)
  .addSubcommand(s => s.setName("export").setDescription("Exporta el informe completo en JSON").setDescriptionLocalizations(bilingual("Export the complete report as JSON", "Exporta el informe completo en JSON")));

export const fixCommand = new SlashCommandBuilder().setName("fix").setDescription("Previsualiza y confirma arreglos reversibles de seguridad")
  .setDescriptionLocalizations(bilingual("Preview and confirm reversible security fixes", "Previsualiza y confirma arreglos reversibles de seguridad"))
  .setDefaultMemberPermissions(manage).setDMPermission(false)
  .addChannelOption(o => o.setName("log_channel").setDescription("Canal donde registrar los cambios confirmados")
    .setDescriptionLocalizations(bilingual("Channel for logging confirmed changes", "Canal donde registrar los cambios confirmados"))
    .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement).setRequired(true));

export const settingsCommand = new SlashCommandBuilder().setName("settings").setDescription("Muestra los ajustes relevantes del servidor")
  .setDescriptionLocalizations(bilingual("Show relevant server configuration settings", "Muestra los ajustes relevantes del servidor"))
  .setDefaultMemberPermissions(manage).setDMPermission(false);

export const helpCommand = new SlashCommandBuilder().setName("help").setDescription("Muestra los comandos de Hexguard")
  .setDescriptionLocalizations(bilingual("Show the Hexguard command overview", "Muestra los comandos de Hexguard"))
  .setDefaultMemberPermissions(manage).setDMPermission(false);

export const commands = [auditCommand, checkCommand, scoreCommand, reportCommand, fixCommand, settingsCommand, helpCommand];