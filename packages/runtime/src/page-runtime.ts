import type { MainToPage, PageMessage, PagePackage, PagePlace } from '@cadflow/contracts/page';
import type { SettingValue } from '@cadflow/contracts/shell';
import { onshapePage, type OnshapePage, type ToolkitAnswer } from '@cadflow/toolkit/onshape-page';

/** What the page runtime needs from Electron in a tab's preload; a test gives its own. */
export interface PageHost {
  send(message: PageMessage): void;
  onMessage(listener: (message: MainToPage) => void): void;
  /** Runs `onshapePage` in the page's own world and answers it. */
  toolkit(make: typeof onshapePage, fail: string[]): OnshapePage;
  /** Makes a new isolated world, gives it `api` as `__cadflowRaw`, and runs the scripts in it in order. */
  world(id: number, name: string, api: RawApi, scripts: { code: string; url: string }[]): Promise<void>;
}

/** The object a package's world gets. The bootstrap below wraps it into `cadflow`. */
export interface RawApi {
  handle(command: string, fn: (...args: unknown[]) => unknown): ToolkitAnswer;
  setting(id: string): ToolkitAnswer;
  onSettings(fn: (values: Record<string, SettingValue>) => void): void;
  toolkit(name: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
  notify(text: string): ToolkitAnswer;
  log(text: string): void;
  failed(message: string, stack: string): void;
  /** The bootstrap hands over how to clear what the package's code set going, for when it stops. */
  onStop(fn: () => void): void;
}

/**
 * The page code as a tab runs it: the body of a function, so its own directives such as "use strict"
 * apply, guarded, with its first line still its first line.
 */
export function guardCode(code: string): string {
  return `try{(function(){${code}\n}).call(globalThis)}catch(error){__cadflowRaw.failed(String(error && error.message || error), String(error && error.stack || ''))}`;
}

// Runs first in each package's world: the `cadflow` a package uses, with errors that carry a
// `code` (a copied error keeps only its message on the way between worlds). It also keeps track of
// the timers, animation frames, event listeners and mutation observers the package's code starts,
// so that stopping the package, after a failed start or a rebuild, ends them too. Each world has
// its own copies of these functions, so this changes nothing for the page or another package. Code
// that means harm can get round it; turning a package off reloads the tab instead.
const bootstrap = `(() => {
  const raw = globalThis.__cadflowRaw;
  const ends = new Set();
  const track = (end) => { ends.add(end); return () => ends.delete(end); };
  // Once stopped, the package's code may still run from a promise already queued; it starts nothing new.
  let stopped = false;
  const g = globalThis;
  if (typeof g.setTimeout === 'function') {
    const [set, clear, every, stopEvery] = [g.setTimeout, g.clearTimeout, g.setInterval, g.clearInterval];
    const timers = new Map();
    g.setTimeout = (fn, ms, ...args) => { if (stopped) return 0; const id = set(() => { timers.delete(id); if (typeof fn === 'function') fn(...args); }, ms); timers.set(id, clear); return id; };
    g.clearTimeout = (id) => { timers.delete(id); clear(id); };
    g.setInterval = (fn, ms, ...args) => { if (stopped) return 0; const id = every(fn, ms, ...args); timers.set(id, stopEvery); return id; };
    g.clearInterval = (id) => { timers.delete(id); stopEvery(id); };
    track(() => { for (const [id, end] of timers) end(id); timers.clear(); });
  }
  if (typeof g.requestAnimationFrame === 'function') {
    const [ask, cancel] = [g.requestAnimationFrame, g.cancelAnimationFrame];
    const frames = new Set();
    g.requestAnimationFrame = (fn) => { if (stopped) return 0; const id = ask((time) => { frames.delete(id); fn(time); }); frames.add(id); return id; };
    g.cancelAnimationFrame = (id) => { frames.delete(id); cancel(id); };
    track(() => { for (const id of frames) cancel(id); frames.clear(); });
  }
  if (typeof g.EventTarget === 'function') {
    const proto = g.EventTarget.prototype;
    const [add, remove] = [proto.addEventListener, proto.removeEventListener];
    // Held weakly: a listener lives as long as its target holds it, and an element Onshape takes
    // out of the page must be free to go. Gone entries are dropped as more are added.
    const added = new Set();
    let adds = 0;
    const capture = (options) => Boolean(typeof options === 'object' && options !== null ? options.capture : options);
    const live = (entry) => { const target = entry.target.deref(); const listener = entry.listener.deref(); return target && listener ? [target, listener] : null; };
    const prune = () => { for (const entry of added) if (!live(entry)) added.delete(entry); };
    proto.addEventListener = function (type, listener, options) {
      if (stopped) return;
      if (listener && (typeof listener === 'function' || typeof listener === 'object')) {
        // The capture flag is read now: the package may change its options object later.
        added.add({ target: new WeakRef(this), listener: new WeakRef(listener), type, capture: capture(options) });
        if (++adds % 200 === 0) prune();
      }
      return add.call(this, type, listener, options);
    };
    proto.removeEventListener = function (type, listener, options) {
      for (const entry of added) {
        const found = live(entry);
        if (!found) added.delete(entry);
        else if (found[0] === this && found[1] === listener && entry.type === type && entry.capture === capture(options)) added.delete(entry);
      }
      return remove.call(this, type, listener, options);
    };
    track(() => { for (const entry of added) { const found = live(entry); if (found) remove.call(found[0], entry.type, found[1], entry.capture); } added.clear(); });
  }
  if (typeof g.MutationObserver === 'function') {
    const Original = g.MutationObserver;
    const made = new Set();
    // Tracked only while it observes.
    g.MutationObserver = class extends Original {
      #ref = new WeakRef(this);
      observe(...args) { if (stopped) return; made.add(this.#ref); super.observe(...args); }
      disconnect() { made.delete(this.#ref); super.disconnect(); }
    };
    track(() => { for (const ref of made) ref.deref()?.disconnect(); made.clear(); });
  }
  raw.onStop(() => { stopped = true; for (const end of ends) { try { end(); } catch {} } });
  const unwrap = (answer) => {
    if (answer && answer.error) { const error = new Error(answer.error.message); error.code = answer.error.code; throw error; }
    return answer ? answer.value : undefined;
  };
  const toolkit = (name, args) => Promise.resolve().then(() => raw.toolkit(name, args || {})).then(unwrap);
  globalThis.cadflow = Object.freeze({
    commands: Object.freeze({ handle: (id, fn) => { unwrap(raw.handle(String(id), fn)); } }),
    settings: Object.freeze({ get: (id) => unwrap(raw.setting(String(id))), onChange: (fn) => { raw.onSettings(fn); } }),
    document: Object.freeze({ info: () => toolkit('document.info') }),
    partStudio: Object.freeze({ features: () => toolkit('partStudio.features') }),
    view: Object.freeze({ turnTo: (view) => toolkit('view.turnTo', { view }), fit: () => toolkit('view.fit') }),
    notify: (text) => { unwrap(raw.notify(String(text))); },
    log: (...parts) => { raw.log(parts.map(String).join(' ')); },
  });
})();`;

interface Running {
  pkg: PagePackage;
  alive: boolean;
  handlers: Map<string, (...args: unknown[]) => unknown>;
  listeners: ((values: Record<string, SettingValue>) => void)[];
  settings: Record<string, SettingValue>;
  stops: (() => void)[];
}

const off = (name: string) => ({ error: { code: 'off', message: `${name} is turned off.` } });
// How often, and how long, a page waits for Onshape to open its document before the self-test.
const readyEvery = 500;
const readyFor = 60_000;
// After the address changes inside Onshape, how long the tab on screen may take to change.
const placeEvery = 250;
const placeFor = 5000;
// How long the self-test keeps looking for a piece that Onshape mounts after the tab, such as the
// 3D view, before it turns that piece off.
const settleFor = 10_000;

/**
 * The part of cadflow in each tab. In an Onshape document it starts each package that is on in
 * a world of its own (PRD X4), gives it the toolkit, runs its commands for the main process and
 * reports the place on screen and what the self-test found.
 */
export function startPage(host: PageHost): void {
  const running = new Map<string, Running>();
  // Code that failed as it started is not run again in this page, so what it left behind does not
  // pile up; a new revision gets a new try.
  const failedHere = new Set<string>();
  let nextWorld = 1000;
  let toolkit: OnshapePage | null = null;
  let document = false;
  let place: PagePlace = 'none';
  let watching: ReturnType<typeof setTimeout> | undefined;

  // Each kind of place is tested once, when Onshape has its tab on screen. A piece still missing
  // then is looked for again for a while, since some come late, and only then turned off.
  const tested = new Set<PagePlace>();
  const testUntil = new Map<PagePlace, number>();
  let retest: ReturnType<typeof setTimeout> | undefined;
  function check(): void {
    if (!toolkit) return;
    const now = toolkit.place();
    if (now !== place) {
      place = now;
      host.send({ type: 'place', place });
    }
    if (place === 'none' || tested.has(place)) return;
    const pending = testUntil.get(place);
    // Not ready: wait, but a test already under way still ends on time.
    if (!toolkit.ready() && (pending === undefined || Date.now() < pending)) {
      if (pending !== undefined) {
        clearTimeout(retest);
        retest = setTimeout(check, readyEvery);
      }
      return;
    }
    const until = pending ?? Date.now() + settleFor;
    testUntil.set(place, until);
    if (toolkit.selfTest(false).every((found) => found.ok) || Date.now() >= until) {
      tested.add(place);
      host.send({ type: 'checks', checks: toolkit.selfTest(true) });
      return;
    }
    clearTimeout(retest);
    retest = setTimeout(check, readyEvery);
  }

  // Looks for the document every so often until it opens or the time is up, then tests once.
  function waitForDocument(every: number, until: number, then: () => void): void {
    clearTimeout(watching);
    const tick = () => {
      if (!document) return;
      if (toolkit?.ready() || Date.now() >= until) return then();
      watching = setTimeout(tick, every);
    };
    tick();
  }

  // Looks at the place for a while after the address changes, since Onshape switches its tab after.
  function watchPlace(): void {
    clearTimeout(watching);
    const until = Date.now() + placeFor;
    const tick = () => {
      if (!document) return;
      check();
      if (Date.now() < until) watching = setTimeout(tick, placeEvery);
    };
    tick();
  }

  function stop(run: Running): void {
    if (!run.alive) return;
    run.alive = false;
    run.handlers.clear();
    run.listeners = [];
    for (const end of run.stops) {
      try {
        end();
      } catch {
        // Clearing up is best effort; the bridge is already cut.
      }
    }
    // A late answer from a run already replaced must not take its replacement away.
    if (running.get(run.pkg.id) === run) running.delete(run.pkg.id);
  }

  function start(pkg: PagePackage): void {
    const run: Running = { pkg, alive: true, handlers: new Map(), listeners: [], settings: { ...pkg.settings }, stops: [] };
    running.set(pkg.id, run);
    const url = `cadflow-package:///${pkg.file}`;
    let failed = false;
    const api: RawApi = {
      handle(command, fn) {
        if (!run.alive) return off(pkg.name);
        if (!command.startsWith(`${pkg.id}.`)) return { error: { code: 'not-yours', message: `${command} is not one of ${pkg.id}'s commands.` } };
        run.handlers.set(command, fn);
        return { value: undefined };
      },
      setting(id) {
        if (!run.alive) return off(pkg.name);
        if (!Object.hasOwn(run.settings, id)) return { error: { code: 'setting-not-found', message: `${pkg.id} has no setting named ${id}.` } };
        return { value: run.settings[id] };
      },
      onSettings(fn) {
        if (run.alive) run.listeners.push(fn);
      },
      toolkit(name, args) {
        if (!run.alive) return off(pkg.name);
        if (!toolkit) return { error: { code: 'not-available', message: 'The toolkit is not ready in this tab.' } };
        return toolkit.call(name, args);
      },
      notify(text) {
        if (!run.alive) return off(pkg.name);
        host.send({ type: 'notice', package: pkg.id, text });
        return { value: undefined };
      },
      log(text) {
        if (run.alive) host.send({ type: 'log', package: pkg.id, level: 'info', message: text });
      },
      onStop(fn) {
        run.stops.push(fn);
      },
      failed(message, stack) {
        if (!run.alive) return;
        failed = true;
        failedHere.add(`${pkg.id}@${pkg.revision}`);
        const line = Number(new RegExp(`${url.replaceAll(/[.*+?^${}()|[\]\\/]/g, '\\$&')}:(\\d+)`).exec(stack)?.[1]);
        stop(run);
        host.send({ type: 'failed', package: pkg.id, revision: pkg.revision, message, ...(line > 0 ? { line } : {}) });
      },
    };
    host.world(nextWorld++, pkg.id, api, [{ code: bootstrap, url: 'cadflow-package:///bootstrap.js' }, { code: guardCode(pkg.code), url }]).then(
      () => {
        if (!failed && run.alive) host.send({ type: 'started', package: pkg.id, revision: pkg.revision });
      },
      (error: unknown) => api.failed(String(error), ''),
    );
  }

  async function runCommand(call: number, pkg: string, command: string): Promise<void> {
    const run = running.get(pkg);
    const fn = run?.handlers.get(command);
    if (!run || !fn) {
      host.send({ type: 'error', call, code: 'no-handler', message: `${command} has no code in this tab: the package did not hand it to cadflow.commands.handle.` });
      return;
    }
    try {
      const value: unknown = await fn();
      // Answers travel as JSON.
      host.send({ type: 'result', call, ...(value === undefined ? {} : { value: JSON.parse(JSON.stringify(value)) as never }) });
    } catch (error) {
      const code = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : 'failed';
      // An error from a package's world is not an Error of this one.
      const text = (error as { message?: unknown })?.message;
      host.send({ type: 'error', call, code, message: typeof text === 'string' ? text : String(error) });
    }
  }

  host.onMessage((message) => {
    switch (message.type) {
      case 'packages': {
        document = message.onshape;
        if (document && !toolkit) {
          toolkit = host.toolkit(onshapePage, message.toolkit.fail);
          waitForDocument(readyEvery, Date.now() + readyFor, () => {
            check();
            if (toolkit?.ready()) return;
            // Onshape never got ready: what is missing is reported all the same (PRD S4).
            if (tested.size === 0 && document && toolkit) {
              tested.add(place);
              host.send({ type: 'checks', checks: toolkit.selfTest() });
            }
          });
        }
        const wanted = new Map(message.packages.map((p) => [p.id, p]));
        for (const run of running.values()) if (wanted.get(run.pkg.id)?.revision !== run.pkg.revision) stop(run);
        for (const pkg of message.packages) if (!running.has(pkg.id) && !failedHere.has(`${pkg.id}@${pkg.revision}`)) start(pkg);
        break;
      }
      case 'settings': {
        const run = running.get(message.package);
        if (!run) break;
        run.settings = { ...message.values };
        for (const listener of run.listeners) {
          try {
            listener({ ...run.settings });
          } catch (error) {
            host.send({ type: 'log', package: run.pkg.id, level: 'error', message: `A settings listener failed: ${String(error)}` });
          }
        }
        break;
      }
      case 'run':
        void runCommand(message.call, message.package, message.command);
        break;
      case 'navigated':
        if (toolkit) watchPlace();
        break;
    }
  });
  host.send({ type: 'hello' });
}
