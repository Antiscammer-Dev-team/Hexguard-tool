/** Bump when the AI provider, eligibility threshold or consent notice changes. */
export const DM_AI_POLICY_VERSION = '2.1-workers-ai-age-14';

export const DM_ASSISTANT_POLICY = {
  intents: ['DirectMessages'],
  partials: ['Channel'],
  model: '@cf/mistralai/mistral-small-3.1-24b-instruct',
  provider: 'cloudflare-workers-ai',
  dailyLimit: 10,
  sessionStorage: 'memory-only',
  quotaStorage: 'daily-counter-only',
  allowedActionsSource: 'buildFixActions',
  confirmationRequired: true,
  undoAvailable: true,
} as const;

/** Rejects every model-proposed operation that is not an exact existing /fix action ID. */
export function selectAllowedFixIds(
  proposed: unknown,
  availableIds: readonly string[],
  limit = 5,
): string[] | null {
  if (!Array.isArray(proposed) || proposed.some((id) => typeof id !== 'string')) return null;
  const allowed = new Set(availableIds);
  if (proposed.some((id) => !allowed.has(id))) return null;
  return [...new Set(proposed as string[])].slice(0, limit);
}

/** Localized friendly response when /fix has no supported actions. */
export function noFixesReply(score: number, spanish: boolean): string {
  return spanish
    ? 'Tu servidor está bien, no hay nada que arreglar. Puntuación de auditoría actual: ' +
        score +
        '/100.'
    : 'Your server looks good, nothing to fix. Current audit score: ' + score + '/100.';
}

/** Detects common Spanish security requests using whole-word matching. */
export function isSpanishRequest(request: string): boolean {
  return /\b(servidor|arreglar|arreglo|corregir|seguridad|canal|permisos|necesito|puedes)\b/i.test(
    request,
  );
}
