// The 3D view beyond turning and fitting it: the camera, named views, the render mode, section
// planes, the graphics settings and a part's look. The toolkit's code for them, so it names
// Onshape's internals. docs/internals/02_onshape.md says what it relies on.
//
// Like `onshapePage`, `onshapeView` runs in the page's own world, copied there as text: it must use
// nothing from outside its own body. It is a function of its own so that a piece only it needs
// turns off only these functions. Nothing here changes the model or the person's own settings.

import type { OnshapePage, ToolkitAnswer, ToolkitCheck } from './onshape-page.ts';

export interface OnshapeView {
  /** Looks for every piece the view's functions need in the place on screen, as `OnshapePage.selfTest` does. */
  selfTest(commit?: boolean): ToolkitCheck[];
  /**
   * Runs one of `viewFunctions`, or `view.release`, which takes back everything the caller `by`
   * holds. Any other name answers `unknown-function`. Never throws.
   */
  call(name: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
}

/** The functions `onshapeView` runs. Those that hold something take `by`, the caller, from the page runtime. */
export const viewFunctions = [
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
    getModelViewManagers(): { getManager(): { getDisplayedPartStudio(): PartStudio | null } | null };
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
  type Constants = { constants: Record<string, unknown>; editConstant(key: string, value: unknown): void };
  const any = root as Any;
  class Missing extends Error {}
  class Failure extends Error {}
  const fail = (code: string, message: string) => Object.assign(new Failure(message), { code });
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

  const pieces: Record<string, { places: Place[]; find: () => unknown }> = {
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

  // A camera as a named view holds it: its frame, column by column, the right, up and back
  // directions and the eye, and the view's extent for an orthographic view.
  async function setCamera(args: Any): Promise<unknown> {
    const given = args.camera;
    if (typeof given !== 'object' || given === null || Array.isArray(given)) throw new RangeError('Give setCamera a camera, such as { eye: [100, -100, 100], direction: [-1, 1, -1], up: [0, 0, 1] }.');
    const camera = given as Any;
    for (const key of Object.keys(camera)) if (!['eye', 'direction', 'up', 'perspective', 'height'].includes(key)) throw new RangeError(`A camera has eye, direction, up, perspective and height, not ${key}.`);
    const eye = vectorOf(camera.eye, 'eye').map((n) => n / 1000) as Vector;
    const direction = unit(vectorOf(camera.direction, 'direction'), 'direction');
    let up = unit(vectorOf(camera.up, 'up'), 'up');
    // The up the view shows is the one square to where it looks.
    up = unit(up.map((n, i) => n - dot(up, direction) * direction[i]!) as Vector, 'up, square to direction,');
    if (camera.perspective !== undefined && typeof camera.perspective !== 'boolean') throw new RangeError('perspective is true or false.');
    if (camera.height !== undefined && camera.height !== null && !(typeof camera.height === 'number' && Number.isFinite(camera.height) && camera.height > 0)) throw new RangeError('height is the millimetres the view shows top to bottom, more than 0.');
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
    if (typeof args.by !== 'string') throw new RangeError('The caller was not given.');
    return args.by;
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
  const lookKey = (element: unknown, part: string) => `${String(element)}/${part}`;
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
  // Puts every held look on the Part Studio on screen, and back to Onshape's what is no longer held.
  function applyLooks(): void {
    let studio: PartStudio;
    try {
      studio = use('partLooks') as PartStudio;
    } catch {
      return;
    }
    const element = documentModel().getActiveElement()?.get('elementId');
    const wanted = new Map<string, Look>();
    for (const holds of held.values()) for (const key of holds.looks.keys()) wanted.set(key, Object.fromEntries(latest((h) => h.looks.get(key) ?? new Map())) as Look);
    let changed = false;
    for (const key of new Set([...wanted.keys(), ...before.keys()])) {
      const [onTab, part] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];
      if (onTab !== String(element)) continue;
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
    watch(wanted.size > 0 || before.size > 0);
  }
  function watch(on: boolean): void {
    const viewer = on ? (use('viewCamera') as Viewer) : null;
    if (watching && watching.viewer !== viewer) {
      watching.viewer.getEventDispatcher().off('VIEW_WILL_DRAW', watching.fn);
      watching = null;
    }
    if (viewer && !watching) {
      // A callback inside Onshape's drawing: one that throws turns looks off for this tab.
      const fn = () => {
        try {
          applyLooks();
        } catch {
          off.set('partLooks', 'Putting a part look back failed.');
          watch(false);
        }
      };
      viewer.getEventDispatcher().on('VIEW_WILL_DRAW', fn);
      watching = { viewer, fn };
    }
  }
  function setPartLook(args: Any): unknown {
    const by = byOf(args);
    const here = place();
    if (here !== 'partStudio' && here !== 'unknown') throw fail('wrong-place', 'view.setPartLook works only in a Part Studio.');
    if (typeof args.part !== 'string') throw new RangeError("Give setPartLook a part's id, as partStudio.parts() lists it.");
    const studio = use('partLooks') as PartStudio;
    const element = documentModel().getActiveElement()?.get('elementId');
    const key = lookKey(element, args.part);
    const look = args.look;
    if (look === null) held.get(by)?.looks.delete(key);
    else {
      if (typeof look !== 'object' || Array.isArray(look) || Object.keys(look as Any).length === 0) throw new RangeError('Give setPartLook a look with at least one of color, opacity and hidden, or null to take yours back.');
      const { color, opacity, hidden, ...rest } = look as Any;
      if (Object.keys(rest).length > 0) throw new RangeError(`A look has color, opacity and hidden, not ${Object.keys(rest).join(', ')}.`);
      if (color !== undefined && !(typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color))) throw new RangeError('color is #rrggbb, such as #ff0000.');
      if (opacity !== undefined && !(typeof opacity === 'number' && opacity >= 0 && opacity <= 1)) throw new RangeError('opacity is a number from 0, clear, to 1, solid.');
      if (hidden !== undefined && typeof hidden !== 'boolean') throw new RangeError('hidden is true or false.');
      if (!drawnNow(studio, args.part)) throw fail('not-found', `The Part Studio on screen has no part ${args.part} to show. partStudio.parts() lists its parts.`);
      const fields = Object.entries({ color, opacity, hidden }).filter(([, value]) => value !== undefined);
      if (fields.length === 0) throw new RangeError('Give setPartLook a look with at least one of color, opacity and hidden, or null to take yours back.');
      holding(by).looks.set(key, new Map(fields.map(([field, value]) => [field, { value, at: ++setAt }])));
    }
    applyLooks();
    return {};
  }

  function release(args: Any): unknown {
    const by = byOf(args);
    if (!held.delete(by)) return {};
    for (const step of [applyGraphics, applyLooks]) {
      try {
        step();
      } catch {
        // A piece never found leaves nothing of cadflow's to put back.
      }
    }
    return {};
  }

  const viewPlaces: Place[] = ['partStudio', 'assembly'];
  const functions: Record<string, { needs: string[]; run: (args: Any) => unknown }> = {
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
    'view.setPartLook': { needs: ['viewCamera', 'partLooks'], run: setPartLook },
  };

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
      const given = typeof args === 'object' && args !== null ? (args as Any) : {};
      if (name === 'view.release') {
        try {
          return { value: release(given) };
        } catch (error) {
          return { error: { code: 'invalid-args', message: error instanceof Error ? error.message : String(error) } };
        }
      }
      const fn = Object.hasOwn(functions, name) ? functions[name]! : null;
      if (!fn) return { error: { code: 'unknown-function', message: `The toolkit has no function named ${name}.` } };
      const here = place();
      if (here !== 'unknown' && !viewPlaces.includes(here)) return { error: { code: 'wrong-place', message: `${name} works only in a Part Studio or an Assembly.` } };
      const missing = fn.needs.find((piece) => off.has(piece) || options.fail.includes(piece));
      if (missing) return { error: { code: 'not-available', message: `${name} is off: Onshape's page has changed and cadflow could not find the ${missing}. Onshape itself is fine.` } };
      const failure = (error: unknown): ToolkitAnswer => {
        if (error instanceof Failure) return { error: { code: (error as Failure & { code: string }).code, message: error.message } };
        if (error instanceof RangeError) return { error: { code: 'invalid-args', message: error.message } };
        if (error instanceof Missing) return { error: { code: 'not-available', message: `${name} is off: cadflow could not find the ${lastMissing}. ${error.message} Onshape itself is fine.` } };
        return { error: { code: 'failed', message: `Onshape refused ${name}: ${error instanceof Error ? error.message : String(error)}` } };
      };
      try {
        const value = fn.run(given);
        return value instanceof Promise ? value.then((settled: unknown) => ({ value: settled }), failure) : { value };
      } catch (error) {
        return failure(error);
      }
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
    call: (name, args) => (viewFunctions.includes(name) || name === 'view.release' ? view.call(name, args) : page.call(name, args)),
  };
}
