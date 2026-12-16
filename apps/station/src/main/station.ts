import { watch, type FSWatcher } from 'node:fs';
import { CadflowError, Connection, pair, readPort } from '@cadflow/client/client';
import { portFileName } from '@cadflow/contracts/control';
import { eventsRead, type OutsideEventName } from '@cadflow/contracts/events';
import type { Access } from '@cadflow/contracts/operation';
import { tabsList } from '@cadflow/contracts/operations';
import { commandsList } from '@cadflow/contracts/shell';
import type { StationRequest, StationState } from '../shared/state.ts';

// The events after which the tabs, or the chosen tab's tools, may be different.
const watched: OutsideEventName[] = ['tab.opened', 'tab.closed', 'tab.navigated', 'package.changed', 'place.changed', 'document.opened', 'document.closed'];

/**
 * The inspection station's side of cadflow: it pairs when the person asks, for one connection
 * only, follows cadflow's tabs and tools, and runs a tool in the tab the person chose. Its token
 * lives here, in memory, for one connection; when contact ends it is gone, and the person pairs again.
 */
export class Station {
  readonly #folder: string;
  readonly #name: string;
  readonly #listeners = new Set<(state: StationState) => void>();
  readonly #watcher: FSWatcher;
  #connection: Connection | null = null;
  #state: StationState;
  // Counts each choice of tab, so an answer for a tab the person has since left is dropped.
  #chosen = 0;

  constructor(folder: string, options: { name?: string } = {}) {
    this.#folder = folder;
    this.#name = options.name ?? 'Inspection station';
    this.#state = { folder, contact: { kind: readPort(folder) === null ? 'not-running' : 'ready' }, note: null, tabs: null, target: null, targetNote: null, tools: null, tool: null, run: null };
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
        return this.#choose(request.tab);
      case 'tool':
        return this.#set({ tool: request.id && this.#state.tools?.some((t) => t.id === request.id) ? request.id : null });
      case 'run':
      case 'cancel':
        return;
    }
  }

  async close(): Promise<void> {
    this.#watcher.close();
    await this.#connection?.close();
  }

  #set(change: Partial<StationState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener(this.#state);
  }

  #portChanged(): void {
    if (this.#connection || this.#state.contact.kind === 'asking') return;
    this.#set({ contact: { kind: readPort(this.#folder) === null ? 'not-running' : 'ready' } });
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
      const note = error instanceof CadflowError && error.code === 'turned-away' ? `cadflow turned the station away: ${error.message}` : `The station could not pair: ${message(error)}`;
      return this.#set({ contact: { kind: readPort(this.#folder) === null ? 'not-running' : 'ready' }, note });
    }
    this.#connection = connection;
    // Tab ids from before may now name other pages, so the person chooses again.
    this.#chosen++;
    this.#set({ contact: { kind: 'connected', access }, tabs: null, target: null, tools: null, tool: null });
    void connection.closed.then((how) => this.#lost(connection, how));
    void this.#follow(connection);
  }

  #lost(connection: Connection, how: string): void {
    if (this.#connection !== connection) return;
    this.#connection = null;
    this.#chosen++;
    const run = this.#state.run;
    const stillGoing = run && (run.status === 'starting' || run.status === 'running');
    this.#set({
      contact: { kind: readPort(this.#folder) === null ? 'not-running' : 'ready' },
      note: how === 'cadflow-closed' ? 'cadflow closed. Pair again once it is running.' : 'Lost contact with cadflow. Pair again to go on.',
      tabs: null,
      target: null,
      targetNote: null,
      tools: null,
      tool: null,
      // Nothing says how it ended, so the station says it does not know, and never runs it again.
      ...(stillGoing ? { run: { ...run, status: 'unknown' as const } } : {}),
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
        if (answer.events.length > 0) await this.#refresh(connection);
      }
    } catch (error) {
      // A closed connection is told by its own close; anything else is worth saying.
      if (!(error instanceof CadflowError && (error.code === 'lost' || error.code === 'closed'))) this.#set({ note: `The station stopped following cadflow: ${message(error)}` });
    }
  }

  async #refresh(connection: Connection): Promise<void> {
    const { tabs } = await connection.call(tabsList, {});
    if (this.#connection !== connection) return;
    const target = this.#state.target;
    if (target !== null && !tabs.some((tab) => tab.id === target)) {
      this.#chosen++;
      return this.#set({ tabs, target: null, targetNote: 'The tab you chose closed. Choose another tab to inspect.', tools: null, tool: null });
    }
    this.#set({ tabs });
    if (target !== null) await this.#readTools(connection, target);
  }

  async #choose(tab: number | null): Promise<void> {
    const connection = this.#connection;
    if (!connection) return;
    if (tab !== null && !this.#state.tabs?.some((t) => t.id === tab)) return;
    this.#chosen++;
    this.#set({ target: tab, targetNote: null, tools: null, tool: null });
    if (tab !== null) await this.#readTools(connection, tab);
  }

  async #readTools(connection: Connection, tab: number): Promise<void> {
    const chosen = this.#chosen;
    const { commands } = await connection.call(commandsList, {});
    // The person chose another tab, or contact ended, while this was read.
    if (chosen !== this.#chosen || this.#connection !== connection) return;
    const tools = commands.flatMap((c) => (c.package ? [{ id: c.id, title: c.title, package: c.package, available: c.available }] : []));
    this.#set({ tools, tool: tools.some((t) => t.id === this.#state.tool) ? this.#state.tool : null });
    void tab;
  }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
