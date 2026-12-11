import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { Server as McpServer } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import { rpcCodes, rpcRequest, type RpcResponse } from '@cadflow/contracts/control';
import type { OperationDefinition } from '@cadflow/contracts/operation';
import { OperationError, type Operations } from '@cadflow/runtime/operations';
import { ControlClient } from './client.ts';
import { readControlFile, removeControlFile, writeControlFile } from './control-file.ts';

export interface ControlServer {
  address: string;
  port: number;
  close(): Promise<void>;
}

// How long closing waits for calls still running to answer.
const answerWait = 500;

type Track = (work: () => Promise<unknown>) => void;

type Log = (level: 'info' | 'warn' | 'error', message: string) => void;

// The token from the control file grants full access. Pairing clients at lower levels, with the
// person's approval, comes with the shell's screens (docs/internals/04_control.md).
const caller = { access: 'full', via: 'outside' } as const;

/**
 * Serves the operations to outside programs: JSON-RPC 2.0 over a WebSocket at `/rpc` and MCP over
 * Streamable HTTP at `/mcp`, both on 127.0.0.1 and both behind the token it writes to the user
 * folder's control file.
 */
export async function startControlServer(options: {
  operations: Operations;
  userFolder: string;
  log: Log;
}): Promise<ControlServer> {
  const { operations, userFolder, log } = options;
  const token = randomBytes(32).toString('base64url');
  const tokenDigest = digest(token);

  // Refuses before anything else is read: a request from a web page (browsers always send Origin),
  // then one without the token. The token is compared in constant time and never logged.
  function refusal(request: IncomingMessage): [number, string] | null {
    if (request.headers.origin !== undefined) return [403, 'Requests from web pages are refused.'];
    const given = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
    if (given === undefined || !timingSafeEqual(digest(given), tokenDigest)) {
      return [401, 'Send the token from control.json as "Authorization: Bearer <token>".'];
    }
    return null;
  }

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  // Each call counts from before it starts, as app.quit can begin closing cadflow at once.
  const answering = new Set<Promise<void>>();
  const track: Track = (work) => {
    const done = Promise.resolve().then(work).then(() => {}, () => {});
    answering.add(done);
    void done.finally(() => answering.delete(done));
  };
  sockets.on('connection', (socket) => serveRpc(socket, operations, log, track));

  const http = createServer((request, response) => {
    const refused = refusal(request);
    if (refused) {
      log('warn', `Refused an MCP request: ${refused[1]}`);
      return reply(response, ...refused);
    }
    if (new URL(request.url ?? '/', 'http://127.0.0.1').pathname !== '/mcp') return reply(response, 404, 'Not found.');
    track(() => serveMcp(request, response, operations, log));
  });

  http.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    const refused = refusal(request) ?? (path === '/rpc' ? null : ([404, 'Not found.'] as [number, string]));
    if (refused) {
      log('warn', `Refused a connection: ${refused[1]}`);
      socket.end(`HTTP/1.1 ${refused[0]} ${refused[1]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      return;
    }
    sockets.handleUpgrade(request, socket, head, (ws) => sockets.emit('connection', ws, request));
  });

  // One cadflow serves a user folder: a later one leaves the folder's control file to the first.
  const existing = readControlFile(userFolder);
  if (existing) {
    const live = await ControlClient.connectTo(existing).then(
      (client) => (void client.close(), true),
      () => false,
    );
    if (live) throw new Error(`Another cadflow already serves the user folder ${userFolder}.`);
  }

  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', () => resolve());
  });
  const { address, port } = http.address() as AddressInfo;
  try {
    writeControlFile(userFolder, { port, token });
  } catch (error) {
    http.close();
    throw error;
  }
  log('info', `Outside control is listening on ${address}:${port}.`);

  return {
    address,
    port,
    async close() {
      // Another cadflow may have taken over the folder since; its file stays.
      if (readControlFile(userFolder)?.token === token) removeControlFile(userFolder);
      // Calls still running answer first, such as app.quit, which a package's chain lets go ahead
      // while cadflow is already closing. One that hangs does not keep cadflow open.
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([Promise.allSettled(answering), new Promise((resolve) => (timer = setTimeout(resolve, answerWait)))]);
      clearTimeout(timer);
      for (const socket of sockets.clients) socket.close(1001, 'cadflow is closing');
      http.closeAllConnections();
      await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}

function digest(text: string): Buffer {
  return createHash('sha256').update(text).digest();
}

function reply(response: ServerResponse, status: number, message: string): void {
  response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(message);
}

const codeOf: Record<string, number> = {
  'unknown-operation': rpcCodes.unknownOperation,
  'invalid-args': rpcCodes.invalidArgs,
  'not-allowed': rpcCodes.notAllowed,
  internal: rpcCodes.internal,
};

function asOperationError(error: unknown, name: string, log: Log): OperationError {
  const failure = error instanceof OperationError ? error : new OperationError('internal', `${name} failed inside cadflow.`);
  if (failure.code === 'internal') log('error', `${name} failed: ${String(failure.cause ?? error)}`);
  return failure;
}

function logCall(operations: Operations, name: string, via: string, log: Log): void {
  // Reads are not logged: following the log would otherwise write to it on every read.
  const access = operations.list().find((d) => d.name === name)?.access;
  if (access !== undefined && access !== 'read') log('info', `${name} from ${via}`);
}

function serveRpc(socket: WebSocket, operations: Operations, log: Log, track: Track): void {
  log('info', 'A program connected over JSON-RPC.');
  const send = (message: RpcResponse) => socket.send(JSON.stringify(message));
  socket.on('message', (data) => {
    let json: unknown;
    try {
      json = JSON.parse(String(data));
    } catch {
      return send({ jsonrpc: '2.0', id: null, error: { code: rpcCodes.parseError, message: 'The message is not JSON.' } });
    }
    const request = rpcRequest.safeParse(json);
    if (!request.success) {
      const message = 'The message is not a JSON-RPC 2.0 request with an id.';
      return send({ jsonrpc: '2.0', id: null, error: { code: rpcCodes.invalidRequest, message } });
    }
    const { id, method, params } = request.data;
    logCall(operations, method, 'JSON-RPC', log);
    track(() => operations.call(method, params, caller).then(
      (result) => send({ jsonrpc: '2.0', id, result }),
      (error: unknown) => {
        const failure = asOperationError(error, method, log);
        send({
          jsonrpc: '2.0',
          id,
          error: { code: codeOf[failure.code] ?? rpcCodes.failed, message: failure.message, data: { error: failure.code } },
        });
      },
    ));
  });
}

function toolOf(definition: OperationDefinition) {
  const errors = Object.entries(definition.errors).map(([code, meaning]) => `${code}: ${meaning}`);
  return {
    name: definition.name,
    description: [definition.description, ...(errors.length ? ['Errors:', ...errors] : [])].join('\n'),
    inputSchema: z.toJSONSchema(definition.args, { io: 'input', target: 'draft-7' }) as { type: 'object' },
    outputSchema: z.toJSONSchema(definition.result, { target: 'draft-7' }) as { type: 'object' },
  };
}

// One MCP server and transport per request, with no session: every request carries the token and
// nothing is kept between them.
async function serveMcp(request: IncomingMessage, response: ServerResponse, operations: Operations, log: Log) {
  const server = new McpServer({ name: 'cadflow', version: '1' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: operations.list().map(toolOf) }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    logCall(operations, params.name, 'MCP', log);
    try {
      const result = (await operations.call(params.name, params.arguments, caller)) as Record<string, unknown>;
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      const failure = asOperationError(error, params.name, log);
      return { isError: true, content: [{ type: 'text', text: `${failure.code}: ${failure.message}` }] };
    }
  });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  response.on('close', () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(request, response);
  } catch (error) {
    log('error', `An MCP request failed: ${String(error)}`);
    if (!response.headersSent) reply(response, 500, 'The MCP request failed inside cadflow.');
  }
}
