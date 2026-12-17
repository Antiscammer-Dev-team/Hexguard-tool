import { describe, expect, it } from 'vitest';
import { DEFAULT_ANTINUKE_SETTINGS } from '../src/antinuke.js';
import { DEFAULT_RAID_SETTINGS } from '../src/raid.js';
import {
  buildSecurityPresetSnapshot,
  describeSecurityPresetChanges,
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
