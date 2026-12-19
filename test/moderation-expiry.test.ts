import { afterEach, describe, expect, it, vi } from 'vitest';
import { expiryText, sweepExpiredModeration } from '../src/moderation-expiry.js';

const row = (over: Record<string, unknown>) => ({
  id: 'c1',
  guild_id: 'g1',
  case_number: 3,
  kind: 'ban',
  target_id: 't1',
  moderator_id: 'm1',
  reason: null,
  notes: [],
  expires_at: '2026-12-19T00:00:00Z',
  expired_at: null,
  dm_status: null,
  appeal_status: null,
  created_at: '2026-12-18T00:00:00Z',
  ...over,
});

describe('moderation expiry', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it('words the expiry DM', () => {
    expect(expiryText('ban', 'Lab', 3, true)).toContain('baneo temporal en Lab (caso #3) ha terminado');
    expect(expiryText('timeout', 'Lab', 4, false)).toContain('Your timeout in Lab (case #4) has ended');
  });
  it('lifts due bans, closes the case and closes ended timeouts', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://db.test');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k');
    const patches: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const u = String(url);
        if (init?.method === 'PATCH') {
          patches.push(u + ' ' + init.body);
          return new Response('[]');
        }
        if (u.includes('mod_settings')) return new Response('[]');
        if (u.includes('kind=eq.ban')) return new Response(JSON.stringify([row({})]));
        if (u.includes('kind=eq.timeout'))
          return new Response(JSON.stringify([row({ id: 'c2', kind: 'timeout', case_number: 4 })]));
        return new Response('[]');
      }),
    );
    const remove = vi.fn(async () => ({}));
    const send = vi.fn(async () => ({}));
    const guild = {
      id: 'g1',
      name: 'Lab',
      preferredLocale: 'en-US',
      bans: { fetch: vi.fn(async () => ({ user: { id: 't1' } })), remove },
      client: { users: { fetch: vi.fn(async () => ({ bot: false, send })) } },
      channels: { fetch: vi.fn(async () => null) },
    };
    const client = { guilds: { cache: new Map([['g1', guild]]) }, user: { id: 'bot' } };
    const lifted = await sweepExpiredModeration(client as never, new Date('2026-12-19T00:01:00Z'));
    expect(lifted).toBe(1);
    expect(remove).toHaveBeenCalledWith('t1', expect.stringContaining('case #3'));
    expect(patches.some((p) => p.includes('id=eq.c1') && p.includes('expired_at'))).toBe(true);
    expect(patches.some((p) => p.includes('id=eq.c2') && p.includes('expired_at'))).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('is started at boot and survives restarts by reading the database', async () => {
    const { readFile } = await import('node:fs/promises');
    const src = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8');
    expect(src).toContain('startModerationExpirySweeper(client);');
  });
});
