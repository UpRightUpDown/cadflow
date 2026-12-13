// The 3D view beyond turning and fitting it: the camera, named views, the render mode, section
// planes, the graphics settings, a part's look, pictures of the view, and the effects packages put
// on it, Onshape's own highlight and isolate. The toolkit's code for them, so it names Onshape's internals.
// docs/internals/02_onshape.md says what it relies on.
//
// Like `onshapePage`, `onshapeView` runs in the page's own world, copied there as text: it must use
// nothing from outside its own body. It is a function of its own so that a piece only it needs
// turns off only these functions. Nothing here changes the model or the person's own settings, and
// nothing sends anything to Onshape but the named views' read.

import type { OnshapePage, ToolkitAnswer, ToolkitCheck } from './onshape-page.ts';

export interface OnshapeView {
  /** Looks for every piece the view's functions need in the place on screen, as `OnshapePage.selfTest` does. */
  selfTest(commit?: boolean): ToolkitCheck[];
  /**
   * Runs one of `viewFunctions`, or `view.endEffects`, which ends everything the caller `owner`
   * shows or holds in the view, or with no owner the effects of the tab, which end when another
   * tab shows. Any other name answers `unknown-function`. Never throws.
   */
  call(name: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
}

/** The functions `onshapeView` runs. Those that show or hold something take `owner`, the caller, from the page runtime. */
const viewFunctions = [
  'view.highlight',
  'view.isolate',
  'view.camera',
  'view.setCamera',
  'view.namedViews',
  'view.showNamedView',
  'view.renderMode',
  'view.setRenderMode',
  'view.section',
  'view.setSection',
  'view.graphics',
  'view.setGraphics',
  'view.setPartLook',
  'view.picture',
];

export function onshapeView(options: { fail: string[] }, root: unknown = globalThis): OnshapeView {
  type Any = Record<string, unknown>;
  type Vector = [number, number, number];
  type Viewer = Any & {
    getCamera(): Camera;
    animateToView(view: Any): void;
    getRenderingMode(): number;
    requestDraw(): void;
    onAppearanceConstantsUpdated(options: Any): void;
    getEventDispatcher(): { on(name: string, fn: () => void): unknown; off(name: string, fn: () => void): unknown };
    getModelViewManagers(): { getManager(): { getDisplayedPartStudio(): PartStudio | null; assemblies?: Record<string, unknown> } | null };
  };
  type Camera = {
    eye: ArrayLike<number>;
    direction: ArrayLike<number>;
    up: ArrayLike<number>;
    top: number;
    bottom: number;
    isPerspective(): boolean;
    getPerspectiveCamera(): { angle: number };
    getOrthographicCamera(): { top: number; bottom: number };
  };
  type Appearance = { color?: ArrayLike<number>; opacity?: number };
  type PartStudio = {
    changePartColor(part: string, color: Uint8Array): void;
    changePartOpacity(part: string, opacity: number): void;
    bodyComponent: { bodyMetaData: Record<string, { appearance?: Appearance } | undefined>; getBodyOccurrenceData(part: string, at: number): { getVisibility(): number; setVisibility(value: number): void } | null };
  };
  // An Assembly as the view draws it: its origin and mate connectors as interface elements that keep
  // Onshape's hide state, a shown mate's indicator, and each instance's bodies by leaf occurrence.
  type Marker = { isHidden: boolean; hide(): void; show(): void; isHighlighted?(): boolean; updateHideState?(): void };
  type Leaf = { getPathAsString(): string };
  type AssemblyLooks = {
    viewer: Viewer & { getOccurrenceIdManager(): { getIdForName(name: string): number }; getOccurrenceDataManager(): { getOccurrenceData(id: number): { getVisibility(): number; setVisibility(value: number): void } | null } };
    shown: {
      originGraphics: Marker;
      mateConnectorGraphics: Record<string, Marker | undefined>;
      mateIndicatorGraphics: Record<string, (Marker & { mateIndicatorComponents?: Marker[] }) | undefined>;
      getLeafOccurrencesContainedWithinOccurrence(occurrence: unknown): Leaf[];
      getDisplayDataForOccurrence(leaf: Leaf): { isHidden: boolean } | undefined;
    };
    tree: Map<string, { getMessageName(): string }>;
    occurrences: { getOccurrenceFromPathString(path: string): unknown };
  };
  type Constants = { constants: Record<string, unknown>; editConstant(key: string, value: unknown): void };
  type Selection = { suppressInteriorHighlight: boolean; getIdForCollection(): string };
  type List = { models: Selection[]; add(selections: Selection[]): void; remove(selections: Selection[]): void; on(event: string, fn: () => void): void };
  type Highlights = {
    manager: {
      selectionListNameToListAndHighlightType: Map<string, { selectionList?: List; highlightType?: unknown }>;
      addDerivedEntityHighlights: boolean;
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
  // Each kind of Onshape's highlight and its colour, fill then edge, red, green, blue and alpha from 0 to 1.
  type Kinds = {
    reference: { highlights: Record<string, { color1: number[]; colorBorder: number[] } | undefined>; updateHighlightColor(type: string, rgb?: number[]): void };
    resources: { invalidateHighlightTexture(): void };
  };
  type Shown = { getVisibility(): number; setVisibility(value: number): void };
  type PictureCamera = { eye: ArrayLike<number>; clone(): PictureCamera; copyFrom(camera: unknown): void; setViewPositionAndOrientation(eye: ArrayLike<number>, direction: ArrayLike<number>, up: ArrayLike<number>): void; setExtents(extents: number[]): void; getFrame(): unknown };
  type PictureKit = {
    viewer: Any & {
      getCamera(): PictureCamera;
      draw(time?: number, options?: { camera: PictureCamera; forPrint: boolean }): void;
      isReadyForDrawing(): boolean;
      getFitBounds(frame: unknown): unknown;
      viewManipulator?: { hide(): void; show(): void } | null;
    };
    fitter: { getZoomFitTargetCamera(frame: unknown, bounds: unknown, withoutPanels: boolean): PictureCamera | null };
    canvas: { width: number; height: number; toDataURL(type: string): string };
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
  class Failure extends Error {}
  const fail = (code: string, message: string) => Object.assign(new Failure(message), { code });
  // One item a package names: Onshape's id, or else the one item whose name Onshape shows is the one
  // given. A ref of the step's own is the caller's to look up first. None or several is `not-found`,
  // and the message says what is there. Each toolkit function that takes names holds this same
  // copy, as it runs on its own in the page, and onshape-names.test.ts holds them alike.
  const oneNamed = (given: string, items: { id: string; name: string }[], [what, plural]: [string, string], where: string): string => {
    if (items.some((item) => item.id === given)) return given;
    const named = items.filter((item) => item.name === given);
    if (named.length === 1) return named[0]!.id;
    if (named.length > 1) throw fail('not-found', `${where} has ${named.length} ${plural} named ${given}: give its id, one of ${named.map((item) => item.id).join(', ')}, or rename one.`);
    const names = items.map((item) => item.name);
    const listed = names.length > 40 ? `${names.slice(0, 40).join(', ')} and ${names.length - 40} more` : names.join(', ') || 'none';
    throw fail('not-found', `${where} has no ${what} named ${given}. Its ${plural} are ${listed}.`);
  };
  const has = (value: unknown, ...names: string[]) =>
    (typeof value === 'object' || typeof value === 'function') && value !== null && names.every((name) => typeof (value as Record<string, unknown>)[name] === 'function');
  const shapeless = () => new Missing('Found, but not in the shape cadflow expects.');
  const btTs = () => any.btTs as Any | undefined;
  const call = (target: unknown, name: string, ...args: unknown[]) => (target as Record<string, (...a: unknown[]) => unknown>)[name]!(...args);
  // How long Onshape may take to answer one call, and to turn the view, which it animates.
  const answerWithin = 20_000;
  const turnsWithin = 3000;

  type Require = ((id: string) => Record<string, unknown>) & { m: Record<string, unknown> };
  let webpackRequire: Require | undefined;
  function findRequire(): Require {
    if (webpackRequire) return webpackRequire;
    const chunks = any.webpackChunkNewton as { push?: unknown } | undefined;
    if (!has(chunks, 'push')) throw new Missing("Onshape's code was not found.");
    let require: Require | undefined;
    call(chunks, 'push', [[Symbol('cadflow')], {}, (r: Require) => (require = r)]);
    if (!require || typeof require.m !== 'object') throw shapeless();
    return (webpackRequire = require);
  }
  // Onshape's message classes by name, from the module that holds them all, read before it is required.
  const messageClasses = new Map<string, new () => Any>();
  const messageClass = (name: string) => {
    const cached = messageClasses.get(name);
    if (cached) return cached;
    const require = findRequire();
    const ids = Object.keys(require.m).filter((key) => Function.prototype.toString.call(require.m[key]).includes('getMessageName(){return"ui.GBTUiAddFeatureCall"}'));
    if (ids.length !== 1) throw new Missing('Not found.');
    const found = Object.values(require(ids[0]!)).find((value) => {
      const proto = (value as { prototype?: { getMessageName?: unknown } } | null)?.prototype;
      try {
        return typeof proto?.getMessageName === 'function' && (proto.getMessageName as () => string).call(Object.create(proto as object)) === name;
      } catch {
        return false;
      }
    });
    if (typeof found !== 'function') throw new Missing('Not found.');
    messageClasses.set(name, found as new () => Any);
    return found as new () => Any;
  };

  function documentModel(): { get(key: string): unknown; getActiveElement(): { get(key: string): unknown } | null } {
    const found = (((btTs()?.ui as Any | undefined)?.model as Any | undefined)?.document as Any | undefined)?.Model;
    const model = has(found, 'getOpenDocumentModel') ? call(found, 'getOpenDocumentModel') : undefined;
    if (!has(model, 'get', 'getActiveElement')) throw new Missing('Not found.');
    return model as ReturnType<typeof documentModel>;
  }
  // Onshape's controller of the open document, which its connections and render mode hang off.
  function documentController(): Any {
    const found = (((btTs()?.ui as Any | undefined)?.controller as Any | undefined)?.documentcontroller as Any | undefined)?.Controller;
    const controller = has(found, 'getOpenDocumentController') ? (call(found, 'getOpenDocumentController') as Any | null) : null;
    if (controller == null) throw new Missing('Not found.');
    return controller;
  }
  // The renderer's own names, among them its section planes.
  const graphicsNames = () => (btTs()?.graphics as Any | undefined)?.camera as Any | undefined;

  // `unknown` when what the place is read through, Onshape's document model, is missing.
  type Place = 'partStudio' | 'assembly' | 'other' | 'unknown';
  function place(): Place {
    try {
      const type = documentModel().getActiveElement()?.get('elementType');
      return type === 0 ? 'partStudio' : type === 1 ? 'assembly' : 'other';
    } catch (error) {
      return error instanceof Missing ? 'unknown' : 'other';
    }
  }
  const elementNow = (): unknown => {
    try {
      return documentModel().getActiveElement()?.get('elementId') ?? null;
    } catch {
      return null;
    }
  };
  // The viewer as Onshape's selection and isolate code reach it.
  const activeViewer = () => {
    const viewers = (btTs()?.graphics as Any | undefined)?.viewer as Any | undefined;
    const found = has(viewers, 'getActiveViewer') ? (viewers as { getActiveViewer(): unknown }).getActiveViewer() : undefined;
    if (found == null || typeof found !== 'object') throw new Missing('Not found.');
    return found as Any;
  };

  // An Assembly's instances at the top and in its folders, as its tree lists them: by the path of the
  // folders they are in, a dot and the id. Onshape's own lists sit at the top too.
  const instancesIn = (tree: Map<string, { getMessageName(): string; displayName?: unknown }>) => {
    const kind = (path: string) => tree.get(path)?.getMessageName().replace('assembly.tree.GBTAssemblyTree', '');
    const lists = new Set(['', 'Origin', 'itemList', 'loadList', 'mateList']);
    return [...tree.entries()]
      .filter(([path]) => {
        const steps = path.split('.');
        return !lists.has(steps[0]!) && kind(path) === 'Instance' && steps.slice(0, -1).every((_, i) => kind(steps.slice(0, i + 1).join('.')) === 'Folder');
      })
      .map(([path, node]) => ({ id: path.split('.').at(-1)!, name: String(node.displayName ?? '') }));
  };
  // The parts or instances shown, by id and name. Without them only ids name anything, so a call
  // that gives ids works when Onshape's list has moved.
  const shownNames = () => {
    try {
      return use('names') as { id: string; name: string }[];
    } catch (error) {
      if (error instanceof Missing) return [];
      throw error;
    }
  };
  const shownWords = (): [string, string] => (place() === 'assembly' ? ['instance', 'instances'] : ['part', 'parts']);
  const shownWhere = () => (place() === 'assembly' ? 'This Assembly' : 'This Part Studio');
  // An item that may be a face, edge or vertex by its id, or a part or an instance by its id or
  // name: a name only when no id is given.
  const itemId = (given: string) => {
    const listed = shownNames();
    return listed.some((item) => item.id === given) || !listed.some((item) => item.name === given) ? given : oneNamed(given, listed, shownWords(), shownWhere());
  };

  const pieces: Record<string, { places: Place[]; find: () => unknown }> = {
    // The view manager draws each selection list registered with it in that list's highlight type.
    highlights: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const found = activeViewer();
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
    // Onshape draws each kind of highlight in one colour, which can be changed in this page alone.
    highlightColors: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const found = activeViewer();
        const reference = has(found, 'getReferenceHighlights') ? call(found, 'getReferenceHighlights') : null;
        const resources = has(found, 'getResources') ? call(found, 'getResources') : null;
        if (!reference || !resources) throw new Missing('Not found.');
        if (!has(reference, 'updateHighlightColor') || typeof (reference as Any).highlights !== 'object' || !has(resources, 'invalidateHighlightTexture')) throw shapeless();
        const look = (kind: string) => (reference as Kinds['reference']).highlights[kind] as Any | undefined;
        if (!spareKinds.every((kind) => Array.isArray(look(kind)?.color1) && Array.isArray(look(kind)?.colorBorder))) throw shapeless();
        return { reference, resources } as Kinds;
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
        const found = activeViewer();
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
    viewCamera: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const viewer = graphicsNames()?.getActiveViewer;
        const found = typeof viewer === 'function' ? (viewer as () => unknown)() : undefined;
        if (found == null) throw new Missing('Not found.');
        if (!has(found, 'getCamera', 'animateToView', 'requestDraw') || !has((found as Viewer).getCamera(), 'isPerspective', 'getPerspectiveCamera', 'getOrthographicCamera')) throw shapeless();
        return found;
      },
    },
    // The view menu's own switch of render mode, which keeps the person's default as it is.
    renderModes: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const controller = documentController();
        if (!has(controller, 'updateRenderingMode') || !has(use('viewCamera'), 'getRenderingMode')) throw shapeless();
        return controller;
      },
    },
    // Section planes as the section view and named views load them, over the tab's connection.
    sections: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const names = graphicsNames();
        if (!has(names, 'loadSectionPlanesFromParameters', 'removeSectionPlanes', 'getCurrentSectionPlaneParameters', 'getMaxSectionPlanes')) throw new Missing('Not found.');
        if (documentController().elementConnection == null) throw shapeless();
        return names;
      },
    },
    // The tab's named views, as the Named views dialog asks for them.
    namedViews: {
      places: ['partStudio', 'assembly'],
      find: () => {
        messageClass('ui.GBTUiGetNamedViewsCall');
        if (!has(documentController().connection, 'callAndPromise')) throw shapeless();
        return documentController().connection;
      },
    },
    // The values the Graphics preferences dialog sets, kept by Onshape's appearance constants.
    graphics: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const owner = any.BTAppearanceConstants;
        const manager = has(owner, 'getManager') ? call(owner, 'getManager') : undefined;
        if (manager == null) throw new Missing('Not found.');
        if (!has(manager, 'editConstant') || typeof (manager as Constants).constants !== 'object' || !has(use('viewCamera'), 'onAppearanceConstantsUpdated')) throw shapeless();
        return manager;
      },
    },
    // The view's own way to draw a picture, as Onshape's print draws one: a draw with a camera of its
    // own and a fit for that camera, on the view's canvas, which keeps what was drawn on it. An
    // Assembly also needs the view's own record of each instance's visibility.
    picture: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const viewer = use('viewCamera') as Any;
        const fitter = has(viewer, 'getPrimaryViewController') ? call(viewer, 'getPrimaryViewController') : null;
        const canvas = has(any.document, 'querySelector') ? call(any.document, 'querySelector', 'canvas#canvas') : null;
        if (
          !has(viewer, 'draw', 'isReadyForDrawing', 'getFitBounds', 'getModelViewManagers') ||
          !has(fitter, 'getZoomFitTargetCamera') ||
          !has(canvas, 'toDataURL') ||
          !has((viewer as Viewer).getCamera(), 'clone', 'copyFrom', 'setViewPositionAndOrientation', 'setExtents', 'getFrame') ||
          (place() === 'assembly' && !has(viewer, 'getOccurrenceIdManager', 'getOccurrenceDataManager'))
        ) {
          throw shapeless();
        }
        return { viewer, fitter, canvas } as unknown as PictureKit;
      },
    },
    // What a package names a part or an instance by: in a Part Studio its part list, and in an
    // Assembly the instances its tree lists at the top and in folders, each by id and the name shown.
    names: {
      places: ['partStudio', 'assembly'],
      find: () => {
        if (place() === 'assembly') {
          const tree = (documentModel().getActiveElement() as { definition?: { assemblyTree?: { pathToNodes?: unknown } } } | null)?.definition?.assemblyTree?.pathToNodes;
          if (!(tree instanceof Map)) throw new Missing('Not found.');
          return instancesIn(tree as Map<string, { getMessageName(): string; displayName?: unknown }>);
        }
        const list = has(documentController(), 'getActivePartListController') ? (call(documentController(), 'getActivePartListController') as { partListModel?: unknown } | null)?.partListModel : undefined;
        if (list == null) throw new Missing('Not found.');
        if (!has(list, 'getPartsArray')) throw shapeless();
        return (call(list, 'getPartsArray') as { id: unknown; name: unknown }[]).map((p) => ({ id: String(p.id), name: String(p.name) }));
      },
    },
    // The Part Studio on screen as the view draws it, with a colour, opacity and visibility per part.
    partLooks: {
      places: ['partStudio'],
      find: () => {
        const viewer = use('viewCamera') as Viewer;
        if (!has(viewer, 'getModelViewManagers', 'getEventDispatcher')) throw shapeless();
        const studio = viewer.getModelViewManagers().getManager()?.getDisplayedPartStudio();
        if (studio == null) throw new Missing('Not found.');
        if (!has(studio, 'changePartColor', 'changePartOpacity') || !has(studio.bodyComponent, 'getBodyOccurrenceData') || typeof studio.bodyComponent.bodyMetaData !== 'object') throw shapeless();
        return studio;
      },
    },
    assemblyLooks: {
      places: ['assembly'],
      find: () => {
        const viewer = use('viewCamera') as Viewer;
        if (!has(viewer, 'getModelViewManagers', 'getEventDispatcher', 'getOccurrenceIdManager', 'getOccurrenceDataManager')) throw shapeless();
        const element = documentModel().getActiveElement() as (Any & { get(key: string): unknown; definition?: { assemblyTree?: { pathToNodes?: unknown } } }) | undefined;
        const shown = viewer.getModelViewManagers().getManager()?.assemblies?.[String(element?.get('elementId'))] as AssemblyLooks['shown'] | undefined;
        const tree = element?.definition?.assemblyTree?.pathToNodes;
        if (shown == null || tree == null) throw new Missing('Not found.');
        if (
          !(tree instanceof Map) ||
          !has(shown, 'getLeafOccurrencesContainedWithinOccurrence', 'getDisplayDataForOccurrence') ||
          !has(shown.originGraphics, 'hide', 'show', 'updateHideState', 'isHighlighted') ||
          typeof shown.mateConnectorGraphics !== 'object' ||
          typeof shown.mateIndicatorGraphics !== 'object'
        ) {
          throw shapeless();
        }
        return { viewer, shown, tree, occurrences: use('occurrences') } as AssemblyLooks;
      },
    },
  };
  const off = new Map<string, string>();
  let lastMissing = '';
  function use(piece: string): unknown {
    try {
      if (off.has(piece)) throw new Missing(off.get(piece));
      if (options.fail.includes(piece)) throw new Missing('Not found (simulated by CADFLOW_TOOLKIT_FAIL).');
      return pieces[piece]!.find();
    } catch (error) {
      if (error instanceof Missing) lastMissing = piece;
      throw error;
    }
  }

  // Looks every so often until `done` holds, for at most `within`.
  async function until(done: () => boolean, within: number): Promise<boolean> {
    const end = Date.now() + within;
    for (;;) {
      if (done()) return true;
      if (Date.now() >= end) return false;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  // One call to Onshape, bounded: an unanswered call would hold every later call in the tab.
  const bounded = (start: () => unknown, what: string): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(fail('failed', `Onshape did not answer in time. ${what}`)), answerWithin);
      Promise.resolve()
        .then(start)
        .then(
          (value) => (clearTimeout(timer), resolve(value)),
          (error: unknown) => (clearTimeout(timer), reject(fail('failed', `Onshape refused it: ${error instanceof Error ? error.message : String(error)}`))),
        );
    });

  // Onshape keeps metres; the api speaks millimetres, rounded to a nanometre.
  // Adding 0 makes -0 plain 0.
  const mm = (metres: number) => Math.round(metres * 1e6) / 1e3 + 0;
  const vectorOf = (given: unknown, what: string): Vector => {
    if (!Array.isArray(given) || given.length !== 3 || !given.every((n) => typeof n === 'number' && Number.isFinite(n))) throw new RangeError(`${what} is three numbers, such as [0, 0, 1].`);
    return given as Vector;
  };
  const unit = (v: Vector, what: string): Vector => {
    const length = Math.hypot(...v);
    if (length < 1e-9) throw new RangeError(`${what} must not be [0, 0, 0].`);
    return v.map((n) => n / length) as Vector;
  };
  const round = (v: ArrayLike<number>) => Array.from(v, (n) => Math.round(n * 1e9) / 1e9 + 0) as Vector;
  const cross = (a: Vector, b: Vector): Vector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const near = (a: ArrayLike<number>, b: ArrayLike<number>, within: number) => Array.from(a).every((n, i) => Math.abs(n - b[i]!) <= within);

  function cameraNow() {
    const camera = (use('viewCamera') as Viewer).getCamera();
    const perspective = camera.isPerspective();
    return {
      eye: Array.from(camera.eye, mm) as Vector,
      direction: round(camera.direction),
      up: round(camera.up),
      perspective,
      // How much of the model the view shows top to bottom; a perspective view has no one height.
      height: perspective ? null : mm(camera.top - camera.bottom),
    };
  }

  // Whether the view shows a camera, in metres: where it looks from and along, its up, its projection,
  // and the height an orthographic view shows.
  const shows = (viewer: Viewer, want: { eye: ArrayLike<number>; direction: ArrayLike<number>; up: ArrayLike<number>; perspective: boolean; height: number }) => () => {
    const c = viewer.getCamera();
    // An orthographic view shows the same from anywhere along its direction, and Onshape moves its
    // eye there to keep the model in front of it.
    const moved = Array.from(c.eye, (n, i) => n - want.eye[i]!) as Vector;
    const along = want.perspective ? 0 : dot(moved, Array.from(want.direction) as Vector);
    const off = moved.map((n, i) => n - along * want.direction[i]!);
    const extent = want.perspective || Math.abs(c.top - c.bottom - want.height) <= 1e-6 * want.height;
    return c.isPerspective() === want.perspective && near(off, [0, 0, 0], 1e-6) && near(c.direction, want.direction, 1e-6) && near(c.up, want.up, 1e-6) && extent;
  };

  // A camera as setCamera and picture take it, with only the fields `allowed`.
  function cameraOf(given: unknown, fn: string, allowed: string[]): Any {
    if (typeof given !== 'object' || given === null || Array.isArray(given)) throw new RangeError(`Give ${fn} a camera, such as { eye: [100, -100, 100], direction: [-1, 1, -1], up: [0, 0, 1] }.`);
    const camera = given as Any;
    for (const key of Object.keys(camera)) if (!allowed.includes(key)) throw new RangeError(`A camera for ${fn} has ${allowed.join(', ')}, not ${key}.`);
    if (camera.height !== undefined && camera.height !== null && !(typeof camera.height === 'number' && Number.isFinite(camera.height) && camera.height > 0)) throw new RangeError('height is the millimetres the view shows top to bottom, more than 0.');
    return camera;
  }
  // Where a camera looks, as unit vectors. The up the view shows is the one square to where it looks.
  function turnOf(camera: Any): { direction: Vector; up: Vector } {
    const direction = unit(vectorOf(camera.direction, 'direction'), 'direction');
    const up = unit(vectorOf(camera.up, 'up'), 'up');
    return { direction, up: unit(up.map((n, i) => n - dot(up, direction) * direction[i]!) as Vector, 'up, square to direction,') };
  }

  // A camera as a named view holds it: its frame, column by column, the right, up and back
  // directions and the eye, and the view's extent for an orthographic view.
  async function setCamera(args: Any): Promise<unknown> {
    const camera = cameraOf(args.camera, 'setCamera', ['eye', 'direction', 'up', 'perspective', 'height']);
    const eye = vectorOf(camera.eye, 'eye').map((n) => n / 1000) as Vector;
    const { direction, up } = turnOf(camera);
    if (camera.perspective !== undefined && typeof camera.perspective !== 'boolean') throw new RangeError('perspective is true or false.');
    const viewer = use('viewCamera') as Viewer;
    const now = viewer.getCamera();
    const perspective = camera.perspective ?? now.isPerspective();
    const shown = now.getOrthographicCamera();
    const half = typeof camera.height === 'number' ? camera.height / 2000 : (shown.top - shown.bottom) / 2;
    const right = cross(direction, up);
    const back = direction.map((n) => -n);
    // Onshape corrects left and right to the canvas's shape.
    viewer.animateToView({
      viewMatrix: [...right, 0, ...up, 0, ...back, 0, ...eye, 1],
      cameraViewport: [half, -half, half, -half],
      isPerspective: perspective,
      angle: now.getPerspectiveCamera().angle,
    });
    if (!(await until(shows(viewer, { eye, direction, up, perspective, height: 2 * half }), turnsWithin))) throw fail('failed', 'Onshape did not turn the view to that camera. It may still be loading the model: try again.');
    return cameraNow();
  }

  type NamedView = Any & { viewMatrix: number[]; cameraViewport?: number[]; isPerspective: boolean; sectionPlaneParameters?: { center: Any; normal: Any; tangent: Any }[] };
  async function namedViews(): Promise<Record<string, NamedView>> {
    const connection = use('namedViews');
    const ask = Object.assign(new (messageClass('ui.GBTUiGetNamedViewsCall'))(), { elementId: documentModel().getActiveElement()?.get('elementId') });
    const answer = (await bounded(() => call(connection, 'callAndPromise', ask), 'The named views could not be read.')) as { namedViews?: unknown };
    if (typeof answer?.namedViews !== 'object' || answer.namedViews === null) throw fail('failed', 'Onshape answered without the named views.');
    return answer.namedViews as Record<string, NamedView>;
  }
  async function showNamedView(args: Any): Promise<unknown> {
    if (typeof args.name !== 'string') throw new RangeError('Give showNamedView the name of one of the named views, as namedViews() lists them.');
    const views = await namedViews();
    const view = Object.hasOwn(views, args.name) ? views[args.name]! : undefined;
    if (!view) throw fail('not-found', `This tab has no named view ${args.name}. Its named views are ${Object.keys(views).join(', ') || 'none'}.`);
    const viewer = use('viewCamera') as Viewer;
    // As the Named views dialog applies one: the camera, then its section planes or none.
    viewer.animateToView({ ...view, name: args.name });
    const planes = view.sectionPlaneParameters ?? [];
    const sections = use('sections') as Any;
    if (planes.length === 0) call(sections, 'removeSectionPlanes');
    else {
      const v3 = (p: Any) => new Float64Array([Number(p.x), Number(p.y), Number(p.z)]);
      const v4 = (p: Any) => new Float64Array([Number(p.x), Number(p.y), Number(p.z), 0]);
      call(sections, 'loadSectionPlanesFromParameters', planes.map((p) => ({ center: v3(p.center), normal: v4(p.normal), tangent: v4(p.tangent) })), documentController().elementConnection, viewer);
    }
    const m = view.viewMatrix;
    const camera = { eye: m.slice(12, 15), direction: m.slice(8, 11).map((n) => -n), up: m.slice(4, 7), perspective: view.isPerspective === true, height: view.isPerspective === true ? 0 : view.cameraViewport![0]! - view.cameraViewport![1]! };
    if (!(await until(shows(viewer, camera), turnsWithin))) throw fail('failed', `Onshape did not turn the view to ${args.name}. It may still be loading the model: try again.`);
    return { name: args.name };
  }

  // Onshape's render modes, by plain names: its view menu offers all but wireframe.
  const modes: Record<string, number> = { shaded: 0, shadedWithoutEdges: 1, shadedWithHiddenEdges: 2, hiddenEdgesRemoved: 3, hiddenEdgesVisible: 4, wireframe: 5, translucent: 6 };
  const modeName = (n: number) => Object.keys(modes).find((name) => modes[name] === n) ?? 'analysis';
  function setRenderMode(args: Any): unknown {
    const mode = args.mode;
    if (typeof mode !== 'string' || !Object.hasOwn(modes, mode)) throw new RangeError(`mode is one of ${Object.keys(modes).join(', ')}.`);
    call(use('renderModes'), 'updateRenderingMode', modes[mode]);
    // Onshape keeps its mode while an analysis needs it, and says why in a notice of its own.
    const now = (use('viewCamera') as Viewer).getRenderingMode();
    if (now !== modes[mode]) throw fail('rejected', `Onshape kept the view ${modeName(now)}, as it does while an analysis such as interference detection is on.`);
    return { mode };
  }

  function sectionNow() {
    const planes = call(use('sections'), 'getCurrentSectionPlaneParameters') as { center: ArrayLike<number>; normal: ArrayLike<number> }[];
    return planes.map((p) => ({ point: Array.from(p.center, mm) as Vector, normal: round(Array.from(p.normal).slice(0, 3)) }));
  }
  function setSection(args: Any): unknown {
    const given = args.planes;
    const sections = use('sections') as Any;
    const most = call(sections, 'getMaxSectionPlanes') as number;
    if (!Array.isArray(given)) throw new RangeError('Give setSection a list of planes, such as [{ point: [0, 0, 10], normal: [0, 0, -1] }], or [] for none.');
    if (given.length > most) throw new RangeError(`Onshape cuts the view with at most ${most} planes.`);
    const planes = given.map((plane: unknown, i) => {
      if (typeof plane !== 'object' || plane === null) throw new RangeError(`Plane ${i + 1} is { point, normal }.`);
      const { point, normal, ...rest } = plane as Any;
      if (Object.keys(rest).length > 0) throw new RangeError(`A plane has point and normal, not ${Object.keys(rest).join(', ')}.`);
      const n = unit(vectorOf(normal, `Plane ${i + 1}'s normal`), `Plane ${i + 1}'s normal`);
      // Any direction in the plane does for its tangent: the section view draws the cut the same.
      const across: Vector = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const tangent = unit(cross(n, across), 'tangent');
      return { center: new Float64Array(vectorOf(point, `Plane ${i + 1}'s point`).map((v) => v / 1000)), normal: new Float64Array([...n, 0]), tangent: new Float64Array([...tangent, 0]) };
    });
    const viewer = use('viewCamera') as Viewer;
    call(sections, 'removeSectionPlanes');
    if (planes.length > 0) call(sections, 'loadSectionPlanesFromParameters', planes, documentController().elementConnection, viewer);
    viewer.requestDraw();
    return { planes: sectionNow() };
  }

  // What cadflow holds in the view for each caller: each graphics value by its constant, and each part
  // of a look by its part and field, with when it was set, so where two callers set the same value the
  // latest wins. Taking a caller's back puts the view as the others, or Onshape, have it.
  type Look = { color?: string; opacity?: number; hidden?: boolean };
  type Setting = { value: unknown; at: number };
  const held = new Map<string, { graphics: Map<string, Setting>; looks: Map<string, Map<string, Setting>> }>();
  let setAt = 0;
  const holding = (by: string) => {
    if (!held.has(by)) held.set(by, { graphics: new Map(), looks: new Map() });
    return held.get(by)!;
  };
  // The latest value of each setting across every caller.
  function latest(of: (holds: NonNullable<ReturnType<typeof held.get>>) => Map<string, Setting>): Map<string, unknown> {
    const best = new Map<string, Setting>();
    for (const holds of held.values()) for (const [key, setting] of of(holds)) if ((best.get(key)?.at ?? -1) < setting.at) best.set(key, setting);
    return new Map([...best].map(([key, setting]) => [key, setting.value]));
  }
  const byOf = (args: Any) => {
    if (typeof args.owner !== 'string' || args.owner === '') throw new RangeError('The caller was not given.');
    return args.owner;
  };

  // The Graphics preferences dialog's values, as it shows them, and Onshape's constant for each.
  const graphicsKeys = { ambientOcclusion: 'AMBIENT_OCCLUSION_EFFECT_FACTOR', shininess: 'DEFAULT_SHININESS', specular: 'DEFAULT_SPECULAR', fieldOfView: 'PERSPECTIVE_CAMERA_FIELD_OF_VIEW', lineWidth: 'DEFAULT_LINE_WIDTH' } as const;
  type GraphicsName = keyof typeof graphicsKeys;
  // The dialog's percentages are of Onshape's own ranges: 0 to 4 for ambient occlusion, 0 to 1000 for shininess.
  const scale: Partial<Record<GraphicsName, number>> = { ambientOcclusion: 4 / 100, shininess: 1000 / 100 };
  const ranges: Record<GraphicsName, [number, number] | null> = { ambientOcclusion: [0, 100], shininess: [1, 100], specular: null, fieldOfView: [1, 90], lineWidth: [0.1, 3] };
  const shownAs = (name: GraphicsName, value: unknown) => (scale[name] ? Math.round((Number(value) / scale[name]) * 100) / 100 : name === 'specular' ? String(value).toLowerCase() : Number(value));
  const graphicsNow = () => {
    const { constants } = use('graphics') as Constants;
    return Object.fromEntries(Object.entries(graphicsKeys).map(([name, key]) => [name, shownAs(name as GraphicsName, constants[key])]));
  };
  // Onshape's values from before cadflow held any, by constant, while one is held.
  const originals = new Map<string, unknown>();
  let editConstant: Constants['editConstant'] | null = null;
  const redraw = { skipReinitializeGlyphs: true, skipResetMbdAtlas: true, skipClearLoadDisplays: true };
  // The appearance constants are the page's, not a tab's, so once found they are put back even from a
  // tab with no 3D view, such as a Drawing.
  let constants: Constants | null = null;
  function applyGraphics(): void {
    let manager: Constants;
    try {
      manager = constants = use('graphics') as Constants;
    } catch (error) {
      if (!constants) throw error;
      manager = constants;
    }
    const wanted = latest((holds) => holds.graphics);
    for (const key of wanted.keys()) if (!originals.has(key)) originals.set(key, manager.constants[key]);
    for (const [key, value] of originals) manager.constants[key] = wanted.has(key) ? wanted.get(key) : value;
    for (const key of originals.keys()) if (!wanted.has(key)) originals.delete(key);
    // Onshape saves all its constants each time the person changes one, so while cadflow holds
    // any, a save goes with Onshape's own values for them, and the person's change is kept as theirs.
    if (originals.size > 0 && !editConstant) {
      editConstant = manager.editConstant;
      const own = editConstant;
      manager.editConstant = (key, value) => {
        const ours = new Map([...originals.keys()].map((k) => [k, manager.constants[k]]));
        for (const [k, v] of originals) manager.constants[k] = v;
        try {
          own.call(manager, key, value);
          // Saved: the person's value is Onshape's own now, shown once cadflow lets go of its own.
          if (originals.has(key)) originals.set(key, value);
        } finally {
          for (const [k, v] of ours) manager.constants[k] = v;
        }
      };
    } else if (originals.size === 0 && editConstant) {
      manager.editConstant = editConstant;
      editConstant = null;
    }
    try {
      (use('viewCamera') as Viewer).onAppearanceConstantsUpdated(redraw);
    } catch {
      // No 3D view on this tab: one draws with the constants as they are when it shows.
    }
  }
  function setGraphics(args: Any): unknown {
    const by = byOf(args);
    const given = args.graphics;
    if (given === null) {
      held.get(by)?.graphics.clear();
      applyGraphics();
      return graphicsNow();
    }
    if (typeof given !== 'object' || Array.isArray(given) || Object.keys(given as Any).length === 0) throw new RangeError(`Give setGraphics at least one of ${Object.keys(graphicsKeys).join(', ')}, or null to take yours back.`);
    const values: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(given as Any)) {
      if (!Object.hasOwn(graphicsKeys, name)) throw new RangeError(`setGraphics sets ${Object.keys(graphicsKeys).join(', ')}, not ${name}.`);
      const range = ranges[name as GraphicsName];
      if (range === null) {
        if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value)) throw new RangeError(`${name} is a colour, #rrggbb, such as #999999.`);
        values[graphicsKeys[name as GraphicsName]] = value.toLowerCase();
      } else {
        if (typeof value !== 'number' || !(value >= range[0] && value <= range[1])) throw new RangeError(`${name} is a number from ${range[0]} to ${range[1]}.`);
        values[graphicsKeys[name as GraphicsName]] = value * (scale[name as GraphicsName] ?? 1);
      }
    }
    use('viewCamera');
    for (const [key, value] of Object.entries(values)) holding(by).graphics.set(key, { value, at: ++setAt });
    applyGraphics();
    return graphicsNow();
  }

  // A part's look, in the view only, by the Part Studio's own calls that draw it. Onshape draws a
  // part again as it was after a rebuild, so before each frame cadflow puts back what it holds.
  // What a part looked like before cadflow changed it, and what cadflow last drew, by part.
  type Drawn = { color: number[]; opacity: number; hidden: boolean };
  const before = new Map<string, Drawn>();
  const drawnByUs = new Map<string, Drawn>();
  let watching: { viewer: Viewer; fn: () => void } | null = null;
  // While a picture draws, the parts it leaves out are hidden for it alone: looks wait until after.
  let picturing = false;
  // A look is held for a tab in one workspace: the same tab in another workspace has the same id.
  const tabNow = () => {
    const model = documentModel();
    return `${String(model.get('workspaceId'))}:${String(model.getActiveElement()?.get('elementId'))}`;
  };
  const lookKey = (part: string) => `${tabNow()}/${part}`;
  const hex = (color: string) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  function drawnNow(studio: PartStudio, part: string): Drawn | null {
    const appearance = studio.bodyComponent.bodyMetaData[part]?.appearance;
    const occurrence = studio.bodyComponent.getBodyOccurrenceData(part, 0);
    if (!appearance?.color || !occurrence) return null;
    return { color: Array.from(appearance.color), opacity: appearance.opacity ?? 255, hidden: occurrence.getVisibility() === 0 };
  }
  function draw(studio: PartStudio, part: string, look: Drawn): void {
    studio.changePartColor(part, new Uint8Array(look.color));
    studio.changePartOpacity(part, look.opacity);
    studio.bodyComponent.getBodyOccurrenceData(part, 0)?.setVisibility(look.hidden ? 0 : 1);
  }
  const same = (a: Drawn, b: Drawn) => a.opacity === b.opacity && a.hidden === b.hidden && a.color.every((n, i) => n === b.color[i]);
  // Puts every held look on the tab on screen, and back to Onshape's what is no longer held.
  function applyLooks(): void {
    const wanted = new Map<string, Look>();
    for (const holds of held.values()) for (const key of holds.looks.keys()) wanted.set(key, Object.fromEntries(latest((h) => h.looks.get(key) ?? new Map())) as Look);
    if (place() === 'assembly') applyAssemblyLooks(wanted);
    else applyPartLooks(wanted);
  }
  function applyPartLooks(wanted: Map<string, Look>): void {
    let studio: PartStudio;
    try {
      studio = use('partLooks') as PartStudio;
    } catch {
      return;
    }
    const tab = tabNow();
    let changed = false;
    for (const key of new Set([...wanted.keys(), ...before.keys()])) {
      const [onTab, part] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];
      if (onTab !== tab) continue;
      const now = drawnNow(studio, part);
      if (!now) {
        // A part no longer in the model on screen has nothing to put back.
        if (!wanted.has(key)) {
          before.delete(key);
          drawnByUs.delete(key);
        }
        continue;
      }
      // What is drawn otherwise than cadflow left it, Onshape or the person drew again: that is the
      // part's own now. Onshape draws a part's colour and opacity together, and its visibility apart.
      const ours = drawnByUs.get(key);
      const was = before.get(key);
      if (!ours || !was) before.set(key, now);
      else {
        const appearance = now.opacity === ours.opacity && now.color.every((n, i) => n === ours.color[i]) ? was : now;
        before.set(key, { color: appearance.color, opacity: appearance.opacity, hidden: now.hidden === ours.hidden ? was.hidden : now.hidden });
      }
      const look = wanted.get(key);
      const target = look
        ? { color: look.color ? hex(look.color) : before.get(key)!.color, opacity: look.opacity === undefined ? before.get(key)!.opacity : Math.round(look.opacity * 255), hidden: look.hidden ?? before.get(key)!.hidden }
        : before.get(key)!;
      if (!same(now, target)) {
        draw(studio, part, target);
        changed = true;
      }
      if (look) drawnByUs.set(key, target);
      else {
        drawnByUs.delete(key);
        before.delete(key);
      }
    }
    if (changed) (use('viewCamera') as Viewer).requestDraw();
    // A part on another tab gets its own look back when that tab shows again.
    watch(wanted.size > 0 || before.size > 0 || hiddenByUs.size > 0);
  }

  // In an Assembly a look only hides an item: Onshape draws no indicator for a mate it hides, so it
  // could not always show what it hides. Onshape shows a hidden item while it is highlighted, and
  // cadflow leaves it shown then too. Letting go puts back Onshape's hide state as it is now.
  const hiddenByUs = new Set<string>();
  // What each Assembly item is, by its key, as the tree named it when it was hidden.
  const kinds = new Map<string, string>();
  function leavesOf(kit: AssemblyLooks, instance: string): Leaf[] {
    try {
      return kit.shown.getLeafOccurrencesContainedWithinOccurrence(kit.occurrences.getOccurrenceFromPathString(instance)) ?? [];
    } catch (error) {
      // An id the tree has no instance for has nothing to hide; an instance it has that cannot be read is a failure.
      if ([...kit.tree].some(([path, node]) => (path === instance || path.endsWith(`.${instance}`)) && node.getMessageName().endsWith('Instance'))) throw error;
      return [];
    }
  }
  // The tree names an item's kind, a mate's own connectors under the mate.
  function kindOf(kit: AssemblyLooks, item: string): string | null {
    if (item === 'origin') return 'Origin';
    const node = kit.tree.get(`mateList.${item}`) ?? [...kit.tree].find(([path]) => path.startsWith('mateList.') && path.endsWith(`.${item}`))?.[1];
    if (node) return node.getMessageName().replace('assembly.tree.GBTAssemblyTree', '');
    return leavesOf(kit, item).length > 0 ? 'Instance' : null;
  }
  // Hides an item, or puts back Onshape's state of it; says whether anything changed.
  function hideItem(kit: AssemblyLooks, item: string, kind: string, hide: boolean): boolean {
    if (kind === 'Instance') {
      let changed = false;
      for (const leaf of leavesOf(kit, item)) {
        const id = kit.viewer.getOccurrenceIdManager().getIdForName(leaf.getPathAsString());
        const data = id === -1 ? null : kit.viewer.getOccurrenceDataManager().getOccurrenceData(id);
        const visibility = hide || kit.shown.getDisplayDataForOccurrence(leaf)?.isHidden ? 0 : 1;
        if (data && data.getVisibility() !== visibility) {
          data.setVisibility(visibility);
          changed = true;
        }
      }
      return changed;
    }
    // A mate's indicator draws its parts apart, and one shows while the instance it sits on is hidden.
    const indicator = kind === 'Mate' ? kit.shown.mateIndicatorGraphics[item] : undefined;
    const markers = kind === 'Origin' ? [kit.shown.originGraphics] : kind === 'Mate' ? (indicator ? [indicator, ...(indicator.mateIndicatorComponents ?? [])] : []) : [kit.shown.mateConnectorGraphics[item]];
    let changed = false;
    for (const marker of markers) {
      if (!marker) continue;
      const was = marker.isHidden;
      if (!hide) {
        if (marker.updateHideState) marker.updateHideState();
        else marker.show();
      } else if (!marker.isHidden && !marker.isHighlighted?.()) marker.hide();
      if (marker.isHidden !== was) changed = true;
    }
    return changed;
  }
  function applyAssemblyLooks(wanted: Map<string, Look>): void {
    // Once looks are off in an Assembly, what cadflow hid is still given back, each tab as it shows.
    const givingBack = off.has('assemblyLooks');
    let kit: AssemblyLooks;
    try {
      kit = (givingBack ? pieces.assemblyLooks!.find() : use('assemblyLooks')) as AssemblyLooks;
    } catch {
      return;
    }
    const tab = tabNow();
    let changed = false;
    for (const key of new Set([...(givingBack ? [] : wanted.keys()), ...hiddenByUs])) {
      const [onTab, item] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];
      if (onTab !== tab) continue;
      const kind = kinds.get(key) ?? kindOf(kit, item) ?? '';
      if (givingBack || !wanted.has(key)) {
        hiddenByUs.delete(key);
        try {
          if (hideItem(kit, item, kind, false)) changed = true;
        } catch {
          // One item that cannot be given back leaves the others to be.
        }
        continue;
      }
      // Held before it is hidden, so a hide that fails partway is given back too.
      hiddenByUs.add(key);
      try {
        if (hideItem(kit, item, kind, true)) changed = true;
      } catch (error) {
        off.set('assemblyLooks', 'Hiding an item failed.');
        applyAssemblyLooks(wanted);
        throw error;
      }
    }
    if (changed) kit.viewer.requestDraw();
    // An item on another tab gets Onshape's state back when that tab shows again.
    watch((wanted.size > 0 && !givingBack) || before.size > 0 || hiddenByUs.size > 0);
  }
  function watch(on: boolean): void {
    const viewer = on ? (use('viewCamera') as Viewer) : null;
    if (watching && watching.viewer !== viewer) {
      watching.viewer.getEventDispatcher().off('VIEW_WILL_DRAW', watching.fn);
      watching = null;
    }
    if (viewer && !watching) {
      // A callback inside Onshape's drawing: one that throws turns looks off for this kind of tab,
      // and the watch goes on for the other.
      const fn = () => {
        if (picturing) return;
        try {
          applyLooks();
        } catch {
          const piece = place() === 'assembly' ? 'assemblyLooks' : 'partLooks';
          if (!off.has(piece)) off.set(piece, 'Putting a look back failed.');
        }
      };
      viewer.getEventDispatcher().on('VIEW_WILL_DRAW', fn);
      watching = { viewer, fn };
    }
  }
  function setPartLook(args: Any): unknown {
    const by = byOf(args);
    if (place() === 'assembly') return setAssemblyLook(by, args);
    if (typeof args.part !== 'string') throw new RangeError("Give setPartLook a part's name or id, as partStudio.parts() lists them.");
    const studio = use('partLooks') as PartStudio;
    const part = itemId(args.part);
    const key = lookKey(part);
    const look = args.look;
    if (look === null) held.get(by)?.looks.delete(key);
    else {
      if (typeof look !== 'object' || Array.isArray(look) || Object.keys(look as Any).length === 0) throw new RangeError('Give setPartLook a look with at least one of color, opacity and hidden, or null to take yours back.');
      const { color, opacity, hidden, ...rest } = look as Any;
      if (Object.keys(rest).length > 0) throw new RangeError(`A look has color, opacity and hidden, not ${Object.keys(rest).join(', ')}.`);
      if (color !== undefined && !(typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color))) throw new RangeError('color is #rrggbb, such as #ff0000.');
      if (opacity !== undefined && !(typeof opacity === 'number' && opacity >= 0 && opacity <= 1)) throw new RangeError('opacity is a number from 0, clear, to 1, solid.');
      if (hidden !== undefined && typeof hidden !== 'boolean') throw new RangeError('hidden is true or false.');
      if (!drawnNow(studio, part)) {
        const names = shownNames().map((p) => p.name);
        throw fail('not-found', `The Part Studio on screen draws no part ${args.part} now.${names.length > 0 ? ` Its parts are ${names.join(', ')}.` : ''}`);
      }
      const fields = Object.entries({ color, opacity, hidden }).filter(([, value]) => value !== undefined);
      if (fields.length === 0) throw new RangeError('Give setPartLook a look with at least one of color, opacity and hidden, or null to take yours back.');
      holding(by).looks.set(key, new Map(fields.map(([field, value]) => [field, { value, at: ++setAt }])));
    }
    applyLooks();
    return {};
  }
  // An instance, mate or mate connector of the Assembly by its id or name, or 'origin'. A name is
  // taken only when no id is the same, so one not there is left for kindOf to refuse.
  function lookItem(kit: AssemblyLooks, given: string): string {
    if (given === 'origin') return given;
    const kind = (path: string) => kit.tree.get(path)?.getMessageName().replace('assembly.tree.GBTAssemblyTree', '');
    // The mate list's own rows, in its folders too, and not the connectors a mate holds.
    const mates = [...kit.tree.entries()].filter(([path]) => {
      const steps = path.split('.');
      return steps[0] === 'mateList' && kind(path) !== 'Folder' && steps.slice(1, -1).every((_, i) => kind(steps.slice(0, i + 2).join('.')) === 'Folder');
    });
    const items = [...instancesIn(kit.tree), ...mates.map(([path, node]) => ({ id: path.split('.').at(-1)!, name: String((node as { displayName?: unknown }).displayName ?? '') }))];
    if (items.some((item) => item.id === given) || !items.some((item) => item.name === given)) return given;
    return oneNamed(given, items, ['instance, mate or mate connector', 'instances, mates and mate connectors'], 'This Assembly');
  }
  function setAssemblyLook(by: string, args: Any): unknown {
    if (typeof args.part !== 'string') throw new RangeError("Give setPartLook an instance, mate or mate connector by its name or id, as assembly.tree() lists them, or 'origin'.");
    const look = args.look;
    // Taking a hold back works even once looks are off in an Assembly, by the name too while it is there.
    if (look === null) {
      let item = args.part;
      if (!held.get(by)?.looks.has(lookKey(item))) {
        try {
          item = lookItem(use('assemblyLooks') as AssemblyLooks, item);
        } catch {
          // Looks are off, or the name is not one: what was given is the key.
        }
      }
      held.get(by)?.looks.delete(lookKey(item));
      applyLooks();
      return {};
    }
    const kit = use('assemblyLooks') as AssemblyLooks;
    if (typeof look !== 'object' || Array.isArray(look) || Object.keys(look as Any).join() !== 'hidden' || (look as Any).hidden !== true) {
      throw new RangeError('In an Assembly, a look hides an item: give { hidden: true }, or null to take yours back.');
    }
    const item = lookItem(kit, args.part);
    const key = lookKey(item);
    const kind = kindOf(kit, item);
    if (kind === null) throw fail('not-found', `The Assembly on screen has no instance, mate or mate connector by the name or id ${args.part}. assembly.tree() lists them, and 'origin' names its origin.`);
    if (!['Origin', 'Instance', 'Mate', 'MateConnector'].includes(kind)) {
      throw new RangeError(`${args.part} is a ${kind.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()}, which the view does not draw. Hide an instance, a mate, a mate connector or the origin.`);
    }
    kinds.set(key, kind);
    holding(by).looks.set(key, new Map([['hidden', { value: true, at: ++setAt }]]));
    try {
      applyLooks();
    } catch (error) {
      held.get(by)?.looks.delete(key);
      throw error;
    }
    return {};
  }

  // An item a package names: an id, or a part's name, in a Part Studio; in an Assembly an instance's
  // id or name, or a face or edge of an instance by the instance's id or name at the top,
  // { instance, id }, or its path from the top, { path, id }, as a picked Item has it. The answer
  // names each by id, the way it was named.
  type Item = string | { instance: string; id: string } | { path: string[]; id: string };
  const named = (text: unknown) => typeof text === 'string' && text !== '';
  const items = (given: unknown): Item[] => {
    if (!Array.isArray(given)) throw new RangeError('Give the items as a list, such as ["JHD"].');
    return given.map((item: unknown) => {
      if (named(item)) return itemId(item as string);
      const { instance, path, id } = (item ?? {}) as { instance?: unknown; path?: unknown; id?: unknown };
      if (named(id) && path === undefined && named(instance)) return { instance: place() === 'assembly' ? itemId(instance as string) : (instance as string), id: id as string };
      if (named(id) && instance === undefined && Array.isArray(path) && path.length > 0 && path.every(named)) return { path: path as string[], id: id as string };
      throw new RangeError('Each item is an id, such as "JHD", or in an Assembly a face or edge of an instance, as { instance, id }, { path, id } or an Item the selection gives.');
    });
  };
  // A highlight is its items with one look, or a list of groups, each { items, color?, outline? }.
  const isGroup = (given: unknown) => typeof given === 'object' && given !== null && 'items' in given;
  function highlightGroups(args: Any): Highlighted[] {
    const grouped = Array.isArray(args.items) && args.items.some(isGroup);
    if (grouped && (args.outline !== undefined || args.color !== undefined)) throw new RangeError('Give outline and color in each group, not beside the list of groups.');
    const given = grouped ? (args.items as unknown[]) : [{ items: args.items, outline: args.outline, color: args.color }];
    return given.map((group) => {
      if (!isGroup(group)) throw new RangeError('Give a list of items, or a list of groups, each { items, color?, outline? }, not both in one list.');
      const { items: list, outline, color, ...rest } = group as Any;
      if (Object.keys(rest).length > 0) throw new RangeError(`A group has items, color and outline, not ${Object.keys(rest).join(', ')}.`);
      if (outline !== undefined && typeof outline !== 'boolean') throw new RangeError('outline is true or false.');
      if (color !== undefined && !(typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color))) throw new RangeError('color is #rrggbb, such as #e6a23c.');
      return { items: items(list), outline: outline === true, color: typeof color === 'string' ? color.toLowerCase() : null };
    });
  }
  const pathOf = (item: Exclude<Item, string>) => ('path' in item ? item.path : [item.instance]);
  const nameOf = (item: Item) => (typeof item === 'string' ? item : `${item.id} of ${pathOf(item).join(' > ')}`);
  // Onshape's selection for an item, made the way its own lists make one.
  function selectionOf(item: Item, kit: Highlights): Selection {
    let made: Selection | null;
    if (place() === 'assembly') {
      const occurrences = use('occurrences') as { getOccurrenceFromPathString(path: string): unknown };
      made =
        typeof item === 'string'
          ? kit.selections.createSelectionForOccurrence(occurrences.getOccurrenceFromPathString(item))
          : kit.selections.createSelectionFromDeterministicId(item.id, occurrences.getOccurrenceFromPathString(pathOf(item).join('.')));
    } else {
      if (typeof item !== 'string') throw new RangeError('In a Part Studio, name an item by its id alone, such as "JHD".');
      made = kit.selections.createSelectionFromDeterministicId(item);
    }
    if (!made) throw new NotShown(`Onshape shows nothing with the id ${nameOf(item)} in this tab.`);
    return made;
  }

  // Packages' highlights with no colour are one list of cadflow's own, drawn as Onshape's comment
  // highlight. Onshape clears a highlight kind all at once, so packages share one list per kind and
  // each change is made entry by entry. A colour needs a kind of its own: cadflow lends it one of
  // Onshape's kinds that shows only in rare tools, under the person's selection, and recolours that
  // kind in this page until no package uses the colour.
  const commentKind = 'COMMENT';
  const spareKinds = ['NO_CONNECTION_EDGES', 'FILTERED_ENTITIES', 'OPERATION_PERSISTENT', 'PROFILE_INSPECTOR', 'PROFILE_INSPECTOR_FOCUS'];
  const listNameOf = (kind: string) => (kind === commentKind ? 'cadflow-highlight' : `cadflow-highlight-${kind.toLowerCase()}`);
  type Highlighted = { items: Item[]; outline: boolean; color: string | null };
  // By caller: each call replaces its caller's whole highlight, every colour of it.
  const highlighted = new Map<string, Highlighted[]>();
  // The kinds cadflow draws in now: each with its list and the colour lent to it, null for the comment's own.
  const drawn = new Map<string, { list: List; color: string | null }>();
  // Onshape's own lists of a kind cadflow draws in, whose reset clears cadflow's entries too.
  let watchedResets = new WeakSet<List>();
  // The tab the effects were shown in: another tab's ids mean other things.
  let shownIn: unknown = null;

  // The kind each colour in `wanted` takes: the one it has, or a free one. Throws when there are not enough.
  // Onshape's own lists of a kind, which a lent kind's colour would show on too.
  const onshapeNamed = (kit: Highlights, kind: string) =>
    [...kit.manager.selectionListNameToListAndHighlightType]
      .filter(([name, entry]) => !name.startsWith('cadflow') && entry.highlightType === kind && entry.selectionList)
      .map(([name, entry]) => [name, entry.selectionList!] as const);
  const onshapeLists = (kit: Highlights, kind: string) => onshapeNamed(kit, kind).map(([, list]) => list);

  // A free kind Onshape shows nothing in is lent first, so its tool's own items keep their colour.
  function kindsFor(wanted: Map<string, Highlighted[]>, kit: Highlights): Map<string | null, string> {
    const shown = (kind: string) => onshapeLists(kit, kind).some((list) => list.models.length > 0);
    const spare = [...spareKinds].sort((a, b) => Number(shown(a)) - Number(shown(b)));
    const colors = new Set([...wanted.values()].flat().map((h) => h.color));
    const kinds = new Map<string | null, string>();
    for (const [kind, { color }] of drawn) if (color !== null && colors.has(color)) kinds.set(color, kind);
    for (const color of colors) {
      if (kinds.has(color)) continue;
      if (color === null) {
        kinds.set(null, commentKind);
        continue;
      }
      const free = spare.find((kind) => ![...kinds.values()].includes(kind));
      if (!free) throw fail('busy', `A tab shows highlights in at most ${spareKinds.length} colours at once, besides the comment blue. Use a colour already showing, or clear a highlight first.`);
      kinds.set(color, free);
    }
    return kinds;
  }

  // Onshape draws an entity of an instance with an orange outline of its part too, except for a
  // comment: cadflow's lent kinds are drawn the comment's way.
  function asComment(kit: Highlights, kind: string, change: () => void): void {
    if (kind === commentKind) return change();
    const was = kit.manager.addDerivedEntityHighlights;
    kit.manager.addDerivedEntityHighlights = false;
    try {
      change();
    } finally {
      kit.manager.addDerivedEntityHighlights = was;
    }
  }

  // How see-through a lent kind was, which Onshape's restore of its colour leaves as cadflow set it.
  const ownAlphas = new Map<string, { fill: number; edge: number }>();
  function paint(kind: string, color: string | null): void {
    const { reference, resources } = use('highlightColors') as Kinds;
    const look = () => reference.highlights[kind]!;
    if (color === null) {
      reference.updateHighlightColor(kind);
      const own = ownAlphas.get(kind);
      ownAlphas.delete(kind);
      if (own) {
        look().color1[3] = own.fill;
        look().colorBorder[3] = own.edge;
      }
    } else {
      if (!ownAlphas.has(kind)) ownAlphas.set(kind, { fill: look().color1[3]!, edge: look().colorBorder[3]! });
      reference.updateHighlightColor(kind, [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255));
      // Every lent colour looks as the comment's does: half see-through, with a firmer edge.
      look().color1[3] = 0.5;
      look().colorBorder[3] = 0.8;
    }
    resources.invalidateHighlightTexture();
  }

  // Lets go of a kind when Onshape's view manager cannot be reached: its colour still goes back if it can.
  function forget(kind: string): void {
    const entry = drawn.get(kind);
    drawn.delete(kind);
    try {
      if (entry?.color != null) paint(kind, null);
    } catch {
      // Onshape's colours are out of reach too.
    }
  }

  // Takes a kind back from cadflow: its list goes, and a lent kind gets Onshape's colour again.
  function giveBack(kit: Highlights, kind: string): void {
    const entry = drawn.get(kind);
    drawn.delete(kind);
    // The colour goes back even when Onshape's view manager was made anew and the list went with it.
    try {
      kit.manager.removeSelectionListHandler(listNameOf(kind));
      // Taking cadflow's list away clears its whole kind, so Onshape's own lists of it are drawn again.
      for (const [name, list] of onshapeNamed(kit, kind)) kit.manager.resetSelectionListHighlights(list, name, kind);
    } finally {
      if (entry?.color != null) paint(kind, null);
    }
  }

  function drawHighlights(kit: Highlights): void {
    const kinds = kindsFor(highlighted, kit);
    const desired = new Map<string, Map<string, Selection>>();
    for (const { items: given, outline, color } of [...highlighted.values()].flat()) {
      const kind = kinds.get(color)!;
      const inKind = desired.get(kind) ?? new Map<string, Selection>();
      desired.set(kind, inKind);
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
        if (inKind.has(key) && !outline) inKind.get(key)!.suppressInteriorHighlight = false;
        if (inKind.has(key)) continue;
        made.suppressInteriorHighlight = outline;
        inKind.set(key, made);
      }
    }
    for (const kind of drawn.keys()) if (!desired.has(kind)) giveBack(kit, kind);
    for (const [kind, inKind] of desired) {
      const color = [...kinds].find(([, k]) => k === kind)![0];
      let entry = drawn.get(kind);
      const made = !entry;
      if (!entry) {
        entry = { list: new kit.selections.SelectionList(listNameOf(kind)), color: null };
        drawn.set(kind, entry);
      }
      // Known as lent before it is painted, so a failure from here on still gives the colour back.
      // The comment's own blue is never painted, so a highlight with no colour needs nothing more.
      if (color !== null && entry.color !== color) {
        entry.color = color;
        paint(kind, color);
      }
      const list = entry.list;
      if (made) asComment(kit, kind, () => kit.manager.handleSelectionListHighlights(listNameOf(kind), list, kind));
      const current = entry.list;
      // Entry by entry: an entry whose look changes goes and comes back.
      const gone = current.models.filter((s) => inKind.get(s.getIdForCollection())?.suppressInteriorHighlight !== s.suppressInteriorHighlight);
      const kept = new Set(current.models.filter((s) => !gone.includes(s)).map((s) => s.getIdForCollection()));
      const added = [...inKind.entries()].filter(([key]) => !kept.has(key)).map(([, s]) => s);
      asComment(kit, kind, () => {
        if (gone.length > 0) current.remove(gone);
        if (added.length > 0) current.add(added);
      });
      watchResets(kit, kind);
    }
    kit.viewer.requestDraw();
  }

  // Onshape clears a kind when it clears a list of its own drawn in it, which takes cadflow's
  // entries with it: cadflow draws its list again after.
  function watchResets(kit: Highlights, kind: string): void {
    const own = onshapeLists(kit, kind);
    if (kind === commentKind) own.push(kit.selections.getCommentSelectionList());
    for (const list of own) {
      if (watchedResets.has(list)) continue;
      watchedResets.add(list);
      list.on('reset', () => {
        try {
          const entry = drawn.get(kind);
          if (entry && kit.manager.selectionListNameToListAndHighlightType.has(listNameOf(kind))) asComment(kit, kind, () => kit.manager.resetSelectionListHighlights(entry.list, listNameOf(kind), kind));
        } catch {
          // The kind goes back to Onshape, and the next highlight call draws cadflow's list anew.
          try {
            giveBack(kit, kind);
          } catch {
            forget(kind);
          }
        }
      });
    }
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
    if (isolating && isolating.owner !== owner) throw fail('busy', `${isolating.owner} already isolates parts in this tab. It must end its isolate first.`);
    if (!isolating && kit.isolate.isInIsolateMode()) throw fail('busy', 'The person is isolating parts in this tab. cadflow leaves their isolate alone.');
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

  // Everything the view shows that a picture of `only` leaves out: in a Part Studio its other parts,
  // in an Assembly its other instances, each `only` a path joined with '.'. An instance of a
  // subassembly keeps every instance in it.
  function leftOut(kit: PictureKit, only: string[]): Shown[] {
    const manager = (kit.viewer.getModelViewManagers as () => { getManager(): Any | null })().getManager() ?? {};
    const missing = (id: string) => new RangeError(`Onshape shows nothing with the id ${id} in this tab.`);
    if (place() === 'assembly') {
      const assembly = (manager.assemblies as Record<string, { occurrences?: Record<string, unknown> }> | undefined)?.[String(manager.displayedElementId)];
      if (!assembly?.occurrences) throw shapeless();
      // The Assembly's own root is listed too, under no path.
      const paths = Object.keys(assembly.occurrences).filter((path) => path !== '');
      const within = (path: string, id: string) => path === id || path.startsWith(`${id}.`);
      for (const id of only) if (!paths.some((path) => within(path, id))) throw missing(id);
      const names = call(kit.viewer, 'getOccurrenceIdManager');
      const data = call(kit.viewer, 'getOccurrenceDataManager');
      // A sub-assembly that holds a kept instance stays too, or hiding it could hide what it holds.
      return paths.filter((path) => !only.some((id) => within(path, id) || within(id, path))).flatMap((path) => (call(data, 'getOccurrenceData', call(names, 'getIdForName', path)) as Shown | null) ?? []);
    }
    const parts = (manager.displayedPartStudio as PartStudio | null | undefined)?.bodyComponent;
    if (!parts) throw shapeless();
    for (const id of only) if (!(id in parts.bodyMetaData)) throw missing(id);
    return Object.keys(parts.bodyMetaData).filter((part) => !only.includes(part)).flatMap((part) => parts.getBodyOccurrenceData(part, 0) ?? []);
  }

  // A picture of the view as it draws the model, from a camera of its own and with only some parts
  // or instances, drawn and read in one go with the person's view drawn again after it, so the
  // screen never shows it. Onshape's own print and image of the view draw the same way.
  function picture(args: Any): { format: 'png'; data: string; width: number; height: number } {
    for (const key of Object.keys(args)) if (!['camera', 'items', 'fit'].includes(key)) throw new RangeError(`picture takes camera, items and fit, not ${key}.`);
    if (args.fit !== undefined && typeof args.fit !== 'boolean') throw new RangeError('fit is true or false.');
    const camera = args.camera === undefined ? null : cameraOf(args.camera, 'picture', ['eye', 'direction', 'up', 'height']);
    const turn = camera && turnOf(camera);
    const eye = camera?.eye === undefined ? null : vectorOf(camera.eye, 'eye').map((n) => n / 1000);
    let only: string[] | null = null;
    if (args.items !== undefined) {
      // Items as view.highlight takes them: a face or edge of an instance shows the whole instance.
      only = items(args.items).map((item) => {
        if (typeof item === 'string') return item;
        if (place() !== 'assembly') throw new RangeError('In a Part Studio, name an item by its id alone, such as "JHD".');
        return pathOf(item).join('.');
      });
      if (only.length === 0) throw new RangeError('Give items at least one id, or leave items out for everything the view shows.');
    }
    const kit = use('picture') as PictureKit;
    const { viewer, canvas } = kit;
    if (!viewer.isReadyForDrawing()) throw fail('failed', 'The 3D view has not drawn the model yet. Try again once the tab has loaded.');
    const hidden = (only ? leftOut(kit, only) : []).map((shown) => ({ shown, was: shown.getVisibility() })).filter(({ was }) => was !== 0);
    const shot = viewer.getCamera().clone();
    if (turn) shot.setViewPositionAndOrientation(new Float32Array(eye ?? Array.from(shot.eye)), new Float32Array(turn.direction), new Float32Array(turn.up));
    if (typeof camera?.height === 'number') {
      const half = camera.height / 2000;
      // Onshape corrects left and right to the canvas's shape.
      shot.setExtents([-half, -half, 0, half, half, 0]);
    }
    // A camera with no eye looks from wherever shows the picture's parts.
    const fit = args.fit ?? (camera !== null && eye === null);
    const cube = has(viewer.viewManipulator, 'hide', 'show') ? viewer.viewManipulator! : null;
    let png: string;
    try {
      // Onshape's own image of the view leaves its view cube out.
      cube?.hide();
      picturing = true;
      for (const { shown } of hidden) shown.setVisibility(0);
      if (fit) {
        const target = kit.fitter.getZoomFitTargetCamera(shot.getFrame(), viewer.getFitBounds(shot.getFrame()), true);
        if (target) shot.copyFrom(target);
      }
      viewer.draw(undefined, { camera: shot, forPrint: true });
      png = canvas.toDataURL('image/png');
    } finally {
      for (const { shown, was } of hidden) shown.setVisibility(was);
      picturing = false;
      cube?.show();
      viewer.draw();
    }
    return { format: 'png', data: png.slice(png.indexOf(',') + 1), width: canvas.width, height: canvas.height };
  }

  // Effects belong to the tab they were shown in, and end when another shows.
  function sameTab(): void {
    const element = elementNow();
    if (element === shownIn) return;
    shownIn = element;
    highlighted.clear();
    for (const kind of drawn.keys()) {
      try {
        giveBack(use('highlights') as Highlights, kind);
      } catch {
        // Onshape made its view manager anew.
        forget(kind);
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

  // The effects of every caller, or with one named, also all it holds.
  function endEffects(owner: string): unknown {
    const all = owner === '';
    const mine = all ? [...highlighted.keys()] : highlighted.has(owner) ? [owner] : [];
    if (mine.length > 0) {
      for (const key of mine) highlighted.delete(key);
      try {
        drawHighlights(use('highlights') as Highlights);
      } catch {
        // Onshape made its view manager anew, and what cadflow drew went with it.
        for (const kind of drawn.keys()) forget(kind);
        watchedResets = new WeakSet();
      }
    }
    if (isolating && (all || isolating.owner === owner)) {
      try {
        endIsolate(use('isolate') as IsolateKit);
      } catch {
        isolating = null;
      }
    }
    // What a caller holds lasts until it lets go, whatever tab shows.
    if (!all && held.delete(owner)) {
      for (const step of [applyGraphics, applyLooks]) {
        try {
          step();
        } catch {
          // A piece never found leaves nothing of cadflow's to put back.
        }
      }
    }
    return {};
  }

  // `tab`: the function shows something on the tab on screen, and waits for an item not shown yet.
  type Fn = { needs: string[]; tab?: true; run: (args: Any, owner: string) => unknown };
  const functions: Record<string, Fn> = {
    'view.highlight': {
      needs: ['highlights'],
      tab: true,
      run: (args, owner) => {
        const groups = highlightGroups(args);
        const kit = use('highlights') as Highlights;
        if (groups.some((group) => group.color !== null)) use('highlightColors');
        // Every item is checked, and the colours counted, before anything changes.
        for (const item of groups.flatMap((group) => group.items)) selectionOf(item, kit);
        const shown = groups.filter((group) => group.items.length > 0);
        const next = new Map(highlighted);
        if (shown.length > 0) next.set(owner, shown);
        else next.delete(owner);
        kindsFor(next, kit);
        const previous = highlighted.get(owner);
        if (shown.length > 0) highlighted.set(owner, shown);
        else highlighted.delete(owner);
        try {
          drawHighlights(kit);
        } catch (error) {
          if (previous) highlighted.set(owner, previous);
          else highlighted.delete(owner);
          // What the failed draw changed, such as a kind it recoloured, goes back to what is held.
          try {
            drawHighlights(kit);
          } catch {
            // The next call draws again.
          }
          throw error;
        }
        return { items: groups.flatMap((group) => group.items) };
      },
    },
    'view.isolate': { needs: ['isolate', 'highlights'], tab: true, run: (args, owner) => isolate(owner, args) },
    'view.endEffects': { needs: [], tab: true, run: (_, owner) => endEffects(owner) },
    'view.camera': { needs: ['viewCamera'], run: cameraNow },
    'view.setCamera': { needs: ['viewCamera'], run: setCamera },
    'view.namedViews': { needs: ['viewCamera', 'namedViews'], run: async () => Object.keys(await namedViews()) },
    'view.showNamedView': { needs: ['viewCamera', 'namedViews', 'sections'], run: showNamedView },
    'view.renderMode': { needs: ['viewCamera', 'renderModes'], run: () => ({ mode: modeName((use('viewCamera') as Viewer).getRenderingMode()) }) },
    'view.setRenderMode': { needs: ['viewCamera', 'renderModes'], run: setRenderMode },
    'view.section': { needs: ['viewCamera', 'sections'], run: () => ({ planes: sectionNow() }) },
    'view.setSection': { needs: ['viewCamera', 'sections'], run: setSection },
    'view.graphics': { needs: ['viewCamera', 'graphics'], run: graphicsNow },
    'view.setGraphics': { needs: ['viewCamera', 'graphics'], run: setGraphics },
    // Its piece for the place on screen, partLooks or assemblyLooks, is used where it is needed.
    'view.setPartLook': { needs: ['viewCamera'], run: setPartLook },
    'view.picture': { needs: ['viewCamera', 'picture'], run: picture },
  };

  let waiting: Promise<ToolkitAnswer> | null = null;
  return {
    selfTest(commit = true) {
      const here = place();
      return Object.entries(pieces)
        // A tab whose place cannot be told is not called the wrong place: every piece is looked for.
        .filter(([, piece]) => here === 'unknown' || piece.places.includes(here))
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
      const given = typeof args === 'object' && args !== null ? (args as Any) : {};
      const owner = typeof given.owner === 'string' ? given.owner : '';
      if (name !== 'view.endEffects') {
        const here = place();
        // Before the self-test finds btTs gone, a tab whose place cannot be told is still loading.
        if (here === 'other' || (here === 'unknown' && off.size === 0)) return { error: { code: 'wrong-place', message: `${name} works only in a Part Studio or an Assembly.` } };
        const missing = fn.needs.find((piece) => off.has(piece) || options.fail.includes(piece));
        if (missing) return { error: { code: 'not-available', message: `${name} is off: Onshape's page has changed and cadflow could not find the ${missing}. Onshape itself is fine.` } };
      }
      const failure = (error: unknown): ToolkitAnswer => {
        if (error instanceof Failure) return { error: { code: (error as Failure & { code: string }).code, message: error.message } };
        if (error instanceof RangeError) return { error: { code: 'invalid-args', message: error.message } };
        if (error instanceof Missing) return { error: { code: 'not-available', message: `${name} is off: cadflow could not find the ${lastMissing}. ${error.message} Onshape itself is fine.` } };
        return { error: { code: 'failed', message: `Onshape refused ${name}: ${error instanceof Error ? error.message : String(error)}` } };
      };
      const attempt = (): { answer: ToolkitAnswer | Promise<ToolkitAnswer>; notShown: boolean } => {
        try {
          if (fn.tab) sameTab();
          const value = fn.run(given, owner);
          return { answer: value instanceof Promise ? value.then((settled: unknown) => ({ value: settled }), failure) : { value }, notShown: false };
        } catch (error) {
          return { answer: failure(error), notShown: error instanceof NotShown };
        }
      };
      if (!fn.tab) return attempt().answer;
      // An item not shown yet is tried again for a while. Calls made meanwhile wait their turn, so
      // they land in the order they were made, an end of effects too.
      const tab = elementNow();
      const settle = async (): Promise<ToolkitAnswer> => {
        for (const until = Date.now() + 10_000; ; await new Promise((done) => setTimeout(done, 250))) {
          // A call made for one tab never lands in another.
          if (name !== 'view.endEffects' && elementNow() !== tab) {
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

/** The toolkit as the page runtime uses it, with the 3D view's functions. */
export function withView(page: OnshapePage, view: OnshapeView): OnshapePage {
  return {
    ready: () => page.ready(),
    place: () => page.place(),
    element: () => page.element(),
    workspace: () => page.workspace(),
    watch: (kind, fn) => page.watch(kind, fn),
    selfTest: (commit) => [...page.selfTest(commit), ...view.selfTest(commit)],
    call: (name, args) => (viewFunctions.includes(name) || name === 'view.endEffects' ? view.call(name, args) : page.call(name, args)),
  };
}
