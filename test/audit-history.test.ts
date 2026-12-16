import { describe, expect, it } from 'vitest';
import {
  AUDIT_HISTORY_RETENTION_OPTIONS,
  DEFAULT_AUDIT_HISTORY_RETENTION_DAYS,
  getAuditHistoryCutoff,
  isAuditHistoryRetentionDays,
  isMissingAuditHistoryRetentionColumnError,
  normalizeAuditHistoryRetentionDays,
} from '../src/audit-history.js';

describe('audit history retention', () => {
  it('allows only the supported retention periods', () => {
    expect(AUDIT_HISTORY_RETENTION_OPTIONS).toEqual([0, 30, 90, 180, 365]);
    for (const value of AUDIT_HISTORY_RETENTION_OPTIONS) {
      expect(isAuditHistoryRetentionDays(value)).toBe(true);
    }
    for (const value of [-1, 1, 7, 29, 31, 366, 90.5, '90', null]) {
      expect(isAuditHistoryRetentionDays(value)).toBe(false);
    }
  });

  it('defaults invalid or missing values to indefinite retention', () => {
    expect(DEFAULT_AUDIT_HISTORY_RETENTION_DAYS).toBe(0);
    expect(normalizeAuditHistoryRetentionDays(undefined)).toBe(0);
    expect(normalizeAuditHistoryRetentionDays('365')).toBe(0);
    expect(normalizeAuditHistoryRetentionDays(180)).toBe(180);
  });

  it('recognizes missing-column errors from PostgREST and PostgreSQL', () => {
    expect(isMissingAuditHistoryRetentionColumnError(new Error('PGRST204 column not found'))).toBe(true);
    expect(isMissingAuditHistoryRetentionColumnError({ code: '42703' })).toBe(true);
    expect(isMissingAuditHistoryRetentionColumnError(new Error('network unavailable'))).toBe(false);
  });

  it('calculates a UTC cutoff and treats zero as no automatic expiry', () => {
    const now = new Date('2026-12-16T12:00:00.000Z');
    expect(getAuditHistoryCutoff(30, now)).toBe('2026-11-16T12:00:00.000Z');
    expect(getAuditHistoryCutoff(365, now)).toBe('2025-12-16T12:00:00.000Z');
    expect(getAuditHistoryCutoff(0, now)).toBeNull();
  });
});
