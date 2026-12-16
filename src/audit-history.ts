export const DEFAULT_AUDIT_HISTORY_RETENTION_DAYS = 0;

export const AUDIT_HISTORY_RETENTION_OPTIONS = [0, 30, 90, 180, 365] as const;

export type AuditHistoryRetentionDays = (typeof AUDIT_HISTORY_RETENTION_OPTIONS)[number];

export function isAuditHistoryRetentionDays(value: unknown): value is AuditHistoryRetentionDays {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    AUDIT_HISTORY_RETENTION_OPTIONS.includes(value as AuditHistoryRetentionDays)
  );
}

export function isMissingAuditHistoryRetentionColumnError(error: unknown): boolean {
  const candidate = error as { code?: unknown; message?: unknown } | null;
  const code = candidate && typeof candidate.code === 'string' ? candidate.code : '';
  const message =
    error instanceof Error
      ? error.message
      : candidate && typeof candidate.message === 'string'
        ? candidate.message
        : String(error);
  return (
    code === 'PGRST204' ||
    code === '42703' ||
    message.includes('PGRST204') ||
    message.includes('42703')
  );
}

export function normalizeAuditHistoryRetentionDays(value: unknown): AuditHistoryRetentionDays {
  return isAuditHistoryRetentionDays(value) ? value : DEFAULT_AUDIT_HISTORY_RETENTION_DAYS;
}

export function getAuditHistoryCutoff(
  retentionDays: AuditHistoryRetentionDays,
  now = new Date(),
): string | null {
  if (retentionDays === 0) return null;
  return new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
}
