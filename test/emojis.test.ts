import { afterEach, describe, expect, it } from 'vitest';
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  EMOJI,
  buttonEmoji,
  clearAppEmojiIds,
  defaultEmojiDir,
  emoji,
  setAppEmojiIds,
  syncAppEmojis,
} from '../src/emojis.js';
import { buildAuditPages } from '../src/embed.js';

afterEach(() => clearAppEmojiIds());

describe('Hexguard emojis', () => {
  it('falls back to Unicode until application emojis are synced', () => {
    expect(emoji('warning')).toBe('⚠️');
    expect(buttonEmoji('undo')).toEqual({ name: '↩️' });
  });

  it('uses the application emoji once its ID is known', () => {
    setAppEmojiIds([['hg_warning', '123456789012345678']]);
    expect(emoji('warning')).toBe('<:hg_warning:123456789012345678>');
    expect(buttonEmoji('warning')).toEqual({ id: '123456789012345678', name: 'hg_warning' });
    expect(emoji('ok')).toBe('✅');
  });

  it('ignores invalid IDs', () => {
    setAppEmojiIds([['hg_ok', 'not-an-id']]);
    expect(emoji('ok')).toBe('✅');
  });

  it('ships a valid PNG under 256 KB in assets/emojis for every mapped emoji', () => {
    const dir = defaultEmojiDir();
    const files = new Set(readdirSync(dir));
    for (const { name } of Object.values(EMOJI)) {
      expect(files.has(name + '.png')).toBe(true);
      expect(statSync(path.join(dir, name + '.png')).size).toBeLessThan(256 * 1024);
      expect(name).toMatch(/^hg_[a-z0-9_]{1,29}$/);
    }
  });

  it('syncs only missing emojis and never touches existing ones', async () => {
    const created: string[] = [];
    let nextId = 900000000000000000n;
    const client = {
      application: {
        emojis: {
          fetch: async () => new Map([['1', { id: '111111111111111111', name: 'hg_ok' }]]),
          create: async ({ name }: { name: string }) => {
            created.push(name);
            return { id: String(nextId++), name };
          },
        },
      },
    } as never;
    const result = await syncAppEmojis(client);
    expect(created).not.toContain('hg_ok');
    expect(created.length).toBe(
      readdirSync(defaultEmojiDir()).filter((f) => /^hg_.*\.png$/.test(f)).length - 1,
    );
    expect(result.failed).toEqual([]);
    expect(emoji('ok')).toBe('<:hg_ok:111111111111111111>');
    expect(emoji('undo')).toMatch(/^<:hg_undo:\d+>$/);
  });

  it('puts severity emojis in audit embeds', () => {
    setAppEmojiIds([['hg_critical', '222222222222222222']]);
    const pages = buildAuditPages('Emoji fixture', {
      score: 40,
      findings: [
        {
          rule: 'x',
          severity: 'critical',
          title: 'Admin everywhere',
          detail: 'd',
          category: 'roles',
        },
      ],
    });
    const fields = pages.flatMap((p) => p.data.fields ?? []);
    expect(
      fields.some((f) => f.name.startsWith('<:hg_critical:222222222222222222> [CRITICAL]')),
    ).toBe(true);
  });
});
