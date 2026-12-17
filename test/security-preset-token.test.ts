import { describe, expect, it } from 'vitest';
import { DEFAULT_ANTINUKE_SETTINGS } from '../src/antinuke.js';
import { DEFAULT_RAID_SETTINGS } from '../src/raid.js';
import {
  signDashboardPresetToken,
  verifyDashboardPresetToken,
} from '../src/security-preset-token.js';

const secret = 'test-session-secret-with-sufficient-entropy';
const payload = {
  sessionId: 'session-1',
  userId: 'user-1',
  guildId: 'guild-1',
  preset: 'protect' as const,
  expiresAt: 2_000_000_000_000,
  fingerprint: 'managed-settings-fingerprint',
  before: {
    antiNuke: DEFAULT_ANTINUKE_SETTINGS,
    raid: DEFAULT_RAID_SETTINGS,
  },
  beforeState: { activePreset: null },
  options: { logChannelId: 'channel-1', quarantineRoleId: null },
};

describe('stateless signed security-preset tokens', () => {
  it('verifies after process-local state is absent', () => {
    const token = signDashboardPresetToken(payload, secret);
    expect(verifyDashboardPresetToken(token, secret, 1_900_000_000_000)).toEqual(payload);
  });

  it('rejects modified tokens and a different signing secret', () => {
    const token = signDashboardPresetToken(payload, secret);
    expect(verifyDashboardPresetToken(token + 'x', secret)).toBeNull();
    expect(verifyDashboardPresetToken(token, 'different-session-secret')).toBeNull();
  });

  it('rejects expired tokens', () => {
    const token = signDashboardPresetToken(payload, secret);
    expect(verifyDashboardPresetToken(token, secret, payload.expiresAt)).toBeNull();
  });
});
