import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearAppEmojiIds, setAppEmojiIds } from '../src/emojis.js';
import {
  auditReportExportMessage,
  localizedReply,
  replyError,
  replyInfo,
  replyOk,
  replyWarn,
} from '../src/reply.js';

const messages = { en: 'Done.', es: 'Hecho.' };
const target = (locale: string) => ({ locale, editReply: vi.fn().mockResolvedValue(undefined) });

afterEach(() => clearAppEmojiIds());

describe('localizedReply', () => {
  it('picks Spanish for any es locale and English otherwise', () => {
    expect(localizedReply('es-ES', messages)).toBe('Hecho.');
    expect(localizedReply('es-419', messages)).toBe('Hecho.');
    expect(localizedReply('en-US', messages)).toBe('Done.');
    expect(localizedReply('fr', messages)).toBe('Done.');
  });
});

describe('report export wording', () => {
  it('uses the interaction locale in English and Spanish', () => {
    expect(auditReportExportMessage('en-US')).toBe(
      'Audit report exported. It contains configuration data only.',
    );
    expect(auditReportExportMessage('es-ES')).toBe(
      'Informe de auditoría exportado. Solo contiene datos de configuración.',
    );
  });
});

describe('reply helpers', () => {
  it('use Unicode fallbacks before app emojis sync', async () => {
    const i = target('es-ES');
    await replyOk(i, messages);
    await replyWarn(i, messages);
    await replyError(i, messages);
    await replyInfo(i, messages);
    expect(i.editReply.mock.calls.map((c) => c[0])).toEqual([
      '✅ Hecho.',
      '⚠️ Hecho.',
      '❌ Hecho.',
      'ℹ️ Hecho.',
    ]);
  });

  it('use hg_* application emojis once synced', async () => {
    setAppEmojiIds([
      ['hg_ok', '11111'],
      ['hg_no', '22222'],
    ]);
    const i = target('en-US');
    await replyOk(i, messages);
    await replyError(i, messages);
    expect(i.editReply).toHaveBeenNthCalledWith(1, '<:hg_ok:11111> Done.');
    expect(i.editReply).toHaveBeenNthCalledWith(2, '<:hg_no:22222> Done.');
  });
});
