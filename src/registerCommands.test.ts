import { describe, expect, it, vi } from 'vitest';
import { commands } from './commands.js';
import { normalizeCommands, registerCommands, type RegistrationRest } from './registerCommands.js';

function setup(remoteCommands: unknown) {
  const get = vi.fn().mockResolvedValue(remoteCommands);
  const put = vi.fn().mockResolvedValue([]);
  const logger = { log: vi.fn(), error: vi.fn() };
  const wait = vi.fn().mockResolvedValue(undefined);
  const rest = { get, put } as unknown as RegistrationRest;
  return { rest, get, put, logger, wait };
}

const localCommands = () => normalizeCommands(commands.map((command) => command.toJSON()));

describe('smart command registration', () => {
  it('skips bulk overwrite when normalized commands are unchanged', async () => {
    const remote = localCommands().map((command, index) => ({
      ...command,
      id: String(index + 100),
      version: '123456',
      application_id: '987654',
    }));
    const { rest, put, logger } = setup(remote);

    const result = await registerCommands(rest, 'client-id', logger);

    expect(result).toBe(commands.length);
    expect(put).not.toHaveBeenCalled();
    expect(logger.log).toHaveBeenCalledWith('Commands unchanged, skipping registration');
  });

  it('bulk overwrites commands when their definitions differ', async () => {
    const remote = localCommands();
    remote[0].description = 'Outdated description';
    const { rest, put } = setup(remote);

    const result = await registerCommands(rest, 'client-id', undefined, vi.fn());

    expect(result).toBe(commands.length);
    expect(put).toHaveBeenCalledOnce();
    expect(put.mock.calls[0][1]).toHaveProperty('body');
  });

  it('retries a 429 response using retry_after and caps the delay at five seconds', async () => {
    const remote = localCommands();
    remote[0].description = 'Outdated description';
    const { rest, put, wait } = setup(remote);
    put.mockRejectedValueOnce({ status: 429, rawError: { retry_after: 8 } });

    const result = await registerCommands(rest, 'client-id', undefined, wait);

    expect(result).toBe(commands.length);
    expect(put).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(5000);
  });

  it('does not throw when Discord registration fails, allowing startup to continue', async () => {
    const { rest, get, logger } = setup([]);
    const error = new Error('Discord API unavailable');
    get.mockRejectedValue(error);

    await expect(registerCommands(rest, 'client-id', logger, vi.fn())).resolves.toBeNull();
    expect(logger.error).toHaveBeenCalledWith(
      'Could not synchronize global commands; startup will continue:',
      error,
    );
  });
});
