import { describe, expect, it } from 'vitest';
import {
  DAILY_SNAPSHOT_INTERVAL_MS,
  MAX_SNAPSHOT_BYTES,
  SNAPSHOT_RETENTION_COUNT,
  isDailySnapshotDue,
  isRoleOverwrite,
  snapshotByteSize,
  SnapshotTooLargeError,
  formatSnapshotTooLargeError,
} from '../src/snapshots.js';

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
    expect(MAX_SNAPSHOT_BYTES).toBe(24 * 1024);
    expect(SNAPSHOT_RETENTION_COUNT).toBe(7);
    expect(snapshotByteSize({ roles: [], channels: [], settings: {} })).toBe(
      Buffer.byteLength(JSON.stringify({ roles: [], channels: [], settings: {} }), 'utf8'),
    );
  });
});

describe('snapshot size errors', () => {
  const error = new SnapshotTooLargeError(30 * 1024, 24 * 1024);

  it('formats oversized snapshots in English', () => {
    expect(formatSnapshotTooLargeError(error, 'en-US')).toBe(
      'The snapshot is 30 KiB; the per-snapshot limit is 24 KiB. No partial snapshot was saved.',
    );
  });

  it('formats oversized snapshots in Spanish', () => {
    expect(formatSnapshotTooLargeError(error, 'es-ES')).toBe(
      'El snapshot ocupa 30 KiB; el límite por snapshot es 24 KiB. No se ha guardado una captura parcial.',
    );
  });
});
