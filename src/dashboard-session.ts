import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

export type DashboardSessionPayload = {
  user: { id: string; username: string; avatar: string | null };
  accessToken: string;
  csrf: string;
  expiresAt: number;
};

const SESSION_INFO = 'hexguard-session-v1';
const SESSION_VERSION = 'v1';
const SESSION_IV_BYTES = 12;
const SESSION_TAG_BYTES = 16;

function deriveSessionKey(secret: string): Buffer {
  if (!secret) throw new Error('SESSION_SECRET is required');
  return Buffer.from(
    hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), SESSION_INFO, 32),
  );
}

export function hashSessionCookie(cookie: string): string {
  return createHash('sha256').update(cookie).digest('base64url');
}

export function encryptDashboardSession(value: DashboardSessionPayload, secret: string): string {
  const iv = randomBytes(SESSION_IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', deriveSessionKey(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    SESSION_VERSION,
    iv.toString('base64url'),
    ciphertext.toString('base64url'),
    tag.toString('base64url'),
  ].join('.');
}

export function decryptDashboardSession<
  T extends DashboardSessionPayload = DashboardSessionPayload,
>(cookie: string, secret: string, now = Date.now()): T | null {
  try {
    if (!cookie || cookie.length > 4096) return null;
    const parts = cookie.split('.');
    if (parts.length !== 4 || parts[0] !== SESSION_VERSION) return null;
    const [, encodedIv, encodedCiphertext, encodedTag] = parts;
    if (!encodedIv || !encodedCiphertext || !encodedTag) return null;
    const iv = Buffer.from(encodedIv, 'base64url');
    const ciphertext = Buffer.from(encodedCiphertext, 'base64url');
    const tag = Buffer.from(encodedTag, 'base64url');
    if (iv.length !== SESSION_IV_BYTES || tag.length !== SESSION_TAG_BYTES || !ciphertext.length) {
      return null;
    }
    const decipher = createDecipheriv('aes-256-gcm', deriveSessionKey(secret), iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
      'utf8',
    );
    const value = JSON.parse(plaintext) as T;
    if (
      !value ||
      typeof value !== 'object' ||
      !value.user ||
      typeof value.user.id !== 'string' ||
      typeof value.user.username !== 'string' ||
      !(typeof value.user.avatar === 'string' || value.user.avatar === null) ||
      typeof value.accessToken !== 'string' ||
      typeof value.csrf !== 'string' ||
      !Number.isFinite(value.expiresAt) ||
      value.expiresAt <= now
    ) {
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

function oauthStateMac(state: string, expiry: string, secret: string): Buffer {
  if (!secret) throw new Error('SESSION_SECRET is required');
  return createHmac('sha256', secret)
    .update(state + '.' + expiry)
    .digest();
}

export function signOAuthState(state: string, expiresAt: number, secret: string): string {
  const expiry = String(expiresAt);
  return [state, expiry, oauthStateMac(state, expiry, secret).toString('base64url')].join('.');
}

export function verifyOAuthState(
  cookie: string,
  expectedState: string,
  secret: string,
  now = Date.now(),
): boolean {
  try {
    const parts = cookie.split('.');
    if (parts.length !== 3) return false;
    const [state, expiry, encodedMac] = parts;
    if (!state || state !== expectedState || !/^\d+$/.test(expiry) || !encodedMac) return false;
    const expiresAt = Number(expiry);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return false;
    const supplied = Buffer.from(encodedMac, 'base64url');
    const expected = oauthStateMac(state, expiry, secret);
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  } catch {
    return false;
  }
}
