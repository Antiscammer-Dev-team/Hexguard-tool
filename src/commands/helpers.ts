import { PermissionFlagsBits } from 'discord.js';
import { fullInviteHint } from '../invite-permissions.js';

export const manage = PermissionFlagsBits.ManageGuild;
export const names = (es: string) => ({ 'es-ES': es });
export const descriptions = (en: string, es: string) => ({ 'en-US': en, 'es-ES': es });

export function optionalPermissionMessage(
  permission: 'Manage Server' | 'Manage Webhooks',
  spanish: boolean,
) {
  const label = spanish
    ? permission === 'Manage Server'
      ? 'Gestionar servidor'
      : 'Gestionar webhooks'
    : permission;
  const purpose = spanish
    ? permission === 'Manage Server'
      ? 'leer/revocar invitaciones y gestionar reglas AutoMod e integraciones.'
      : 'consultar y administrar webhooks.'
    : permission === 'Manage Server'
      ? 'read/revoke invites and manage AutoMod rules and integrations.'
      : 'inspect and manage webhooks.';
  const intro = spanish
    ? 'Hexguard no puede completar esta consulta sin **'
    : 'Hexguard cannot complete this check without **';
  const guidance = spanish
    ? '**. Es opcional: en Ajustes del servidor → Roles, ' +
      'concede ese permiso al rol de Hexguard. Se usa únicamente para '
    : '**. This permission is optional: in Server Settings → Roles, ' +
      'grant it to Hexguard’s role. It is used only to ';

  const fullInvite = permission === 'Manage Server' ? fullInviteHint(spanish) : '';

  return intro + label + guidance + purpose + fullInvite;
}
