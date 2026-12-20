import { describe, expect, it } from 'vitest';
import { formatOptionalSettingsLines } from '../src/settings-summary.js';

describe('optional server settings status', () => {
  it('shows AutoMod availability and a checked webhook count in English', () => {
    expect(formatOptionalSettingsLines(2, 0, false)).toEqual([
      'AutoMod: 2 rules',
      'Webhooks: 0 (checked)',
    ]);
  });

  it('explains unavailable optional checks in English without a dangling label', () => {
    const lines = formatOptionalSettingsLines(undefined, undefined, false);
    expect(lines).toEqual([
      'AutoMod: unavailable (needs Manage Server, optional)',
      'Webhooks: not checked (needs Manage Webhooks)',
    ]);
    expect(lines[0]).not.toMatch(/optional\) rules$/);
  });

  it('shows AutoMod availability and a checked webhook count in Spanish', () => {
    expect(formatOptionalSettingsLines(2, 0, true)).toEqual([
      'AutoMod: 2 reglas',
      'Webhooks: 0 (comprobado)',
    ]);
  });

  it('explains unavailable optional checks in Spanish without a dangling label', () => {
    const lines = formatOptionalSettingsLines(undefined, undefined, true);
    expect(lines).toEqual([
      'AutoMod: no disponible (necesita Gestionar servidor, opcional)',
      'Webhooks: sin comprobar (requiere Gestionar webhooks)',
    ]);
    expect(lines[0]).not.toMatch(/opcional\) reglas$/);
  });
});
