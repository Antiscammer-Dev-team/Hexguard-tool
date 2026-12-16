import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  claimEarlySupporterSlot,
  parsePositiveInteger,
  shouldRemoveBetaTesterRole,
} from '../src/community-roles.js';

describe('community role policy', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('uses the default beta cap for missing or invalid configuration', () => {
    expect(parsePositiveInteger(undefined, 100)).toBe(100);
    expect(parsePositiveInteger('0', 100)).toBe(100);
    expect(parsePositiveInteger('not-a-number', 100)).toBe(100);
    expect(parsePositiveInteger('125', 100)).toBe(125);
  });

  it('keeps the role up to the cap and removes only excess assignments', () => {
    expect(shouldRemoveBetaTesterRole(99, 100)).toBe(false);
    expect(shouldRemoveBetaTesterRole(100, 100)).toBe(false);
    expect(shouldRemoveBetaTesterRole(101, 100)).toBe(true);
  });

  it('claims an Early Supporter slot through the atomic Supabase RPC', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co/');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-secret');
    const fetcher = vi.fn(async () => new Response('true', { status: 200 }));
    await expect(claimEarlySupporterSlot('123', fetcher)).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledWith(
      'https://example.supabase.co/rest/v1/rpc/claim_early_supporter_slot',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ p_user_id: '123' }),
      }),
    );
  });

  it('rejects unexpected RPC responses and missing credentials', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-secret');
    await expect(
      claimEarlySupporterSlot('123', async () => new Response('1', { status: 200 })),
    ).rejects.toThrow('unexpected response');
    vi.stubEnv('SUPABASE_URL', '');
    await expect(claimEarlySupporterSlot('123')).rejects.toThrow('requires SUPABASE_URL');
  });
});
