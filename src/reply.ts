import { emoji } from './emojis.js';

/** One message in both supported languages. */
export type LocalizedReply = { en: string; es: string };

type ReplyTarget = { locale: string; editReply: (content: string) => Promise<unknown> };
type ReplyKind = 'ok' | 'warning' | 'no' | 'info';

export function isSpanishLocale(locale: string): boolean {
  return locale.toLowerCase().startsWith('es');
}

export function localizedReply(locale: string, messages: LocalizedReply): string {
  return isSpanishLocale(locale) ? messages.es : messages.en;
}

/** Builds "<hg emoji> text" in the user's language (Unicode fallback until emojis sync). */
export function formatReply(kind: ReplyKind, locale: string, messages: LocalizedReply): string {
  return emoji(kind) + ' ' + localizedReply(locale, messages);
}

const send = (kind: ReplyKind) => (i: ReplyTarget, messages: LocalizedReply) =>
  i.editReply(formatReply(kind, i.locale, messages));

export const replyOk = send('ok');
export const replyWarn = send('warning');
export const replyError = send('no');
export const replyInfo = send('info');

/** Locale-aware success text for /report export. */
export function auditReportExportMessage(locale: string): string {
  return isSpanishLocale(locale)
    ? 'Informe de auditoría exportado. Solo contiene datos de configuración.'
    : 'Audit report exported. It contains configuration data only.';
}

/** Clarifies that /case history and /history show different event sets. */
export function emptyCaseHistoryMessage(userId: string, spanish: boolean): string {
  const mention = '<@' + userId + '> ';
  const messages = spanish
    ? {
        noCases: 'no tiene casos de moderación.',
        historyNote: '/history también muestra eventos que no son casos, como los bloqueos.',
      }
    : {
        noCases: 'has no moderation cases.',
        historyNote: '/history also shows non-case events like lockdowns.',
      };
  return mention + messages.noCases + ' ' + messages.historyNote;
}
