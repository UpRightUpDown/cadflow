import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';

// A stand-in for cadflow's control server in tests, speaking its protocol: /pair answers once, /rpc
// takes the paired token and answers each request with what `answer` says.
type Answered = { result: unknown } | { error: string; fields?: { path: string; message: string }[] } | 'never';
export type Answer = (method: string, params: unknown) => Answered | Promise<Answered>;

export const token = 't'.repeat(43);
const servers: Array<() => Promise<void>> = [];

/** Closes every fake started since the last call: call it after each test. */
export async function closeFakes(): Promise<void> {
  await Promise.all(servers.splice(0).map((close) => close()));
}

export async function fakeCadflow(options: { answer?: Answer; pairs?: (ask: unknown) => unknown } = {}) {
  const http = createServer((_request, response) => response.writeHead(404).end());
  const rpc = new WebSocketServer({ noServer: true });
  const pairing = new WebSocketServer({ noServer: true });
  const asked: unknown[] = [];
  const headers: IncomingMessage['headers'][] = [];
  http.on('upgrade', (request: IncomingMessage, socket, head) => {
    headers.push(request.headers);
    if (request.url === '/pair') return pairing.handleUpgrade(request, socket, head, (ws) => pairing.emit('connection', ws));
    if (request.headers.authorization !== `Bearer ${token}`) return socket.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n');
    rpc.handleUpgrade(request, socket, head, (ws) => rpc.emit('connection', ws));
  });
  pairing.on('connection', (socket: WebSocket) =>
    socket.once('message', (data) => {
      const ask = JSON.parse(String(data)) as unknown;
      asked.push(ask);
      const answer = options.pairs?.(ask) ?? { approved: true, token, access: 'act' };
      // The person has not answered yet.
      if (answer === 'never') return;
      socket.send(JSON.stringify(answer));
      socket.close();
    }),
  );
  rpc.on('connection', (socket: WebSocket) =>
    socket.on('message', async (data) => {
      const { id, method, params } = JSON.parse(String(data)) as { id: number; method: string; params: unknown };
      const answer = (await options.answer?.(method, params)) ?? { result: {} };
      if (answer === 'never') return;
      socket.send(
        JSON.stringify(
          'error' in answer
            ? {
                jsonrpc: '2.0',
                id,
                error: {
                  code: -32000,
                  message: `It failed: ${answer.error}`,
                  data: { error: answer.error, ...(answer.fields ? { fields: answer.fields } : {}) },
                },
              }
            : { jsonrpc: '2.0', id, result: answer.result },
        ),
      );
    }),
  );
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const close = async () => {
    for (const socket of rpc.clients) socket.terminate();
    http.closeAllConnections();
    await new Promise<void>((resolve) => http.close(() => resolve()));
  };
  servers.push(close);
  return {
    port: (http.address() as AddressInfo).port,
    asked,
    /** How many programs wait to be paired now. */
    waiting: () => pairing.clients.size,
    headers,
    rpc,
    /** Closes every connection the way cadflow does when it quits. */
    quit: () => rpc.clients.forEach((socket) => socket.close(1001, 'cadflow is closing')),
    /** Cuts every connection, as a crash or an unpair does. */
    cut: () => rpc.clients.forEach((socket) => socket.terminate()),
    close,
  };
}
