import { describe, expect, it } from 'vitest';
import { formatOptionalSettingsLines } from '../src/settings-summary.js';
import { INVITE_LINKS } from '../src/invite-permissions.js';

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
      'AutoMod: unavailable (needs Manage Server, optional).' +
        ' Want this? Re-invite with the Full link (adds only Manage Server): [Full invite](' +
        INVITE_LINKS.full +
        ')',
      'Webhooks: not checked (needs Manage Webhooks)',
    ]);
    expect(lines[0]).not.toMatch(/optional\) rules$/);
  });

  it('offers the Full invite when AutoMod is unavailable because Manage Server is missing', () => {
    const english = formatOptionalSettingsLines(undefined, 0, false);
    const spanish = formatOptionalSettingsLines(undefined, 0, true);
    expect(english[0]).toContain('[Full invite](' + INVITE_LINKS.full + ')');
    expect(spanish[0]).toContain('[Invitación Full](' + INVITE_LINKS.full + ')');
    expect(english[1]).not.toContain(INVITE_LINKS.full);
    expect(spanish[1]).not.toContain(INVITE_LINKS.full);
  });

  it('does not offer the Full invite for a missing Manage Webhooks permission alone', () => {
    const english = formatOptionalSettingsLines(2, undefined, false);
    const spanish = formatOptionalSettingsLines(2, undefined, true);
    expect(english[0]).not.toContain(INVITE_LINKS.full);
    expect(english[1]).not.toContain(INVITE_LINKS.full);
    expect(spanish[0]).not.toContain(INVITE_LINKS.full);
    expect(spanish[1]).not.toContain(INVITE_LINKS.full);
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
      'AutoMod: no disponible (necesita Gestionar servidor, opcional).' +
        ' ¿Lo quieres? Vuelve a invitar con el enlace Full (solo añade Gestionar servidor): [Invitación Full](' +
        INVITE_LINKS.full +
        ')',
      'Webhooks: sin comprobar (requiere Gestionar webhooks)',
    ]);
    expect(lines[0]).not.toMatch(/opcional\) reglas$/);
  });
});
