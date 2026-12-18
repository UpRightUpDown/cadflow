import { createHash, randomBytes } from 'node:crypto';
import { allows, type Access } from '@cadflow/contracts/operation';
import type { JsonObject } from '@cadflow/contracts/page';
import { runLimits, type RunInfo } from '@cadflow/contracts/runs';
import { commandsRun } from '@cadflow/contracts/shell';
import type { Commands } from './commands.ts';
import { OperationError } from './operations.ts';

interface Caller {
  access: Access;
  via: 'shell' | 'outside';
  program?: string;
}

interface Run {
  info: RunInfo;
  /** The paired program it is for, or '' for the person: the shell and the control file's token. */
  owner: string;
  /** The access its command needs, which reading it needs too. */
  access: Access;
  finishedAt?: number;
  /** Settles when it finishes. */
  done: Promise<void>;
  finish: () => void;
}

interface Request {
  digest: string;
  run: string;
}

const terminal = new Set<RunInfo['status']>(['done', 'stopped', 'failed', 'canceled']);

// The same arguments in any key order are the same request.
const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, v]) => [k, canonical(v)]),
        )
      : value;

/**
 * Commands asked for now and followed later. Each run belongs to whoever asked for it, runs
 * through Commands.run like every other command, and is kept for a while once it finishes. Nothing
 * is kept across a restart.
 */
export class Runs {
  readonly #commands: Commands;
  readonly #allowed: (owner: string, access: Access) => boolean;
  readonly #log: (message: string) => void;
  readonly #tabOpen: (tab: number) => boolean;
  readonly #off: (id: string) => { code: string; message: string } | undefined;
  readonly #now: () => number;
  // A run id from before cadflow started again is told apart from one never given.
  readonly #start = randomBytes(4).toString('hex');
  readonly #runs = new Map<string, Run>();
  // Per owner, the runs whose Commands.run has not settled, counting one canceled while its chain still runs.
  readonly #inFlight = new Map<string, number>();
  // Per owner, oldest first, so the oldest are forgotten first.
  readonly #requests = new Map<string, Map<string, Request>>();

  constructor(options: {
    commands: Commands;
    /** Whether an owner still holds this access, checked again as its command's code starts. */
    allowed: (owner: string, access: Access) => boolean;
    log: (message: string) => void;
    tabOpen: (tab: number) => boolean;
    /** Why a command that is not registered cannot run, as its package being off, as commands.run says it. */
    off?: (id: string) => { code: string; message: string } | undefined;
    now?: () => number;
  }) {
    this.#tabOpen = options.tabOpen;
    this.#off = options.off ?? (() => undefined);
    this.#commands = options.commands;
    this.#allowed = options.allowed;
    this.#log = options.log;
    this.#now = options.now ?? Date.now;
  }

  /** Which start of cadflow this is: run ids begin with it. */
  get started(): string {
    return this.#start;
  }

  start(asked: { id: string; args?: JsonObject; tab?: number; requestId?: string; start?: string }, caller: Caller): { run: RunInfo; joined: boolean } {
    this.#prune();
    const { id, args, tab, requestId } = asked;
    if (asked.start !== undefined && asked.start !== this.#start)
      throw new OperationError(
        'restarted',
        'cadflow has started again since the start you named. What an earlier request did is not known: check before asking again.',
      );
    const owner = caller.program ?? '';
    const requests = this.#requests.get(owner) ?? new Map<string, Request>();
    const digest = createHash('sha256')
      .update(JSON.stringify(canonical({ id, args: args ?? {}, tab: tab ?? null })))
      .digest('hex');
    // A request asked again answers the run it started before anything about the command now: its
    // package may be off, or its tab closed, and it still ran.
    const earlier = requestId === undefined ? undefined : requests.get(requestId);
    if (earlier) {
      if (earlier.digest !== digest) throw new OperationError('request-conflict', `You used ${requestId} for a different command, arguments or tab.`);
      const run = this.#runs.get(earlier.run);
      if (!run)
        throw new OperationError(
          'request-expired',
          `cadflow no longer keeps the run ${requestId} started. What it did is not known: check before asking again with a new requestId.`,
        );
      this.#readable(run, caller);
      return { run: this.#copy(run), joined: true };
    }
    if (!this.#commands.has(id)) throw this.#missing(id);
    const access = this.#commands.access(id);
    if (!allows(caller.access, access)) throw new OperationError('not-allowed', `${id} needs ${access} access.`);
    if (caller.via === 'outside' && this.#commands.forPerson(id))
      throw new OperationError('not-allowed', `Only the person can run ${id}, from a key or the palette.`);
    if (tab !== undefined && !this.#commands.inTab(id)) throw new OperationError('not-in-tab', `${id} does not run in a tab, so it cannot be given one.`);
    if (tab !== undefined && !this.#tabOpen(tab)) throw new OperationError('tab-not-found', 'No open tab has that id.');
    const active = this.#inFlight.get(owner) ?? 0;
    if (active >= runLimits.running) throw new OperationError('too-many-runs', `You have ${active} runs starting or running. Wait for one to finish.`);

    let finish = () => {};
    const done = new Promise<void>((resolve) => (finish = resolve));
    const run: Run = {
      info: {
        // Random, so its id says nothing of how many runs others asked for.
        id: `${this.#start}-${randomBytes(6).toString('hex')}`,
        command: id,
        ...(args ? { args } : {}),
        ...(tab === undefined ? {} : { tab }),
        ...(requestId === undefined ? {} : { requestId }),
        status: 'starting',
        started: new Date(this.#now()).toISOString(),
      },
      owner,
      access,
      done,
      finish,
    };
    this.#runs.set(run.info.id, run);
    if (requestId !== undefined) {
      requests.set(requestId, { digest, run: run.info.id });
      this.#requests.set(owner, requests);
      this.#forgetRequests(owner);
    }

    // The command's own code starts only if the run was not canceled meanwhile, and only while its
    // owner still holds the access it needs: unpaired or lowered, nothing runs. A handler in its
    // chain may catch the refusal and answer, and the run still says it never started.
    let refused: OperationError | undefined;
    const starting = () => {
      if (run.info.status === 'canceled') throw new OperationError('canceled', 'The run was canceled before its command started.');
      if (!this.#allowed(owner, access))
        throw (refused = new OperationError('not-allowed', `The program no longer has ${access} access, so ${id} did not start.`));
      run.info.status = 'running';
    };
    this.#inFlight.set(owner, active + 1);
    this.#commands
      .run(id, { ...(args ? { args } : {}), ...(tab === undefined ? {} : { tab }), source: caller.via === 'shell' ? 'shell' : 'outside', starting })
      .then(
        ({ value, stoppedBy }) =>
          this.#end(
            run,
            refused && !stoppedBy
              ? { status: 'failed', error: this.#failure(refused, id) }
              : stoppedBy
                ? { status: 'stopped', stoppedBy, ...(value === undefined ? {} : { result: value as never }) }
                : { status: 'done', ...(value === undefined ? {} : { result: value as never }) },
          ),
        (error: unknown) => this.#end(run, { status: 'failed', error: this.#failure(refused ?? error, id) }),
      )
      .finally(() => {
        const left = (this.#inFlight.get(owner) ?? 1) - 1;
        if (left === 0) this.#inFlight.delete(owner);
        else this.#inFlight.set(owner, left);
      });
    return { run: this.#copy(run), joined: false };
  }

  async get(id: string, caller: Caller, wait = false): Promise<RunInfo> {
    const run = this.#mine(id, caller);
    if (wait && !terminal.has(run.info.status)) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([run.done, new Promise<void>((resolve) => (timer = setTimeout(resolve, runLimits.waitSeconds * 1000)))]);
      clearTimeout(timer);
      // The run it waited on, though newer ones may have pushed it out meanwhile; its owner may have
      // lost the access to read it.
      this.#readable(run, caller);
    }
    return this.#copy(run);
  }

  list(caller: Caller): Omit<RunInfo, 'args' | 'result'>[] {
    this.#prune();
    const owner = caller.program ?? '';
    return [...this.#runs.values()]
      .filter((r) => r.owner === owner && allows(caller.access, r.access) && this.#allowed(owner, r.access))
      .reverse()
      .map((r) => {
        const { args: _args, result: _result, ...rest } = this.#copy(r);
        return rest;
      });
  }

  cancel(id: string, caller: Caller): { run: RunInfo; canceled: boolean } {
    const run = this.#mine(id, caller);
    if (run.info.status === 'starting') {
      this.#end(run, { status: 'canceled' });
      return { run: this.#copy(run), canceled: true };
    }
    if (run.info.status === 'running') run.info.cancelRequested = true;
    return { run: this.#copy(run), canceled: false };
  }

  #mine(id: string, caller: Caller): Run {
    this.#prune();
    const run = this.#runs.get(id);
    if (!run || run.owner !== (caller.program ?? '')) {
      const before = !id.startsWith(`${this.#start}-`) && /^[0-9a-f]{8}-[0-9a-f]{12}$/.test(id);
      throw new OperationError(
        'run-not-found',
        before
          ? 'That run is from before cadflow started again. What it did is not known: check before asking again.'
          : `You have no run ${id}. A finished run is kept only for a while.`,
      );
    }
    this.#readable(run, caller);
    return run;
  }

  // Reading a run needs the access its command needed, as the caller holds it and as its owner still does.
  #readable(run: Run, caller: Caller): void {
    if (!allows(caller.access, run.access) || !this.#allowed(run.owner, run.access))
      throw new OperationError('not-allowed', `The run needs ${run.access} access.`);
  }

  // The first outcome counts: a run canceled while its chain ran stays canceled whatever the chain does next.
  #end(run: Run, outcome: Pick<RunInfo, 'status' | 'result' | 'stoppedBy' | 'error'>): void {
    if (terminal.has(run.info.status)) return;
    Object.assign(run.info, outcome);
    run.finishedAt = this.#now();
    run.info.finished = new Date(run.finishedAt).toISOString();
    run.finish();
    this.#prune();
  }

  // As commands.run answers it: its documented errors as they are, a command's own error as failed,
  // and a bug in cadflow as internal, without detail.
  #failure(thrown: unknown, id: string): NonNullable<RunInfo['error']> {
    // A command gone while its chain ran, as when its package was turned off, says why as commands.run does.
    const error = thrown instanceof OperationError && thrown.code === 'command-not-found' ? this.#missing(id) : thrown;
    if (!(error instanceof OperationError)) {
      this.#log(`The run of ${id} failed: ${String(error)}`);
      return { code: 'internal', message: `${id} failed inside cadflow.` };
    }
    const code = error.code in commandsRun.errors || error.code === 'invalid-args' ? error.code : 'failed';
    return { code, message: error.message, ...(error.fields ? { fields: [...error.fields] } : {}) };
  }

  #missing(id: string): OperationError {
    const off = this.#off(id);
    return off?.code === 'package-off'
      ? new OperationError('package-off', off.message)
      : new OperationError('command-not-found', `There is no command named ${id}.`);
  }

  #copy(run: Run): RunInfo {
    return structuredClone(run.info);
  }

  // Each owner keeps the runs that finished last, for a while: a long run is newest when it ends.
  #prune(): void {
    const oldest = this.#now() - runLimits.keptMinutes * 60_000;
    const kept = new Map<string, number>();
    const finished = [...this.#runs.values()]
      .filter((run) => run.finishedAt !== undefined)
      .sort((a, b) => a.finishedAt! - b.finishedAt!)
      .reverse();
    for (const run of finished) {
      const count = (kept.get(run.owner) ?? 0) + 1;
      kept.set(run.owner, count);
      if (count > runLimits.kept || run.finishedAt! < oldest) this.#runs.delete(run.info.id);
    }
  }

  // An owner's oldest request ids are forgotten first, but never one whose run is still going.
  #forgetRequests(owner: string): void {
    const requests = this.#requests.get(owner);
    if (!requests) return;
    for (const [key, request] of requests) {
      if (requests.size <= runLimits.requestIds) break;
      const run = this.#runs.get(request.run);
      if (!run || terminal.has(run.info.status)) requests.delete(key);
    }
  }
}
