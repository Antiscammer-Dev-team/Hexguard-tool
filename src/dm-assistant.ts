export const DM_ASSISTANT_POLICY = {
  intents: ['DirectMessages'],
  partials: ['Channel'],
  model: 'gemini-2.5-flash',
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
