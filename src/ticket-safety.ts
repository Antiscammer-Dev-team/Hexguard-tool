import { MessageFlags } from 'discord.js';
import { getTicketSetupPermissionErrorMessage } from './tickets-interactions.js';
import { isMissingTicketsSchemaError } from './tickets.js';

export type TicketErrorInteraction = {
  locale: string;
  deferred: boolean;
  replied: boolean;
  reply: (options: { content: string; flags: MessageFlags.Ephemeral }) => Promise<unknown>;
  followUp: (options: { content: string; flags: MessageFlags.Ephemeral }) => Promise<unknown>;
  editReply: (content: string) => Promise<unknown>;
};

export type TicketErrorMapper = (error: unknown, locale: string) => string | null;

export function getTicketSchemaErrorMessage(
  error: unknown,
  locale: string,
  migrationFile = 'supabase/tickets.sql',
): string | null {
  if (!isMissingTicketsSchemaError(error)) return null;
  return locale.toLowerCase().startsWith('es')
    ? 'El módulo de tickets aún no está activado. Un administrador debe aplicar ' +
        migrationFile +
        '.'
    : 'The tickets module is not enabled yet. An administrator must apply ' + migrationFile + '.';
}

export function getTicketSetupErrorMessage(error: unknown, locale: string): string | null {
  return (
    getTicketSetupPermissionErrorMessage(error, locale) ??
    getTicketSchemaErrorMessage(error, locale)
  );
}

export function getTicketStatusErrorMessage(error: unknown, locale: string): string | null {
  return getTicketSchemaErrorMessage(error, locale, 'supabase/tickets-pr2.sql');
}

export async function runTicketHandlerSafely(
  interaction: TicketErrorInteraction,
  label: string,
  handler: () => Promise<unknown>,
  mapError?: TicketErrorMapper,
): Promise<void> {
  try {
    await handler();
  } catch (error) {
    console.error(label, error);
    let content = interaction.locale.toLowerCase().startsWith('es')
      ? 'No se pudo completar la acción de tickets. Inténtalo de nuevo más tarde.'
      : 'The ticket action could not be completed. Please try again later.';
    try {
      const mapped = mapError?.(error, interaction.locale);
      if (mapped) content = mapped;
    } catch (mappingError) {
      console.error(label + ' error mapping failed', mappingError);
    }
    try {
      const payload: { content: string; flags: MessageFlags.Ephemeral } = {
        content,
        flags: MessageFlags.Ephemeral,
      };
      if (interaction.deferred && !interaction.replied) await interaction.editReply(content);
      else if (interaction.replied) await interaction.followUp(payload);
      else await interaction.reply(payload);
    } catch {
      // The interaction may have expired or Discord may be unavailable.
    }
  }
}
