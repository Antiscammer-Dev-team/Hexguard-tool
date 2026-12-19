import { describe, expect, it } from 'vitest';
import { DEFAULT_NETWORK, evaluateReports, normalizeSettings } from '../src/threat-network.js';

describe('threat network', () => {
  it('defaults to share off and receive off (opt-in)', () => {
    expect(DEFAULT_NETWORK).toEqual({ shareEnabled: false, receiveMode: 'off', minReports: 2 });
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_NETWORK);
    expect(normalizeSettings({ receive_mode: 'weird', min_reports: 99 })).toEqual(DEFAULT_NETWORK);
  });
  it('counts distinct other servers only', () => {
    const reports = [
      { guild_id: 'a', category: 'raid' },
      { guild_id: 'a', category: 'scam' },
      { guild_id: 'self', category: 'nuke' },
      { guild_id: 'b', category: 'raid' },
    ];
    const r = evaluateReports(reports, 'self', 2);
    expect(r.count).toBe(2);
    expect(r.flagged).toBe(true);
    expect(r.categories.sort()).toEqual(['raid', 'scam']);
    expect(evaluateReports(reports, 'self', 3).flagged).toBe(false);
    expect(evaluateReports([{ guild_id: 'self', category: 'x' }], 'self', 1).flagged).toBe(false);
  });
});
