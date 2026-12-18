import { describe, expect, it } from 'vitest';
import { buildSecurityStatus, securityCommand, type StatusInput } from '../src/security-status.js';

const base: StatusInput = {
  antiNuke: {
    enabled: true,
    actionsEnabled: true,
    dryRun: false,
    rollbackMode: 'cleanup_and_restore',
  },
  raid: { enabled: true, autoLockdown: false, logChannelId: '1' },
  lockdownUntil: null,
  autoBan: false,
  delegates: 0,
  missingPermissions: [],
  botIsAdmin: false,
  roleBelowDangerous: false,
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
    expect(s.score).toBe(40);
    expect(s.lines[0]).toContain('alert only');
  });
  it('registers a localized guild command', () => {
    const json = securityCommand.toJSON();
    expect(json.name).toBe('security');
    expect(json.name_localizations?.['es-ES']).toBe('seguridad');
  });
});
