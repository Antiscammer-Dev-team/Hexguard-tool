import { describe, expect, it } from 'vitest';
import { INVITE_LINKS } from '../src/invite-permissions.js';
import { formatSnapshotTooLargeError, SnapshotTooLargeError } from '../src/snapshots.js';
import { DEFAULT_ANTINUKE_SETTINGS } from '../src/antinuke.js';
import { DEFAULT_RAID_SETTINGS } from '../src/raid.js';
import {
  QUICK_SETUP_LOG_CHANNEL,
  buildQuickSetupEmbed,
  buildQuickSetupTarget,
  pickExistingLogChannel,
} from '../src/quick-setup.js';

const fresh = () => ({
  antiNuke: { ...DEFAULT_ANTINUKE_SETTINGS, trustedUserIds: [], trustedRoleIds: [] },
  raid: { ...DEFAULT_RAID_SETTINGS },
});

describe('One-click setup target', () => {
  it('turns on Anti-nuke (acting) and Anti-raid with one shared log channel', () => {
    const { target, preset } = buildQuickSetupTarget(fresh(), 'log');
    expect(preset).toBe('protect');
    expect(target.antiNuke).toMatchObject({
      enabled: true,
      actionsEnabled: true,
      dryRun: false,
      responseAction: 'remove-roles',
      logChannelId: 'log',
    });
    expect(target.raid).toMatchObject({ enabled: true, logChannelId: 'log' });
  });

  it('keeps thresholds, trusted lists, rollback mode and raid options', () => {
    const before = fresh();
    before.antiNuke.channelDeleteThreshold = 9;
    before.antiNuke.trustedUserIds = ['u1'];
    before.antiNuke.rollbackMode = 'cleanup';
    before.raid.minAccountAgeDays = 30;
    before.raid.newAccountAction = 'timeout';
    before.raid.autoLockdown = true;
    const { target } = buildQuickSetupTarget(before, 'log');
    expect(target.antiNuke.channelDeleteThreshold).toBe(9);
    expect(target.antiNuke.trustedUserIds).toEqual(['u1']);
    expect(target.antiNuke.rollbackMode).toBe('cleanup');
    expect(target.raid.minAccountAgeDays).toBe(30);
    expect(target.raid.newAccountAction).toBe('timeout');
    expect(target.raid.autoLockdown).toBe(true);
  });

  it('never weakens a stronger response that is already active', () => {
    const before = fresh();
    Object.assign(before.antiNuke, {
      actionsEnabled: true,
      dryRun: false,
      responseAction: 'quarantine',
      quarantineRoleId: 'q',
    });
    const { target, preset } = buildQuickSetupTarget(before, 'log');
    expect(target.antiNuke.responseAction).toBe('quarantine');
    expect(target.antiNuke.quarantineRoleId).toBe('q');
    expect(preset).toBe('bunker');
    const kick = fresh();
    Object.assign(kick.antiNuke, { actionsEnabled: true, dryRun: false, responseAction: 'kick' });
    expect(buildQuickSetupTarget(kick, 'log').target.antiNuke.responseAction).toBe('kick');
  });

  it('is idempotent: running it on its own result changes nothing', () => {
    const once = buildQuickSetupTarget(fresh(), 'log').target;
    const twice = buildQuickSetupTarget(once, 'log').target;
    expect(twice).toEqual(once);
  });
});

describe('One-click setup log channel', () => {
  const channels = [
    { id: 'general', name: 'general', text: true },
    { id: 'voice', name: 'hex-logs', text: false },
    { id: 'hl', name: QUICK_SETUP_LOG_CHANNEL, text: true },
    { id: 'old', name: 'mod-logs', text: true },
  ];
  it('keeps the saved log channel first', () => {
    const before = fresh();
    before.antiNuke.logChannelId = 'old';
    expect(pickExistingLogChannel(before, channels)).toEqual({ id: 'old', source: 'kept' });
  });
  it('falls back to the saved raid channel, then an existing #hex-logs', () => {
    const before = fresh();
    before.raid.logChannelId = 'general';
    expect(pickExistingLogChannel(before, channels)).toEqual({ id: 'general', source: 'kept' });
    expect(pickExistingLogChannel(fresh(), channels)).toEqual({ id: 'hl', source: 'found' });
  });
  it('ignores a saved channel that no longer exists and asks to create one when none fits', () => {
    const before = fresh();
    before.antiNuke.logChannelId = 'deleted';
    expect(pickExistingLogChannel(before, channels.slice(0, 2))).toBeNull();
  });
});

describe('One-click setup summary', () => {
  it('shows the Full invite in English and Spanish when Manage Server is missing', () => {
    const { target } = buildQuickSetupTarget(fresh(), 'log');
    const result = {
      ok: true as const,
      logChannelId: 'log',
      logChannelSource: 'created' as const,
      settingsChanged: false,
      manageServer: false,
      changes: [],
      target,
      snapshots: 'already' as const,
      hierarchyWarning: '',
    };
    const english = buildQuickSetupEmbed(result, 'en').data.description ?? '';
    const spanish = buildQuickSetupEmbed(result, 'es').data.description ?? '';
    expect(english).toContain('[Full invite](' + INVITE_LINKS.full + ')');
    expect(spanish).toContain('[Invitación Full](' + INVITE_LINKS.full + ')');
  });

  it('shows the hierarchy fix when one is needed', () => {
    const { target } = buildQuickSetupTarget(fresh(), 'log');
    const embed = buildQuickSetupEmbed(
      {
        ok: true,
        logChannelId: 'log',
        logChannelSource: 'created',
        settingsChanged: true,
        manageServer: true,
        changes: [{ setting: 'Anti-nuke monitoring', before: 'false', after: 'true' }],
        target,
        snapshots: 'enabled',
        hierarchyWarning: '**Fix:** drag the Hexguard role to the top: Server Settings → Roles.',
      },
      'en',
    ).toJSON();
    expect(embed.title).toContain('one fix needed');
    const fields = Object.fromEntries(
      (embed.fields ?? []).map((f) => [f.name.replace(/^\S+ /, ''), f.value]),
    );
    expect(fields['Log channel']).toContain('created, private to admins');
    expect(fields['Daily snapshots']).toContain('first snapshot saved');
    expect(fields['Role hierarchy']).toContain('drag the Hexguard role');
  });
});

describe('quick setup snapshot size error localization', () => {
  const error = new SnapshotTooLargeError(40 * 1024, 256 * 1024);

  it.each([
    [
      'en',
      'The snapshot is 40 KiB; the per-snapshot limit is 256 KiB. No partial snapshot was saved.',
    ],
    [
      'es',
      'El snapshot ocupa 40 KiB; el límite por snapshot es ' +
        '256 KiB. No se ha guardado una captura parcial.',
    ],
  ] as const)('formats quick setup errors in %s', (locale, expected) => {
    expect(formatSnapshotTooLargeError(error, locale)).toBe(expected);
  });
});
