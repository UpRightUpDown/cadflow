// The 3D view beyond turning and fitting it: the camera, named views, the render mode, section
// planes, pictures of the view, and the effects packages put on it, Onshape's own highlight and
// isolate. The toolkit's code for them, so it names Onshape's internals.
// apps/docs/src/content/docs/contribute/internals/onshape/view-and-screen.mdoc says what it relies on.
//
// It runs in the page's own world, as onshape-base.ts says. Nothing here changes the model or the
// person's own settings, and nothing sends anything to Onshape but the named views' read.

import {
  call,
  fail,
  Failure,
  has,
  Missing,
  constituentsOf,
  oneNamed,
  sendToOnshape,
  shapeless,
  type Any,
  type CallFlags,
  type PageWorld,
  type Piece,
  type Place,
  type ToolkitFunction,
} from './onshape-base.ts';

import { drawnNeeds, type WaitDrawn } from './onshape-page.ts';

export function viewKit(world: PageWorld, untilDrawn: WaitDrawn): void {
  type Vector = [number, number, number];
  type Viewer = Any & {
    getCamera(): Camera;
    animateToView(view: Any): void;
    getAnimationController(): { isCameraAnimating(): boolean };
    getRenderingMode(): number;
    requestDraw(): void;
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
  type PartStudio = {
    bodyComponent: {
      bodyMetaData: Record<string, unknown>;
      getBodyOccurrenceData(part: string, at: number): { getVisibility(): number; setVisibility(value: number): void } | null;
    };
  };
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
  // Each kind of Onshape's highlight and its color, fill then edge, red, green, blue and alpha from 0 to 1.
  type Kinds = {
    reference: {
      highlights: Record<string, { color1: number[]; colorBorder: number[] } | undefined>;
      updateHighlightColor(type: string, rgb?: number[]): void;
    };
    resources: { invalidateHighlightTexture(): void };
  };
  type Shown = { getVisibility(): number; setVisibility(value: number): void };
  type PictureCamera = {
    eye: ArrayLike<number>;
    clone(): PictureCamera;
    copyFrom(camera: unknown): void;
    setViewPositionAndOrientation(eye: ArrayLike<number>, direction: ArrayLike<number>, up: ArrayLike<number>): void;
    setExtents(extents: number[]): void;
    getFrame(): unknown;
  };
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
  type Preferences = {
    isolateGhostSliderValue: number;
    isolateTranslucentSliderValue: number;
    isolateMakeTranslucentModeEnabled: boolean;
    isolateEnableSelectionDesire: boolean;
  };
  type Isolate = {
    isInIsolateMode(): boolean;
    isolateSelections(list: List): void;
    clearAllIsolateNoAnimation(): void;
    getContextSliderConfig(): { sliderMax: number };
    getContextTranslucencySliderConfig(): { sliderMax: number };
    currentIsolateManager: {
      dialog?: { destroySubject?: { subscribe(fn: () => void): unknown } } | null;
      enableTranslucentMode(): void;
      disableTranslucentMode(exit: boolean, keepRequest: boolean): void;
      updateActiveModeOpacity(): void;
      isInPickingMode: boolean;
    };
  };
  const { root: any, use, btTs, messageClass, place } = world;
  // An id Onshape does not show yet: just after a tab opens, its parts are drawn a moment later.
  class NotShown extends RangeError {}
  // How long Onshape may take to answer one call, and to turn the view, which it animates.
  const answerWithin = 20_000;
  const turnsWithin = 3000;

  const documentModel = () => use<{ get(key: string): unknown; getActiveElement(): { get(key: string): unknown } | null }>('documentModel');
  // Onshape's controller of the open document, which its connections and render mode hang off.
  function documentController(): Any {
    const found = (((btTs()?.ui as Any | undefined)?.controller as Any | undefined)?.documentcontroller as Any | undefined)?.Controller;
    const controller = has(found, 'getOpenDocumentController') ? (call(found, 'getOpenDocumentController') as Any | null) : null;
    if (controller == null) throw new Missing('Not found.');
    return controller;
  }
  // The renderer's own names, among them its section planes.
  const graphicsNames = () => (btTs()?.graphics as Any | undefined)?.camera as Any | undefined;

  // The tab on screen in its workspace, as the same tab in another workspace has the same id.
  const tabNow = (): string | null => {
    try {
      const model = documentModel();
      const element = model.getActiveElement()?.get('elementId');
      return element == null ? null : `${String(model.get('workspaceId'))}:${String(element)}`;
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
    return listed.some((item) => item.id === given) || !listed.some((item) => item.name === given)
      ? given
      : oneNamed(given, listed, shownWords(), shownWhere());
  };

  const pieces: Record<string, Piece> = {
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
    // Onshape draws each kind of highlight in one color, which can be changed in this page alone.
    highlightColors: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const found = activeViewer();
        const reference = has(found, 'getReferenceHighlights') ? call(found, 'getReferenceHighlights') : null;
        const resources = has(found, 'getResources') ? call(found, 'getResources') : null;
        if (!reference || !resources) throw new Missing('Not found.');
        if (!has(reference, 'updateHighlightColor') || typeof (reference as Any).highlights !== 'object' || !has(resources, 'invalidateHighlightTexture'))
          throw shapeless();
        const look = (kind: string) => (reference as Kinds['reference']).highlights[kind] as Any | undefined;
        if (!spareKinds.every((kind) => Array.isArray(look(kind)?.color1) && Array.isArray(look(kind)?.colorBorder))) throw shapeless();
        return { reference, resources } as Kinds;
      },
    },
    // An Assembly names an instance by its path, which Onshape's occurrence class reads.
    occurrencePaths: {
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
        const isolate = has(found, 'getIsolatedOccurrenceManager')
          ? (found as { getIsolatedOccurrenceManager(): unknown }).getIsolatedOccurrenceManager()
          : null;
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
        if (
          !has(found, 'getCamera', 'animateToView', 'requestDraw', 'getAnimationController') ||
          !has((found as Viewer).getCamera(), 'isPerspective', 'getPerspectiveCamera', 'getOrthographicCamera') ||
          !has((found as Viewer).getAnimationController(), 'isCameraAnimating')
        )
          throw shapeless();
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
        if (!has(names, 'loadSectionPlanesFromParameters', 'removeSectionPlanes', 'getCurrentSectionPlaneParameters', 'getMaxSectionPlanes'))
          throw new Missing('Not found.');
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
          const tree = (documentModel().getActiveElement() as { definition?: { assemblyTree?: { pathToNodes?: unknown } } } | null)?.definition?.assemblyTree
            ?.pathToNodes;
          if (!(tree instanceof Map)) throw new Missing('Not found.');
          return instancesIn(tree as Map<string, { getMessageName(): string; displayName?: unknown }>);
        }
        const list = has(documentController(), 'getActivePartListController')
          ? (call(documentController(), 'getActivePartListController') as { partListModel?: unknown } | null)?.partListModel
          : undefined;
        if (list == null) throw new Missing('Not found.');
        if (!has(list, 'getPartsArray')) throw shapeless();
        return (call(list, 'getPartsArray') as { id: unknown; name: unknown }[]).map((p) => ({ id: String(p.id), name: String(p.name) }));
      },
    },
  };
  // A turn starts once the view has stopped, as Onshape drops a turn while another runs, and counts
  // once the view has stopped where it was sent: near its end a turn is already all but there.
  const still = () => !(use('viewCamera') as Viewer).getAnimationController().isCameraAnimating();
  // A turn is for the tab it was asked in, so one that changes while the view stops turns nothing.
  async function stopped(): Promise<void> {
    const tab = tabNow();
    if (!(await until(still, turnsWithin))) throw fail('failed', 'Onshape is still turning the view. Try again once it stops.');
    if (tabNow() !== tab) throw fail('wrong-place', 'The tab on screen changed before the view stopped turning, so cadflow turned nothing.');
  }
  async function turnView(start: () => void, shown: () => boolean, refused: string): Promise<void> {
    start();
    if (!(await until(() => shown() && still(), turnsWithin))) throw fail('failed', refused);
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
          (error: unknown) => (
            clearTimeout(timer),
            reject(error instanceof Failure ? error : fail('failed', `Onshape refused it: ${error instanceof Error ? error.message : String(error)}`))
          ),
        );
    });

  // Onshape keeps meters; the api speaks millimeters, rounded to a nanometer.
  // Adding 0 makes -0 plain 0.
  const mm = (meters: number) => Math.round(meters * 1e6) / 1e3 + 0;
  const vectorOf = (given: unknown, what: string): Vector => {
    if (!Array.isArray(given) || given.length !== 3 || !given.every((n) => typeof n === 'number' && Number.isFinite(n)))
      throw new RangeError(`${what} is three numbers, such as [0, 0, 1].`);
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

  // Whether the view shows a camera, in meters: where it looks from and along, its up, its projection,
  // and the height an orthographic view shows.
  const shows =
    (viewer: Viewer, want: { eye: ArrayLike<number>; direction: ArrayLike<number>; up: ArrayLike<number>; perspective: boolean; height: number }) => () => {
      const c = viewer.getCamera();
      // An orthographic view shows the same from anywhere along its direction, and Onshape moves its
      // eye there to keep the model in front of it.
      const moved = Array.from(c.eye, (n, i) => n - want.eye[i]!) as Vector;
      const along = want.perspective ? 0 : dot(moved, Array.from(want.direction) as Vector);
      const off = moved.map((n, i) => n - along * want.direction[i]!);
      const extent = want.perspective || Math.abs(c.top - c.bottom - want.height) <= 1e-6 * want.height;
      return (
        c.isPerspective() === want.perspective && near(off, [0, 0, 0], 1e-6) && near(c.direction, want.direction, 1e-6) && near(c.up, want.up, 1e-6) && extent
      );
    };

  // A camera as setCamera and picture take it, with only the fields `allowed`.
  function cameraOf(given: unknown, fn: string, allowed: string[]): Any {
    if (typeof given !== 'object' || given === null || Array.isArray(given))
      throw new RangeError(`Give ${fn} a camera, such as { eye: [100, -100, 100], direction: [-1, 1, -1], up: [0, 0, 1] }.`);
    const camera = given as Any;
    for (const key of Object.keys(camera)) if (!allowed.includes(key)) throw new RangeError(`A camera for ${fn} has ${allowed.join(', ')}, not ${key}.`);
    if (camera.height !== undefined && camera.height !== null && !(typeof camera.height === 'number' && Number.isFinite(camera.height) && camera.height > 0))
      throw new RangeError('height is the millimeters the view shows top to bottom, more than 0.');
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
    // A turn before Onshape has drawn the model is undone by the fit it makes once it has.
    await untilDrawn('view.setCamera');
    // What the view keeps is read once it has stopped.
    await stopped();
    const viewer = use('viewCamera') as Viewer;
    const now = viewer.getCamera();
    const perspective = camera.perspective ?? now.isPerspective();
    const shown = now.getOrthographicCamera();
    const half = typeof camera.height === 'number' ? camera.height / 2000 : (shown.top - shown.bottom) / 2;
    const right = cross(direction, up);
    const back = direction.map((n) => -n);
    // Onshape corrects left and right to the canvas's shape.
    const start = () =>
      viewer.animateToView({
        viewMatrix: [...right, 0, ...up, 0, ...back, 0, ...eye, 1],
        cameraViewport: [half, -half, half, -half],
        isPerspective: perspective,
        angle: now.getPerspectiveCamera().angle,
      });
    await turnView(
      start,
      shows(viewer, { eye, direction, up, perspective, height: 2 * half }),
      'Onshape did not turn the view to that camera. It may still be loading the model: try again.',
    );
    return cameraNow();
  }

  type NamedView = Any & {
    viewMatrix: number[];
    cameraViewport?: number[];
    isPerspective: boolean;
    sectionPlaneParameters?: { center: Any; normal: Any; tangent: Any }[];
  };
  async function namedViews(): Promise<Record<string, NamedView>> {
    const connection = use('namedViews');
    const ask = Object.assign(new (messageClass('ui.GBTUiGetNamedViewsCall'))(), { elementId: documentModel().getActiveElement()?.get('elementId') });
    const answer = (await bounded(() => sendToOnshape(connection, 'callAndPromise', ask), 'The named views could not be read.')) as { namedViews?: unknown };
    if (typeof answer?.namedViews !== 'object' || answer.namedViews === null) throw fail('failed', 'Onshape answered without the named views.');
    return answer.namedViews as Record<string, NamedView>;
  }
  async function showNamedView(args: Any): Promise<void> {
    if (typeof args.name !== 'string') throw new RangeError('Give showNamedView the name of one of the named views, as namedViews() lists them.');
    const tab = tabNow();
    const views = await namedViews();
    const view = Object.hasOwn(views, args.name) ? views[args.name]! : undefined;
    if (!view) throw fail('not-found', `This tab has no named view ${args.name}. Its named views are ${Object.keys(views).join(', ') || 'none'}.`);
    // A named view is one tab's, so it never turns another tab that showed while it was read.
    if (tabNow() !== tab) throw fail('wrong-place', 'The tab on screen changed before Onshape drew it, so view.showNamedView did nothing.');
    await untilDrawn('view.showNamedView');
    await stopped();
    const viewer = use('viewCamera') as Viewer;
    // As the Named views dialog applies one: the camera, then its section planes or none.
    const start = () => {
      viewer.animateToView({ ...view, name: args.name });
      const planes = view.sectionPlaneParameters ?? [];
      const sections = use('sections') as Any;
      if (planes.length === 0) call(sections, 'removeSectionPlanes');
      else {
        const v3 = (p: Any) => new Float64Array([Number(p.x), Number(p.y), Number(p.z)]);
        const v4 = (p: Any) => new Float64Array([Number(p.x), Number(p.y), Number(p.z), 0]);
        call(
          sections,
          'loadSectionPlanesFromParameters',
          planes.map((p) => ({ center: v3(p.center), normal: v4(p.normal), tangent: v4(p.tangent) })),
          documentController().elementConnection,
          viewer,
        );
      }
    };
    const m = view.viewMatrix;
    const camera = {
      eye: m.slice(12, 15),
      direction: m.slice(8, 11).map((n) => -n),
      up: m.slice(4, 7),
      perspective: view.isPerspective === true,
      height: view.isPerspective === true ? 0 : view.cameraViewport![0]! - view.cameraViewport![1]!,
    };
    await turnView(start, shows(viewer, camera), `Onshape did not turn the view to ${args.name}. It may still be loading the model: try again.`);
  }

  // The render modes Onshape's view menu offers, by plain names. Its mode 5 is not one of them.
  const modes: Record<string, number> = {
    shaded: 0,
    shadedWithoutEdges: 1,
    shadedWithHiddenEdges: 2,
    hiddenEdgesRemoved: 3,
    hiddenEdgesVisible: 4,
    translucent: 6,
  };
  const modeName = (n: number) => Object.keys(modes).find((name) => modes[name] === n) ?? 'analysis';
  function setRenderMode(args: Any): unknown {
    const mode = args.mode;
    if (typeof mode !== 'string' || !Object.hasOwn(modes, mode)) throw new RangeError(`mode is one of ${Object.keys(modes).join(', ')}.`);
    call(use('renderModes'), 'updateRenderingMode', modes[mode]);
    // Onshape keeps its mode while an analysis needs it, and says why in a notice of its own.
    const now = (use('viewCamera') as Viewer).getRenderingMode();
    if (now !== modes[mode])
      throw fail('rejected', `Onshape kept the view ${modeName(now)}, as it does while an analysis such as interference detection is on.`);
    return mode;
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
      return {
        center: new Float64Array(vectorOf(point, `Plane ${i + 1}'s point`).map((v) => v / 1000)),
        normal: new Float64Array([...n, 0]),
        tangent: new Float64Array([...tangent, 0]),
      };
    });
    const viewer = use('viewCamera') as Viewer;
    call(sections, 'removeSectionPlanes');
    if (planes.length > 0) call(sections, 'loadSectionPlanesFromParameters', planes, documentController().elementConnection, viewer);
    viewer.requestDraw();
    return sectionNow();
  }

  // An item a package names: an id, or a part's name, in a Part Studio; in an Assembly an instance's
  // id or name, or its path from the top, { path }, or a face or edge of an instance by the
  // instance's id or name at the top, { instance, id }, or its path, { path, id }, as a picked
  // Item has it. The answer names each by id, the way it was named.
  type Item = string | { instance: string; id: string } | { path: string[]; id?: string };
  const named = (text: unknown) => typeof text === 'string' && text !== '';
  const items = (given: unknown): Item[] => {
    if (!Array.isArray(given)) throw new RangeError('Give the items as a list, such as ["JHD"].');
    return given.map((item: unknown) => {
      if (named(item)) return itemId(item as string);
      const { instance, path, id } = (item ?? {}) as { instance?: unknown; path?: unknown; id?: unknown };
      if (named(id) && path === undefined && named(instance))
        return { instance: place() === 'assembly' ? itemId(instance as string) : (instance as string), id: id as string };
      if ((named(id) || id === undefined) && instance === undefined && Array.isArray(path) && path.length > 0 && path.every(named))
        return { path: path as string[], ...(id === undefined ? {} : { id: id as string }) };
      throw new RangeError(
        'Each item is an id, such as "JHD", or in an Assembly an instance as { path }, or a face or edge of one as { instance, id }, { path, id } or an Item the selection gives.',
      );
    });
  };
  // A highlight is its items with one look, or a list of groups, each { items, color?, outline? }.
  const isGroup = (given: unknown) => typeof given === 'object' && given !== null && 'items' in given;
  function highlightGroups(args: Any): Highlighted[] {
    const grouped = Array.isArray(args.items) && args.items.some(isGroup);
    if (grouped && (args.outline !== undefined || args.color !== undefined))
      throw new RangeError('Give outline and color in each group, not beside the list of groups.');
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
  const nameOf = (item: Item) => (typeof item === 'string' ? item : `${item.id === undefined ? '' : `${item.id} of `}${pathOf(item).join(' > ')}`);
  // Onshape's selection for an item, made the way its own lists make one.
  function selectionOf(item: Item, kit: Highlights): Selection {
    let made: Selection | null;
    if (place() === 'assembly') {
      const occurrences = use('occurrencePaths') as { getOccurrenceFromPathString(path: string): unknown };
      const occurrence = occurrences.getOccurrenceFromPathString(typeof item === 'string' ? item : pathOf(item).join('.'));
      made =
        typeof item === 'string' || item.id === undefined
          ? kit.selections.createSelectionForOccurrence(occurrence)
          : kit.selections.createSelectionFromDeterministicId(item.id, occurrence);
    } else {
      if (typeof item !== 'string') throw new RangeError('In a Part Studio, name an item by its id alone, such as "JHD".');
      made = kit.selections.createSelectionFromDeterministicId(item);
    }
    if (!made) throw new NotShown(`Onshape shows nothing with the id ${nameOf(item)} in this tab.`);
    return made;
  }

  // Packages' highlights with no color are one list of cadflow's own, drawn as Onshape's comment
  // highlight. Onshape clears a highlight kind all at once, so packages share one list per kind and
  // each change is made entry by entry. A color needs a kind of its own: cadflow lends it one of
  // Onshape's kinds that shows only in rare tools, under the person's selection, and recolors that
  // kind in this page until no package uses the color.
  const commentKind = 'COMMENT';
  const spareKinds = ['NO_CONNECTION_EDGES', 'FILTERED_ENTITIES', 'OPERATION_PERSISTENT', 'PROFILE_INSPECTOR', 'PROFILE_INSPECTOR_FOCUS'];
  const listNameOf = (kind: string) => (kind === commentKind ? 'cadflow-highlight' : `cadflow-highlight-${kind.toLowerCase()}`);
  type Highlighted = { items: Item[]; outline: boolean; color: string | null };
  // By caller: each call replaces its caller's whole highlight, every color of it.
  const highlighted = new Map<string, Highlighted[]>();
  // The kinds cadflow draws in now: each with its list and the color lent to it, null for the comment's own.
  const drawn = new Map<string, { list: List; color: string | null }>();
  // Onshape's own lists of a kind cadflow draws in, whose reset clears cadflow's entries too.
  let watchedResets = new WeakSet<List>();
  // The tab the effects were shown in: another tab's ids mean other things.
  let shownIn: unknown = null;

  // The kind each color in `wanted` takes: the one it has, or a free one. Throws when there are not enough.
  // Onshape's own lists of a kind, which a lent kind's color would show on too.
  const onshapeNamed = (kit: Highlights, kind: string) =>
    [...kit.manager.selectionListNameToListAndHighlightType]
      .filter(([name, entry]) => !name.startsWith('cadflow') && entry.highlightType === kind && entry.selectionList)
      .map(([name, entry]) => [name, entry.selectionList!] as const);
  const onshapeLists = (kit: Highlights, kind: string) => onshapeNamed(kit, kind).map(([, list]) => list);

  // A free kind Onshape shows nothing in is lent first, so its tool's own items keep their color.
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
      if (!free)
        throw fail(
          'busy',
          `A tab shows highlights in at most ${spareKinds.length} colors at once, besides the comment blue. Use a color already showing, or clear a highlight first.`,
        );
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

  // How see-through a lent kind was, which Onshape's restore of its color leaves as cadflow set it.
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
      reference.updateHighlightColor(
        kind,
        [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255),
      );
      // Every lent color looks as the comment's does: half see-through, with a firmer edge.
      look().color1[3] = 0.5;
      look().colorBorder[3] = 0.8;
    }
    resources.invalidateHighlightTexture();
  }

  // Lets go of a kind when Onshape's view manager cannot be reached: its color still goes back if it can.
  function forget(kind: string): void {
    const entry = drawn.get(kind);
    drawn.delete(kind);
    try {
      if (entry?.color != null) paint(kind, null);
    } catch {
      // Onshape's colors are out of reach too.
    }
  }

  // Takes a kind back from cadflow: its list goes, and a lent kind gets Onshape's color again.
  function giveBack(kit: Highlights, kind: string): void {
    const entry = drawn.get(kind);
    drawn.delete(kind);
    // The color goes back even when Onshape's view manager was made anew and the list went with it.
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
      // Known as lent before it is painted, so a failure from here on still gives the color back.
      // The comment's own blue is never painted, so a highlight with no color needs nothing more.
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
          if (entry && kit.manager.selectionListNameToListAndHighlightType.has(listNameOf(kind)))
            asComment(kit, kind, () => kit.manager.resetSelectionListHighlights(entry.list, listNameOf(kind), kind));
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

  function isolate(owner: string, args: Record<string, unknown>): void {
    const given = items(args.items);
    const { opacity, internal, selectable } = args;
    if (opacity !== undefined && (typeof opacity !== 'number' || !(opacity >= 0 && opacity <= 1)))
      throw new RangeError('opacity is a number from 0, unseen, to 1, as solid as Onshape allows.');
    if (internal !== undefined && typeof internal !== 'boolean') throw new RangeError('internal is true or false.');
    if (selectable !== undefined && typeof selectable !== 'boolean') throw new RangeError('selectable is true or false.');
    const kit = use('isolate') as IsolateKit;
    // The person closed cadflow's isolate, or Onshape ended it: cadflow holds it no longer.
    if (isolating && (!kit.isolate.isInIsolateMode() || kit.isolate.currentIsolateManager.dialog !== isolating.dialog)) letGo(kit.preferences);
    // An empty list ends only the caller's own isolate.
    if (given.length === 0) {
      if (isolating?.owner === owner) endIsolate(kit);
      return;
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
      return paths
        .filter((path) => !only.some((id) => within(path, id) || within(id, path)))
        .flatMap((path) => (call(data, 'getOccurrenceData', call(names, 'getIdForName', path)) as Shown | null) ?? []);
    }
    const parts = (manager.displayedPartStudio as PartStudio | null | undefined)?.bodyComponent;
    if (!parts) throw shapeless();
    for (const id of only) if (!(id in parts.bodyMetaData)) throw missing(id);
    // A composite part is drawn as the bodies in it.
    const kept = new Set(only.flatMap((id) => [id, ...constituentsOf(parts.bodyMetaData[id])]));
    return Object.keys(parts.bodyMetaData)
      .filter((part) => !kept.has(part))
      .flatMap((part) => parts.getBodyOccurrenceData(part, 0) ?? []);
  }

  // What a Part Studio shows beside its parts, its sketches, planes, mate connectors and origin, and an
  // Assembly beside its instances, its origin, mate connectors and mates, each with how the view
  // hides it and shows it again. This is the drawing only: the person's own choice stays.
  function besideParts(kit: PictureKit): { hide(): void; show(): void }[] {
    const manager = (kit.viewer.getModelViewManagers as () => { getManager(): Any | null })().getManager();
    if (place() === 'assembly') {
      const { originGraphics, mateConnectorGraphics, mateIndicatorGraphics } =
        (manager?.assemblies as Record<string, Any> | undefined)?.[String(manager?.displayedElementId)] ?? {};
      const marks = [originGraphics, ...Object.values((mateConnectorGraphics ?? {}) as Any), ...Object.values((mateIndicatorGraphics ?? {}) as Any)];
      return marks
        .filter((mark) => mark != null)
        .flatMap((mark) => {
          if (!has(mark, 'hide', 'show')) throw shapeless();
          return (mark as Any).isHidden ? [] : [{ hide: () => call(mark, 'hide'), show: () => call(mark, 'show') }];
        });
    }
    const studio = manager?.displayedPartStudio;
    return (
      [
        ['sketchComponent', 'hideSketch', 'showSketch'],
        ['planeComponent', 'hideConstructionPlane', 'showConstructionPlane'],
        ['mateConnectorComponent', 'hideMateConnector', 'showMateConnector'],
        // The origin, which would make a part far from it small.
        ['pointBodyComponent', 'hidePointBodies', 'showPointBodies'],
      ] as const
    ).flatMap(([component, hide, show]) => {
      const drawn = (studio as Any | null | undefined)?.[component];
      if (!has(studio, hide, show) || !has(drawn, 'getVisibleFeatureIds')) throw shapeless();
      return (call(drawn, 'getVisibleFeatureIds') as string[]).map((id) => ({ hide: () => call(studio, hide, id), show: () => call(studio, show, id) }));
    });
  }

  // A picture of the view as it draws the model, from a camera of its own and with only some parts
  // or instances, drawn and read in one go with the person's view drawn again after it, so the
  // screen never shows it. Onshape's own print and image of the view draw the same way.
  async function picture(args: Any): Promise<{ format: 'png'; data: string; width: number; height: number }> {
    for (const key of Object.keys(args))
      if (!['camera', 'items', 'fit'].includes(key)) throw new RangeError(`picture takes camera, items and fit, not ${key}.`);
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
    await untilDrawn('view.picture');
    const kit = use('picture') as PictureKit;
    const { viewer, canvas } = kit;
    const hidden = (only ? leftOut(kit, only) : []).map((shown) => ({ shown, was: shown.getVisibility() })).filter(({ was }) => was !== 0);
    const beside = only ? besideParts(kit) : [];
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
      for (const { shown } of hidden) shown.setVisibility(0);
      for (const each of beside) each.hide();
      if (fit) {
        const target = kit.fitter.getZoomFitTargetCamera(shot.getFrame(), viewer.getFitBounds(shot.getFrame()), true);
        if (target) shot.copyFrom(target);
      }
      viewer.draw(undefined, { camera: shot, forPrint: true });
      png = canvas.toDataURL('image/png');
    } finally {
      for (const { shown, was } of hidden) shown.setVisibility(was);
      for (const each of beside) each.show();
      cube?.show();
      viewer.draw();
    }
    return { format: 'png', data: png.slice(png.indexOf(',') + 1), width: canvas.width, height: canvas.height };
  }

  // Effects belong to the tab they were shown in, and end when another shows.
  function sameTab(): void {
    const element = tabNow();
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

  // The effects of every caller, or of the one named.
  function endEffects(owner: string): void {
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
  }

  // `tab`: the function shows something on the tab on screen, and waits for an item not shown yet.
  type Fn = CallFlags & { needs: string[]; tab?: true; run: (args: Any, owner: string) => unknown };
  const own: Record<string, Fn> = {
    'view.highlight': {
      owner: 'effect',
      needs: ['highlights'],
      tab: true,
      run: (args, owner) => {
        const groups = highlightGroups(args);
        const kit = use('highlights') as Highlights;
        if (groups.some((group) => group.color !== null)) use('highlightColors');
        // Every item is checked, and the colors counted, before anything changes.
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
          // What the failed draw changed, such as a kind it recolored, goes back to what is held.
          try {
            drawHighlights(kit);
          } catch {
            // The next call draws again.
          }
          throw error;
        }
      },
    },
    'view.isolate': { owner: 'effect', needs: ['isolate', 'highlights'], tab: true, run: (args, owner) => isolate(owner, args) },
    'view.camera': { needs: ['viewCamera'], run: cameraNow },
    'view.setCamera': { needs: ['viewCamera', ...drawnNeeds], run: setCamera },
    'view.namedViews': { needs: ['viewCamera', 'namedViews'], run: async () => Object.keys(await namedViews()) },
    'view.showNamedView': { needs: ['viewCamera', 'namedViews', 'sections', ...drawnNeeds], run: showNamedView },
    'view.renderMode': { needs: ['viewCamera', 'renderModes'], run: () => modeName((use('viewCamera') as Viewer).getRenderingMode()) },
    'view.setRenderMode': { needs: ['viewCamera', 'renderModes'], run: setRenderMode },
    'view.section': { needs: ['viewCamera', 'sections'], run: sectionNow },
    'view.setSection': { needs: ['viewCamera', 'sections'], run: setSection },
    'view.picture': { needs: ['viewCamera', 'picture', ...drawnNeeds], run: picture },
  };

  // A function that shows something on the tab on screen looks again for an item not shown yet, once
  // the view shows the model as it is. A caller's calls made meanwhile wait their turn, so they land
  // in the order they were made. An end of effects never waits: a caller's calls made before it
  // refuse once they come to their turn, and a call for the tab gone refuses as it looks again.
  const pending = new Map<string, Promise<unknown>>();
  const queue = (owner: string, run: Promise<unknown>) => {
    pending.set(owner, run);
    const done = () => {
      if (pending.get(owner) === run) pending.delete(owner);
    };
    run.then(done, done);
    return run;
  };
  // How many times each caller's effects have ended.
  const ends = new Map<string, number>();
  world.endsEffects((owner) => {
    ends.set(owner, (ends.get(owner) ?? 0) + 1);
    sameTab();
    return endEffects(owner);
  });
  const onTab = (name: string, fn: Fn) => (given: Any) => {
    const owner = typeof given.owner === 'string' ? given.owner : '';
    const attempt = () => {
      sameTab();
      return fn.run(given, owner);
    };
    const tab = tabNow();
    const ended = ends.get(owner);
    // A call made for one tab never lands in another, nor after its caller's effects end.
    const here = () => {
      if (tabNow() !== tab) throw fail('wrong-place', `The tab on screen changed before Onshape showed the items, so ${name} showed nothing.`);
      if (ends.get(owner) !== ended) throw fail('wrong-place', `Its effects ended before Onshape showed the items, so ${name} showed nothing.`);
    };
    // An item the view has not drawn yet, such as a part a change just made, shows once it has.
    const later = async (): Promise<unknown> => {
      here();
      try {
        return attempt();
      } catch (error) {
        if (!(error instanceof NotShown)) throw error;
      }
      await untilDrawn(name, owner);
      here();
      return attempt();
    };
    const before = pending.get(owner);
    if (before) return queue(owner, before.catch(() => undefined).then(later));
    try {
      return attempt();
    } catch (error) {
      if (error instanceof NotShown) return queue(owner, later());
      throw error;
    }
  };
  const places: Place[] = ['partStudio', 'assembly'];
  const functions: Record<string, ToolkitFunction> = Object.fromEntries(
    Object.entries(own).map(([name, { tab, run, ...rest }]) => [
      name,
      {
        ...rest,
        places,
        run: tab ? onTab(name, { ...rest, run }) : (given: Any) => run(given, typeof given.owner === 'string' ? given.owner : ''),
      },
    ]),
  );
  world.add({ pieces, functions });
}
