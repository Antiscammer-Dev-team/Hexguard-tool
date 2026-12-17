import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('temporary Anti-nuke trust', () => {
  it('does not modify an existing permanent trusted-user row', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const requests: Array<{ url: string; method: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        requests.push({ url: String(input), method: init?.method ?? 'GET' });
        return new Response(JSON.stringify([{ expires_at: null }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    const { addAntiNukeTrustedUser } = await import('../src/dashboard-api.js');
    const result = await addAntiNukeTrustedUser(
      '111111111111111111',
      '222222222222222222',
      '2026-12-17T00:00:00.000Z',
    );

    expect(result).toBe('permanent');
    expect(requests).toHaveLength(1);
    expect(requests[0]?.method).toBe('GET');
    expect(requests[0]?.url).toContain('select=expires_at');
    expect(requests.some((request) => request.method === 'POST' || request.method === 'PATCH')).toBe(false);
  });

  it('updates an existing temporary trusted-user row only while expiry remains non-null', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const requests: Array<{ url: string; method: string; body: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        requests.push({
          url: String(input),
          method: init?.method ?? 'GET',
          body: String(init?.body ?? ''),
        });
        return new Response(JSON.stringify([{ expires_at: '2026-12-16T12:00:00.000Z' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    const { addAntiNukeTrustedUser } = await import('../src/dashboard-api.js');
    const result = await addAntiNukeTrustedUser(
      '111111111111111111',
      '222222222222222222',
      '2026-12-17T00:00:00.000Z',
    );

    expect(result).toBe('added');
    expect(requests).toHaveLength(2);
    expect(requests[1]?.method).toBe('PATCH');
    expect(requests[1]?.url).toContain('expires_at=not.is.null');
    expect(requests[1]?.body).toContain('"expires_at":"2026-12-17T00:00:00.000Z"');
  });
});
