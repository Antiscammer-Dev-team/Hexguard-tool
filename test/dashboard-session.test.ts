import { describe, expect, it, vi } from 'vitest';
import {
  decryptDashboardSession,
  encryptDashboardSession,
  hashSessionCookie,
  signOAuthState,
  verifyOAuthState,
} from '../src/dashboard-session.js';

const secret = 'test-session-secret-with-sufficient-entropy';
const session = {
  user: { id: '1234567890', username: 'marcos', avatar: null },
  accessToken: 'discord-access-token',
  csrf: 'csrf-token',
  expiresAt: 2_000_000_000_000,
};

describe('stateless dashboard sessions', () => {
  it('encrypts and decrypts a session payload', () => {
    const cookie = encryptDashboardSession(session, secret);
    expect(cookie.split('.')).toHaveLength(4);
    expect(cookie.startsWith('v1.')).toBe(true);
    expect(cookie.length).toBeLessThan(4096);
    expect(decryptDashboardSession(cookie, secret, 1_900_000_000_000)).toEqual(session);
    expect(hashSessionCookie(cookie)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('rejects a manipulated cookie', () => {
    const cookie = encryptDashboardSession(session, secret);
    const parts = cookie.split('.');
    parts[2] = (parts[2][0] === 'A' ? 'B' : 'A') + parts[2].slice(1);
    const manipulated = parts.join('.');
    expect(decryptDashboardSession(manipulated, secret, 1_900_000_000_000)).toBeNull();
  });

  it('rejects an expired session', () => {
    const cookie = encryptDashboardSession(session, secret);
    expect(decryptDashboardSession(cookie, secret, session.expiresAt)).toBeNull();
  });

  it('remains valid after resetting the module cache', async () => {
    const cookie = encryptDashboardSession(session, secret);
    vi.resetModules();
    const freshModule = await import('../src/dashboard-session.js');
    expect(freshModule.decryptDashboardSession(cookie, secret, 1_900_000_000_000)).toEqual(
      session,
    );
  });
});

describe('stateless OAuth state', () => {
  it('accepts a valid signed state', () => {
    const cookie = signOAuthState('random-state', 2_000_000_000_000, secret);
    expect(verifyOAuthState(cookie, 'random-state', secret, 1_900_000_000_000)).toBe(true);
  });

  it('rejects a state with an invalid signature or mismatched query value', () => {
    const cookie = signOAuthState('random-state', 2_000_000_000_000, secret);
    expect(verifyOAuthState(cookie + 'x', 'random-state', secret, 1_900_000_000_000)).toBe(false);
    expect(verifyOAuthState(cookie, 'other-state', secret, 1_900_000_000_000)).toBe(false);
  });

  it('rejects an expired state', () => {
    const cookie = signOAuthState('random-state', 1_900_000_000_000, secret);
    expect(verifyOAuthState(cookie, 'random-state', secret, 1_900_000_000_000)).toBe(false);
  });
});
