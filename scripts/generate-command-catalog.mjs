import { mkdir, writeFile } from 'node:fs/promises';
import { commands } from '../dist/commands.js';

const categoryNames = {
  audit: { en: 'Audit', es: 'Auditoría', key: 'audit' },
  check: { en: 'Checks', es: 'Comprobaciones', key: 'checks' },
  score: { en: 'Reports', es: 'Informes', key: 'reports' },
  report: { en: 'Reports', es: 'Informes', key: 'reports' },
  fix: { en: 'Fixes', es: 'Arreglos', key: 'fixes' },
  settings: { en: 'Settings', es: 'Ajustes', key: 'settings' },
  setup: { en: 'Settings', es: 'Ajustes', key: 'settings' },
  tickets: { en: 'Settings', es: 'Ajustes', key: 'settings' },
  raid: { en: 'Settings', es: 'Ajustes', key: 'settings' },
  lockdown: { en: 'Settings', es: 'Ajustes', key: 'settings' },
  panic: { en: 'Settings', es: 'Ajustes', key: 'settings' },
  drill: { en: 'Settings', es: 'Ajustes', key: 'settings' },
  'founding-claim': { en: 'Settings', es: 'Ajustes', key: 'settings' },
  botscreening: { en: 'Settings', es: 'Ajustes', key: 'settings' },
  playbook: { en: 'Settings', es: 'Ajustes', key: 'settings' },
  ban: { en: 'Moderation', es: 'Moderación', key: 'moderation' },
  kick: { en: 'Moderation', es: 'Moderación', key: 'moderation' },
  timeout: { en: 'Moderation', es: 'Moderación', key: 'moderation' },
  unban: { en: 'Moderation', es: 'Moderación', key: 'moderation' },
  case: { en: 'Moderation', es: 'Moderación', key: 'moderation' },
  modroles: { en: 'Moderation', es: 'Moderación', key: 'moderation' },
  help: { en: 'General', es: 'General', key: 'general' },
};
const local = (values, locale, fallback) => values?.[locale] ?? fallback;
const permissionName = (value) =>
  value === '32'
    ? 'Manage Server'
    : value
      ? 'Discord permission: ' + value
      : 'No explicit command permission';
const toOption = (option) => ({
  name: option.name,
  nameEs: option.name_localizations?.['es-ES'],
  description: {
    en: local(option.description_localizations, 'en-US', option.description),
    es: local(option.description_localizations, 'es-ES', option.description),
  },
  required: Boolean(option.required),
  type: option.type,
});
const catalog = commands.map((builder) => {
  const command = builder.toJSON();
  const category = categoryNames[command.name] ?? categoryNames.help;
  const subcommands = (command.options ?? [])
    .filter((option) => option.type === 1)
    .map((option) => ({
      name: option.name,
      nameEs: local(option.name_localizations, 'es-ES', option.name),
      description: {
        en: local(option.description_localizations, 'en-US', option.description),
        es: local(option.description_localizations, 'es-ES', option.description),
      },
      options: (option.options ?? []).map(toOption),
    }));
  const options = (command.options ?? []).filter((option) => option.type !== 1).map(toOption);
  return {
    name: command.name,
    nameEs: local(command.name_localizations, 'es-ES', command.name),
    category: category.key,
    categoryLabel: { en: category.en, es: category.es },
    description: {
      en: local(command.description_localizations, 'en-US', command.description),
      es: local(command.description_localizations, 'es-ES', command.description),
    },
    permission: permissionName(command.default_member_permissions),
    permissionEs:
      command.default_member_permissions === '32'
        ? 'Gestionar servidor'
        : command.default_member_permissions
          ? 'Permiso de Discord: ' + command.default_member_permissions
          : 'Sin permiso explícito del comando',
    permissionNote:
      command.name === 'fix'
        ? {
            en: 'For role-permission fixes, the confirming admin also needs Manage Roles; the bot needs Manage Roles and a higher role position. The selected log channel needs View Channel, Send Messages and Embed Links.',
            es: 'Para corregir permisos de roles, quien confirma también necesita Gestionar roles; el bot necesita Gestionar roles y una posición superior en la jerarquía. El canal de registro requiere Ver canal, Enviar mensajes e Insertar enlaces.',
          }
        : null,
    subcommands,
    options,
  };
});
await mkdir(new URL('../docs/', import.meta.url), { recursive: true });
await writeFile(
  new URL('../docs/commands.json', import.meta.url),
  JSON.stringify(catalog, null, 2) + '\n',
);
console.log('Generated docs/commands.json from ' + commands.length + ' registered slash commands.');
