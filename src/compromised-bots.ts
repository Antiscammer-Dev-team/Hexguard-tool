import type { CompromisedBotEntry } from './hardening2.js';

/**
 * Curated list of bots whose tokens or hosts are publicly confirmed as breached.
 * Add entries only with a public source (bot owner statement, Discord, or a host incident
 * report) and remove them once the owner confirms the token was reset.
 * Format: { id, name, reason, since: 'YYYY-MM-DD' }
 */
export const COMPROMISED_BOTS: CompromisedBotEntry[] = [];
