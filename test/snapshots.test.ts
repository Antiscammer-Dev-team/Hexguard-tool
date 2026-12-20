import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeSnapshot, encodeSnapshot, storedSnapshotByteSize } from '../src/snapshot-codec.js';
import { planRestore } from '../src/snapshot-restore.js';
import {
  DAILY_SNAPSHOT_INTERVAL_MS,
  MAX_SNAPSHOT_BYTES,
  SNAPSHOT_RETENTION_COUNT,
  isDailySnapshotDue,
  isRoleOverwrite,
  snapshotByteSize,
  saveSnapshot,
  SnapshotTooLargeError,
  formatSnapshotTooLargeError,
} from '../src/snapshots.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function snapshotGuild(name: string) {
  return {
    id: '123',
    name,
    roles: { fetch: async () => new Map() },
    channels: { fetch: async () => new Map() },
    verificationLevel: 0,
    defaultMessageNotifications: 0,
    explicitContentFilter: 0,
    mfaLevel: 0,
    preferredLocale: 'en-US',
    afkTimeout: 0,
    afkChannelId: null,
    systemChannelId: null,
    rulesChannelId: null,
    publicUpdatesChannelId: null,
    safetyAlertsChannelId: null,
    nsfwLevel: 0,
    premiumTier: 0,
    features: [],
  } as never;
}

describe('daily structure snapshots', () => {
  it('keeps daily capture opt-in and checks the 24-hour interval', () => {
    const now = Date.parse('2026-12-17T12:00:00.000Z');
    expect(isDailySnapshotDue(null, now)).toBe(true);
    expect(isDailySnapshotDue('2026-12-17T00:00:00.000Z', now)).toBe(false);
    expect(isDailySnapshotDue('2026-12-16T11:59:59.000Z', now)).toBe(true);
    expect(DAILY_SNAPSHOT_INTERVAL_MS).toBe(24 * 60 * 60 * 1000);
  });

  it('excludes member-targeted overwrites from structure-only backups', () => {
    expect(isRoleOverwrite(0)).toBe(true);
    expect(isRoleOverwrite(1)).toBe(false);
  });

  it('sets a bounded JSON payload and seven-snapshot retention policy', () => {
    expect(MAX_SNAPSHOT_BYTES).toBe(256 * 1024);
    expect(SNAPSHOT_RETENTION_COUNT).toBe(7);
    expect(snapshotByteSize({ roles: [], channels: [], settings: {} })).toBe(
      storedSnapshotByteSize({ roles: [], channels: [], settings: {} }),
    );
  });
});

describe('compressed large guild snapshots', () => {
  it('round-trips a synthetic 500-role, 500-channel server with permission overwrites', () => {
    const snapshot = {
      schema_version: 1 as const,
      captured_at: '2026-12-20T00:00:00.000Z',
      roles: Array.from({ length: 500 }, (_, i) => ({
        id: 'role-' + i, name: 'Role ' + i, color: i, permissions: String(i * 31),
        position: i, hoist: false, mentionable: false, managed: false,
      })),
      channels: Array.from({ length: 500 }, (_, i) => ({
        id: 'channel-' + i, name: 'channel-' + i, type: 0, position: i,
        parent_id: null, topic: 'Synthetic channel ' + i, slowmode: 0, nsfw: false,
        overwrites: Array.from({ length: 5 }, (_, j) => ({
          id: 'role-' + j, type: 0, allow: String(1n << BigInt(j)), deny: '0',
        })),
      })),
      settings: {
        name: 'Synthetic large server', verification_level: 1, default_message_notifications: 0,
        explicit_content_filter: 1, mfa_level: 0, preferred_locale: 'en-US', afk_timeout: 300,
        afk_channel_id: null, system_channel_id: null, rules_channel_id: null,
        public_updates_channel_id: null, safety_alerts_channel_id: null, nsfw_level: 0,
        premium_tier: 3, features: [],
      },
    };
    const encoded = encodeSnapshot(snapshot);
    expect(encoded.encoding).toBe('gzip-base64');
    expect(storedSnapshotByteSize(snapshot)).toBeLessThan(MAX_SNAPSHOT_BYTES);
    expect(decodeSnapshot(encoded)).toEqual(snapshot);
    const restored = decodeSnapshot(encoded) as typeof snapshot;
    expect(planRestore(snapshot, 'guild', [], [])).toEqual(planRestore(restored, 'guild', [], []));
  });

  it('saves a roughly 28 KiB raw snapshot successfully', async () => {
    vi.stubEnv('SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-role-key');
    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return new Response(
          JSON.stringify([
            {
              id: '11111111-1111-4111-8111-111111111111',
              created_at: '2026-12-19T12:00:00.000Z',
              byte_size: 100,
            },
          ]),
          { status: 201 },
        );
      }
      return new Response('[]', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const saved = await saveSnapshot(snapshotGuild('x'.repeat(28 * 1024)));
    expect(saved.id).toBe('11111111-1111-4111-8111-111111111111');
    expect(fetchMock).toHaveBeenCalled();
  });

  it('rejects a snapshot whose compressed representation exceeds 256 KiB', async () => {
    let seed = 0x12345678;
    const payload = Array.from({ length: 300 * 1024 }, () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return String.fromCharCode(32 + (seed % 95));
    }).join('');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const failure = await saveSnapshot(snapshotGuild(payload)).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SnapshotTooLargeError);
    if (!(failure instanceof SnapshotTooLargeError)) {
      throw new Error('Expected SnapshotTooLargeError');
    }
    expect(failure.byteSize).toBeGreaterThan(MAX_SNAPSHOT_BYTES);
    expect(failure.limit).toBe(256 * 1024);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps legacy uncompressed snapshot rows readable', () => {
    const legacy = { schema_version: 1, roles: [], channels: [], settings: {} };
    expect(decodeSnapshot(legacy)).toEqual(legacy);
  });
});

describe('snapshot size errors', () => {
  const error = new SnapshotTooLargeError(30 * 1024, MAX_SNAPSHOT_BYTES);

  it('formats oversized snapshots in English', () => {
    expect(formatSnapshotTooLargeError(error, 'en-US')).toBe(
      'The snapshot is 30 KiB; the per-snapshot limit is 256 KiB. No partial snapshot was saved.',
    );
  });

  it('formats oversized snapshots in Spanish', () => {
    expect(formatSnapshotTooLargeError(error, 'es-ES')).toBe(
      'El snapshot ocupa 30 KiB; el límite por snapshot es ' +
        '256 KiB. No se ha guardado una captura parcial.',
    );
  });
});
