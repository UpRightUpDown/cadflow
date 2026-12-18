// What packages draw in the 3D view: meshes, lines and copies of parts, drawn by
// Onshape's own renderer in the model's camera and depth. The toolkit's code for it, so it names
// Onshape's internals. apps/docs/src/content/docs/contribute/internals/onshape/view-and-screen.mdoc says what it relies on.
//
// It runs in the page's own world, as onshape-base.ts says. Its pieces are its own, so one missing
// turns off only shapes. Nothing here sends anything to Onshape or touches the model: shapes live
// in this page's renderer alone, and clicks pass through them.

import { call, fail, Failure, has, Missing, shapeless, type Any, type PageWorld, type Place, type ToolkitFunction } from './onshape-base.ts';
import type { WaitDrawn } from './onshape-page.ts';

/** Adds shapes to the toolkit, and ends a caller's shapes, or every caller's with none named, when effects end. */
export function shapesKit(world: PageWorld, untilDrawn: WaitDrawn): void {
  type Vector = [number, number, number];
  type Mesh = { normals: Float32Array | null; colors: Uint8Array | null; primitiveSizes: Float32Array | null; vertexCount(): number };
  type UIElement = {
    updateMeshIncrement(name: string, selection: string, mesh: Mesh, properties: unknown): void;
    removeMeshIncrements(): void;
    setTransform(transform: Float64Array | null): void;
    remove(): void;
  };
  type Style = {
    constructor: new () => Style;
    copyFrom(other: Style): void;
    setAttribute(key: unknown, value: unknown): void;
    attributeSettings: { map: Map<unknown, unknown> };
  };
  type Properties = { cloneAndModify(changes: Any): Properties };
  type Node = {
    children?: Node[] | null;
    properties: Properties;
    nodeOccurrences?: { map?: Map<number, { styledRanges: { style: Style | null; meshRanges: unknown }[] }> } | null;
    addChild(node: Node): void;
    remove(): void;
    addOccurrenceGeometryToNode(properties: Properties, occurrence: unknown, style: Style | null, ranges: unknown): void;
    isFaces(): boolean;
  };
  type Manager = {
    getElementRootNode(): Node;
    getSharedBodyNode(): Node;
    getDisplayedPartStudio(): { bodyComponent: { partStudioBodyIdToOccurrenceId: Record<string, number> } } | null;
  };
  type Occurrence = { setIsolated(on: boolean): void; isHiddenFromPick: boolean };
  type Viewer = {
    requestDraw(): void;
    getOccurrenceIdManager(): { getOrCreateIdForName(name: string): number; getNameForId(id: number): string | undefined };
    getOccurrenceDataManager(): {
      setOccurrenceTransform(id: number, transform: Float64Array): Occurrence;
      getOccurrenceData(id: number): { transform?: ArrayLike<number> | null; visibility?: number } | undefined;
      destroyOccurrenceData(id: number): void;
    };
    getEventDispatcher(): { on(name: string, fn: () => void): unknown; off(name: string, fn: () => void): unknown };
    getModelViewManagers(): { getManager(): Manager | null };
  };
  type Scene = {
    viewer: Viewer;
    names: Any & {
      UIElement: new (viewer: Viewer) => UIElement;
      MeshIncrement: new (type: number, points: Float32Array, indices: Int32Array) => Mesh;
      NodeProperties: new (properties: Any) => Properties;
      PrimitiveType: Record<string, number>;
    };
  };
  const { use, btTs, off } = world;
  const viewerNow = (): unknown => {
    try {
      const viewers = (btTs()?.graphics as Any | undefined)?.viewer as Any | undefined;
      return has(viewers, 'getActiveViewer') ? call(viewers, 'getActiveViewer') : null;
    } catch {
      return null;
    }
  };

  const places: Place[] = ['partStudio', 'assembly'];
  const pieces = {
    // The renderer's interface elements: meshes of the page's own, drawn in the model's camera and
    // depth, which picks and depth reads do not see.
    scene: {
      places,
      find: () => {
        const graphics = btTs()?.graphics as Any | undefined;
        const viewers = graphics?.viewer as Any | undefined;
        const viewer = has(viewers, 'getActiveViewer') ? call(viewers, 'getActiveViewer') : undefined;
        const names = graphics?.camera as Any | undefined;
        if (viewer == null || names == null) throw new Missing('Not found.');
        if (
          typeof names.UIElement !== 'function' ||
          typeof names.MeshIncrement !== 'function' ||
          typeof names.NodeProperties !== 'function' ||
          ['TRIANGLES', 'LINES', 'POINTS'].some((type) => typeof (names.PrimitiveType as Any | undefined)?.[type] !== 'number') ||
          !has(names.UIElement.prototype as object, 'updateMeshIncrement', 'removeMeshIncrements', 'setTransform', 'remove') ||
          !has(viewer, 'requestDraw', 'getOccurrenceIdManager', 'getOccurrenceDataManager', 'getEventDispatcher', 'getModelViewManagers')
        ) {
          throw shapeless();
        }
        if (!has(call(viewer, 'getEventDispatcher') as Any, 'on', 'off')) throw shapeless();
        return { viewer, names } as Scene;
      },
    },
    // How the view draws the model: a leaf per way it draws, holding each part's ranges of Onshape's
    // GPU buffers. A copy draws the same ranges again at an occurrence of cadflow's own.
    copies: {
      places,
      find: () => {
        const { viewer, names } = use('scene') as Scene;
        const manager = viewer.getModelViewManagers().getManager();
        if (manager == null) throw new Missing('Not found.');
        if (
          !has(manager, 'getElementRootNode', 'getSharedBodyNode', 'getDisplayedPartStudio') ||
          typeof names.Node !== 'function' ||
          !has(manager.getSharedBodyNode(), 'addChild', 'addOccurrenceGeometryToNode') ||
          !has(viewer.getOccurrenceIdManager(), 'getOrCreateIdForName', 'getNameForId') ||
          !has(viewer.getOccurrenceDataManager(), 'setOccurrenceTransform', 'getOccurrenceData', 'destroyOccurrenceData')
        ) {
          throw shapeless();
        }
        return manager;
      },
    },
  };
  // Shapes as a package gives them, checked one field at a time. Points are in millimeters.
  const pointOf = (given: unknown, what: string): Vector => {
    if (!Array.isArray(given) || given.length !== 3 || !given.every((n) => typeof n === 'number' && Number.isFinite(n)))
      throw new RangeError(`${what} is a point, three numbers in millimeters, such as [0, 0, 10].`);
    return given as Vector;
  };
  const pointsOf = (given: unknown, what: string, every: number): Vector[] => {
    if (!Array.isArray(given)) throw new RangeError(`${what} is a list of points.`);
    if (given.length % every !== 0) throw new RangeError(`${what} has ${given.length} points: give ${every} for each.`);
    return given.map((point, i) => pointOf(point, `Point ${i + 1} of ${what}`));
  };
  const sub = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const scale = (a: Vector, s: number): Vector => [a[0] * s, a[1] * s, a[2] * s];
  const cross = (a: Vector, b: Vector): Vector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const length = (a: Vector) => Math.hypot(a[0], a[1], a[2]);
  const unit = (a: Vector): Vector => scale(a, 1 / length(a));

  // What one shape becomes: triangles with a normal at each corner, lines and points, all in
  // millimeters, and how it looks.
  type Look = { color: [number, number, number]; opacity: number; width: number };
  type Built = { look: Look; triangles: number[]; normals: number[]; lines: number[]; points: number[]; copy: string | null };
  const lookKeys = ['color', 'opacity', 'width'];
  const lookOf = (shape: Any): Look => {
    const { color = '#f5a524', opacity = 1, width = 2 } = shape;
    if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color)) throw new RangeError('color is #rrggbb, such as #f5a524.');
    if (typeof opacity !== 'number' || !(opacity >= 0 && opacity <= 1)) throw new RangeError('opacity is a number from 0, clear, to 1, solid.');
    if (typeof width !== 'number' || !(width >= 1 && width <= 20)) throw new RangeError('width is the pixels lines and points are drawn wide, from 1 to 20.');
    return { color: [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)) as [number, number, number], opacity, width };
  };
  // A triangle's corners with its own normal at each, so its face is flat.
  const flat = (built: Built, a: Vector, b: Vector, c: Vector) => {
    const n = cross(sub(b, a), sub(c, a));
    const normal = length(n) > 0 ? unit(n) : ([0, 0, 1] as Vector);
    built.triangles.push(...a, ...b, ...c);
    for (let i = 0; i < 3; i++) built.normals.push(...normal);
  };
  const only = (given: unknown, what: string, keys: string[]): Any => {
    if (typeof given !== 'object' || given === null || Array.isArray(given)) throw new RangeError(`${what} is { ${keys.join(', ')} }.`);
    const extra = Object.keys(given).filter((key) => !keys.includes(key));
    if (extra.length > 0) throw new RangeError(`${what} has ${keys.join(', ')}, not ${extra.join(', ')}.`);
    return given as Any;
  };

  // Each kind of shape the kit draws, by its key, and what it makes.
  const kinds: Record<string, (given: unknown, built: Built) => void> = {
    line: (given, built) => {
      const { from, to } = only(given, 'line', ['from', 'to']);
      built.lines.push(...pointOf(from, "line's from"), ...pointOf(to, "line's to"));
    },
  };
  const meshKeys = ['triangles', 'lines', 'points'];

  function build(shape: unknown, index: number): Built {
    const what = `Shape ${index + 1}`;
    if (typeof shape !== 'object' || shape === null || Array.isArray(shape))
      throw new RangeError(`${what} is an object, such as { line: { from: [0, 0, 0], to: [0, 0, 20] } }.`);
    const given = shape as Any;
    const keys = Object.keys(given).filter((key) => !lookKeys.includes(key));
    const kind = keys.filter((key) => Object.hasOwn(kinds, key) || key === 'copy');
    const mesh = keys.filter((key) => meshKeys.includes(key));
    const extra = keys.filter((key) => !kind.includes(key) && !mesh.includes(key));
    if (extra.length > 0)
      throw new RangeError(
        `${what} has ${extra.join(', ')}, which no shape takes. A shape is one of ${[...Object.keys(kinds), 'copy'].join(', ')}, or a mesh of ${meshKeys.join(', ')}.`,
      );
    if (kind.length + (mesh.length > 0 ? 1 : 0) !== 1)
      throw new RangeError(`${what} is one shape: one of ${[...Object.keys(kinds), 'copy'].join(', ')}, or a mesh of ${meshKeys.join(', ')}.`);
    const built: Built = { look: lookOf(given), triangles: [], normals: [], lines: [], points: [], copy: null };
    if (kind[0] === 'copy') {
      const path = typeof given.copy === 'string' ? [given.copy] : given.copy;
      if (!Array.isArray(path) || path.length === 0 || !path.every((id) => typeof id === 'string' && id !== '' && !id.includes('.'))) {
        throw new RangeError(
          `${what}'s copy is the id of a part in a Part Studio, or of an instance in an Assembly, or the path of ids to an instance inside a sub-assembly.`,
        );
      }
      // Onshape names an instance inside a sub-assembly by its path, joined with dots.
      built.copy = path.join('.');
      // A copy keeps the part's own color unless one is given.
      if (given.color === undefined) built.look.color = [-1, -1, -1];
    } else if (kind[0]) kinds[kind[0]]!(given[kind[0]], built);
    else {
      if (given.triangles !== undefined) {
        const corners = pointsOf(given.triangles, `${what}'s triangles`, 3);
        for (let i = 0; i < corners.length; i += 3) flat(built, corners[i]!, corners[i + 1]!, corners[i + 2]!);
      }
      if (given.lines !== undefined) for (const point of pointsOf(given.lines, `${what}'s lines`, 2)) built.lines.push(...point);
      if (given.points !== undefined) for (const point of pointsOf(given.points, `${what}'s points`, 1)) built.points.push(...point);
    }
    return built;
  }

  // Where a group sits: its own origin and axes in the model's, as a column-major matrix in meters.
  function frameOf(given: unknown): Float64Array | null {
    if (given === undefined || given === null) return null;
    const { origin, z = [0, 0, 1], x } = only(given, 'frame', ['origin', 'z', 'x']);
    const o = pointOf(origin, "frame's origin");
    const zv = pointOf(z, "frame's z");
    if (length(zv) === 0) throw new RangeError("frame's z must not be [0, 0, 0].");
    const zu = unit(zv);
    // The x given, or the model's x, or its y when z is along x, made square to z.
    const square = (v: Vector) => sub(v, scale(zu, dot(v, zu)));
    let xv = x === undefined ? square([1, 0, 0]) : square(pointOf(x, "frame's x"));
    if (x === undefined && length(xv) < 1e-6) xv = square([0, 1, 0]);
    if (length(xv) < 1e-9) throw new RangeError("frame's x must not lie along its z.");
    const xu = unit(xv);
    const yu = cross(zu, xu);
    return new Float64Array([...xu, 0, ...yu, 0, ...zu, 0, ...scale(o, 1 / 1000), 1]);
  }

  // The shapes of each call that added them, a group, by id, with whose it is: an interface element
  // for its meshes, and for each occurrence a copy draws an occurrence of its own, on its tab.
  type Copy = { name: string; id: number; node: Node; of: number; look: Built['look']; viewer: Viewer };
  // `shaped` and `moved` are the turns of the update that last changed its shapes and of the call that
  // last placed it, so an update that waited for the view never undoes a later one.
  type Group = { owner: string; shapes: Built[]; frame: Float64Array | null; element: UIElement | null; copies: Copy[]; shaped: number; moved: number };
  const groups = new Map<string, Group>();
  let made = 0;
  let shownIn: { element: unknown; workspace: unknown; viewer: unknown } | null = null;
  let watching: { viewer: Viewer; fn: () => void } | null = null;
  // Occurrences cadflow made that no group uses now, kept for the next copy: a preview drawn
  // again at each move of the mouse would otherwise make a new one each time.
  let spare: Copy[] = [];
  // Copies that could not be taken off the view: tried again each time copies are dropped, so a
  // failure that passes leaves nothing drawn. They are never handed out again.
  let stuck: Copy[] = [];
  // Onshape draws the model again after a rebuild, from new ranges: copies are made again from them.
  const rebuilt = ['BODIES_LOADED', 'NON_TRIVIAL_PART_STUDIO_DATA_PROCESSED', 'ASSEMBLY_DATA_PROCESSED'];
  const identity = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  // Two column-major 4 by 4 matrices, one after the other: `b`, then `a`.
  const times = (a: ArrayLike<number>, b: ArrayLike<number>) => {
    const m = new Float64Array(16);
    for (let col = 0; col < 4; col++) for (let row = 0; row < 4; row++) for (let k = 0; k < 4; k++) m[col * 4 + row]! += a[k * 4 + row]! * b[col * 4 + k]!;
    return m;
  };

  // Every occurrence an item is drawn at, with the leaves the view draws the model with that hold its
  // ranges: a Part Studio's part by the body it is, an Assembly's instance by its id with all that
  // is inside it, whose occurrence names add their own ids after a dot.
  type Held = Map<number, { leaf: Node; ranges: { style: Style | null; meshRanges: unknown }[] }[]>;
  function heldBy(manager: Manager, viewer: Viewer, item: string): Held {
    const ids = manager.getDisplayedPartStudio()?.bodyComponent.partStudioBodyIdToOccurrenceId;
    const names = viewer.getOccurrenceIdManager();
    const asked = new Map<number, boolean>();
    const named = (occurrence: number) => {
      if (ids) return Object.hasOwn(ids, item) && ids[item] === occurrence;
      const name = names.getNameForId(occurrence);
      return name === item || (typeof name === 'string' && name.startsWith(`${item}.`));
    };
    // What the model hides keeps its ranges, at a visibility of 0, and its copy hides it too.
    const wanted = (occurrence: number) => {
      if (!asked.has(occurrence)) asked.set(occurrence, named(occurrence) && viewer.getOccurrenceDataManager().getOccurrenceData(occurrence)?.visibility !== 0);
      return asked.get(occurrence)!;
    };
    const found: Held = new Map();
    const walk = (node: Node) => {
      for (const [occurrence, held] of node.nodeOccurrences?.map ?? []) {
        if (wanted(occurrence)) found.set(occurrence, [...(found.get(occurrence) ?? []), { leaf: node, ranges: held.styledRanges }]);
      }
      for (const child of node.children ?? []) walk(child);
    };
    walk(manager.getElementRootNode());
    return found;
  }
  // An item to copy that the view does not draw, which may be one it has not drawn yet.
  class NotShown extends Failure {}
  function checkCopy(manager: Manager, viewer: Viewer, item: string): void {
    if (heldBy(manager, viewer, item).size === 0) {
      throw new NotShown(
        'not-found',
        `The tab on screen shows nothing with the id ${item}. In a Part Studio, partStudio.parts() lists its parts; in an Assembly, assembly.tree() lists its instances.`,
      );
    }
  }
  // An item the view has not drawn yet, such as an instance a change just made, is looked for once
  // more after the view shows the model as it is, unless its caller stops first.
  const shownOrLater = (name: string, owner: string, run: () => unknown) => {
    try {
      return run();
    } catch (error) {
      if (!(error instanceof NotShown)) throw error;
      return untilDrawn(name, owner).then(run);
    }
  };
  // Each update and move of shapes in the order they were asked for.
  let turns = 0;

  const empty = (node: Node) => {
    for (const child of (node.children ?? []).slice()) child.remove();
  };
  // A spare occurrence, or a new one, drawn under the model's own.
  function take(scene: Scene, manager: Manager): Copy {
    const { viewer, names } = scene;
    // A viewer Onshape made anew took its occurrences with it.
    spare = spare.filter((copy) => copy.viewer === viewer);
    const fresh = (name: string): Copy => ({
      name,
      id: -1,
      node: new (names.Node as new (id: string) => Node)(name),
      of: -1,
      look: { color: [-1, -1, -1], opacity: 1, width: 2 },
      viewer,
    });
    const copy = spare.pop() ?? fresh(`cadflow-shapes-${++made}`);
    // Numbers change when another tab shows, and the name stays: the number is looked up each time.
    copy.id = viewer.getOccurrenceIdManager().getOrCreateIdForName(copy.name);
    manager.getSharedBodyNode().addChild(copy.node);
    return copy;
  }
  // Its occurrence goes too, once it is off the view: only while its number is still its own.
  const forget = (copy: Copy) => {
    const { viewer } = copy;
    if (viewer.getOccurrenceIdManager().getNameForId(copy.id) === copy.name) viewer.getOccurrenceDataManager().destroyOccurrenceData(copy.id);
  };
  const unstick = () => {
    stuck = stuck.filter((copy) => {
      try {
        copy.node.remove();
      } catch {
        return true;
      }
      try {
        forget(copy);
      } catch {
        // Off the view is what matters; an occurrence left behind draws nothing.
      }
      return false;
    });
  };
  // Takes a group's copies after the first `keep` off the view, and keeps their occurrences spare.
  function dropCopies(group: Group, keep = 0): void {
    const dropped = group.copies.splice(keep);
    // Each copy by itself, so one that fails leaves the rest cleared; the first failure is still
    // thrown, so the caller turns copies off. A copy that could not be cleared is not used again.
    let failed: unknown = null;
    const attempt = (step: () => void) => {
      try {
        step();
        return true;
      } catch (error) {
        failed ??= error;
        return false;
      }
    };
    // Off the view first, so a failure after leaves none drawn. Off the view, it counts as gone.
    unstick();
    const gone = dropped.filter((copy) => attempt(() => copy.node.remove()) || (stuck.push(copy), false));
    for (const copy of gone) {
      const emptied = attempt(() => empty(copy.node));
      const cleared = attempt(() => forget(copy));
      if (emptied && cleared) spare.push(copy);
    }
    if (failed !== null) throw failed;
  }

  // Puts a copy where the occurrence it copies is, moved by the group's frame.
  function placeCopy(copy: Copy, frame: Float64Array | null, scene: Scene): Occurrence {
    const data = scene.viewer.getOccurrenceDataManager();
    const target = data.setOccurrenceTransform(copy.id, times(frame ?? identity, data.getOccurrenceData(copy.of)?.transform ?? identity));
    target.setIsolated(true);
    target.isHiddenFromPick = true;
    return target;
  }
  // Draws a group's copies from the ranges the view has now, where their items are now. An item
  // gone since, such as a part a rebuild deleted, has no copy until it is back.
  function fillCopies(group: Group, scene: Scene): void {
    if (group.copies.length === 0 && group.shapes.every((shape) => shape.copy === null)) return;
    const manager = use('copies') as Manager;
    const wanted = group.shapes.flatMap((shape) =>
      shape.copy === null ? [] : [...heldBy(manager, scene.viewer, shape.copy)].map(([of, held]) => ({ of, held, look: shape.look })),
    );
    dropCopies(group, wanted.length);
    wanted.forEach(({ of, held, look }, index) => {
      // Kept before it is filled, so a failure part way still takes it away.
      const copy = (group.copies[index] ??= take(scene, manager));
      Object.assign(copy, { of, look });
      empty(copy.node);
      const target = placeCopy(copy, group.frame, scene);
      const node = new (scene.names.Node as new (id: string) => Node)(`${copy.name}-shapes`);
      copy.node.addChild(node);
      const { color, opacity } = look;
      for (const { leaf, ranges } of held) {
        // A color is for faces. Edges take theirs from a material Onshape shares between leaves, so
        // a see-through copy's are drawn as a see-through part's, at the material's own alpha.
        const recolor = leaf.isFaces() && color[0] >= 0;
        const properties = leaf.properties.cloneAndModify({ isPickable: false, ...(opacity < 1 ? { primitivesHaveTransparency: true } : {}) });
        for (const range of ranges) {
          // A range's color is its style's vertex color, red, green, blue and alpha from 0 to 1.
          const [key, own] = [...(range.style?.attributeSettings.map.entries() ?? [])][0] ?? [];
          let style = range.style;
          if (style && key !== undefined && (recolor || opacity < 1)) {
            const base = recolor ? color.map((n) => n / 255) : Array.from(own as ArrayLike<number>).slice(0, 3);
            style = new style.constructor();
            style.copyFrom(range.style!);
            style.setAttribute(key, [...base, opacity]);
          }
          node.addOccurrenceGeometryToNode(properties, target, style, range.meshRanges);
        }
      }
    });
  }
  // Draws a group's shapes as they are now, in place of what it showed before.
  function show(group: Group, scene: Scene): void {
    const { names, viewer } = scene;
    const types = names.PrimitiveType;
    const meshes = group.shapes.filter((shape) => shape.copy === null);
    if (meshes.length > 0 && !group.element) group.element = new names.UIElement(viewer);
    if (meshes.length === 0 && group.element) {
      group.element.remove();
      group.element = null;
    }
    const element = group.element;
    element?.removeMeshIncrements();
    meshes.forEach((shape, index) => {
      const { color, opacity, width } = shape.look;
      const parts: [string, number, number[], number[] | null][] = [
        ['triangles', types.TRIANGLES!, shape.triangles, shape.normals],
        ['lines', types.LINES!, shape.lines, null],
        ['points', types.POINTS!, shape.points, null],
      ];
      for (const [kind, type, points, normals] of parts) {
        if (points.length === 0) continue;
        const count = points.length / 3;
        const mesh = new names.MeshIncrement(
          type,
          new Float32Array(points.map((n) => n / 1000)),
          Int32Array.from({ length: count }, (_, i) => i),
        );
        if (normals) mesh.normals = new Float32Array(normals);
        // Sized by the mesh's own count: Onshape lays a wide line out at more vertices than points.
        const vertices = mesh.vertexCount();
        const colors = new Uint8Array(4 * vertices);
        for (let i = 0; i < vertices; i++) colors.set([...color, Math.round(opacity * 255)], 4 * i);
        mesh.colors = colors;
        if (type !== types.TRIANGLES) mesh.primitiveSizes = new Float32Array(vertices).fill(width);
        const properties = new names.NodeProperties({
          primitiveType: type,
          isPickable: false,
          isHighlightable: false,
          isTwoSided: true,
          primitivesHaveTransparency: opacity < 1,
          addsToBounds: false,
        });
        element!.updateMeshIncrement(`shape${index}-${kind}`, '', mesh, properties);
      }
    });
    element?.setTransform(group.frame);
    fillCopies(group, scene);
    watch(viewer);
    viewer.requestDraw();
  }
  function erase(id: string): void {
    const group = groups.get(id);
    if (!group) return;
    groups.delete(id);
    // Each part goes by itself: what one leaves behind must not keep the rest.
    try {
      group.element?.remove();
    } catch {
      // Onshape made its viewer anew, and the element with it.
    }
    try {
      dropCopies(group);
    } catch {
      group.copies = [];
    }
    // Copies left in other groups keep the watcher; none left, it goes.
    watch(watching?.viewer ?? null);
  }

  const copying = (group: Group) => group.shapes.some((shape) => shape.copy !== null);
  // Copies follow the model: after each rebuild they are filled again from its new ranges, where
  // its items are now.
  function watch(viewer: Viewer | null): void {
    const wanted = viewer && [...groups.values()].some(copying) ? viewer : null;
    if (watching && watching.viewer !== wanted) {
      for (const name of rebuilt) {
        try {
          watching.viewer.getEventDispatcher().off(name, watching.fn);
        } catch {
          // A viewer that cannot let go of the callback: the callback checks the tab itself.
        }
      }
      watching = null;
    }
    if (wanted && !watching) {
      // A callback inside Onshape's draw: one that throws turns copies off for this tab.
      const fn = () => {
        try {
          // Another tab's rebuild: its parts may share ids with the one drawn in.
          sameTab();
          const scene = use('scene') as Scene;
          for (const group of groups.values()) fillCopies(group, scene);
          scene.viewer.requestDraw();
        } catch {
          off.set('copies', 'Filling a copy again after a rebuild failed.');
          for (const [id, group] of groups) if (copying(group)) erase(id);
        }
      };
      for (const name of rebuilt) wanted.getEventDispatcher().on(name, fn);
      watching = { viewer: wanted, fn };
    }
  }

  // Groups belong to the tab they were drawn in, and end when another shows.
  function sameTab(): void {
    // A tab is its element in its workspace, drawn by one viewer: another workspace or a new viewer
    // holds other elements and occurrences under the same ids.
    const now = { element: world.element(), workspace: world.workspace(), viewer: viewerNow() };
    if (shownIn && now.element === shownIn.element && now.workspace === shownIn.workspace && now.viewer === shownIn.viewer) return;
    shownIn = now;
    for (const id of groups.keys()) erase(id);
  }
  const owned = (args: Any, owner: string): Group & { id: string } => {
    const id = args.id;
    const group = typeof id === 'string' ? groups.get(id) : undefined;
    if (!group || group.owner !== owner) throw fail('not-found', 'Those shapes are gone: they were removed, or another tab showed since they were added.');
    return Object.assign(group, { id: id as string });
  };

  // Every point a group may hold: more would hold up the page while it is drawn.
  const mostPoints = 1_000_000;
  // A call's shapes and frame, checked before anything is drawn.
  function planned(args: Any): { shapes: Built[]; frame: Float64Array | null } {
    const given = args.shapes;
    const list = Array.isArray(given) ? given : [given];
    if (list.length === 0) throw new RangeError('Give at least one shape.');
    // Counted as each is built, so a call far over the limit stops before it holds the page up.
    let count = 0;
    const shapes = list.map((shape, index) => {
      // A mesh's points are counted before it is built, so one too big is never built at all.
      const given = (typeof shape === 'object' && shape !== null ? shape : {}) as Any;
      const raw = meshKeys.reduce((sum, key) => sum + (Array.isArray(given[key]) ? (given[key] as unknown[]).length : 0), 0);
      if (count + raw > mostPoints) throw new RangeError(`One call's shapes hold at most ${mostPoints} points, and these have more.`);
      const built = build(shape, index);
      count += (built.triangles.length + built.lines.length + built.points.length) / 3;
      if (count > mostPoints) throw new RangeError(`One call's shapes hold at most ${mostPoints} points, and these have more.`);
      return built;
    });
    const frame = frameOf(args.frame);
    use('scene');
    if (shapes.some((shape) => shape.copy !== null)) {
      const manager = use('copies') as Manager;
      const { viewer } = use('scene') as Scene;
      for (const shape of shapes) if (shape.copy !== null) checkCopy(manager, viewer, shape.copy);
    }
    return { shapes, frame };
  }
  // Without `places`, it works anywhere.
  type Fn = { places?: Place[]; needs: string[]; run: (args: Any, owner: string) => unknown };
  const functions: Record<string, Fn> = {
    'view.addShapes': {
      places,
      needs: ['scene'],
      run: (args, owner) =>
        shownOrLater('view.addShapes', owner, () => {
          const { shapes, frame } = planned(args);
          const id = `shapes${++made}`;
          const group: Group = { owner, shapes, frame, element: null, copies: [], shaped: 0, moved: 0 };
          groups.set(id, group);
          try {
            show(group, use('scene') as Scene);
          } catch (error) {
            erase(id);
            throw error;
          }
          return { id };
        }),
    },
    'view.updateShapes': {
      places,
      needs: ['scene'],
      run: (args, owner) => {
        const turn = ++turns;
        return shownOrLater('view.updateShapes', owner, () => {
          const group = owned(args, owner);
          const before = { shapes: group.shapes, frame: group.frame, shaped: group.shaped, moved: group.moved };
          // Without a frame, or moved since it was asked for, it stays where it is; changed since, it
          // keeps its newer shapes.
          const placed = args.frame !== undefined && group.moved < turn;
          const shaped = group.shaped < turn;
          if (!placed && !shaped) return;
          const next = shaped ? planned(args) : { shapes: group.shapes, frame: frameOf(args.frame) };
          Object.assign(group, {
            shapes: shaped ? next.shapes : group.shapes,
            frame: placed ? next.frame : group.frame,
            shaped: shaped ? turn : group.shaped,
            moved: placed ? turn : group.moved,
          });
          try {
            show(group, use('scene') as Scene);
          } catch (error) {
            // Shows what it showed before, or ends: never half of each.
            Object.assign(group, before);
            try {
              show(group, use('scene') as Scene);
            } catch {
              erase(group.id);
            }
            throw error;
          }
        });
      },
    },
    'view.moveShapes': {
      places,
      needs: ['scene'],
      run: (args, owner) => {
        const group = owned(args, owner);
        if (args.frame === undefined) throw new RangeError('Give the frame to move the shapes to.');
        const frame = frameOf(args.frame);
        const scene = use('scene') as Scene;
        const placeAt = (at: Float64Array | null) => {
          group.element?.setTransform(at);
          for (const copy of group.copies) placeCopy(copy, at, scene);
        };
        const before = group.frame;
        try {
          placeAt(frame);
          Object.assign(group, { frame, moved: ++turns });
        } catch (error) {
          // Back where it was, or gone: never part of it in each place.
          try {
            placeAt(before);
          } catch {
            erase(group.id);
          }
          throw error;
        }
        scene.viewer.requestDraw();
      },
    },
    // Gone already is as good as removed, wherever it is asked for.
    'view.removeShapes': {
      needs: [],
      run: (args, owner) => {
        // Gone already is as good as removed.
        if (typeof args.id === 'string' && groups.get(args.id)?.owner === owner) erase(args.id);
      },
    },
  };

  world.endsEffects((owner) => {
    for (const [id, group] of groups) if (owner === '' || group.owner === owner) erase(id);
    unstick();
    try {
      (use('scene') as Scene).viewer.requestDraw();
    } catch {
      // No view to draw again.
    }
  });

  world.add({
    pieces,
    functions: Object.fromEntries(
      Object.entries(functions).map(([name, fn]): [string, ToolkitFunction] => [
        name,
        {
          // Shapes are the caller's, and end when it stops or the tab leaves its place.
          owner: 'effect',
          ...(fn.places ? { places: fn.places } : {}),
          needs: fn.needs,
          run: (args) => {
            if (typeof args.owner !== 'string' || args.owner === '') throw new RangeError('The caller was not given.');
            sameTab();
            return fn.run(args, args.owner);
          },
        },
      ]),
    ),
  });
}
