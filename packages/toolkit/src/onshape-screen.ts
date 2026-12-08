// The screen inside an Onshape tab (PRD T13, T30 to T35): where the 3D view is, how points in the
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

/** An item in the model, typed. Positions are millimetres in the Part Studio's coordinates. */
export type Item =
  | { kind: 'face'; id: string; surface: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'other'; origin?: number[]; normal?: number[]; axis?: number[]; radius?: number }
  | { kind: 'edge'; id: string; curve: 'line' | 'circle' | 'other'; center?: number[]; axis?: number[]; radius?: number }
  | { kind: 'vertex'; id: string; point: number[] };

/** One entry a package adds to Onshape's toolbar or right-click menu. */
export interface UiEntry {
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
  /** What the item with Onshape's id is, or null for an item that is not a face, edge or vertex of a part. Never throws. */
  geometry(id: string): ToolkitAnswer;
  /** The point in the model under a point of the page, in millimetres, or null over empty space. Never throws. */
  pointAt(x: number, y: number): ToolkitAnswer;
  /** Gives the document's right edge `width` CSS pixels for cadflow's column, or all of it back with 0. */
  makeRoom(width: number): boolean;
  /** Puts `owner`'s entries in a section of Onshape's toolbar, replacing what it had; none takes the section away. */
  toolbar(owner: string, entries: UiEntry[], run: (command: string) => void): ToolkitAnswer;
  /** Adds `owner`'s entries to the 3D view's right-click menu each time it opens; none takes them away. */
  menu(owner: string, entries: UiEntry[], run: (command: string) => void): ToolkitAnswer;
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
  const rectOf = (element: El | null): Rect | null => {
    if (!element) return null;
    const r = element.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
  };
  const viewer = () => {
    const viewers = ((any.btTs as Any | undefined)?.graphics as Any | undefined)?.viewer as Any | undefined;
    const found = typeof viewers?.getActiveViewer === 'function' ? (viewers.getActiveViewer as () => unknown)() : undefined;
    if (found == null || typeof found !== 'object') throw new Missing('Not found.');
    return found as Any;
  };

  const pieces: Record<string, { places: string[]; find: () => unknown }> = {
    view: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const canvas = doc.querySelector('canvas#canvas');
        if (!canvas) throw new Missing('Not found.');
        return canvas;
      },
    },
    documentArea: {
      places: ['onshape', 'partStudio', 'assembly'],
      find: () => {
        const area = doc.querySelector('.document-and-user-splitter-container > .document-content-container');
        if (!area) throw new Missing('Not found.');
        return area;
      },
    },
    camera: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const found = viewer();
        if (!has(found, 'projectWorldPointToCanvas', 'getEffectiveDevicePixelRatio')) throw shapeless();
        return found;
      },
    },
    frames: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const dispatcher = has(viewer(), 'getEventDispatcher') ? call(viewer(), 'getEventDispatcher') : null;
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
    entities: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const manager = (any.btTs as Any | undefined)?.selectionMgr as Any | undefined;
        if (!has(manager, 'getPreselectionList')) throw new Missing('Not found.');
        return manager;
      },
    },
    toolbar: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const tool = doc.querySelector('.tool[command-id]');
        const bar = tool?.parentElement;
        if (!bar) throw new Missing('Not found.');
        return bar;
      },
    },
  };

  const off = new Map<string, string>();
  function use(piece: string): unknown {
    if (off.has(piece)) throw new Missing(off.get(piece));
    if (options.fail.includes(piece)) throw new Missing('Not found (simulated by CADFLOW_TOOLKIT_FAIL).');
    return pieces[piece]!.find();
  }
  const safely = <T,>(fn: () => T, otherwise: T): T => {
    try {
      return fn();
    } catch {
      return otherwise;
    }
  };
  const place = () => {
    const element = safely(() => {
      const model = ((((any.btTs as Any).ui as Any).model as Any).document as Any).Model as Any;
      return call(call(model, 'getOpenDocumentModel'), 'getActiveElement') as Any;
    }, null);
    const type = safely(() => call(element, 'get', 'elementType'), null);
    return type === 0 ? 'partStudio' : type === 1 ? 'assembly' : element ? 'onshape' : 'none';
  };

  // Onshape marks its dark theme on the page's root element.
  const isDark = () => /\bos-dark\b|\bdark\b/.test(`${doc.documentElement.className} ${doc.body?.className ?? ''}`) || doc.documentElement.dataset.theme === 'dark';

  // Each package's section of the toolbar and entries of the menu, put back when Onshape draws them again.
  const sections = new Map<string, { entries: UiEntry[]; run: (command: string) => void }>();
  const menus = new Map<string, { entries: UiEntry[]; run: (command: string) => void }>();
  let observer: Observer | null = null;
  // What cadflow added carries its package's id, as a toolbar section or a menu entry.
  const toolMark = 'data-cadflow-tool';
  const menuMark = 'data-cadflow-menu';
  function button(owner: string, entry: UiEntry, run: (command: string) => void): El {
    const tool = doc.createElement('div');
    tool.className = 'tool';
    tool.setAttribute('role', 'button');
    tool.setAttribute('tabindex', '0');
    tool.title = entry.title;
    tool.setAttribute('aria-label', entry.title);
    tool.innerHTML = entry.svg;
    const go = (event: { preventDefault(): void; stopPropagation(): void }) => {
      event.preventDefault();
      event.stopPropagation();
      run(entry.command);
    };
    tool.addEventListener('click', go);
    tool.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') go(event);
    });
    return tool;
  }
  function draw(): void {
    const bar = safely(() => use('toolbar') as El, null);
    if (bar) {
      for (const [owner, { entries, run }] of sections) {
        if (bar.querySelector(`[${toolMark}="${owner}"]`)) continue;
        const section = doc.createElement('div');
        section.className = 'cadflow-tool-section';
        section.setAttribute(toolMark, owner);
        section.style.display = 'inline-flex';
        for (const entry of entries) section.append(button(owner, entry, run));
        bar.append(section);
      }
    }
    for (const list of doc.querySelectorAll('ul.context-menu, .context-menu-list')) {
      for (const [owner, { entries, run }] of menus) {
        if (list.querySelector(`[${menuMark}="${owner}"]`)) continue;
        for (const entry of entries) {
          const item = doc.createElement('li');
          item.className = 'context-menu-item';
          item.setAttribute(menuMark, owner);
          item.textContent = entry.title;
          item.addEventListener('click', (event) => {
            event.stopPropagation();
            run(entry.command);
          });
          list.append(item);
        }
      }
    }
  }
  function observe(): void {
    if (sections.size + menus.size === 0) {
      observer?.disconnect();
      observer = null;
      return;
    }
    if (observer) return;
    observer = new Observer(() => draw());
    observer.observe(doc.body ?? doc.documentElement, { childList: true, subtree: true });
  }
  const remove = (mark: string, owner: string) => {
    for (const element of doc.querySelectorAll(`[${mark}="${owner}"]`)) element.remove();
  };

  let room = 0;
  const millimetres = (metres: unknown) => (Array.isArray(metres) ? metres.map((n) => Number(n) * 1000) : undefined);

  return {
    selfTest(commit = true) {
      const here = place();
      return Object.entries(pieces)
        .filter(([, piece]) => piece.places.includes(here))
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
    theme: () => (safely(isDark, false) ? 'dark' : 'light'),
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
          return () => dispatcher.off('VIEW_DID_DRAW', guarded);
        }
        const watcher = new Observer(() => setTimeout(guarded, 0));
        for (const element of [doc.documentElement, doc.body]) if (element) watcher.observe(element, { attributes: true, attributeFilter: ['class', 'data-theme'] });
        return () => watcher.disconnect();
      } catch {
        return null;
      }
    },
    project(points) {
      try {
        const camera = use('camera') as Any;
        const canvas = rectOf(use('view') as El);
        const ratio = Number(call(camera, 'getEffectiveDevicePixelRatio')) || 1;
        if (!canvas) return points.map(() => null);
        return points.map((point) => {
          const at = call(camera, 'projectWorldPointToCanvas', point.map((n) => n / 1000)) as number[] | undefined;
          if (!Array.isArray(at) || !at.every(Number.isFinite) || (at[2] ?? 0) < 0 || (at[2] ?? 0) > 1) return null;
          return { x: canvas.left + at[0]! / ratio, y: canvas.top + at[1]! / ratio };
        });
      } catch {
        return points.map(() => null);
      }
    },
    geometry(id) {
      try {
        const manager = use('entities') as Any;
        const list = call(manager, 'getPreselectionList') as { models?: { selectionId?: string; entityMetaData?: Record<string, unknown> }[] };
        const entry = list.models?.find((model) => model.selectionId === id);
        const meta = entry?.entityMetaData;
        if (!meta) return { value: null };
        const geometry = (Array.isArray(meta.geometries) ? meta.geometries[0] : meta) as Record<string, unknown>;
        const type = meta.entityType ?? meta.type;
        if (type === 'FACE' || 'surfaceType' in geometry) {
          const surface = (['plane', 'cylinder', 'cone', 'sphere', 'torus'] as const)[Number(geometry.surfaceType)] ?? 'other';
          const params = (geometry.surfaceParameters ?? []) as unknown[];
          return { value: { kind: 'face', id, surface, ...(params[0] ? { origin: millimetres(params[0]) } : {}), ...(surface === 'plane' && params[1] ? { normal: params[1] } : params[1] ? { axis: params[1] } : {}), ...(typeof params[3] === 'number' ? { radius: params[3] * 1000 } : {}) } };
        }
        if (type === 'EDGE' || 'edgeType' in geometry) {
          const kind = Number(geometry.edgeType);
          return { value: { kind: 'edge', id, curve: kind === 1 ? 'line' : kind === 3 ? 'circle' : 'other' } };
        }
        if (type === 'VERTEX') return { value: { kind: 'vertex', id, point: millimetres(geometry.point) ?? [0, 0, 0] } };
        return { value: null };
      } catch (error) {
        return error instanceof Missing ? { error: { code: 'not-available', message: `Reading what is under the pointer is off: ${error.message} Onshape itself is fine.` } } : { value: null };
      }
    },
    pointAt(x, y) {
      try {
        const found = use('pointDepth') as Any;
        const canvas = rectOf(use('view') as El);
        if (!canvas) return { value: null };
        const at = call(found, 'retrieveCanvasLocationWorldPosition', [x - canvas.left, y - canvas.top]) as number[] | null | undefined;
        return { value: Array.isArray(at) && at.length >= 3 && at.every(Number.isFinite) ? at.slice(0, 3).map((n) => n * 1000) : null };
      } catch (error) {
        return error instanceof Missing ? { error: { code: 'not-available', message: `Reading the point under the pointer is off: ${error.message} Onshape itself is fine.` } } : { value: null };
      }
    },
    makeRoom(width) {
      try {
        const area = use('documentArea') as El;
        if (width === room) return true;
        room = width;
        area.style.right = width > 0 ? `${width}px` : '';
        (any.dispatchEvent as ((event: object) => void) | undefined)?.call(any, new (any.Event as unknown as new (type: string) => object)('resize'));
        return true;
      } catch {
        return false;
      }
    },
    toolbar(owner, entries, run) {
      try {
        use('toolbar');
      } catch (error) {
        return { error: { code: 'not-available', message: `Adding to Onshape's toolbar is off: ${(error as Error).message} Onshape itself is fine.` } };
      }
      remove(toolMark, owner);
      if (entries.length > 0) sections.set(owner, { entries, run });
      else sections.delete(owner);
      observe();
      draw();
      return { value: undefined };
    },
    menu(owner, entries, run) {
      remove(menuMark, owner);
      if (entries.length > 0) menus.set(owner, { entries, run });
      else menus.delete(owner);
      observe();
      return { value: undefined };
    },
  };
}
