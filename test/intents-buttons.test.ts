import { describe, expect, it } from 'vitest';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  GatewayIntentBits,
} from 'discord.js';
import { CONTENT_FEATURES, baseIntents, isDisallowedIntentsError } from '../src/intents.js';
import { disableAllButtons } from '../src/button-utils.js';

describe('optional Message Content intent', () => {
  it('includes it by default and never presences unless asked', () => {
    expect(baseIntents(false)).toContain(GatewayIntentBits.MessageContent);
    expect(baseIntents(false)).not.toContain(GatewayIntentBits.GuildPresences);
    expect(baseIntents(true)).toContain(GatewayIntentBits.GuildPresences);
  });
  it('recognises the disallowed-intents login error', () => {
    expect(isDisallowedIntentsError(new Error('Used disallowed intents'))).toBe(true);
    expect(isDisallowedIntentsError(new Error('An invalid token was provided.'))).toBe(false);
  });
  it('documents which features need message text', () => {
    expect(CONTENT_FEATURES.length).toBeGreaterThan(0);
    expect(CONTENT_FEATURES.join(' ')).not.toMatch(/honeypot|mass mention/i);
  });
});

describe('disableAllButtons', () => {
  it('returns the same buttons, all disabled', () => {
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId('a').setLabel('A').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('b').setLabel('B').setStyle(ButtonStyle.Secondary),
    );
    const json = row.toJSON();
    const fake = [
      {
        type: ComponentType.ActionRow,
        components: json.components.map((c) => ({ type: ComponentType.Button, toJSON: () => c })),
      },
    ];
    const out = disableAllButtons(fake as never).map((r) => r.toJSON());
    expect(out).toHaveLength(1);
    expect(out[0]!.components.map((c) => (c as { disabled?: boolean }).disabled)).toEqual([
      true,
      true,
    ]);
    expect(out[0]!.components.map((c) => (c as { custom_id?: string }).custom_id)).toEqual([
      'a',
      'b',
    ]);
  });
});
