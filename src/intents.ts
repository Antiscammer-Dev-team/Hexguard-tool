import { GatewayIntentBits, IntentsBitField, type Client } from 'discord.js';

/**
 * Message Content is a privileged intent and optional. Hexguard runs fully without it:
 * MESSAGE_CONTENT_INTENT=false turns it off, and if Discord rejects it at login
 * ("disallowed intents", e.g. a bot in 100+ servers not yet approved) Hexguard logs in again without it.
 *
 * Without it, Discord sends message events with empty text. Everything that works from events and
 * metadata keeps working: message-rate floods, mass mentions, honeypot, raid/join protection,
 * anti-nuke, ghost pings, audit and fixes. Only text-based checks pause (see CONTENT_FEATURES).
 */
export const CONTENT_FEATURES = [
  'repeated-text flood (same message pasted many times)',
  'scam / phishing text and link detection',
  'invite-link spam detection',
  'cross-channel spree fingerprint',
  'ticket transcript text (authors and times are kept; text only for messages that mention Hexguard)',
] as const;

let contentIntent = process.env.MESSAGE_CONTENT_INTENT !== 'false';

export function messageContentEnabled(): boolean {
  return contentIntent;
}

export function baseIntents(presences: boolean): GatewayIntentBits[] {
  const list = [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.DirectMessages,
  ];
  if (contentIntent) list.push(GatewayIntentBits.MessageContent);
  if (presences) list.push(GatewayIntentBits.GuildPresences);
  return list;
}

export function isDisallowedIntentsError(error: unknown): boolean {
  const text =
    error instanceof Error
      ? error.message + ' ' + String((error as { code?: unknown }).code ?? '')
      : String(error);
  return /disallowed intents|DisallowedIntents|4014/i.test(text);
}

/** Logs in; if Message Content is refused, drops it and logs in again once. */
export async function loginWithOptionalContent(client: Client, token: string): Promise<void> {
  try {
    await client.login(token);
  } catch (error) {
    if (!contentIntent || !isDisallowedIntentsError(error)) throw error;
    console.warn(
      'Message Content intent refused by Discord: running without it. Paused: ' +
        CONTENT_FEATURES.join('; '),
    );
    contentIntent = false;
    const bits = new IntentsBitField(client.options.intents);
    bits.remove(GatewayIntentBits.MessageContent);
    client.options.intents = bits;
    await client.destroy();
    await client.login(token);
  }
  if (!contentIntent) console.log('Hexguard running without the Message Content intent.');
}
