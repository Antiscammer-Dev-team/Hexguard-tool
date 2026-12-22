import {
  accountAgeDays,
  DEFAULT_RAID_SETTINGS,
  CommandCooldowns,
  formatRaidStatus,
  isBelowMinimumAccountAge,
  isLockdownExpired,
  isRaidThresholdReached,
  commandCooldownKey,
  formatCommandCooldownMessage,
  isRaidCommandCooldownExempt,
  mutateWithRollback,
  NewAccountAlertBatch,
  persistSnapshotsBeforeMutation,
  RaidJoinWindow,
} from '../src/raid.js';
import { formatRaidMessageProtection } from '../src/raid-runtime.js';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
afterEach(() => vi.useRealTimers());
describe('/raid status wording', () => {
  it('renders human-readable values in English and Spanish', () => {
    const settings = {
      ...DEFAULT_RAID_SETTINGS,
      enabled: true,
      autoLockdown: false,
      newAccountAction: 'alert_only' as const,
      logChannelId: null,
    };
    const en = formatRaidStatus(settings, null, false);
    const es = formatRaidStatus(settings, null, true);
    expect(en).toContain('Enabled: On');
    expect(en).toContain('New-account action: Alert only');
    expect(en).toContain('Automatic lockdown: Off');
    expect(en).not.toContain('true');
    expect(en).not.toContain('alert_only');
    expect(es).toContain('Estado: Activado');
    expect(es).toContain('Acción para cuentas nuevas: Solo alertas');
    expect(es).toContain('Bloqueo automático: Desactivado');
    expect(es).not.toContain('true');
    expect(es).not.toContain('alert_only');
  });

  it('keeps an active lockdown active when its expiry timestamp is invalid, in both locales', () => {
    const settings = { ...DEFAULT_RAID_SETTINGS };
    const en = formatRaidStatus(settings, 'not-a-date', false);
    const es = formatRaidStatus(settings, 'not-a-date', true);
    expect(en).toContain('Lockdown: Active');
    expect(en).not.toContain('Lockdown: Inactive');
    expect(es).toContain('Bloqueo: Activo');
    expect(es).not.toContain('Bloqueo: Inactivo');
  });
});

describe('Raid Mode detection and safe defaults', () => {
  it('starts disabled with alert-only defaults', () => {
    expect(DEFAULT_RAID_SETTINGS).toMatchObject({
      enabled: false,
      joinThreshold: 8,
      windowSeconds: 10,
      minAccountAgeDays: 7,
      autoLockdown: false,
      newAccountAction: 'alert_only',
      messageFloodEnabled: true,
      messageFloodThreshold: 6,
      messageFloodWindowSeconds: 5,
      repeatedMessageThreshold: 4,
      repeatedMessageWindowSeconds: 10,
      timeoutMinutes: 10,
      webhookSpamAction: 'delete-webhook',
      mentionRaidProtectionEnabled: true,
      mentionTotalLimit: 5,
    });
  });
  it('shows /raid config without saving when no options are given, and labels the webhook action', () => {
    const source = readFileSync(new URL('../src/raid-runtime.ts', import.meta.url), 'utf8');
    expect(source).toContain('configOptions.every((name) => i.options.get(name) === null)');
    expect(formatRaidMessageProtection(DEFAULT_RAID_SETTINGS, false)).toContain(
      'webhook action delete webhook',
    );
    expect(formatRaidMessageProtection(DEFAULT_RAID_SETTINGS, false)).not.toContain(
      'delete-webhook',
    );
    expect(formatRaidMessageProtection(DEFAULT_RAID_SETTINGS, true)).toContain('borrar webhook');
  });
  it('counts joins inside a rolling window', () => {
    const window = new RaidJoinWindow();
    for (let i = 0; i < 7; i++) expect(window.record('guild', 1000 + i * 500, 10)).toBe(i + 1);
    expect(window.record('guild', 4500, 10)).toBe(8);
  });
  it('expires old joins and isolates guild counters', () => {
    const window = new RaidJoinWindow();
    window.record('one', 1000, 10);
    window.record('two', 1000, 10);
    expect(window.record('one', 12001, 10)).toBe(1);
    expect(window.record('two', 2000, 10)).toBe(2);
  });
  it('flags only accounts younger than the configured age', () => {
    const now = 30 * 86_400_000;
    expect(accountAgeDays(now - 6 * 86_400_000, now)).toBe(6);
    expect(isBelowMinimumAccountAge(now - 6 * 86_400_000, 7, now)).toBe(true);
    expect(isBelowMinimumAccountAge(now - 7 * 86_400_000, 7, now)).toBe(false);
    expect(isBelowMinimumAccountAge(now, 0, now)).toBe(false);
  });
  it('detects the exact join threshold and lockdown expiry', () => {
    expect(isRaidThresholdReached(7, 8)).toBe(false);
    expect(isRaidThresholdReached(8, 8)).toBe(true);
    expect(
      isLockdownExpired('2026-12-16T21:00:00.000Z', Date.parse('2026-12-16T21:30:00.000Z')),
    ).toBe(true);
    expect(
      isLockdownExpired('2026-12-16T22:00:00.000Z', Date.parse('2026-12-16T21:30:00.000Z')),
    ).toBe(false);
  });
});

describe('Raid Mode operational safeguards', () => {
  it('persists the complete snapshot before the first channel mutation', async () => {
    const order: string[] = [];
    await persistSnapshotsBeforeMutation(
      async () => {
        order.push('persist');
      },
      async () => {
        order.push('channel-1');
        order.push('channel-2');
      },
    );
    expect(order).toEqual(['persist', 'channel-1', 'channel-2']);
  });

  it('does not mutate channels when persisting the lockdown snapshot fails', async () => {
    const mutate = vi.fn(async () => undefined);
    await expect(
      persistSnapshotsBeforeMutation(async () => {
        throw new Error('database unavailable');
      }, mutate),
    ).rejects.toThrow('database unavailable');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('rolls back every saved snapshot when a channel mutation fails partway through', async () => {
    const order: string[] = [];
    await expect(
      mutateWithRollback(
        async () => {
          order.push('channel-1');
          throw new Error('channel-2 permission update failed');
        },
        async () => {
          order.push('restore-all-snapshots');
          return [];
        },
      ),
    ).rejects.toThrow('channel-2 permission update failed');
    expect(order).toEqual(['channel-1', 'restore-all-snapshots']);
  });

  it('keeps an incomplete rollback distinguishable for startup recovery', async () => {
    await expect(
      mutateWithRollback(
        async () => {
          throw new Error('channel update failed');
        },
        async () => ['channel-2: missing permissions'],
      ),
    ).rejects.toThrow('Rollback incomplete: channel-2: missing permissions');
  });

  it('batches new-account alerts to 20 IDs while retaining the full count', () => {
    const batch = new NewAccountAlertBatch();
    for (let i = 0; i < 27; i++) batch.add(String(1000 + i));
    expect(batch.summary()).toEqual({
      count: 27,
      memberIds: Array.from({ length: 20 }, (_, i) => String(1000 + i)),
      omittedCount: 7,
    });
  });

  it('formats the remaining cooldown as a locale-aware Discord relative timestamp', () => {
    expect(formatCommandCooldownMessage(1_800_000_000, false)).toBe(
      'This command will be available <t:1800000000:R>.',
    );
    expect(formatCommandCooldownMessage(1_800_000_000, true)).toBe(
      'Este comando estará disponible <t:1800000000:R>.',
    );
  });

  it('keys cooldowns by guild, user and command', () => {
    expect(commandCooldownKey('g1', 'u1', 'modroles')).not.toBe(
      commandCooldownKey('g1', 'u1', 'drill'),
    );
    expect(commandCooldownKey('g1', 'u1', 'modroles')).not.toBe(
      commandCooldownKey('g1', 'u2', 'modroles'),
    );
  });

  it('does not extend a cooldown when an attempt is rejected', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T12:00:00.000Z'));
    const cooldowns = new CommandCooldowns();
    const key = commandCooldownKey('g', 'u', 'modroles');
    expect(cooldowns.claim(key, 10_000)).toBe(0);
    vi.advanceTimersByTime(9_000);
    expect(cooldowns.claim(key, 10_000)).toBe(1_000);
    vi.advanceTimersByTime(1_000);
    expect(cooldowns.remaining(key, 10_000)).toBe(0);
    expect(cooldowns.claim(key, 10_000)).toBe(0);
  });

  it('keeps different commands independent for the same user', () => {
    vi.useFakeTimers();
    const cooldowns = new CommandCooldowns();
    expect(cooldowns.claim(commandCooldownKey('g', 'u', 'modroles'), 10_000)).toBe(0);
    expect(cooldowns.claim(commandCooldownKey('g', 'u', 'drill'), 10_000)).toBe(0);
  });

  it('exempts commands with dedicated safety or cooldown handling from the generic cooldown', () => {
    expect(isRaidCommandCooldownExempt('raid')).toBe(true);
    expect(isRaidCommandCooldownExempt('lockdown')).toBe(true);
    expect(isRaidCommandCooldownExempt('modroles')).toBe(true);
    expect(isRaidCommandCooldownExempt('audit')).toBe(false);
    expect(isRaidCommandCooldownExempt('tickets')).toBe(false);
    for (const name of ['raidmode', 'antinuke', 'snapshot', 'playbook'])
      expect(isRaidCommandCooldownExempt(name)).toBe(true);
    expect(commandCooldownKey('g1', 'u1', 'audit')).not.toBe(
      commandCooldownKey('g1', 'u2', 'audit'),
    );
  });
});
