import { describe, expect, it } from 'vitest';
import { DEFAULT_MESSAGE_FLOOD, MessageFloodMonitor, MESSAGE_FLOOD_MAX_KEYS } from '../src/message-flood.js';
const message = (overrides: Partial<Parameters<MessageFloodMonitor['record']>[0]> = {}) => ({ guildId: 'g1', authorId: 'u1', messageId: 'm1', channelId: 'c1', content: 'hello', ...overrides });
describe('MessageFloodMonitor', () => {
  it('detects six messages in five seconds per user and guild', () => {
    const monitor = new MessageFloodMonitor();
    for (let i = 0; i < 5; i++) expect(monitor.record(message({ messageId: 'm' + i, content: 'message-' + i }), DEFAULT_MESSAGE_FLOOD, 1_000 + i * 500)).toBeNull();
    expect(monitor.record(message({ messageId: 'm5' }), DEFAULT_MESSAGE_FLOOD, 3_500)).toMatchObject({ kind: 'rate', count: 6, messageIds: ['m0','m1','m2','m3','m4','m5'] });
  });
  it('isolates guilds and users', () => {
    const monitor = new MessageFloodMonitor();
    for (let i = 0; i < 5; i++) monitor.record(message({ messageId: 'm' + i }), DEFAULT_MESSAGE_FLOOD, 1_000 + i * 500);
    expect(monitor.record(message({ guildId: 'g2' }), DEFAULT_MESSAGE_FLOOD, 3_500)).toBeNull();
    expect(monitor.record(message({ authorId: 'u2' }), DEFAULT_MESSAGE_FLOOD, 3_500)).toBeNull();
  });
  it('detects four repeated messages within ten seconds', () => {
    const monitor = new MessageFloodMonitor();
    for (let i = 0; i < 3; i++) expect(monitor.record(message({ messageId: 'r' + i, content: ' SAME   text ' }), DEFAULT_MESSAGE_FLOOD, 1_000 + i * 1_000)).toBeNull();
    expect(monitor.record(message({ messageId: 'r3', content: 'same text' }), DEFAULT_MESSAGE_FLOOD, 4_000)).toMatchObject({ kind: 'repeated-content', count: 4 });
  });
  it('does not trigger on expired messages or disabled settings', () => {
    const monitor = new MessageFloodMonitor();
    for (let i = 0; i < 5; i++) monitor.record(message({ messageId: 'm' + i }), DEFAULT_MESSAGE_FLOOD, 1_000 + i * 500);
    expect(monitor.record(message({ messageId: 'late', content: 'late' }), DEFAULT_MESSAGE_FLOOD, 15_000)).toBeNull();
    expect(monitor.record(message(), { ...DEFAULT_MESSAGE_FLOOD, messageFloodEnabled: false }, 11_000)).toBeNull();
  });
  it('detects bot-authored floods and three @everyone messages within thirty seconds', () => {
    const monitor = new MessageFloodMonitor();
    for (let i = 0; i < 5; i++)
      expect(monitor.record(message({ isBot: true, authorId: 'bot', messageId: 'b' + i, content: 'bot-' + i }), DEFAULT_MESSAGE_FLOOD, 1_000 + i * 500)).toBeNull();
    expect(monitor.record(message({ isBot: true, authorId: 'bot', messageId: 'b5', content: 'bot-5' }), DEFAULT_MESSAGE_FLOOD, 3_500)).toMatchObject({ kind: 'rate', count: 6 });
    const botMention = new MessageFloodMonitor();
    expect(botMention.record(message({ isBot: true, mentionEveryone: true }), DEFAULT_MESSAGE_FLOOD, 1_000)).toMatchObject({
      kind: 'automod-abuse',
      count: 1,
    });
    const mentions = new MessageFloodMonitor();
    for (let i = 0; i < 2; i++)
      expect(mentions.record(message({ messageId: 'e' + i, mentionEveryone: true }), DEFAULT_MESSAGE_FLOOD, 1_000 + i * 1_000)).toBeNull();
    expect(mentions.record(message({ messageId: 'e2', mentionEveryone: true }), DEFAULT_MESSAGE_FLOOD, 3_000)).toMatchObject({ kind: 'automod-abuse', count: 3 });
  });
  it('keeps a thirty-second window for AutoMod mention raids', () => {
    const monitor = new MessageFloodMonitor();
    expect(monitor.record(message({ messageId: 'm0', mentionEveryone: true }), DEFAULT_MESSAGE_FLOOD, 1_000)).toBeNull();
    expect(monitor.record(message({ messageId: 'm1', mentionEveryone: true }), DEFAULT_MESSAGE_FLOOD, 15_000)).toBeNull();
    expect(monitor.record(message({ messageId: 'm2', mentionEveryone: true }), DEFAULT_MESSAGE_FLOOD, 29_000)).toMatchObject({
      kind: 'automod-abuse',
      count: 3,
      messageIds: ['m0', 'm1', 'm2'],
    });
  });
  it('detects webhook bursts and everyone mentions immediately', () => {
    const monitor = new MessageFloodMonitor();
    for (let i = 0; i < 5; i++) monitor.record(message({ authorId: 'hook', isWebhook: true, messageId: 'w' + i }), DEFAULT_MESSAGE_FLOOD, 1_000 + i * 500);
    expect(monitor.record(message({ authorId: 'hook', isWebhook: true, messageId: 'w5' }), DEFAULT_MESSAGE_FLOOD, 3_500)).toMatchObject({ kind: 'webhook-burst', count: 6 });
    expect(monitor.record(message({ authorId: 'hook2', isWebhook: true, mentionEveryone: true }), DEFAULT_MESSAGE_FLOOD, 4_000)).toMatchObject({ kind: 'webhook-everyone', count: 1 });
    expect(monitor.record(message({ authorId: 'u2', automodAbuse: true }), DEFAULT_MESSAGE_FLOOD, 4_100)).toMatchObject({ kind: 'automod-abuse', count: 1 });
  });
  it('bounds retained state', () => {
    const monitor = new MessageFloodMonitor();
    for (let i = 0; i < MESSAGE_FLOOD_MAX_KEYS + 10; i++) monitor.record(message({ authorId: 'u' + i }), DEFAULT_MESSAGE_FLOOD, i + 1);
    expect(monitor.size).toBe(MESSAGE_FLOOD_MAX_KEYS);
  });
});
