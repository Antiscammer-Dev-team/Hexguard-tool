import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAllowedTurnstileHostname, verifyTurnstileToken } from '../src/turnstile.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Cloudflare Turnstile verification', () => {
  it('accepts production widget hostnames and allows localhost only outside production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(isAllowedTurnstileHostname('hexdrifter0.github.io')).toBe(true);
    expect(isAllowedTurnstileHostname('hexguard.pages.dev')).toBe(true);
    expect(isAllowedTurnstileHostname('localhost')).toBe(false);
    vi.stubEnv('NODE_ENV', 'development');
    expect(isAllowedTurnstileHostname('localhost')).toBe(true);
    expect(isAllowedTurnstileHostname('hexguard-4uhp.onrender.com')).toBe(false);
    expect(isAllowedTurnstileHostname(undefined)).toBe(false);
  });

  it('sends the token and secret to Cloudflare Siteverify and checks the returned hostname', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.body as URLSearchParams;
      expect(init?.method).toBe('POST');
      expect(init?.headers).toEqual({ 'Content-Type': 'application/x-www-form-urlencoded' });
      expect(body.get('secret')).toBe('test-secret');
      expect(body.get('response')).toBe('test-token');
      expect(body.get('remoteip')).toBe('203.0.113.10');
      return new Response(JSON.stringify({ success: true, hostname: 'hexguard.pages.dev' }), {
        status: 200,
      });
    });
    await expect(
      verifyTurnstileToken('test-token', 'test-secret', '203.0.113.10', fetcher as typeof fetch),
    ).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0][0])).toBe(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    );
  });

  it('rejects unsuccessful and unapproved-hostname responses and refuses empty inputs', async () => {
    const failed = vi.fn(async () => new Response(JSON.stringify({ success: false }), { status: 200 }));
    const wrongHost = vi.fn(async () => new Response(JSON.stringify({
      success: true, hostname: 'attacker.example',
    }), { status: 200 }));
    await expect(verifyTurnstileToken('bad-token', 'test-secret', undefined, failed as typeof fetch)).resolves.toBe(false);
    await expect(verifyTurnstileToken('valid-token', 'test-secret', undefined, wrongHost as typeof fetch)).resolves.toBe(false);
    await expect(verifyTurnstileToken('', 'test-secret', undefined, wrongHost as typeof fetch)).resolves.toBe(false);
    await expect(verifyTurnstileToken('valid-token', '', undefined, wrongHost as typeof fetch)).resolves.toBe(false);
    expect(wrongHost).toHaveBeenCalledTimes(1);
  });

  it('fails closed when Cloudflare is unavailable or returns a non-success status', async () => {
    const unavailable = vi.fn(async () => { throw new Error('network detail'); });
    const badStatus = vi.fn(async () => new Response('', { status: 503 }));
    await expect(verifyTurnstileToken('token', 'secret', undefined, unavailable as typeof fetch)).resolves.toBe(false);
    await expect(verifyTurnstileToken('token', 'secret', undefined, badStatus as typeof fetch)).resolves.toBe(false);
  });
});
