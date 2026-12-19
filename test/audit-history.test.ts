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
    expect(AUDIT_HISTORY_RETENTION_OPTIONS).toEqual([30, 90]);
    for (const value of AUDIT_HISTORY_RETENTION_OPTIONS) {
      expect(isAuditHistoryRetentionDays(value)).toBe(true);
    }
    for (const value of [-1, 0, 1, 7, 29, 31, 180, 365, 366, 90.5, '90', null]) {
      expect(isAuditHistoryRetentionDays(value)).toBe(false);
    }
  });

  it('defaults invalid, missing or legacy unbounded values to 90 days', () => {
    expect(DEFAULT_AUDIT_HISTORY_RETENTION_DAYS).toBe(90);
    expect(normalizeAuditHistoryRetentionDays(undefined)).toBe(90);
    expect(normalizeAuditHistoryRetentionDays(0)).toBe(90);
    expect(normalizeAuditHistoryRetentionDays(365)).toBe(90);
    expect(normalizeAuditHistoryRetentionDays(30)).toBe(30);
  });

  it('recognizes missing-column errors from PostgREST and PostgreSQL', () => {
    expect(isMissingAuditHistoryRetentionColumnError(new Error('PGRST204 column not found'))).toBe(true);
    expect(isMissingAuditHistoryRetentionColumnError({ code: '42703' })).toBe(true);
    expect(isMissingAuditHistoryRetentionColumnError(new Error('network unavailable'))).toBe(false);
  });

  it('calculates a UTC cutoff', () => {
    const now = new Date('2026-12-16T12:00:00.000Z');
    expect(getAuditHistoryCutoff(30, now)).toBe('2026-11-16T12:00:00.000Z');
    expect(getAuditHistoryCutoff(90, now)).toBe('2026-09-17T12:00:00.000Z');
  });
});
