import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getJoinGatePendingCutoff,
  isPendingRoleBelowBot,
  canPendingViewVerificationChannel,
  purgeExpiredJoinGatePending,
  removePending,
  JOIN_GATE_PENDING_RETENTION_DAYS,
  shouldKickOnJoinGateTimeout,
  shouldRemovePendingRole,
} from '../src/join-gate.js';

describe('Join Gate safety rules', () => {
  it('keeps timeout action alert-only unless kick is explicitly opted in', () => {
    expect(shouldKickOnJoinGateTimeout({ kick_on_timeout: false })).toBe(false);
    expect(shouldKickOnJoinGateTimeout({ kick_on_timeout: true })).toBe(true);
  });

  it('removes Pending only from members who currently have the role', () => {
    expect(shouldRemovePendingRole(true)).toBe(true);
    expect(shouldRemovePendingRole(false)).toBe(false);
  });

  it('sets a seven-day retention cutoff for pending-member records', () => {
    expect(JOIN_GATE_PENDING_RETENTION_DAYS).toBe(7);
    expect(getJoinGatePendingCutoff(new Date('2026-12-17T12:00:00.000Z'))).toBe(
      '2026-12-10T12:00:00.000Z',
    );
  });
});

describe('Join Gate pending-record cleanup', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('deletes pending records when a member verifies or leaves', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const fetchMock = vi.fn(async (_input: string | URL | Request) => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await removePending('guild-1', 'user-1');

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      '/join_gate_pending?guild_id=eq.guild-1&user_id=eq.user-1',
    );
  });

  it('purges pending records older than seven days', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await purgeExpiredJoinGatePending(new Date('2026-12-17T12:00:00.000Z'));

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      'pending_since=lt.2026-12-10T12%3A00%3A00.000Z',
    );
  });
});

describe('Join Gate setup prerequisites', () => {
  it('requires the Pending role to be strictly below Hexguard', () => {
    expect(isPendingRoleBelowBot(10, 9)).toBe(true);
    expect(isPendingRoleBelowBot(10, 10)).toBe(false);
    expect(isPendingRoleBelowBot(9, 10)).toBe(false);
  });

  it('requires Pending to be able to view the verification channel', () => {
    expect(canPendingViewVerificationChannel(true)).toBe(true);
    expect(canPendingViewVerificationChannel(false)).toBe(false);
  });
});
