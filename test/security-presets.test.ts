import { describe, expect, it } from 'vitest';
import { DEFAULT_ANTINUKE_SETTINGS } from '../src/antinuke.js';
import { DEFAULT_RAID_SETTINGS } from '../src/raid.js';
import {
  buildSecurityPresetSnapshot,
  describeSecurityPresetChanges,
  getSecurityPresetRequirementErrors,
  type SecurityPresetSnapshot,
} from '../src/security-presets.js';

const current: SecurityPresetSnapshot = {
  antiNuke: {
    ...DEFAULT_ANTINUKE_SETTINGS,
    enabled: false,
    logChannelId: 'old-log',
    trustedUserIds: ['trusted-user'],
    trustedRoleIds: ['trusted-role'],
  },
  raid: { ...DEFAULT_RAID_SETTINGS, enabled: false, minAccountAgeDays: 0, logChannelId: 'old-log' },
};

describe('dashboard security presets', () => {
  it('Vigilar enables monitoring but keeps every response alert-only', () => {
    const next = buildSecurityPresetSnapshot(current, 'watch', { logChannelId: 'logs' });
    expect(next.antiNuke).toMatchObject({
      enabled: true,
      actionsEnabled: false,
      dryRun: true,
      responseAction: 'none',
    });
    expect(next.raid).toMatchObject({
      enabled: true,
      autoLockdown: false,
      newAccountAction: 'alert_only',
      minAccountAgeDays: 7,
    });
    expect(next.antiNuke.trustedUserIds).toEqual(['trusted-user']);
    expect(next.antiNuke.trustedRoleIds).toEqual(['trusted-role']);
  });
  it('Proteger disables dry-run and permits only reversible role removal', () => {
    const next = buildSecurityPresetSnapshot(current, 'protect', { logChannelId: 'logs' });
    expect(next.antiNuke).toMatchObject({
      enabled: true,
      actionsEnabled: true,
      dryRun: false,
      responseAction: 'remove-roles',
    });
    expect(next.raid).toMatchObject({
      enabled: true,
      autoLockdown: false,
      newAccountAction: 'alert_only',
      minAccountAgeDays: 7,
    });
  });
  it('Búnker uses quarantine and enables raid auto-lockdown', () => {
    const next = buildSecurityPresetSnapshot(current, 'bunker', {
      logChannelId: 'logs',
      quarantineRoleId: 'quarantine',
    });
    expect(next.antiNuke).toMatchObject({
      enabled: true,
      actionsEnabled: true,
      dryRun: false,
      responseAction: 'quarantine',
      quarantineRoleId: 'quarantine',
    });
    expect(next.raid.autoLockdown).toBe(true);
  });
  it('returns a concise diff for the explicit preview', () => {
    const next = buildSecurityPresetSnapshot(current, 'protect', { logChannelId: 'logs' });
    const changes = describeSecurityPresetChanges(current, next);
    expect(changes.some((change) => change.setting === 'Anti-nuke response')).toBe(true);
    expect(changes.some((change) => change.setting === 'Minimum account age')).toBe(true);
  });
});

describe('security preset setup requirements', () => {
  it('lists every missing permission and role-hierarchy requirement for Búnker', () => {
    const target = buildSecurityPresetSnapshot(current, 'bunker', {
      logChannelId: 'logs',
      quarantineRoleId: 'quarantine',
    });
    const guild = {
      id: 'guild',
      members: {
        me: {
          permissions: { has: () => false },
          roles: { highest: { comparePositionTo: () => -1 } },
        },
      },
      channels: {
        cache: new Map([
          ['logs', { type: 0, permissionsFor: () => ({ has: () => false }) }],
        ]),
      },
      roles: { cache: new Map([['quarantine', { id: 'quarantine', managed: false }]]) },
    } as never;
    const missing = getSecurityPresetRequirementErrors(guild, target);
    expect(missing).toContain('Missing server permission: View Audit Log.');
    expect(missing).toContain('Missing channel permission: View Channel.');
    expect(missing).toContain('Missing channel permission: Send Messages.');
    expect(missing).toContain('Missing channel permission: Embed Links.');
    expect(missing).toContain('Missing server permission: Manage Roles.');
    expect(missing).toContain('The quarantine role must be below Hexguard in the role hierarchy.');
    expect(missing).toContain('Missing server permission: Manage Channels.');
    expect(missing).toContain('Missing server permission: Manage Server.');
    const mismatchedLogs = {
      ...target,
      raid: { ...target.raid, logChannelId: 'different-log' },
    };
    expect(getSecurityPresetRequirementErrors(guild, mismatchedLogs)).toContain(
      'Choose one shared text log channel for Anti-nuke and Raid Mode.',
    );
  });
});
