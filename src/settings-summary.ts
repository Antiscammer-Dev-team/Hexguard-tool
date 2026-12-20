import { fullInviteHint } from './invite-permissions.js';

export function formatOptionalSettingsLines(
  automodRules: number | undefined,
  webhookCount: number | undefined,
  spanish: boolean,
): [string, string] {
  const automod =
    automodRules === undefined
      ? spanish
        ? 'no disponible (necesita Gestionar servidor, opcional).' + fullInviteHint(true)
        : 'unavailable (needs Manage Server, optional).' + fullInviteHint(false)
      : automodRules + (spanish ? ' reglas' : ' rules');
  const webhooks =
    webhookCount === undefined
      ? spanish
        ? 'sin comprobar (requiere Gestionar webhooks)'
        : 'not checked (needs Manage Webhooks)'
      : webhookCount + (spanish ? ' (comprobado)' : ' (checked)');

  return ['AutoMod: ' + automod, 'Webhooks: ' + webhooks];
}
