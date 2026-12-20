import { afterEach, describe, expect, it } from 'vitest';
import { type AddressInfo } from 'node:net';
import {
  createHealthServer,
  getHealthStatus,
  HEALTH_STARTUP_GRACE_MS,
} from '../src/health.js';

describe('Discord-aware health status', () => {
  it('keeps health green during the 90-second startup grace period', () => {
    expect(getHealthStatus(false, 1_000, 1_000 + HEALTH_STARTUP_GRACE_MS - 1)).toEqual({
      status: 200,
      body: 'ok',
    });
  });

  it('returns 503 when Discord is still unready after the startup grace period', () => {
    expect(getHealthStatus(false, 1_000, 1_000 + HEALTH_STARTUP_GRACE_MS)).toEqual({
      status: 503,
      body: 'discord not ready',
    });
  });

  it('returns 200 whenever Discord is ready', () => {
    expect(getHealthStatus(true, 1_000, 1_000 + HEALTH_STARTUP_GRACE_MS * 2)).toEqual({
      status: 200,
      body: 'ok',
    });
  });
});

describe('health HTTP endpoints', () => {
  let closeServer: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await closeServer?.();
    closeServer = undefined;
  });

  it('returns 200 for HEAD /health without a response body, including query strings', async () => {
    const server = createHealthServer(() => true);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closeServer = () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });

    const port = (server.address() as AddressInfo).port;
    const health = await fetch(`http://127.0.0.1:${port}/health`, { method: 'HEAD' });
    expect(health.status).toBe(200);
    expect(await health.text()).toBe('');

    const healthWithQuery = await fetch(`http://127.0.0.1:${port}/health?check=bot`, {
      method: 'HEAD',
    });
    expect(healthWithQuery.status).toBe(200);
    expect(await healthWithQuery.text()).toBe('');
  });

  it('returns 503 for HEAD /health after the startup grace period without a body', async () => {
    const server = createHealthServer(() => false, Date.now() - HEALTH_STARTUP_GRACE_MS);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closeServer = () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });

    const port = (server.address() as AddressInfo).port;
    const health = await fetch(`http://127.0.0.1:${port}/health`, { method: 'HEAD' });
    expect(health.status).toBe(503);
    expect(await health.text()).toBe('');
  });

  it('keeps /live at 200 while /health reports Discord readiness', async () => {
    const server = createHealthServer(() => false, Date.now() - HEALTH_STARTUP_GRACE_MS);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closeServer = () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });

    const port = (server.address() as AddressInfo).port;
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    expect(health.status).toBe(503);
    expect(await health.text()).toBe('discord not ready');

    const live = await fetch(`http://127.0.0.1:${port}/live`);
    expect(live.status).toBe(200);
    expect(await live.text()).toBe('ok');
  });
});
