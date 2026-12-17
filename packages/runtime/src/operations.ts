import { AsyncLocalStorage } from 'node:async_hooks';
import type { z } from 'zod';
import { allows, type Access, type OperationDefinition } from '@cadflow/contracts/operation';
import type { FieldProblem } from '@cadflow/contracts/value-type';
import { onBehalfOf } from './on-behalf.ts';

/**
 * Why a call failed. `code` is one of the operation's documented errors, or one of the errors every
 * call can end with: `unknown-operation`, `invalid-args`, `not-allowed` and `internal`.
 */
export class OperationError extends Error {
  readonly code: string;
  /** For arguments or an answer that do not fit: what is wrong with each field. */
  readonly fields?: readonly FieldProblem[];
  constructor(code: string, message: string, options?: ErrorOptions & { fields?: readonly FieldProblem[] }) {
    super(message, options);
    this.code = code;
    if (options?.fields) this.fields = options.fields;
  }
}

/**
 * An error as `{ code, message }`, for package code, an outside program or the package log. An
 * OperationError says what went wrong in words meant for them. Anything else is a bug in cadflow,
 * whose message may name files or internals, so it says only that `what` failed.
 */
export function failureOf(error: unknown, what: string): { code: string; message: string } {
  return error instanceof OperationError ? { code: error.code, message: error.message } : { code: 'failed', message: `${what} failed inside cadflow.` };
}

// When the answer of the outside call that is running has gone out, followed through the main
// process's own asynchronous code as the programs it runs for are.
const answers = new AsyncLocalStorage<Promise<unknown>>();

/** Runs a call whose answer has gone out once `sent` settles. What it starts with afterAnswer waits for that. */
export const answering = <T>(sent: Promise<unknown>, work: () => T): T => answers.run(sent, work);

/**
 * Runs work that closes the connection a call came by, such as quitting cadflow, once the call's
 * answer has gone out, so its caller hears it first. With no outside call running, it runs now.
 */
export function afterAnswer(work: () => void): void {
  const sent = answers.getStore();
  if (sent) void sent.then(work, work);
  else work();
}

// The answers of reads that have stopped waiting and are on their way out.
const coming = new Set<Promise<unknown>>();

/**
 * For a read asked to wait: settles once `ready` holds when one of `waiters` is called, or after
 * 25 seconds. From then its call's answer is on its way, and answersComing waits for it.
 */
export function waitForMore(waiters: Set<() => void>, ready: () => boolean): Promise<void> {
  const sent = answers.getStore();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      waiters.delete(check);
      if (sent) {
        coming.add(sent);
        const gone = () => coming.delete(sent);
        void sent.then(gone, gone);
      }
      resolve();
    };
    const check = () => {
      if (ready()) done();
    };
    const timer = setTimeout(done, 25_000);
    waiters.add(check);
  });
}

/** Settles once every read that has stopped waiting has its answer out. Each settles as its answer is written. */
export const answersComing = (): Promise<unknown> => Promise.allSettled(coming);

interface Caller {
  access: Access;
  /** Where the call came from: cadflow's own shell, or an outside program. */
  via: 'shell' | 'outside';
  /** The shell's screen that asked shows the answer, a failure included. */
  shows?: boolean;
  /** The paired program that called, by id. None is the shell, or a program holding the control file's token, as the person does. */
  program?: string;
}

type Handler = (args: never, caller: Caller) => unknown;

/**
 * The one list of operations. The desktop app, packages and outside control all register
 * and call through it, so every call has its arguments, access level and answer checked here.
 */
export class Operations {
  readonly #entries = new Map<string, { definition: OperationDefinition; handler: Handler }>();

  handle<D extends OperationDefinition>(
    definition: D,
    handler: (args: z.output<D['args']>, caller: Caller) => z.input<D['result']> | Promise<z.input<D['result']>>,
  ): void {
    if (this.#entries.has(definition.name)) throw new Error(`${definition.name} already has a handler`);
    this.#entries.set(definition.name, { definition, handler });
  }

  list(): OperationDefinition[] {
    return [...this.#entries.values()].map((entry) => entry.definition);
  }

  async call(name: string, args: unknown, caller: Caller): Promise<unknown> {
    const entry = this.#entries.get(name);
    if (!entry) throw new OperationError('unknown-operation', `There is no operation named ${name}.`);
    const { definition, handler } = entry;
    if (!allows(caller.access, definition.access)) {
      throw new OperationError('not-allowed', `${name} needs ${definition.access} access.`);
    }
    const parsed = definition.args.safeParse(args === undefined ? {} : args);
    if (!parsed.success) {
      const problems = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`);
      throw new OperationError('invalid-args', problems.join('; '));
    }

    let result: unknown;
    try {
      // What a paired program's call reaches in a tab says it is the program's.
      const run = () => (handler as (args: unknown, caller: Caller) => unknown)(parsed.data, caller);
      result = await (caller.program === undefined ? run() : onBehalfOf([caller.program], run));
    } catch (error) {
      if (error instanceof OperationError && error.code in definition.errors) throw error;
      // Anything else is a bug in cadflow. Its message may name files or internals, so the caller
      // gets a plain one; the cause stays attached for the log.
      throw new OperationError('internal', `${name} failed inside cadflow.`, { cause: error });
    }
    const checked = definition.result.safeParse(result);
    if (!checked.success) {
      throw new OperationError('internal', `${name} gave an answer that does not match its schema.`, {
        cause: checked.error,
      });
    }
    return checked.data;
  }
}
