import { z } from 'zod';
import type { Problem } from '@cadflow/contracts/operations';
import type { Place, toolkitCheck } from '@cadflow/contracts/package';
import { pageMessage, type MainToPage, type PagePackage, type PagePlace } from '@cadflow/contracts/page';
import type { SettingValue } from '@cadflow/contracts/shell';
import { OperationError } from './operations.ts';

type Check = z.infer<typeof toolkitCheck>;
type Level = 'info' | 'warn' | 'error';

/** One tab's page, as the main process reaches it. */
export interface PageLink {
  id: number;
  url(): string;
  send(message: MainToPage): void;
  /** Loads the page again: the only way to stop code a package started in it. */
  reload(): void;
}

interface PageState {
  link: PageLink;
  /** The page runtime said hello, so it is listening. */
  ready: boolean;
  place: PagePlace;
  checks: Check[] | null;
  /** The packages whose code this page was given, which may still be running there. */
  given: Set<string>;
  started: Map<string, number>;
  failed: Map<string, { revision: number; message: string; line?: number }>;
}

/** Package code runs only in Onshape documents, never on the sign-in page or other sites (PRD X6). */
export function isOnshapeDocument(url: string): boolean {
  return /^https:\/\/([a-z0-9-]+\.)?onshape\.com\/documents\/[0-9a-f]{24}(\/|$)/.test(url);
}

// A command that has not answered by then has failed; the page may have hung.
const longestRun = 60_000;
const noticeShown = 8000;

/**
 * The tabs where packages run: what each was sent, which packages started there, the place it
 * shows and what its toolkit found. Commands of packages run in the tab on screen.
 */
export class PackagePages {
  readonly #pages = new Map<number, PageState>();
  readonly #source: () => PagePackage[];
  readonly #on: () => string[];
  readonly #toolkitFail: string[];
  readonly #log: (level: Level, source: string, message: string) => void;
  readonly #onChange: () => void;
  readonly #names: (id: string) => string;
  #active: () => number | null = () => null;
  #calls = new Map<number, { page: number; resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout; name: string }>();
  #nextCall = 1;
  #announced = new Set<string>();
  #noticeTimer: NodeJS.Timeout | undefined;
  notice: { text: string; tone: 'info' | 'warning' } | null = null;

  constructor(options: {
    source: () => PagePackage[];
    /** The packages the person turned on, whether or not they can run now. */
    on: () => string[];
    toolkitFail: string[];
    log: (level: Level, source: string, message: string) => void;
    onChange: () => void;
    names: (id: string) => string;
  }) {
    this.#source = options.source;
    this.#on = options.on;
    this.#toolkitFail = options.toolkitFail;
    this.#log = options.log;
    this.#onChange = options.onChange;
    this.#names = options.names;
  }

  /** Which page is on screen. */
  setActive(active: () => number | null): void {
    this.#active = active;
  }

  attach(link: PageLink): void {
    this.#pages.set(link.id, { link, ready: false, place: 'none', checks: null, given: new Set(), started: new Map(), failed: new Map() });
  }

  detach(id: number): void {
    this.#pages.delete(id);
    this.#endCalls(id, 'the tab closed before the command finished.');
    this.#onChange();
  }

  #endCalls(page: number, why: string): void {
    for (const [call, pending] of this.#calls) {
      if (pending.page !== page) continue;
      this.#calls.delete(call);
      clearTimeout(pending.timer);
      pending.reject(new OperationError('failed', `${pending.name}: ${why}`));
    }
  }

  /**
   * The page went to another address within the same document. A page that loads a new document
   * needs nothing: the old document's code went with it, and the new one says hello.
   */
  navigated(id: number): void {
    const page = this.#pages.get(id);
    if (!page?.ready) return;
    if (this.#send(page)) page.link.send({ type: 'navigated' });
  }

  /** Sends every page the packages that are on now. */
  sync(): void {
    for (const page of this.#pages.values()) if (page.ready) this.#send(page);
    this.#onChange();
  }

  pushSettings(pkg: string, values: Record<string, SettingValue>): void {
    for (const page of this.#pages.values()) {
      if (page.ready && isOnshapeDocument(page.link.url())) page.link.send({ type: 'settings', package: pkg, values });
    }
  }

  /** A message from a page, checked here: a page runs Onshape's code and every package's. */
  receive(id: number, raw: unknown): void {
    const page = this.#pages.get(id);
    const parsed = pageMessage.safeParse(raw);
    if (!page || !parsed.success) return;
    const message = parsed.data;
    const current = (pkg: string) => this.#source().find((p) => p.id === pkg)?.revision;
    switch (message.type) {
      case 'hello':
        this.#endCalls(id, 'the tab loaded again before the command finished.');
        page.ready = true;
        page.given.clear();
        page.started.clear();
        page.failed.clear();
        page.checks = null;
        page.place = 'none';
        this.#send(page);
        break;
      case 'place':
        page.place = message.place;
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
        break;
      case 'failed': {
        if (message.revision !== current(message.package)) return;
        page.failed.set(message.package, { revision: message.revision, message: message.message, ...(message.line ? { line: message.line } : {}) });
        page.started.delete(message.package);
        const file = this.#source().find((p) => p.id === message.package)?.file;
        this.#log('error', message.package, `${message.message} (${file}${message.line ? ` line ${message.line}` : ''})`);
        this.say(`${this.#names(message.package)} was turned off in this tab: ${message.message}`, 'warning');
        break;
      }
      case 'result':
      case 'error': {
        const pending = this.#calls.get(message.call);
        if (!pending || pending.page !== id) return;
        this.#calls.delete(message.call);
        clearTimeout(pending.timer);
        if (message.type === 'result') pending.resolve(message.value);
        else pending.reject(new OperationError('failed', `${pending.name}: ${message.message}`));
        return;
      }
      case 'log':
        this.#log(message.level, message.package, message.message);
        return;
      case 'notice':
        if (current(message.package) === undefined) return;
        this.say(`${this.#names(message.package)}: ${message.text}`, 'info');
        return;
    }
    this.#onChange();
  }

  /** Whether a package's command can run in the tab on screen (PRD P6). */
  canRun(pkg: string, places: readonly Place[]): boolean {
    const page = this.#activePage();
    if (!page || !isOnshapeDocument(page.link.url())) return false;
    const revision = this.#source().find((p) => p.id === pkg)?.revision;
    if (revision === undefined || page.started.get(pkg) !== revision) return false;
    return places.includes('onshape') ? page.place !== 'none' : places.includes(page.place as Place);
  }

  /** Runs a package's command in the tab on screen and answers what it gave back. */
  run(pkg: string, command: string): Promise<unknown> {
    const page = this.#activePage();
    const name = this.#names(pkg);
    if (!page) return Promise.reject(new OperationError('not-available', 'No tab is open.'));
    const call = this.#nextCall++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#calls.delete(call);
        reject(new OperationError('failed', `${name}: ${command} did not finish within ${longestRun / 1000} seconds.`));
      }, longestRun);
      this.#calls.set(call, { page: page.link.id, resolve, reject, timer, name });
      page.link.send({ type: 'run', call, package: pkg, command });
    });
  }

  /** Why a package is off in some tab, for its current code. */
  failure(pkg: string): { message: string; line?: number } | undefined {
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
      return failed ? [{ file: p.file, ...(failed.line ? { line: failed.line } : {}), message: `${p.name} was turned off: ${failed.message}` }] : [];
    });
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
  // there (timers, listeners) that nothing can stop, so that page loads again instead (PRD P3).
  // A package that is still on but changed or broke, as while a developer rebuilds it, is stopped
  // or restarted in place, so the document stays open (V4).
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
      page.link.reload();
      return false;
    }
    for (const p of packages) page.given.add(p.id);
    page.link.send({ type: 'packages', packages, onshape, toolkit: { fail: this.#toolkitFail } });
    return true;
  }

  // The same failure in many tabs is said once (PRD S4).
  #announce(checks: Check[]): void {
    const failed = checks.filter((check) => !check.ok);
    if (failed.length === 0) return this.#log('info', 'toolkit', `The self-test found everything: ${checks.map((c) => c.piece).join(', ')}.`);
    const key = failed.map((check) => check.piece).join(', ');
    if (this.#announced.has(key)) return;
    this.#announced.add(key);
    this.#log('warn', 'toolkit', `Onshape's page has changed; these are off: ${failed.map((c) => `${c.piece} (${c.message ?? 'not found'})`).join('; ')}`);
    this.say(`Part of the toolkit is off because Onshape's page has changed (${key}). Packages that use it will say so. Onshape itself is fine.`, 'warning');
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
