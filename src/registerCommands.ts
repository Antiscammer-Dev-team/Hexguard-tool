import { createHash } from 'node:crypto';
import { REST, Routes } from 'discord.js';
import { commands } from './commands.js';

// Canonicalizes Discord command definitions before hashing and comparison.
type CommandPayload = Record<string, unknown>;
export type RegistrationRest = Pick<REST, 'get' | 'put'>;
type Logger = Pick<Console, 'log' | 'error'>;
type Wait = (milliseconds: number) => Promise<void>;

const COMMAND_FIELDS = [
  'name',
  'description',
  'options',
  'name_localizations',
  'description_localizations',
  'default_member_permissions',
  'contexts',
  'integration_types',
  'dm_permission',
  'type',
] as const;

function sortObjectKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortObjectKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, sortObjectKeys(entry)]),
    );
  }
  return value;
}

export function stableCommandJson(value: unknown): string {
  return JSON.stringify(sortObjectKeys(value)) ?? 'null';
}

export function hashCommands(value: unknown): string {
  return createHash('sha256').update(stableCommandJson(value)).digest('hex');
}

export function normalizeCommands(value: unknown): CommandPayload[] {
  if (!Array.isArray(value)) throw new Error('Discord returned an invalid command list');
  return value.map((command) => {
    if (!command || typeof command !== 'object')
      throw new Error('Discord returned an invalid command');
    const source = command as Record<string, unknown>;
    // Discord reports integration_types [0] (guild install) for commands that never set it.
    const defaults: Record<string, unknown> = { integration_types: [0] };
    return Object.fromEntries(
      COMMAND_FIELDS.map((field) => [field, source[field] ?? defaults[field] ?? null]),
    );
  });
}

function isRateLimited(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { status?: number }).status === 429;
}

function retryAfterMilliseconds(error: unknown): number {
  if (!error || typeof error !== 'object') return 1000;
  const candidate = error as {
    retry_after?: number;
    rawError?: { retry_after?: number };
  };
  const seconds = candidate.retry_after ?? candidate.rawError?.retry_after;
  return typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0
    ? Math.min(seconds * 1000, 5000)
    : 1000;
}

async function withRateLimitRetry<T>(operation: () => Promise<T>, wait: Wait): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (!isRateLimited(error) || attempt >= 3) throw error;
      await wait(retryAfterMilliseconds(error));
    }
  }
}

const delay: Wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export async function registerCommands(
  rest: RegistrationRest,
  clientId: string,
  logger: Logger = console,
  wait: Wait = delay,
): Promise<number | null> {
  try {
    const body = commands.map((command) => command.toJSON());
    const route = Routes.applicationCommands(clientId);
    const remote = await withRateLimitRetry(() => rest.get(route) as Promise<unknown>, wait);
    const localHash = hashCommands(normalizeCommands(body));
    const remoteHash = hashCommands(normalizeCommands(remote));

    if (localHash === remoteHash) {
      logger.log('Commands unchanged, skipping registration');
      return body.length;
    }

    await withRateLimitRetry(() => rest.put(route, { body }), wait);
    logger.log(`Global commands registered: ${body.length}`);
    return body.length;
  } catch (error) {
    logger.error('Could not synchronize global commands; startup will continue:', error);
    return null;
  }
}
