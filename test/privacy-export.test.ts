import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('self-service privacy export', () => {
  it('exports owned rows in full, reduces editor references and includes ticket transcripts', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const urls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        urls.push(url);
        expect(init?.method ?? 'GET').toBe('GET');
        if (url.includes('/tickets_cases?user_id=')) {
          return new Response(
            JSON.stringify([{ id: 7, guild_id: 'g', user_id: 'u1', subject: 'help' }]),
          );
        }
        if (url.includes('/tickets_transcripts?case_id=in.(7)')) {
          return new Response(
            JSON.stringify([
              { id: 1, case_id: 7, content: 'hi from 123456789012345678 to 223456789012345678' },
            ]),
          );
        }
        if (url.includes('/mod_cases?moderator_id=')) {
          return new Response(
            JSON.stringify([
              { id: 3, guild_id: 'g', moderator_id: 'u1', target_id: 'someone-else', reason: 'x' },
            ]),
          );
        }
        return new Response('[]');
      }),
    );
    const { exportUserData } = await import('../src/dashboard-api.js');
    const result = await exportUserData('223456789012345678');
    const data = result.data as Record<string, Record<string, unknown>[]>;
    expect(data['tickets_cases submitted by user (transcripts cascade)'][0].subject).toBe('help');
    expect(data['tickets_transcripts of tickets submitted by user'][0].content).toBe(
      'hi from [other-user] to 223456789012345678',
    );
    const mod = data['mod_cases moderator reference'][0];
    expect(mod).toEqual({ id: 3, guild_id: 'g', moderator_id: 'u1' });
    expect(JSON.stringify(result)).not.toContain('someone-else');
    expect(urls.every((url) => !url.includes('eq.u2'))).toBe(true);
    expect(urls.some((url) => url.includes('/community_early_supporters?user_id=eq.'))).toBe(true);
  });
});
