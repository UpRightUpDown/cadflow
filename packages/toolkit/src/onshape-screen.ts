// The screen inside an Onshape tab: where the 3D view is, how points in the
// model fall on it, Onshape's theme, what an item under the pointer is, and Onshape's own toolbar
// and right-click menu. apps/docs/src/content/docs/contribute/internals/onshape/view-and-screen.mdoc says what it relies on.
//
// It runs in the page's own world, as onshape-base.ts says.

import { call, has, Missing, shapeless, type Any, type PageWorld, type Piece, type Place, type ToolkitAnswer, type ToolkitFunction } from './onshape-base.ts';
import type { DialogEvent, Dialogs } from './onshape-dialogs.ts';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** One entry a package adds to Onshape's toolbar or right-click menu. */
interface UiEntry {
  command: string;
  title: string;
  /** A Lucide icon as SVG markup, or empty. */
  svg: string;
}

export interface OnshapeScreen {
  /** The 3D view's rectangle and the document's, in the page's CSS pixels, each null when not found. */
  rects(): { view: Rect | null; document: Rect | null };
  theme(): 'light' | 'dark';
  /**
   * Calls `fn` right after each frame the 3D view draws (`frame`), or when Onshape's theme changes
   * (`theme`), until the answer is called; null when the piece is off. A frame's `fn` runs inside
   * Onshape's drawing, so labels move in the same frame; it is caught, and must be quick.
   */
  watch(kind: 'frame' | 'theme', fn: () => void): (() => void) | null;
  /** Where points in the model, in millimeters, fall on the page in CSS pixels; null for a point behind the camera or when the camera is off. */
  project(points: number[][]): ({ x: number; y: number } | null)[];
  /** Onshape's id of what is under the pointer now, read at once, or null. */
  hovered(): string | null;
  /** What the item with Onshape's id under the pointer is, or null for an item that is not a face, edge or vertex of a part. Never throws. */
  geometry(id: string): ToolkitAnswer | Promise<ToolkitAnswer>;
  /** The point in the model under a point of the page, in millimeters, or null over empty space. Never throws. */
  pointAt(x: number, y: number): ToolkitAnswer;
  /** Gives the document's right edge `width` CSS pixels for cadflow's column, or all of it back with 0. */
  makeRoom(width: number): void;
  /** Puts `owner`'s entries in a section of Onshape's toolbar, replacing what it had; none takes the section away. */
  toolbar(owner: string, entries: UiEntry[], run: (command: string) => void): void;
  /** Adds `owner`'s entries to the 3D view's right-click menu each time it opens; none takes them away. */
  menu(owner: string, entries: UiEntry[], run: (command: string) => void): void;
  /**
   * Puts `owner`'s stylesheet in the page, in place of its last; empty text takes it away. Its
   * checked names are put as Onshape's page names them; while Onshape's dialogs are not as cadflow
   * expects, a sheet that uses one stays out. An unknown name is an error.
   */
  css(owner: string, text: string): ToolkitAnswer;
  /** Tells each feature dialog once it has the shape cadflow relies on, and as it goes; null while the dialogs are off. */
  dialogs(fn: (event: DialogEvent) => void): (() => void) | null;
  /** The feature dialog open now, as `dialogs` told it, or null. */
  dialog(): Extract<DialogEvent, { type: 'opened' }> | null;
  /** Moves cadflow's host element into a dialog `dialogs` told, after the row `after` or its last row; false when the dialog has gone. */
  dialogPlace(dialog: string, id: string, after: string | null): boolean;
  /** The host `dialogPlace` moved is gone: it is not put back. */
  dialogForget(id: string): void;
  /**
   * Puts cadflow's layer for packages' interfaces last in the stacking context Onshape draws the
   * document in, with no z-index, so it covers what Onshape leaves at that context's base, the model
   * among it, and nothing Onshape raises: dialogs, menus and popups stay over it. On a page with no
   * document it stays where it is.
   */
  layer(): void;
}

export function screenKit(world: PageWorld, dialogs: Dialogs): OnshapeScreen {
  const { root: any, use } = world;
  // The few parts of the page's DOM this uses, typed here: the toolkit is checked without the DOM library.
  interface El {
    getBoundingClientRect(): Rect;
    querySelector(selector: string): El | null;
    querySelectorAll(selector: string): Iterable<El>;
    parentElement: El | null;
    append(...nodes: El[]): void;
    remove(): void;
    isConnected?: boolean;
    getAttribute(name: string): string | null;
    setAttribute(name: string, value: string): void;
    addEventListener(type: string, fn: (event: { key?: string; preventDefault(): void; stopPropagation(): void }) => void): void;
    className: string;
    title: string;
    innerHTML: string;
    textContent: string | null;
    style: Record<string, string>;
    dataset: Record<string, string | undefined>;
  }
  type Observer = { observe(target: El, options: object): void; disconnect(): void };
  const doc = any.document as unknown as { querySelector(s: string): El | null; querySelectorAll(s: string): Iterable<El>; createElement(tag: string): El; documentElement: El; head: El | null; body: El | null };
  const Observer = any.MutationObserver as unknown as new (fn: () => void) => Observer;
  const element = (selector: string) => () => {
    const found = doc.querySelector(selector);
    if (!found) throw new Missing('Not found.');
    return found;
  };
  const rectOf = (target: El | null): Rect | null => {
    if (!target) return null;
    const r = target.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
  };
  const selectionList = (getter: string) => {
    const manager = (any.btTs as Any | undefined)?.selectionMgr as Any | undefined;
    const list = has(manager, getter) ? (call(manager, getter) as { models?: unknown }) : null;
    if (!Array.isArray(list?.models)) throw new Missing('Not found.');
    return list as { models: Record<string, unknown>[] };
  };
  const viewer = () => {
    const viewers = ((any.btTs as Any | undefined)?.graphics as Any | undefined)?.viewer as Any | undefined;
    const found = typeof viewers?.getActiveViewer === 'function' ? (viewers.getActiveViewer as () => unknown)() : undefined;
    if (found == null || typeof found !== 'object') throw new Missing('Not found.');
    return found as Any;
  };

  const computed = (element: El) => (any.getComputedStyle as (element: El) => Record<string, string | undefined>)(element);
  // The nearest ancestor that CSS draws as a stacking context of its own, or the page's root.
  // Everything inside one stacks against the rest of the page as one, whatever its own z-index.
  function stackingContext(element: El): El {
    for (let at = element.parentElement; at && at !== doc.documentElement; at = at.parentElement) {
      const style = computed(at);
      const parent = at.parentElement ? computed(at.parentElement).display ?? '' : '';
      const positioned = style.position !== 'static' || /flex|grid/.test(parent);
      if (
        style.position === 'fixed' ||
        style.position === 'sticky' ||
        (positioned && (style.zIndex ?? 'auto') !== 'auto') ||
        Number(style.opacity ?? 1) < 1 ||
        (style.mixBlendMode ?? 'normal') !== 'normal' ||
        style.isolation === 'isolate' ||
        ['transform', 'scale', 'rotate', 'translate', 'filter', 'backdropFilter', 'perspective', 'clipPath', 'maskImage', 'maskBorderSource'].some((name) => (style[name] ?? 'none') !== 'none') ||
        /layout|paint|strict|content/.test(style.contain ?? '') ||
        /size/.test(style.containerType ?? '') ||
        /transform|opacity|filter|perspective|clip-path|mask|isolation|mix-blend-mode|contain/.test(style.willChange ?? '')
      ) {
        return at;
      }
    }
    return doc.documentElement;
  }
  // cadflow's layer, which page-dom.ts makes, and the stacking context it went in for which area.
  let layerElement: El | null = null;
  let layerIn: { area: El; context: El } | null = null;

  // Each piece is one thing found in Onshape's page, with the shape it must have.
  const pieces: Record<string, Piece> = {
    // The 3D view's canvas, and the area the document takes, which gives up room for cadflow's column.
    view: { places: ['partStudio', 'assembly'], find: element('canvas#canvas') },
    documentArea: { places: ['onshape', 'partStudio', 'assembly'], find: element('.document-and-user-splitter-container > .document-content-container') },
    // The viewer's camera, which says where a point in the model falls on the canvas.
    camera: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const found = viewer();
        const camera = has(found, 'getCamera', 'getEffectiveDevicePixelRatio') ? call(found, 'getCamera') : null;
        if (!has(camera, 'projectWorldPointToCanvas')) throw shapeless();
        return { viewer: found, camera };
      },
    },
    frames: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const found = viewer();
        const dispatcher = has(found, 'getEventDispatcher') ? call(found, 'getEventDispatcher') : null;
        if (!has(dispatcher, 'on', 'off')) throw shapeless();
        return dispatcher;
      },
    },
    // What the view drew at a pixel, and the camera that turns it into a point in the model.
    pointDepth: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const found = viewer();
        const camera = has(found, 'findDepthsInRect', 'getCamera') ? call(found, 'getCamera') : null;
        if (!has(camera, 'canvasToWorld')) throw shapeless();
        return { viewer: found, camera };
      },
    },
    // Onshape's lists of what is under the pointer and what is selected, whose entries carry each item's geometry.
    hover: { places: ['partStudio', 'assembly'], find: () => selectionList('getPreselectionList') },
    selected: { places: ['partStudio', 'assembly'], find: () => selectionList('getSelectionList') },
    // Onshape's selection manager, which makes a selection from an id as a click does.
    selecting: {
      places: ['partStudio'],
      find: () => {
        const manager = (any.btTs as Any | undefined)?.selectionMgr;
        if (!has(manager, 'createSelectionFromDeterministicId', 'addSelectionsToSelectionList', 'clearSelection')) throw new Missing('Not found.');
        return manager;
      },
    },
    // Onshape says its theme on the page's body.
    theme: {
      places: ['onshape', 'partStudio', 'assembly'],
      find: () => {
        const body = doc.body;
        if (!body || body.dataset.osTheme === undefined) throw new Missing('Not found.');
        return body;
      },
    },
    // The row of toolbar items, each a separator and a set of tools: the row that holds most of
    // them, since undo and redo sit apart in a row of their own.
    toolbarRow: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const count = new Map<El, number>();
        for (const item of doc.querySelectorAll('.custom-toolbar .toolbar-item')) {
          if (item.parentElement && item.getAttribute(toolMark) === null) count.set(item.parentElement, (count.get(item.parentElement) ?? 0) + 1);
        }
        const row = [...count].toSorted((a, b) => b[1] - a[1])[0]?.[0];
        if (!row) throw new Missing('Not found.');
        return row;
      },
    },
  };

  function safely<T>(fn: () => T, otherwise: T): T {
    try {
      return fn();
    } catch {
      return otherwise;
    }
  }
  const unavailable = (what: string, error: unknown) => {
    const why = error instanceof Missing ? `${error.piece ? `cadflow could not find the ${error.piece}. ` : ''}${error.message}` : 'Onshape refused.';
    return { error: { code: 'not-available', message: `${what} is off: ${why} Onshape itself is fine.` } };
  };
  // Three numbers from where Onshape keeps them, a plain or a typed array; points are in meters.
  const three = (values: unknown, from: number): number[] | undefined => {
    const found = (values != null && typeof (values as ArrayLike<unknown>).length === 'number' ? Array.from(values as ArrayLike<unknown>) : []).slice(from, from + 3).map(Number);
    return found.length === 3 && found.every(Number.isFinite) ? found : undefined;
  };
  // Onshape keeps many points as 32-bit numbers, so 40 mm reads 39.999999: rounded to a tenth of a
  // micrometer, as the page's reader rounds.
  const toMillimeters = (meters: number) => Math.round(meters * 1e7) / 1e4 || 0;
  const millimeters = (values: unknown, from: number) => three(values, from)?.map(toMillimeters);
  // A point in millimeters, or a direction, moved by a transform; none when the transform is unknown.
  const placed = (m: number[] | null, p: number[] | undefined) => (p && m ? [0, 1, 2].map((i) => toMillimeters((m[i]! * p[0]! + m[4 + i]! * p[1]! + m[8 + i]! * p[2]!) / 1000 + m[12 + i]!)) : undefined);
  const turned = (m: number[] | null, d: number[] | undefined) => (d && m ? [0, 1, 2].map((i) => m[i]! * d[0]! + m[4 + i]! * d[1]! + m[8 + i]! * d[2]! || 0) : undefined);

  // What an entry of a selection list is. Onshape's `type` says what kind of selection it is: 0 a
  // face, edge or vertex, 1 a feature, 2 a part, 3 an instance, 7 a mate, 8 a mate connector, 9 a
  // point on an edge, 13 a folder. An instance's id is its path from the top of the Assembly.
  function read(entry: Record<string, unknown>): Record<string, unknown> {
    const raw = entry.selectionId as unknown;
    const rawPath = (raw as { path?: unknown } | null)?.path;
    const id = String(Array.isArray(rawPath) ? rawPath.at(-1) : raw);
    const occurrence = (entry.occurrence as { path?: unknown } | null)?.path;
    const path = Array.isArray(occurrence) ? occurrence.map(String) : [];
    // In an Assembly the geometry is the Part Studio's, and the instance's transform (column-major,
    // in meters) puts it where the instance is. One that cannot be read leaves positions out.
    const m = path.length === 0 ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] : safely(() => {
      const data = call(call(viewer(), 'getOccurrenceDataManager'), 'getOccurrenceData', (entry.sourcePick as { occurrenceId?: unknown } | undefined)?.occurrenceId) as { transform?: ArrayLike<number> } | null;
      const values = data?.transform ? Array.from(data.transform) : [];
      return values.length === 16 && values.every(Number.isFinite) ? values : null;
    }, null);
    const meta = entry.entityMetaData as { bodyId?: unknown; bodyMetaData?: unknown; featureIds?: unknown[]; geometries?: Record<string, unknown>[]; meshIncrement?: unknown } | undefined;
    const geometry = Array.isArray(meta?.geometries) ? meta.geometries[0] : undefined;
    switch (entry.type) {
      case 0:
        return { ...shape(id, geometry, meta?.meshIncrement, m), ...(meta?.bodyMetaData ? { part: String(meta.bodyId) } : {}), ...(typeof meta?.featureIds?.[0] === 'string' ? { feature: meta.featureIds[0] } : {}), ...(path.length > 0 ? { path } : {}) };
      case 9: {
        const point = placed(m, millimeters(geometry?.point, 0));
        return { kind: 'point', id, ...(point ? { point } : {}), ...(path.length > 0 ? { path } : {}) };
      }
      case 2:
        return { kind: 'part', id, name: String(entry.name ?? '') };
      // A pattern, mirror or replicate is an instance Onshape makes from others.
      case 3:
        return ((entry.occurrenceTypes as number) & 4) === 4 ? { kind: 'pattern', id, name: String(entry.name ?? '') } : { kind: 'instance', id, name: String(entry.name ?? ''), path };
      case 1:
      case 7:
      case 8:
        return { kind: 'feature', id, type: String(entry.featureType ?? (entry.type === 8 ? 'mateConnector' : '')) };
      case 13:
        return { kind: 'folder', id };
      default:
        return { kind: 'other', id };
    }
  }
  // A face, edge or vertex by its geometry. withScreen answers one on a part as the page's reader
  // does; a plane or a sketch, which that reader does not have, is answered as read here, and the
  // pointer needs a flat face's place at once. On an instance whose transform cannot be read,
  // positions and directions are left out: they would be the part's own.
  function shape(id: string, geometry: Record<string, unknown> | undefined, mesh: unknown, m: number[] | null): Record<string, unknown> {
    if (typeof geometry?.surfaceType === 'number') {
      const surface = (['plane', 'cylinder', 'cone', 'sphere', 'torus'] as const)[geometry.surfaceType] ?? 'other';
      if (surface !== 'plane') return { kind: 'face', id, surface };
      const values = geometry.surfaceParameters;
      const direction = three(values, 3);
      const normal = turned(m, direction && geometry.flipComputedNormals === true ? direction.map((n) => -n || 0) : direction);
      const origin = placed(m, millimeters(values, 0));
      return { kind: 'face', id, surface, ...(origin ? { origin } : {}), ...(normal ? { normal } : {}) };
    }
    if (typeof geometry?.edgeType === 'number') return { kind: 'edge', id, curve: geometry.edgeType === 1 ? 'line' : geometry.edgeType === 3 ? 'circle' : 'other' };
    if (geometry && 'point' in geometry) {
      // A vertex's own point is empty: Onshape keeps where it is in the mesh it draws.
      const point = placed(m, millimeters(geometry.point, 0) ?? millimeters(safely(() => call(mesh, 'getPoint', 0), undefined), 0));
      return { kind: 'vertex', id, ...(point ? { point } : {}) };
    }
    return { kind: 'other', id };
  }

  // Where the pointer last was on the page, which Onshape's lists do not keep.
  let pointer: { x: number; y: number } | null = null;
  if (typeof any.addEventListener === 'function') {
    (any.addEventListener as (type: string, fn: (event: { clientX: number; clientY: number }) => void, options: object) => void)('pointermove', (event) => (pointer = { x: event.clientX, y: event.clientY }), { capture: true, passive: true });
  }
  // The point in the model under a point of the page, in millimeters, or null over empty space.
  // Onshape draws its planes see-through in front of the model, so the depth read leaves them out,
  // and a flat face under the pointer, such as a plane's, is met along the line from the eye.
  function pointUnder(x: number, y: number): number[] | null {
    const { viewer: found, camera } = use('pointDepth') as { viewer: Any; camera: Any };
    const canvas = rectOf(use('view') as El);
    const entry = (use('hover') as { models: Record<string, unknown>[] }).models[0];
    // Off the view, as over the feature list, Onshape still keeps what the pointer was over there.
    if (!canvas || !entry || x < canvas.left || y < canvas.top || x >= canvas.left + canvas.width || y >= canvas.top + canvas.height) return null;
    const ratio = safely(() => Number(call(found, 'getEffectiveDevicePixelRatio')) || 1, 1);
    const [px, py] = [(x - canvas.left) * ratio, (y - canvas.top) * ratio];
    const world = (depth: number) => Array.from(call(camera, 'canvasToWorld', [px, py, depth]) as ArrayLike<number>);
    const item = read(entry);
    if (item.surface === 'plane' && item.origin && item.normal) {
      const [near, far] = [world(0), world(1)];
      const [o, n] = [(item.origin as number[]).map((v) => v / 1000), item.normal as number[]];
      const ray = far.map((v, i) => v - near[i]!);
      const along = ray.reduce((sum, v, i) => sum + v * n[i]!, 0);
      if (Math.abs(along) > 1e-12) {
        const t = o.reduce((sum, v, i) => sum + (v - near[i]!) * n[i]!, 0) / along;
        return near.map((v, i) => toMillimeters(v + t * ray[i]!));
      }
    }
    const pass = (found as { depthRetrievalPass?: unknown }).depthRetrievalPass;
    if (has(pass, 'setRetrieveFromPreview')) call(pass, 'setRetrieveFromPreview', false);
    let depths: unknown;
    try {
      depths = call(found, 'findDepthsInRect', px, py, 1, 1, false);
    } finally {
      if (has(pass, 'setRetrieveFromPreview')) call(pass, 'setRetrieveFromPreview', true);
    }
    const hit = Array.isArray(depths) ? (depths[0] as ArrayLike<number> | undefined) : undefined;
    // A depth of 1 is the far end of the view, where nothing was drawn.
    if (!hit || !(Number(hit[2]) < 1)) return null;
    const point = Array.from(call(camera, 'canvasToWorld', hit) as ArrayLike<number>).slice(0, 3);
    return point.length === 3 && point.every(Number.isFinite) ? point.map(toMillimeters) : null;
  }

  // Selects what the ids name, in place of what was selected or added to it, as clicks would. Every
  // id is made a selection first, so an id Onshape does not know changes nothing.
  function select(args: Record<string, unknown>): unknown {
    const { ids, add = false } = args;
    if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && id !== '')) throw new RangeError('ids must be a list of Onshape ids, such as ["JHD"].');
    if (typeof add !== 'boolean') throw new RangeError('add must be true or false.');
    const manager = use('selecting');
    const made = ids.map((id: string) => ({ id, selection: call(manager, 'createSelectionFromDeterministicId', id) }));
    const unknown = made.filter((each) => each.selection == null).map((each) => each.id);
    if (unknown.length > 0) throw new RangeError(`This Part Studio has no face, edge, vertex or part with the id ${unknown.join(', ')}.`);
    if (!add) call(manager, 'clearSelection');
    if (made.length > 0) call(manager, 'addSelectionsToSelectionList', made.map((each) => each.selection));
    return (use('selected') as { models: Record<string, unknown>[] }).models.map(read);
  }

  // What an item on a part is comes from the page's one reader, `partStudio.geometry` or
  // `assembly.geometry`, so it reads the same however it was found. In an Assembly, every item of a
  // part is on an instance. Read as the view draws it now, as the selection and the pointer are, a
  // feature dialog's preview included.
  type Read = { kind?: unknown; id: string; part?: unknown; path?: string[] };
  const onPart = (item: unknown): item is Read => ['face', 'edge', 'vertex'].includes((item as Read | null)?.kind as string) && (item as Read).part !== undefined;
  const described = async (items: unknown[]): Promise<unknown[]> => {
    const mine = items.filter(onPart);
    if (mine.length === 0) return items;
    const read = await (mine[0]!.path
      ? world.call('assembly.drawnGeometry', { items: mine.map(({ id, path }) => ({ id, path })) })
      : world.call('partStudio.drawnGeometry', { ids: mine.map(({ id }) => id) }));
    // When the page's reader is off or behind, or no longer has an item, as when the model changed a
    // moment ago, the item keeps what the screen read: the selection and pick keep working.
    const answers = 'error' in read ? [] : (read.value as unknown[]);
    return items.map((item) => (onPart(item) ? (answers[mine.indexOf(item)] ?? item) : item));
  };

  // The functions a package calls by name.
  const places: Place[] = ['partStudio', 'assembly'];
  const functions: Record<string, ToolkitFunction> = {
    'selection.items': { places, needs: ['selected'], run: () => described((use('selected') as { models: Record<string, unknown>[] }).models.map(read)) },
    'selection.pointer': {
      places,
      needs: ['hover', 'pointDepth', 'view'],
      run: async () => {
        const entry = (use('hover') as { models: Record<string, unknown>[] }).models[0];
        const at = entry && pointer ? pointUnder(pointer.x, pointer.y) : null;
        return { item: entry ? (await described([read(entry)]))[0] : null, at };
      },
    },
    'selection.set': {
      places: ['partStudio'],
      needs: ['selecting', 'selected'],
      run: (args) => {
        const items = select(args);
        return Array.isArray(items) ? described(items) : items;
      },
    },
  };

  // Each package's toolbar section and menu entries, put back whenever Onshape draws again.
  const sections = new Map<string, { entries: UiEntry[]; run: (command: string) => void }>();
  const menus = new Map<string, { entries: UiEntry[]; run: (command: string) => void }>();
  const toolMark = 'data-cadflow-tool';
  const menuMark = 'data-cadflow-menu';
  const styleMark = 'data-cadflow-style';
  // The sheets that use checked names, each with what stops it keeping the dialogs checked.
  const checked = new Map<string, () => void>();
  world.lost((check) => {
    if (check.piece !== 'dialogShape') return;
    for (const [owner, stop] of checked) {
      remove(styleMark, owner);
      stop();
    }
    checked.clear();
  });
  const make = (tag: string, className: string, attributes: Record<string, string> = {}) => {
    const made = doc.createElement(tag);
    made.className = className;
    for (const [name, value] of Object.entries(attributes)) made.setAttribute(name, value);
    return made;
  };
  const clicked = (target: El, go: () => void) => {
    const act = (event: { preventDefault(): void; stopPropagation(): void }) => {
      event.preventDefault();
      event.stopPropagation();
      go();
    };
    target.addEventListener('click', act);
    target.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') act(event);
    });
  };
  // A section as Onshape writes one: a separator, then a set of tools, each with its icon.
  function section(owner: string, entries: UiEntry[], run: (command: string) => void): El {
    const item = make('div', 'toolbar-item os-row', { [toolMark]: owner });
    const tools = make('div', 'os-row os-grow');
    for (const entry of entries) {
      const tool = make('div', 'tool is-activatable is-button', { role: 'button', tabindex: '0', 'aria-label': entry.title });
      tool.title = entry.title;
      const icon = make('div', 'tool-icon');
      icon.innerHTML = entry.svg;
      tool.append(icon);
      clicked(tool, () => run(entry.command));
      // A click leaves the focus where it was, as on Onshape's own tools: while a toolbar entry
      // holds it, Onshape opens no menu for the next right-click on the view.
      tool.addEventListener('mousedown', (event) => event.preventDefault());
      tools.append(tool);
    }
    const set = make('div', 'toolset os-row');
    set.append(tools);
    item.append(make('div', 'toolset-seperator'), set);
    return item;
  }
  // Entries as Onshape writes its own, after a separator, at the end of the menu's top level.
  function entriesFor(owner: string, entries: UiEntry[], run: (command: string) => void): El[] {
    const made = [make('li', 'context-menu-item context-menu-separator not-selectable', { [menuMark]: owner })];
    for (const entry of entries) {
      const item = make('li', 'context-menu-item', { [menuMark]: owner });
      if (entry.svg) {
        const icon = make('span', 'context-menu-icon');
        icon.innerHTML = entry.svg.replace('width="24" height="24"', 'width="17" height="17"');
        icon.style.display = 'inline-flex';
        item.append(icon);
      }
      const label = make('span', 'context-menu-item-span');
      label.textContent = entry.title;
      item.append(label);
      clicked(item, () => {
        // Onshape's menu closes on a press outside it: the item goes with the menu.
        const menu = item.parentElement;
        if (menu) menu.style.display = 'none';
        run(entry.command);
      });
      made.push(item);
    }
    return made;
  }
  function draw(): void {
    const row = safely(() => use('toolbarRow') as El, null);
    if (row) {
      for (const [owner, { entries, run }] of sections) {
        if (!row.querySelector(`[${toolMark}="${owner}"]`)) row.append(section(owner, entries, run));
      }
    }
    for (const menu of doc.querySelectorAll('ul.context-menu-root')) {
      for (const [owner, { entries, run }] of menus) {
        if (!menu.querySelector(`[${menuMark}="${owner}"]`)) menu.append(...entriesFor(owner, entries, run));
      }
    }
  }
  // Onshape draws its toolbar and menu again as the person works, so what cadflow added is looked
  // for again after each change to the page, at most once a frame.
  let observer: Observer | null = null;
  let queued = false;
  function observe(): void {
    if (sections.size + menus.size === 0) {
      observer?.disconnect();
      observer = null;
      return;
    }
    if (observer) return;
    observer = new Observer(() => {
      if (queued) return;
      queued = true;
      (any.requestAnimationFrame as (fn: () => void) => void).call(any, () => {
        queued = false;
        safely(draw, undefined);
      });
    });
    // The whole document: the first entries come as the page starts, before it has a body.
    observer.observe(doc.documentElement, { childList: true, subtree: true });
  }
  const remove = (mark: string, owner: string) => {
    for (const found of doc.querySelectorAll(`[${mark}="${owner}"]`)) found.remove();
  };

  // The room taken from the document for cadflow's column. Onshape sets the area's width itself
  // whenever the window changes size, and may make the area anew: each time, the room is taken
  // from what it set, and the area cadflow narrowed before gets its room back.
  let room = 0;
  // The width cadflow last wrote: Onshape writing another property, such as left, is not a new width.
  let written: string | null = null;
  let narrowed: El | null = null;
  let styleWatch: Observer | null = null;
  let areaWatch: Observer | null = null;
  let areaQueued = false;
  const widthOf = (area: El) => Number.parseFloat(area.style.width ?? '') || rectOf(area)?.width || 0;
  function takeRoom(area: El, from: number): void {
    area.style.width = `${Math.max(0, from - room)}px`;
    written = area.style.width ?? null;
    safely(() => call(viewer(), 'onResize'), undefined);
  }
  function makeRoom(width: number): void {
    const area = safely(() => use('documentArea') as El, null);
    if (area && area === narrowed && width === room) return;
    if (narrowed) {
      styleWatch?.disconnect();
      styleWatch = null;
      const before = Number.parseFloat(narrowed.style.width ?? '');
      if (Number.isFinite(before)) narrowed.style.width = `${before + room}px`;
      narrowed = null;
      safely(() => call(viewer(), 'onResize'), undefined);
    }
    room = width;
    if (width > 0 && area) {
      const kept = area;
      takeRoom(kept, widthOf(kept));
      narrowed = kept;
      styleWatch = new Observer(() => {
        if (kept.style.width === written) return;
        const given = Number.parseFloat(kept.style.width ?? '');
        if (Number.isFinite(given)) takeRoom(kept, given);
      });
      styleWatch.observe(kept, { attributes: true, attributeFilter: ['style'] });
    }
    // While room is taken, an area Onshape makes anew is found and narrowed too, at most once a frame.
    if (width > 0 && !areaWatch) {
      areaWatch = new Observer(() => {
        if (areaQueued) return;
        areaQueued = true;
        (any.requestAnimationFrame as (fn: () => void) => void).call(any, () => {
          areaQueued = false;
          if (room > 0 && safely(() => use('documentArea') as El, null) !== narrowed) makeRoom(room);
        });
      });
      areaWatch.observe(doc.documentElement, { childList: true, subtree: true });
    } else if (width === 0) {
      areaWatch?.disconnect();
      areaWatch = null;
    }
  }

  world.add({ pieces, functions });
  return {
    rects: () => ({ view: safely(() => rectOf(use('view') as El), null), document: safely(() => rectOf(use('documentArea') as El), null) }),
    theme: () => (safely(() => (use('theme') as El).dataset.osTheme, 'light') === 'dark' ? 'dark' : 'light'),
    watch(kind, fn) {
      const guarded = () => {
        try {
          fn();
        } catch {
          // The screen's failure is its own; Onshape's drawing carries on.
        }
      };
      try {
        if (kind === 'frame') {
          const dispatcher = use('frames') as { on: (name: string, fn: () => void) => void; off: (name: string, fn: () => void) => void };
          dispatcher.on('VIEW_DID_DRAW', guarded);
          // The bridge copies what a function answers, and Onshape's off answers the dispatcher: answer nothing.
          return () => {
            dispatcher.off('VIEW_DID_DRAW', guarded);
          };
        }
        const body = use('theme') as El;
        const watcher = new Observer(() => setTimeout(guarded, 0));
        watcher.observe(body, { attributes: true, attributeFilter: ['data-os-theme'] });
        return () => {
          watcher.disconnect();
        };
      } catch {
        return null;
      }
    },
    project(points) {
      try {
        const { viewer: found, camera } = use('camera') as { viewer: Any; camera: Any };
        const canvas = rectOf(use('view') as El);
        const ratio = Number(call(found, 'getEffectiveDevicePixelRatio')) || 1;
        if (!canvas) return points.map(() => null);
        return points.map((point) => {
          const at = call(camera, 'projectWorldPointToCanvas', point.map((n) => n / 1000)) as number[] | undefined;
          // A depth outside 0 to 1 is behind the camera or past what it draws.
          if (!Array.isArray(at) || at.length < 3 || !at.every(Number.isFinite) || at[2]! < 0 || at[2]! > 1) return null;
          return { x: canvas.left + at[0]! / ratio, y: canvas.top + at[1]! / ratio };
        });
      } catch {
        return points.map(() => null);
      }
    },
    hovered() {
      return safely(() => {
        const id = (use('hover') as { models: Record<string, unknown>[] }).models[0]?.selectionId;
        return typeof id === 'string' ? id : null;
      }, null);
    },
    async geometry(id) {
      try {
        const entry = (use('hover') as { models: Record<string, unknown>[] }).models.find((model) => model.selectionId === id);
        const item = entry ? read(entry) : null;
        // Only the faces, edges and vertices of parts: planes and sketches are on no part.
        return { value: item && ['face', 'edge', 'vertex'].includes(item.kind as string) && item.part !== undefined && !(item.kind === 'vertex' && !item.point) ? (await described([item]))[0] : null };
      } catch (error) {
        return unavailable('Reading what is under the pointer', error);
      }
    },
    pointAt(x, y) {
      try {
        return { value: pointUnder(x, y) };
      } catch (error) {
        return unavailable('Reading the point under the pointer', error);
      }
    },
    makeRoom,
    toolbar(owner, entries, run) {
      remove(toolMark, owner);
      if (entries.length > 0) sections.set(owner, { entries, run });
      else sections.delete(owner);
      observe();
      safely(draw, undefined);
    },
    menu(owner, entries, run) {
      remove(menuMark, owner);
      if (entries.length > 0) menus.set(owner, { entries, run });
      else menus.delete(owner);
      observe();
    },
    css(owner, text) {
      const named = dialogs.names(text);
      if ('error' in named) return named;
      remove(styleMark, owner);
      checked.get(owner)?.();
      checked.delete(owner);
      if (text === '') return { value: undefined };
      // A sheet that names a dialog's parts goes once a dialog shows they are not where cadflow
      // expects: watching keeps the dialogs checked while it is in the page.
      if (named.value.checked) {
        const stop = dialogs.watch(() => {});
        if (!stop) return { value: undefined };
        checked.set(owner, stop);
      }
      const sheet = make('style', '', { [styleMark]: owner });
      sheet.textContent = named.value.css;
      (doc.head ?? doc.documentElement).append(sheet);
      return { value: undefined };
    },
    dialogs: (fn) => dialogs.watch(fn),
    dialog: () => dialogs.current(),
    dialogPlace: (dialog, id, after) => dialogs.place(dialog, id, after),
    dialogForget: (id) => dialogs.forget(id),
    layer() {
      const area = safely(() => use('documentArea') as El, null);
      if (!layerElement?.isConnected) layerElement = doc.querySelector('[data-cadflow-screens]');
      if (!area || !layerElement) return;
      if (layerIn?.area !== area) layerIn = { area, context: stackingContext(area) };
      if (layerElement.parentElement !== layerIn.context) layerIn.context.append(layerElement);
    },
  };
}

