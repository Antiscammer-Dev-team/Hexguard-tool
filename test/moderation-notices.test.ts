import { describe, expect, it } from 'vitest';
import {
  appealDecisionRow,
  appealOpenId,
  buildNoticeEmbed,
  canAppeal,
  NOTICE_BURST_LIMIT,
  noticeBurst,
} from '../src/moderation-notices.js';

describe('moderation notices', () => {
  it('only bans and timeouts can be appealed', () => {
    expect(canAppeal('ban')).toBe(true);
    expect(canAppeal('timeout')).toBe(true);
    expect(canAppeal('kick')).toBe(false);
    expect(canAppeal('unban')).toBe(false);
  });
  it('stops DMs during a moderation burst', () => {
    const t = 1_000_000;
    for (let n = 0; n < NOTICE_BURST_LIMIT; n++) expect(noticeBurst('burst', t + n)).toBe(false);
    expect(noticeBurst('burst', t + 10)).toBe(true);
    expect(noticeBurst('burst', t + 61_000)).toBe(false);
  });
  it('builds a localized notice with reason and case', () => {
    const e = buildNoticeEmbed({
      guildName: 'Lab',
      kind: 'ban',
      reason: 'spam',
      caseNumber: 4,
      expiresAt: null,
      es: true,
      appealable: true,
    }).toJSON();
    expect(e.title).toBe('Te han baneado de Lab');
    expect(e.description).toContain('Motivo: spam');
    expect(e.description).toContain('#4');
    expect(e.description).toContain('apelar');
    const k = buildNoticeEmbed({
      guildName: 'Lab',
      kind: 'kick',
      reason: null,
      caseNumber: 5,
      expiresAt: null,
      es: false,
      appealable: false,
    }).toJSON();
    expect(k.description).toContain('none given');
    expect(k.description).toContain('rejoin');
  });
  it('uses stable custom IDs within Discord limits', () => {
    expect(appealOpenId('1583030263045431399', 12)).toBe('modappeal:open:1583030263045431399:12');
    const row = appealDecisionRow(12, false).toJSON() as { components: { custom_id: string }[] };
    expect(row.components.map((c) => c.custom_id)).toEqual([
      'modappeal:accept:12',
      'modappeal:deny:12',
    ]);
  });
  it('routes appeal buttons and modals before guild-only handlers', async () => {
    const { readFile } = await import('node:fs/promises');
    const src = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8');
    expect(src.indexOf("i.customId.startsWith('modappeal:')")).toBeLessThan(
      src.indexOf("i.customId.startsWith('tempmode:end:')"),
    );
  });
});
