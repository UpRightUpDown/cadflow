import { readFile, stat, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { hostMessage, largestHostFile, type HostPackage, type MainToHost } from '@cadflow/contracts/host';
import type { Frame, JsonObject, PackageRequest } from '@cadflow/contracts/page';
import type { PackageLogEntry } from '@cadflow/contracts/package-dev';
import { hostCallErrors, type Manifest } from '@cadflow/contracts/package';
import { checkedAnswer, type FunctionAnswer } from './functions.ts';
import { failureLine, isFault, loggedError, type Located, type PackageLog } from './package-log.ts';
import { bytesOf, programPathsOf } from './package-hosts.ts';
import { failureOf, OperationError } from './operations.ts';
import { keptCommandCodes } from './commands.ts';

type Level = 'info' | 'warn' | 'error';

/** An answer from a host, with the places in its file where its code threw, when it did. */
type HostAnswer = FunctionAnswer | { error: { code: string; message: string; frames?: Frame[] } };

// The errors a host gives for itself, which reach a caller as they are.
const hostErrors = [...Object.keys(hostCallErrors), 'package-off', 'no-handler'];

/** One host's process, as the main process reaches it: Electron run as Node, or a test's own. */
export interface HostProcess {
  readonly pid: number | undefined;
  post(message: MainToHost): void;
  onMessage(listener: (message: unknown) => void): void;
  onExit(listener: () => void): void;
  kill(): void;
}

/** A package whose host can run, as the runtime gives it. */
export interface HostSpec extends Omit<HostPackage, 'programPaths'> {
  /** Counts up each time the package is read again, so a host of older code stops. */
  revision: number;
}

/** What a host asks the person to pick, for its package. */
export interface PickRequest {
  /** The package's name, which the dialog shows. */
  package: string;
  /** Whether to ask where to save, in place of which file to open. */
  save: boolean;
  title: string;
  filters: { name: string; extensions: string[] }[];
}

/** A progress note a host's code shows, for every tab and the command that cancels it. */
export interface HostTask {
  /** The package's id and the note's number: `acme/2`. */
  id: string;
  package: string;
  text: string;
  /** How much is done, from 0 to 1, when the host's code says. */
  done?: number;
  /** Whether it has a Cancel. */
  cancelable: boolean;
}

/** What a package's host is doing, as packages.list shows it. */
interface HostState {
  state: 'stopped' | 'starting' | 'running' | 'off';
  pid?: number;
  /** Why it is off. */
  problem?: string;
}

interface Running {
  spec: HostSpec;
  process: HostProcess;
  started: Promise<void>;
  /** Settles `started`: once the host says so, or once it stops first. */
  settle: { resolve: () => void; reject: (error: Error) => void };
  ready: boolean;
  calls: Map<number, (answer: HostAnswer) => void>;
  /** When cadflow started it, so its start can be timed. */
  begun: number;
  idle: NodeJS.Timeout | undefined;
  lastPong: number;
  /** The memory its process used at its last pong, in bytes. */
  memory: number | undefined;
  /** Why cadflow stopped it, or null while it should run. */
  stopping: string | null;
  /** What went wrong, when cadflow stopped it for a fault: it stopped answering, or used too much memory. */
  fault: string | null;
  /** The files the person picked for it, by the number it was given; `save` when picked to save. */
  picked: Map<number, { path: string; save: boolean }>;
  /** Aborted once it has stopped, for work the main process still does for it. */
  gone: AbortController;
  /** Whether its dialog shows, so it cannot stack another. */
  picking: boolean;
  /** Its progress notes, by number, with when each began among every host's notes. */
  tasks: Map<number, Omit<HostTask, 'id' | 'package'> & { order: number }>;
  /** The highest note number it has shown: an update to a lower one that is gone comes too late. */
  lastTask: number;
}

interface Kept {
  /** Its revision and grants, so a change to either starts it afresh with its count cleared. */
  key: string;
  /** How many times it stopped by itself since it was last idle. */
  faults: number;
  off: string | null;
}

/** The limits a host lives within. Tests use shorter times. */
export interface HostLimits {
  /** How long a host waits with nothing to do before it stops. */
  idle: number;
  /** How often cadflow asks each running host whether it still answers, and checks its memory. */
  checkEvery: number;
  /** How long a host may go without answering before cadflow stops it as hung. */
  hungAfter: number;
  /** The most memory a host's process may use, in bytes. */
  memory: number;
}

export const hostLimits: HostLimits = { idle: 5 * 60_000, checkEvery: 5000, hungAfter: 30_000, memory: 512 * 1024 * 1024 };

// Work on a picked file, whose failures name only the file: its folder stays with the main process.
async function named<T>(path: string, doing: 'read' | 'write', work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof OperationError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    const name = basename(path);
    if (code === 'ENOENT') throw new OperationError('file-not-found', `There is no ${name}.`, { cause: error });
    if (code === 'EACCES' || code === 'EPERM' || code === 'EISDIR')
      throw new OperationError('not-allowed', `The system does not let cadflow ${doing} ${name}.`, { cause: error });
    throw new OperationError('failed', `${name} could not be ${doing === 'read' ? 'read' : 'written'}${code ? ` (${code})` : ''}.`, { cause: error });
  }
}

const keyOf = (spec: HostSpec) => `${spec.revision}\0${JSON.stringify(spec.grants)}`;

/**
 * The hosts of packages: one process per package, started when
 * something first needs it and stopped when it has been idle a while, when its package is turned
 * off or changes, or when what it was granted changes. A host that stops by itself, hangs or uses
 * too much memory fails what it was doing with host-stopped and is started again when next needed;
 * a second time before it was idle leaves it off with host-off.
 */
export class Hosts {
  readonly #spawn: (spec: HostSpec) => HostProcess;
  readonly #log: (level: Level, source: string, message: string) => void;
  readonly #say: (text: string, tone: 'info' | 'warning') => void;
  readonly #onChange: () => void;
  readonly #callOut: (from: string, id: string, args: JsonObject) => Promise<FunctionAnswer>;
  readonly #runFor: (from: string, command: string, args: JsonObject, tab: number | undefined) => Promise<FunctionAnswer>;
  readonly #limits: HostLimits;
  readonly #pick: ((request: PickRequest) => Promise<string | null>) | undefined;
  readonly #onTasks: () => void;
  readonly #notify: (from: string, text: string) => void;
  readonly #serve: (from: string, request: PackageRequest, stopped: AbortSignal) => Promise<FunctionAnswer>;
  readonly #packageLog: PackageLog;
  readonly #locate: (pkg: string, frames: Frame[]) => Located[];
  #specs = new Map<string, HostSpec>();
  #running = new Map<string, Running>();
  #kept = new Map<string, Kept>();
  #nextCall = 1;
  // Never reused, so a number a host kept from before it stopped reaches no file picked since.
  #nextPicked = 1;
  #nextTaskOrder = 1;
  #checks: NodeJS.Timeout | undefined;

  constructor(options: {
    spawn: (spec: HostSpec) => HostProcess;
    log: (level: Level, source: string, message: string) => void;
    say: (text: string, tone: 'info' | 'warning') => void;
    /** Where each host's start, the functions it answers, the commands it runs and what it calls are logged for its developer. */
    packageLog: PackageLog;
    /** Places in a package's host file, in the developer's own source where its source map says. */
    locate: (pkg: string, frames: Frame[]) => Located[];
    onChange: () => void;
    /** Runs a function a host's code called, as its package: checked and routed by the runtime. */
    callOut: (from: string, id: string, args: JsonObject) => Promise<FunctionAnswer>;
    /** Runs another package's command a host's code asked for, as its package, in the tab named or the active tab. */
    runFor: (from: string, command: string, args: JsonObject, tab: number | undefined) => Promise<FunctionAnswer>;
    /** A package's notice. */
    notify: (from: string, text: string) => void;
    /** What a host's code asks of cadflow itself, as its package. `stopped` aborts once the host that asked has stopped. */
    serve: (from: string, request: PackageRequest, stopped: AbortSignal) => Promise<FunctionAnswer>;
    limits?: Partial<HostLimits>;
    /** Hears that a progress note changed. `onChange` hears only when one begins or goes. */
    onTasks?: () => void;
    /** Shows the dialog a host asked for and answers the path the person picked, or null. Without it, no host can pick. */
    pick?: (request: PickRequest) => Promise<string | null>;
  }) {
    this.#notify = options.notify;
    this.#packageLog = options.packageLog;
    this.#locate = options.locate;
    this.#serve = options.serve;
    this.#spawn = options.spawn;
    this.#log = options.log;
    this.#say = options.say;
    this.#onChange = options.onChange;
    this.#callOut = options.callOut;
    this.#runFor = options.runFor;
    this.#limits = { ...hostLimits, ...options.limits };
    this.#pick = options.pick;
    this.#onTasks = options.onTasks ?? (() => {});
  }

  /**
   * The packages whose hosts can run now. A host whose package went, changed, or was granted
   * something else stops; one whose settings changed hears them.
   */
  sync(specs: readonly HostSpec[]): void {
    this.#specs = new Map(specs.map((spec) => [spec.id, spec]));
    for (const [id, kept] of this.#kept) {
      const spec = this.#specs.get(id);
      if (!spec || keyOf(spec) !== kept.key) this.#kept.delete(id);
    }
    for (const [id, running] of this.#running) {
      const spec = this.#specs.get(id);
      if (!spec) this.#stop(running, 'its package stopped running');
      else if (keyOf(spec) !== keyOf(running.spec)) this.#stop(running, 'its package changed');
      else if (JSON.stringify(spec.settings) !== JSON.stringify(running.spec.settings)) {
        running.spec = spec;
        running.process.post({ type: 'settings', values: spec.settings });
      }
    }
  }

  /** Whether a package's host can be used now: its package runs and its host is not left off. */
  usable(id: string): boolean {
    return this.#specs.has(id) && !this.#keptOf(id).off;
  }

  state(id: string): HostState | undefined {
    if (!this.#specs.has(id)) return undefined;
    const running = this.#running.get(id);
    const off = this.#keptOf(id).off;
    if (off) return { state: 'off', problem: off };
    if (!running || running.stopping) return { state: 'stopped' };
    return { state: running.ready ? 'running' : 'starting', ...(running.process.pid === undefined ? {} : { pid: running.process.pid }) };
  }

  /**
   * Calls one of a package's host functions, starting its host if it is not running. Who may call it
   * and with what is the caller's to check; its answer is checked here against `declared`, so the
   * package log and the caller cannot disagree.
   */
  async call(id: string, declared: Manifest['functions'][number], args: JsonObject, caller: string): Promise<FunctionAnswer> {
    const { answer: raw, ms } = await this.#ask(id, (call) => ({ type: 'call', call, function: declared.id, args, caller }));
    const answer = checkedAnswer(declared, this.#specs.get(id)?.name ?? id, raw, hostErrors);
    this.#logAnswer(id, 'function', declared.id, ms, answer, raw, args);
    return answer;
  }

  /** Runs one of a package's commands in the app place in its host. */
  async run(id: string, command: string, args: JsonObject, from?: string): Promise<unknown> {
    const { answer, ms } = await this.#ask(id, (call) => ({ type: 'run', call, command, args, ...(from === undefined ? {} : { from }) }));
    this.#logAnswer(id, 'command', command, ms, answer, answer, args);
    // Named for its package, as a tab's command failure is: the same text as the log's notice, so the
    // shell shows one notice, not a second that drops the name.
    if ('error' in answer)
      throw new OperationError(
        keptCommandCodes.includes(answer.error.code) ? answer.error.code : 'failed',
        `${this.#specs.get(id)?.name ?? id}: ${answer.error.message}`,
      );
    return answer.value;
  }

  // A function the host answered or a command it ran, as the package log keeps it: `answer` as the
  // caller got it, at the places where `raw` says its code threw. A call that never reached the host
  // has no time, and no entry, as in a tab.
  #logAnswer(id: string, kind: 'function' | 'command', name: string, ms: number | undefined, answer: FunctionAnswer, raw: HostAnswer, args: JsonObject): void {
    if (ms === undefined) return;
    const frames = 'error' in raw ? (raw.error as { frames?: Frame[] }).frames : undefined;
    this.#logEntry({
      package: id,
      kind,
      name,
      ms,
      ...('error' in answer ? { error: loggedError(answer.error, this.#locate(id, frames ?? [])), values: args } : {}),
    });
  }

  #logEntry(entry: Omit<PackageLogEntry, 'seq' | 'time'>): PackageLogEntry {
    const logged = this.#packageLog.add(entry);
    if (isFault(logged)) {
      this.#log('error', entry.package, failureLine(logged));
      this.#say(`${this.#specs.get(entry.package)?.name ?? entry.package}: ${logged.error!.message}`, 'warning');
    }
    return logged;
  }

  /** The progress notes of every running host, oldest first. */
  tasks(): HostTask[] {
    return [...this.#running.values()]
      .flatMap((running) =>
        running.stopping
          ? []
          : [...running.tasks].map(([n, { order, ...task }]) => ({ order, id: `${running.spec.id}/${n}`, package: running.spec.id, ...task })),
      )
      .toSorted((a, b) => a.order - b.order)
      .map(({ order: _order, ...task }) => task);
  }

  /**
   * Cancels a progress note that has a Cancel, the newest unless named: its host's code hears it
   * and the note goes. Answers whether there was one.
   */
  cancel(id?: string): boolean {
    const task = id === undefined ? this.tasks().findLast((t) => t.cancelable) : this.tasks().find((t) => t.id === id && t.cancelable);
    const running = task && this.#running.get(task.package);
    if (!task || !running) return false;
    const n = Number(task.id.slice(task.package.length + 1));
    running.tasks.delete(n);
    running.process.post({ type: 'cancel', task: n });
    this.#idleIfQuiet(running);
    this.#onTasks();
    this.#onChange();
    return true;
  }

  /** Stops every host, as cadflow closes. */
  stopAll(): void {
    for (const running of this.#running.values()) this.#stop(running, 'cadflow is closing');
  }

  // What the host answered, and how long it took once the host had it: no time when it never did.
  async #ask(id: string, message: (call: number) => MainToHost): Promise<{ answer: HostAnswer; ms?: number }> {
    const spec = this.#specs.get(id);
    if (!spec) return { answer: { error: { code: 'package-off', message: `${id} is not running, so its host cannot be used.` } } };
    const off = this.#keptOf(id).off;
    if (off) return { answer: { error: { code: 'host-off', message: off } } };
    let running: Running;
    try {
      running = this.#ensure(spec);
    } catch (error) {
      return {
        answer: { error: { code: 'failed', message: `${spec.name}'s host could not start: ${error instanceof Error ? error.message : String(error)}` } },
      };
    }
    const call = this.#nextCall++;
    clearTimeout(running.idle);
    const answer = new Promise<HostAnswer>((resolve) => running.calls.set(call, resolve));
    try {
      await running.started;
    } catch (error) {
      running.calls.delete(call);
      return { answer: { error: failureOf(error, `${spec.name}'s host`) } };
    }
    // It may have stopped while it started.
    if (!running.calls.has(call)) return { answer: await answer };
    const posted = performance.now();
    running.process.post(message(call));
    const got = await answer;
    return { answer: got, ms: Math.round((performance.now() - posted) * 100) / 100 };
  }

  #keptOf(id: string): Kept {
    let kept = this.#kept.get(id);
    const spec = this.#specs.get(id);
    if (!kept) {
      kept = { key: spec ? keyOf(spec) : '', faults: 0, off: null };
      this.#kept.set(id, kept);
    }
    return kept;
  }

  #ensure(spec: HostSpec): Running {
    const existing = this.#running.get(spec.id);
    if (existing && !existing.stopping) return existing;
    const process = this.#spawn(spec);
    let settle!: { resolve: () => void; reject: (error: Error) => void };
    const started = new Promise<void>((resolve, reject) => (settle = { resolve, reject }));
    // A call that waits on it handles a failed start; nothing else needs to.
    started.catch(() => {});
    const running: Running = {
      spec,
      process,
      started,
      settle,
      ready: false,
      calls: new Map(),
      begun: performance.now(),
      idle: undefined,
      lastPong: Date.now(),
      memory: undefined,
      stopping: null,
      fault: null,
      picked: new Map(),
      gone: new AbortController(),
      picking: false,
      tasks: new Map(),
      lastTask: 0,
    };
    this.#running.set(spec.id, running);
    process.onMessage((raw) => this.#receive(running, raw));
    process.onExit(() => this.#exited(running));
    process.post({
      type: 'start',
      package: {
        id: spec.id,
        name: spec.name,
        code: spec.code,
        file: spec.file,
        settings: spec.settings,
        secrets: spec.secrets,
        functions: spec.functions,
        commands: spec.commands,
        programPaths: programPathsOf(spec.grants),
        grants: spec.grants,
      },
    });
    this.#log('info', spec.id, 'Its host started.');
    this.#watch();
    this.#onChange();
    return running;
  }

  // A host's messages are checked here: it runs a package's code.
  #receive(running: Running, raw: unknown): void {
    const parsed = hostMessage.safeParse(raw);
    if (!parsed.success || this.#running.get(running.spec.id) !== running) return;
    const message = parsed.data;
    const { id, name, file } = running.spec;
    switch (message.type) {
      case 'started':
        running.ready = true;
        this.#logEntry({ package: id, kind: 'started', name: 'host', ms: Math.round(performance.now() - running.begun) });
        running.settle.resolve();
        this.#idleIfQuiet(running);
        this.#onChange();
        return;
      case 'failed': {
        const entry = this.#logEntry({
          package: id,
          kind: 'started',
          name: 'host',
          error: loggedError({ message: message.message }, this.#locate(id, message.frames ?? [])),
        });
        const why = `Its host code stopped as it started: ${message.message} (${entry.error?.at ?? file}). It stays off until the package changes or is turned off and on.`;
        this.#keptOf(id).off = why;
        this.#log('error', id, failureLine(entry));
        this.#say(`The host code of ${name} stopped as it started: ${message.message}`, 'warning');
        running.settle.reject(new OperationError('host-off', why));
        this.#stop(running, 'its code failed as it started');
        return;
      }
      case 'result':
      case 'error': {
        const pending = running.calls.get(message.call);
        if (!pending) return;
        running.calls.delete(message.call);
        pending(
          message.type === 'result'
            ? { value: message.value }
            : { error: { code: message.code, message: message.message, ...(message.frames ? { frames: message.frames } : {}) } },
        );
        this.#idleIfQuiet(running);
        return;
      }
      case 'pong':
        running.lastPong = Date.now();
        running.memory = message.memory;
        return;
      case 'log':
        return this.#log(message.level, id, message.message);
      case 'notice': {
        return this.#notify(id, message.text);
      }
      case 'progress': {
        const shown = running.tasks.get(message.task);
        if (!shown && message.task <= running.lastTask) return;
        clearTimeout(running.idle);
        running.lastTask = Math.max(running.lastTask, message.task);
        running.tasks.set(message.task, {
          text: message.text,
          ...(message.done === undefined ? {} : { done: message.done }),
          cancelable: message.cancelable,
          order: shown?.order ?? this.#nextTaskOrder++,
        });
        this.#onTasks();
        // Only a note that begins changes what can be canceled.
        if (!shown) this.#onChange();
        return;
      }
      case 'progressEnd':
        if (!running.tasks.delete(message.task)) return;
        this.#idleIfQuiet(running);
        this.#onTasks();
        return this.#onChange();
      case 'call':
        return this.#answer(running, message.call, async () => {
          const begun = performance.now();
          const answer = await this.#callOut(id, message.function, message.args);
          this.#logEntry({
            package: id,
            kind: 'call',
            name: message.function,
            ms: Math.round((performance.now() - begun) * 100) / 100,
            ...('error' in answer ? { error: { code: answer.error.code, message: answer.error.message } } : {}),
          });
          return answer;
        });
      case 'command':
        return this.#answer(running, message.call, async () => {
          const begun = performance.now();
          const answer = await this.#runFor(id, message.command, message.args, message.tab);
          this.#logEntry({
            package: id,
            kind: 'call',
            name: message.command,
            ms: Math.round((performance.now() - begun) * 100) / 100,
            ...('error' in answer ? { error: { code: answer.error.code, message: answer.error.message } } : {}),
          });
          return answer;
        });
      case 'service':
        return this.#answer(running, message.call, () => this.#serve(id, message.request, running.gone.signal));
      case 'pick':
        return this.#answer(running, message.call, () => this.#picked(running, message));
      case 'readPicked':
        return this.#answer(running, message.call, async () => {
          const path = this.#pickedFile(running, message.picked).path;
          return await named(path, 'read', async () => {
            const info = await stat(path);
            // A pipe or device would hold the read open in the main process, beyond the host's life.
            if (!info.isFile()) throw new OperationError('not-allowed', 'The picked item is not a file, so it cannot be read.');
            if (info.size > largestHostFile) throw new OperationError('too-large', 'The file is larger than 50 MB.');
            return { value: await readFile(path, message.as) };
          });
        });
      case 'writePicked':
        return this.#answer(running, message.call, async () => {
          const file = this.#pickedFile(running, message.picked);
          if (!file.save)
            throw new OperationError('not-allowed', 'The person picked that file to open, so it can only be read. Pick it with { save: true } to change it.');
          // Checked again here: the host process is not trusted to have held to the limit.
          const bytes = bytesOf(message.text, message.as);
          if (bytes.length > largestHostFile) throw new OperationError('too-large', 'The file would be larger than 50 MB.');
          return await named(file.path, 'write', async () => {
            const info = await stat(file.path).catch(() => null);
            if (info && !info.isFile()) throw new OperationError('not-allowed', 'The picked item is not a file, so it cannot be written.');
            await writeFile(file.path, bytes);
            return { value: null };
          });
        });
    }
  }

  // Answers what the host's code asked the main process for. Counted as work meanwhile, so the host
  // does not stop while it waits.
  #answer(running: Running, call: number, work: () => Promise<FunctionAnswer>): void {
    clearTimeout(running.idle);
    const placeholder = -call;
    running.calls.set(placeholder, () => {});
    void work()
      .catch((error: unknown): FunctionAnswer => ({ error: failureOf(error, `${running.spec.name}'s request`) }))
      .then((answer) => {
        running.calls.delete(placeholder);
        if (this.#running.get(running.spec.id) !== running || running.stopping) return;
        running.process.post({ type: 'answer', call, ...('error' in answer ? { error: answer.error } : { value: answer.value }) });
        this.#idleIfQuiet(running);
      });
  }

  async #picked(running: Running, asked: { save: boolean; title: string; filters: PickRequest['filters'] }): Promise<FunctionAnswer> {
    if (!this.#pick) throw new OperationError('not-available', 'cadflow cannot show a dialog here.');
    if (running.picking) throw new OperationError('busy', 'A dialog of this package already shows.');
    running.picking = true;
    try {
      const path = await this.#pick({ package: running.spec.name, save: asked.save, title: asked.title, filters: asked.filters });
      if (path === null) return { value: null };
      const picked = this.#nextPicked++;
      running.picked.set(picked, { path, save: asked.save });
      return { value: { picked, name: basename(path) } };
    } finally {
      running.picking = false;
    }
  }

  #pickedFile(running: Running, picked: number): { path: string; save: boolean } {
    const file = running.picked.get(picked);
    if (!file) throw new OperationError('file-not-found', 'No file was picked with that, or its host stopped since. Ask the person to pick it again.');
    return file;
  }

  // With nothing to do, a host stops after a while; it uses no processor time meanwhile.
  #idleIfQuiet(running: Running): void {
    clearTimeout(running.idle);
    // A note that shows is work too: the host's code is still at it.
    if (running.calls.size > 0 || running.tasks.size > 0 || running.stopping) return;
    running.idle = setTimeout(() => {
      if (running.calls.size === 0 && running.tasks.size === 0) this.#stop(running, 'it had nothing to do');
    }, this.#limits.idle);
    running.idle.unref?.();
  }

  #stop(running: Running, why: string): void {
    if (running.stopping) return;
    running.stopping = why;
    clearTimeout(running.idle);
    this.#log('info', running.spec.id, `Its host stopped: ${why}.`);
    // A host that stopped because it was idle has shown it works: its count starts again.
    if (why === 'it had nothing to do') this.#keptOf(running.spec.id).faults = 0;
    const message = `The host of ${running.spec.name} stopped before it answered: ${why}.`;
    // A call that waits for the host to start gets its answer too.
    running.settle.reject(new OperationError('host-stopped', message));
    this.#failCalls(running, 'host-stopped', message);
    running.process.kill();
    if (this.#running.get(running.spec.id) === running) this.#running.delete(running.spec.id);
    this.#watch();
    if (running.tasks.size > 0) this.#onTasks();
    this.#onChange();
  }

  #failCalls(running: Running, code: string, message: string): void {
    running.gone.abort();
    for (const resolve of running.calls.values()) resolve({ error: { code, message } });
    running.calls.clear();
  }

  // The process ended. Unless cadflow stopped it, that is a fault: what it was doing fails, the
  // person hears once, and the next call starts it again, or a second fault leaves it off.
  #exited(running: Running): void {
    if (this.#running.get(running.spec.id) === running) this.#running.delete(running.spec.id);
    this.#watch();
    if (running.tasks.size > 0) this.#onTasks();
    if (running.stopping && !running.fault) return this.#onChange();
    const { id, name } = running.spec;
    const why = running.fault ?? 'quit unexpectedly';
    running.stopping ??= why;
    clearTimeout(running.idle);
    const message = `The host of ${name} stopped before it answered: it ${why}.`;
    running.settle.reject(new OperationError('host-stopped', message));
    this.#failCalls(running, 'host-stopped', message);
    // A fault of a host of code that changed since counts for nothing.
    if (this.#specs.get(id) && keyOf(this.#specs.get(id)!) === keyOf(running.spec)) {
      const kept = this.#keptOf(id);
      kept.faults += 1;
      if (kept.faults >= 2) {
        kept.off = `Its host stopped twice, the last time because it ${why}, so cadflow left it off. Turn ${name} off and on to try again.`;
        this.#say(`The host of ${name} ${why} again, so cadflow left it off.`, 'warning');
      } else {
        this.#say(`The host of ${name} ${why}. It starts again when next needed.`, 'warning');
      }
    }
    this.#log('warn', id, `Its host ${why}.`);
    this.#onChange();
  }

  // While any host runs, each is asked every few seconds whether it still answers, and its memory is
  // read. Nothing runs while no host does.
  #watch(): void {
    const any = [...this.#running.values()].some((running) => !running.stopping);
    if (!any) {
      clearInterval(this.#checks);
      this.#checks = undefined;
      return;
    }
    if (this.#checks) return;
    this.#checks = setInterval(() => this.#check(), this.#limits.checkEvery);
    this.#checks.unref?.();
  }

  #check(): void {
    const now = Date.now();
    for (const running of this.#running.values()) {
      if (running.stopping) continue;
      const used = running.memory;
      if (used !== undefined && used > this.#limits.memory) {
        this.#fault(running, `used more than ${Math.round(this.#limits.memory / 1024 / 1024)} MB of memory`);
      } else if (now - running.lastPong > this.#limits.hungAfter) {
        this.#fault(running, `stopped answering for ${Math.round(this.#limits.hungAfter / 1000)} seconds`);
      } else {
        running.process.post({ type: 'ping' });
      }
    }
  }

  // cadflow stops a host for a fault; the exit that follows counts it.
  #fault(running: Running, why: string): void {
    running.fault = why;
    running.stopping = why;
    clearTimeout(running.idle);
    running.process.kill();
  }
}
