import { describe, expect, it } from 'vitest';
import { buildCaption } from '../scripts/build-social-caption.mjs';

const approvedV020Caption =
  "🛡️ Hexguard v0.2: security posture management for Discord.\n\nMost Discord servers are not hacked through exploits. They're compromised through misconfiguration: dangerous permissions on @everyone, admin roles handed out freely, stale invites and unmonitored webhooks.\n\nHexguard audits your server against 31 security checks and gives you a clear risk score, with findings ranked by severity. Every fix follows a controlled change process: preview, explicit confirmation, full audit log and one-click rollback. Nothing changes without your approval.\n\nNew in v0.2: a web dashboard with score history, and an AI assistant in your DMs that turns plain requests into reviewed fix plans.\n\nFree. Open source. Least privilege by design.\n\n🇪🇸 La mayoría de servidores no caen por un hackeo, sino por una mala configuración. Hexguard revisa 31 puntos de seguridad, te da una puntuación de riesgo y arregla con vista previa, confirmación y deshacer.\n\n🔗 Link in bio · /audit\n\n#discord #discordbot #cybersecurity #opensource";

describe('buildCaption', () => {
  it('matches the approved v0.2.0 caption exactly', () => {
    expect(
      buildCaption({
        title: 'Hexguard v0.2.0',
        tag: 'v0.2.0',
        notes: 'Release notes are supplied by CHANGELOG.md.',
      }),
    ).toBe(approvedV020Caption);
  });

  it('builds a short human caption without PR numbers or duplicated lists', () => {
    const result = buildCaption({
      title: 'Security improvements',
      tag: 'v1.0.0',
      notes:
        '- Add improved audits with many details; more text (#12)\n- Safer fixes (#13)\n- Third\n- Fourth',
    });

    expect(result).toContain('Hexguard v1.0.0');
    expect(result).toContain('• Improved audits');
    expect(result).not.toMatch(/#\d/);
    expect(result).not.toContain('Fourth');
    expect(result).toContain('Free · Link in bio');
    expect(result.match(/Safer fixes/g)).toHaveLength(1);
  });

  it('uses curated hook and bullets when given', () => {
    const result = buildCaption({ tag: 'v0.7.0', hook: 'Hook', bullets: ['A', 'B', 'C', 'D'] });
    expect(result.startsWith('Hook')).toBe(true);
    expect(result).not.toContain('• D');
  });
});
