// The screen inside an Onshape tab: where the 3D view is, how points in the
// model fall on it, Onshape's theme, what an item under the pointer is, and Onshape's own toolbar
// and right-click menu. docs/internals/02_onshape.md says what it relies on.
//
// Like `onshapePage`, `onshapeScreen` runs in the page's own world, copied there as text: it must
// use nothing from outside its own body.

import type { ToolkitAnswer, ToolkitCheck } from './onshape-page.ts';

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
  /** Looks for every piece the screen uses, as `OnshapePage.selfTest` does. */
  selfTest(commit?: boolean): ToolkitCheck[];
  /** The 3D view's rectangle and the document's, in the page's CSS pixels, each null when not found. */
  rects(): { view: Rect | null; document: Rect | null };
  theme(): 'light' | 'dark';
  /**
   * Calls `fn` right after each frame the 3D view draws (`frame`), or when Onshape's theme changes
   * (`theme`), until the answer is called; null when the piece is off. A frame's `fn` runs inside
   * Onshape's drawing, so labels move in the same frame; it is caught, and must be quick.
   */
  watch(kind: 'frame' | 'theme', fn: () => void): (() => void) | null;
  /** Where points in the model, in millimetres, fall on the page in CSS pixels; null for a point behind the camera or when the camera is off. */
  project(points: number[][]): ({ x: number; y: number } | null)[];
  /** Onshape's id of what is under the pointer now, read at once, or null. */
  hovered(): string | null;
  /** What the item with Onshape's id is, or null for an item that is not a face, edge or vertex of a part. Never throws. */
  geometry(id: string): ToolkitAnswer;
  /** The point in the model under a point of the page, in millimetres, or null over empty space. Never throws. */
  pointAt(x: number, y: number): ToolkitAnswer;
  /** Gives the document's right edge `width` CSS pixels for cadflow's column, or all of it back with 0. */
  makeRoom(width: number): void;
  /** Puts `owner`'s entries in a section of Onshape's toolbar, replacing what it had; none takes the section away. */
  toolbar(owner: string, entries: UiEntry[], run: (command: string) => void): void;
  /** Adds `owner`'s entries to the 3D view's right-click menu each time it opens; none takes them away. */
  menu(owner: string, entries: UiEntry[], run: (command: string) => void): void;
}

export function onshapeScreen(options: { fail: string[] }, root: unknown = globalThis): OnshapeScreen {
  type Any = Record<string, unknown> & ((...args: unknown[]) => unknown);
  const any = root as Any;
  // The few parts of the page's DOM this uses, typed here: the toolkit is checked without the DOM library.
  interface El {
    getBoundingClientRect(): Rect;
    querySelector(selector: string): El | null;
    querySelectorAll(selector: string): Iterable<El>;
    parentElement: El | null;
    append(...nodes: El[]): void;
    remove(): void;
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
  const doc = any.document as unknown as { querySelector(s: string): El | null; querySelectorAll(s: string): Iterable<El>; createElement(tag: string): El; documentElement: El; body: El | null };
  const Observer = any.MutationObserver as unknown as new (fn: () => void) => Observer;
  class Missing extends Error {}
  const has = (value: unknown, ...names: string[]) =>
    typeof value === 'object' && value !== null && names.every((name) => typeof (value as Record<string, unknown>)[name] === 'function');
  const call = (target: unknown, name: string, ...args: unknown[]) => (target as Record<string, (...a: unknown[]) => unknown>)[name]!(...args);
  const shapeless = () => new Missing('Found, but not in the shape cadflow expects.');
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
  const viewer = () => {
    const viewers = ((any.btTs as Any | undefined)?.graphics as Any | undefined)?.viewer as Any | undefined;
    const found = typeof viewers?.getActiveViewer === 'function' ? (viewers.getActiveViewer as () => unknown)() : undefined;
    if (found == null || typeof found !== 'object') throw new Missing('Not found.');
    return found as Any;
  };

  // Each piece is one thing found in Onshape's page, with the shape it must have.
  const pieces: Record<string, { places: string[]; find: () => unknown }> = {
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
    pointDepth: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const found = viewer();
        if (!has(found, 'retrieveCanvasLocationWorldPosition')) throw shapeless();
        return found;
      },
    },
    // Onshape's list of what is under the pointer, whose entries carry each item's geometry.
    hover: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const manager = (any.btTs as Any | undefined)?.selectionMgr as Any | undefined;
        const list = has(manager, 'getPreselectionList') ? (call(manager, 'getPreselectionList') as { models?: unknown }) : null;
        if (!Array.isArray(list?.models)) throw new Missing('Not found.');
        return list as { models: Record<string, unknown>[] };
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
    toolbar: {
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

  const off = new Map<string, string>();
  function use(piece: string): unknown {
    if (off.has(piece)) throw new Missing(`Onshape's page has changed and cadflow could not find the ${piece}: ${off.get(piece)}`);
    if (options.fail.includes(piece)) throw new Missing('Not found (simulated by CADFLOW_TOOLKIT_FAIL).');
    return pieces[piece]!.find();
  }
  function safely<T>(fn: () => T, otherwise: T): T {
    try {
      return fn();
    } catch {
      return otherwise;
    }
  }
  const place = () => {
    const active = safely(() => {
      const model = ((((any.btTs as Any).ui as Any).model as Any).document as Any).Model as Any;
      return call(call(model, 'getOpenDocumentModel'), 'getActiveElement') as Any;
    }, null);
    const type = safely(() => call(active, 'get', 'elementType'), null);
    return type === 0 ? 'partStudio' : type === 1 ? 'assembly' : active ? 'onshape' : 'none';
  };
  const unavailable = (what: string, error: unknown) => ({ error: { code: 'not-available', message: `${what} is off: ${error instanceof Missing ? error.message : 'Onshape refused.'} Onshape itself is fine.` } });
  const millimetres = (values: unknown[], from: number): number[] | undefined => {
    const three = values.slice(from, from + 3).map(Number);
    return three.length === 3 && three.every(Number.isFinite) ? three.map((n) => n * 1000) : undefined;
  };

  // Each package's toolbar section and menu entries, put back whenever Onshape draws again.
  const sections = new Map<string, { entries: UiEntry[]; run: (command: string) => void }>();
  const menus = new Map<string, { entries: UiEntry[]; run: (command: string) => void }>();
  const toolMark = 'data-cadflow-tool';
  const menuMark = 'data-cadflow-menu';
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
    const row = safely(() => use('toolbar') as El, null);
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

  return {
    selfTest(commit = true) {
      const here = place();
      return Object.entries(pieces)
        // Without the place, as when btTs goes, every piece is looked for, as onshapePage does.
        .filter(([, piece]) => piece.places.includes(here) || here === 'none')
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
    geometry(id) {
      try {
        const entry = (use('hover') as { models: Record<string, unknown>[] }).models.find((model) => model.selectionId === id);
        const meta = entry?.entityMetaData as Record<string, unknown> | undefined;
        const geometry = (Array.isArray(meta?.geometries) ? meta.geometries[0] : undefined) as Record<string, unknown> | undefined;
        // Only the faces, edges and vertices of parts: planes and sketches have no body.
        if (!entry || !meta || !geometry || meta.bodyId == null) return { value: null };
        // In an Assembly the geometry is the Part Studio's, and the instance's transform (column-major,
        // in metres) puts it where the instance is. One that cannot be read leaves positions out, and
        // a vertex, which is only its position, is then not an item.
        const path = ((entry.occurrence as { path?: unknown } | undefined)?.path ?? []) as unknown[];
        const inAssembly = Array.isArray(path) && path.length > 0 && path.every((step) => typeof step === 'string');
        const m = inAssembly
          ? safely(() => {
              const occurrence = (entry.sourcePick as { occurrenceId?: unknown } | undefined)?.occurrenceId;
              const data = call(call(viewer(), 'getOccurrenceDataManager'), 'getOccurrenceData', occurrence) as { transform?: ArrayLike<number> } | null;
              const values = data?.transform ? Array.from(data.transform) : [];
              return values.length === 16 && values.every(Number.isFinite) ? values : null;
            }, null)
          : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        const at = (values: unknown[], from: number): number[] | undefined => {
          const p = millimetres(values, from);
          return p && m ? [0, 1, 2].map((i) => m[i]! * p[0]! + m[4 + i]! * p[1]! + m[8 + i]! * p[2]! + m[12 + i]! * 1000 || 0) : undefined;
        };
        const turned = (d: number[]) => (m ? [0, 1, 2].map((i) => m[i]! * d[0]! + m[4 + i]! * d[1]! + m[8 + i]! * d[2]! || 0) : undefined);
        const base = { id, ...(inAssembly ? { path } : {}) };
        if (typeof geometry.surfaceType === 'number') {
          const surface = (['plane', 'cylinder', 'cone', 'sphere', 'torus'] as const)[geometry.surfaceType] ?? 'other';
          const values = Array.isArray(geometry.surfaceParameters) ? (geometry.surfaceParameters as unknown[]) : [];
          const direction = values.slice(3, 6).map(Number);
          const facing = direction.length === 3 && direction.every(Number.isFinite) ? turned(surface === 'plane' && geometry.flipComputedNormals === true ? direction.map((n) => -n || 0) : direction) : undefined;
          const origin = surface === 'other' ? undefined : at(values, 0);
          const radius = Number(values[9]);
          return {
            value: {
              kind: 'face',
              ...base,
              surface,
              ...(origin ? { origin } : {}),
              ...(facing && surface !== 'other' ? (surface === 'plane' ? { normal: facing } : { axis: facing }) : {}),
              ...(surface !== 'plane' && surface !== 'other' && Number.isFinite(radius) && radius > 0 ? { radius: radius * 1000 } : {}),
            },
          };
        }
        if (typeof geometry.edgeType === 'number') return { value: { kind: 'edge', ...base, curve: geometry.edgeType === 1 ? 'line' : geometry.edgeType === 3 ? 'circle' : 'other' } };
        const point = Array.isArray(geometry.point) ? at(geometry.point as unknown[], 0) : undefined;
        return { value: point ? { kind: 'vertex', ...base, point } : null };
      } catch (error) {
        return unavailable('Reading what is under the pointer', error);
      }
    },
    pointAt(x, y) {
      try {
        const found = use('pointDepth') as Any;
        const canvas = rectOf(use('view') as El);
        // Over empty space Onshape still answers a point, far away; nothing under the pointer means none.
        if (!canvas || (use('hover') as { models: unknown[] }).models.length === 0) return { value: null };
        const at = call(found, 'retrieveCanvasLocationWorldPosition', [x - canvas.left, y - canvas.top]) as ArrayLike<number> | null | undefined;
        const values = at ? Array.from(at) : [];
        return { value: values.length >= 3 && values.every(Number.isFinite) ? values.slice(0, 3).map((n) => n * 1000) : null };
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
  };
}
