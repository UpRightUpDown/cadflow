import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import { eventsRead } from '@cadflow/contracts/events';
import { tabsList } from '@cadflow/contracts/operations';
import { Connection, pair, readPort, type Closed } from './client.ts';

// A stand-in for cadflow's control server, speaking its protocol: /pair answers once, /rpc takes
// the paired token and answers each request with what `answer` says.
type Answer = (method: string, params: unknown) => { result: unknown } | { error: string; fields?: { path: string; message: string }[] } | 'never';

const token = 't'.repeat(43);
const servers: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((close) => close()));
});

async function fakeCadflow(options: { answer?: Answer; pairs?: (ask: unknown) => unknown } = {}) {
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
      socket.send(JSON.stringify(options.pairs?.(ask) ?? { approved: true, token, access: 'act' }));
      socket.close();
    }),
  );
  rpc.on('connection', (socket: WebSocket) =>
    socket.on('message', (data) => {
      const { id, method, params } = JSON.parse(String(data)) as { id: number; method: string; params: unknown };
      const answer = options.answer?.(method, params) ?? { result: {} };
      if (answer === 'never') return;
      socket.send(JSON.stringify('error' in answer ? { jsonrpc: '2.0', id, error: { code: -32000, message: `It failed: ${answer.error}`, data: { error: answer.error, ...(answer.fields ? { fields: answer.fields } : {}) } } } : { jsonrpc: '2.0', id, result: answer.result }));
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
    headers,
    rpc,
    /** Closes every connection the way cadflow does when it quits. */
    quit: () => rpc.clients.forEach((socket) => socket.close(1001, 'cadflow is closing')),
    /** Cuts every connection, as a crash or an unpair does. */
    cut: () => rpc.clients.forEach((socket) => socket.terminate()),
    close,
  };
}

const tab = { id: 3, url: 'https://cad.onshape.com/documents/d', title: 'Bracket', active: false, loading: false, canGoBack: false, canGoForward: false };

describe('readPort', () => {
  it("reads the port from port.json, and nothing else from the user folder", () => {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-client-'));
    expect(readPort(folder)).toBeNull();
    writeFileSync(join(folder, 'port.json'), '{"port": 4321}');
    expect(readPort(folder)).toBe(4321);
    writeFileSync(join(folder, 'port.json'), '{"port": "4321"');
    expect(readPort(folder)).toBeNull();
  });
});

describe('pair', () => {
  it('asks with a name and access and answers the token the person gave', async () => {
    const cadflow = await fakeCadflow();
    expect(await pair(cadflow.port, { name: 'Inspection station', access: 'act', lasts: 'connection' })).toEqual({ token, access: 'act' });
    expect(cadflow.asked).toEqual([{ name: 'Inspection station', access: 'act', lasts: 'connection' }]);
  });

  it('says why when the person turns it away, and when nothing answers', async () => {
    const cadflow = await fakeCadflow({ pairs: () => ({ approved: false, reason: 'The person turned it away.' }) });
    await expect(pair(cadflow.port, { name: 'Station', access: 'read' })).rejects.toMatchObject({ code: 'turned-away', message: 'The person turned it away.' });
    await cadflow.close();
    await expect(pair(cadflow.port, { name: 'Station', access: 'read' })).rejects.toMatchObject({ code: 'not-running' });
  });
});

describe('Connection', () => {
  it('calls an operation with the token in the upgrade only, and checks the answer', async () => {
    let answer: unknown = { tabs: [tab] };
    const cadflow = await fakeCadflow({ answer: () => ({ result: answer }) });
    const connection = await Connection.open(cadflow.port, token);
    expect(await connection.call(tabsList, {})).toEqual({ tabs: [tab] });
    expect(cadflow.headers.at(-1)?.authorization).toBe(`Bearer ${token}`);
    answer = { tabs: [{ id: 'three' }] };
    await expect(connection.call(tabsList, {})).rejects.toMatchObject({ code: 'invalid-answer' });
    await connection.close();
  });

  it("gives cadflow's own error code with the fields it names, and refuses a token cadflow does not know", async () => {
    const fields = [{ path: 'lengths.2', message: 'Expected number, received string' }];
    const cadflow = await fakeCadflow({ answer: (method) => (method === 'tabs.list' ? { error: 'not-allowed' } : { error: 'invalid-args', fields }) });
    const connection = await Connection.open(cadflow.port, token);
    await expect(connection.call(tabsList, {})).rejects.toMatchObject({ code: 'not-allowed', message: 'It failed: not-allowed', fields: [] });
    await expect(connection.call(eventsRead, {})).rejects.toMatchObject({ code: 'invalid-args', fields });
    await connection.close();
    await expect(Connection.open(cadflow.port, 'x'.repeat(43))).rejects.toMatchObject({ code: 'refused' });
  });

  it('tells cadflow quitting from losing contact, and never takes a lost answer for one', async () => {
    const cadflow = await fakeCadflow({ answer: () => 'never' });
    const quitting = await Connection.open(cadflow.port, token);
    const waiting = quitting.call(tabsList, {});
    cadflow.quit();
    await expect(waiting).rejects.toMatchObject({ code: 'lost' });
    expect(await quitting.closed).toBe<Closed>('cadflow-closed');
    await expect(quitting.call(tabsList, {})).rejects.toMatchObject({ code: 'closed' });

    const cut = await Connection.open(cadflow.port, token);
    const lost = cut.call(tabsList, {});
    cadflow.cut();
    await expect(lost).rejects.toMatchObject({ code: 'lost' });
    expect(await cut.closed).toBe<Closed>('lost');

    const mine = await Connection.open(cadflow.port, token);
    expect(await mine.close()).toBe<Closed>('closed-here');
  });
});
