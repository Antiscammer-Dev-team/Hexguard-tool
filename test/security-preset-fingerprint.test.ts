import { describe, expect, it } from 'vitest';
import { DEFAULT_ANTINUKE_SETTINGS } from '../src/antinuke.js';
import { DEFAULT_RAID_SETTINGS } from '../src/raid.js';
import type { SecurityPresetSnapshot } from '../src/security-presets.js';
import {
  securityFingerprint,
  securityPresetConflict,
  securityPresetChangedFields,
} from '../src/security-preset-fingerprint.js';

const snapshot: SecurityPresetSnapshot = {
  antiNuke: {
    ...DEFAULT_ANTINUKE_SETTINGS,
    enabled: true,
    logChannelId: 'channel-1',
    actionsEnabled: true,
    dryRun: false,
    responseAction: 'remove-roles',
    quarantineRoleId: null,
  },
  raid: {
    ...DEFAULT_RAID_SETTINGS,
    enabled: true,
    minAccountAgeDays: 7,
    newAccountAction: 'alert_only',
    autoLockdown: false,
    logChannelId: 'channel-1',
  },
};
const state = { activePreset: 'protect' as const };

describe('security preset preview/confirm fingerprint', () => {
  it('accepts preview then confirm when managed settings are unchanged', () => {
    const preview = structuredClone(snapshot);
    const confirm = structuredClone(snapshot);

    expect(securityFingerprint(preview, state)).toBe(securityFingerprint(confirm, state));
    expect(securityPresetConflict(preview, state, confirm, { ...state })).toBeNull();
  });

  it('ignores property insertion order and fields not managed by presets', () => {
    const reordered = {
      antiNuke: Object.fromEntries(Object.entries(snapshot.antiNuke).reverse()),
      raid: Object.fromEntries([
        ...Object.entries(snapshot.raid).reverse(),
        ['webhookSpamThreshold', 99],
      ]),
    } as unknown as SecurityPresetSnapshot;

    expect(securityFingerprint(snapshot, state)).toBe(
      securityFingerprint(reordered, state),
    );
    expect(securityPresetChangedFields(snapshot, state, reordered, state)).toEqual([]);
  });

  it('ignores JSONB history snapshots and previousPreset when preset-managed values are unchanged', () => {
    const previewState = {
      activePreset: 'protect' as const,
      previousPreset: 'watch',
      previousSnapshot: { raid: { z: 1, a: 2 } },
    };
    const confirmState = {
      activePreset: 'protect' as const,
      previousPreset: 'bunker',
      previousSnapshot: { raid: { a: 2, z: 1 } },
    };

    expect(securityPresetConflict(snapshot, previewState, snapshot, confirmState)).toBeNull();
  });

  it('returns a 409 conflict with the exact changed managed field', () => {
    const changed = structuredClone(snapshot);
    changed.antiNuke.responseAction = 'kick';

    expect(securityPresetConflict(snapshot, state, changed, state)).toEqual({
      status: 409,
      changed: ['antiNuke.responseAction'],
    });
  });

  it('includes activePreset in the managed fingerprint', () => {
    expect(
      securityPresetConflict(snapshot, state, snapshot, { activePreset: 'watch' }),
    ).toEqual({ status: 409, changed: ['activePreset'] });
  });

  it('normalizes undefined and non-finite managed values consistently', () => {
    const malformed = structuredClone(snapshot) as unknown as {
      antiNuke: Record<string, unknown>;
      raid: Record<string, unknown>;
    };
    malformed.antiNuke.logChannelId = undefined;
    malformed.raid.minAccountAgeDays = Number.NaN;
    const normalized = structuredClone(snapshot) as unknown as {
      antiNuke: Record<string, unknown>;
      raid: Record<string, unknown>;
    };
    normalized.antiNuke.logChannelId = null;
    normalized.raid.minAccountAgeDays = null;

    expect(securityFingerprint(malformed as unknown as SecurityPresetSnapshot, state)).toBe(
      securityFingerprint(normalized as unknown as SecurityPresetSnapshot, state),
    );
  });
});
