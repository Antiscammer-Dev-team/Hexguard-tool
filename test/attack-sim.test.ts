import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_GUILD_ID,
  ALLOWED_GUILD_IDS,
  assertOnlyAllowedGuild,
  getScenarioSequence,
  parseArgs,
  RAID_SCENARIOS,
  NUKE_SCENARIOS,
  summarizeRun,
  TEST_LAB_GUILD_ID,
  TEST_LAB_XL_GUILD_ID,
} from '../tools/attack-sim/attack.mjs';

const baseArgs = ['--guild-id', ALLOWED_GUILD_ID];

describe('Test Lab attack simulator safety', () => {
  it('allows only the two explicitly approved test guilds', () => {
    expect(TEST_LAB_GUILD_ID).toBe('1583030263045431399');
    expect(TEST_LAB_XL_GUILD_ID).toBe('1584044224305700877');
    expect(ALLOWED_GUILD_ID).toBe(TEST_LAB_GUILD_ID);
    expect(ALLOWED_GUILD_IDS).toEqual([TEST_LAB_GUILD_ID, TEST_LAB_XL_GUILD_ID]);
    expect(Object.isFrozen(ALLOWED_GUILD_IDS)).toBe(true);
    expect(
      parseArgs(['--guild-id', TEST_LAB_XL_GUILD_ID, '--scenario', 'channel-delete']).guildId,
    ).toBe(TEST_LAB_XL_GUILD_ID);
    expect(() =>
      parseArgs(['--guild-id', '1583030263045431398', '--scenario', 'channel-delete']),
    ).toThrow(/not an approved Hexguard Test Lab/);
  });

  it('aborts unless the bot belongs exclusively to the requested test guild', () => {
    expect(() => assertOnlyAllowedGuild([TEST_LAB_GUILD_ID], TEST_LAB_GUILD_ID)).not.toThrow();
    expect(() =>
      assertOnlyAllowedGuild([TEST_LAB_XL_GUILD_ID], TEST_LAB_XL_GUILD_ID),
    ).not.toThrow();
    expect(() =>
      assertOnlyAllowedGuild([TEST_LAB_GUILD_ID, TEST_LAB_XL_GUILD_ID], TEST_LAB_XL_GUILD_ID),
    ).toThrow(/must be in the requested Hexguard Test Lab only/);
    expect(() => assertOnlyAllowedGuild([TEST_LAB_GUILD_ID], TEST_LAB_XL_GUILD_ID)).toThrow(
      /must be in the requested Hexguard Test Lab only/,
    );
    expect(() => assertOnlyAllowedGuild([], TEST_LAB_GUILD_ID)).toThrow(
      /must be in the requested Hexguard Test Lab only/,
    );
    expect(() => assertOnlyAllowedGuild(['1583030263045431398'], TEST_LAB_GUILD_ID)).toThrow(
      /must be in the requested Hexguard Test Lab only/,
    );
    expect(() =>
      assertOnlyAllowedGuild(['1583030263045431398'], '1583030263045431398'),
    ).toThrow(/not an approved Hexguard Test Lab/);
  });

  it('requires six distinct member IDs only for the standalone ban scenario', () => {
    const ids =
      '11111111111111111,22222222222222222,33333333333333333,44444444444444444,55555555555555555,66666666666666666';
    expect(parseArgs([...baseArgs, '--scenario', 'ban', '--ids', ids]).ids).toHaveLength(6);
    expect(() => parseArgs([...baseArgs, '--scenario', 'ban'])).toThrow(/exactly six distinct/);
    expect(() =>
      parseArgs([...baseArgs, '--scenario', 'ban', '--ids', ids + ',11111111111111111']),
    ).toThrow(/distinct Discord user IDs/);
    expect(parseArgs([...baseArgs, '--scenario', 'all']).ids).toEqual([]);
    expect(parseArgs([...baseArgs, '--scenario', 'nuke']).ids).toEqual([]);
    expect(() =>
      parseArgs([...baseArgs, '--scenario', 'all', '--ids', '11111111111111111']),
    ).toThrow(/either no IDs or exactly six/);
  });

  it('accepts valid IDs for mention scenarios without requiring them', () => {
    expect(parseArgs([...baseArgs, '--scenario', 'raid-mentions']).ids).toEqual([]);
    expect(
      parseArgs([...baseArgs, '--scenario', 'ghost-ping', '--ids', '11111111111111111']).ids,
    ).toEqual(['11111111111111111']);
    expect(() =>
      parseArgs([...baseArgs, '--scenario', 'ghost-ping', '--ids', 'not-a-discord-id']),
    ).toThrow(/distinct Discord user IDs/);
  });

  it('defines raid, nuke, and all sequences in the required order', () => {
    expect(RAID_SCENARIOS).toEqual([
      'raid-flood',
      'raid-mentions',
      'raid-links',
      'raid-webhook',
      'ghost-ping',
    ]);
    expect(NUKE_SCENARIOS).toEqual([
      'channel-delete',
      'role-create',
      'role-delete',
      'admin-grant',
      'webhook',
      'ban',
    ]);
    expect(getScenarioSequence('raid')).toEqual(RAID_SCENARIOS);
    expect(getScenarioSequence('nuke')).toEqual(NUKE_SCENARIOS);
    expect(getScenarioSequence('all')).toEqual([...NUKE_SCENARIOS, ...RAID_SCENARIOS]);
  });

  it('rejects unknown scenarios and requires an explicit guild argument', () => {
    expect(() => parseArgs([...baseArgs, '--scenario', 'wipe'])).toThrow(
      /--scenario must be one of/,
    );
    expect(() => parseArgs(['--scenario', 'channel-delete'])).toThrow(/--guild-id is required/);
  });

  it('keeps the workflow manual-only and passes the token as a secret', () => {
    const workflow = readFileSync(
      new URL('../.github/workflows/attack-sim.yml', import.meta.url),
      'utf8',
    );
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).toContain('ATTACK_SIM_TOKEN: ${{ secrets.ATTACK_SIM_TOKEN }}');
    expect(workflow).not.toMatch(/^\s+(push|pull_request):/m);
    expect(workflow).toContain('default: test-lab-xl');
    expect(workflow).toContain('ATTACK_SIM_GUILD: ${{ inputs.guild }}');
    expect(workflow).toContain('case "$ATTACK_SIM_GUILD" in');
    expect(workflow).toContain("test-lab-xl) GUILD_ID='1584044224305700877' ;;");
    expect(workflow).toContain("test-lab) GUILD_ID='1583030263045431399' ;;");
    expect(workflow).toContain('--guild-id "$GUILD_ID"');
    expect(workflow).not.toContain('${{ inputs.guild }}" in');
    for (const scenario of [...RAID_SCENARIOS, 'raid', 'nuke', 'cleanup', 'all']) {
      expect(workflow).toContain('- ' + scenario);
    }
  });

  it('uses only inert phishing domains and fake invite paths', () => {
    const source = readFileSync(new URL('../tools/attack-sim/attack.mjs', import.meta.url), 'utf8');
    expect(source).toContain('dlscord-nitro-sim.example');
    expect(source).toContain('steamcommunlty-sim.example');
    expect(source).not.toContain('discord.com/invite/');
  });

  it('restricts cleanup to simulator-prefixed resources and the managed resource names', () => {
    const source = readFileSync(new URL('../tools/attack-sim/attack.mjs', import.meta.url), 'utf8');
    expect(source).toContain("channel.name.startsWith('sim-')");
    expect(source).toContain("role.name === 'sim-admin'");
    expect(source).toContain("'sim-raid-hook'");
  });
});

describe('summarizeRun', () => {
  const ok = { level: 'action', action: 'channel.create' };
  const err = (error: string) => ({ level: 'error', action: 'x', error });

  it('passes a clean run', () => {
    expect(summarizeRun([ok]).exitCode).toBe(0);
  });

  it('treats access loss after a defence as a PASS', () => {
    const r = summarizeRun([
      ok,
      err('Missing Access'),
      err('Missing Permissions'),
      err('Unknown Guild'),
    ]);
    expect(r).toMatchObject({ outcome: 'defence_stopped_attack', exitCode: 0 });
  });

  it('fails on unrelated errors', () => {
    expect(summarizeRun([err('Missing Access'), err('Rate limited')]).exitCode).toBe(1);
    expect(summarizeRun([err('Invalid Form Body')]).exitCode).toBe(1);
  });
});

describe('restore-test scenario', () => {
  it('is selectable and matches only the owner-made restore assets', async () => {
    const mod = await import('../tools/attack-sim/attack.mjs');
    expect(mod.SCENARIOS).toContain('restore-test');
    expect(mod.getScenarioSequence('restore-test')).toEqual(['restore-test']);
    expect(mod.RESTORE_TEST_CHANNEL.test('restore-ch-2')).toBe(true);
    expect(mod.RESTORE_TEST_CHANNEL.test('general')).toBe(false);
    expect(mod.RESTORE_TEST_ROLE.test('restore-role-1')).toBe(true);
    expect(mod.RESTORE_TEST_ROLE.test('Hexguard')).toBe(false);
  });

  it('treats Unknown Channel after a defence as a PASS', () => {
    const r = summarizeRun([{ level: 'error', action: 'x', error: 'Unknown Channel' }]);
    expect(r.exitCode).toBe(0);
  });
});

describe('channel-delete scenario', () => {
  it('does not crash when the defence removes the bot mid channel-create', async () => {
    const mod = await import('../tools/attack-sim/attack.mjs');
    const events: Array<Record<string, unknown>> = [];
    const log = {
      action: (action: string, details: Record<string, unknown> = {}) =>
        events.push({ level: 'action', action, ...details }),
      error: (action: string, error: unknown, details: Record<string, unknown> = {}) =>
        events.push({
          level: 'error',
          action,
          ...details,
          error: error instanceof Error ? error.message : String(error),
        }),
    };
    let calls = 0;
    let deleted = 0;
    const guild = {
      channels: {
        create: async ({ name }: { name: string }) => {
          calls += 1;
          if (calls <= 2) {
            return { id: String(calls), name, delete: async () => (deleted += 1) };
          }
          if (calls === 3) return null;
          throw new Error('Missing Permissions');
        },
      },
    };
    await expect(mod.runNukeScenario('channel-delete', guild, [], log)).resolves.toBeUndefined();
    expect(deleted).toBe(2);
    expect(events).toContainEqual(
      expect.objectContaining({
        level: 'error',
        action: 'channel.create',
        name: 'sim-ch-3',
        error: mod.GUILD_UNAVAILABLE,
      }),
    );
    expect(mod.summarizeRun(events).exitCode).toBe(0);
  });
});
