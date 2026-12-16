import { z } from 'zod';
import { outsideEventNames, type OutsideEvent, type OutsideEventName, type WatchedOutside } from '@cadflow/contracts/events';
import type { Problem } from '@cadflow/contracts/operations';
import { placeNames, type Place, type toolkitCheck } from '@cadflow/contracts/package';
import type { Evaluation } from '@cadflow/contracts/package-dev';
import { pageMessage, type BeforeEvent, type CommandEvent, type EventName, type Frame, type HostTaskNote, type JsonObject, type MainToPage, type PackageRequest, type PageMessage, type PagePackage, type PagePlace, type PlacedPanel, type RunningHost, type TopRowItem } from '@cadflow/contracts/page';
import type { SettingValue } from '@cadflow/contracts/shell';
import { documentIdOf, isOnshapeDocument, placeOf, workspaceIdOf } from '@cadflow/toolkit/onshape-address';
import { fits, isJsonObject, jsonCopy, type Listening, type Outcome } from './chain.ts';
import type { FunctionAnswer } from './functions.ts';
import { onBehalfOf, programsNow } from './on-behalf.ts';
import { failureOf, OperationError } from './operations.ts';
import { keptCommandCodes } from './commands.ts';
import { failureLine, isFault, loggedError, type Located, type PackageLog } from './package-log.ts';

/** A place in a package's source, as an error names it: `at` for its log, `file` and `line` for its problem. */
type Check = z.infer<typeof toolkitCheck>;
type Level = 'info' | 'warn' | 'error';

/** One tab's page, as the main process reaches it. */
interface PageLink {
  id: number;
  url(): string;
  send(message: MainToPage): void;
  /** Loads the page again: the only way to stop code a package started in it. */
  reload(): void;
  /** Keeps the page awake though its tab is out of sight, or lets it be throttled again. */
  awake(on: boolean): void;
}

/** Where a command asked for in a page acts, as `target` took it. */
export interface PageTarget {
  page: number;
  load: number;
  place: string | null;
}

interface PageState {
  link: PageLink;
  /** The page runtime said hello, so it is listening. */
  ready: boolean;
  /** Counts the page's hellos, so an answer meant for the page before it loaded again is dropped. */
  generation: number;
  place: PagePlace;
  /** Whether this load of the page said its place yet: until then a document's `none` is not where it is. */
  placeSaid: boolean;
  checks: Check[] | null;
  /** The packages whose code this page was given, which may still be running there. */
  given: Set<string>;
  started: Map<string, number>;
  failed: Map<string, Failure>;
  /** The events some package in the page listens for, with their filters, as it last said. */
  listening: Listening[];
  /** The document open in the page, once Onshape has it open. */
  document: string | null;
  /** The packages and events whose failing handlers the person was told about, once each. */
  told: Set<string>;
  /**
   * Events that happened while the page loaded again to stop a package that was turned off, for
   * the packages that start in it afresh; null when it is not loading for that.
   */
  waiting: { name: EventName; event: object }[] | null;
  /** What each package shows in the shell's top row while this page is on screen. */
  topRow: Map<string, TopRowItem>;
  /** How far the step of changes running in this page has got, as it last said. */
  step: StepProgress | null;
  /** The panels each package has open in this page, by id. */
  panels: Map<string, Set<string>>;
  /** Whether the page is kept awake, as `#wake` last set it. */
  awake: boolean;
}

type StepProgress = NonNullable<Extract<PageMessage, { type: 'step' }>['step']>;

/** Why a package's code stopped in a tab: the place is in the developer's source when its source map says. */
interface Failure {
  revision: number;
  message: string;
  file?: string;
  line?: number;
}

// A chain sent to a page: what it is about, and what the end of the chain gave once it ran.
interface Chain {
  page: number;
  name: BeforeEvent;
  event: object;
  final: (event: never) => Promise<unknown>;
  ran: Promise<unknown> | null;
  resolve: (outcome: Outcome) => void;
  reject: (error: unknown) => void;
  timer: NodeJS.Timeout;
  // The programs whose call set it off, whose work its handlers are.
  outside: readonly string[];
}

/** What a page asks the person about: a change outside programs asked for in it, by id, and the document it is in. */
export type Asker = (
  request: { page: number; document: string | null; name?: string; programs: string[]; what: string[] },
  ended: AbortSignal,
) => Promise<{ allowed: boolean; reason?: string }>;

// A command that has not answered by then has failed; the page may have hung.
const longestRun = 60_000;
const noticeShown = 8000;
// Host progress notes reach the pages at most this often, in milliseconds.
const hostTasksEvery = 100;
// How long a page may stay silent while a chain runs in it. A running chain says it is alive
// every few seconds, so a page that says nothing for this long is frozen or gone.
const chainWait = 15_000;

const slow = 'A package in this tab did not answer in time';

/**
 * The tabs where packages run: what each was sent, which packages started there, the place it
 * shows and what its toolkit found. Commands of packages run in the tab on screen, or the tab an outside program named.
 */
export class PackagePages {
  readonly #pages = new Map<number, PageState>();
  readonly #source: () => PagePackage[];
  readonly #on: () => string[];
  readonly #log: (level: Level, source: string, message: string) => void;
  readonly #onChange: () => void;
  readonly #names: (id: string) => string;
  readonly #locate: (pkg: string, frames: Frame[]) => Located[];
  /** Each package's log. */
  readonly #packageLog: PackageLog;
  readonly #hosts: () => RunningHost[];
  readonly #callHost: (caller: string, id: string, args: JsonObject) => Promise<FunctionAnswer>;
  readonly #runFor: (caller: string, command: string, args: JsonObject, page: number) => Promise<FunctionAnswer>;
  readonly #notify: (pkg: string, text: string) => void;
  readonly #serve: (pkg: string, request: PackageRequest) => Promise<FunctionAnswer>;
  readonly #runCommand: (pkg: string, command: string) => void;
  readonly #cancelHostTask: (id: string) => void;
  #hostTasks: HostTaskNote[] = [];
  #hostTasksTimer: NodeJS.Timeout | undefined;
  #active: () => number | null = () => null;
  #outside: (name: OutsideEventName | (string & {}), event: OutsideEvent['data'], page?: number) => void = () => {};
  #clipboard: (text: string) => void = () => {};
  #panelPlaces: { list(): PlacedPanel[]; set(panel: PlacedPanel): void } = { list: () => [], set: () => {} };
  #addresses: () => string[] = () => [];
  #outsideWatch: WatchedOutside[] = [];
  // The packages whose own events pages send, for an outside program that reads them.
  #outsidePackages: string[] = [];
  // Callers waiting for a page to say where it is.
  readonly #placeWaits = new Set<{ page: number; done: (place: PagePlace | null) => void }>();
  // A function call keeps the page's error code, since a caller relies on it; a command's says failed.
  // `outside`: the programs a call is for, while it runs in its page.
  #calls = new Map<number, { page: number; pkg: string | undefined; resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout | undefined; held: boolean; expire: () => void; stop: () => void; name: string; keepCode: boolean; outside: readonly string[] }>();
  // What the person is busy with for packages: by tab, the package holding its keyboard and pointer,
  // and the packages whose host shows a dialog.
  readonly #holding = new Map<number, string>();
  readonly #dialogs = new Map<string, number>();
  // The tabs that wait for Onshape to open their document. A call into one does not run out its
  // time meanwhile, however long Onshape takes; closing, loading again or leaving ends it.
  readonly #opening = new Set<number>();
  // The tabs whose process went, until they load again: a call into one could never be answered.
  readonly #gone = new Set<number>();
  readonly #askPerson: Asker;
  // Each page's changes waiting for the person: its calls wait as long as the person takes, and
  // what waits ends with the page.
  readonly #asking = new Map<number, { count: number; ended: AbortController }>();
  // The programs each change waiting for the person is for, wherever it waits.
  readonly #askedFor = new Set<readonly string[]>();
  // What takes back each change waiting for the person, by page and the page's id for it.
  readonly #takeBack = new Map<string, AbortController>();
  #nextCall = 1;
  #chains = new Map<number, Chain>();
  #nextChain = 1;
  #announced = new Set<string>();
  #noticeTimer: NodeJS.Timeout | undefined;
  notice: { text: string; tone: 'info' | 'warning' } | null = null;

  constructor(options: {
    source: () => PagePackage[];
    /** The packages the person turned on, whether or not they can run now. */
    on: () => string[];
    log: (level: Level, source: string, message: string) => void;
    onChange: () => void;
    names: (id: string) => string;
    /** Places in a package's page file, in the developer's source. */
    locate: (pkg: string, frames: Frame[]) => Located[];
    packageLog: PackageLog;
    /** The packages whose hosts can be called, and how a package's page code calls a host function. */
    hosts: () => RunningHost[];
    callHost: (caller: string, id: string, args: JsonObject) => Promise<FunctionAnswer>;
    /** Runs another package's command for a package's page code, in its page, with every check such a run gets. */
    runFor: (caller: string, command: string, args: JsonObject, page: number) => Promise<FunctionAnswer>;
    /** A package's notice. */
    notify: (pkg: string, text: string) => void;
    /** What a package's page code asks of cadflow itself. */
    serve: (pkg: string, request: PackageRequest) => Promise<FunctionAnswer>;
    /** Runs a package's own command, as the person asked for it from its entry in Onshape's toolbar or menu. */
    runCommand: (pkg: string, command: string) => void;
    /** Cancels a progress note of a package's host, as the person pressed its Cancel. */
    cancelHostTask?: (id: string) => void;
    /** Asks the person about a change outside programs asked for in a page. Left out, every such change is refused. */
    ask?: Asker;
  }) {
    this.#askPerson = options.ask ?? (() => Promise.resolve({ allowed: false, reason: 'cadflow cannot ask you about changes here, so it refused this one.' }));
    this.#runCommand = options.runCommand;
    this.#cancelHostTask = options.cancelHostTask ?? (() => {});
    this.#locate = options.locate;
    this.#packageLog = options.packageLog;
    this.#hosts = options.hosts;
    this.#callHost = options.callHost;
    this.#runFor = options.runFor;
    this.#notify = options.notify;
    this.#serve = options.serve;
    this.#source = options.source;
    this.#on = options.on;
    this.#log = options.log;
    this.#onChange = options.onChange;
    this.#names = options.names;
  }

  /** Which page is on screen. */
  setActive(active: () => number | null): void {
    this.#active = active;
  }

  /** The address of every tab, including those not yet shown, which have no page. */
  setAddresses(addresses: () => string[]): void {
    this.#addresses = addresses;
  }

  /** Where outside control hears what happened, with the page it happened in. */
  setOutside(hear: (name: OutsideEventName | (string & {}), event: OutsideEvent['data'], page?: number) => void): void {
    this.#outside = hear;
  }

  /** How text a package copies reaches the system's clipboard. */
  setClipboard(write: (text: string) => void): void {
    this.#clipboard = write;
  }

  /** Where the places the person leaves floating panels are kept. */
  setPanelPlaces(store: { list(): PlacedPanel[]; set(panel: PlacedPanel): void }): void {
    this.#panelPlaces = store;
  }

  /** Tells every page where floating panels go, after the places kept changed. */
  panelsChanged(): void {
    const panels = this.#panelPlaces.list();
    for (const page of this.#pages.values()) if (page.ready) page.link.send({ type: 'panelPlaces', panels });
  }

  /**
   * Asks every page to watch for the events only it sees, and to send the events of `packages`,
   * while an outside program reads them.
   */
  watchOutside(names: WatchedOutside[], packages: string[] = []): void {
    this.#outsideWatch = names;
    this.#outsidePackages = packages;
    for (const page of this.#pages.values()) if (page.ready) page.link.send({ type: 'outside', events: names, packages });
  }

  attach(link: PageLink): void {
    this.#pages.set(link.id, { link, ready: false, generation: 0, place: 'none', placeSaid: false, checks: null, given: new Set(), started: new Map(), failed: new Map(), listening: [], document: null, told: new Set(), waiting: null, topRow: new Map(), panels: new Map(), step: null, awake: false });
  }

  /** The id of the Onshape document tab `page` shows, or null where it shows none or is not a tab. */
  documentOf(page: number): string | null {
    const shown = this.#pages.get(page);
    return shown ? documentIdOf(shown.link.url()) : null;
  }

  // A tab out of sight is throttled: its page reads Onshape's socket seconds late and its timers
  // stretch. So a page stays awake while cadflow waits on it: for a chain, a call, a step, or to say where it is.
  #wake(id: number): void {
    const page = this.#pages.get(id);
    if (!page) return;
    const busy = page.step !== null || [...this.#calls.values(), ...this.#chains.values(), ...this.#placeWaits].some((work) => work.page === id);
    if (busy !== page.awake) page.link.awake((page.awake = busy));
  }

  /**
   * Where a page is once it says: none for a page that shows no Onshape document. Null if it has
   * not said within `within` ms, or it closed.
   */
  placeOf(id: number, within: number): Promise<PagePlace | null> {
    const known = this.#knownPlace(id);
    if (known !== undefined) return Promise.resolve(known);
    return new Promise((resolve) => {
      const wait = {
        page: id,
        done: (place: PagePlace | null) => {
          clearTimeout(timer);
          this.#placeWaits.delete(wait);
          this.#wake(id);
          resolve(place);
        },
      };
      const timer = setTimeout(() => wait.done(null), within);
      this.#placeWaits.add(wait);
      this.#wake(id);
    });
  }

  // Undefined while a document has not said where it is yet, or Onshape is still opening it: until
  // then a document reads `onshape`, which is not where it settles.
  #knownPlace(id: number): PagePlace | null | undefined {
    const page = this.#pages.get(id);
    if (!page || this.#gone.has(id)) return null;
    if (!isOnshapeDocument(page.link.url())) return 'none';
    return page.placeSaid && !this.#opening.has(id) ? page.place : undefined;
  }

  #placesKnown(): void {
    for (const wait of this.#placeWaits) {
      const known = this.#knownPlace(wait.page);
      if (known !== undefined) wait.done(known);
    }
  }

  detach(id: number): void {
    const page = this.#pages.get(id);
    this.#pages.delete(id);
    this.#gone.delete(id);
    this.#placesKnown();
    this.#end(id, page, 'the tab closed before the command finished.');
  }

  /** The page's process went, as when it crashed: what it was doing ends, until it loads again. */
  gone(id: number): void {
    const page = this.#pages.get(id);
    if (page) {
      page.ready = false;
      page.step = null;
    }
    this.#gone.add(id);
    this.#placesKnown();
    this.#end(id, page, 'the tab stopped working before the command finished.');
  }

  #end(id: number, page: PageState | undefined, why: string): void {
    this.#endAsks(id);
    this.#endCalls(id, why);
    this.#endChains(id);
    if (page) this.#closeDocument(page);
    this.#onChange();
  }

  /** Tells every page whose packages listen for it about an after-event. */
  emit(name: EventName, event: object): void {
    if ((outsideEventNames as readonly string[]).includes(name)) this.#outside(name as OutsideEventName, jsonCopy(event) as OutsideEvent['data']);
    for (const page of this.#pages.values()) this.#tell(page, name, event);
  }

  #tell(page: PageState, name: EventName, event: object): void {
    // A page loading again to stop a package hears, once its packages start afresh.
    if (page.waiting) return void page.waiting.push({ name, event });
    if (page.ready && this.#hears(page, name, event)) page.link.send({ type: 'event', name, event });
  }

  // Whether some handler in the page would run for the event, by its name and filter.
  #hears(page: PageState, name: string, event: object): boolean {
    return isOnshapeDocument(page.link.url()) && page.listening.some((l) => l.name === name && fits(l.filter, event));
  }

  /**
   * Runs a command through its chain in the tab it was asked for in, the tab on screen unless
   * named, where its packages' handlers are, then tells that tab it finished. With no handler
   * there, or `unchained`, the command just runs.
   */
  async command(event: CommandEvent, final: (event: CommandEvent) => Promise<unknown>, { unchained = false, settle = (outcome: Outcome) => outcome, pageId }: { unchained?: boolean; settle?: (outcome: Outcome) => Outcome; pageId?: number } = {}): Promise<Outcome> {
    const page = pageId === undefined ? this.#activePage() : this.#pages.get(pageId);
    // Only the arguments can change on the way; the command and who asked stay as they were.
    const accept = (changed: unknown): CommandEvent => {
      const args = (changed as { args?: unknown } | null)?.args;
      return isJsonObject(args) ? { ...event, args } : event;
    };
    try {
      // Its packages hear only an answer the command may give.
      const outcome = settle(unchained ? { value: await final(event) } : await this.before(page?.link.id ?? null, 'command.running', event, final, accept));
      if (page) this.#tell(page, 'command.finished', { ...event, ...(outcome.value === undefined ? {} : { result: outcome.value }), ...(outcome.stoppedBy ? { stoppedBy: outcome.stoppedBy } : {}) });
      return outcome;
    } catch (error) {
      if (page) this.#tell(page, 'command.finished', { ...event, error: failureOf(error, event.command) });
      throw error;
    }
  }

  /**
   * Runs a before-event's chain in a page. A page whose packages do not listen for it, or that
   * cannot answer, is passed by: what the event is about goes ahead.
   */
  before<E extends object>(id: number | null, name: BeforeEvent, event: E, final: (event: E) => Promise<unknown>, accept: (changed: unknown) => E = () => event): Promise<Outcome> {
    const page = id === null ? undefined : this.#pages.get(id);
    if (!page?.ready || !this.#hears(page, name, event)) return final(event).then((value) => ({ value }));
    const chain = this.#nextChain++;
    const programs = programsNow();
    return new Promise<Outcome>((resolve, reject) => {
      const state: Chain = {
        outside: programs,
        page: page.link.id,
        name,
        event,
        final: ((changed: unknown) => final(accept(changed))) as (event: never) => Promise<unknown>,
        ran: null,
        resolve,
        reject,
        timer: setTimeout(() => this.#giveUp(chain, slow), chainWait),
      };
      this.#chains.set(chain, state);
      this.#wake(page.link.id);
      page.link.send({ type: 'chain', chain, name, event, ...(programs.length > 0 ? { outside: [...programs] } : {}) });
    });
  }

  // The page cannot finish the chain: what the event is about goes ahead, once.
  #giveUp(chain: number, why: string): void {
    const state = this.#chains.get(chain);
    if (!state) return;
    this.#chains.delete(chain);
    clearTimeout(state.timer);
    if (state.ran === null) {
      this.#log('warn', 'cadflow', `${why}, so ${state.name} went ahead without its packages.`);
      if (why === slow) this.say(`${slow}, so cadflow carried on without it.`, 'warning');
    }
    (state.ran ??= (state.final as (event: unknown) => Promise<unknown>)(state.event)).then((value) => state.resolve({ value }), state.reject);
    this.#wake(state.page);
  }

  // Once every package given to a page that loaded again has started or failed, it hears what
  // happened meanwhile, such as the package turned off that made it load.
  // A package that changed or went meanwhile does not hold the rest up: only the code the page
  // runs now must have started or failed.
  #deliverWaiting(page: PageState): void {
    if (!page.waiting || !page.ready) return;
    const settled = (p: PagePackage) => page.started.get(p.id) === p.revision || page.failed.get(p.id)?.revision === p.revision;
    if (!this.#source().filter((p) => page.given.has(p.id)).every(settled)) return;
    const waiting = page.waiting;
    page.waiting = null;
    for (const { name, event } of waiting) this.#tell(page, name, event);
  }

  #endChains(page: number): void {
    for (const [chain, state] of this.#chains) if (state.page === page) this.#giveUp(chain, 'The tab loaded again or closed');
  }

  #proceed(page: PageState, chain: number, event: JsonObject): void {
    const state = this.#chains.get(chain);
    // A chain cadflow already went ahead without: its handlers' next ends instead of hanging.
    if (!state) return page.link.send({ type: 'proceeded', chain, error: { code: 'failed', message: 'cadflow went ahead without this chain: it took too long.' } });
    if (state.page !== page.link.id || state.ran) return;
    clearTimeout(state.timer);
    const ran = (state.final as (event: unknown) => Promise<unknown>)(event);
    state.ran = ran;
    // The page's next always gets its answer, even once cadflow went ahead without the chain; a
    // page that loaded again does not know the chain and ignores it.
    const answer = (message: MainToPage) => {
      if (this.#chains.get(chain) === state) {
        clearTimeout(state.timer);
        state.timer = setTimeout(() => this.#giveUp(chain, slow), chainWait);
      }
      page.link.send(message);
    };
    ran.then(
      (value) => {
        // What crosses to a page goes as JSON; anything else is left out.
        const copy = jsonCopy(value);
        answer({ type: 'proceeded', chain, ...(copy === undefined ? {} : { value: copy }) });
      },
      // Named as command.finished names it: the command, or else the event.
      (error: unknown) => answer({ type: 'proceeded', chain, error: failureOf(error, (state.event as Partial<CommandEvent>).command ?? state.name) }),
    );
  }

  #chained(page: PageState, message: Extract<ReturnType<typeof pageMessage.parse>, { type: 'chained' }>): void {
    const state = this.#chains.get(message.chain);
    if (!state || state.page !== page.link.id) return;
    this.#chains.delete(message.chain);
    clearTimeout(state.timer);
    this.#wake(state.page);
    const ran = state.ran;
    if (!message.error) {
      // A handler that answered without waiting for next still has the command running: the chain
      // ends with it, so a tab kept awake for it stays awake until then.
      const outcome = { value: message.value, ...(message.stoppedBy ? { stoppedBy: message.stoppedBy } : {}) };
      if (ran) return void ran.then(() => state.resolve(outcome), () => state.resolve(outcome));
      return state.resolve(outcome);
    }
    // The failure of what the event was about keeps its own error; any other is the chain's.
    if (ran) return void ran.then(() => state.reject(new OperationError('failed', message.error!.message)), state.reject);
    state.reject(new OperationError('failed', message.error.message));
  }

  // A document is open once Onshape has it open in the page, and closes when the page leaves it.
  #openDocument(page: PageState): void {
    const documentId = documentIdOf(page.link.url());
    if (page.document !== null || documentId === null || page.place === 'none') return;
    page.document = documentId;
    this.#outside('document.opened', { documentId }, page.link.id);
    for (const other of this.#pages.values()) this.#tell(other, 'document.opened', { documentId, inThisTab: other === page });
  }

  #closeDocument(page: PageState): void {
    const documentId = page.document;
    if (documentId === null) return;
    page.document = null;
    this.#outside('document.closed', { documentId }, page.link.id);
    for (const other of this.#pages.values()) if (other !== page) this.#tell(other, 'document.closed', { documentId, inThisTab: false });
  }

  // What waited for the person in a page that closed or loaded again is refused; its page is gone.
  #endAsks(page: number): void {
    this.#asking.get(page)?.ended.abort();
    this.#asking.delete(page);
    this.#holding.delete(page);
    this.#opening.delete(page);
  }

  /** A package's host shows the person a dialog, or no longer does. */
  dialog(pkg: string, open: boolean): void {
    const count = (this.#dialogs.get(pkg) ?? 0) + (open ? 1 : -1);
    if (count > 0) this.#dialogs.set(pkg, count);
    else this.#dialogs.delete(pkg);
    this.#holdCalls();
  }

  // A page asks the person about a change outside programs asked for, and gets the answer.
  #asked(page: PageState, ask: number, programs: string[], what: string[], name?: string): void {
    const id = page.link.id;
    const asking = this.#asking.get(id) ?? { count: 0, ended: new AbortController() };
    this.#asking.set(id, asking);
    asking.count++;
    this.#askedFor.add(programs);
    this.#holdCalls();
    const generation = page.generation;
    const key = `${id}:${ask}`;
    const takeBack = new AbortController();
    this.#takeBack.set(key, takeBack);
    void this.#askPerson({ page: id, document: documentIdOf(page.link.url()), ...(name ? { name } : {}), programs, what }, AbortSignal.any([asking.ended.signal, takeBack.signal]))
      .catch((error: unknown) => ({ allowed: false, reason: `cadflow could not ask you, so it refused this change: ${error instanceof Error ? error.message : String(error)}` }))
      .then((answer) => {
        if (this.#asking.get(id) === asking && --asking.count === 0) this.#asking.delete(id);
        this.#askedFor.delete(programs);
        if (this.#takeBack.get(key) === takeBack) this.#takeBack.delete(key);
        this.#holdCalls();
        // A page that loaded again since asked for nothing now.
        if (this.#pages.get(id) === page && page.generation === generation) page.link.send({ type: 'answered', ask, ...answer });
      });
  }

  // What a page's package asks for while a program's call or a chain it set off runs in the page is
  // that program's, as the page counts any package's change then, wherever it goes next. Even a call
  // straight to the toolkit runs package handlers on its model.changing chain.
  // The page also says whose work it still runs, which goes on after cadflow stopped waiting on it.
  #programsAt(page: number, said: readonly string[] = []): string[] {
    const running = [...this.#calls.values(), ...this.#chains.values()].filter((work) => work.page === page);
    return [...new Set([...running.flatMap((work) => work.outside), ...said])];
  }

  // A call waits on the person while a change for a program it is for waits, in any tab, as when
  // its code went through a host to another tab's. The person's own calls wait on any change in
  // their tab, since their package's change there counts as the program's. Another program's call
  // waits on none of it. Its time runs on from where it stopped once nothing it waits on does.
  // A call also waits while its package has the person busy: holding the tab's keyboard and
  // pointer, as a pick or a question does, or showing a dialog from its host. And it waits while its
  // tab waits for Onshape to open the document.
  #waits(pending: { page: number; pkg: string | undefined; outside: readonly string[] }): boolean {
    if (this.#opening.has(pending.page)) return true;
    if (pending.pkg !== undefined && (this.#holding.get(pending.page) === pending.pkg || this.#dialogs.has(pending.pkg))) return true;
    if (pending.outside.length === 0) return this.#asking.has(pending.page);
    return [...this.#askedFor].some((programs) => programs.some((id) => pending.outside.includes(id)));
  }

  #holdCalls(): void {
    for (const pending of this.#calls.values()) {
      const waits = this.#waits(pending);
      if (waits && !pending.held) {
        pending.held = true;
        pending.stop();
      } else if (!waits && pending.held) {
        pending.held = false;
        pending.expire();
      }
    }
  }

  #endCalls(page: number, why: string): void {
    for (const [call, pending] of this.#calls) {
      if (pending.page !== page) continue;
      this.#calls.delete(call);
      clearTimeout(pending.timer);
      pending.reject(new OperationError('failed', `${pending.name}: ${why}`));
    }
    this.#wake(page);
  }

  /**
   * The page went to another address within the same document. A page that loads a new document
   * needs nothing: the old document's code went with it, and the new one says hello.
   */
  navigated(id: number): void {
    this.#placesKnown();
    const page = this.#pages.get(id);
    if (!page?.ready) return;
    if (page.document !== null && documentIdOf(page.link.url()) !== page.document) {
      this.#closeDocument(page);
      this.#openDocument(page);
    }
    if (this.#send(page)) page.link.send({ type: 'navigated' });
  }

  /** Sends every page the packages that are on now. */
  sync(): void {
    for (const page of this.#pages.values()) {
      if (page.ready && this.#send(page)) this.#deliverWaiting(page);
    }
    this.#onChange();
  }

  pushSettings(pkg: string, values: Record<string, SettingValue>): void {
    for (const page of this.#pages.values()) {
      if (page.ready && isOnshapeDocument(page.link.url())) page.link.send({ type: 'settings', package: pkg, values });
    }
  }

  /** A message from a page, checked here: a page runs Onshape's code and every package's. */
  receive(id: number, raw: unknown): void {
    // What a tab starts is its own, never the call of a program that happened to open the tab.
    onBehalfOf([], () => this.#receive(id, raw));
  }

  #receive(id: number, raw: unknown): void {
    const page = this.#pages.get(id);
    const parsed = pageMessage.safeParse(raw);
    if (!page || !parsed.success) return;
    const message = parsed.data;
    const current = (pkg: string) => this.#source().find((p) => p.id === pkg)?.revision;
    switch (message.type) {
      case 'hello':
        this.#gone.delete(id);
        page.generation += 1;
        this.#endAsks(id);
        this.#endCalls(id, 'the tab loaded again before the command finished.');
        this.#endChains(id);
        this.#closeDocument(page);
        page.listening = [];
        page.told.clear();
        page.topRow.clear();
        page.step = null;
        page.panels.clear();
        page.ready = true;
        page.given.clear();
        page.started.clear();
        page.failed.clear();
        page.checks = null;
        // A page loaded anew is nowhere until it says where it is.
        if (page.place !== 'none') this.#outside('place.changed', { place: 'none' }, id);
        page.place = 'none';
        page.placeSaid = false;
        this.#wake(id);
        this.#placesKnown();
        // Before the packages, so a panel a package shows as it starts goes where it was left.
        page.link.send({ type: 'panelPlaces', panels: this.#panelPlaces.list() });
        this.#send(page);
        if (this.#outsideWatch.length > 0 || this.#outsidePackages.length > 0) page.link.send({ type: 'outside', events: this.#outsideWatch, packages: this.#outsidePackages });
        if (this.#hostTasks.length > 0) page.link.send({ type: 'hostTasks', tasks: this.#hostTasks });
        break;
      case 'place':
        if (message.place !== page.place) this.#outside('place.changed', { place: message.place }, id);
        page.place = message.place;
        page.placeSaid = true;
        this.#openDocument(page);
        this.#placesKnown();
        break;
      case 'checks': {
        // Each place tests its own pieces; what an earlier place found stays, as it stays off.
        const found = new Map((page.checks ?? []).map((check) => [check.piece, check]));
        for (const check of message.checks) found.set(check.piece, check);
        page.checks = [...found.values()];
        this.#announce(message.checks);
        break;
      }
      case 'started':
        if (message.revision !== current(message.package)) return;
        page.started.set(message.package, message.revision);
        page.failed.delete(message.package);
        this.#log('info', message.package, 'Started in a tab.');
        this.#packageLog.add({ package: message.package, kind: 'started', name: message.package, ...(message.ms === undefined ? {} : { ms: message.ms }) });
        this.#deliverWaiting(page);
        break;
      case 'failed': {
        if (message.revision !== current(message.package)) return;
        const places = this.#locate(message.package, message.frames ?? []);
        const top = places[0];
        page.failed.set(message.package, { revision: message.revision, message: message.message, ...(top ? { file: top.file, line: top.line } : message.line ? { line: message.line } : {}) });
        page.started.delete(message.package);
        const entry = this.#packageLog.add({ package: message.package, kind: 'started', name: message.package, error: loggedError({ message: message.message }, places) });
        this.#log('error', message.package, failureLine(entry));
        this.say(`${this.#names(message.package)} was turned off in this tab: ${message.message}`, 'warning');
        this.#deliverWaiting(page);
        break;
      }
      case 'result':
      case 'error': {
        const pending = this.#calls.get(message.call);
        if (!pending || pending.page !== id) return;
        this.#calls.delete(message.call);
        clearTimeout(pending.timer);
        this.#wake(id);
        if (message.type === 'result') pending.resolve(message.value);
        // A refusal or a cancel stays one, so a program can tell the person's No or Stop from a fault.
        else if (pending.keepCode) pending.reject(new OperationError(message.code, message.message));
        else pending.reject(new OperationError(keptCommandCodes.includes(message.code) ? message.code : 'failed', `${pending.name}: ${message.message}`));
        return;
      }
      case 'log':
        this.#log(message.level, message.package, message.message);
        return;
      case 'uncaught': {
        if (message.revision !== current(message.package)) return;
        const places = this.#locate(message.package, message.frames ?? []);
        const at = places.length > 0 ? ` At ${places.map((place) => place.at).join(', ')}.` : '';
        const what = message.promise ? 'Nothing handled this rejected promise' : 'Nothing caught this error';
        this.#log('error', message.package, `${what}: ${message.message.replace(/\.+$/, '')}.${at}`);
        return;
      }
      case 'notice': {
        if (!page.given.has(message.package) || current(message.package) === undefined) return;
        this.#notify(message.package, message.text);
        return;
      }
      case 'panelPlaced':
        if (!page.given.has(message.package) || current(message.package) === undefined) return;
        // Only a float panel the package declares.
        if (!this.#source().find((p) => p.id === message.package)?.panels.some((p) => p.id === message.panel && p.place === 'float')) return;
        try {
          this.#panelPlaces.set({ panel: message.panel, place: message.place });
        } catch (error) {
          const title = this.#source().find((p) => p.id === message.package)?.panels.find((p) => p.id === message.panel)?.title ?? message.panel;
          this.say(`cadflow could not keep where you put ${title}: ${(error as Error).message}. Move it again to try once more.`, 'warning');
          return;
        }
        this.panelsChanged();
        return;
      case 'copy':
        if (!page.given.has(message.package) || current(message.package) === undefined) return;
        this.#clipboard(message.text);
        this.#log('info', message.package, `Copied ${message.text.length} characters to the clipboard.`);
        return;
      case 'watched':
        if (this.#outsideWatch.includes(message.name)) this.#outside(message.name, message.event, id);
        break;
      case 'packageEvent': {
        // Only an event the package declares, from a package outside programs may hear now.
        const declared = this.#source().find((p) => p.id === message.package)?.events.some((e) => e.id === message.name);
        if (declared && this.#outsidePackages.includes(message.package)) this.#outside(message.name, message.event, id);
        break;
      }
      case 'listening':
        page.listening = message.listeners;
        break;
      case 'chainAlive': {
        const state = this.#chains.get(message.chain);
        // Also after the command ran: the handlers that act on its answer are still at work.
        if (!state || state.page !== id) return;
        clearTimeout(state.timer);
        state.timer = setTimeout(() => this.#giveUp(message.chain, slow), chainWait);
        return;
      }
      case 'proceed':
        this.#proceed(page, message.chain, message.event);
        return;
      case 'chained':
        this.#chained(page, message);
        return;
      case 'hostCall': {
        // Only a package this page runs may call, as itself; the main process checks the rest.
        if (!page.given.has(message.package) || current(message.package) === undefined) return;
        const generation = page.generation;
        void onBehalfOf(this.#programsAt(id, message.outside), () => this.#callHost(message.package, message.function, message.args)).then((answer) => {
          if (this.#pages.get(id) !== page || page.generation !== generation) return;
          page.link.send({ type: 'answer', call: message.call, ...('error' in answer ? { error: answer.error } : { value: jsonCopy(answer.value) }) });
        });
        return;
      }
      case 'commandCall': {
        // Only a package this page runs may ask, as itself; code since replaced no longer may.
        if (!page.given.has(message.package) || current(message.package) === undefined) return;
        if (current(message.package) !== message.revision) return page.link.send({ type: 'answer', call: message.call, error: { code: 'revoked', message: `${this.#names(message.package)} was stopped or reloaded while its code still ran, so it cannot run ${message.command}.` } });
        const generation = page.generation;
        void onBehalfOf(this.#programsAt(id, message.outside), () => this.#runFor(message.package, message.command, message.args, id)).then((answer) => {
          if (this.#pages.get(id) !== page || page.generation !== generation) return;
          page.link.send({ type: 'answer', call: message.call, ...('error' in answer ? { error: answer.error } : { value: jsonCopy(answer.value) }) });
        });
        return;
      }
      case 'service': {
        // Only a package this page runs may ask, as itself, and only in the code it runs now:
        // code since replaced hears that it was stopped, as it would from the page.
        if (!page.given.has(message.package) || current(message.package) === undefined) return;
        if (current(message.package) !== message.revision) return page.link.send({ type: 'answer', call: message.call, error: { code: 'off', message: `${message.package} was stopped while its code still ran.` } });
        const generation = page.generation;
        void this.#serve(message.package, message.request).then((answer) => {
          if (this.#pages.get(id) !== page || page.generation !== generation) return;
          page.link.send({ type: 'answer', call: message.call, ...('error' in answer ? { error: answer.error } : { value: jsonCopy(answer.value) }) });
        });
        return;
      }
      case 'handlerFailed': {
        // One plain message naming the package; the log has the event too.
        if (current(message.package) === undefined) return;
        if (message.revision !== undefined && message.revision !== current(message.package)) return;
        // Each failure goes in the package's log, with where it was thrown and the event it was given.
        const entry = this.#packageLog.add({
          package: message.package,
          kind: 'event',
          name: message.name,
          ...(message.ms === undefined ? {} : { ms: message.ms }),
          error: loggedError({ message: message.message }, this.#locate(message.package, message.frames ?? [])),
          ...(message.event === undefined ? {} : { values: message.event }),
        });
        // A handler that fails each time, as one for the pointer can, is told about once.
        const key = `${message.package} ${message.name}`;
        if (page.told.has(key)) return;
        page.told.add(key);
        const why = message.message.replace(/\.+$/, '');
        this.#log('warn', message.package, `Its handler for ${message.name} was skipped: ${failureLine(entry)}`);
        this.say(`${this.#names(message.package)} was skipped because ${why}.`, 'warning');
        return;
      }
      case 'screenFailed': {
        if (message.revision !== current(message.package)) return;
        const entry = this.#packageLog.add({ package: message.package, kind: 'screen', name: message.package, error: loggedError({ message: message.message }, this.#locate(message.package, message.frames ?? [])) });
        this.#log('error', message.package, `Its interface was turned off in a tab: ${failureLine(entry)}`);
        this.say(`${this.#names(message.package)}'s interface was turned off in this tab: ${message.message.replace(/\.+$/, '')}. Its commands still work; reload the tab to bring it back.`, 'warning');
        page.topRow.delete(message.package);
        break;
      }
      case 'topRow':
        if (!page.given.has(message.package) || current(message.package) === undefined) return;
        // A click on it runs its command, which must be the package's own, whatever the page said.
        if (message.item?.command !== undefined && !this.#commandsOf(message.package).includes(message.item.command)) return;
        if (message.item) page.topRow.set(message.package, message.item);
        else page.topRow.delete(message.package);
        break;
      case 'ask':
        this.#asked(page, message.ask, message.programs, message.what, message.name);
        return;
      case 'opening':
        if (message.waits) this.#opening.add(id);
        else this.#opening.delete(id);
        this.#placesKnown();
        this.#holdCalls();
        return;
      case 'input':
        if (message.package === null) this.#holding.delete(id);
        else this.#holding.set(id, message.package);
        this.#holdCalls();
        return;
      case 'unask':
        this.#takeBack.get(`${id}:${message.ask}`)?.abort('The change ended before you answered, so nothing was sent.');
        return;
      case 'workspacesOpen': {
        // Read from every tab's address now, so a tab that moved since is counted where it is, and
        // from the tab strip, which also has tabs not yet shown or still on their first load.
        const addresses = [...[...this.#pages.values()].map((p) => p.link.url()), ...this.#addresses()];
        const workspaces = addresses.flatMap((url) => workspaceIdOf(url) ?? []);
        page.link.send({ type: 'workspacesOpen', call: message.call, workspaces: [...new Set(workspaces)] });
        return;
      }
      case 'step':
        page.step = message.step;
        this.#wake(id);
        break;
      case 'panels': {
        // Kept by package, so a package whose manifest broke still clears what it had open.
        const declared = this.#source().find((p) => p.id === message.package)?.panels.map((p) => p.id) ?? [];
        const open = message.open.filter((panel) => declared.includes(panel));
        if (open.length > 0) page.panels.set(message.package, new Set(open));
        else page.panels.delete(message.package);
        break;
      }
      case 'runCommand': {
        // Only a command of the package that asked, which runs as any click in cadflow's screens does.
        const declared = this.#commandsOf(message.package);
        if (!page.given.has(message.package) || !declared.includes(message.command)) return;
        // The package's own page code can click it too, so it is the program's whose call runs there.
        onBehalfOf(this.#programsAt(id, message.outside), () => this.#runCommand(message.package, message.command));
        return;
      }
      case 'cancelHostTask':
        return this.#cancelHostTask(message.id);
      case 'trace':
        for (const each of message.entries) {
          if (each.revision !== current(each.package)) continue;
          const { revision: _revision, error, ...rest } = each;
          const entry = this.#packageLog.add({ ...rest, ...(error ? { error: loggedError(error, this.#locate(each.package, error.frames ?? [])) } : {}) });
          if (isFault(entry)) {
            this.#log('error', each.package, failureLine(entry));
            this.say(`${this.#names(each.package)}: ${entry.error!.message}`, 'warning');
          }
        }
        return;
    }
    this.#onChange();
  }

  /** Whether a package's command can run in a page, the active tab unless named. */
  canRun(pkg: string, places: readonly Place[], pageId?: number): boolean {
    return this.whyNot(pkg, '', places, pageId) === undefined;
  }

  /** Why a package's command cannot run in a page, the active tab unless named, or nothing when it can. */
  whyNot(pkg: string, title: string, places: readonly Place[], pageId?: number): { code: string; message: string } | undefined {
    const page = pageId === undefined ? this.#activePage() : this.#pages.get(pageId);
    const where = pageId === undefined ? 'the active tab' : 'the tab named';
    if (!page || !isOnshapeDocument(page.link.url())) return { code: 'not-available', message: `${title} works in an Onshape document, and ${pageId === undefined ? 'the active tab is not one' : 'the tab named is not one, or has no page yet'}.` };
    const revision = this.#source().find((p) => p.id === pkg)?.revision;
    if (revision !== undefined && page.failed.get(pkg)?.revision === revision) return { code: 'not-available', message: `${title} cannot run: ${this.#names(pkg)} failed as it started in ${where}.` };
    if (revision === undefined || page.started.get(pkg) !== revision) return { code: 'not-available', message: `${title} cannot run yet: ${this.#names(pkg)} has not started in ${where}.` };
    // Until the document opens, or with no btTs, cadflow cannot tell its kind, and no tab is told it is the wrong place.
    const opening = { code: 'not-available', message: `${title} cannot run yet: the document in ${where} has not opened.` };
    if (page.place === 'none') return opening;
    const inPlace = places.includes('onshape') || places.includes(page.place as Place);
    // The document model comes a while before its tab, which reads as 'onshape' until then.
    if (!inPlace && page.place === 'onshape' && this.#opening.has(page.link.id)) return opening;
    return inPlace ? undefined : { code: 'wrong-place', message: `${title} works in ${places.map((at) => placeNames[at]).join(', ')}, not in ${where}.` };
  }

  /** Whether a package's panel is open in a page, the tab on screen unless named. */
  panelOpen(pkg: string, id: string, pageId?: number): boolean {
    return (pageId === undefined ? this.#activePage() : this.#pages.get(pageId))?.panels.get(pkg)?.has(id) ?? false;
  }

  /** What the packages started in the tab on screen show in the shell's top row, in the person's order. */
  topRow(): { package: string; item: TopRowItem }[] {
    const page = this.#activePage();
    if (!page) return [];
    return this.#source().flatMap((p) => {
      const item = page.topRow.get(p.id);
      return item && page.started.get(p.id) === p.revision ? [{ package: p.id, item }] : [];
    });
  }

  /** What the step of changes running in the tab on screen has done, from 0 to 1, said for the person. */
  step(): { text: string; done: number } | null {
    const step = this.#activePage()?.step;
    if (!step) return null;
    const who = step.package === 'outside' ? 'An outside program' : this.#names(step.package);
    const where = step.place === 'partStudio' ? 'the Part Studio' : 'the Assembly';
    return { text: `${who} is changing ${where}: ${step.done} of ${step.of}`, done: step.of === 0 ? 0 : step.done / step.of };
  }

  /** Asks the step running in a page, the tab on screen unless named, to stop before its next change, and answers whether one runs. */
  stopStep(pageId: number | null = this.activeId()): boolean {
    const page = pageId === null ? undefined : this.#pages.get(pageId);
    if (!page?.step) return false;
    page.link.send({ type: 'stopStep' });
    return true;
  }

  #commandsOf(pkg: string): string[] {
    return this.#source().find((p) => p.id === pkg)?.commands.map((c) => c.id) ?? [];
  }

  /** Whether the tab on screen shows an Onshape document, where packages run. */
  onDocument(): boolean {
    const page = this.#activePage();
    return page !== undefined && isOnshapeDocument(page.link.url());
  }

  /** The page on screen now, for a command to run in later, after its chain. */
  activeId(): number | null {
    return this.#activePage()?.link.id ?? null;
  }

  /**
   * Where a command asked for now acts, in a page, the tab on screen unless named: the page, which
   * load of it, and where in Onshape it is. Null when there is no such page.
   */
  target(pageId: number | null = this.activeId()): PageTarget | null {
    const page = pageId === null ? undefined : this.#pages.get(pageId);
    return page ? { page: page.link.id, load: page.generation, place: placeOf(page.link.url()) } : null;
  }

  /**
   * Runs a package's command and answers what it gave back: in the page it was asked for in, or
   * the tab on screen. Given where it was asked for, it runs only if the page is still there: a
   * page that loaded again or moved to another element would be a different target, so it refuses.
   */
  run(pkg: string, command: string, args: JsonObject, at: PageTarget | null = this.target(), from?: string): Promise<unknown> {
    const page = at === null ? undefined : this.#pages.get(at.page);
    // A tab whose process went says so, as any call into it does.
    if (at && page && !this.#gone.has(at.page)) {
      // A page loading again counts its load only once it is ready, so one still loading has changed too.
      const loaded = !page.ready || page.generation !== at.load;
      if (loaded || placeOf(page.link.url()) !== at.place) {
        return Promise.reject(new OperationError('target-changed', `The tab ${loaded ? 'loaded again' : 'moved to another element'} after the command was asked for, so it did not run there.`));
      }
    }
    return this.#ask(at?.page ?? null, this.#names(pkg), command, false, (call) => ({ type: 'run', call, package: pkg, command, args, ...(from === undefined ? {} : { from }) }));
  }

  /**
   * Calls a package's function in the tab on screen for an outside program, or for a
   * package's host code, named as `caller`, with the page's error codes.
   */
  callFunction(id: string, args: JsonObject, caller?: string): Promise<unknown> {
    return this.#ask(this.activeId(), id, id, true, (call) => ({ type: 'call', call, function: id, args, ...(caller ? { caller } : {}) }));
  }

  /**
   * Runs code in a package's world in a page for an outside program, and answers what it returned
   * as `{ result }`, or what it threw as `{ error }`.
   */
  evaluate(pageId: number, pkg: string, code: string): Promise<Evaluation> {
    const page = this.#pages.get(pageId);
    if (!page || !isOnshapeDocument(page.link.url())) return Promise.reject(new OperationError('not-available', 'The tab is not an Onshape document, where packages run.'));
    return this.#ask(pageId, this.#names(pkg), 'the code', true, (call) => ({ type: 'eval', call, package: pkg, code })) as Promise<Evaluation>;
  }

  #ask(pageId: number | null, name: string, what: string, keepCode: boolean, message: (call: number) => MainToPage): Promise<unknown> {
    const page = pageId === null ? undefined : this.#pages.get(pageId);
    if (!page) return Promise.reject(new OperationError('not-available', pageId === null ? 'No tab is open.' : 'The tab it was asked for in closed.'));
    if (this.#gone.has(page.link.id)) return Promise.reject(new OperationError('failed', `${name}: the tab stopped working. Call again once it has loaded again.`));
    const call = this.#nextCall++;
    // Work an outside program asked for says which programs it is for, so its changes wait for the person.
    const programs = programsNow();
    const sent = message(call);
    return new Promise((resolve, reject) => {
      // The package whose code answers it, so its time stops while that package has the person busy.
      const pkg = sent.type === 'run' || sent.type === 'eval' ? sent.package : sent.type === 'call' ? this.#source().find((p) => p.functions.some((f) => f.id === sent.function))?.id : undefined;
      let left = longestRun;
      let since = 0;
      const entry = { page: page.link.id, pkg, resolve, reject, timer: undefined as NodeJS.Timeout | undefined, held: false, expire: () => {}, stop: () => {}, name, keepCode, outside: programs };
      // Its time is counted while nothing it waits on waits for the person.
      entry.expire = () => {
        clearTimeout(entry.timer);
        since = performance.now();
        entry.timer = setTimeout(() => {
          this.#calls.delete(call);
          this.#wake(entry.page);
          reject(new OperationError('failed', `${name}: ${what} did not finish within ${longestRun / 1000} seconds.`));
        }, left);
      };
      entry.stop = () => {
        clearTimeout(entry.timer);
        left = Math.max(0, left - (performance.now() - since));
      };
      if (this.#waits(entry)) entry.held = true;
      else entry.expire();
      this.#calls.set(call, entry);
      this.#wake(entry.page);
      page.link.send(programs.length > 0 && (sent.type === 'run' || sent.type === 'call' || sent.type === 'eval') ? { ...sent, outside: [...programs] } : sent);
    });
  }

  /** Why a package is off in some tab, for its current code. */
  failure(pkg: string): Failure | undefined {
    const revision = this.#source().find((p) => p.id === pkg)?.revision;
    for (const page of this.#pages.values()) {
      const failed = page.failed.get(pkg);
      if (failed && failed.revision === revision) return failed;
    }
    return undefined;
  }

  failureProblems(): Problem[] {
    return this.#source().flatMap((p) => {
      const failed = this.failure(p.id);
      return failed ? [{ file: failed.file ?? p.file, ...(failed.line ? { line: failed.line } : {}), message: `${p.name} was turned off: ${failed.message}`, package: p.id }] : [];
    });
  }

  /** Whether Onshape has opened the document in the page, so a call of it answers without waiting. */
  opened(id: number): boolean {
    const page = this.#pages.get(id);
    return page !== undefined && page.ready && page.checks !== null && !this.#opening.has(id);
  }

  checks(id: number): { place: PagePlace; tested: boolean; checks: Check[] } | null {
    const page = this.#pages.get(id);
    return page ? { place: page.place, tested: page.checks !== null, checks: page.checks ?? [] } : null;
  }

  #activePage(): PageState | undefined {
    const id = this.#active();
    return id === null ? undefined : this.#pages.get(id);
  }

  // Sends a page the packages it should run, and answers whether it did. A package the person
  // turned off, or one left behind as the page leaves the documents, may have code still running
  // there (timers, listeners) that nothing can stop, so that page loads again instead.
  // A package that is still on but changed or broke, as while a developer rebuilds it, is stopped
  // or restarted in place, so the document stays open.
  #send(page: PageState): boolean {
    const onshape = isOnshapeDocument(page.link.url());
    const packages = onshape ? this.#source() : [];
    const allowed = new Set(onshape ? this.#on() : []);
    const dropped = [...page.given].filter((id) => !allowed.has(id));
    if (dropped.length > 0) {
      this.#log('info', 'cadflow', `A tab reloads to stop the code of ${dropped.join(', ')}.`);
      this.#endCalls(page.link.id, 'the tab loaded again to stop a package that was turned off.');
      page.ready = false;
      page.given.clear();
      page.started.clear();
      // A page that loads again twice keeps what it was already waiting to hear.
      page.waiting ??= [];
      page.link.reload();
      return false;
    }
    for (const p of packages) page.given.add(p.id);
    if (page.given.size === 0) page.waiting = null;
    page.link.send({ type: 'packages', packages, hosts: onshape ? this.#hosts() : [], onshape });
    return true;
  }

  // The same failure in many tabs is said once.
  #announce(checks: Check[]): void {
    const failed = checks.filter((check) => !check.ok);
    if (failed.length === 0) return this.#log('info', 'toolkit', `The self-test found everything: ${checks.map((c) => c.piece).join(', ')}.`);
    const key = failed.map((check) => check.piece).join(', ');
    if (this.#announced.has(key)) return;
    this.#announced.add(key);
    this.#log('warn', 'toolkit', `Onshape's page has changed; these are off: ${failed.map((c) => `${c.piece} (${c.message ?? 'not found'})`).join('; ')}`);
    this.say(`Part of the toolkit is off because Onshape's page has changed (${key}). Packages that use it will say so. Onshape itself is fine.`, 'warning');
  }

  /**
   * The progress notes packages' hosts show, for every page to show. A note that begins or goes
   * shows at once; a host's code may update one many times a second, so the pages hear updates at
   * most a few times a second.
   */
  hostTasks(tasks: HostTaskNote[]): void {
    const ids = (list: HostTaskNote[]) => list.map((task) => task.id).join('\0');
    const changed = JSON.stringify(tasks) !== JSON.stringify(this.#hostTasks);
    const beganOrWent = ids(tasks) !== ids(this.#hostTasks);
    this.#hostTasks = tasks;
    const send = () => {
      clearTimeout(this.#hostTasksTimer);
      this.#hostTasksTimer = undefined;
      for (const page of this.#pages.values()) if (page.ready) page.link.send({ type: 'hostTasks', tasks: this.#hostTasks });
    };
    if (beganOrWent) return send();
    if (!changed || this.#hostTasksTimer) return;
    this.#hostTasksTimer = setTimeout(send, hostTasksEvery);
    this.#hostTasksTimer.unref?.();
  }

  /** Shows one quiet message in the shell for a few seconds. */
  say(text: string, tone: 'info' | 'warning'): void {
    this.notice = { text, tone };
    clearTimeout(this.#noticeTimer);
    this.#noticeTimer = setTimeout(() => {
      this.notice = null;
      this.#onChange();
    }, noticeShown);
    this.#noticeTimer.unref?.();
    this.#onChange();
  }
}
