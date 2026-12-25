import { panelCommands } from '@cadflow/contracts/package';
import type { Frame, PagePackage, PageMessage, PanelPlace, PlacedPanel } from '@cadflow/contracts/page';
import type { ToolkitAnswer } from '@cadflow/toolkit/onshape-base';
import type { DialogEvent } from '@cadflow/toolkit/onshape-dialogs';
import type { OnshapeScreen, Rect } from '@cadflow/toolkit/onshape-screen';
import type { InText } from './keys.ts';
import type { Corner, DialogShown, Extent, IconNode, PlaceSpec, Point, ScreenInput, ScreenRaw } from './screen-types.ts';

/**
 * Where a host element sits: the column beside the document, a corner of the view, its top or bottom
 * bar, on a point in the model, by the pointer, or beside something as a box. A `dialog` host waits
 * there until the toolkit moves it into one of Onshape's dialogs.
 */
export type Slot = 'side' | Corner | 'prompt' | 'message' | 'point' | 'pointer' | 'beside' | 'dialog';
export type Theme = 'light' | 'dark';

/** One input event as the page's window saw it. `onHost` says it is aimed at a package's own interface. */
export interface DomInput {
  kind: 'keydown' | 'keyup' | 'pointerdown' | 'pointermove' | 'pointerup' | 'mousedown' | 'mouseup' | 'click';
  key: string;
  code: string;
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
  repeat: boolean;
  x: number;
  y: number;
  button: number;
  buttons: number;
  onHost: boolean;
}

/** What the screen needs of the tab's page: the preload gives the real one, a test its own. */
export interface PageDom {
  /** Adds a host element in a slot and answers the value of its `data-cadflow-screen`. */
  host(slot: Slot): string;
  remove(id: string): void;
  /** Places the slots: the view's rectangle, or the window when there is none, and where the document starts, for the side column. */
  layout(view: Rect | null, top: number): void;
  /** Moves a point or pointer host to a place in the view, in CSS pixels from the view's corner. */
  at(id: string, x: number, y: number, shown: boolean): void;
  /** Stands a box beside `what`, in CSS pixels from the view's corner, or in the upper middle of the view for null. It stays there, inside the view, as it grows and as the view changes size. */
  beside(id: string, what: Bounds | null): void;
  /** Puts a floating panel's host where the person left it in the view, or back in its corner's stack. */
  float(id: string, place: PanelPlace | null): void;
  theme(theme: Theme): void;
  /** Hears key and pointer input before the page does; `fn` answers true to keep an event from the page. */
  input(fn: (event: DomInput) => boolean): () => void;
  /** Hears where the pointer moves, keeping nothing from the page. */
  pointer(fn: (x: number, y: number) => void): () => void;
  resized(fn: () => void): () => void;
  /** Whether the focus is in a text box or a box of a package's interface, so keys pressed there are its own. */
  typing(where: InText): void;
}

/** What a box stands beside: a point, or the bounds of several. */
export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The width of the column beside the document, in CSS pixels. */
export const sideWidth = 320;
// A press and release closer than this is a click, not a drag.
const clickSlop = 4;
const pointerOffset = 16;
const besideGap = 16;
const viewEdge = 8;
const roomFor = (value: number, length: number, limit: number) => value >= viewEdge && value + length <= limit - viewEdge;
// Where a box of this width stands at the right or the left of `what`, or undefined with no room at either side.
const sideOf = (what: Bounds, width: number, limit: number) =>
  [what.right + besideGap, what.left - besideGap - width].find((value) => roomFor(value, width, limit));

// What bounds the part of a point, or of the line between two, that a view of `room` shows, or null when it shows none.
function inView([from, to = from]: { x: number; y: number }[], room: { width: number; height: number }): Bounds | null {
  if (!from || !to) return null;
  // How far along the line the view begins and ends to show it.
  let [first, last] = [0, 1];
  for (const [at, along, limit] of [
    [from.x, to.x - from.x, room.width],
    [from.y, to.y - from.y, room.height],
  ] as const) {
    if (along === 0) {
      if (at < 0 || at > limit) return null;
      continue;
    }
    const [one, other] = [-at / along, (limit - at) / along];
    first = Math.max(first, Math.min(one, other));
    last = Math.min(last, Math.max(one, other));
  }
  if (first > last) return null;
  const x = [first, last].map((part) => from.x + (to.x - from.x) * part);
  const y = [first, last].map((part) => from.y + (to.y - from.y) * part);
  return { left: Math.min(...x), top: Math.min(...y), right: Math.max(...x), bottom: Math.max(...y) };
}

/** Where a box stands from what it is beside: at a side of it, below or above it, or over it with no room for any. */
export type Side = 'beside' | 'below' | 'above' | 'over';

/**
 * Where a box of `size` stands in a view of `room`: to the right of `what`, or to its left, level
 * with its top, or below or above it when neither side has the room. It never leaves the view.
 * Beside nothing, it stands in the upper middle. `kept` is the side it stands at already, which it
 * does not leave as it grows.
 */
export function standBeside(
  room: { width: number; height: number },
  what: Bounds | null,
  size: { width: number; height: number },
  kept?: Side,
): { x: number; y: number; side: Side } {
  const within = (value: number, length: number, limit: number) => Math.round(Math.max(viewEdge, Math.min(value, limit - viewEdge - length)));
  // Level with nothing, it starts high enough to grow down where it stands.
  if (!what) return { x: within((room.width - size.width) / 2, size.width, room.width), y: within(room.height / 4, size.height, room.height), side: 'over' };
  const x = sideOf(what, size.width, room.width);
  if (x !== undefined) return { x: Math.round(x), y: within(what.top, size.height, room.height), side: 'beside' };
  const tops = { below: what.bottom + besideGap, above: what.top - besideGap - size.height, over: what.top };
  const side = kept && kept !== 'beside' ? kept : ((['below', 'above'] as const).find((s) => roomFor(tops[s], size.height, room.height)) ?? 'over');
  return { x: within(what.left, size.width, room.width), y: within(tops[side], size.height, room.height), side };
}

interface Host {
  pkg: string;
  slot: Slot;
  at?: Point;
  /** For a point: the tab of the document it is in, so it shows only there. */
  element?: string | null;
  /** For a panel: its id. */
  panel?: string;
  /** For a panel or a box: what the person closing it does. */
  close?: () => void;
  /** For a box: its package, which hears that it closed. */
  of?: PagePackage;
  /** For a row in a dialog: the dialog it is in. Its `close` takes it away as the dialog goes. */
  dialog?: string;
}

/** A row a package asked for in Onshape's feature dialogs, and the code that places it in one. */
interface DialogRow {
  pkg: string;
  /** The features whose dialogs it goes in; null for every one. */
  features: Set<string> | null;
  after: string | null;
  open: (dialog: DialogShown) => void;
}

interface Entries {
  made: { command: string; title: string; svg: string }[];
  run: (command: string) => void;
}

interface Holder {
  pkg: string;
  handler: (event: ScreenInput) => void;
  stops: (() => void)[];
  /** Stops hearing the page's input. */
  unhook: () => void;
  down: { x: number; y: number } | null;
  /** A left click is under way: told to the package, with its mouseup and click still to come. */
  clicking: boolean;
  /** Given back during such a click, whose rest is still kept from the page. */
  closing: boolean;
}

type Send = (message: PageMessage) => void;
const fail = (code: string, message: string): ToolkitAnswer => ({ error: { code, message } });
const ok: ToolkitAnswer = { value: undefined };
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.trim() !== '' && value.length <= max;
const iconName = /^[a-z0-9-]{1,60}$/;
const maxRows = 8;
const parameterId = /^[A-Za-z0-9_]{1,100}$/;
const notPanel = (pkg: PagePackage, id: unknown) =>
  fail('invalid-args', `${String(id)} is not one of ${pkg.id}'s panels. Declare it in the manifest's panels.`);

/**
 * The packages' interfaces in one tab: where each host element goes, who holds
 * the keyboard and pointer, and what each package put in Onshape's toolbar and menu and the shell's
 * top row. Everything of a package goes when it stops, and when its interface fails.
 */
export class PageScreen {
  readonly #hosts = new Map<string, Host>();
  readonly #off = new Set<string>();
  // The code that shows each declared panel, as its package's world handed it over.
  readonly #panels = new Map<string, { pkg: string; show: () => void }>();
  // What each package asked for in Onshape's toolbar and menu, kept to apply once the toolkit is ready.
  readonly #ui = { toolbar: new Map<string, Entries>(), menu: new Map<string, Entries>() };
  readonly #topRows = new Set<string>();
  // The rows packages asked for in Onshape's feature dialogs, by key, and the watch that places them.
  readonly #rows = new Map<string, DialogRow>();
  #nextRow = 1;
  #dialogs: (() => void) | null = null;
  // Where the person left floating panels, by panel id.
  #placed = new Map<string, PanelPlace>();
  #holder: Holder | null = null;
  #view: Rect | null = null;
  #theme: Theme = 'light';
  #pointer: { x: number; y: number } | null = null;
  #watching: (() => void)[] = [];

  readonly #dom: PageDom | undefined;
  readonly #kit: () => OnshapeScreen | null;
  readonly #hover: (fn: (over: string | null) => void) => (() => void) | null;
  readonly #icons: (name: string) => IconNode | null;
  readonly #send: Send;
  readonly #framesOf: (pkg: PagePackage, stack: string) => Frame[];
  readonly #element: () => string | null;
  readonly #atWork: () => readonly string[];

  constructor(options: {
    dom: PageDom | undefined;
    kit: () => OnshapeScreen | null;
    /** Watches what is under the pointer in the view: Onshape's own hover, which the toolkit's page part reads. */
    hover: (fn: (over: string | null) => void) => (() => void) | null;
    icons: (name: string) => IconNode | null;
    send: Send;
    /** The places in a package's page file that an error's stack names. */
    framesOf?: (pkg: PagePackage, stack: string) => Frame[];
    /** The id of the tab of the document on screen, as Onshape names it. */
    element?: () => string | null;
    /** The paired programs whose work runs in the tab. A click on a package's entry then counts for them too, since its own code can click it. */
    atWork?: () => readonly string[];
  }) {
    this.#element = options.element ?? (() => null);
    this.#atWork = options.atWork ?? (() => []);
    this.#dom = options.dom;
    this.#kit = options.kit;
    this.#hover = options.hover;
    this.#icons = options.icons;
    this.#send = options.send;
    this.#framesOf = options.framesOf ?? (() => []);
  }

  /** The screen part of a package's world's link to cadflow. */
  raw(pkg: PagePackage, alive: () => boolean): ScreenRaw {
    // A new run of the package, as after a rebuild or turning it off and on, gets its interface back.
    this.#off.delete(pkg.id);
    const gone = (): ToolkitAnswer | null =>
      !alive()
        ? fail('off', `${pkg.name} is turned off.`)
        : this.#off.has(pkg.id)
          ? fail('screen-off', `${pkg.name}'s interface was turned off in this tab after it failed.`)
          : !this.#dom
            ? fail('not-available', 'This page has no screen.')
            : null;
    const own = (command: unknown) => typeof command === 'string' && pkg.commands.some((c) => c.id === command);
    return {
      place: (spec, close) => {
        const stopped = gone();
        if (stopped) return stopped;
        if (spec?.place === 'panel' && !pkg.panels.some((p) => p.id === spec.id)) return notPanel(pkg, spec.id);
        if (spec?.place === 'panel' && [...this.#hosts.values()].some((host) => host.panel === spec.id))
          return fail('invalid-args', `${spec.id} is already open.`);
        if (spec?.place === 'dialog') return this.#placeRow(pkg, spec, close);
        return { value: this.#place(pkg, spec, typeof close === 'function' ? close : undefined) };
      },
      panel: (id, show) => {
        const stopped = gone();
        if (stopped) return stopped;
        const declared = pkg.panels.find((p) => p.id === id);
        if (!declared) return notPanel(pkg, id);
        if (typeof show !== 'function') return fail('invalid-args', 'Give panel the code that draws it.');
        this.#panels.set(id, { pkg: pkg.id, show });
        return { value: { title: declared.title, place: declared.place } };
      },
      moveFloat: (id, box, how) => {
        const host = this.#hosts.get(id);
        if (host?.pkg !== pkg.id || host.panel === undefined || host.slot === 'side' || !isBox(box)) return;
        const view = this.#kit()?.rects().view;
        if (!view) return;
        const place = placeIn(view, box, how?.sized === true ? null : this.#placed.get(host.panel));
        this.#placed.set(host.panel, place);
        this.#dom?.float(id, place);
        if (how?.done === true) this.#send({ type: 'panelPlaced', package: pkg.id, panel: host.panel, place });
      },
      move: (id, at) => {
        const host = this.#hosts.get(id);
        if (host?.pkg !== pkg.id || host.slot !== 'point') return;
        host.at = at;
        this.#refresh();
      },
      remove: (id) => {
        if (this.#hosts.get(id)?.pkg === pkg.id) this.#remove(id);
      },
      close: (id) => {
        const host = this.#hosts.get(id);
        if (host?.pkg === pkg.id && (host.panel || host.slot === 'beside')) this.#closeByPerson(pkg, id);
      },
      take: (handler, overView = true) => gone() ?? this.#take(pkg, handler, overView !== false),
      release: () => {
        if (this.#holder?.pkg === pkg.id) this.#release(false);
      },
      geometry: async (id) => gone() ?? this.#kit()?.geometry(String(id)) ?? fail('not-available', 'The 3D view is not ready.'),
      pointAt: async (x, y) => gone() ?? this.#kit()?.pointAt(Number(x), Number(y)) ?? fail('not-available', 'The 3D view is not ready.'),
      typing: (where) => {
        if (alive()) this.#dom?.typing(where === 'box' || where === true ? where : false);
      },
      icon: (name) => (typeof name === 'string' && iconName.test(name) ? this.#icons(name) : null),
      topRow: (item) => {
        const stopped = gone();
        if (stopped) return stopped;
        if (item !== null) {
          const i = item as Record<string, unknown>;
          if (typeof item !== 'object' || !isText(i.text, 40)) return fail('invalid-args', 'A top-row item needs text of at most 40 characters.');
          if (i.icon !== undefined && !(typeof i.icon === 'string' && this.#icons(i.icon)))
            return fail('invalid-args', `${String(i.icon)} is not one of Lucide's icons.`);
          if (i.command !== undefined && !own(i.command)) return fail('invalid-args', `${String(i.command)} is not one of ${pkg.id}'s commands.`);
          if (i.title !== undefined && !isText(i.title, 100)) return fail('invalid-args', 'title is text of at most 100 characters.');
          this.#send({
            type: 'topRow',
            package: pkg.id,
            item: {
              text: i.text as string,
              ...(i.icon ? { icon: i.icon as string } : {}),
              ...(i.command ? { command: i.command as string } : {}),
              ...(i.title ? { title: i.title as string } : {}),
            },
          });
        } else this.#send({ type: 'topRow', package: pkg.id, item: null });
        if (item !== null) this.#topRows.add(pkg.id);
        else this.#topRows.delete(pkg.id);
        return ok;
      },
      toolbar: (items) => gone() ?? this.#onshapeUi(pkg, 'toolbar', items, own),
      menu: (items) => gone() ?? this.#onshapeUi(pkg, 'menu', items, own),
      dialogRow: (options, open) => {
        const stopped = gone();
        if (stopped) return stopped;
        const given = (typeof options === 'object' && options !== null ? options : {}) as { feature?: unknown; after?: unknown };
        const features = given.feature === undefined ? null : Array.isArray(given.feature) ? given.feature : [given.feature];
        if (features !== null && (features.length === 0 || features.length > 50 || !features.every((f) => typeof f === 'string' && parameterId.test(f)))) {
          return fail('invalid-args', "feature is a feature's type, such as extrude, or a list of up to 50 of them.");
        }
        if (given.after !== undefined && !(typeof given.after === 'string' && parameterId.test(given.after)))
          return fail('invalid-args', "after is a row's parameter id, such as depth.");
        if (typeof open !== 'function') return fail('invalid-args', 'Give dialogRow a function that answers what to draw.');
        if ([...this.#rows.values()].filter((row) => row.pkg === pkg.id).length >= maxRows)
          return fail('invalid-args', `A package asks for at most ${maxRows} dialog rows; remove one first.`);
        const key = `row-${this.#nextRow++}`;
        const row: DialogRow = { pkg: pkg.id, features: features && new Set(features as string[]), after: (given.after as string | undefined) ?? null, open };
        this.#rows.set(key, row);
        this.#watchDialogs();
        // A dialog open now gets the row too, once the package has its key.
        const now = this.#kit()?.dialog();
        if (now) queueMicrotask(() => this.#rows.get(key) === row && this.#kit()?.dialog()?.dialog === now.dialog && this.#openRow(row, now));
        return { value: key };
      },
      dialogRowRemove: (key) => {
        if (this.#rows.get(key)?.pkg !== pkg.id) return;
        this.#rows.delete(key);
        this.#watchDialogs();
      },
      failed: (message, stack) => {
        if (!alive() || this.#off.has(pkg.id)) return;
        this.#off.add(pkg.id);
        // Its world still runs: a pick or question waiting on the person ends, and fails with screen-off.
        if (this.#holder?.pkg === pkg.id) this.#release(true);
        this.stop(pkg.id);
        const frames = this.#framesOf(pkg, String(stack));
        this.#send({
          type: 'screenFailed',
          package: pkg.id,
          revision: pkg.revision,
          message: String(message).slice(0, 2000),
          ...(frames.length > 0 ? { frames } : {}),
        });
      },
    };
  }

  /** Where the person left floating panels, from every tab. A panel not in the list goes back to its corner. */
  setPanelPlaces(panels: PlacedPanel[]): void {
    this.#placed = new Map(panels.map((p) => [p.panel, p.place]));
    for (const [id, host] of this.#hosts) if (host.panel !== undefined && host.slot !== 'side') this.#dom?.float(id, this.#placed.get(host.panel) ?? null);
  }

  // A panel's close command and close button, and Esc in a box, all end here: the package hears of it
  // through onClose.
  #closeByPerson(pkg: PagePackage, id: string): void {
    const host = this.#hosts.get(id)!;
    try {
      host.close?.();
    } catch (error) {
      // The package's onClose threw, or its world is gone; what it showed still goes.
      const title = pkg.panels.find((p) => p.id === host.panel)?.title ?? host.panel ?? 'A box';
      this.#send({
        type: 'log',
        package: pkg.id,
        level: 'error',
        message: `${title} closed, but what ${pkg.name} runs as it closes failed: ${String((error as Error)?.message ?? error)}`.slice(0, 10_000),
      });
    }
    this.#remove(id);
  }

  /**
   * Runs a panel's show or close command, or answers null for a command that is no panel's. Showing
   * runs the package's own code; closing does what the panel's close button does.
   */
  panelCommand(pkg: PagePackage, command: string): ToolkitAnswer | null {
    const declared = pkg.panels.find((p) => panelCommands(p.id).includes(command as never));
    if (!declared) return null;
    const open = [...this.#hosts].find(([, host]) => host.panel === declared.id);
    if (command.endsWith('.close')) {
      if (open) this.#closeByPerson(pkg, open[0]);
      return ok;
    }
    if (open) return ok;
    if (this.#off.has(pkg.id)) return fail('screen-off', `${pkg.name}'s interface was turned off in this tab after it failed.`);
    const drawn = this.#panels.get(declared.id);
    if (!drawn) return fail('no-handler', `${declared.id} has no code in this tab: the package did not hand it to cadflow.screen.panel.`);
    try {
      drawn.show();
    } catch (error) {
      return fail('failed', `${pkg.name} could not show ${declared.title}: ${String((error as Error)?.message ?? error)}`);
    }
    return ok;
  }

  /** Takes away everything of a package: it stopped, or its interface failed. */
  stop(pkg: string): void {
    for (const [id, panel] of this.#panels) if (panel.pkg === pkg) this.#panels.delete(id);
    for (const [id, host] of this.#hosts) if (host.pkg === pkg) this.#remove(id);
    if (this.#holder?.pkg === pkg) this.#release(false);
    for (const where of ['toolbar', 'menu'] as const) {
      if (this.#ui[where].delete(pkg)) this.#apply(where, pkg);
    }
    if (this.#topRows.delete(pkg)) this.#send({ type: 'topRow', package: pkg, item: null });
    for (const [key, row] of this.#rows) if (row.pkg === pkg) this.#rows.delete(key);
    this.#watchDialogs();
  }

  /** Input is over the view on screen, and a box is beside something in it, so both end when the person moves to another place or tab of the document. */
  placeChanged(): void {
    if (this.#holder) this.#release(true);
    // A copy: what a package runs as its box closes may close others, or open one, which stays.
    const boxes = [...this.#hosts].filter(([, host]) => host.slot === 'beside');
    for (const [id, host] of boxes) if (this.#hosts.has(id)) this.#closeByPerson(host.of!, id);
    this.#makeRoom();
    this.#watch();
    this.#refresh();
  }

  /** Onshape's toolkit for the screen arrived or changed: the theme and the view are read again. */
  toolkitReady(): void {
    this.#makeRoom();
    this.#watch();
    for (const where of ['toolbar', 'menu'] as const) for (const pkg of this.#ui[where].keys()) this.#apply(where, pkg);
    this.#dialogs?.();
    this.#dialogs = null;
    this.#watchDialogs();
    this.#refresh();
  }

  // Dialogs are watched while a package wants a row in them.
  #watchDialogs(): void {
    if (this.#rows.size === 0) {
      this.#dialogs?.();
      this.#dialogs = null;
    } else this.#dialogs ??= this.#kit()?.dialogs((event) => this.#dialogEvent(event)) ?? null;
  }

  #dialogEvent(event: DialogEvent): void {
    if (event.type === 'closed') {
      for (const [id, host] of this.#hosts) if (host.dialog === event.dialog) this.#closeRow(id);
      return;
    }
    for (const row of this.#rows.values()) this.#openRow(row, event);
  }

  #openRow(row: DialogRow, event: Extract<DialogEvent, { type: 'opened' }>): void {
    if (this.#off.has(row.pkg) || !(row.features?.has(event.open.feature) ?? true)) return;
    try {
      row.open({ dialog: event.dialog, ...event.open, parameters: [...event.open.parameters] });
    } catch (error) {
      // The package's world is gone, or its interface failed as it drew: the dialog carries on without the row.
      this.#send({
        type: 'log',
        package: row.pkg,
        level: 'error',
        message: `A row in the ${event.open.feature} dialog could not be drawn: ${String((error as Error)?.message ?? error)}`.slice(0, 10_000),
      });
    }
  }

  // The dialog went, or the package took its row away: its world unmounts it, and the host goes.
  #closeRow(id: string): void {
    try {
      this.#hosts.get(id)?.close?.();
    } catch {
      // Its world is gone; the host still goes.
    }
    this.#remove(id);
  }

  #placeRow(pkg: PagePackage, spec: { row: unknown; dialog: unknown }, close: unknown): ToolkitAnswer {
    const row = typeof spec.row === 'string' ? this.#rows.get(spec.row) : undefined;
    if (row?.pkg !== pkg.id || typeof spec.dialog !== 'string') return fail('invalid-args', 'That row is not one this package asked for.');
    const kit = this.#kit();
    const id = this.#dom!.host('dialog');
    if (!kit?.dialogPlace(spec.dialog, id, row.after)) {
      this.#dom!.remove(id);
      return fail('gone', 'The dialog closed before its row could be shown.');
    }
    this.#hosts.set(id, { pkg: pkg.id, slot: 'dialog', dialog: spec.dialog, ...(typeof close === 'function' ? { close: close as () => void } : {}) });
    this.#watch();
    return { value: id };
  }

  #apply(where: 'toolbar' | 'menu', pkg: string): void {
    const kit = this.#kit();
    if (!kit) return;
    const entries = this.#ui[where].get(pkg);
    // A toolbar the toolkit cannot find is said once by the self-test; the package carries on without it.
    kit[where](pkg, entries?.made ?? [], entries?.run ?? (() => {}));
  }

  #place(pkg: PagePackage, spec: PlaceSpec, close: (() => void) | undefined): string {
    const panel = spec.place === 'panel' ? pkg.panels.find((p) => p.id === spec.id)! : null;
    const slot: Slot = panel ? (panel.place === 'float' ? (panel.corner ?? 'bottom-right') : 'side') : (spec.place as Exclude<Slot, Corner | 'side'>);
    const id = this.#dom!.host(slot);
    this.#hosts.set(id, {
      pkg: pkg.id,
      slot,
      ...(spec.place === 'point' ? { at: spec.at, element: this.#element() } : {}),
      ...(panel ? { panel: panel.id } : {}),
      ...(spec.place === 'beside' ? { of: pkg } : {}),
      ...((panel || spec.place === 'beside') && close ? { close } : {}),
    });
    const placed = panel?.place === 'float' ? this.#placed.get(panel.id) : undefined;
    if (placed) this.#dom!.float(id, placed);
    this.#dom!.theme(this.#theme);
    if (slot === 'side') this.#makeRoom();
    if (panel) this.#tellPanels(pkg.id);
    this.#watch();
    this.#refresh();
    // After the layout, so it stands in the view as it is now.
    if (spec.place === 'beside') this.#dom!.beside(id, this.#bounds(spec.at));
    return id;
  }

  // What a box opens beside, from the view's corner: the things as they show now, or the pointer when
  // the view shows none of them or has no room at their sides, as with an edge that crosses all of it.
  // Null with no pointer.
  #bounds(things: Extent[]): Bounds | null {
    const kit = this.#kit();
    const { left, top, width, height } = this.#view ?? { left: 0, top: 0, width: Infinity, height: Infinity };
    const around = (all: Bounds[]): Bounds | null =>
      all.length === 0
        ? null
        : {
            left: Math.min(...all.map((b) => b.left)),
            top: Math.min(...all.map((b) => b.top)),
            right: Math.max(...all.map((b) => b.right)),
            bottom: Math.max(...all.map((b) => b.bottom)),
          };
    const projected = (things.length > 0 && kit?.project(things.flat())) || [];
    let next = 0;
    // Each on its own: two things off opposite edges bound a view that shows neither.
    const shown = things.flatMap((points) => {
      const ends = projected.slice(next, (next += points.length));
      // An end behind the camera leaves nothing to say how much of the line shows.
      if (!ends.every((at) => at !== null)) return [];
      return (
        inView(
          ends.map((at) => ({ x: at.x - left, y: at.y - top })),
          { width, height },
        ) ?? []
      );
    });
    const what = around(shown);
    if (what && sideOf(what, sideWidth, width) !== undefined) return what;
    const pointer = kit?.pointer();
    return pointer ? { left: pointer.x - left, top: pointer.y - top, right: pointer.x - left, bottom: pointer.y - top } : null;
  }

  // The main process offers a panel's show or close command by whether it is open here.
  #tellPanels(pkg: string): void {
    const open = [...this.#hosts.values()].flatMap((host) => (host.pkg === pkg && host.panel ? [host.panel] : []));
    this.#send({ type: 'panels', package: pkg, open });
  }

  #remove(id: string): void {
    const host = this.#hosts.get(id);
    if (!host) return;
    this.#hosts.delete(id);
    if (host.slot === 'dialog') this.#kit()?.dialogForget(id);
    this.#dom?.remove(id);
    if (host.slot === 'side') this.#makeRoom();
    if (host.panel) this.#tellPanels(host.pkg);
    this.#watch();
  }

  // Onshape's document gives up a column on its right while any side panel is open.
  #makeRoom(): void {
    // Asked each time: the toolkit does nothing when the room is already right, and finds the area
    // again when Onshape made a new one, or when there was none yet.
    const wanted = [...this.#hosts.values()].some((host) => host.slot === 'side');
    this.#kit()?.makeRoom(wanted ? sideWidth : 0);
  }

  // Frames, the theme, the pointer and the window's size are followed only while some host shows.
  #watch(): void {
    for (const stop of this.#watching.splice(0)) stop();
    const kit = this.#kit();
    if (kit) this.#theme = kit.theme();
    this.#dom?.theme(this.#theme);
    if (this.#hosts.size === 0 || !this.#dom) return;
    if (kit) {
      const frames = kit.watch('frame', () => this.#refresh());
      const theme = kit.watch('theme', () => {
        this.#theme = kit.theme();
        this.#dom?.theme(this.#theme);
      });
      for (const stop of [frames, theme]) if (stop) this.#watching.push(stop);
    }
    this.#watching.push(this.#dom.resized(() => this.#refresh()));
    if ([...this.#hosts.values()].some((host) => host.slot === 'pointer')) {
      this.#watching.push(
        this.#dom.pointer((x, y) => {
          this.#pointer = { x, y };
          this.#refresh();
        }),
      );
    }
  }

  // Lays out the slots and moves what is pinned. Runs right after each frame of the view, so a
  // label stays on its point while the view turns.
  #refresh(): void {
    if (!this.#dom) return;
    const kit = this.#kit();
    const rects = kit?.rects() ?? { view: null, document: null };
    this.#view = rects.view;
    // Laid out first: a layer Onshape took away comes back to the page, and the toolkit then puts
    // it where it stacks, in the same refresh.
    this.#dom.layout(rects.view, rects.document?.top ?? 0);
    kit?.layer();
    const pinned = [...this.#hosts].filter(([, host]) => host.slot === 'point' || host.slot === 'pointer');
    if (pinned.length === 0) return;
    const origin = rects.view ?? { left: 0, top: 0 };
    const points = pinned.filter(([, host]) => host.at);
    const projected = points.length > 0 && kit ? kit.project(points.map(([, host]) => host.at!)) : [];
    // A point belongs to the tab of the document it was made in: another Part Studio has its own model.
    const shown = this.#element();
    points.forEach(([id, host], index) => {
      const at = projected[index];
      this.#dom!.at(id, (at?.x ?? 0) - origin.left, (at?.y ?? 0) - origin.top, Boolean(at) && host.element === shown);
    });
    for (const [id, host] of pinned) {
      if (host.at) continue;
      const at = this.#pointer;
      this.#dom.at(id, (at?.x ?? 0) - origin.left + pointerOffset, (at?.y ?? 0) - origin.top + pointerOffset, at !== null && this.#inView(at.x, at.y));
    }
  }

  #inView(x: number, y: number): boolean {
    const view = this.#view;
    return view !== null && x >= view.left && y >= view.top && x < view.left + view.width && y < view.top + view.height;
  }

  // One package holds input at a time, and Esc always gives it back.
  #take(pkg: PagePackage, handler: (event: ScreenInput) => void, overView: boolean): ToolkitAnswer {
    // Clicks and drags are over the 3D view: with none on screen, nothing could ever be picked.
    if (overView && !this.#kit()?.rects().view) return fail('wrong-place', 'There is no 3D view on screen to take the pointer over.');
    if (this.#holder) {
      const who = this.#holder.pkg === pkg.id ? 'It already holds' : `${this.#holder.pkg} holds`;
      return fail('busy', `${who} the keyboard and pointer. Esc gives them back.`);
    }
    const holder: Holder = { pkg: pkg.id, handler, stops: [], unhook: () => {}, down: null, clicking: false, closing: false };
    this.#holder = holder;
    this.#view = this.#kit()?.rects().view ?? null;
    const tell = (event: ScreenInput) => {
      try {
        handler(event);
      } catch {
        // The package's world is gone; Esc still works.
      }
    };
    holder.unhook = this.#dom!.input((event) => this.#input(holder, event, tell));
    const hover = this.#hover((over) => tell({ type: 'over', id: over }));
    if (hover) holder.stops.push(hover);
    // Onshape tells only of changes: what is under the pointer now is told at once, so the package
    // knows it before the pointer moves. From this log line on, the package is listening.
    tell({ type: 'over', id: this.#kit()?.hovered() ?? null });
    this.#send({ type: 'log', package: pkg.id, level: 'info', message: `${pkg.name} took the keyboard and pointer.` });
    return ok;
  }

  #input(holder: Holder, event: DomInput, tell: (event: ScreenInput) => void): boolean {
    // A left click that ends the hold, as the last click of a pick does, still ends after it was
    // given back: its mouseup and click come after the package answered, and are not Onshape's.
    if (this.#holder !== holder) {
      if (!holder.closing || event.onHost || event.button !== 0 || (event.kind !== 'mouseup' && event.kind !== 'click')) return false;
      if (event.kind === 'click') holder.closing = false;
      return true;
    }
    // Esc gives input back wherever the focus is, even in the package's own interface.
    if (event.kind === 'keydown' && event.key === 'Escape') {
      this.#release(true);
      return true;
    }
    if (event.onHost) return false;
    if (event.kind === 'keydown' || event.kind === 'keyup') {
      if (event.kind === 'keydown')
        tell({ type: 'key', key: event.key, code: event.code, shift: event.shift, ctrl: event.ctrl, alt: event.alt, meta: event.meta, repeat: event.repeat });
      return true;
    }
    // The view may have moved since the last frame, as when a panel opened.
    if (event.kind === 'pointerdown') this.#view = this.#kit()?.rects().view ?? null;
    // Only the left button is taken, and only over the view: the others still turn and move it.
    const left = event.kind === 'pointermove' ? (event.buttons & 1) === 1 : event.button === 0;
    if (!this.#inView(event.x, event.y) && !(holder.down && event.kind !== 'pointerdown')) return false;
    const point = { x: event.x, y: event.y };
    switch (event.kind) {
      case 'pointerdown':
        if (!left) return false;
        holder.down = point;
        tell({ type: 'pointer', phase: 'down', ...point });
        return true;
      case 'pointermove':
        tell({ type: 'pointer', phase: 'move', ...point });
        // A move with no button held is hover, which Onshape still needs to show what is under the pointer.
        return left && holder.down !== null;
      case 'pointerup': {
        if (!left || !holder.down) return false;
        const start = holder.down;
        holder.down = null;
        tell({ type: 'pointer', phase: 'up', ...point });
        holder.clicking = left;
        // What is under the pointer is read now: Onshape's own news of it comes a task later.
        if (Math.hypot(point.x - start.x, point.y - start.y) <= clickSlop)
          tell({ type: 'pointer', phase: 'click', ...point, over: this.#kit()?.hovered() ?? null });
        return true;
      }
      case 'mousedown':
      case 'mouseup':
        return left;
      case 'click':
        if (left) holder.clicking = false;
        return left;
    }
  }

  #release(tellIt: boolean): void {
    const holder = this.#holder;
    if (!holder) return;
    this.#holder = null;
    for (const stop of holder.stops) stop();
    holder.closing = holder.clicking;
    setTimeout(() => holder.unhook(), 0);
    if (tellIt) {
      try {
        holder.handler({ type: 'end' });
      } catch {
        // The package's world is gone.
      }
    }
    this.#send({ type: 'log', package: holder.pkg, level: 'info', message: `${holder.pkg} gave back the keyboard and pointer.` });
  }

  #onshapeUi(pkg: PagePackage, where: 'toolbar' | 'menu', items: unknown, own: (command: unknown) => boolean): ToolkitAnswer {
    if (!Array.isArray(items) || items.length > 8) return fail('invalid-args', `Give ${where} a list of at most eight items, each { command, icon }.`);
    const made: { command: string; title: string; svg: string }[] = [];
    for (const item of items as Record<string, unknown>[]) {
      if (typeof item !== 'object' || item === null || !own(item.command))
        return fail('invalid-args', `${String(item?.command)} is not one of ${pkg.id}'s commands.`);
      const node = typeof item.icon === 'string' && iconName.test(item.icon) ? this.#icons(item.icon) : null;
      if (item.icon !== undefined && !node) return fail('invalid-args', `${String(item.icon)} is not one of Lucide's icons.`);
      if (where === 'toolbar' && !node) return fail('invalid-args', 'A toolbar item needs an icon.');
      const title = pkg.commands.find((c) => c.id === item.command)!.title;
      made.push({ command: item.command as string, title, svg: node ? svgOf(node) : '' });
    }
    const run = (command: string) => {
      if (!made.some((item) => item.command === command)) return;
      const outside = this.#atWork();
      this.#send({ type: 'runCommand', package: pkg.id, command, ...(outside.length > 0 ? { outside: [...outside] } : {}) });
    };
    if (made.length > 0) this.#ui[where].set(pkg.id, { made, run });
    else this.#ui[where].delete(pkg.id);
    this.#apply(where, pkg.id);
    return ok;
  }
}

const isBox = (box: unknown): box is { left: number; top: number; width: number; height: number } =>
  typeof box === 'object' && box !== null && ['left', 'top', 'width', 'height'].every((k) => Number.isFinite((box as Record<string, unknown>)[k]));

/**
 * Where a panel dropped at `box`, in the page's pixels, stays: inside the view, measured from the
 * view's nearest corner, so it keeps to that corner as the window changes size. A panel the person
 * did not size keeps the size they gave it before, if any.
 */
function placeIn(view: Rect, box: { left: number; top: number; width: number; height: number }, before: PanelPlace | null | undefined): PanelPlace {
  // Whole pixels, as the view's size may not be: Windows' display scaling and the page's zoom give fractions.
  const room = { width: Math.floor(view.width), height: Math.floor(view.height) };
  const sized = before === null;
  // A panel being sized stops at the view's edge, where it stands; a panel being moved stops at the edge too.
  // Within the view, which may have shrunk since the drag began.
  const fromLeft = Math.min(Math.max(box.left - view.left, 0), room.width);
  const fromTop = Math.min(Math.max(box.top - view.top, 0), room.height);
  const width = Math.round(Math.min(Math.max(box.width, 0), sized ? room.width - fromLeft : room.width));
  const height = Math.round(Math.min(Math.max(box.height, 0), sized ? room.height - fromTop : room.height));
  const left = Math.max(0, Math.round(Math.min(fromLeft, room.width - width)));
  const top = Math.max(0, Math.round(Math.min(fromTop, room.height - height)));
  const leftSide = left + width / 2 < room.width / 2;
  const topSide = top + height / 2 < room.height / 2;
  const size = sized ? { width, height } : before?.width !== undefined && before.height !== undefined ? { width: before.width, height: before.height } : {};
  return {
    corner: `${topSide ? 'top' : 'bottom'}-${leftSide ? 'left' : 'right'}` as const,
    x: leftSide ? left : Math.max(0, room.width - left - width),
    y: topSide ? top : Math.max(0, room.height - top - height),
    ...size,
  };
}

const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
/** A Lucide icon as SVG markup, at Onshape's toolbar size and cadflow's stroke weight. */
function svgOf(node: IconNode): string {
  const parts = node.map(
    ([tag, attributes]) =>
      `<${tag} ${Object.entries(attributes)
        .map(([name, value]) => `${name}="${escape(value)}"`)
        .join(' ')}/>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${parts.join('')}</svg>`;
}
