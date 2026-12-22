import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatInputCommandInteraction, Guild } from 'discord.js';
import {
  captureGuildStructure,
  formatSnapshotList,
  formatSnapshotTooLargeError,
  handleSnapshotCommand,
  snapshotByteSize,
  MAX_SNAPSHOT_BYTES,
  SnapshotTooLargeError,
} from '../src/snapshots.js';

const { setGuildSnapshotEnabled } = vi.hoisted(() => ({
  setGuildSnapshotEnabled: vi.fn(),
}));

vi.mock('../src/dashboard-api.js', () => ({
  createGuildSnapshot: vi.fn(),
  getGuildSnapshotSettings: vi.fn(),
  listGuildSnapshots: vi.fn(),
  setGuildSnapshotEnabled,
}));

function createGuild() {
  return {
    id: 'guild-1',
    name: '',
    roles: { fetch: vi.fn().mockResolvedValue(new Map()) },
    channels: { fetch: vi.fn().mockResolvedValue(new Map()) },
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
  } as unknown as Guild;
}

function createInteraction(subcommand: 'enable' | 'now', locale: string) {
  return {
    guild: createGuild(),
    locale,
    user: { id: 'user-1' },
    options: { getSubcommand: () => subcommand },
    editReply: vi.fn().mockResolvedValue(undefined),
  } as unknown as ChatInputCommandInteraction & { editReply: ReturnType<typeof vi.fn> };
}

describe('snapshot list wording', () => {
  it('says restore with no number uses the latest non-incident snapshot and marks incidents', () => {
    const snapshots = [
      { created_at: '2026-12-18T14:05:00Z', byte_size: 2048, origin: 'incident' },
      { created_at: '2026-12-18T03:00:00Z', byte_size: 1024, origin: 'daily' },
    ];
    const english = formatSnapshotList(snapshots, false);
    expect(english).toContain(
      'With no number, /snapshot restore uses the latest non-incident snapshot.',
    );
    expect(english).toContain('1. ');
    expect(english).toContain('incident, after damage');
    expect(english).toContain('2. ');
    expect(english.split('\n')[2]).not.toContain('incident');
    const spanish = formatSnapshotList(snapshots, true);
    expect(spanish).toContain(
      'Sin número, /snapshot restore usa el último snapshot que no sea de incidente.',
    );
    expect(spanish).toContain('incidente (estado dañado)');
  });
});

describe('snapshot command oversized error handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['enable', 'en-US'],
    ['enable', 'es-ES'],
    ['now', 'en-US'],
    ['now', 'es-ES'],
  ] as const)(
    'replies with the localized size error for /snapshot %s in %s',
    async (subcommand, locale) => {
      const interaction = createInteraction(subcommand, locale);
      const guild = interaction.guild as Guild;
      let seed = 0x12345678;
      guild.name = Array.from({ length: 400 * 1024 }, () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return String.fromCharCode(32 + (seed % 95));
      }).join('');
      const byteSize = snapshotByteSize(await captureGuildStructure(guild));
      expect(byteSize).toBeGreaterThan(MAX_SNAPSHOT_BYTES);
      const expected = formatSnapshotTooLargeError(
        new SnapshotTooLargeError(byteSize, MAX_SNAPSHOT_BYTES),
        locale,
      );

      await expect(handleSnapshotCommand(interaction)).resolves.toBeUndefined();

      expect(interaction.editReply).toHaveBeenCalledWith(expected);
      if (subcommand === 'enable') {
        expect(setGuildSnapshotEnabled).toHaveBeenNthCalledWith(1, 'guild-1', true, 'user-1');
        expect(setGuildSnapshotEnabled).toHaveBeenNthCalledWith(2, 'guild-1', false, 'user-1');
      } else {
        expect(setGuildSnapshotEnabled).not.toHaveBeenCalled();
      }
    },
  );
});
