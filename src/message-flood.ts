export const DEFAULT_MESSAGE_FLOOD = {
  messageFloodEnabled: true,
  messageFloodThreshold: 6,
  messageFloodWindowSeconds: 5,
  repeatedMessageThreshold: 4,
  repeatedMessageWindowSeconds: 10,
  webhookSpamThreshold: 6,
  webhookSpamWindowSeconds: 5,
  timeoutMinutes: 10,
  webhookSpamAction: 'delete-webhook' as 'delete-webhook' | 'alert_only',
};

export type FloodKind =
  | 'rate'
  | 'repeated-content'
  | 'webhook-burst'
  | 'webhook-everyone'
  | 'automod-abuse';

export interface FloodMessage {
  guildId: string;
  authorId: string;
  messageId: string;
  channelId: string;
  content?: string;
  createdAt?: number;
  isWebhook?: boolean;
  isBot?: boolean;
  mentionEveryone?: boolean;
  automodAbuse?: boolean;
}

export interface FloodDetection {
  kind: FloodKind;
  guildId: string;
  authorId: string;
  channelId: string;
  messageIds: string[];
  messageRefs: Array<{ id: string; channelId: string }>;
  count: number;
}

type Entry = {
  id: string;
  channelId: string;
  content: string;
  at: number;
  mentionEveryone: boolean;
};

type Window = { entries: Entry[]; touchedAt: number };

export const MESSAGE_FLOOD_MAX_KEYS = 2_000;
export const MESSAGE_FLOOD_MAX_ENTRIES = 50;

const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

export class MessageFloodMonitor {
  private readonly windows = new Map<string, Window>();

  record(
    message: FloodMessage,
    settings: typeof DEFAULT_MESSAGE_FLOOD = DEFAULT_MESSAGE_FLOOD,
    now = message.createdAt ?? Date.now(),
  ): FloodDetection | null {
    if (!settings.messageFloodEnabled) return null;

    const webhook = message.isWebhook === true;
    const key =
      message.guildId +
      ':' +
      (webhook ? 'webhook:' + message.authorId : 'user:' + message.authorId);
    const windowMs =
      (webhook
        ? settings.webhookSpamWindowSeconds
        : Math.max(30, settings.messageFloodWindowSeconds, settings.repeatedMessageWindowSeconds)) *
      1000;
    const current = this.windows.get(key) ?? { entries: [], touchedAt: now };

    current.entries = current.entries.filter((entry) => entry.at > now - windowMs);
    current.entries.push({
      id: message.messageId,
      channelId: message.channelId,
      content: normalize(message.content ?? ''),
      at: now,
      mentionEveryone: message.mentionEveryone === true,
    });

    if (current.entries.length > MESSAGE_FLOOD_MAX_ENTRIES)
      current.entries.splice(0, current.entries.length - MESSAGE_FLOOD_MAX_ENTRIES);
    current.touchedAt = now;
    this.windows.delete(key);
    this.windows.set(key, current);

    while (this.windows.size > MESSAGE_FLOOD_MAX_KEYS)
      this.windows.delete(this.windows.keys().next().value!);

    const entries = current.entries;
    if (!webhook && message.isBot && message.mentionEveryone)
      return this.result('automod-abuse', message, [entries[entries.length - 1]!]);
    if (!webhook && message.automodAbuse)
      return this.result('automod-abuse', message, [entries[entries.length - 1]!]);
    if (!webhook && message.mentionEveryone) {
      const mentions = entries.filter((entry) => entry.mentionEveryone && entry.at > now - 30_000);
      if (mentions.length >= 3) return this.result('automod-abuse', message, mentions);
    }
    if (webhook && message.mentionEveryone)
      return this.result(
        'webhook-everyone',
        message,
        entries.filter((entry) => entry.mentionEveryone),
      );

    if (webhook) {
      const recent = entries.filter(
        (entry) => entry.at > now - settings.webhookSpamWindowSeconds * 1000,
      );
      if (recent.length >= settings.webhookSpamThreshold)
        return this.result('webhook-burst', message, recent);
      return null;
    }

    const burst = entries.filter(
      (entry) => entry.at > now - settings.messageFloodWindowSeconds * 1000,
    );
    if (burst.length >= settings.messageFloodThreshold) return this.result('rate', message, burst);

    const repeatedWindow = entries.filter(
      (entry) =>
        entry.at > now - settings.repeatedMessageWindowSeconds * 1000 && entry.content.length > 0,
    );
    const repeatedContent = repeatedWindow.filter(
      (entry) => entry.content === normalize(message.content ?? ''),
    );
    if (repeatedContent.length >= settings.repeatedMessageThreshold)
      return this.result('repeated-content', message, repeatedContent);

    return null;
  }

  private result(kind: FloodKind, message: FloodMessage, entries: Entry[]): FloodDetection {
    return {
      kind,
      guildId: message.guildId,
      authorId: message.authorId,
      channelId: message.channelId,
      messageIds: [...new Set(entries.map((entry) => entry.id))],
      messageRefs: entries.map((entry) => ({ id: entry.id, channelId: entry.channelId })),
      count: entries.length,
    };
  }

  clearGuild(guildId: string) {
    for (const key of this.windows.keys())
      if (key.startsWith(guildId + ':')) this.windows.delete(key);
  }

  get size() {
    return this.windows.size;
  }
}
