import { describe, expect, it } from 'vitest';
import {
  DASHBOARD_SECURITY_HEADERS,
  safeTokenEqual,
  validDashboardMutation,
  validGuildDataDeletionMutation,
} from '../src/dashboard-api.js';

describe('dashboard security hardening', () => {
  it('compares CSRF tokens safely', () => {
    expect(safeTokenEqual('abc', 'abc')).toBe(true);
    expect(safeTokenEqual('abd', 'abc')).toBe(false);
    expect(safeTokenEqual('ab', 'abc')).toBe(false);
    expect(safeTokenEqual(undefined, 'abc')).toBe(false);
    expect(safeTokenEqual(['abc'], 'abc')).toBe(false);
    expect(safeTokenEqual('', '')).toBe(false);
  });
  it('keeps mutation checks working', () => {
    expect(validDashboardMutation('https://h.test', 'h.test', 't', 't')).toBe(true);
    expect(validDashboardMutation(undefined, 'h.test', 't', 't')).toBe(true);
    expect(validDashboardMutation('https://evil.test', 'h.test', 't', 't')).toBe(false);
    expect(validDashboardMutation('https://h.test', 'h.test', 'x', 't')).toBe(false);
    expect(validGuildDataDeletionMutation(undefined, 'h.test', 't', 't')).toBe(false);
    expect(validGuildDataDeletionMutation('https://h.test', 'h.test', 't', 't')).toBe(true);
  });
  it('forbids framing the dashboard', () => {
    expect(DASHBOARD_SECURITY_HEADERS['X-Frame-Options']).toBe('DENY');
    expect(DASHBOARD_SECURITY_HEADERS['Content-Security-Policy']).toContain(
      "frame-ancestors 'none'",
    );
  });
});
