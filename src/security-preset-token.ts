import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SecurityPresetName, SecurityPresetSnapshot } from './security-presets.js';

export type DashboardPresetTokenPayload = {
  sessionId: string;
  userId: string;
  guildId: string;
  preset: SecurityPresetName | 'previous';
  expiresAt: number;
  fingerprint: string;
  before: SecurityPresetSnapshot;
  beforeState: { activePreset: SecurityPresetName | null };
  options: { logChannelId: string | null; quarantineRoleId: string | null };
};

function tokenSignature(encodedPayload: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(encodedPayload).digest();
}

export function signDashboardPresetToken(
  payload: DashboardPresetTokenPayload,
  secret: string,
): string {
  if (!secret) throw new Error('SESSION_SECRET is required');
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = tokenSignature(encodedPayload, secret).toString('base64url');
  return encodedPayload + '.' + signature;
}

export function verifyDashboardPresetToken(
  token: string,
  secret: string,
  now = Date.now(),
): DashboardPresetTokenPayload | null {
  if (!token || token.length > 12_000 || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;

  try {
    const supplied = Buffer.from(parts[1], 'base64url');
    const expected = tokenSignature(parts[0], secret);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;

    const payload = JSON.parse(
      Buffer.from(parts[0], 'base64url').toString('utf8'),
    ) as DashboardPresetTokenPayload;
    if (
      !payload ||
      typeof payload.sessionId !== 'string' ||
      typeof payload.userId !== 'string' ||
      typeof payload.guildId !== 'string' ||
      !['watch', 'protect', 'bunker', 'previous'].includes(payload.preset) ||
      !Number.isSafeInteger(payload.expiresAt) ||
      payload.expiresAt <= now ||
      typeof payload.fingerprint !== 'string' ||
      !payload.before ||
      !payload.beforeState ||
      !payload.options ||
      !(
        payload.options.logChannelId === null || typeof payload.options.logChannelId === 'string'
      ) ||
      !(
        payload.options.quarantineRoleId === null ||
        typeof payload.options.quarantineRoleId === 'string'
      )
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
