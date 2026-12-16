import { createServer, type Server } from 'node:http';

export function createHealthServer(): Server {
  return createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/health') {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('ok');
      return;
    }

    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('not found');
  });
}

export function startHealthServer(port = Number(process.env.PORT ?? 3000)): Server {
  const server = createHealthServer();
  server.listen(port, '0.0.0.0', () => {
    console.log(`Health check escuchando en el puerto ${port}`);
  });
  return server;
}
