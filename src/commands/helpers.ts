import { PermissionFlagsBits } from 'discord.js';

export const manage = PermissionFlagsBits.ManageGuild;
export const names = (es: string) => ({ 'es-ES': es });
export const descriptions = (en: string, es: string) => ({ 'en-US': en, 'es-ES': es });
