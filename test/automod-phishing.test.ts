import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  autoModAccessFailure,
  autoModPreviewFailure,
  autoModStatusMessage,
  getHexguardManagedRulesToRemove,
  handleAutoModPhishingCommand,
} from '../src/automod-phishing.js';
import { formatReply } from '../src/reply.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('AutoMod phishing managed-rule safety', () => {
  it('selects only existing rule IDs registered by Hexguard', () => {
    const managed = { id: 'hexguard-1' };
    const unrelated = { id: 'server-rule-2' };
    const existing = new Map([
      [managed.id, managed],
      [unrelated.id, unrelated],
    ]);

    expect(getHexguardManagedRulesToRemove(['hexguard-1', 'missing-id'], existing)).toEqual([
      managed,
    ]);
    expect(getHexguardManagedRulesToRemove(['missing-id'], existing)).toEqual([]);
  });
});

describe('AutoMod phishing confirmation response', () => {
  it('edits the original ephemeral response after applying or failing', () => {
    const source = readFileSync(new URL('../src/automod-phishing.ts', import.meta.url), 'utf8');
    const start = source.indexOf('export async function handleAutoModPhishingButton');
    const handler = source.slice(start);
    expect(handler).toContain('await i.deferUpdate();');
    expect(handler).toContain('await i.editReply({');
    expect(handler).not.toContain('i.message.edit(');
  });
});

describe('AutoMod access and preview diagnostics', () => {
  it('explains that live rules cannot be checked without Manage Server', () => {
    expect(autoModAccessFailure(false)).toBe("Can't check AutoMod rules without Manage Server.");
    expect(autoModAccessFailure(true)).toBe(
      'Hexguard no puede consultar las reglas de AutoMod sin Gestionar servidor.',
    );
  });

  it('shows the actual preview failure reason in both locales', () => {
    const error = new Error('Discord API 50013: Missing Permissions');
    expect(autoModPreviewFailure(error, false)).toContain('Discord API 50013: Missing Permissions');
    expect(autoModPreviewFailure(error, true)).toContain('Discord API 50013: Missing Permissions');
  });

  it('renders the actual AutoMod status response', () => {
    expect(autoModStatusMessage(null, 0)).toBe(
      'No Hexguard phishing AutoMod rules are configured.',
    );
    expect(
      autoModStatusMessage(
        {
          guild_id: 'guild-1',
          rule_ids: ['rule-1'],
          alert_channel_id: 'channel-1',
          action_mode: 'block_and_alert',
          enabled: true,
          updated_by: 'owner-1',
        },
        1,
      ),
    ).toBe(
      'Hexguard phishing AutoMod: enabled\nManaged rules: 1\nAction: block_and_alert\nAlert channel: <#channel-1>',
    );
  });

  it('returns the real localized status reply and does not fetch without bot Manage Server', async () => {
    vi.stubEnv('SUPABASE_URL', '');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
    for (const [locale, spanish] of [
      ['en-US', false],
      ['es-ES', true],
    ] as const) {
      const message = {
        en: "Can't check AutoMod rules without Manage Server.",
        es: 'Hexguard no puede consultar las reglas de AutoMod sin Gestionar servidor.',
      };
      const expected = formatReply('no', locale, message);
      const fetchRules = vi.fn();
      const i = {
        commandName: 'automod-phishing',
        locale,
        guild: {
          id: 'guild-1',
          members: {
            me: { permissions: { has: () => false } },
          },
          autoModerationRules: { fetch: fetchRules },
        },
        memberPermissions: { has: () => true },
        options: { getSubcommand: () => 'status' },
        editReply: vi.fn(),
      };
      await expect(handleAutoModPhishingCommand(i as never)).resolves.toBe(true);
      expect(fetchRules).not.toHaveBeenCalled();
      expect(i.editReply).toHaveBeenCalledWith(expected);
      expect(expected).toMatch(/^(?:❌|<a?:[^:]+:\d+>) /);
    }
  });

  it('fetches AutoMod rules before returning a successful live status', async () => {
    vi.stubEnv('SUPABASE_URL', '');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
    const fetchRules = vi.fn(async () => new Map());
    const i = {
      commandName: 'automod-phishing',
      locale: 'en-US',
      guild: {
        id: 'guild-2',
        members: { me: { permissions: { has: () => true } } },
        autoModerationRules: { fetch: fetchRules },
      },
      memberPermissions: { has: () => true },
      options: { getSubcommand: () => 'status' },
      editReply: vi.fn(),
    };
    await expect(handleAutoModPhishingCommand(i as never)).resolves.toBe(true);
    expect(fetchRules).toHaveBeenCalledOnce();
    expect(i.editReply).toHaveBeenCalledWith(
      'No Hexguard phishing AutoMod rules are configured.',
    );
  });
});
