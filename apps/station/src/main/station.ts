import { watch, type FSWatcher } from 'node:fs';
import { CadflowError, Connection, pair, readPort } from '@cadflow/client/client';
import { portFileName } from '@cadflow/contracts/control';
import { eventsRead, type OutsideEventName } from '@cadflow/contracts/events';
import type { Access } from '@cadflow/contracts/operation';
import { tabsList } from '@cadflow/contracts/operations';
import { runsCancel, runsGet, runsStart, type RunInfo } from '@cadflow/contracts/runs';
import { commandsDescribe, commandsList, type CommandDescription } from '@cadflow/contracts/shell';
import type { Json, RunView, StationRequest, StationState, Target, Tool } from '../shared/state.ts';

// The events after which the tabs, or the chosen target's tools, may be different.
const watched: OutsideEventName[] = [
  'tab.opened',
  'tab.closed',
  'tab.switched',
  'tab.navigated',
  'package.changed',
  'place.changed',
  'document.opened',
  'document.closed',
];

const going = (status: RunView['status']) => status === 'starting' || status === 'running';

/**
 * The inspection station's side of cadflow: it pairs when the person asks, for one connection
 * only, follows cadflow's tabs and tools, and runs a tool in the target the person chose. Its token
 * lives here, in memory, for one connection; when contact ends it is gone, and the person pairs again.
 */
export class Station {
  readonly #folder: string;
  readonly #name: string;
  readonly #listeners = new Set<(state: StationState) => void>();
  readonly #watcher: FSWatcher;
  #connection: Connection | null = null;
  #state: StationState;
  // Counts each choice of target, so an answer for a target the person has since left is dropped.
  #chosen = 0;
  // What commands.describe said of each package command; read again when packages change.
  #described = new Map<string, CommandDescription>();
  #runId: string | null = null;
  // Why the station let go of its connection itself, to say when the close comes.
  #why: string | null = null;
  // The run on show, so answers about one the person has since replaced are dropped.
  #current: object | null = null;

  constructor(folder: string, options: { name?: string } = {}) {
    this.#folder = folder;
    this.#name = options.name ?? 'Inspection station';
    this.#state = {
      folder,
      contact: { kind: this.#ready() },
      note: null,
      tabs: null,
      target: null,
      targetNote: null,
      choice: 0,
      tools: null,
      tool: null,
      run: null,
    };
    // cadflow writes port.json once it listens and removes it when it closes, so the station knows
    // whether to offer pairing without asking anything of a port.
    this.#watcher = watch(folder, (_event, name) => {
      if (name === null || name === portFileName) this.#portChanged();
    });
  }

  get state(): StationState {
    return this.#state;
  }

  subscribe(listener: (state: StationState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async request(request: StationRequest): Promise<void> {
    switch (request.type) {
      case 'pair':
        return this.#pair();
      case 'target':
        return this.#choose(request.target);
      case 'tool':
        return this.#set({ tool: request.id && this.#state.tools?.some((t) => t.description.id === request.id) ? request.id : null });
      case 'run':
        return this.#run(request);
      case 'cancel':
        return this.#cancel();
    }
  }

  async close(): Promise<void> {
    this.#watcher.close();
    await this.#connection?.close();
  }

  #set(change: Partial<StationState>): void {
    this.#state = { ...this.#state, ...change, choice: this.#chosen };
    for (const listener of this.#listeners) listener(this.#state);
  }

  #ready(): 'ready' | 'not-running' {
    return readPort(this.#folder) === null ? 'not-running' : 'ready';
  }

  #portChanged(): void {
    if (this.#connection || this.#state.contact.kind === 'asking') return;
    this.#set({ contact: { kind: this.#ready() } });
  }

  // One request a press: a request the person turns away is not asked again until they press again.
  async #pair(): Promise<void> {
    const port = readPort(this.#folder);
    if (this.#connection || this.#state.contact.kind === 'asking') return;
    if (port === null) return this.#set({ contact: { kind: 'not-running' }, note: null });
    this.#set({ contact: { kind: 'asking' }, note: null });
    let connection: Connection;
    let access: Access;
    try {
      const paired = await pair(port, { name: this.#name, access: 'act', lasts: 'connection' });
      access = paired.access;
      connection = await Connection.open(port, paired.token);
    } catch (error) {
      const note =
        error instanceof CadflowError && (error.code === 'turned-away' || error.code === 'busy')
          ? `cadflow turned the station away: ${error.message}`
          : `The station could not pair: ${message(error)}`;
      return this.#set({ contact: { kind: this.#ready() }, note });
    }
    this.#connection = connection;
    this.#described.clear();
    // Tab ids from before may now name other pages, so the person chooses again.
    this.#chosen++;
    this.#set({ contact: { kind: 'connected', access }, tabs: null, target: null, targetNote: null, tools: null, tool: null });
    void connection.closed.then((how) => this.#lost(connection, how));
    void this.#follow(connection);
  }

  #lost(connection: Connection, how: string): void {
    if (this.#connection !== connection) return;
    this.#connection = null;
    const why = this.#why;
    this.#why = null;
    this.#chosen++;
    const run = this.#state.run;
    this.#set({
      contact: { kind: this.#ready() },
      note: how === 'cadflow-closed' ? 'cadflow closed. Pair again once it is running.' : (why ?? 'Lost contact with cadflow. Pair again to go on.'),
      tabs: null,
      target: null,
      targetNote: null,
      tools: null,
      tool: null,
      // Nothing says how a run that was going ended, so the station says it does not know, and never
      // runs it again. A finished one is let go: its tab id may name another page next time.
      run: run && going(run.status) ? { ...run, status: 'unknown' } : null,
    });
  }

  // Reads the tabs, then follows cadflow's events, reading the tabs and tools again after each
  // that could change them, until the connection closes.
  async #follow(connection: Connection): Promise<void> {
    try {
      let { next } = await connection.call(eventsRead, { names: watched });
      await this.#refresh(connection);
      while (this.#connection === connection) {
        const answer = await connection.call(eventsRead, { after: next, names: watched, wait: true });
        next = answer.next;
        if (answer.events.some((event) => event.name === 'package.changed')) this.#described.clear();
        if (answer.events.length > 0) await this.#refresh(connection);
      }
    } catch (error) {
      // A closed connection is told by its own close. Otherwise the station can no longer keep up with
      // cadflow, so it lets go of the connection rather than show what may be stale, and says why.
      if (closed(error) || this.#connection !== connection) return;
      this.#why = `The station stopped following cadflow: ${message(error)} Pair again to go on.`;
      void connection.close();
    }
  }

  // Reads the tabs and tools again. A read that fails, as when the chosen tab closes while it runs,
  // is said until the next event reads them again. A note lasts until the next thing that works.
  async #refresh(connection: Connection): Promise<void> {
    try {
      await this.#read(connection);
    } catch (error) {
      if (closed(error)) throw error;
      this.#set({ note: `The station could not read cadflow's tabs and tools: ${message(error)}` });
    }
  }

  async #read(connection: Connection): Promise<void> {
    const { tabs } = await connection.call(tabsList, {});
    if (this.#connection !== connection) return;
    const target = this.#state.target;
    if (typeof target === 'number' && !tabs.some((tab) => tab.id === target)) {
      this.#chosen++;
      return this.#set({ tabs, target: null, targetNote: 'The tab you chose closed. Choose another tab to inspect.', tools: null, tool: null });
    }
    this.#set({ tabs });
    if (target !== null) await this.#readTools(connection, target);
    // Contact may have ended while the tools were read, and its notice stays.
    if (this.#connection === connection) this.#set({ note: null });
  }

  async #choose(target: Target | null): Promise<void> {
    const connection = this.#connection;
    if (!connection) return;
    const chosen = ++this.#chosen;
    if (typeof target === 'number' && !this.#state.tabs?.some((t) => t.id === target)) {
      return this.#set({ target: null, targetNote: 'That tab closed. Choose another to inspect.', tools: null, tool: null, note: null });
    }
    this.#set({ target, targetNote: null, tools: null, tool: null, note: null });
    if (target === null) return;
    try {
      await this.#readTools(connection, target);
    } catch (error) {
      // Said only while it is still the person's choice, and the choice is undone so nothing waits on it.
      if (closed(error) || chosen !== this.#chosen) return;
      this.#chosen++;
      this.#set({ target: null, targetNote: `cadflow could not list the tools there: ${message(error)} Choose it again to retry.`, tools: null, tool: null });
    }
  }

  // The packages' commands that run in the target: a tab's own, or, for cadflow itself, those in
  // the app place. Availability is the target's, never the tab on screen's.
  async #readTools(connection: Connection, target: Target): Promise<void> {
    const chosen = this.#chosen;
    const { commands } = await connection.call(commandsList, target === 'cadflow' ? {} : { tab: target });
    const theirs = commands.filter((c) => c.package !== undefined);
    for (const command of theirs) {
      if (!this.#described.has(command.id)) this.#described.set(command.id, (await connection.call(commandsDescribe, { id: command.id })).command);
    }
    // The person chose another target, or contact ended, while this was read.
    if (chosen !== this.#chosen || this.#connection !== connection) return;
    const tools: Tool[] = theirs.flatMap((command) => {
      const description = this.#described.get(command.id);
      if (!description) return [];
      const inApp = description.places?.includes('app') ?? false;
      return inApp === (target === 'cadflow') ? [{ description, available: command.available }] : [];
    });
    this.#set({ tools, tool: tools.some((t) => t.description.id === this.#state.tool) ? this.#state.tool : null });
  }

  // Runs only what the person saw: the tool and target the window asked with must still be chosen.
  async #run(asked: { tool: string; target: Target; args: Record<string, Json> }): Promise<void> {
    const connection = this.#connection;
    const { target, run: last } = this.#state;
    const tool = this.#state.tools?.find((t) => t.description.id === this.#state.tool);
    if (!connection || target === null || !tool || (last && going(last.status))) return;
    if (asked.tool !== tool.description.id || asked.target !== target)
      return this.#set({ note: 'What you chose changed before the run began, so nothing ran. Check the tool and target, then run it again.' });
    const { args } = asked;
    this.#set({ note: null });
    const { id, title } = tool.description;
    const view = {};
    this.#current = view;
    this.#runId = null;
    this.#set({ run: { command: id, title, target, status: 'starting' } });
    let run: RunInfo;
    try {
      // No request id: the station never asks again, since its pairing ends with the connection.
      ({ run } = await connection.call(runsStart, { id, args, ...(target === 'cadflow' ? {} : { tab: target }) }));
    } catch (error) {
      if (closed(error)) return;
      // Only a refusal runs.start declares, or one any operation gives before it starts, says it did
      // not run, unless the refusal itself says what happened is not known. Anything else, such as
      // internal or an answer the station cannot read, may follow a run that started, so it is unknown.
      const refused = error instanceof CadflowError && !notKnown.has(error.code) && (Object.hasOwn(runsStart.errors, error.code) || refusals.has(error.code));
      return this.#show(view, { status: refused ? 'not-run' : 'unknown', error: problem(error) });
    }
    this.#runId = run.id;
    try {
      await this.#followRun(connection, view, run);
    } catch (error) {
      // The run began, so a failure to follow it leaves its outcome unknown, never "did not run".
      if (!closed(error)) this.#show(view, { status: 'unknown', error: problem(error) });
    }
  }

  async #followRun(connection: Connection, view: object, first: RunInfo): Promise<void> {
    let run = first;
    for (;;) {
      this.#show(view, seen(run));
      if (!going(run.status) || this.#connection !== connection) return;
      run = (await connection.call(runsGet, { id: run.id, wait: true })).run;
    }
  }

  async #cancel(): Promise<void> {
    const connection = this.#connection;
    const id = this.#runId;
    const view = this.#current;
    const run = this.#state.run;
    if (!connection || !id || !view || !run || !going(run.status)) return;
    try {
      this.#show(view, seen((await connection.call(runsCancel, { id })).run));
    } catch (error) {
      if (!closed(error)) this.#set({ note: `The station could not cancel the run: ${message(error)}` });
    }
  }

  // Shows what is known of a run, unless the person has started another since.
  #show(view: object, change: Partial<RunView>): void {
    const now = this.#state.run;
    if (!now || view !== this.#current) return;
    // A run the station already said it lost stays lost: a late answer from before cannot revive it.
    if (now.status === 'unknown') return;
    this.#set({ run: { ...now, ...change } });
  }
}

function seen(run: RunInfo): Partial<RunView> {
  return {
    id: run.id,
    status: run.status,
    result: run.result,
    stoppedBy: run.stoppedBy,
    cancelRequested: run.cancelRequested,
    error: run.error ? { code: run.error.code, message: run.error.message, fields: run.error.fields ?? [] } : undefined,
  };
}

// Errors any operation answers before its own code starts.
const refusals = new Set(['unknown-operation', 'invalid-args', 'not-allowed']);
// runs.start's refusals of a request id or start that say an earlier request's outcome is not known.
const notKnown = new Set(['restarted', 'request-expired']);

function problem(error: unknown): NonNullable<RunView['error']> {
  const failure = error instanceof CadflowError ? error : new CadflowError('failed', message(error));
  return { code: failure.code, message: failure.message, fields: failure.fields };
}

// A call that failed because contact ended, which the connection's close already tells.
function closed(error: unknown): boolean {
  return error instanceof CadflowError && (error.code === 'lost' || error.code === 'closed');
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
