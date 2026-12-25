import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { portFile, portFileName, rpcResponse } from '@cadflow/contracts/control';
import type { Access, ArgsOf, OperationDefinition, ResultOf } from '@cadflow/contracts/operation';
import { pairAnswer, type PairAsk } from '@cadflow/contracts/programs';
import type { FieldProblem } from '@cadflow/contracts/value-type';

// The client a paired program uses: it finds cadflow by its port alone, asks the person to pair,
// and calls operations over one JSON-RPC connection with the token it was given. It never reads
// control.json, whose token grants everything.

/**
 * A call or connection that failed. `code` is cadflow's own error, such as `tab-not-found`, or one
 * of the client's: `not-running`, `refused`, `turned-away`, `busy`, `invalid-answer`, `lost` (contact ended
 * before the answer, so what the call did is not known) and `closed` (called after the connection closed).
 */
export class CadflowError extends Error {
  readonly code: string;
  /** For arguments that do not fit, such as with `invalid-args`: what is wrong with each field. */
  readonly fields: readonly FieldProblem[];
  constructor(code: string, message: string, fields: readonly FieldProblem[] = []) {
    super(message);
    this.code = code;
    this.fields = fields;
  }
}

/** How a connection ended: cadflow closed it as it quit, contact was lost, or this side closed it. */
export type Closed = 'cadflow-closed' | 'lost' | 'closed-here';

// cadflow's server closes every connection with this code when it quits.
const goingAway = 1001;
// A port another program took over after a crash may never answer.
const handshakeTimeout = 5000;

/** The port of the cadflow running on this user folder, from its port.json, or null when none runs there. */
export function readPort(userFolder: string): number | null {
  try {
    return portFile.parse(JSON.parse(readFileSync(join(userFolder, portFileName), 'utf8'))).port;
  } catch {
    return null;
  }
}

/**
 * Asks the cadflow on this port to pair, and answers the program's own token once the person pairs
 * it. Fails with cadflow's reason: `turned-away` when the person says no, and `busy` when cadflow
 * cannot ask them yet, as while another program waits. Once `givenUp` aborts, cadflow takes the question away.
 */
export function pair(port: number, ask: PairAsk, givenUp?: AbortSignal): Promise<{ token: string; access: Access }> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/pair`, { handshakeTimeout });
    let answered = false;
    const fail = (error: CadflowError) => answered || ((answered = true), reject(error));
    if (givenUp?.aborted) socket.terminate();
    else givenUp?.addEventListener('abort', () => socket.terminate(), { once: true });
    socket.once('open', () => socket.send(JSON.stringify(ask)));
    socket.once('message', (data) => {
      let answer;
      try {
        answer = pairAnswer.parse(JSON.parse(String(data)));
      } catch {
        return fail(new CadflowError('invalid-answer', 'cadflow answered the request to pair with something the client could not read.'));
      }
      if (!answer.approved) return fail(new CadflowError(answer.again ? 'busy' : 'turned-away', answer.reason));
      answered = true;
      resolve({ token: answer.token, access: answer.access });
    });
    socket.once('unexpected-response', (_request, response) =>
      fail(new CadflowError('refused', `cadflow refused the request to pair (HTTP ${response.statusCode}).`)),
    );
    socket.once('error', () => fail(new CadflowError('not-running', `Nothing answers on port ${port}.`)));
    socket.once('close', () => fail(new CadflowError('lost', 'cadflow closed the connection before answering.')));
  });
}

/** One JSON-RPC connection to cadflow as a paired program. Each call's answer is checked against its operation's schema. */
export class Connection {
  readonly #socket: WebSocket;
  readonly #pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  #nextId = 1;
  #closedHere = false;
  /** Settles when the connection ends, with how it ended. */
  readonly closed: Promise<Closed>;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    this.closed = new Promise((resolve) =>
      socket.once('close', (code) => {
        // Contact ended before these answered, so what they did is not known: never an answer.
        for (const { reject } of this.#pending.values())
          reject(new CadflowError('lost', 'Contact with cadflow ended before it answered. What the call did is not known.'));
        this.#pending.clear();
        resolve(this.#closedHere ? 'closed-here' : code === goingAway ? 'cadflow-closed' : 'lost');
      }),
    );
    socket.on('message', (data) => this.#receive(String(data)));
  }

  /** Connects with the program's token. Fails with `refused` when cadflow does not know the token. */
  static open(port: number, token: string): Promise<Connection> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/rpc`, { headers: { Authorization: `Bearer ${token}` }, handshakeTimeout });
      socket.once('open', () => resolve(new Connection(socket)));
      socket.once('unexpected-response', (_request, response) => {
        reject(new CadflowError('refused', `cadflow refused the connection (HTTP ${response.statusCode}). Pair again.`));
      });
      socket.once('error', () => reject(new CadflowError('not-running', `Nothing answers on port ${port}.`)));
    });
  }

  /** Runs an operation and answers what it gave back, checked against the operation's schema. */
  async call<D extends OperationDefinition>(definition: D, args: ArgsOf<D>): Promise<ResultOf<D>> {
    const answer = definition.result.safeParse(await this.#send(definition.name, args));
    if (!answer.success)
      throw new CadflowError('invalid-answer', `${definition.name} answered something this client does not understand. Is cadflow a different version?`);
    return answer.data as ResultOf<D>;
  }

  close(): Promise<Closed> {
    this.#closedHere = true;
    this.#socket.close();
    return this.closed;
  }

  #send(method: string, params: unknown): Promise<unknown> {
    if (this.#socket.readyState !== WebSocket.OPEN) return Promise.reject(new CadflowError('closed', 'The connection to cadflow is closed.'));
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  }

  #receive(text: string): void {
    let message;
    try {
      message = rpcResponse.safeParse(JSON.parse(text));
    } catch {
      return;
    }
    if (!message.success || typeof message.data.id !== 'number') return;
    const waiting = this.#pending.get(message.data.id);
    if (!waiting) return;
    this.#pending.delete(message.data.id);
    if ('error' in message.data) {
      const { message: reason, data } = message.data.error;
      waiting.reject(new CadflowError(data?.error ?? 'failed', reason, data?.fields));
    } else waiting.resolve(message.data.result);
  }
}
