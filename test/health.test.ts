import { afterEach, describe, expect, it } from 'vitest';
import { type AddressInfo } from 'node:net';
import { createHealthServer } from '../src/health.js';

describe('GET /health', () => {
  let closeServer: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await closeServer?.();
    closeServer = undefined;
  });

  it('returns 200 and ok for the health endpoint, and 404 elsewhere', async () => {
    const server = createHealthServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closeServer = () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });

    const port = (server.address() as AddressInfo).port;
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    expect(health.status).toBe(200);
    expect(await health.text()).toBe('ok');

    const missing = await fetch(`http://127.0.0.1:${port}/not-found`);
    expect(missing.status).toBe(404);
  });
});
