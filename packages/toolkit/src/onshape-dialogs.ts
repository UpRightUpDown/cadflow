// Onshape's feature dialogs: which one is open, a check that each has the parts cadflow relies on,
// places for packages' rows in it, and the names a package's stylesheet may use for its parts.
// apps/docs/src/content/docs/contribute/internals/onshape/documents-and-tabs.mdoc says what it relies on. It runs in the page's own world, as
// onshape-base.ts says.

import { has, Missing, type Any, type PageWorld } from './onshape-base.ts';

/** A feature dialog as packages hear of it. */
interface OpenDialog {
  feature: string;
  featureId: string;
  isNew: boolean;
  /** Its rows' parameter ids, in order. */
  parameters: string[];
}
/** A dialog took the shape cadflow relies on, or it went. `dialog` names it for `place`. */
export type DialogEvent = { type: 'opened'; dialog: string; open: OpenDialog } | { type: 'closed'; dialog: string };

export interface Dialogs {
  /**
   * Tells each feature dialog once it has the shape cadflow relies on, and again as it goes, until
   * the answer is called.
   * Answers null, and tells nothing, while the dialogs are off. `fn` runs as the page changes, so it
   * must be quick; it is caught.
   */
  watch(fn: (event: DialogEvent) => void): (() => void) | null;
  /** Whether that dialog is still open. */
  isOpen(dialog: string): boolean;
  /** The dialog told last, while it is open and dialogs are watched. A watch tells only dialogs that open after it starts. */
  current(): Extract<DialogEvent, { type: 'opened' }> | null;
  /**
   * Moves cadflow's element with `data-cadflow-screen` `id` into the dialog, after the row of
   * parameter `after`, or after its last row when it has none, and after rows put there before.
   * False when the dialog has gone.
   */
  place(dialog: string, id: string, after: string | null): boolean;
  /** Stops putting `id` back in its dialog when Onshape makes the rows anew: cadflow took it away. */
  forget(id: string): void;
  /** The z-index Onshape's feature dialogs stack at over the page, read from the open one. */
  level(): number;
  /** `checkedNames`, for the screen's stylesheets. */
  names: typeof checkedNames;
}

// What cadflow relies on in a dialog, which the shape check tests on each one that opens.
const dialogSelector = '#feature-dialog';
const rowSelector = '.os-parameter-list-item[data-parameter-id]';
const titleSelector = '.ns-dialog-title';
// A row's label takes one of these, by the kind of parameter: some dialogs have no plain label.
const labelSelector = ':is(.os-param-label, .os-param-checkbox-label, .os-param-query-list-label)';
// Onshape shows a dialog empty and draws its rows a moment later: a dialog that has not taken its
// shape this long after its feature opened is not one cadflow knows.
const settles = 3000;
// A dialog is in the page only while open, so until one opens its level cannot be read: Onshape's
// dialogs stack at this one.
const knownLevel = 1002;
// The padding of a row cadflow puts in a dialog, as Onshape spaces its own rows' contents.
const rowPadding = '4px 8px';
const id = /^[A-Za-z0-9_]{1,100}$/;

const names: Record<string, (argument: string | undefined) => string | null> = {
  dialog: (feature) => (feature === undefined ? dialogSelector : id.test(feature) ? `${dialogSelector}[feature-type="${feature}"]` : null),
  'dialog-title': (argument) => (argument === undefined ? titleSelector : null),
  row: (parameter) => (parameter === undefined ? '.os-parameter-list-item' : id.test(parameter) ? `.os-parameter-list-item[data-parameter-id="${parameter}"]` : null),
  label: (argument) => (argument === undefined ? labelSelector : null),
};

/**
 * CSS with the checked names (`:--dialog(extrude)`, `:--dialog-title`, `:--row(depth)`, `:--label`)
 * put as Onshape's page names them, and whether it used one; an error for a name that is not one of them.
 */
export function checkedNames(css: string): { value: { css: string; checked: boolean } } | { error: { code: 'invalid-args'; message: string } } {
  let checked = false;
  let unknown: string | null = null;
  const filled = css.replace(/:--([a-z-]+)(?:\(\s*([^)]*?)\s*\))?/g, (whole, name: string, argument: string | undefined) => {
    const selector = Object.hasOwn(names, name) ? names[name]!(argument) : null;
    if (selector === null) unknown ??= whole;
    checked = true;
    return selector ?? whole;
  });
  if (unknown !== null) return { error: { code: 'invalid-args', message: `${unknown} is not one of cadflow's names: use :--dialog, :--dialog(feature), :--dialog-title, :--row, :--row(parameter) or :--label.` } };
  return { value: { css: filled, checked } };
}

export function dialogsKit(world: PageWorld): Dialogs {
  const { root: any, use, btTs, add, lose } = world;
  interface El {
    querySelector(selector: string): El | null;
    querySelectorAll(selector: string): Iterable<El>;
    getAttribute(name: string): string | null;
    nextElementSibling: El | null;
    parentElement: El | null;
    style: Record<string, string>;
    after(...nodes: El[]): void;
    isConnected: boolean;
    contains(other: El): boolean;
  }
  type Feature = { getFeatureType: () => unknown; getFeatureId: () => unknown; getIsNewFeature: () => unknown; parameters?: { getParameterId: () => unknown }[] };
  type Controller = { getActiveFeatureController: () => { featureModel?: Feature } | null };
  const doc = any.document as unknown as { querySelector(selector: string): El | null; documentElement: El; body: El | null };
  const computed = (element: El) => (any.getComputedStyle as (element: El) => Record<string, string>)(element);

  add({ pieces: {
    // What says which feature the open dialog edits. The dialog itself is in the page only while
    // open, so the self-test cannot look for it: the shape check below looks at each one instead.
    featureDialogs: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const found = (((btTs()?.ui as Any | undefined)?.controller as Any | undefined)?.documentcontroller as Any | undefined)?.Controller as Any | undefined;
        const controller = typeof found?.getOpenDocumentController === 'function' ? (found.getOpenDocumentController as () => unknown)() : undefined;
        if (controller == null) throw new Missing('Not found.');
        if (!has(controller, 'getActiveFeatureController')) throw new Missing('Found, but not in the shape cadflow expects.');
        return controller;
      },
    },
    // The parts of a dialog cadflow relies on, checked as each dialog opens; off once one was not as
    // expected. Without what says which feature a dialog edits, no dialog can be checked.
    dialogShape: { places: ['partStudio', 'assembly'], find: () => use('featureDialogs') },
  } });

  const rowsOf = (dialog: El) => [...dialog.querySelectorAll(rowSelector)].map((row) => row.getAttribute('data-parameter-id')).filter((row) => row !== null);
  // Looked up each time: Onshape makes a new document controller when the workspace changes.
  const feature = () => (use('featureDialogs') as Controller).getActiveFeatureController()?.featureModel ?? null;
  // What is wrong with the open dialog for `model`, or null when it has the shape cadflow relies on.
  function misshapen(model: Feature): string | null {
    const dialog = doc.querySelector(dialogSelector);
    // Once its dialog showed, a feature without one was accepted or closed, and Onshape lets go of it later.
    if (!dialog) return shown.has(model) ? null : 'its dialog was not found';
    if (dialog.getAttribute('feature-type') !== model.getFeatureType()) return 'its dialog does not say which feature it is';
    if (!Array.isArray(model.parameters)) return "its feature's parameters were not found";
    const parameters = new Set(model.parameters.map((parameter) => parameter.getParameterId()));
    // Some rows, not all: a row of an array parameter has an id the feature's own list lacks.
    if (!rowsOf(dialog).some((row) => parameters.has(row))) return "its dialog's rows were not found";
    if (!dialog.querySelector(titleSelector)) return "its dialog's title was not found";
    if (!dialog.querySelector(labelSelector)) return "its dialog's labels were not found";
    return null;
  }

  const watchers = new Set<(event: DialogEvent) => void>();
  const open = new Map<string, El>();
  let told: { dialog: string; element: El; open: OpenDialog } | null = null;
  let next = 1;
  let checking: { model: Feature; timer: ReturnType<typeof setTimeout> } | null = null;
  const shown = new WeakSet<Feature>();
  // Hosts placed in the dialog told, to place again when Onshape makes its rows anew.
  const placed = new Map<string, { element: El; after: string | null }>();
  const tell = (event: DialogEvent) => {
    for (const fn of watchers) {
      try {
        fn(event);
      } catch {
        // The watcher's failure is its own.
      }
    }
  };
  const close = () => {
    if (!told) return;
    const { dialog } = told;
    told = null;
    open.delete(dialog);
    placed.clear();
    tell({ type: 'closed', dialog });
  };
  // `quiet`: the dialog open as watching starts is not told, only noted, so a watch that starts
  // again, as the page runtime does when the place changes, does not tell it twice.
  function changed(quiet = false): void {
    try {
      use('dialogShape');
      const model = feature();
      const wrong = model ? misshapen(model) : null;
      // Its own dialog was whole once.
      if (model && !wrong && doc.querySelector(dialogSelector)) shown.add(model);
      // The shape check: each dialog that opens must take the shape cadflow relies on, in time.
      if (!model || wrong === null) {
        if (checking) clearTimeout(checking.timer);
        checking = null;
      } else if (checking?.model !== model) {
        if (checking) clearTimeout(checking.timer);
        const timer = setTimeout(() => {
          checking = null;
          try {
            const wrong = feature() === model ? misshapen(model) : null;
            if (wrong) lose('dialogShape', `The ${String(model.getFeatureType())} feature opened, but ${wrong}.`);
            // What it lacked can come without a change to the page's elements, such as its kind
            // or its feature's parameters: it is told now.
            else changed();
          } catch {
            // The feature went as it was looked at: the next one is checked.
          }
          if (world.off.has('dialogShape')) stop();
        }, settles);
        checking = { model, timer };
      }
      const now = doc.querySelector(dialogSelector);
      if (told && told.element !== now) close();
      if (told) for (const at of placed.values()) if (!told.element.contains(at.element)) put(told.element, at.element, at.after);
      // Onshape makes the dialog anew each time one opens, shows it empty, draws all its rows a
      // moment later, and takes it out as it closes. It redraws the rows as the person works,
      // which is the same dialog. A dialog is told once, when it first has the shape cadflow relies
      // on: one that never takes it is never told, and one that loses it later is told as closed
      // as the dialogs turn off, while Onshape's dialog stays open.
      if (!now || told || !model || wrong !== null) return;
      const parameters = rowsOf(now);
      const type = model.getFeatureType();
      const featureId = model.getFeatureId();
      if (parameters.length === 0 || typeof type !== 'string' || typeof featureId !== 'string') return;
      const dialog = `dialog-${next++}`;
      const info = { feature: type, featureId, isNew: model.getIsNewFeature() === true, parameters };
      told = { dialog, element: now, open: info };
      open.set(dialog, now);
      if (!quiet) tell({ type: 'opened', dialog, open: info });
    } catch {
      // Onshape is still making the dialog's feature, or the dialogs are off: the next change looks again.
    }
  }

  function put(dialog: El, made: El, after: string | null): boolean {
    const rows = [...dialog.querySelectorAll(rowSelector)];
    let target = (after === null ? undefined : rows.find((row) => row.getAttribute('data-parameter-id') === after)) ?? rows.at(-1);
    if (!target) return false;
    made.style.padding = rowPadding;
    // Rows put after the same row before stay above, in the order they were put.
    while (target.nextElementSibling?.getAttribute('data-cadflow-screen') != null) target = target.nextElementSibling;
    target.after(made);
    return true;
  }

  // The level a dialog stacks at against the rest of the page is its outermost positioned box's
  // z-index. Read for each dialog Onshape makes, once it says, and kept for when none is open.
  let level = knownLevel;
  let levelOf: El | null = null;
  function stackedAt(dialog: El): number | null {
    let found: number | null = null;
    for (let at: El | null = dialog; at && at !== doc.body && at !== doc.documentElement; at = at.parentElement) {
      const style = computed(at);
      if (style.position !== 'static' && /^-?\d+$/.test(style.zIndex ?? '')) found = Number(style.zIndex);
    }
    return found;
  }

  let observer: { observe(target: El, options: object): void; disconnect(): void } | null = null;
  function start(): void {
    if (observer) return;
    observer = new (any.MutationObserver as unknown as new (fn: () => void) => NonNullable<typeof observer>)(() => changed());
    observer.observe(doc.documentElement, { childList: true, subtree: true });
    changed(true);
  }
  function stop(): void {
    observer?.disconnect();
    observer = null;
    if (checking) clearTimeout(checking.timer);
    checking = null;
    close();
    watchers.clear();
  }


  return {
    watch(fn) {
      // Off only once a piece is: before Onshape opens the document there is no controller yet, and
      // changed() looks again as the page changes.
      if (['featureDialogs', 'dialogShape'].some((piece) => world.off.has(piece))) return null;
      watchers.add(fn);
      start();
      return () => {
        watchers.delete(fn);
        if (watchers.size === 0) stop();
      };
    },
    isOpen: (dialog) => open.get(dialog)?.isConnected === true && told?.dialog === dialog,
    current: () => (told?.element.isConnected ? { type: 'opened', dialog: told.dialog, open: told.open } : null),
    place(dialog, host, after) {
      const element = open.get(dialog);
      const made = doc.querySelector(`[data-cadflow-screen="${host}"]`);
      if (!element?.isConnected || !made || !put(element, made, after)) return false;
      placed.set(host, { element: made, after });
      return true;
    },
    forget: (host) => void placed.delete(host),
    level() {
      const now = doc.querySelector(dialogSelector);
      const read = now && now !== levelOf ? stackedAt(now) : null;
      if (read !== null) {
        levelOf = now;
        level = read;
      }
      return level;
    },
    names: checkedNames,
  };
}
