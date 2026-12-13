// Effects packages put on the 3D view: Onshape's own highlight on items they name, and Onshape's
// own isolate. The toolkit's code for them, so it names Onshape's internals. docs/internals/02_onshape.md
// says what it relies on.
//
// Like `onshapePage`, `onshapeView` runs in the page's own world, copied there as text: it must use
// nothing from outside its own body. It is a function of its own so that a piece only effects need
// turns off only these functions. Nothing here sends anything to Onshape: every effect is the page's own.

import type { OnshapePage, ToolkitAnswer, ToolkitCheck } from './onshape-page.ts';

export interface OnshapeView {
  /** Looks for every piece effects need, as `OnshapePage.selfTest` does. */
  selfTest(commit?: boolean): ToolkitCheck[];
  /**
   * Runs `view.highlight`, `view.isolate` or `view.endEffects`, each with the `owner` the page
   * runtime gives. Any other name answers `unknown-function`. Never throws.
   */
  call(name: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
}

export function onshapeView(options: { fail: string[] }, root: unknown = globalThis): OnshapeView {
  type Any = Record<string, unknown>;
  type Selection = { suppressInteriorHighlight: boolean; getIdForCollection(): string };
  type List = { models: Selection[]; add(selections: Selection[]): void; remove(selections: Selection[]): void; on(event: string, fn: () => void): void };
  type Highlights = {
    manager: {
      selectionListNameToListAndHighlightType: Map<string, unknown>;
      handleSelectionListHighlights(name: string, list: List, type: string): void;
      removeSelectionListHandler(name: string): void;
      resetSelectionListHighlights(list: List, name: string, type: string): void;
    };
    selections: {
      SelectionList: new (name: string) => List;
      createSelectionFromDeterministicId(id: string, occurrence?: unknown): Selection | null;
      createSelectionForOccurrence(occurrence: unknown): Selection | null;
      getCommentSelectionList(): List;
    };
    viewer: { requestDraw(): void };
  };
  type Preferences = { isolateGhostSliderValue: number; isolateTranslucentSliderValue: number; isolateMakeTranslucentModeEnabled: boolean; isolateEnableSelectionDesire: boolean };
  type Isolate = {
    isInIsolateMode(): boolean;
    isolateSelections(list: List): void;
    clearAllIsolateNoAnimation(): void;
    getContextSliderConfig(): { sliderMax: number };
    getContextTranslucencySliderConfig(): { sliderMax: number };
    currentIsolateManager: { dialog?: { destroySubject?: { subscribe(fn: () => void): unknown } } | null; enableTranslucentMode(): void; disableTranslucentMode(exit: boolean, keepRequest: boolean): void; updateActiveModeOpacity(): void; isInPickingMode: boolean };
  };
  const any = root as Any;
  class Missing extends Error {}
  // An id Onshape does not show yet: just after a tab opens, its parts are drawn a moment later.
  class NotShown extends RangeError {}
  class Refused extends Error {
    code = 'failed';
  }
  const refused = (code: string, message: string) => Object.assign(new Refused(message), { code });
  const has = (value: unknown, ...names: string[]) =>
    (typeof value === 'object' || typeof value === 'function') && value !== null && names.every((name) => typeof (value as Record<string, unknown>)[name] === 'function');
  const shapeless = () => new Missing('Found, but not in the shape cadflow expects.');
  const btTs = () => any.btTs as Any | undefined;
  const viewer = () => {
    const viewers = (btTs()?.graphics as Any | undefined)?.viewer as Any | undefined;
    const found = has(viewers, 'getActiveViewer') ? (viewers as { getActiveViewer(): unknown }).getActiveViewer() : undefined;
    if (found == null || typeof found !== 'object') throw new Missing('Not found.');
    return found as Any;
  };
  const activeElement = () => {
    try {
      const model = ((((btTs()!.ui as Any).model as Any).document as Any).Model as { getOpenDocumentModel(): { getActiveElement(): { get(key: string): unknown } | null } }).getOpenDocumentModel();
      return model.getActiveElement();
    } catch {
      return null;
    }
  };
  const place = () => {
    const type = activeElement()?.get('elementType');
    return type === 0 ? 'partStudio' : type === 1 ? 'assembly' : 'none';
  };

  // Each piece is one thing found in Onshape's page, with the shape it must have.
  const pieces: Record<string, { places: string[]; find: () => unknown }> = {
    // The view manager draws each selection list registered with it in that list's highlight type.
    highlights: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const found = viewer();
        const managers = has(found, 'getModelViewManagers') ? (found as { getModelViewManagers(): unknown }).getModelViewManagers() : null;
        const manager = has(managers, 'getManager') ? (managers as { getManager(): unknown }).getManager() : null;
        const selections = btTs()?.selectionMgr;
        if (!manager || !selections) throw new Missing('Not found.');
        if (
          !has(manager, 'handleSelectionListHighlights', 'removeSelectionListHandler', 'resetSelectionListHighlights') ||
          !((manager as Any).selectionListNameToListAndHighlightType instanceof Map) ||
          !has(selections, 'createSelectionFromDeterministicId', 'createSelectionForOccurrence', 'getCommentSelectionList') ||
          typeof (selections as Any).SelectionList !== 'function' ||
          !has(found, 'requestDraw')
        ) {
          throw shapeless();
        }
        return { manager, selections, viewer: found } as unknown as Highlights;
      },
    },
    // An Assembly names an instance by its path, which Onshape's occurrence class reads.
    occurrences: {
      places: ['assembly'],
      find: () => {
        const found = ((btTs()?.serialize as Any | undefined)?.assembly as Any | undefined)?.BTOccurrence;
        if (found == null) throw new Missing('Not found.');
        if (!has(found, 'getOccurrenceFromPathString')) throw shapeless();
        return found as { getOccurrenceFromPathString(path: string): unknown };
      },
    },
    // Onshape's isolate, and the viewer's preferences its panel reads and writes.
    isolate: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const found = viewer();
        const isolate = has(found, 'getIsolatedOccurrenceManager') ? (found as { getIsolatedOccurrenceManager(): unknown }).getIsolatedOccurrenceManager() : null;
        const preferences = has(found, 'getViewerPreferences') ? (found as { getViewerPreferences(): Any }).getViewerPreferences() : null;
        if (!isolate || !preferences) throw new Missing('Not found.');
        const current = (isolate as Any).currentIsolateManager;
        if (
          !has(isolate, 'isInIsolateMode', 'isolateSelections', 'clearAllIsolateNoAnimation', 'getContextSliderConfig', 'getContextTranslucencySliderConfig') ||
          !has(current, 'enableTranslucentMode', 'disableTranslucentMode', 'updateActiveModeOpacity') ||
          // Its panel tells cadflow's isolate from the person's: null until an isolate opens one.
          !('dialog' in (current as object)) ||
          typeof preferences.isolateGhostSliderValue !== 'number' ||
          typeof preferences.isolateTranslucentSliderValue !== 'number'
        ) {
          throw shapeless();
        }
        return { isolate: isolate as Isolate, preferences: preferences as unknown as Preferences, viewer: found as { requestDraw(): void } };
      },
    },
  };

  const off = new Map<string, string>();
  function use(piece: string): unknown {
    if (off.has(piece)) throw new Missing(`Onshape's page has changed and cadflow could not find the ${piece}.`);
    if (options.fail.includes(piece)) throw new Missing('Not found (simulated by CADFLOW_TOOLKIT_FAIL).');
    return pieces[piece]!.find();
  }

  // An item a package names: an id in a Part Studio; in an Assembly an instance's id, or a face or
  // edge of an instance as { instance, id }.
  type Item = string | { instance: string; id: string };
  const items = (given: unknown): Item[] => {
    if (!Array.isArray(given)) throw new RangeError('Give the items as a list, such as ["JHD"].');
    return given.map((item: unknown) => {
      if (typeof item === 'string' && item !== '') return item;
      const { instance, id } = (item ?? {}) as { instance?: unknown; id?: unknown };
      if (typeof instance === 'string' && typeof id === 'string' && instance !== '' && id !== '') return { instance, id };
      throw new RangeError('Each item is an id, such as "JHD", or in an Assembly { instance, id } for a face or edge of an instance.');
    });
  };
  const named = (item: Item) => (typeof item === 'string' ? item : `${item.id} of ${item.instance}`);
  // Onshape's selection for an item, made the way its own lists make one.
  function selectionOf(item: Item, kit: Highlights): Selection {
    let made: Selection | null;
    if (place() === 'assembly') {
      const occurrences = use('occurrences') as { getOccurrenceFromPathString(path: string): unknown };
      made =
        typeof item === 'string'
          ? kit.selections.createSelectionForOccurrence(occurrences.getOccurrenceFromPathString(item))
          : kit.selections.createSelectionFromDeterministicId(item.id, occurrences.getOccurrenceFromPathString(item.instance));
    } else {
      if (typeof item !== 'string') throw new RangeError('In a Part Studio, name an item by its id alone, such as "JHD".');
      made = kit.selections.createSelectionFromDeterministicId(item);
    }
    if (!made) throw new NotShown(`Onshape shows nothing with the id ${named(item)} in this tab.`);
    return made;
  }

  // Every package's highlight is one list of cadflow's own, drawn as Onshape's comment highlight: a
  // highlight Onshape clears type by type, so packages share one list and each change is made
  // entry by entry.
  const listName = 'cadflow-highlight';
  const highlightType = 'COMMENT';
  const wanted = new Map<string, { items: Item[]; outline: boolean }>();
  let list: List | null = null;
  let watchedComments: List | null = null;
  // The tab the effects were shown in: another tab's ids mean other things.
  let shownIn: unknown = null;

  function drawHighlights(kit: Highlights): void {
    const desired = new Map<string, Selection>();
    for (const { items: given, outline } of wanted.values()) {
      for (const item of given) {
        // An item gone since, such as a deleted part, drops out without holding up the rest.
        let made: Selection;
        try {
          made = selectionOf(item, kit);
        } catch (error) {
          if (error instanceof Missing) throw error;
          continue;
        }
        const key = made.getIdForCollection();
        // The same item filled by one package and outlined by another shows filled.
        if (desired.has(key) && !outline) desired.get(key)!.suppressInteriorHighlight = false;
        if (desired.has(key)) continue;
        made.suppressInteriorHighlight = outline;
        desired.set(key, made);
      }
    }
    if (!list) {
      list = new kit.selections.SelectionList(listName);
      kit.manager.handleSelectionListHighlights(listName, list, highlightType);
    }
    const current = list;
    // Entry by entry: an entry whose look changes goes and comes back.
    const gone = current.models.filter((s) => desired.get(s.getIdForCollection())?.suppressInteriorHighlight !== s.suppressInteriorHighlight);
    if (gone.length > 0) current.remove(gone);
    const kept = new Set(current.models.map((s) => s.getIdForCollection()));
    const added = [...desired.entries()].filter(([key]) => !kept.has(key)).map(([, s]) => s);
    if (added.length > 0) current.add(added);
    // Onshape clears its comment highlight by type, which takes cadflow's with it: draw it again after.
    const comments = kit.selections.getCommentSelectionList();
    if (comments !== watchedComments) {
      watchedComments = comments;
      comments.on('reset', () => {
        try {
          if (list && comments === watchedComments && kit.manager.selectionListNameToListAndHighlightType.has(listName)) kit.manager.resetSelectionListHighlights(list, listName, highlightType);
        } catch {
          // The highlight shows again with the next change.
        }
      });
    }
    if (wanted.size === 0) {
      kit.manager.removeSelectionListHandler(listName);
      list = null;
    }
    kit.viewer.requestDraw();
  }

  // Onshape's isolate holds one set at a time, so one owner holds it, and what cadflow set of the
  // panel's preferences, never saved to the person's account, goes back when it ends.
  // The isolate is cadflow's while Onshape shows the dialog it opened: each isolate opens a new one.
  type Held = { owner: string; set: Partial<Preferences>; was: Partial<Preferences>; dialog: unknown };
  let isolating: Held | null = null;
  type IsolateKit = { isolate: Isolate; preferences: Preferences; viewer: { requestDraw(): void } };
  // Lets go of the isolate and puts back what cadflow set, apart from what the person changed since.
  function letGo(preferences: Preferences): void {
    if (!isolating) return;
    const { set, was } = isolating;
    isolating = null;
    for (const key of Object.keys(set) as (keyof Preferences)[]) {
      if (preferences[key] === set[key]) (preferences as Record<string, unknown>)[key] = was[key];
    }
  }
  function endIsolate(kit: IsolateKit): void {
    if (!isolating) return;
    const ours = kit.isolate.isInIsolateMode() && kit.isolate.currentIsolateManager.dialog === isolating.dialog;
    letGo(kit.preferences);
    if (ours) kit.isolate.clearAllIsolateNoAnimation();
    kit.viewer.requestDraw();
  }

  function isolate(owner: string, args: Record<string, unknown>): { items: Item[] } {
    const given = items(args.items);
    const { opacity, internal, selectable } = args;
    if (opacity !== undefined && (typeof opacity !== 'number' || !(opacity >= 0 && opacity <= 1))) throw new RangeError('opacity is a number from 0, unseen, to 1, as solid as Onshape allows.');
    if (internal !== undefined && typeof internal !== 'boolean') throw new RangeError('internal is true or false.');
    if (selectable !== undefined && typeof selectable !== 'boolean') throw new RangeError('selectable is true or false.');
    const kit = use('isolate') as IsolateKit;
    // The person closed cadflow's isolate, or Onshape ended it: cadflow holds it no longer.
    if (isolating && (!kit.isolate.isInIsolateMode() || kit.isolate.currentIsolateManager.dialog !== isolating.dialog)) letGo(kit.preferences);
    // An empty list ends only the caller's own isolate.
    if (given.length === 0) {
      if (isolating?.owner === owner) endIsolate(kit);
      return { items: [] };
    }
    if (isolating && isolating.owner !== owner) throw refused('busy', `${isolating.owner} already isolates parts in this tab. It must end its isolate first.`);
    if (!isolating && kit.isolate.isInIsolateMode()) throw refused('busy', 'The person is isolating parts in this tab. cadflow leaves their isolate alone.');
    const highlights = use('highlights') as Highlights;
    const selected = new highlights.selections.SelectionList('cadflow-isolate');
    selected.add(given.map((item) => selectionOf(item, highlights)));
    const translucent = internal ?? kit.preferences.isolateMakeTranslucentModeEnabled;
    const asked: Partial<Preferences> = { isolateMakeTranslucentModeEnabled: translucent };
    if (typeof opacity === 'number') {
      const key = translucent ? 'isolateTranslucentSliderValue' : 'isolateGhostSliderValue';
      const { sliderMax } = translucent ? kit.isolate.getContextTranslucencySliderConfig() : kit.isolate.getContextSliderConfig();
      asked[key] = Math.round(opacity * sliderMax * 1000) / 1000;
    }
    if (typeof selectable === 'boolean') asked.isolateEnableSelectionDesire = selectable;
    // A second isolate by the same package adds to what goes back at the end, but a preference the
    // person changed since is theirs.
    const set: Partial<Preferences> = {};
    const was: Partial<Preferences> = {};
    for (const key of Object.keys(isolating?.set ?? {}) as (keyof Preferences)[]) {
      if (kit.preferences[key] !== isolating!.set[key]) continue;
      (set as Record<string, unknown>)[key] = isolating!.set[key];
      (was as Record<string, unknown>)[key] = isolating!.was[key];
    }
    for (const key of Object.keys(asked) as (keyof Preferences)[]) if (!(key in was)) (was as Record<string, unknown>)[key] = kit.preferences[key];
    Object.assign(set, asked);
    // Held before anything changes, with no panel yet, so what was set goes back even if Onshape
    // refuses the isolate. Its own isolate replaced is not let go of.
    const held: Held = { owner, set, was, dialog: null };
    isolating = held;
    if (kit.isolate.isInIsolateMode()) kit.isolate.clearAllIsolateNoAnimation();
    // The viewer's preferences in this page only: Onshape saves them to the account through its
    // settings service, which cadflow never calls.
    Object.assign(kit.preferences, asked);
    kit.isolate.isolateSelections(selected);
    const current = kit.isolate.currentIsolateManager;
    const dialog = current.dialog ?? null;
    held.dialog = dialog;
    // The person closing the panel ends it: what cadflow set goes back at once.
    dialog?.destroySubject?.subscribe(() => {
      if (isolating === held) letGo(kit.preferences);
    });
    if (translucent) current.enableTranslucentMode();
    else current.disableTranslucentMode(false, true);
    current.isInPickingMode = kit.preferences.isolateEnableSelectionDesire;
    current.updateActiveModeOpacity();
    kit.viewer.requestDraw();
    return { items: given };
  }

  // Effects belong to the tab they were shown in, and end when another shows.
  function sameTab(): void {
    const element = activeElement()?.get('elementId') ?? null;
    if (element === shownIn) return;
    shownIn = element;
    wanted.clear();
    if (list) {
      list = null;
      try {
        (use('highlights') as Highlights).manager.removeSelectionListHandler(listName);
      } catch {
        // Onshape made its view manager anew.
      }
    }
    // Onshape ends an isolate when the tab changes, but keeps a registered highlight list.
    if (isolating) {
      try {
        letGo((use('isolate') as IsolateKit).preferences);
      } catch {
        isolating = null;
      }
    }
  }

  const functions: Record<string, (owner: string, args: Record<string, unknown>) => unknown> = {
    'view.highlight': (owner, args) => {
      const given = items(args.items);
      if (args.outline !== undefined && typeof args.outline !== 'boolean') throw new RangeError('outline is true or false.');
      const kit = use('highlights') as Highlights;
      // Every item is checked before anything changes.
      for (const item of given) selectionOf(item, kit);
      const before = wanted.get(owner);
      if (given.length > 0) wanted.set(owner, { items: given, outline: args.outline === true });
      else wanted.delete(owner);
      try {
        drawHighlights(kit);
      } catch (error) {
        if (before) wanted.set(owner, before);
        else wanted.delete(owner);
        throw error;
      }
      return { items: given };
    },
    'view.isolate': isolate,
    'view.endEffects': (owner) => {
      const all = owner === '';
      if (all ? wanted.size > 0 : wanted.has(owner)) {
        if (all) wanted.clear();
        else wanted.delete(owner);
        try {
          drawHighlights(use('highlights') as Highlights);
        } catch {
          list = null;
        }
      }
      if (isolating && (all || isolating.owner === owner)) {
        try {
          endIsolate(use('isolate') as IsolateKit);
        } catch {
          isolating = null;
        }
      }
      return {};
    },
  };

  let waiting: Promise<ToolkitAnswer> | null = null;
  return {
    selfTest(commit = true) {
      const here = place();
      return Object.entries(pieces)
        // The place is read through btTs, which a release may drop: then every piece is looked for.
        .filter(([, piece]) => piece.places.includes(here) || (here === 'none' && !btTs()))
        .map(([name]) => {
          try {
            use(name);
            return { piece: name, ok: true };
          } catch (error) {
            const message = error instanceof Missing ? error.message : 'Looking for it failed.';
            if (commit) off.set(name, message);
            return { piece: name, ok: false, message };
          }
        });
    },
    call(name, args) {
      const fn = Object.hasOwn(functions, name) ? functions[name]! : null;
      if (!fn) return { error: { code: 'unknown-function', message: `The toolkit has no function named ${name}.` } };
      const given = typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : {};
      const owner = typeof given.owner === 'string' ? given.owner : '';
      // btTs comes only once a document loads. Once the self-test found it gone and turned the
      // pieces off, the call answers that they are missing; before that the tab is no place yet.
      if (name !== 'view.endEffects' && place() === 'none' && (btTs() || off.size === 0)) {
        return { error: { code: 'wrong-place', message: `${name} works only in a Part Studio or an Assembly, and the tab on screen is neither.` } };
      }
      const attempt = (): { answer: ToolkitAnswer; notShown: boolean } => {
        try {
          sameTab();
          return { answer: { value: fn(owner, given) }, notShown: false };
        } catch (error) {
          const notShown = error instanceof NotShown;
          if (error instanceof RangeError) return { answer: { error: { code: 'invalid-args', message: error.message } }, notShown };
          if (error instanceof Refused) return { answer: { error: { code: error.code, message: error.message } }, notShown };
          if (error instanceof Missing) return { answer: { error: { code: 'not-available', message: `${name} is off: ${error.message} Onshape itself is fine.` } }, notShown };
          return { answer: { error: { code: 'failed', message: `Onshape refused ${name}: ${error instanceof Error ? error.message : String(error)}` } }, notShown };
        }
      };
      // An item not shown yet is tried again for a while. Calls made meanwhile wait their turn, so
      // they land in the order they were made, an end of effects too.
      const tab = activeElement()?.get('elementId') ?? null;
      const settle = async (): Promise<ToolkitAnswer> => {
        for (const until = Date.now() + 10_000; ; await new Promise((done) => setTimeout(done, 250))) {
          // A call made for one tab never lands in another.
          if (name !== 'view.endEffects' && (activeElement()?.get('elementId') ?? null) !== tab) {
            return { error: { code: 'wrong-place', message: `The tab on screen changed before Onshape showed the items, so ${name} showed nothing.` } };
          }
          const { answer, notShown } = attempt();
          if (!notShown || Date.now() >= until) return answer;
        }
      };
      const queue = (run: Promise<ToolkitAnswer>): Promise<ToolkitAnswer> => {
        waiting = run;
        void run.finally(() => {
          if (waiting === run) waiting = null;
        });
        return run;
      };
      if (waiting) return queue(waiting.then(settle));
      const now = attempt();
      return now.notShown ? queue(settle()) : now.answer;
    },
  };
}

/** The page with the view's effects added to its calls and its self-test. */
export function withView(page: OnshapePage, view: OnshapeView): OnshapePage {
  return {
    ready: () => page.ready(),
    place: () => page.place(),
    element: () => page.element(),
    workspace: () => page.workspace(),
    watch: (kind, fn) => page.watch(kind, fn),
    selfTest: (commit) => [...page.selfTest(commit), ...view.selfTest(commit)],
    call: (name, args) => (['view.highlight', 'view.isolate', 'view.endEffects'].includes(name) ? view.call(name, args) : page.call(name, args)),
  };
}
