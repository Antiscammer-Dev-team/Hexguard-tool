import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FOUNDING_TOTAL,
  claimFounding,
  computeStatus,
  foundingPerks,
  getFoundingStatus,
  grantFounding,
  isSnowflake,
  resetFoundingCache,
  revokeFounding,
} from '../src/founding.js';
import { buildFoundingEmbed, handleFoundingClaimCommand } from '../src/founding.js';

const id = '1582433462713847818';
const owner = '1582433462713847000';
const row = (guild_id: string) => ({ guild_id, claimed_at: '2026-12-19T10:00:00Z' });
function res(body: unknown, ok = true) {
  return { ok, status: ok ? 200 : 500, text: async () => JSON.stringify(body) } as Response;
}
const env = () => {
  vi.stubEnv('SUPABASE_URL', 'https://x.supabase.co');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'k');
};

describe('founding', () => {
  afterEach(() => {
    resetFoundingCache();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  it('rejects junk ids', () => {
    expect(isSnowflake(id)).toBe(true);
    expect(isSnowflake('123')).toBe(false);
  });
  it('clamps the counter', () => {
    expect(computeStatus(3).left).toBe(97);
    expect(computeStatus(500).left).toBe(0);
    expect(computeStatus(-2).taken).toBe(0);
  });
  it('public status never throws without storage', async () => {
    const s = await getFoundingStatus();
    expect(s.available).toBe(false);
    expect(s.total).toBe(FOUNDING_TOTAL);
  });
  it('counts only valid rows from founding_guilds', async () => {
    env();
    const f = vi.fn(async () => res([row(id), row('bad')]));
    const s = await getFoundingStatus(f as unknown as typeof fetch);
    expect(s).toMatchObject({ taken: 1, left: 99, available: true });
    expect(String(f.mock.calls[0]?.[0])).toContain('founding_guilds');
  });
  it('grant: already, full, granted, lost race', async () => {
    env();
    const one = vi.fn(async () => res([row(id)]));
    expect(await grantFounding(id, one as unknown as typeof fetch)).toBe('already');
    const full = Array.from({ length: 100 }, (_, n) => row(String(10n ** 17n + BigInt(n))));
    expect(await grantFounding(id, (async () => res(full)) as unknown as typeof fetch)).toBe(
      'full',
    );
    const f3 = vi.fn(async (_u: string, init?: RequestInit) =>
      init?.method === 'POST' ? res([row(id)]) : res([]),
    );
    expect(await grantFounding(id, f3 as unknown as typeof fetch, owner, 'claim')).toBe('granted');
    const body = JSON.parse(String((f3.mock.calls[1]?.[1] as RequestInit).body));
    expect(body).toEqual({ guild_id: id, owner_id: owner, source: 'claim' });
    const race = vi.fn(async (_u: string, init?: RequestInit) =>
      init?.method === 'POST' ? res([]) : res([]),
    );
    expect(await grantFounding(id, race as unknown as typeof fetch)).toBe('already');
  });
  it('claim: only the server owner, once', async () => {
    env();
    const g = { id, ownerId: owner };
    expect(await claimFounding(g, '1582433462713847111')).toBe('not-owner');
    const f = vi.fn(async (_u: string, init?: RequestInit) =>
      init?.method === 'POST' ? res([row(id)]) : res([]),
    );
    expect(await claimFounding(g, owner, f as unknown as typeof fetch)).toBe('granted');
    const again = vi.fn(async () => res([row(id)]));
    expect(await claimFounding(g, owner, again as unknown as typeof fetch)).toBe('already');
    const down = vi.fn(async () => res(null, false));
    expect(await claimFounding(g, owner, down as unknown as typeof fetch)).toBe('unavailable');
  });
  it('promises only what /founding lists', () => {
    const text = foundingPerks(false).join(' ') + foundingPerks(true).join(' ');
    expect(foundingPerks(false)).toHaveLength(3);
    expect(text).not.toMatch(/7 days|7 días|deadline|direct channel|canal directo|hold/i);
  });
  it('embed hides the count below 10 claims', () => {
    expect(buildFoundingEmbed(computeStatus(9)).data.description).not.toContain('spots left');
    expect(buildFoundingEmbed(computeStatus(10)).data.description).toContain('90/100 spots left');
  });
  it('revoke reports whether a row was removed', async () => {
    env();
    const f = vi.fn(async () => res([row(id)]));
    expect(await revokeFounding(id, f as unknown as typeof fetch)).toBe(true);
    const g = vi.fn(async () => res([]));
    expect(await revokeFounding(id, g as unknown as typeof fetch)).toBe(false);
  });
  it('/founding-claim asks the server owner to confirm before claiming', async () => {
    const collector = { on: vi.fn() };
    const message = { createMessageComponentCollector: vi.fn(() => collector) };
    const i = {
      commandName: 'founding-claim',
      guild: { id, ownerId: owner, name: 'Lab' },
      user: { id: owner },
      locale: 'en-US',
      deferred: false,
      replied: false,
      reply: vi.fn(async () => message),
      editReply: vi.fn(async () => message),
    };
    expect(await handleFoundingClaimCommand(i as never)).toBe(true);
    expect(i.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        embeds: [
          expect.objectContaining({
            data: expect.objectContaining({
              description: expect.stringContaining('only claimed if you press **Confirm**'),
            }),
          }),
        ],
        components: [expect.anything()],
      }),
    );
    expect(message.createMessageComponentCollector).toHaveBeenCalledWith({ time: 60_000 });
    expect(collector.on).toHaveBeenCalledWith('collect', expect.any(Function));
    expect(i.editReply).not.toHaveBeenCalled();
  });

  it('/founding-claim calls the claim only after the owner confirms', async () => {
    env();
    const fetcher = vi.fn(async () => res([row(id)]));
    vi.stubGlobal('fetch', fetcher);
    const handlers: Record<string, (collected: unknown, reason?: string) => unknown> = {};
    const collector = {
      on: vi.fn((event: string, handler: (collected: unknown, reason?: string) => unknown) => {
        handlers[event] = handler;
      }),
      stop: vi.fn(),
    };
    const message = { createMessageComponentCollector: vi.fn(() => collector), edit: vi.fn() };
    const i = {
      commandName: 'founding-claim',
      guild: { id, ownerId: owner, name: 'Lab' },
      user: { id: owner },
      locale: 'en-US',
      deferred: false,
      replied: false,
      reply: vi.fn(async () => message),
    };

    await handleFoundingClaimCommand(i as never);
    expect(fetcher).not.toHaveBeenCalled();
    const button = {
      user: { id: owner },
      customId: 'founding-claim:confirm',
      deferUpdate: vi.fn(),
      editReply: vi.fn(),
    };
    await handlers.collect(button);
    expect(fetcher).toHaveBeenCalled();
    expect(button.deferUpdate).toHaveBeenCalled();
    expect(button.editReply).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining('already a Founding Server') }),
    );
  });

  it('/founding-claim cancel and timeout never call the claim', async () => {
    env();
    const fetcher = vi.fn(async () => res([]));
    vi.stubGlobal('fetch', fetcher);
    const handlers: Record<string, (collected: unknown, reason?: string) => unknown> = {};
    const collector = {
      on: vi.fn((event: string, handler: (collected: unknown, reason?: string) => unknown) => {
        handlers[event] = handler;
      }),
      stop: vi.fn(),
    };
    const message = {
      createMessageComponentCollector: vi.fn(() => collector),
      edit: vi.fn(async () => undefined),
    };
    const i = {
      commandName: 'founding-claim',
      guild: { id, ownerId: owner, name: 'Lab' },
      user: { id: owner },
      locale: 'en-US',
      deferred: false,
      replied: false,
      reply: vi.fn(async () => message),
    };

    await handleFoundingClaimCommand(i as never);
    const cancel = {
      user: { id: owner },
      customId: 'founding-claim:cancel',
      update: vi.fn(),
    };
    await handlers.collect(cancel);
    expect(cancel.update).toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.stringContaining('Claim cancelled') }),
    );
    expect(fetcher).not.toHaveBeenCalled();

    await handlers.end([], 'time');
    await Promise.resolve();
    expect(message.edit).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'Confirmation expired. No spot was reserved.' }),
    );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('/founding-claim rejects non-owners without showing confirmation buttons', async () => {
    const i = {
      commandName: 'founding-claim',
      guild: { id, ownerId: owner, name: 'Lab' },
      user: { id: '1582433462713847111' },
      locale: 'es-ES',
      deferred: false,
      replied: false,
      reply: vi.fn(async () => undefined),
    };
    expect(await handleFoundingClaimCommand(i as never)).toBe(true);
    expect(i.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining('Solo el dueño'),
        flags: expect.any(Number),
      }),
    );
  });
});
