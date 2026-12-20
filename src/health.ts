import { createServer, type Server } from 'node:http';

export const HEALTH_STARTUP_GRACE_MS = 90_000;

export function getHealthStatus(
  discordReady: boolean,
  startedAt: number,
  now = Date.now(),
): { status: 200 | 503; body: 'ok' | 'discord not ready' } {
  if (!discordReady && now - startedAt >= HEALTH_STARTUP_GRACE_MS) {
    return { status: 503, body: 'discord not ready' };
  }
  return { status: 200, body: 'ok' };
}

export function createHealthServer(
  isReady: () => boolean = () => true,
  startedAt = Date.now(),
): Server {
  return createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    const headOnly = request.method === 'HEAD';

    if ((request.method === 'GET' || headOnly) && pathname === '/live') {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end(headOnly ? undefined : 'ok');
      return;
    }
    if ((request.method === 'GET' || headOnly) && pathname === '/health') {
      const health = getHealthStatus(isReady(), startedAt);
      response.writeHead(health.status, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end(headOnly ? undefined : health.body);
      return;
    }
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end(headOnly ? undefined : 'not found');
  });
}

export function startHealthServer(
  port = Number(process.env.PORT ?? 3000),
  isReady: () => boolean = () => true,
): Server {
  const server = createHealthServer(isReady);
  server.listen(port, '0.0.0.0', () => {
    console.log(`Health check escuchando en el puerto ${port}`);
  });
  return server;
}
