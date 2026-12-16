import WebSocket from 'ws';
import { rpcCodes, rpcResponse, type ControlFile } from '@cadflow/contracts/control';
import type { ArgsOf, OperationDefinition, ResultOf } from '@cadflow/contracts/operation';
import { pairAnswer, type PairAnswer, type PairAsk } from '@cadflow/contracts/programs';
import type { FieldProblem } from '@cadflow/contracts/value-type';
import { readControlFile } from './control-file.ts';

/** A failed call: `code` is the cadflow error (such as `tab-not-found`), `rpcCode` the JSON-RPC one. */
export class ControlError extends Error {
  readonly code: string;
  readonly rpcCode: number;
  /** For arguments or an answer that do not fit: what is wrong with each field. */
  readonly fields?: readonly FieldProblem[];
  constructor(code: string, rpcCode: number, message: string, fields?: readonly FieldProblem[]) {
    super(message);
    this.code = code;
    this.rpcCode = rpcCode;
    if (fields) this.fields = fields;
  }
}

const nameOfCode = new Map<number, string>(Object.entries(rpcCodes).map(([name, code]) => [code, name]));

/** A typed JSON-RPC client for a running cadflow, found through its user folder's control file. */
export class ControlClient {
  readonly #socket: WebSocket;
  readonly #pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  #nextId = 1;
  /** Settles when the connection closes, as it does when cadflow quits. */
  readonly closed: Promise<void>;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    this.closed = new Promise((resolve) => socket.once('close', () => resolve()));
    void this.closed.then(() => {
      for (const { reject } of this.#pending.values()) {
        reject(new ControlError('closed', rpcCodes.internal, 'cadflow closed the connection.'));
      }
      this.#pending.clear();
    });
    socket.on('message', (data) => this.#receive(String(data)));
  }

  static async connect(userFolder: string): Promise<ControlClient> {
    const file = readControlFile(userFolder);
    if (!file) throw new ControlError('not-running', 0, `cadflow is not running on ${userFolder}.`);
    return ControlClient.connectTo(file);
  }

  static connectTo({ port, token }: ControlFile): Promise<ControlClient> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc`, {
        headers: { Authorization: `Bearer ${token}` },
        // A port another program took over after a crash may never answer.
        handshakeTimeout: 5000,
      });
      socket.once('open', () => resolve(new ControlClient(socket)));
      socket.once('unexpected-response', (_request, response) => {
        reject(new ControlError('refused', 0, `cadflow refused the connection (HTTP ${response.statusCode}).`));
      });
      socket.once('error', () => reject(new ControlError('not-running', 0, `Nothing answers on port ${port}.`)));
    });
  }

  /** Runs an operation and checks its answer against the operation's schema. */
  async call<D extends OperationDefinition>(definition: D, args: ArgsOf<D>): Promise<ResultOf<D>> {
    return definition.result.parse(await this.callByName(definition.name, args)) as ResultOf<D>;
  }

  callByName(name: string, args: unknown): Promise<unknown> {
    if (this.#socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new ControlError('closed', rpcCodes.internal, 'cadflow closed the connection.'));
    }
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#socket.send(JSON.stringify({ jsonrpc: '2.0', id, method: name, params: args }));
    });
  }

  close(): Promise<void> {
    this.#socket.close();
    return this.closed;
  }

  #receive(text: string): void {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return;
    }
    const message = rpcResponse.safeParse(json);
    if (!message.success || typeof message.data.id !== 'number') return;
    const waiting = this.#pending.get(message.data.id);
    if (!waiting) return;
    this.#pending.delete(message.data.id);
    if ('error' in message.data) {
      const { code, message: reason, data } = message.data.error;
      waiting.reject(new ControlError(data?.error ?? nameOfCode.get(code) ?? 'failed', code, reason, data?.fields));
    } else {
      waiting.resolve(message.data.result);
    }
  }
}

// A cadflow serves the folder when its server takes the token in the control file. The launcher and
// a starting server both ask this, so the two never disagree about whether one is there.
export async function connectIfRunning(userFolder: string): Promise<{ client: ControlClient; control: ControlFile } | null> {
  const control = readControlFile(userFolder);
  if (!control) return null;
  try {
    return { client: await ControlClient.connectTo(control), control };
  } catch {
    return null;
  }
}

/**
 * Asks the cadflow on this port to pair, and answers once the person approves or turns it away.
 * An approved answer carries the program's own token.
 */
export function askToPair(port: number, ask: PairAsk): Promise<PairAnswer> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/pair`, { handshakeTimeout: 5000 });
    let answered = false;
    socket.once('open', () => socket.send(JSON.stringify(ask)));
    socket.once('message', (data) => {
      answered = true;
      let answer;
      try {
        answer = pairAnswer.safeParse(JSON.parse(String(data)));
      } catch {
        answer = pairAnswer.safeParse(null);
      }
      if (answer.success) resolve(answer.data);
      else reject(new ControlError('failed', 0, 'cadflow answered the request to pair with something it could not read.'));
    });
    socket.once('unexpected-response', (_request, response) => {
      answered = true;
      reject(new ControlError('refused', 0, `cadflow refused the request to pair (HTTP ${response.statusCode}).`));
    });
    socket.once('error', () => answered || reject(new ControlError('not-running', 0, `Nothing answers on port ${port}.`)));
    socket.once('close', () => answered || reject(new ControlError('closed', 0, 'cadflow closed the connection before answering.')));
  });
}
