import type { WatchedOutside } from '@cadflow/contracts/events';
import { eventKinds, panelCommands } from '@cadflow/contracts/package';
import {
  listenerFilter,
  packageRequest,
  type CommandEvent,
  type EventName,
  type Frame,
  type HostTaskNote,
  type JsonObject,
  type MainToPage,
  type PackageRequest,
  type PageMessage,
  type PagePackage,
  type PagePlace,
  type RunningHost,
  type TraceEntry,
} from '@cadflow/contracts/page';
import { sameValue, type SettingValue } from '@cadflow/contracts/shell';
import type { ToolkitAnswer } from '@cadflow/toolkit/onshape-base';
import type { Watch } from '@cadflow/toolkit/onshape-page';
import { assemblyKinds, planAssemblyChanges } from '@cadflow/toolkit/assembly-changes';
import type { OnshapeScreen } from '@cadflow/toolkit/onshape-screen';
import type { OnshapePage } from '@cadflow/toolkit/onshape-toolkit';
import { partStudioKinds, planChanges } from '@cadflow/toolkit/part-studio-changes';
import { planVariableStudioChanges, variableStudioKinds } from '@cadflow/toolkit/variable-studio-changes';
import { filletAsked, type ProposalKind } from '@cadflow/contracts/proposals';
import { problemWith } from '@cadflow/contracts/value-type';
import { isJsonObject, jsonCopy, Listeners } from './chain.ts';
import { codeUrl, framesOf, guardCode } from './package-code.ts';
import { callFunction, commandArgsNotAnObject, mayReach, ownerOf, startOrder, type FunctionAnswer, type Offering } from './functions.ts';
import { PageScreen, type PageDom } from './page-screen.ts';
import type { IconNode, ScreenRaw } from './screen-types.ts';
import { lengthsCode } from './lengths.ts';
import { styleRefusal, worldPolicy } from './world-policy.ts';

/** What code run for an outside program gave: its value as JSON text, what it threw, or why cadflow could not finish it. */
type Evaluated = { json?: string } | { thrown: { code: string; message: string; stack: string } } | { failed: string };

/** What the page runtime needs from Electron in a tab's preload; a test gives its own. */
export interface PageHost {
  /** The page's origin, which a relative address in a package's style names. */
  origin: string;
  send(message: PageMessage): void;
  onMessage(listener: (message: MainToPage) => void): void;
  /** Starts the toolkit, `onshapeToolkit`, in the page's own world. */
  toolkit(): { toolkit: OnshapePage; screen: OnshapeScreen };
  /** Makes a new isolated world under `policy`, gives it `api` as `__cadflowRaw`, and runs the scripts in it in order. */
  world(id: number, name: string, api: RawApi | CadflowRaw, scripts: { code: string; url: string }[], policy: string): Promise<void>;
  /** Runs one more script in a world `world` made. */
  run(id: number, script: { code: string; url: string }): Promise<void>;
  /**
   * Packages' interfaces: cadflow's screen library, which each package's world runs before its
   * code, Lucide's icons by name, and the page's DOM. A page without it gives packages no screen.
   */
  screen?: { library: string; icon(name: string): IconNode | null; dom: PageDom };
}

/**
 * What cadflow's own world in a tab gets: the screen, a way to hand over how it shows hosts'
 * progress notes, and a way to say the person canceled one.
 */
interface CadflowRaw {
  screen: ScreenRaw;
  serve(show: (tasks: HostTaskNote[]) => void): void;
  cancel(id: string): void;
}

/** The object a package's world gets. The bootstrap below wraps it into `cadflow`. */
interface RawApi {
  /** Takes the code for one of the package's commands, wrapped so it answers instead of throwing. */
  handle(command: string, fn: (args: unknown, info: { package?: string }) => Promise<FunctionAnswer>): ToolkitAnswer;
  /** Runs another package's command, which the package's manifest's needs list, in this tab, as this package. */
  runCommand(id: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
  setting(id: string): ToolkitAnswer;
  /** Adds a handler, answering its id for `off`. The bootstrap wraps the handler: see HandlerAnswer. */
  on(name: string, filter: unknown, handler: RawHandler): ToolkitAnswer;
  off(id: number): void;
  toolkit(name: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
  /** Takes the code for one of the package's functions, wrapped so it answers instead of throwing. */
  offer(id: string, fn: (args: unknown, info: { caller: string }) => Promise<FunctionAnswer>): ToolkitAnswer;
  /** Calls a function, of another package or of cadflow, as this package. */
  call(id: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
  /** Sends one of the package's own events. A before-event's `final` does what it is about. */
  emit(name: string, data: unknown, final?: (event: unknown) => Promise<FunctionAnswer>): ToolkitAnswer | Promise<ToolkitAnswer>;
  notify(text: string): ToolkitAnswer;
  /** Asks cadflow itself for something, such as to change one of the package's settings, through the main process. */
  service(request: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
  /** Proposes a change of that kind to the model on screen, which cadflow keeps as data. */
  propose(kind: string, asked: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
  /** Puts text on the system's clipboard. */
  copy(text: string): ToolkitAnswer;
  /** Why the package may not write this style in the page, or null: see styleRefusal. */
  styles(text: string): string | null;
  log(text: string, level: 'info' | 'warn' | 'error'): void;
  /** An error the package's code threw, or a promise it left failed, that nothing caught. */
  uncaught(message: string, stack: string, promise: boolean): void;
  failed(message: string, stack: string): void;
  /** The bootstrap hands over how to clear what the package's code set going, for when it stops. */
  onStop(fn: () => void): void;
  /** What code run in the world for an outside program gave: its value as JSON text, what it threw, or why it gave nothing. */
  evaluated(call: number, answer: Evaluated): void;
  /** The package's interface: what the screen library in its world calls. */
  screen: ScreenRaw;
}

/**
 * What the bootstrap's wrapper of a package's handler answers. It never throws: an error copied
 * between worlds keeps only its message, so the wrapper says whether the handler let the failure
 * it got from `next` through (`passed`) or failed itself (`threw`).
 */
type HandlerAnswer = { value: unknown } | { passed: true } | { threw: string; stack: string };
type RawNext = (changed?: unknown) => Promise<ToolkitAnswer>;
type RawHandler = (event: unknown, next?: RawNext) => Promise<HandlerAnswer>;

// Runs first in each package's world: the `cadflow` a package uses, with errors that carry a
// `code` (a copied error keeps only its message on the way between worlds). It also keeps track of
// the timers, animation frames, event listeners and mutation observers the package's code starts,
// so that stopping the package, as it is turned off or rebuilt or after a failed start, ends them
// too. Each world has its own copies of these functions, so this changes nothing for the page or
// another package. Code that means harm can get round it, but a stopped package's bridge to
// cadflow is cut, so it keeps only what any script in the page can do.
// cadflow's own world in a tab runs the screen library and this, and nothing of a package's. It
// shows the progress notes of packages' hosts, and says when the person cancels one.
const cadflowBootstrap = `(() => {
  const raw = globalThis.__cadflowRaw;
  const screen = globalThis.__cadflowScreen(raw.screen);
  delete globalThis.__cadflowScreen;
  const hostNotes = new Map();
  const canceled = new Set();
  // All of the hosts' progress notes, each time they change: a note no longer in the list ended.
  raw.serve((tasks) => {
    const now = new Set(tasks.map((task) => task.id));
    for (const [id, note] of hostNotes) if (!now.has(id)) { hostNotes.delete(id); note.end(); }
    for (const id of canceled) if (!now.has(id)) canceled.delete(id);
    for (const task of tasks) {
      if (canceled.has(task.id)) continue;
      // A note that cannot show leaves the others alone.
      try {
        let note = hostNotes.get(task.id);
        if (!note) {
          const onCancel = () => { hostNotes.delete(task.id); canceled.add(task.id); raw.cancel(task.id); };
          note = screen.progress(task.text, task.cancelable ? { onCancel } : {});
          hostNotes.set(task.id, note);
        }
        note.update(task.text, task.done);
      } catch {}
    }
  });
})();`;

const bootstrap = `(() => {
  const raw = globalThis.__cadflowRaw;
  const ends = new Set();
  const track = (end) => { ends.add(end); return () => ends.delete(end); };
  // Once stopped, the package's code may still run from a promise already queued; it starts nothing new.
  let stopped = false;
  const g = globalThis;
  // The package's console writes to cadflow's log as well as the tab's. Nothing here throws into the page.
  const words = (parts) => parts.map((part) => { try { return String(part); } catch { return '[unprintable]'; } }).join(' ');
  for (const [method, level] of [['log', 'info'], ['info', 'info'], ['debug', 'info'], ['warn', 'warn'], ['error', 'error']]) {
    const shown = g.console[method];
    g.console[method] = function (...parts) {
      try { raw.log(words(parts), level); } catch {}
      return shown.apply(this, parts);
    };
  }
  // A world hears only the errors its own code threw and the promises its own code left failed,
  // never Onshape's, so each it hears is the package's. A value with no stack is placed where the
  // event says it was thrown.
  const uncaught = (event, promise) => {
    try {
      const value = promise ? event.reason : (event.error ?? event.message);
      let message = 'It failed.';
      let stack = '';
      try { message = String(value !== null && typeof value === 'object' && 'message' in value ? value.message : value); } catch {}
      try { if (value !== null && typeof value === 'object' && typeof value.stack === 'string') stack = value.stack; } catch {}
      if (!stack && event.filename) stack = event.filename + ':' + event.lineno + ':' + event.colno;
      raw.uncaught(message, stack, promise);
    } catch {}
  };
  g.addEventListener('error', (event) => uncaught(event, false));
  g.addEventListener('unhandledrejection', (event) => uncaught(event, true));
  const [set, clear, every, stopEvery] = [g.setTimeout, g.clearTimeout, g.setInterval, g.clearInterval];
  const timers = new Map();
  g.setTimeout = (fn, ms, ...args) => { if (stopped) return 0; const id = set(() => { timers.delete(id); if (typeof fn === 'function') fn(...args); }, ms); timers.set(id, clear); return id; };
  g.clearTimeout = (id) => { timers.delete(id); clear(id); };
  g.setInterval = (fn, ms, ...args) => { if (stopped) return 0; const id = every(fn, ms, ...args); timers.set(id, stopEvery); return id; };
  g.clearInterval = (id) => { timers.delete(id); stopEvery(id); };
  track(() => { for (const [id, end] of timers) end(id); timers.clear(); });
  const [ask, cancel] = [g.requestAnimationFrame, g.cancelAnimationFrame];
  const frames = new Set();
  g.requestAnimationFrame = (fn) => { if (stopped) return 0; const id = ask((time) => { frames.delete(id); fn(time); }); frames.add(id); return id; };
  g.cancelAnimationFrame = (id) => { frames.delete(id); cancel(id); };
  track(() => { for (const id of frames) cancel(id); frames.clear(); });
  const proto = g.EventTarget.prototype;
  const [add, remove] = [proto.addEventListener, proto.removeEventListener];
  // Held weakly: a listener lives as long as its target holds it, and an element Onshape takes
  // out of the page must be free to go. Gone entries are dropped as more are added.
  const added = new Set();
  let adds = 0;
  const capture = (options) => Boolean(typeof options === 'object' && options !== null ? options.capture : options);
  const held = (entry) => { const target = entry.target.deref(); const listener = entry.listener.deref(); return target && listener ? [target, listener] : null; };
  const prune = () => { for (const entry of added) if (!held(entry)) added.delete(entry); };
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
      const found = held(entry);
      if (!found) added.delete(entry);
      else if (found[0] === this && found[1] === listener && entry.type === type && entry.capture === capture(options)) added.delete(entry);
    }
    return remove.call(this, type, listener, options);
  };
  track(() => { for (const entry of added) { const found = held(entry); if (found) remove.call(found[0], entry.type, found[1], entry.capture); } added.clear(); });
  const Original = g.MutationObserver;
  const made = new Set();
  // Tracked only while it observes.
  g.MutationObserver = class extends Original {
    #ref = new WeakRef(this);
    observe(...args) { if (stopped) return; made.add(this.#ref); super.observe(...args); }
    disconnect() { made.delete(this.#ref); super.disconnect(); }
  };
  track(() => { for (const ref of made) ref.deref()?.disconnect(); made.clear(); });
  // A style loads under the page's policy, not this world's, so each style the package's code
  // writes is checked against its asks first: a style property or attribute, a stylesheet's rules,
  // and HTML set as text. One that would load from a site it did not ask for throws instead.
  const loads = /url|src|image|import|\\\\/i;
  const check = (text) => {
    const css = String(text);
    const refused = loads.test(css) ? raw.styles(css) : null;
    if (refused) throw Object.assign(new Error(refused), { code: 'not-allowed' });
  };
  const own = (proto, key) => (proto ? Object.getOwnPropertyDescriptor(proto, key) : undefined);
  const before = (proto, key, test) => {
    const found = own(proto, key);
    if (typeof found?.value !== 'function') return;
    const original = found.value;
    Object.defineProperty(proto, key, { ...found, value: { [key](...args) { test(...args); return original.apply(this, args); } }[key] });
  };
  const setting = (proto, key, test) => {
    const found = own(proto, key);
    if (found?.set) Object.defineProperty(proto, key, { ...found, set(value) { test.call(this, value); found.set.call(this, value); } });
  };
  // The code gets each style declaration behind a proxy that checks what is written to it. Its
  // methods unwrap the proxy, as the browser's own refuse an object that is not one.
  const declarations = new WeakMap();
  const proxies = new WeakMap();
  const real = (it) => declarations.get(it) ?? it;
  for (const type of [g.CSSStyleDeclaration, g.CSSStyleProperties]) {
    const proto = type?.prototype;
    for (const key of proto ? Object.getOwnPropertyNames(proto) : []) {
      const found = own(proto, key);
      if (key === 'constructor' || !found.configurable) continue;
      if (typeof found.value === 'function') {
        const original = found.value;
        found.value = { [key](...args) { if (key === 'setProperty') check(args[1]); return original.apply(real(this), args); } }[key];
      } else {
        const [get, set] = [found.get, found.set];
        if (get) found.get = function () { return get.call(real(this)); };
        if (set) found.set = function (value) { check(value); set.call(real(this), value); };
      }
      Object.defineProperty(proto, key, found);
    }
  }
  const guarded = (declaration) => {
    if (declaration === null || typeof declaration !== 'object') return declaration;
    let proxy = proxies.get(declaration);
    if (!proxy) {
      proxy = new Proxy(declaration, {
        get: (target, key) => Reflect.get(target, key),
        set: (target, key, value) => { if (typeof key === 'string') check(value); return Reflect.set(target, key, value); },
      });
      proxies.set(declaration, proxy);
      declarations.set(proxy, declaration);
    }
    return proxy;
  };
  // Elements, SVG and MathML elements and CSS rules each have a style of their own.
  for (const name of Object.getOwnPropertyNames(g)) {
    const proto = own(g, name)?.value?.prototype;
    const found = own(proto, 'style');
    if (!found?.get || !found.configurable) continue;
    Object.defineProperty(proto, 'style', { ...found, get() { return guarded(found.get.call(this)); }, ...(found.set ? { set(value) { check(value); found.set.call(this, value); } } : {}) });
  }
  // Of the attributes, only these are read as style: the style attribute, SVG's presentation
  // attributes that take a url(), and HTML's old background, a picture's bare address. Any other,
  // such as a title, may say url( as plain text.
  const styled = /^(style|fill|stroke|filter|mask|clip-path|cursor|marker-(start|mid|end))$/i;
  const attribute = (name, value) => {
    if (/^background$/i.test(String(name))) check('url(' + JSON.stringify(String(value)) + ')');
    else if (styled.test(String(name))) check(value);
  };
  const element = g.Element?.prototype;
  before(element, 'setAttribute', attribute);
  before(element, 'setAttributeNS', (_space, name, value) => attribute(String(name).split(':').pop(), value));
  setting(g.Attr?.prototype, 'value', function (value) { attribute(this.localName, value); });
  for (const key of ['set', 'append']) before(g.StylePropertyMap?.prototype, key, (_property, ...values) => check(values.join(' ')));
  for (const key of ['replaceSync', 'insertRule']) before(g.CSSStyleSheet?.prototype, key, check);
  // replace answers a promise, so its refusal is a rejection, as its other failures are.
  const replace = own(g.CSSStyleSheet?.prototype, 'replace');
  if (typeof replace?.value === 'function') {
    const original = replace.value;
    Object.defineProperty(g.CSSStyleSheet.prototype, 'replace', { ...replace, value: { replace(text) { try { check(text); } catch (error) { return Promise.reject(error); } return original.call(this, text); } }.replace });
  }
  before(g.CSSStyleSheet?.prototype, 'addRule', (_selector, style) => check(style));
  before(g.CSSGroupingRule?.prototype, 'insertRule', check);
  before(g.CSSKeyframesRule?.prototype, 'appendRule', check);
  // HTML set as text is read in an inert template, which loads nothing, for the style attributes it
  // holds. A <style> element a world adds stays under the world's own policy.
  const inner = own(element, 'innerHTML');
  const html = (text) => {
    const markup = String(text);
    if (!loads.test(markup) && !/background/i.test(markup)) return;
    const template = g.document.createElement('template');
    inner.set.call(template, markup);
    for (const node of template.content.querySelectorAll('*')) {
      for (const { localName, value } of node.attributes) attribute(localName, value);
    }
  };
  if (inner?.set && g.document) {
    for (const proto of [element, g.ShadowRoot?.prototype]) {
      setting(proto, 'innerHTML', html);
      before(proto, 'setHTMLUnsafe', html);
      before(proto, 'setHTML', html);
    }
    before(g.Document, 'parseHTMLUnsafe', html);
    setting(element, 'outerHTML', html);
    before(element, 'insertAdjacentHTML', (_where, text) => html(text));
    before(g.Range?.prototype, 'createContextualFragment', html);
    before(g.DOMParser?.prototype, 'parseFromString', html);
  }
  raw.onStop(() => { stopped = true; for (const end of ends) { try { end(); } catch {} } });
  const unwrap = (answer) => {
    if (answer && answer.error) { const error = new Error(answer.error.message); error.code = answer.error.code; throw error; }
    return answer ? answer.value : undefined;
  };
  // A step goes to the tab on screen, which a tab given must be. Given a function, the step comes in
  // the parts it sends with step.change, and it reads the model between them.
  // Every option goes along, so one the step does not take is refused, not passed over.
  const step = (name, changes, options) => {
    const where = options && typeof options === 'object' ? options : {};
    if (typeof changes !== 'function') return toolkit(name, { ...where, changes });
    const parts = changes;
    return toolkit(name, { ...where, run: answering((give) => parts(Object.freeze({ change: (more) => Promise.resolve().then(() => give(more)).then(unwrap) }))) });
  };
  const toolkit = (name, args) => Promise.resolve().then(() => raw.toolkit(name, args || {})).then(unwrap);
  const service = (request) => Promise.resolve().then(() => raw.service(request)).then(unwrap);
  const tabOnly = (name) => () => Promise.reject(Object.assign(new Error("cadflow." + name + " works in your package's own tab, not in page code."), { code: 'not-available' }));
  // Files, the network and programs exist only in host code.
  const hostOnly = (name) => () => Promise.reject(Object.assign(new Error("cadflow." + name + " works in host code, in your package's host, not in page code."), { code: 'not-available' }));
  // A function a package hands cadflow answers instead of throwing, so its error keeps its code.
  const answering = (fn) => (...args) => Promise.resolve().then(() => fn(...args)).then(
    (value) => ({ value }),
    (error) => ({ error: { code: error && typeof error.code === 'string' ? error.code : 'failed', message: String(error && error.message || error), stack: String(error && error.stack || '') } }),
  );
  const fnOnly = (fn, what) => { if (typeof fn !== 'function') { const error = new TypeError('Give ' + what + ' a function.'); error.code = 'invalid-args'; throw error; } return fn; };
  const functions = Object.freeze({
    handle: (id, fn) => { unwrap(raw.offer(String(id), answering(fnOnly(fn, 'functions.handle')))); },
    call: (id, args) => Promise.resolve().then(() => raw.call(String(id), args === undefined ? {} : args)).then(unwrap),
  });
  const emit = (name, data, final) =>
    Promise.resolve().then(() => raw.emit(String(name), data === undefined ? {} : data, final === undefined ? undefined : answering(fnOnly(final, 'events.emit')))).then(unwrap);
  const on = (name, filter, handler) => {
    if (typeof filter === 'function') [filter, handler] = [null, filter];
    if (typeof handler !== 'function') { const error = new TypeError('Give events.on a function to call.'); error.code = 'invalid-args'; throw error; }
    const wrapped = (event, rawNext) => {
      let failure;
      const next = rawNext && ((changed) => Promise.resolve(rawNext(changed)).then((answer) => {
        if (answer && answer.error) { failure = new Error(answer.error.message); failure.code = answer.error.code; throw failure; }
        return answer ? answer.value : undefined;
      }));
      return Promise.resolve().then(() => handler(event, next)).then(
        (value) => ({ value }),
        (error) => error !== undefined && error === failure ? { passed: true } : { threw: String(error && error.message || error), stack: String(error && error.stack || '') },
      );
    };
    const id = unwrap(raw.on(String(name), filter === undefined ? null : filter, wrapped));
    let on = true;
    return () => { if (on) { on = false; raw.off(id); } };
  };
  const lengths = ${lengthsCode};
  // A read kept up to date while started: it runs once, then again after each of the events, one
  // read at a time. Events during a read make one more read after it, and the reply they made
  // stale is dropped, never told. Stopped, it hears nothing and tells nothing, and its listeners
  // go, so the toolkit stops watching Onshape when nothing else listens. It stops with the package.
  const live = (read, onState, options) => {
    fnOnly(read, 'live');
    fnOnly(onState, 'live');
    const named = options && options.events !== undefined ? options.events : ['selection.changed', 'model.changed', 'place.changed', 'setting.changed'];
    if (!Array.isArray(named) || named.length === 0 || named.some((name) => typeof name !== 'string')) { const error = new TypeError('Give live its events as a list of event names.'); error.code = 'invalid-args'; throw error; }
    const events = [...named];
    let stops = null;
    let version = 0;
    let reading = false;
    let state = Object.freeze({ status: 'stopped' });
    let holding = null;
    // A failing onState is the package's own error, reported as any it leaves uncaught. A state
    // told before a stop is not passed on after it, even when it starts again.
    const tell = (next) => { state = Object.freeze(next); const told = state; const session = stops; void Promise.resolve().then(() => { if (stops === session) onState(told); }); };
    const run = () => {
      if (!stops || reading) return;
      reading = true;
      const asked = version;
      // The last answer stays while the next is read, so what shows it need not blank.
      if (state.status !== 'reading') tell(state.status === 'ready' ? { status: 'reading', value: state.value } : { status: 'reading' });
      // A read stopped or changed in the turn it began is never made: the read after it is.
      Promise.resolve().then(() => (stops && asked === version ? read() : undefined)).then(
        (value) => ({ status: 'ready', value }),
        (error) => ({ status: 'failed', error: { code: error && typeof error.code === 'string' ? error.code : 'failed', message: String(error && error.message || error) } }),
      ).then((outcome) => {
        reading = false;
        if (!stops) return;
        if (asked !== version) return run();
        // A read sees the model or tab move before its event is told, as the toolkit gathers a
        // change's events for 50 ms first. That event reads again; only if none comes is it told.
        if (outcome.status === 'failed' && (outcome.error.code === 'stale' || outcome.error.code === 'wrong-target')) {
          holding = setTimeout(() => { holding = null; if (stops && asked === version) tell(outcome); }, 150);
          return;
        }
        tell(outcome);
      });
    };
    const changed = () => { version++; clearTimeout(holding); holding = null; run(); };
    const stop = () => {
      if (!stops) return;
      const ending = stops;
      stops = null;
      version++;
      clearTimeout(holding);
      holding = null;
      for (const end of ending) { try { end(); } catch {} }
      state = Object.freeze({ status: 'stopped' });
    };
    return Object.freeze({
      start: () => {
        if (stops || stopped) return;
        stops = [];
        stops.push(track(stop));
        try { for (const name of events) stops.push(on(name, changed)); } catch (error) { stop(); throw error; }
        // A read from before a quick stop still runs; this one follows it.
        if (reading) tell({ status: 'reading' });
        changed();
      },
      stop,
      refresh: () => { if (stops) changed(); },
      get state() { return state; },
    });
  };
  // cadflow's screen library ran first in this world and left the function that makes cadflow.screen.
  const makeScreen = globalThis.__cadflowScreen;
  delete globalThis.__cadflowScreen;
  const noScreen = (name) => () => { throw Object.assign(new Error('cadflow.screen.' + name + ' needs a tab where cadflow can show an interface.'), { code: 'not-available' }); };
  const screen = typeof makeScreen === 'function'
    ? makeScreen(raw.screen)
    : Object.freeze(Object.fromEntries([
      'ask',
      'dialogRow',
      'menu',
      'panel',
      'pick',
      'progress',
      'show',
      'takeInput',
      'toolbar',
      'topRow',
    ].map((name) => [name, noScreen(name)])));
  globalThis.cadflow = Object.freeze({
    assembly: Object.freeze({
      billOfMaterials: () => toolkit('assembly.billOfMaterials'),
      change: (changes, options) => step('assembly.change', changes, options),
      configuration: (instance) => toolkit('assembly.configuration', { instance }),
      connector: (connector) => toolkit('assembly.connector', { connector }),
      export: (options) => toolkit('assembly.export', options),
      geometry: (items) => toolkit('assembly.geometry', { items }),
      massProperties: (instances) => toolkit('assembly.massProperties', instances === undefined ? {} : { instances }),
      mate: (mate) => toolkit('assembly.mate', { mate }),
      mateValues: (mate) => toolkit('assembly.mateValues', { mate }),
      measure: (entities) => toolkit('assembly.measure', { entities }),
      partGeometry: (instance) => toolkit('assembly.partGeometry', instance),
      tree: () => toolkit('assembly.tree'),
    }),
    browser: Object.freeze({
      open: hostOnly('browser.open'),
      signIn: hostOnly('browser.signIn'),
    }),
    clipboard: Object.freeze({
      writeText: (text) => Promise.resolve().then(() => {
        if (typeof text !== 'string') throw Object.assign(new TypeError('Give clipboard.writeText the text to copy.'), { code: 'invalid-args' });
        return unwrap(raw.copy(text));
      }),
    }),
    commands: Object.freeze({
      handle: (id, fn) => { unwrap(raw.handle(String(id), answering(fn))); },
      run: (id, args, options) => Promise.resolve().then(() => {
        if (options !== undefined && options !== null && options.tab !== undefined) throw Object.assign(new TypeError('Page code runs a command in its own tab, so it takes no tab.'), { code: 'invalid-args' });
        return raw.runCommand(String(id), args === undefined ? {} : args);
      }).then(unwrap),
    }),
    document: Object.freeze({
      addFeatureStudio: (name) => toolkit('document.addFeatureStudio', name === undefined ? {} : { name }),
      addVariableStudio: () => toolkit('document.addVariableStudio'),
      branch: (version, name) => toolkit('document.branch', { version, name }),
      deleteWorkspace: (workspace) => toolkit('document.deleteWorkspace', { workspace }),
      import: (file, options) => toolkit('document.import', { ...options, file }),
      info: () => toolkit('document.info'),
      name: () => toolkit('document.name'),
      showTab: (tab) => toolkit('document.showTab', { tab }),
      switchWorkspace: (workspace) => toolkit('document.switchWorkspace', { workspace }),
      tabs: () => toolkit('document.tabs'),
      units: () => toolkit('document.units'),
      workspaces: () => toolkit('document.workspaces'),
    }),
    documents: Object.freeze({
      contents: (document, version) => toolkit('documents.contents', { document, version }),
      find: (options) => toolkit('documents.find', options === undefined ? {} : options),
      versions: (document) => toolkit('documents.versions', { document }),
    }),
    events: Object.freeze({
      emit,
      on,
    }),
    featureStudio: Object.freeze({
      read: () => toolkit('featureStudio.read'),
      write: (text, options) => toolkit('featureStudio.write', { ...options, text }),
    }),
    files: Object.freeze({
      dataFolder: () => { throw Object.assign(new Error("cadflow.files.dataFolder works in host code, in your package's host, not in page code."), { code: 'not-available' }); },
      list: hostOnly('files.list'),
      pick: hostOnly('files.pick'),
      read: hostOnly('files.read'),
      remove: hostOnly('files.remove'),
      write: hostOnly('files.write'),
    }),
    functions,
    lengths,
    live,
    log: (...parts) => { raw.log(words(parts), 'info'); },
    model: Object.freeze({
      edgeLengths: (edges, options) => toolkit('model.edgeLengths', options && options.observation !== undefined ? { edges, observation: options.observation } : { edges }),
      observation: () => toolkit('model.observation'),
    }),
    net: Object.freeze({
      fetch: hostOnly('net.fetch'),
    }),
    notify: (text) => { unwrap(raw.notify(String(text))); },
    onshape: Object.freeze({
      closeDialog: () => toolkit('onshape.closeDialog'),
      commands: () => toolkit('onshape.commands'),
      redo: (options) => toolkit('onshape.redo', options),
      run: (id) => toolkit('onshape.run', { id }),
      undo: (options) => toolkit('onshape.undo', options),
    }),
    partStudio: Object.freeze({
      change: (changes, options) => step('partStudio.change', changes, options),
      configuration: () => toolkit('partStudio.configuration'),
      export: (options) => toolkit('partStudio.export', options),
      feature: (id) => toolkit('partStudio.feature', { id }),
      featureTypes: () => toolkit('partStudio.featureTypes'),
      features: () => toolkit('partStudio.features'),
      folders: () => toolkit('partStudio.folders'),
      geometry: (ids) => toolkit('partStudio.geometry', { ids }),
      massProperties: (parts) => toolkit('partStudio.massProperties', parts === undefined ? {} : { parts }),
      measure: (ids) => toolkit('partStudio.measure', { ids }),
      partGeometry: (part) => toolkit('partStudio.partGeometry', { part }),
      parts: () => toolkit('partStudio.parts'),
      problems: () => toolkit('partStudio.problems'),
      sketch: (id) => toolkit('partStudio.sketch', { id }),
      source: () => toolkit('partStudio.source'),
      table: (type, options) => toolkit('partStudio.table', { ...options, type }),
      tableTypes: () => toolkit('partStudio.tableTypes'),
    }),
    programs: Object.freeze({
      run: hostOnly('programs.run'),
    }),
    propose: Object.freeze({
      fillet: (fillet) => Promise.resolve().then(() => raw.propose('fillet', fillet)).then(unwrap),
    }),
    screen,
    secrets: Object.freeze({
      get: hostOnly('secrets.get'),
      set: (id, value) => service({ name: 'secrets.set', id: String(id), value }),
    }),
    selection: Object.freeze({
      edgeLengths: () => toolkit('selection.edgeLengths'),
      items: () => toolkit('selection.items'),
      pointer: () => toolkit('selection.pointer'),
      set: (ids, options) => toolkit('selection.set', options && options.add !== undefined ? { ids, add: options.add } : { ids }),
    }),
    settings: Object.freeze({
      get: (id) => unwrap(raw.setting(String(id))),
      read: tabOnly('settings.read'),
      set: (id, value) => service({ name: 'settings.set', id: String(id), value }),
    }),
    tabs: Object.freeze({
      open: (url) => service({ name: 'tabs.open', url: String(url) }),
    }),
    variableStudio: Object.freeze({
      change: (changes, options) => step('variableStudio.change', changes, options),
      variables: () => toolkit('variableStudio.variables'),
    }),
    view: Object.freeze({
      addShapes: (shapes, options) => toolkit('view.addShapes', { ...options, shapes }),
      camera: () => toolkit('view.camera'),
      fit: () => toolkit('view.fit'),
      highlight: (items, options) => toolkit('view.highlight', { ...options, items }),
      isolate: (items, options) => toolkit('view.isolate', { ...options, items }),
      moveShapes: (id, frame) => toolkit('view.moveShapes', { id, frame }),
      namedViews: () => toolkit('view.namedViews'),
      picture: (options) => toolkit('view.picture', options ?? {}),
      removeShapes: (id) => toolkit('view.removeShapes', { id }),
      renderMode: () => toolkit('view.renderMode'),
      section: () => toolkit('view.section'),
      setCamera: (camera) => toolkit('view.setCamera', { camera }),
      setRenderMode: (mode) => toolkit('view.setRenderMode', { mode }),
      setSection: (planes) => toolkit('view.setSection', { planes }),
      showNamedView: (name) => toolkit('view.showNamedView', { name }),
      turnTo: (view) => toolkit('view.turnTo', { view }),
      updateShapes: (id, shapes, options) => toolkit('view.updateShapes', { ...options, id, shapes }),
    }),
  });
})();`;

interface Running {
  pkg: PagePackage;
  /** The isolated world its code runs in. */
  world: number;
  alive: boolean;
  handlers: Map<string, (args: unknown, info: { package?: string }) => Promise<FunctionAnswer>>;
  functions: Offering['functions'];
  /** Whether its code started in this tab, once it is known. */
  ready: Promise<boolean>;
  settings: Record<string, SettingValue>;
  stops: (() => void)[];
}

// How long a handler may take of its own time before it is skipped. Waiting on the rest of
// the chain, such as the command itself, does not count.
const handlerLimit = 5000;
// How often a running chain tells the main process it is still at work.
const chainAliveEvery = 5000;
// How long the package log's entries wait to go to the main process, and how many go at once.
const traceEvery = 100;
const traceBatch = 200;
// The most text a package may put on the clipboard at once.
const copyLimit = 1_000_000;
// Milliseconds, to a tenth: most handlers take less than one.
const since = (start: number) => Math.round((performance.now() - start) * 10) / 10;

// The events that come from watching Onshape's page, and what each watches.
const watched: Partial<Record<EventName, Watch>> = {
  'selection.changed': 'selection',
  'pointer.moved': 'pointer',
  'model.changed': 'model',
  'dialog.opened': 'dialog',
};

// A filter the main process takes: a plain object from the package's world, of the values the schema allows.
const isFilter = (value: unknown) => value === null || (isJsonObject(value) && listenerFilter.safeParse(value).success);
// Past this many, the main process hears only the events' names and sends every one of them; the
// page still runs only the handlers whose filters fit.
const mostListeners = 500;

// What a handler passes on for a command can change its arguments and nothing else.
function acceptCommand(event: CommandEvent, changed: unknown): CommandEvent {
  const args = (changed as { args?: unknown } | null)?.args;
  if (!isJsonObject(args)) throw new TypeError('Pass on the command event with args set to an object, such as { ...event, args: { view: "top" } }.');
  return { ...event, args: JSON.parse(JSON.stringify(args)) as JsonObject };
}

// What package code threw, as its caller gets it: its own code, or failed, and its own message.
function thrownFailure(error: unknown): { code: string; message: string } {
  const code = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : 'failed';
  const text = (error as { message?: unknown })?.message;
  return { code, message: typeof text === 'string' ? text : String(error) };
}

const off = (name: string) => ({ error: { code: 'off', message: `${name} is turned off.` } });
// Who reaches the toolkit: a package, or an outside program, which a function's caller and a step's
// package name `outside`, an id no package may take. An outside program's call carries the paired
// programs it is for; none is the person's own, through the control file.
type ToolkitCaller = Pick<PagePackage, 'id' | 'name'> & { asks?: Partial<PagePackage['asks']>; programs?: readonly string[]; call?: number };
const outside: ToolkitCaller = { id: 'outside', name: 'outside control' };

// The toolkit's functions that leave the model as it is: they read, or change only the view or the
// selection. Any other waits for the person when outside programs ask for it, so one added later
// is asked about until it is listed here. One name a line.
const leavesModel = new Set([
  'document.info',
  'document.name',
  'document.units',
  'document.tabs',
  'document.workspaces',
  'document.switchWorkspace',
  'document.showTab',
  'documents.find',
  'documents.versions',
  'documents.contents',
  'variableStudio.variables',
  'featureStudio.read',
  'partStudio.features',
  'partStudio.feature',
  'partStudio.sketch',
  'partStudio.parts',
  'partStudio.geometry',
  'partStudio.partGeometry',
  'partStudio.folders',
  'partStudio.configuration',
  'partStudio.featureTypes',
  'partStudio.source',
  'partStudio.problems',
  'partStudio.tableTypes',
  'partStudio.table',
  'partStudio.measure',
  'partStudio.massProperties',
  'partStudio.export',
  'assembly.tree',
  'assembly.geometry',
  'assembly.partGeometry',
  'assembly.configuration',
  'assembly.mateValues',
  'assembly.mate',
  'assembly.connector',
  'assembly.billOfMaterials',
  'assembly.measure',
  'assembly.massProperties',
  'assembly.export',
  'model.observation',
  'model.edgeLengths',
  'onshape.commands',
]);
// The view and the selection are the person's to look at, never the model.
const leaves = (name: string) => leavesModel.has(name) || name.startsWith('view.') || name.startsWith('selection.');

// What a change outside programs asked for does, a line each, for the person to decide on.
const mostLines = 20;
const cut = (text: string, max = 120) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const upper = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
// A change's kind is the key the planner reads it by, wherever it comes among the others.
function changeLine(change: unknown, kinds: readonly string[]): string {
  if (!isJsonObject(change)) return cut(JSON.stringify(change) ?? String(change));
  const key = Object.keys(change).find((each) => kinds.includes(each)) ?? Object.keys(change)[0] ?? 'change';
  const value = change[key] ?? '';
  if (key === 'rename') return `Rename ${String(value)} to ${String(change.name)}`;
  if (key === 'set') return `Set ${cut(String(value))} to ${cut(String(change.expression))}`;
  // A Variable Studio's new variable, which the person decides on by what it holds.
  if (key === 'add' && isJsonObject(value) && typeof value.expression === 'string') return `Add variable ${cut(String(value.name))} = ${cut(value.expression)}`;
  if (typeof value === 'string') return `${upper(key)} ${cut(value)}`;
  // A custom feature can have the type of one of Onshape's own, so its Feature Studio is named too.
  if (key === 'add' && isJsonObject(value) && typeof value.type === 'string' && typeof value.from === 'string')
    return `Add ${cut(value.type)} from the Feature Studio ${cut(value.from)}`;
  const named = isJsonObject(value) ? (value.type ?? value.part ?? value.name ?? (typeof value.from === 'string' ? value.from : undefined)) : undefined;
  return typeof named === 'string' ? `${upper(key)} ${cut(named)}` : upper(key);
}
// Each step's kinds of change, by the function that sends it.
const changeKinds: Record<string, readonly string[]> = {
  'partStudio.change': partStudioKinds,
  'assembly.change': assemblyKinds,
  'variableStudio.change': variableStudioKinds,
};
function described(name: string, args: unknown): string[] {
  const given = isJsonObject(args) ? args : {};
  const lines = (() => {
    const kinds = Object.hasOwn(changeKinds, name) ? changeKinds[name] : undefined;
    if (kinds) return Array.isArray(given.changes) ? given.changes.map((change) => changeLine(change, kinds)) : [];
    if (name === 'document.addVariableStudio') return ['Add a Variable Studio'];
    if (name === 'document.addFeatureStudio') return [`Add ${typeof given.name === 'string' ? `the Feature Studio ${cut(given.name)}` : 'a Feature Studio'}`];
    if (name === 'document.branch') return [`Make the branch ${String(given.name)} from version ${String(given.version)}`];
    if (name === 'document.import') return [`Import ${String(isJsonObject(given.file) ? given.file.name : 'a file')}`];
    if (name === 'onshape.run') return [`Run Onshape's ${String(given.id)} command`];
    if (name === 'onshape.closeDialog') return ['Close the open dialog'];
    if (name === 'onshape.undo') return ['Undo'];
    if (name === 'onshape.redo') return ['Redo'];
    return [cut(`${name} ${JSON.stringify(given)}`)];
  })();
  if (lines.length === 0) return [name];
  return lines.length > mostLines ? [...lines.slice(0, mostLines - 1), `and ${lines.length - mostLines + 1} more`] : lines;
}
// How often a page looks whether Onshape has opened its document, for the self-test and the calls that wait for it.
const readyEvery = 500;
// After the address changes inside Onshape, how long the tab on screen may take to change.
const placeEvery = 250;
const placeFor = 5000;
// How long the self-test keeps looking for a piece that Onshape mounts after the tab, such as the
// 3D view, before it turns that piece off.
const settleFor = 10_000;

/**
 * The part of cadflow in each tab. In an Onshape document it starts each package that is on in
 * a world of its own, gives it the toolkit, runs its commands for the main process and
 * reports the place on screen and what the self-test found.
 */
export function startPage(host: PageHost): void {
  const running = new Map<string, Running>();
  // Code that failed as it started is not run again in this page, so what it left behind does not
  // pile up; a new revision, or the package turned off and on again, gets a new try.
  const failedHere = new Set<string>();
  let nextWorld = 1000;
  let toolkit: OnshapePage | null = null;
  let screenKit: OnshapeScreen | null = null;
  // Packages' interfaces in this tab: what each placed, and who holds the keyboard and pointer.
  const screen = new PageScreen({
    dom: host.screen?.dom,
    kit: () => screenKit,
    hover: (fn) => toolkit?.watch('pointer', (data) => fn((data as { over: string | null }).over)) ?? null,
    icons: (name) => host.screen?.icon(name) ?? null,
    send: (message) => host.send(message),
    atWork: () => atWork(),
    framesOf: (pkg, stack) => framesOf(stack, codeUrl(pkg), pkg.code),
    element: () => toolkit?.element() ?? null,
  });
  let document = false;
  let place: PagePlace = 'none';
  // The id of the tab of the document on screen, whose selection and model are watched.
  let element: string | null = null;
  let watching: ReturnType<typeof setTimeout> | undefined;
  // Onshape opening the document, however long it takes, as the self-test and the calls of the
  // document wait for it. It has its own timer: Onshape changes the address soon after it loads, and
  // watching the place then must not end the wait. Leaving the documents ends it with why. The main
  // process hears of it, so it does not take the document for open meanwhile.
  let opening: { done: Promise<void>; leave: (why: string) => void } | null = null;
  // The person's order of the packages that are on, which every chain follows.
  let order: string[] = [];

  // The package log's entries go to the main process a few at a time, as a pointer handler can run
  // every frame; anything about a failure goes after the entries before it.
  const traced: TraceEntry[] = [];
  let traceTimer: ReturnType<typeof setTimeout> | undefined;
  function flush(): void {
    clearTimeout(traceTimer);
    traceTimer = undefined;
    while (traced.length > 0) host.send({ type: 'trace', entries: traced.splice(0, traceBatch) });
  }
  function trace(entry: TraceEntry): void {
    traced.push(entry);
    if (traced.length >= traceBatch) flush();
    else traceTimer ??= setTimeout(flush, traceEvery);
  }
  // A failure as the package log keeps it: its places in the page file, from its stack.
  const failureIn = (pkg: PagePackage, error: { code?: string; message: string; stack?: string }) => {
    const frames = framesOf(error.stack ?? '', codeUrl(pkg), pkg.code);
    return { ...(error.code ? { code: error.code } : {}), message: error.message, ...(frames.length > 0 ? { frames } : {}) };
  };
  // A handler's error crossed from the package's world with its places already read; another kind of
  // error, such as one from cadflow's own side of the chain, carries its stack.
  const framesOfError = (pkg: PagePackage, error: unknown): Frame[] => {
    const carried = (error as { frames?: unknown } | null)?.frames;
    if (Array.isArray(carried)) return carried as Frame[];
    const stack = (error as { stack?: unknown } | null)?.stack;
    return typeof stack === 'string' ? framesOf(stack, codeUrl(pkg), pkg.code) : [];
  };

  const listeners = new Listeners({
    order: () => order,
    limit: handlerLimit,
    onFailure: (pkg, name, why, detail) => {
      const run = running.get(pkg);
      const frames = run && detail.error !== undefined ? framesOfError(run.pkg, detail.error) : [];
      const event = jsonCopy(detail.event);
      flush();
      host.send({
        type: 'handlerFailed',
        package: pkg,
        ...(run ? { revision: run.pkg.revision } : {}),
        name,
        message: why,
        ms: detail.ms,
        ...(frames.length > 0 ? { frames } : {}),
        ...(event === undefined ? {} : { event: event as never }),
      });
    },
    // Only an answer the chain took: one that comes after its handler was skipped is not a success.
    onAnswered: (pkg, name, ms) => {
      const run = running.get(pkg);
      if (run) trace({ package: pkg, revision: run.pkg.revision, kind: 'event', name, ms });
    },
    onListening: (listening) => {
      const sent = listening.length <= mostListeners ? listening : [...new Set(listening.map((l) => l.name))].map((name) => ({ name, filter: null }));
      host.send({ type: 'listening', listeners: sent as never });
      watch();
    },
  });
  const stopListening = new Map<number, () => void>();
  let nextListener = 1;
  // The packages whose hosts run, and the host functions this page's packages called that wait for an answer.
  let hosts: RunningHost[] = [];
  const hostCalls = new Map<number, { pkg: PagePackage; resolve: (answer: FunctionAnswer) => void }>();
  let nextHostCall = 1;
  // What a package asks of cadflow itself goes the same way, and its answer comes back as a host call's does.
  const askMain = (pkg: PagePackage, request: PackageRequest) =>
    new Promise<FunctionAnswer>((resolve) => {
      const call = nextHostCall++;
      hostCalls.set(call, { pkg, resolve });
      // Asked while programs' work runs in this tab, it is theirs too, as a host call is.
      const programs = atWork();
      host.send({ type: 'service', call, package: pkg.id, revision: pkg.revision, request, ...(programs.length > 0 ? { outside: programs } : {}) });
    });
  // A proposal is data: the main process reads the model and checks the edges in this tab, and
  // keeps it. Checking the manifest and the arguments here first gives the package its error at once.
  const propose = async (pkg: PagePackage, kind: string, asked: unknown): Promise<ToolkitAnswer> => {
    if (!(pkg.proposes ?? []).includes(kind as ProposalKind))
      return { error: { code: 'not-allowed', message: `${pkg.id}'s manifest does not list ${kind} in proposes.` } };
    const given = filletAsked.safeParse(jsonCopy(asked));
    if (!given.success) {
      const issue = given.error.issues[0];
      return {
        error: {
          code: 'invalid-args',
          message: `propose.fillet: ${issue?.path.join('.') || 'its argument'}: ${issue?.message ?? 'it does not fit'}. Give { edges, radius }.`,
        },
      };
    }
    return askMain(pkg, { name: 'proposals.fillet', ...given.data });
  };
  const callHost = (pkg: PagePackage) => (id: string, args: JsonObject) =>
    new Promise<FunctionAnswer>((resolve) => {
      const call = nextHostCall++;
      hostCalls.set(call, { pkg, resolve });
      // A call while programs' work runs in this tab is theirs too, as the tab knows and the main process may not.
      const programs = atWork();
      host.send({ type: 'hostCall', call, package: pkg.id, function: id, args, ...(programs.length > 0 ? { outside: programs } : {}) });
    });
  // Another package's command, which the main process checks and runs in this tab, answers as a host call does.
  const runFor = (pkg: PagePackage) => (id: string, args: JsonObject) =>
    new Promise<FunctionAnswer>((resolve) => {
      const call = nextHostCall++;
      hostCalls.set(call, { pkg, resolve });
      const programs = atWork();
      host.send({
        type: 'commandCall',
        call,
        package: pkg.id,
        revision: pkg.revision,
        command: id,
        args,
        ...(programs.length > 0 ? { outside: programs } : {}),
      });
    });
  // The chains waiting on the main process to run what they are about.
  const proceeding = new Map<number, { resolve: (value: unknown) => void; reject: (error: unknown) => void }>();

  // Onshape's page is watched only for the events someone listens for, and only where they happen.
  const watches = new Map<Watch, () => void>();
  // What an outside program reads that only this page sees; the main process says while it does.
  let outsideReads: WatchedOutside[] = [];
  // The packages whose own events go out to an outside program reading them.
  let outsidePackages = new Set<string>();
  const tellOutside = (pkg: PagePackage, name: string, event: unknown) => {
    if (outsidePackages.has(pkg.id)) host.send({ type: 'packageEvent', package: pkg.id, name, event: event as JsonObject });
  };
  // What is under the pointer: the latest Onshape said, and the latest packages were told.
  let pointerOver: string | null = null;
  let pointerTold: string | null = null;
  let pointerFrame = false;
  function emitWatched(kind: Watch, data: unknown): void {
    if (kind === 'selection') {
      const event = { ids: (data as { ids: string[] }).ids };
      if (outsideReads.includes('selection.changed')) host.send({ type: 'watched', name: 'selection.changed', event });
      return listeners.emit('selection.changed', event);
    }
    if (kind === 'model') {
      const event = { elementId: (data as { elementId: string }).elementId };
      if (outsideReads.includes('model.changed')) host.send({ type: 'watched', name: 'model.changed', event });
      return listeners.emit('model.changed', event);
    }
    if (kind === 'dialog') {
      const { feature, featureId, isNew, parameters } = data as { feature: string; featureId: string; isNew: boolean; parameters: string[] };
      return listeners.emit('dialog.opened', { feature, featureId, isNew, parameters: [...parameters] });
    }
    // At most once a frame, and only when what is under the pointer changed.
    pointerOver = (data as { over: string | null }).over;
    if (pointerFrame) return;
    pointerFrame = true;
    (globalThis as unknown as { requestAnimationFrame: (fn: () => void) => number }).requestAnimationFrame(() => {
      pointerFrame = false;
      if (pointerOver === pointerTold) return;
      pointerTold = pointerOver;
      listeners.emit('pointer.moved', { over: pointerOver });
    });
  }
  function watch(restart = false): void {
    for (const [name, kind] of Object.entries(watched) as [EventName, Watch][]) {
      const wanted =
        toolkit !== null && (place === 'partStudio' || place === 'assembly') && (listeners.listens(name) || (outsideReads as EventName[]).includes(name));
      const stop = watches.get(kind);
      if (stop && (!wanted || restart)) {
        watches.delete(kind);
        try {
          stop();
        } catch {
          // Onshape took away what was watched.
        }
      }
      if (wanted && !watches.has(kind)) {
        const started = toolkit!.watch(kind, (data) => emitWatched(kind, data));
        // A piece the self-test turned off is not watched; its events do not come in this tab.
        if (started) watches.set(kind, started);
      }
    }
  }

  // Each kind of place is tested once, when Onshape has its tab on screen. A piece still missing
  // then is looked for again for a while, since some come late, and only then turned off.
  const tested = new Set<PagePlace>();
  const testUntil = new Map<PagePlace, number>();
  let retest: ReturnType<typeof setTimeout> | undefined;
  // The packages with a step in parts open in this tab, each with its step, and what ends that
  // step when its package stops: its function may never return once its timers are gone.
  const inParts = new Map<string, object>();
  const endSteps = new Map<string, () => void>();
  function check(): void {
    if (!toolkit) return;
    const now = toolkit.place();
    const shown = toolkit.element();
    if (now !== place) {
      const previous = place;
      place = now;
      element = shown;
      host.send({ type: 'place', place });
      listeners.emit('place.changed', { place, previous });
      watch(true);
      screen.placeChanged();
      // An effect names items of the tab it was shown in. Coming from no place, an effect is one
      // made in this tab already, before the place was looked at again.
      if (previous !== 'none') endEffects();
      // A test cut short starts afresh on coming back, with all its time to find what mounts late.
      testUntil.delete(previous);
    } else if (shown !== element) {
      // Another tab of the same kind, such as a second Part Studio: what is watched is its own, and
      // so is the time its pieces get to mount.
      element = shown;
      testUntil.delete(place);
      watch(true);
      screen.placeChanged();
      endEffects();
    }
    if (place === 'none' || tested.has(place)) return;
    const pending = testUntil.get(place);
    // Not ready: a test under way waits, and one out of time starts afresh once the tab is back,
    // since a piece found missing now may be missing only for want of a tab.
    if (!toolkit.ready()) {
      if (pending !== undefined && Date.now() < pending) again();
      else {
        testUntil.delete(place);
        // Waiting as calls do looks again once the tab is back, though no call waits.
        void opened();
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
    again();
  }
  // While calls wait for the document to open, their wait looks again instead.
  function again(): void {
    clearTimeout(retest);
    if (!opening) retest = setTimeout(check, readyEvery);
  }

  // Checks the place where a call waits for its answer: what goes wrong is thrown on its own, so the call still gets it.
  const look = () => {
    try {
      check();
    } catch (error) {
      queueMicrotask(() => {
        throw error;
      });
    }
  };

  // The document is open once its tab is on screen and the self-test has looked at that kind of
  // tab, which waits for the pieces Onshape mounts after it, such as the 3D view.
  const isOpen = () => toolkit !== null && toolkit.ready() && tested.has(toolkit.place());
  function opened(): Promise<void> {
    if (isOpen()) return Promise.resolve();
    if (opening) return opening.done;
    let open = () => {};
    let leave: (why: string) => void = () => {};
    const done = new Promise<void>((resolve, reject) => ((open = resolve), (leave = (why) => reject(new Error(why)))));
    // Nothing waits on the self-test's own wait to hear that the tab left.
    done.catch(() => {});
    const end = () => {
      opening = null;
      host.send({ type: 'opening', waits: false });
    };
    const now = (opening = { done, leave: (why) => (end(), leave(why)) });
    host.send({ type: 'opening', waits: true });
    const tick = () => {
      if (opening !== now) return;
      // Before Onshape has a tab on screen there is no place to read, unless a test is under way.
      if (toolkit?.ready() || testUntil.has(place)) look();
      if (isOpen()) {
        end();
        open();
      } else setTimeout(tick, readyEvery);
    };
    tick();
    return done;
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

  // The callers whose view effects may show: each ends with its caller, and all of them with the tab.
  const withEffects = new Set<string>();
  function endEffects(): void {
    if (withEffects.size === 0) return;
    withEffects.clear();
    toolkit?.call('view.endEffects', {});
  }

  function stop(run: Running): void {
    if (!run.alive) return;
    run.alive = false;
    screen.stop(run.pkg.id);
    endSteps.get(run.pkg.id)?.();
    withEffects.delete(run.pkg.id);
    toolkit?.call('view.endEffects', { owner: run.pkg.id });
    run.handlers.clear();
    run.functions.clear();
    listeners.forget(run.pkg.id);
    for (const end of run.stops) {
      try {
        end();
      } catch {
        // Clearing up is best effort; the bridge is already cut.
      }
    }
    // What it asked of cadflow or a host and still waits on ends as code that was stopped.
    for (const [call, asked] of hostCalls) {
      if (asked.pkg !== run.pkg) continue;
      hostCalls.delete(call);
      asked.resolve(off(run.pkg.name));
    }
    for (const [call, asked] of evaluating) {
      if (asked.pkg !== run.pkg.id) continue;
      evaluating.delete(call);
      asked.done({ failed: `${run.pkg.name} stopped before the code finished.` });
    }
    // A late answer from a run already replaced must not take its replacement away.
    if (running.get(run.pkg.id) === run) running.delete(run.pkg.id);
    if (starting.get(run.pkg.id) === run.ready) starting.delete(run.pkg.id);
  }

  // The packages running in this tab, as calls and events between packages reach them.
  const offerings = (): Offering[] => [...running.values()].filter((r) => r.alive).map((r) => ({ pkg: r.pkg, functions: r.functions }));
  // The toolkit as a package reaches it, directly or as cadflow's functions. A step of changes to the
  // model goes first through the model.changing chain, which can change or stop it.
  const planners: Record<
    string,
    { place: 'partStudio' | 'assembly' | 'variableStudio'; plan: (changes: unknown) => { plan: unknown } | { error: { code: string; message: string } } }
  > = {
    'partStudio.change': { place: 'partStudio', plan: planChanges },
    'assembly.change': { place: 'assembly', plan: planAssemblyChanges },
    'variableStudio.change': { place: 'variableStudio', plan: planVariableStudioChanges },
  };
  // Steps of changes and Onshape's commands and closes go one after another in a tab: each waits
  // on Onshape's server between its own messages, and one started then would land in the other.
  let turn: Promise<unknown> = Promise.resolve();
  // The calls of the toolkit itself from outside, by id, until each answers or the person stops it.
  const direct = new Set<number | undefined>();
  // A package turned off or restarted while its call waited its turn sends nothing, nor does a call the person stopped.
  const alive = (pkg: ToolkitCaller) =>
    pkg.id === outside.id ? direct.has(pkg.call) : running.get(pkg.id)?.pkg === pkg && running.get(pkg.id)?.alive === true;
  const inTurn = <T>(fn: () => T | Promise<T>): Promise<T> => {
    const next = turn.then(fn);
    turn = next.catch(() => {});
    return next;
  };
  // The workspace open in the tab now. A tab of another workspace of the document can have the same id.
  const workspaceNow = () => toolkit?.workspace() ?? undefined;

  // Package code outside programs asked for that is running in this tab, by call or chain, with the programs
  // it is for. Any package's change meanwhile may be theirs, and nothing tells it apart from the
  // person's own, so it waits for the person. It counts until the code answers, even after the main
  // process stopped waiting and even if its package stops, as code it called in other packages may
  // still run. What a package leaves running after it answers is not followed.
  const outsideWork = new Map<unknown, readonly string[]>();
  async function forOutside<T>(call: unknown, programs: readonly string[] | undefined, work: () => Promise<T>): Promise<T> {
    if (!programs?.length) return work();
    outsideWork.set(call, programs);
    try {
      return await work();
    } finally {
      outsideWork.delete(call);
    }
  }
  // The programs whose work runs in this tab, and those a caller's change is for, taken as it is
  // asked for: none is the person's own.
  const atWork = () => [...new Set([...outsideWork.values()].flat())];
  const askingFor = (pkg: ToolkitCaller): string[] => (pkg.id === outside.id ? [...new Set(pkg.programs ?? [])] : atWork());
  // A change outside programs asked for waits for the person's answer, which the main process gives,
  // or gives for them when it cannot ask. Null is allowed; otherwise the refusal to answer with.
  const asks = new Map<number, { answer: (answer: { allowed: boolean; reason?: string; code?: string }) => void; calls: unknown[] }>();
  let nextAsk = 1;
  async function refusal(
    pkg: ToolkitCaller,
    programs: readonly string[],
    asked: string[] | Promise<string[]>,
    onAsked?: (ask: number) => void,
  ): Promise<ToolkitAnswer | null> {
    const what = await asked;
    // An ask names at most this many programs; leaving one out could skip its read only, so refuse.
    if (programs.length > 20)
      return { error: { code: 'refused', message: 'Too many programs are at work in this tab at once for cadflow to ask about this change.' } };
    const ask = nextAsk++;
    // The person is asked about the document, by its own name rather than the tab's title.
    const named = toolkit ? await toolkit.call('document.name', {}) : null;
    const name = named && 'value' in named && typeof named.value === 'string' && named.value ? named.value.slice(0, 200) : undefined;
    if (!alive(pkg)) return off(pkg.name);
    // The calls it is part of: nothing tells which of those at work a package's change is for.
    const calls = pkg.id === outside.id ? [pkg.call] : [...outsideWork.keys()];
    // A handler waiting on this change is not running out its time while the person decides.
    const release = listeners.hold();
    const answer = await new Promise<{ allowed: boolean; reason?: string; code?: string }>((resolve) => {
      asks.set(ask, { answer: (given) => (release(), resolve(given)), calls });
      host.send({ type: 'ask', ask, programs: [...programs], what, ...(name ? { name } : {}) });
      onAsked?.(ask);
    });
    return answer.allowed ? null : { error: { code: answer.code ?? 'refused', message: answer.reason ?? 'You refused this change.' } };
  }
  // The workspaces cadflow's other tabs have open, which the main process reads from their addresses.
  // It answers at once, and a call that is never answered ends with its page, so none is timed out.
  const openAsked = new Map<number, (workspaces: string[]) => void>();
  let nextOpen = 1;
  const workspacesOpen = () =>
    new Promise<string[]>((resolve) => {
      const call = nextOpen++;
      openAsked.set(call, resolve);
      host.send({ type: 'workspacesOpen', call });
    });
  // With nobody to ask, the change goes on at once, so it keeps its place in turn.
  // `onAsked` hears the ask's id, for a step that ends while its part waits to take the ask back.
  const gated = (
    pkg: ToolkitCaller,
    asking: readonly string[],
    what: () => string[] | Promise<string[]>,
    then: () => ToolkitAnswer | Promise<ToolkitAnswer>,
    onAsked?: (ask: number) => void,
  ): ToolkitAnswer | Promise<ToolkitAnswer> => (asking.length === 0 ? then() : refusal(pkg, asking, what(), onAsked).then((refused) => refused ?? then()));

  function toolkitCall(
    pkg: ToolkitCaller,
    name: string,
    args: unknown,
    asking: readonly string[] = leaves(name) ? [] : askingFor(pkg),
  ): ToolkitAnswer | Promise<ToolkitAnswer> {
    if (!toolkit) return { error: { code: 'not-available', message: 'The toolkit is not ready in this tab.' } };
    // Undo cannot bring a deleted workspace back, so only a package whose manifest asks may delete one.
    // Outside control is the person's own, or a paired program the person is asked about.
    if (name === 'document.deleteWorkspace' && pkg.id !== outside.id && pkg.asks?.workspaces !== true) {
      return { error: { code: 'not-allowed', message: `${pkg.name} cannot delete workspaces: its manifest does not ask for workspaces.` } };
    }
    // How the call is sent is the toolkit's to say, on each of its functions.
    const flags = Object.hasOwn(toolkit.calls, name) ? toolkit.calls[name]! : {};
    // Pinning, ending effects, stopping a step and reading what is drawn now are cadflow's own: the page runtime's, or the person's through the main process.
    if (flags.own) return { error: { code: 'unknown-function', message: `The toolkit has no function named ${name}.` } };
    // A call of the document waits for Onshape to open it, however long that takes, and only then
    // binds to what is open, so it never finds the wrong place for being early. Onshape shows a tab
    // before it has connected it, so what is on screen already is what the call is for: the tab, the
    // workspace alone for a call bound to no tab, and neither for a read of the document itself.
    if (flags.document && !isOpen()) {
      const ofWorkspace = flags.bound === 'workspace' || flags.bound === 'from';
      const ofTab = !ofWorkspace && !flags.anyTab;
      const workspace = ofWorkspace || ofTab ? toolkit.workspace() : null;
      const element = ofTab ? toolkit.element() : null;
      return opened().then(
        () => {
          if (!alive(pkg)) return off(pkg.name);
          const moved =
            workspace !== null && workspace !== toolkit!.workspace() ? 'workspace' : element !== null && element !== toolkit!.element() ? 'tab' : null;
          if (moved) return { error: { code: 'wrong-place', message: `Another ${moved} was opened before ${name} could start, so it did nothing.` } };
          return toolkitCall(pkg, name, args, asking);
        },
        (error: Error) => ({ error: { code: 'failed', message: `${name} did nothing: ${error.message}.` } }),
      );
    }
    // A call that waits its turn would wait for the step in parts the package has open, which waits for it.
    const ownTurn = (fn: () => ToolkitAnswer | Promise<ToolkitAnswer>): ToolkitAnswer | Promise<ToolkitAnswer> =>
      inParts.has(pkg.id)
        ? { error: { code: 'busy', message: `A step in parts of yours is open, so ${name} would wait for it. Call it once the step has ended.` } }
        : inTurn(fn);
    // A change that would be busy is not asked about first; it is looked at again after the answer.
    const gatedTurn = (
      given: unknown,
      fn: () => ToolkitAnswer | Promise<ToolkitAnswer>,
      what: () => string[] | Promise<string[]> = () => described(name, given),
    ) => (inParts.has(pkg.id) ? ownTurn(fn) : gated(pkg, asking, what, () => ownTurn(fn)));
    // What a caller shows in the view is theirs, taken back when they stop or the tab changes.
    // Whether the person is asked first is the runtime's own list to decide, never a flag.
    if (flags.owner) {
      const given = { ...(isJsonObject(args) ? args : {}), owner: pkg.id };
      return gated(
        pkg,
        asking,
        () => described(name, given),
        () => {
          // A caller that stopped while the person decided holds nothing.
          if (!alive(pkg)) return off(pkg.name);
          withEffects.add(pkg.id);
          const answer = toolkit!.call(name, given);
          if (!(answer instanceof Promise)) return answer;
          // One that waited for the view may land after the tab's effects ended: what it shows ends with the next tab.
          return answer.then((done) => {
            if ('value' in done && (pkg.id === outside.id || alive(pkg))) withEffects.add(pkg.id);
            return done;
          });
        },
      );
    }
    if (flags.bound) {
      let given: JsonObject = isJsonObject(args) ? args : {};
      if (flags.bound === 'pin') {
        // The tab and dialog on screen now are the ones a run or close acts on, though it waits its turn.
        const pinned = toolkit.call('onshape.pin', {});
        // What cannot be pinned cannot be acted on safely later. The error names what the package called.
        if (!(pinned instanceof Promise) && 'error' in pinned)
          return { error: { ...pinned.error, message: pinned.error.message.replaceAll('onshape.pin', name) } };
        const pin = !(pinned instanceof Promise) && 'value' in pinned ? pinned.value : undefined;
        if (pin !== undefined) given = { ...given, pin: pin as JsonObject };
      } else {
        given = {
          ...given,
          // A switch or a branch is bound only by the workspace it was asked from, as it moves the tab itself.
          ...(flags.bound === 'from' ? { from: workspaceNow() } : { workspaceId: workspaceNow() }),
          ...(flags.bound === 'tab' ? { elementId: toolkit.element() } : {}),
        } as JsonObject;
      }
      let what = () => described(name, given);
      if (name === 'featureStudio.write') {
        const unknown = isJsonObject(args) ? Object.keys(args).filter((key) => !['text', 'version', 'tab'].includes(key)) : [];
        if (unknown.length > 0) return { error: { code: 'invalid-args', message: `${name} takes a text, a version and a tab, not ${unknown.join(', ')}.` } };
        // A write that cannot go where it is sent is refused here, so nobody is asked to approve one.
        const aimed = toolkit.call('featureStudio.aim', given);
        if (!(aimed instanceof Promise) && 'error' in aimed)
          return { error: { ...aimed.error, message: aimed.error.message.replaceAll('featureStudio.aim', name) } };
        const studio = !(aimed instanceof Promise) && 'value' in aimed ? String((aimed.value as { name: string }).name) : '';
        const lines = String(given.text).split(/\r\n?|\n/).length;
        what = () => [`Write the Feature Studio ${cut(studio)}: ${lines} ${lines === 1 ? 'line' : 'lines'} of FeatureScript`];
      }
      if (name === 'document.deleteWorkspace') {
        // The toolkit reads the workspaces cadflow's tabs have open right before it deletes, and
        // deletes nothing for a caller that stopped meanwhile.
        const keep = async () => {
          const open = await workspacesOpen();
          return alive(pkg) ? open : null;
        };
        const send = () => (alive(pkg) ? toolkit!.call(name, { ...given, keep }) : off(pkg.name));
        if (asking.length === 0) return gatedTurn(given, send);
        // The person is asked about one workspace by its id and name, and the id they saw is the one
        // deleted. A delete the toolkit would refuse, as of Main or a workspace a tab has open, is
        // refused with its reason before anyone is asked, so nobody can always allow it.
        return Promise.resolve(toolkit.call('document.deletable', { ...given, keep })).then((found): ToolkitAnswer | Promise<ToolkitAnswer> => {
          // A caller that stopped meanwhile asks nobody. The error names what the caller called.
          if (!alive(pkg)) return off(pkg.name);
          if ('error' in found) return { error: { ...found.error, message: found.error.message.replaceAll('document.deletable', name) } };
          const { id, name: called } = found.value as { id: string; name: string };
          given = { ...given, workspace: id };
          // The warning comes first, as the bar cuts a long line at its end.
          return gatedTurn(given, send, () => [`Cannot be undone: delete the workspace ${cut(called, 60)} (${id})`]);
        });
      }
      const send = () => {
        if (!alive(pkg)) return off(pkg.name);
        const answer = toolkit!.call(name, given);
        if (!(answer instanceof Promise)) return answer;
        // A call that moved the tab answers once cadflow knows the new place, so what the caller asks next works there.
        return answer.then((done) => (look(), done));
      };
      // A call that does not wait its turn, as an import that can take minutes, holds up nothing after it.
      return flags.inTurn ? gatedTurn(given, send, what) : gated(pkg, asking, what, send);
    }
    const planner = Object.hasOwn(planners, name) ? planners[name]! : null;
    if (!planner)
      return gated(
        pkg,
        asking,
        () => described(name, args),
        () => toolkit!.call(name, args),
      );
    const unknown = args && typeof args === 'object' ? Object.keys(args).filter((key) => !['changes', 'tab', 'run'].includes(key)) : [];
    if (unknown.length > 0) return { error: { code: 'invalid-args', message: `${name} takes the changes and a tab, not ${unknown.join(', ')}.` } };
    // A step of its own would wait for the step in parts the package has open, which waits for it.
    if (inParts.has(pkg.id)) return { error: { code: 'busy', message: 'A step in parts of yours is open: send these changes with step.change.' } };
    const { place: where, plan } = planner;
    // The step goes to the tab on screen now, even if a handler takes its time.
    const elementId = toolkit.element();
    const workspaceId = workspaceNow();
    // The tab the step is for, when it is given, by its name or id: the toolkit refuses one not on screen.
    const tab = (args as { tab?: unknown } | null)?.tab;
    // A step that cannot go where it is sent is refused here, so no package hears of a change that
    // never happens and nobody is asked to approve one.
    const aimed = toolkit.call('step.aim', { change: name, elementId, workspaceId, ...(tab === undefined ? {} : { tab }) });
    // The error names what the package called.
    if (!(aimed instanceof Promise) && 'error' in aimed) return { error: { ...aimed.error, message: aimed.error.message.replaceAll('step.aim', name) } };
    // The main process hears how far the step has got, so the person sees it and can stop it.
    const stepFor = asking.length === 0 ? {} : { outside: [...asking] };
    const progress = (doneSoFar: number, of: number) => host.send({ type: 'step', step: { package: pkg.id, place: where, done: doneSoFar, of, ...stepFor } });
    // Sends planned changes to the toolkit in the tab's turn: the whole step, or with `more` its first part.
    const toToolkit = (planned: unknown, more?: (result: unknown) => Promise<unknown>) =>
      inTurn(async (): Promise<ToolkitAnswer> => {
        if (!alive(pkg)) return off(pkg.name);
        try {
          return await toolkit!.call(name, {
            plan: planned,
            elementId,
            workspaceId,
            by: pkg.name,
            progress,
            ...(more ? { more } : {}),
            ...(tab === undefined ? {} : { tab }),
          });
        } finally {
          host.send({ type: 'step', step: null });
        }
      });
    // Changes go through the model.changing chain, then to `final` planned. What final did is the
    // answer, whatever a handler returns after passing them on.
    // `now` is who the changes are for as they are sent, which for a part of a step is as it is sent.
    // `over` says a part's step has ended, so the person is not asked about a part that cannot be sent.
    const chained = (
      given: unknown,
      final: (planned: unknown) => Promise<ToolkitAnswer>,
      now: readonly string[] = asking,
      onAsked?: (ask: number) => void,
      over?: () => boolean,
    ): ToolkitAnswer | Promise<ToolkitAnswer> => {
      const changes = jsonCopy(given);
      const first = plan(changes);
      if ('error' in first) return first;
      const accept = (_event: object, changed: unknown) => {
        const passed = (jsonCopy(changed) as { changes?: unknown } | undefined)?.changes;
        const planned = plan(passed);
        if ('error' in planned)
          throw Object.assign(new TypeError(`Pass on model.changing with changes ${name} takes. ${planned.error.message}`), { code: 'invalid-args' });
        return { changes: passed, package: pkg.id, place: where };
      };
      let done: ToolkitAnswer | undefined;
      // The person is asked last, about the changes as every package passed them on: that is what is sent.
      const send = (event: { changes?: unknown }) =>
        Promise.resolve(
          over?.()
            ? final(undefined)
            : gated(
                pkg,
                now,
                () => described(name, event),
                () => final((plan(event.changes) as { plan: unknown }).plan),
                onAsked,
              ),
        ).then((answer) => {
          done = answer;
          if ('error' in answer) throw Object.assign(new Error(answer.error.message), { code: answer.error.code });
          return answer.value;
        });
      const sent = () => (done && 'value' in done ? { value: jsonCopy(done.value) } : done!);
      // The handlers that run for a program's own step do its work, so their changes wait too.
      const changing = () => listeners.chain('model.changing', { changes, package: pkg.id, place: where }, send, accept);
      return (pkg.id === outside.id ? forOutside(pkg.call, now, changing) : changing()).then(
        (outcome) => (done ? sent() : { error: { code: 'canceled', message: `${outcome.stoppedBy ?? 'A package'} stopped this change.` } }),
        (error: unknown) => (done ? sent() : { error: thrownFailure(error) }),
      );
    };
    const run = (args as { run?: unknown } | null)?.run;
    if (typeof run !== 'function') return chained((args as { changes?: unknown } | null)?.changes, (planned) => toToolkit(planned));

    // A step in parts: the package's function sends each part with step.change and reads the model
    // between. The toolkit asks for each next part once the last one answered, and keeps them one step.
    const step = {};
    inParts.set(pkg.id, step);
    let whole: Promise<ToolkitAnswer> | undefined;
    let finished: FunctionAnswer | undefined;
    let toolkitWaits: ((part: unknown) => void) | undefined;
    // Stops the toolkit's minute for the next part, once the package has sent it.
    let holdToolkit: (() => () => void) | undefined;
    // The part's ask while it waits for the person, taken back if the step ends meanwhile.
    let openAsk: number | undefined;
    const withdraw = () => {
      if (openAsk !== undefined) host.send({ type: 'unask', ask: openAsk });
      openAsk = undefined;
    };
    let packageWaits: ((answer: ToolkitAnswer) => void) | undefined;
    // What the toolkit gets once the function is done: no more parts, or the function's failure.
    const ending = (answer: FunctionAnswer) => ('error' in answer ? { error: { code: answer.error.code, message: answer.error.message } } : null);
    const more = (result: unknown, hold?: () => () => void) =>
      new Promise<unknown>((resolve) => {
        holdToolkit = hold;
        const waiting = packageWaits;
        packageWaits = undefined;
        waiting?.({ value: result });
        if (finished) resolve(ending(finished));
        // Its package stopped while the toolkit made the last part: nothing more comes.
        else if (ended) resolve(ended);
        else toolkitWaits = resolve;
      });
    let ended: ToolkitAnswer | undefined;
    // The step's failure, which answers the call at once, though the function may never return.
    let failedWith: ((answer: ToolkitAnswer) => void) | undefined;
    const failed = new Promise<ToolkitAnswer>((resolve) => (failedWith = resolve));
    let sending = false;
    // Its package stopped: the toolkit, a part still waiting and the call all hear so at once, and
    // the person's open question about a part is taken back.
    endSteps.set(pkg.id, () => {
      if (ended || finished) return;
      const answer = off(pkg.name);
      ended = answer;
      withdraw();
      const toolkitWaiting = toolkitWaits;
      toolkitWaits = undefined;
      toolkitWaiting?.(answer);
      const waiting = packageWaits;
      packageWaits = undefined;
      waiting?.(answer);
      failedWith?.(answer);
    });
    const part = (given: unknown): ToolkitAnswer | Promise<ToolkitAnswer> => {
      // A package stopped mid-step, as when it is turned off, sends nothing more.
      if (!alive(pkg)) return off(pkg.name);
      if (ended || finished) return { error: { code: 'failed', message: 'The step has ended, so step.change sends nothing more.' } };
      if (sending) return { error: { code: 'busy', message: 'Wait for step.change to answer before you send the next part.' } };
      sending = true;
      // Who a part is for is who works in the tab as it is sent: the step may have opened for no one.
      const now = [...new Set([...asking, ...askingFor(pkg)])];
      // The hold stays for a part after this one, should the toolkit never get this one.
      const resume = holdToolkit?.();
      const sent = chained(
        given,
        (planned) => {
          // The step, or the function, may have ended while a handler held this part.
          if (ended || finished)
            return Promise.resolve(
              ended && 'error' in ended ? ended : { error: { code: 'failed', message: 'The step has ended, so step.change sends nothing more.' } },
            );
          return new Promise<ToolkitAnswer>((resolve) => {
            packageWaits = resolve;
            if (whole) {
              const waiting = toolkitWaits;
              toolkitWaits = undefined;
              waiting?.({ plan: planned });
              return;
            }
            whole = toToolkit(planned, more).then((answer) => {
              ended = answer;
              withdraw();
              if ('error' in answer) failedWith?.(answer);
              // A part still waiting gets the step's failure.
              const waiting = packageWaits;
              packageWaits = undefined;
              waiting?.(answer);
              return answer;
            });
          });
        },
        now,
        (ask) => {
          openAsk = ask;
          // The step may have ended while the person's question was made ready.
          if (ended || finished) withdraw();
        },
        () => Boolean(ended || finished),
      );
      return Promise.resolve(sent).finally(() => {
        sending = false;
        openAsk = undefined;
        // A part that was never given back to the toolkit leaves its minute running again.
        resume?.();
      });
    };
    const fromFunction = Promise.resolve()
      .then(() => (run as (send: typeof part) => Promise<FunctionAnswer>)(part))
      .then(async (answer): Promise<ToolkitAnswer> => {
        finished = answer;
        withdraw();
        const waiting = toolkitWaits;
        toolkitWaits = undefined;
        waiting?.(ending(answer));
        if (!whole) return ending(answer) ?? { value: { added: [], refs: {} } };
        const result = await whole;
        return 'value' in result ? { value: jsonCopy(result.value) } : result;
      });
    return Promise.race([fromFunction, failed]).finally(() => {
      // An old step that ends late leaves a newer one's entry alone.
      if (inParts.get(pkg.id) !== step) return;
      inParts.delete(pkg.id);
      endSteps.delete(pkg.id);
    });
  }

  // Whether an event is a before- or an after-event, for a package that listens for it: cadflow's,
  // or one a package it needs sends. Listening for a needed package that is off does
  // nothing: when it comes on, the listening package starts again.
  function kindOf(pkg: PagePackage, name: string): { kind: 'before' | 'after' } | { quiet: true } | { error: { code: string; message: string } } {
    if (Object.hasOwn(eventKinds, name)) return { kind: eventKinds[name as EventName] };
    const owner = ownerOf(
      name,
      offerings().map((o) => o.pkg),
    );
    if (owner) {
      if (!mayReach(pkg, owner.id))
        return { error: { code: 'not-needed', message: `${pkg.id} does not list ${owner.id} in its manifest's needs, so it cannot hear ${name}.` } };
      const declared = owner.events.find((e) => e.id === name);
      return declared ? { kind: declared.kind } : { error: { code: 'unknown-event', message: `${owner.name} sends no event named ${name}.` } };
    }
    if (ownerOf(name, pkg.needs)) return { quiet: true };
    return { error: { code: 'unknown-event', message: `cadflow has no event named ${name}, and no package that ${pkg.id} needs sends it.` } };
  }

  // Sends a package's own event through the same listeners and chain as cadflow's.
  function emit(pkg: PagePackage, name: string, data: unknown, final?: (event: unknown) => Promise<FunctionAnswer>): ToolkitAnswer | Promise<ToolkitAnswer> {
    if (Object.hasOwn(eventKinds, name)) return { error: { code: 'not-yours', message: `${name} is one of cadflow's events: only cadflow sends it.` } };
    const declared = pkg.events.find((e) => e.id === name);
    if (!declared) return { error: { code: 'unknown-event', message: `${pkg.id}'s manifest declares no event named ${name}.` } };
    const shape = declared.data ?? { type: 'object' as const };
    const event = jsonCopy(data);
    const wrong = problemWith(shape, event);
    if (wrong) return { error: { code: 'invalid-args', message: `${name} cannot carry this: ${wrong}.` } };
    if (declared.kind === 'after') {
      listeners.emit(name, event as object);
      tellOutside(pkg, name, event);
      return { value: {} };
    }
    if (!final)
      return {
        error: {
          code: 'invalid-args',
          message: `${name} is a before-event: give emit a function that does what it is about, which runs once the chain passes the event on.`,
        },
      };
    const accept = (_event: object, changed: unknown) => {
      const copy = jsonCopy(changed);
      const bad = problemWith(shape, copy);
      if (bad) throw new TypeError(`Pass on ${name} as its manifest allows: ${bad}.`);
      return copy as object;
    };
    // A before-event goes out once its handlers let it go ahead, as they left it.
    const last = (current: object) => {
      tellOutside(pkg, name, current);
      return final(current).then((answer) => {
        if ('error' in answer) throw Object.assign(new Error(answer.error.message), { code: answer.error.code });
        return answer.value;
      });
    };
    return listeners.chain(name, event as object, last, accept).then(
      (outcome) => {
        const value = jsonCopy(outcome.value);
        return { value: { ...(value === undefined ? {} : { value }), ...(outcome.stoppedBy ? { stoppedBy: outcome.stoppedBy } : {}) } };
      },
      (error: unknown) => ({ error: thrownFailure(error) }),
    );
  }

  // Whether each package started in this tab, so a package that needs it waits for it.
  const starting = new Map<string, Promise<boolean>>();

  /**
   * Starts a package's code, once the packages it needs that this tab was given have started.
   * The packages come in start order, so the packages it needs are already starting.
   */
  function start(pkg: PagePackage, given: ReadonlyMap<string, PagePackage>): void {
    let settle!: (ok: boolean) => void;
    const ready = new Promise<boolean>((resolve) => (settle = resolve));
    const run: Running = { pkg, world: nextWorld++, alive: true, handlers: new Map(), functions: new Map(), ready, settings: { ...pkg.settings }, stops: [] };
    running.set(pkg.id, run);
    starting.set(pkg.id, ready);
    const url = codeUrl(pkg);
    let failed = false;
    // Each call the package makes goes into its log, with how long it took and the error it got.
    const called = (kind: 'call' | 'sent', name: string, make: () => ToolkitAnswer | Promise<ToolkitAnswer>): ToolkitAnswer | Promise<ToolkitAnswer> => {
      const begun = performance.now();
      const answer = make();
      const note = (got: ToolkitAnswer) => {
        trace({
          package: pkg.id,
          revision: pkg.revision,
          kind,
          name,
          ms: since(begun),
          ...('error' in got ? { error: { code: got.error.code, message: got.error.message } } : {}),
        });
        return got;
      };
      return answer instanceof Promise ? answer.then(note) : note(answer);
    };
    const api: RawApi = {
      handle(command, fn) {
        if (!run.alive) return off(pkg.name);
        if (!command.startsWith(`${pkg.id}.`)) return { error: { code: 'not-yours', message: `${command} is not one of ${pkg.id}'s commands.` } };
        if (pkg.panels.some((p) => panelCommands(p.id).includes(command as never))) {
          return { error: { code: 'invalid-args', message: `${command} shows a panel, so cadflow runs it: draw the panel with cadflow.screen.panel.` } };
        }
        run.handlers.set(command, fn);
        return { value: undefined };
      },
      setting(id) {
        if (!run.alive) return off(pkg.name);
        if (pkg.secrets.includes(id))
          return { error: { code: 'not-available', message: `${id} is a secret, which only host code reads, with cadflow.secrets.get.` } };
        if (!Object.hasOwn(run.settings, id)) return { error: { code: 'setting-not-found', message: `${pkg.id} has no setting named ${id}.` } };
        return { value: run.settings[id] };
      },
      on(name, filter, handler) {
        if (!run.alive) return off(pkg.name);
        const kind = kindOf(pkg, name);
        if ('error' in kind) return kind;
        if (!isFilter(filter))
          return { error: { code: 'invalid-args', message: 'A filter is an object of plain values to match, such as { command: "acme.count" }.' } };
        if ('quiet' in kind) return { value: 0 };
        const before = kind.kind === 'before';
        // The handler the chain runs: the package's own answer, turned back into a value, the
        // failure it let through, or a failure of its own. The chain times it and records it.
        const adapter = (event: never, next: never) => {
          let failure: unknown;
          const rawNext: RawNext | undefined = before
            ? (changed) =>
                (next as unknown as (changed?: unknown) => Promise<unknown>)(changed).then(
                  (value) => ({ value: jsonCopy(value) }),
                  (error: unknown) => {
                    failure = error;
                    return { error: thrownFailure(error) };
                  },
                )
            : undefined;
          // A handler set off while programs' work runs is theirs until it answers, even once the
          // chain skipped it for its time and ended.
          return forOutside({}, askingFor(pkg), () =>
            Promise.resolve(handler(event, rawNext)).then((answer) => {
              // A failure is said by the chain, with the error's places in the page file.
              if (answer && 'threw' in answer) throw Object.assign(new Error(answer.threw), { frames: framesOf(answer.stack, url, pkg.code) });
              if (answer && 'passed' in answer) throw failure;
              return answer?.value;
            }),
          );
        };
        const id = nextListener++;
        stopListening.set(id, listeners.add(pkg.id, name, filter as JsonObject | null, adapter));
        return { value: id };
      },
      off(id) {
        stopListening.get(id)?.();
        stopListening.delete(id);
      },
      toolkit(name, args) {
        if (!run.alive) return off(pkg.name);
        return called('call', `cadflow.${name}`, () => toolkitCall(pkg, name, args));
      },
      offer(id, fn) {
        if (!run.alive) return off(pkg.name);
        if (!id.startsWith(`${pkg.id}.`)) return { error: { code: 'not-yours', message: `${id} is not one of ${pkg.id}'s functions.` } };
        if (!pkg.functions.some((f) => f.id === id))
          return { error: { code: 'function-not-found', message: `${pkg.id}'s manifest declares no function named ${id}.` } };
        run.functions.set(id, async (args, info) => {
          const begun = performance.now();
          const answer = await fn(args, info);
          // As the caller gets it (functions.ts): only a code the manifest lists keeps its code, and an
          // answer the manifest does not allow fails.
          const declared = pkg.functions.find((f) => f.id === id);
          const value = 'value' in answer ? jsonCopy(answer.value) : undefined;
          const bad = 'value' in answer && declared?.result ? problemWith(declared.result, value === undefined ? null : value) : null;
          const failure =
            'error' in answer
              ? failureIn(pkg, { ...answer.error, code: Object.hasOwn(declared?.errors ?? {}, answer.error.code) ? answer.error.code : 'failed' })
              : bad
                ? { code: 'failed', message: `It answered with something its manifest does not allow: ${bad}.` }
                : null;
          const error = failure ? { error: failure, values: jsonCopy(args) as never } : {};
          trace({ package: pkg.id, revision: pkg.revision, kind: 'function', name: id, ms: since(begun), ...error });
          // The caller gets the value checked here, so the log and the caller cannot disagree.
          return 'value' in answer ? { value } : answer;
        });
        return { value: undefined };
      },
      call(id, args) {
        if (!run.alive) return off(pkg.name);
        return called('call', id, () =>
          callFunction({
            id,
            args,
            caller: { pkg },
            running: offerings,
            toolkit: (name, a) => toolkitCall(pkg, name, a),
            hosts: () => hosts,
            callHost: callHost(pkg),
          }),
        );
      },
      runCommand(id, args) {
        if (!run.alive) return off(pkg.name);
        const copied = jsonCopy(args);
        if (!isJsonObject(copied)) return { error: { code: 'invalid-args', message: commandArgsNotAnObject } };
        return called('call', id, () => runFor(pkg)(id, copied));
      },
      emit(name, data, final) {
        if (!run.alive) return off(pkg.name);
        return called('sent', name, () => emit(pkg, name, data, final));
      },
      notify(text) {
        if (!run.alive) return off(pkg.name);
        host.send({ type: 'notice', package: pkg.id, text });
        return { value: undefined };
      },
      service(request) {
        if (!run.alive) return off(pkg.name);
        const asked = packageRequest.safeParse(jsonCopy(request));
        if (!asked.success)
          return { error: { code: 'invalid-args', message: `It cannot take these arguments: ${asked.error.issues[0]?.message ?? 'they do not fit'}.` } };
        return called('call', `cadflow.${asked.data.name}`, () => askMain(pkg, asked.data));
      },
      propose(kind, asked) {
        if (!run.alive) return off(pkg.name);
        return called('call', `cadflow.propose.${kind}`, () => propose(pkg, kind, asked));
      },
      copy(text) {
        if (!run.alive) return off(pkg.name);
        if (typeof text !== 'string' || text.length > copyLimit)
          return { error: { code: 'invalid-args', message: `clipboard.writeText takes text of at most ${copyLimit} characters.` } };
        host.send({ type: 'copy', package: pkg.id, text });
        return { value: undefined };
      },
      styles(text) {
        return styleRefusal(pkg.asks, String(text), host.origin);
      },
      log(text, level) {
        if (run.alive) host.send({ type: 'log', package: pkg.id, level: level === 'warn' || level === 'error' ? level : 'info', message: String(text) });
      },
      uncaught(message, stack, promise) {
        if (!run.alive) return;
        const frames = framesOf(String(stack), url, pkg.code);
        host.send({
          type: 'uncaught',
          package: pkg.id,
          revision: pkg.revision,
          message: String(message),
          ...(promise === true ? { promise } : {}),
          ...(frames.length > 0 ? { frames } : {}),
        });
      },
      onStop(fn) {
        run.stops.push(fn);
      },
      failed(message, stack) {
        if (!run.alive) return;
        failed = true;
        failedHere.add(`${pkg.id}@${pkg.revision}`);
        const frames = framesOf(stack, url, pkg.code);
        stop(run);
        flush();
        host.send({ type: 'failed', package: pkg.id, revision: pkg.revision, message, ...(frames[0] ? { line: frames[0].line, frames } : {}) });
      },
      evaluated(call, answer) {
        const asked = evaluating.get(call);
        if (asked?.pkg !== pkg.id) return;
        evaluating.delete(call);
        asked.done(answer);
      },
      screen: screen.raw(pkg, () => run.alive),
    };
    const begin = () => {
      const begun = performance.now();
      // The screen library goes first: the bootstrap puts what it makes on cadflow.screen.
      const library = host.screen ? [{ code: host.screen.library, url: 'cadflow-package:///screen.js' }] : [];
      return host
        .world(
          run.world,
          pkg.id,
          api,
          [...library, { code: bootstrap, url: 'cadflow-package:///bootstrap.js' }, { code: guardCode(pkg.code), url }],
          worldPolicy(pkg.asks),
        )
        .then(
          () => {
            const ok = !failed && run.alive;
            if (ok) host.send({ type: 'started', package: pkg.id, revision: pkg.revision, ms: since(begun) });
            settle(ok);
          },
          (error: unknown) => {
            api.failed(String(error), '');
            settle(false);
          },
        );
    };
    // A needed package this tab was given that is not starting failed here earlier.
    const waits = pkg.needs.flatMap((need) => {
      if (!given.has(need.id)) return [];
      return [(starting.get(need.id) ?? Promise.resolve(false)).then((ok) => ({ need, ok }))];
    });
    if (waits.length === 0) return void begin();
    void Promise.all(waits).then((results) => {
      if (!run.alive) return settle(false);
      const missing = results.find((r) => !r.ok && !r.need.optional);
      if (!missing) return void begin();
      failedHere.add(`${pkg.id}@${pkg.revision}`);
      stop(run);
      host.send({
        type: 'failed',
        package: pkg.id,
        revision: pkg.revision,
        message: `It needs ${given.get(missing.need.id)?.name ?? missing.need.id}, which did not start in this tab.`,
      });
      settle(false);
    });
  }

  async function runCommand(call: number, pkg: string, command: string, args: JsonObject, from: string | undefined): Promise<void> {
    let run = running.get(pkg);
    // A panel's commands are the screen's: it shows the panel with the package's code or closes it.
    if (run?.pkg.panels.some((p) => panelCommands(p.id).includes(command as never))) {
      await run.ready;
      run = running.get(pkg) ?? run;
      const begun = performance.now();
      const answer = screen.panelCommand(run.pkg, command) ?? { error: { code: 'no-handler', message: `${command} is not one of ${pkg}'s panels any more.` } };
      trace({
        package: pkg,
        revision: run.pkg.revision,
        kind: 'command',
        name: command,
        ms: since(begun),
        ...('error' in answer ? { error: answer.error } : {}),
      });
      host.send('error' in answer ? { type: 'error', call, ...answer.error } : { type: 'result', call });
      return;
    }
    // A command that comes as the package starts, as during a reload, waits until its code has run,
    // and for a newer start that replaced it meanwhile.
    while (run && !run.handlers.has(command)) {
      await run.ready;
      const now = running.get(pkg);
      if (now === run) break;
      run = now;
    }
    const fn = run?.handlers.get(command);
    if (!run || !fn) {
      const message = `${command} has no code in this tab: the package did not hand it to cadflow.commands.handle.`;
      // A package running here that left its command out is the package's failure, said as any other.
      if (run) {
        trace({ package: pkg, revision: run.pkg.revision, kind: 'command', name: command, ms: 0, error: { code: 'no-handler', message }, values: args });
        flush();
      }
      host.send({ type: 'error', call, code: 'no-handler', message });
      return;
    }
    const begun = performance.now();
    // The bootstrap's wrapper answers instead of throwing; anything else that fails is said the same way.
    const answer = await Promise.resolve()
      .then(() => fn(args, from === undefined ? {} : { package: from }))
      .then(
        (got): FunctionAnswer => (got && typeof got === 'object' && ('value' in got || 'error' in got) ? got : { value: got }),
        (error: unknown): FunctionAnswer => ({ error: thrownFailure(error) }),
      );
    if ('error' in answer) {
      trace({
        package: pkg,
        revision: run.pkg.revision,
        kind: 'command',
        name: command,
        ms: since(begun),
        error: failureIn(run.pkg, answer.error),
        values: args,
      });
      flush();
      host.send({ type: 'error', call, code: answer.error.code, message: answer.error.message });
      return;
    }
    trace({ package: pkg, revision: run.pkg.revision, kind: 'command', name: command, ms: since(begun) });
    const value = jsonCopy(answer.value);
    host.send({ type: 'result', call, ...(value === undefined ? {} : { value: value as never }) });
  }

  // Code an outside program runs in a package's world. It is the body of an async function,
  // and says what it gave through the world's own link to cadflow, so nothing waits on how the
  // browser hands back a script's value.
  const evaluating = new Map<number, { pkg: string; done: (answer: Evaluated) => void }>();
  // What packages' hosts show in this tab runs in a world of cadflow's own, made when one first
  // shows something, as a package named cadflow, an id no package may take. A world that could not
  // be made is tried again the next time.
  const cadflowScreen: PagePackage = {
    id: 'cadflow',
    name: 'cadflow',
    revision: 0,
    code: '',
    file: '',
    settings: {},
    secrets: [],
    functions: [],
    events: [],
    needs: [],
    commands: [],
    panels: [],
    asks: { network: [], onshape: false, workspaces: false },
  };
  type Show = (tasks: HostTaskNote[]) => void;
  let cadflowWorld: Promise<Show | null> | null = null;
  // The latest of the hosts' notes, which the world shows once it is made.
  let hostTasks: HostTaskNote[] = [];
  // The notes a world could not be made for: it is tried again for other notes, not for each update.
  let failedFor: string | null = null;
  function cadflowShow(library: string): Promise<Show | null> {
    cadflowWorld ??= new Promise<Show | null>((resolve) => {
      const api: CadflowRaw = {
        screen: screen.raw(cadflowScreen, () => true),
        serve: (show) => resolve(show),
        cancel: (id) => host.send({ type: 'cancelHostTask', id: String(id) }),
      };
      const scripts = [
        { code: library, url: 'cadflow-package:///screen.js' },
        { code: cadflowBootstrap, url: 'cadflow-world:///bootstrap.js' },
      ];
      host.world(nextWorld++, 'cadflow', api, scripts, worldPolicy(cadflowScreen.asks)).then(
        () => resolve(null),
        () => resolve(null),
      );
    }).then((show) => {
      if (!show) cadflowWorld = null;
      return show;
    });
    return cadflowWorld;
  }
  // Each list of hosts' notes is the whole of them; a page that never showed one makes no world for none.
  function showHostTasks(tasks: HostTaskNote[]): void {
    const library = host.screen?.library;
    hostTasks = tasks;
    const ids = tasks.map((task) => task.id).join('\n');
    if (library === undefined || (!cadflowWorld && (tasks.length === 0 || ids === failedFor))) return;
    void cadflowShow(library).then((show) => {
      failedFor = show ? null : ids;
      show?.(hostTasks);
    });
  }

  async function evaluate(call: number, pkg: string, code: string): Promise<void> {
    const run = running.get(pkg);
    if (!run || !(await run.ready) || !run.alive) {
      host.send({ type: 'error', call, code: 'package-off', message: `${pkg} is not running in this tab.` });
      return;
    }
    const url = `cadflow-eval://${pkg}/${call}`;
    const answer = await new Promise<Evaluated>((done) => {
      evaluating.set(call, { pkg, done });
      const script = `(() => { const raw = globalThis.__cadflowRaw; (async function () {\n${code}\n}).call(globalThis).then((value) => { let json; try { json = JSON.stringify(value); } catch (error) { return raw.evaluated(${call}, { failed: 'What the code returned cannot be turned into JSON: ' + String(error && error.message || error) }); } raw.evaluated(${call}, json === undefined ? {} : { json }); }, (error) => raw.evaluated(${call}, { thrown: { code: error && typeof error.code === 'string' ? error.code : 'failed', message: String(error && error.message || error), stack: String(error && error.stack || '') } })); })()`;
      host.run(run.world, { code: script, url }).catch((error: unknown) => {
        evaluating.delete(call);
        done({ failed: `The code could not run: ${String(error)}` });
      });
    });
    if ('failed' in answer) return host.send({ type: 'error', call, code: 'failed', message: answer.failed });
    // What the code threw is its answer, with its code, as a function's own error is.
    if ('thrown' in answer) {
      // The code's first line is the script's second.
      const line = framesOf(answer.thrown.stack, url)[0]?.line;
      // Cut as a function's own error is, in the page's error message.
      const message = `${answer.thrown.message}${line && line > 1 ? ` (line ${line - 1} of the code)` : ''}`;
      return host.send({ type: 'result', call, value: { error: { code: String(answer.thrown.code).slice(0, 40), message: message.slice(0, 2000) } } });
    }
    // The world makes the JSON text, and a package can change how its world does that.
    let value: unknown;
    try {
      value = answer.json === undefined ? undefined : JSON.parse(answer.json);
    } catch {
      host.send({ type: 'error', call, code: 'failed', message: 'What the code returned did not come back as JSON.' });
      return;
    }
    host.send({ type: 'result', call, value: value === undefined ? {} : { result: value as never } });
  }

  // Runs a before-event's chain for the main process. The end of the chain is the main process's
  // to run, such as the command, so the page asks for it and waits for what it gave.
  async function runChain(chain: number, name: string, event: object): Promise<void> {
    const final = (current: object) =>
      new Promise<unknown>((resolve, reject) => {
        proceeding.set(chain, { resolve, reject });
        host.send({ type: 'proceed', chain, event: current as JsonObject });
      });
    // The main process gives up on a page that falls silent; a chain still at work says so.
    const alive = setInterval(() => host.send({ type: 'chainAlive', chain }), chainAliveEvery);
    try {
      const outcome =
        name === 'command.running'
          ? await listeners.chain(name, event as CommandEvent, final, acceptCommand)
          : await listeners.chain(name, event, final, (original) => original);
      const value = jsonCopy(outcome.value);
      host.send({
        type: 'chained',
        chain,
        ...(value === undefined ? {} : { value: value as never }),
        ...(outcome.stoppedBy ? { stoppedBy: outcome.stoppedBy } : {}),
      });
    } catch (error) {
      host.send({ type: 'chained', chain, error: thrownFailure(error) });
    } finally {
      clearInterval(alive);
      proceeding.delete(chain);
    }
  }

  host.onMessage((message) => {
    switch (message.type) {
      case 'packages': {
        document = message.onshape;
        if (!document) {
          opening?.leave('the tab left the document before Onshape opened it');
          // A test cut short starts afresh on coming back.
          testUntil.clear();
          clearTimeout(retest);
        }
        // The packages start first, so code that runs at once hears the first place.
        order = message.packages.map((p) => p.id);
        hosts = message.hosts;
        const given = new Map(message.packages.map((p) => [p.id, p]));
        for (const run of running.values()) if (given.get(run.pkg.id)?.revision !== run.pkg.revision) stop(run);
        // A package left out may start again later, as when it is turned back on, so code that
        // failed here gets another try then.
        for (const failed of failedHere) if (!given.has(failed.slice(0, failed.lastIndexOf('@')))) failedHere.delete(failed);
        const batch = startOrder(message.packages).filter((p) => !running.has(p.id) && !failedHere.has(`${p.id}@${p.revision}`));
        for (const pkg of batch) start(pkg, given);
        if (document && !toolkit) {
          ({ toolkit, screen: screenKit } = host.toolkit());
          // A piece that fails as Onshape changes under it is said once, as the self-test says one.
          toolkit.lost((check) => host.send({ type: 'checks', checks: [check] }));
          screen.toolkitReady();
        }
        // The self-test runs once Onshape has opened the document, however long that takes, and
        // again on coming back to the documents.
        if (document) void opened();
        break;
      }
      case 'settings': {
        const run = running.get(message.package);
        if (!run) break;
        const was = run.settings;
        run.settings = { ...message.values };
        for (const [id, value] of Object.entries(run.settings)) {
          if (!sameValue(was[id], value)) listeners.emit('setting.changed', { id, value }, run.pkg.id);
        }
        break;
      }
      case 'answer': {
        const asked = hostCalls.get(message.call);
        hostCalls.delete(message.call);
        asked?.resolve(message.error ? { error: message.error } : { value: message.value });
        break;
      }
      case 'call': {
        // A program's call of the toolkit is its own change; one into package code makes the changes meanwhile its.
        const own = message.function.startsWith('cadflow.');
        if (own) direct.add(message.call);
        const caller: ToolkitCaller = { ...outside, programs: message.outside ?? [], call: message.call };
        void forOutside(message.call, own ? undefined : message.outside, async () =>
          callFunction({
            id: message.function,
            args: message.args,
            caller: message.caller ? { host: message.caller } : 'outside',
            running: offerings,
            // callFunction never gives host code cadflow's own functions, so only an outside program gets here.
            toolkit: (name, a) => toolkitCall(caller, name, a),
          }),
        ).then((answer) => {
          direct.delete(message.call);
          if ('error' in answer) return host.send({ type: 'error', call: message.call, ...answer.error });
          const value = jsonCopy(answer.value);
          host.send({ type: 'result', call: message.call, ...(value === undefined ? {} : { value: value as never }) });
        });
        break;
      }
      case 'run':
        void forOutside(message.call, message.outside, () => runCommand(message.call, message.package, message.command, message.args, message.from));
        break;
      case 'eval':
        void forOutside(message.call, message.outside, () => evaluate(message.call, message.package, message.code));
        break;
      case 'hostTasks':
        showHostTasks(message.tasks);
        break;
      case 'answered': {
        const asked = asks.get(message.ask);
        asks.delete(message.ask);
        asked?.answer({ allowed: message.allowed, ...(message.reason === undefined ? {} : { reason: message.reason }) });
        break;
      }
      case 'stopCall':
        direct.delete(message.call);
        for (const [ask, { answer, calls }] of asks) {
          if (!calls.includes(message.call)) continue;
          asks.delete(ask);
          host.send({ type: 'unask', ask });
          answer({ allowed: false, code: 'canceled', reason: 'The person ran Stop what is running before they answered, so nothing was sent.' });
        }
        break;
      case 'chain':
        // Its handlers do the work of the programs whose call set it off.
        void forOutside(`chain ${message.chain}`, message.outside, () => runChain(message.chain, message.name, message.event));
        break;
      case 'proceeded': {
        const waiting = proceeding.get(message.chain);
        if (!waiting) break;
        if (message.error) waiting.reject(Object.assign(new Error(message.error.message), { code: message.error.code }));
        else waiting.resolve(message.value);
        break;
      }
      case 'event':
        listeners.emit(message.name, message.event);
        break;
      case 'stopStep':
        toolkit?.call('step.stop', {});
        return;
      case 'navigated':
        if (toolkit) watchPlace();
        break;
      case 'outside':
        outsideReads = message.events;
        outsidePackages = new Set(message.packages);
        watch();
        break;
      case 'panelPlaces':
        screen.setPanelPlaces(message.panels);
        break;
      case 'workspacesOpen':
        openAsked.get(message.call)?.(message.workspaces);
        openAsked.delete(message.call);
        break;
    }
  });
  host.send({ type: 'hello' });
}
