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
import { allows, type Access, type OperationDefinition } from '@cadflow/contracts/operation';
import { functionsCall, type Manifest } from '@cadflow/contracts/package';
import { pairAsk, type PairAnswer } from '@cadflow/contracts/programs';
import { OperationError, type Operations } from '@cadflow/runtime/operations';
import { connectIfRunning } from './client.ts';
import { readControlFile, removeControlFile, writeControlFile } from './control-file.ts';
import { Programs } from './programs.ts';

export interface ControlServer {
  address: string;
  port: number;
  close(): Promise<void>;
}

// How long closing waits for calls still running to answer.
const answerWait = 500;

type Track = (work: () => Promise<unknown>) => void;

type Log = (level: 'info' | 'warn' | 'error', message: string) => void;

/** A package's function the person lets outside programs call, which MCP offers as a tool of its own. */
type OfferedFunction = Pick<Manifest['functions'][number], 'id' | 'description' | 'args' | 'errors'>;
type Offered = () => readonly OfferedFunction[];

/** Who is calling: the holder of the control file's token, or a paired program at its own access. */
interface Caller {
  access: Access;
  via: 'outside';
  program?: string;
}

const owner: Caller = { access: 'full', via: 'outside' };

// How long a program on /pair has to say who it is.
const askWait = 10_000;

/**
 * Serves the operations to outside programs: JSON-RPC 2.0 over a WebSocket at `/rpc` and MCP over
 * Streamable HTTP at `/mcp`, both on 127.0.0.1 and both behind the token it writes to the user
 * folder's control file or a paired program's token. A program asks to pair at `/pair`.
 */
export async function startControlServer(options: {
  operations: Operations;
  userFolder: string;
  /** The paired programs. Left out, they are read from the user folder. */
  programs?: Programs;
  /** The package functions the person lets outside programs call, for MCP to offer as tools. */
  functions?: Offered;
  log: Log;
}): Promise<ControlServer> {
  const { operations, userFolder, log } = options;
  const offered = options.functions ?? (() => []);
  const programs = options.programs ?? new Programs(userFolder);
  const token = randomBytes(32).toString('base64url');
  const tokenDigest = digest(token);

  // Refuses before anything else is read: a request from a web page (browsers always send Origin),
  // then one without a token cadflow gave. Tokens are compared in constant time and never logged.
  function admit(request: IncomingMessage): Caller | [number, string] {
    if (request.headers.origin !== undefined) return [403, 'Requests from web pages are refused.'];
    const given = bearer(request);
    if (given !== undefined && timingSafeEqual(digest(given), tokenDigest)) return owner;
    const program = given === undefined ? null : programs.find(given);
    if (program) return { access: program.access, via: 'outside', program: program.id };
    return [401, 'Send the token from control.json, or a paired program\'s token, as "Authorization: Bearer <token>".'];
  }

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  const pairing = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  pairing.on('connection', (socket) => servePair(socket, programs, log));
  const held = new Map<WebSocket, { caller: Caller; token: string }>();
  // Each call counts from before it starts, as app.quit can begin closing cadflow at once.
  const answering = new Set<Promise<void>>();
  const track: Track = (work) => {
    const done = Promise.resolve().then(work).then(() => {}, () => {});
    answering.add(done);
    void done.finally(() => answering.delete(done));
  };
  sockets.on('connection', (socket: WebSocket, caller: Caller, token: string) => {
    if (caller.program) {
      held.set(socket, { caller, token });
      socket.once('close', () => held.delete(socket));
    }
    serveRpc(socket, operations, caller, token, programs, log, track);
  });

  const http = createServer((request, response) => {
    const caller = admit(request);
    if (Array.isArray(caller)) {
      log('warn', `Refused an MCP request: ${caller[1]}`);
      return reply(response, ...caller);
    }
    if (new URL(request.url ?? '/', 'http://127.0.0.1').pathname !== '/mcp') return reply(response, 404, 'Not found.');
    track(() => serveMcp(request, response, operations, offered, caller, programs, log));
  });

  http.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    // Asking to pair needs no token; it still refuses a web page.
    const caller = path === '/pair' ? (request.headers.origin === undefined ? null : ([403, 'Requests from web pages are refused.'] as [number, string])) : admit(request);
    const refused = Array.isArray(caller) ? caller : path === '/rpc' || path === '/pair' ? null : ([404, 'Not found.'] as [number, string]);
    if (refused) {
      log('warn', `Refused a connection: ${refused[1]}`);
      socket.end(`HTTP/1.1 ${refused[0]} ${refused[1]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      return;
    }
    if (caller === null) return pairing.handleUpgrade(request, socket, head, (ws) => pairing.emit('connection', ws));
    sockets.handleUpgrade(request, socket, head, (ws) => sockets.emit('connection', ws, caller, bearer(request)));
  });

  // One cadflow serves a user folder: a later one leaves the folder's control file to the first.
  const live = await connectIfRunning(userFolder);
  if (live) {
    void live.client.close();
    throw new Error(`Another cadflow already serves the user folder ${userFolder}.`);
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
  // A revoked program's open connections close at once, as do those of one whose access or token
  // changed in programs.json.
  const unsubscribe = programs.subscribe(() => {
    // Cut, not closed: a program that never answers a close would otherwise hold the socket open.
    for (const [socket, { caller, token }] of held) if (!stillPaired(caller, token, programs)) socket.terminate();
  });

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
      unsubscribe();
      for (const socket of [...sockets.clients, ...pairing.clients]) socket.close(1001, 'cadflow is closing');
      http.closeAllConnections();
      await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}

// A paired program runs nothing once the person unpairs it, or once its token or access is no
// longer what it was let in with.
function stillPaired(caller: Caller, token: string | undefined, programs: Programs): boolean {
  if (caller.program === undefined) return true;
  const now = token === undefined ? null : programs.find(token);
  return now?.id === caller.program && now.access === caller.access;
}

function bearer(request: IncomingMessage): string | undefined {
  return /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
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

// A program says who it is and what access it asks for, then waits for the person. It gets one
// answer, and the connection closes.
function servePair(socket: WebSocket, programs: Programs, log: Log): void {
  const answer = (message: PairAnswer) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    socket.close();
  };
  const timer = setTimeout(() => answer({ approved: false, reason: 'Send who you are first, as {"name","access"}.' }), askWait);
  const gone = new AbortController();
  socket.once('close', () => (clearTimeout(timer), gone.abort()));
  socket.once('message', (data) => {
    clearTimeout(timer);
    let ask;
    try {
      ask = pairAsk.parse(JSON.parse(String(data)));
    } catch {
      return answer({ approved: false, reason: 'Send who you are as {"name": "<name the person sees>", "access": "read" | "act" | "full"}.' });
    }
    log('info', `A program asks to pair with ${ask.access} access.`);
    void programs.ask(ask, gone.signal).then(answer);
  });
}

function serveRpc(socket: WebSocket, operations: Operations, caller: Caller, token: string | undefined, programs: Programs, log: Log, track: Track): void {
  log('info', caller.program ? 'A paired program connected over JSON-RPC.' : 'A program connected over JSON-RPC.');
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
    // Noted first: saving the time can read a hand edit to programs.json, which the check must see.
    if (caller.program) programs.acted(caller.program);
    // A program unpaired since it connected runs nothing more, even before its socket is gone.
    if (!stillPaired(caller, token, programs)) return socket.terminate();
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

const describe = (description: string, errors: Record<string, string>) => {
  const listed = Object.entries(errors).map(([code, meaning]) => `${code}: ${meaning}`);
  return [description, ...(listed.length ? ['Errors:', ...listed] : [])].join('\n');
};

function toolOf(definition: OperationDefinition) {
  return {
    name: definition.name,
    description: describe(definition.description, definition.errors),
    inputSchema: z.toJSONSchema(definition.args, { io: 'input', target: 'draft-7' }) as { type: 'object' },
    outputSchema: z.toJSONSchema(definition.result, { target: 'draft-7' }) as { type: 'object' },
  };
}

// A package function's arguments are already a JSON Schema object type, from its manifest. Its
// answer can be any JSON, so it has no output schema: MCP's structured content must be an object.
const functionTool = (f: OfferedFunction) => ({ name: f.id, description: describe(f.description, f.errors), inputSchema: f.args ?? { type: 'object' as const } });

// The package functions a caller may run as tools: those allowed now, by a caller that may call
// functions. One whose id an operation has is left to the operation.
function functionsFor(caller: Caller, operations: Operations, offered: Offered): OfferedFunction[] {
  if (!allows(caller.access, functionsCall.access)) return [];
  const taken = new Set(operations.list().map((d) => d.name));
  return offered().filter((f) => !taken.has(f.id));
}

// One MCP server and transport per request, with no session: every request carries the token and
// nothing is kept between them.
async function serveMcp(request: IncomingMessage, response: ServerResponse, operations: Operations, offered: Offered, caller: Caller, programs: Programs, log: Log) {
  const server = new McpServer({ name: 'cadflow', version: '1' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [...operations.list().filter((d) => allows(caller.access, d.access)).map(toolOf), ...functionsFor(caller, operations, offered).map(functionTool)],
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    // Noted first: saving the time can read a hand edit to programs.json, which the check must see.
    if (caller.program) programs.acted(caller.program);
    // The request was let in before its body arrived, and the program may be unpaired since.
    if (!stillPaired(caller, bearer(request), programs)) return { isError: true, content: [{ type: 'text', text: 'not-allowed: The program was unpaired.' }] };
    // A package function runs as functions.call does, with the same checks; its own error is the tool's.
    if (functionsFor(caller, operations, offered).some((f) => f.id === params.name)) {
      logCall(operations, functionsCall.name, 'MCP', log);
      try {
        const answer = (await operations.call(functionsCall.name, { id: params.name, args: params.arguments ?? {} }, caller)) as { result?: unknown; error?: { code: string; message: string } };
        if (answer.error) return { isError: true, content: [{ type: 'text', text: `${answer.error.code}: ${answer.error.message}` }] };
        return { content: [{ type: 'text', text: answer.result === undefined ? 'null' : JSON.stringify(answer.result) }] };
      } catch (error) {
        const failure = asOperationError(error, params.name, log);
        return { isError: true, content: [{ type: 'text', text: `${failure.code}: ${failure.message}` }] };
      }
    }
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
