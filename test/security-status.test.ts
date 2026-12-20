import { PermissionFlagsBits } from 'discord.js';
import { INVITE_LINKS } from '../src/invite-permissions.js';
import { describe, expect, it } from 'vitest';
import {
  buildSecurityStatus,
  countAdministratorRoles,
  securityCommand,
  type StatusInput,
  protectionSetupScoreLabel,
} from '../src/security-status.js';

const base: StatusInput = {
  antiNuke: {
    enabled: true,
    actionsEnabled: true,
    dryRun: false,
    rollbackMode: 'cleanup_and_restore',
  },
  raid: { enabled: true, autoLockdown: true, logChannelId: '1' },
  lockdownUntil: null,
  autoBan: false,
  delegates: 0,
  missingPermissions: [],
  botIsAdmin: false,
  roleBelowDangerous: false,
  manageServer: true,
  twoFactorRequired: true,
  administratorRoles: 0,
  spanish: false,
};

describe('/security status', () => {
  it('scores a fully configured server 100 with no to-dos', () => {
    const s = buildSecurityStatus(base);
    expect(s.score).toBe(100);
    expect(s.todos).toEqual([]);
  });
  it('flags alert-only anti-nuke, missing perms, role position and Administrator', () => {
    const s = buildSecurityStatus({
      ...base,
      antiNuke: { ...base.antiNuke, dryRun: true },
      missingPermissions: ['View Audit Log'],
      roleBelowDangerous: true,
      botIsAdmin: true,
    });
    expect(s.todos).toHaveLength(4);
    expect(s.score).toBe(60);
    expect(s.lines.find((line) => line.includes('Anti-nuke'))).toContain('alert only');
  });
  it('localizes new server-wide risk details in Spanish', () => {
    const s = buildSecurityStatus({
      ...base,
      spanish: true,
      raid: { ...base.raid, autoLockdown: false },
      manageServer: false,
      twoFactorRequired: false,
      administratorRoles: 8,
    });
    expect(s.lines.join(' ')).toContain('2FA para moderación');
    expect(s.lines.join(' ')).toContain('Gestionar servidor');
    expect(s.lines.join(' ')).toContain('Roles con Administrator');
    expect(s.todos.join(' ')).toContain('Activa el bloqueo automático');
    expect(s.todos.join(' ')).toContain('Exige 2FA');
    expect(s.todos.join(' ')).toContain('8 rol(es)');
  });

  it('does not report a perfect score when server-wide risks remain', () => {
    const s = buildSecurityStatus({
      ...base,
      raid: { ...base.raid, autoLockdown: false },
      manageServer: false,
      twoFactorRequired: false,
      administratorRoles: 8,
    });
    expect(s.score).toBe(70);
    expect(s.lines.join(' ')).toContain('not granted (optional)');
    expect(s.todos.join(' ')).not.toContain('Manage Server');
    expect(s.todos.join(' ')).toContain('2FA');
    expect(s.todos.join(' ')).toContain('8 role(s)');
  });
  it('excludes managed integration roles from Administrator role findings', () => {
    expect(
      countAdministratorRoles(
        [
          { id: 'guild', managed: false, permissions: { bitfield: PermissionFlagsBits.Administrator } },
          { id: 'human-admin', managed: false, permissions: { bitfield: PermissionFlagsBits.Administrator } },
          { id: 'bot-managed', managed: true, permissions: { bitfield: PermissionFlagsBits.Administrator } },
          { id: 'ordinary', managed: false, permissions: { bitfield: PermissionFlagsBits.ViewChannel } },
        ],
        'guild',
      ),
    ).toBe(1);
  });
  it('does not penalize missing optional Manage Server in English or Spanish', () => {
    const english = buildSecurityStatus({ ...base, manageServer: false });
    const spanish = buildSecurityStatus({ ...base, manageServer: false, spanish: true });
    expect(english.score).toBe(100);
    expect(english.todos).toEqual([]);
    expect(english.lines.join(' ')).toContain('not granted (optional)');
    expect(spanish.score).toBe(100);
    expect(spanish.todos).toEqual([]);
    expect(spanish.lines.join(' ')).toContain('no concedido (opcional)');
    expect(english.lines.join(' ')).toContain('[Full invite](' + INVITE_LINKS.full + ')');
    expect(spanish.lines.join(' ')).toContain('[Invitación Full](' + INVITE_LINKS.full + ')');
  });
  it('registers a localized guild command', () => {
    const json = securityCommand.toJSON();
    expect(json.name).toBe('security');
    expect(json.name_localizations?.['es-ES']).toBe('seguridad');
  });
});

describe('security score naming', () => {
  it('labels /security status as a protection setup score in both locales', () => {
    expect(protectionSetupScoreLabel(false)).toBe('Protection setup score');
    expect(protectionSetupScoreLabel(true)).toBe('Puntuación de configuración de protección');
    const english = buildSecurityStatus(base).lines.join(' ');
    const spanish = buildSecurityStatus({ ...base, spanish: true }).lines.join(' ');
    expect(english).toContain("how much of Hexguard's protection is configured");
    expect(english).toContain('server security audit score in `/audit`');
    expect(spanish).toContain('cuánto de la protección de Hexguard está configurado');
    expect(spanish).toContain('puntuación de auditoría de seguridad del servidor de `/audit`');
  });
});
