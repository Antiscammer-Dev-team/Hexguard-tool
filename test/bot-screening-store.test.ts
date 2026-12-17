import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBotScreeningCase } from '../src/bot-screening-store.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('Bot Screening tactic persistence', () => {
  it('persists rogue-bot alongside the case record', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    let body: Record<string, unknown> = {};
    vi.stubGlobal('fetch', vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      return new Response(JSON.stringify([{ id: 'case-1' }]), { status: 201 });
    }));

    await createBotScreeningCase({
      guildId: 'guild-1',
      botId: 'bot-1',
      addedBy: 'moderator-1',
      dangerousPermissions: ['ManageRoles'],
      roleIds: [],
      status: 'alerted',
      tactic: 'rogue-bot',
    });

    expect(body).toMatchObject({
      guild_id: 'guild-1',
      bot_id: 'bot-1',
      tactic: 'rogue-bot',
    });
  });
});
