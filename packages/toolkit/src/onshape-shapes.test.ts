import { describe, expect, it } from 'vitest';
import { pageWorld } from './onshape-base.ts';
import { shapesKit } from './onshape-shapes.ts';

// The shapes kit on a base of its own.
// The view has drawn the model unless a test says otherwise.
const onshapeShapes = (root: unknown, off: string[] = [], drawn: (what: string, owner?: string) => Promise<void> = () => Promise.resolve()) => {
  const world = pageWorld(root);
  for (const piece of off) world.off.set(piece, 'Not found.');
  shapesKit(world, drawn);
  return {
    selfTest: () => world.selfTest().filter((check) => check.piece === 'scene' || check.piece === 'copies'),
    call: (name: string, args: { owner?: string } & Record<string, unknown>) => world.call(name, args),
  };
};

// Plain objects with the shapes the shapes kit looks for in Onshape's renderer. They test cadflow's own
// rules: what is drawn where, who owns it, and that it all goes. Whether Onshape's page has these
// shapes is checked against the real page by the shapes scenario.
function page(elementType = 0) {
  type Mesh = {
    primitiveType: number;
    points: Float32Array;
    indices: Int32Array;
    normals?: Float32Array;
    colors?: Uint8Array;
    primitiveSizes?: Float32Array;
    vertexCount(): number;
  };
  const P = { POINTS: 0, LINES: 1, TRIANGLES: 3, TRIANGLE_STRIP: 4, SILHOUETTES: 5 };
  const elements = new Set<UIElement>();
  const occurrences = new Map<number, { transform: Float64Array | null; isolated: boolean; isHiddenFromPick: boolean; visibility?: number }>();
  const names = new Map<string, number>();
  // In an Assembly, instance inst1 is drawn at occurrence 16, 100 mm along x, and sub1 is a
  // sub-assembly whose instance a1 is drawn at occurrence 17, 50 mm along y.
  if (elementType === 1) {
    names.set('inst1', 16);
    occurrences.set(16, { transform: new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.1, 0, 0, 1]), isolated: false, isHiddenFromPick: false });
    names.set('sub1.a1', 17);
    occurrences.set(17, { transform: new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0.05, 0, 1]), isolated: false, isHiddenFromPick: false });
  }
  let nextId = 100;
  let draws = 0;
  const viewer = {
    requestDraw: () => draws++,
    getOccurrenceIdManager: () => ({
      getOrCreateIdForName: (name: string) => names.get(name) ?? (names.set(name, nextId), nextId++),
      getNameForId: (id: number) => [...names].find(([, n]) => n === id)?.[0],
    }),
    getOccurrenceDataManager: () => ({
      setOccurrenceTransform: (id: number, transform: Float64Array) => {
        const data = occurrences.get(id) ?? { transform: null, isolated: false, isHiddenFromPick: false, setIsolated: (on: boolean) => (data.isolated = on) };
        data.transform = transform;
        occurrences.set(id, data);
        return data;
      },
      getOccurrenceData: (id: number) => occurrences.get(id),
      destroyOccurrenceData: (id: number) => occurrences.delete(id),
    }),
    getEventDispatcher: () => ({
      on: (name: string, fn: () => void) => listeners.add([name, fn]),
      off: (name: string, fn: () => void) => listeners.forEach((l) => l[1] === fn && listeners.delete(l)),
    }),
    getModelViewManagers: () => ({ getManager: () => manager }),
  };
  const listeners = new Set<[string, () => void]>();
  class UIElement {
    meshes = new Map<string, { mesh: Mesh; properties: Record<string, unknown> }>();
    transform: ArrayLike<number> | null = null;
    removed = false;
    constructor(public owner: unknown) {
      elements.add(this);
    }
    updateMeshIncrement(name: string, _selection: string, mesh: Mesh, properties: Record<string, unknown>) {
      this.meshes.set(name, { mesh, properties });
    }
    removeMeshIncrements() {
      this.meshes.clear();
    }
    setTransform(transform: ArrayLike<number> | null) {
      this.transform = transform;
    }
    remove() {
      this.removed = true;
      elements.delete(this);
    }
  }
  class MeshIncrement implements Mesh {
    normals?: Float32Array;
    colors?: Uint8Array;
    primitiveSizes?: Float32Array;
    constructor(
      public primitiveType: number,
      public points: Float32Array,
      public indices: Int32Array,
    ) {}
    // As Onshape's: a wide line is laid out at two vertices a point.
    vertexCount() {
      return (this.points.length / 3) * (this.primitiveType === P.LINES ? 2 : 1);
    }
  }
  class NodeProperties {
    constructor(properties: Record<string, unknown>) {
      Object.assign(this, properties);
    }
    cloneAndModify(changes: Record<string, unknown>) {
      return new NodeProperties({ ...this, ...changes });
    }
  }
  class Style {
    attributeSettings = { map: new Map<unknown, unknown>() };
    copyFrom(other: Style) {
      this.attributeSettings.map = new Map(other.attributeSettings.map);
    }
    setAttribute(key: unknown, value: unknown) {
      this.attributeSettings.map.set(key, value);
    }
  }
  type Node = {
    id: string;
    children: Node[];
    parent?: Node;
    properties?: NodeProperties;
    added: unknown[][];
    nodeOccurrences?: { map: Map<number, { styledRanges: { style: Style; meshRanges: unknown }[] }> };
    addChild(node: Node): void;
    remove(): void;
    addOccurrenceGeometryToNode(...args: unknown[]): void;
    getPrimitiveType(): number;
    isFaces(): boolean;
  };
  const node = (id: string, primitiveType = -1): Node => {
    const made: Node = {
      id,
      children: [],
      added: [],
      addChild: (child) => (made.children.push(child), (child.parent = made)),
      remove: () => made.parent && made.parent.children.splice(made.parent.children.indexOf(made), 1),
      addOccurrenceGeometryToNode: (...args) => made.added.push(args),
      getPrimitiveType: () => primitiveType,
      isFaces: () => primitiveType === P.TRIANGLES || primitiveType === P.TRIANGLE_STRIP,
    };
    return made;
  };
  // Part JID of the Part Studio, drawn as Onshape draws it: its faces in their color, and its edges.
  const color = { name: 'aVertexColor' };
  const partColor = [0.6, 0.8, 0.9, 1];
  const leaf = (primitiveType: number, styled: boolean) => {
    const made = node(`leaf${primitiveType}`, primitiveType);
    const style = new Style();
    if (styled) style.setAttribute(color, partColor);
    made.properties = new NodeProperties({ primitiveType, isPickable: true });
    made.nodeOccurrences = { map: new Map([16, 17].map((occurrence) => [occurrence, { styledRanges: [{ style, meshRanges: `ranges${primitiveType}` }] }])) };
    return made;
  };
  const elementRoot = node('element.');
  const bodies = node('body_component.');
  elementRoot.addChild(bodies);
  bodies.addChild(leaf(P.TRIANGLE_STRIP, true));
  bodies.addChild(leaf(P.LINES, false));
  const shared = node('sharedBodies');
  const manager = {
    getElementRootNode: () => elementRoot,
    getSharedBodyNode: () => shared,
    getDisplayedPartStudio: () => (elementType === 0 ? { bodyComponent: { partStudioBodyIdToOccurrenceId: { JID: 16 } } } : null),
  };
  let elementId = 'e1';
  let workspaceId = 'w1';
  const element = { get: (key: string) => ({ elementId, elementType })[key] };
  const root = {
    btTs: {
      ui: {
        model: {
          document: {
            Model: {
              getOpenDocumentModel: () => ({ get: (key: string) => (key === 'workspaceId' ? workspaceId : undefined), getActiveElement: () => element }),
            },
          },
        },
      },
      graphics: {
        viewer: { getActiveViewer: () => viewer },
        camera: { UIElement, MeshIncrement, NodeProperties, Node: class {}, PrimitiveType: P },
      },
    },
  };
  // The Node class copies make their own nodes with.
  root.btTs.graphics.camera.Node = function (this: unknown, id: string) {
    return node(id);
  } as unknown as typeof root.btTs.graphics.camera.Node;
  const fire = (name: string) => [...listeners].filter(([n]) => n === name).forEach(([, fn]) => fn());
  return {
    root,
    elements,
    occurrences,
    names,
    shared,
    bodies,
    leaf,
    P,
    color,
    fire,
    listeners,
    showTab: (id: string) => (elementId = id),
    showWorkspace: (id: string) => (workspaceId = id),
    draws: () => draws,
  };
}

const first = <T>(set: Set<T>) => [...set][0]!;

describe('onshapeShapes', () => {
  it('draws triangles, lines and points in model millimeters, in its color, where clicks pass through', () => {
    const p = page();
    const kit = onshapeShapes(p.root);
    const answer = kit.call('view.addShapes', {
      owner: 'acme.bolt',
      shapes: [
        {
          triangles: [
            [0, 0, 0],
            [10, 0, 0],
            [0, 10, 0],
          ],
          lines: [
            [0, 0, 0],
            [0, 0, 20],
          ],
          points: [[5, 5, 5]],
          color: '#ff0000',
          opacity: 0.5,
          width: 4,
        },
      ],
    });
    expect(answer).toEqual({ value: { id: expect.any(String) } });
    expect(p.elements.size).toBe(1);
    const meshes = [...first(p.elements).meshes.values()];
    expect(meshes.map((m) => m.mesh.primitiveType).sort()).toEqual([p.P.POINTS, p.P.LINES, p.P.TRIANGLES].sort());
    const triangles = meshes.find((m) => m.mesh.primitiveType === p.P.TRIANGLES)!;
    expect(triangles.mesh.points).toEqual(new Float32Array([0, 0, 0, 0.01, 0, 0, 0, 0.01, 0]));
    // A face's normal, and its color at every vertex.
    expect(Array.from(triangles.mesh.normals!)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    expect(Array.from(triangles.mesh.colors!.slice(0, 4))).toEqual([255, 0, 0, 128]);
    expect(triangles.properties).toMatchObject({ isPickable: false, primitivesHaveTransparency: true });
    const lines = meshes.find((m) => m.mesh.primitiveType === p.P.LINES)!;
    // Wide lines have more vertices than points: every one is colored and sized.
    expect(lines.mesh.colors!.length).toBe(4 * lines.mesh.vertexCount());
    expect(Array.from(lines.mesh.primitiveSizes!)).toEqual([4, 4, 4, 4]);
  });

  it('places shapes by their frame, moves them without drawing them again, and updates them in place', () => {
    const p = page();
    const kit = onshapeShapes(p.root);
    const { id } = (
      kit.call('view.addShapes', {
        owner: 'acme.bolt',
        shapes: { line: { from: [0, 0, 0], to: [0, 0, 10] } },
        frame: { origin: [10, 20, 30], z: [1, 0, 0] },
      }) as { value: { id: string } }
    ).value;
    const element = first(p.elements);
    // Columns x, y, z and the origin, in meters: z along the model's x.
    expect(Array.from(element.transform!).slice(8, 11)).toEqual([1, 0, 0]);
    expect(Array.from(element.transform!).slice(12)).toEqual([0.01, 0.02, 0.03, 1]);
    const meshes = element.meshes.get('shape0-lines')!.mesh;
    expect(kit.call('view.moveShapes', { owner: 'acme.bolt', id, frame: { origin: [0, 0, 5] } })).toEqual({ value: undefined });
    expect(Array.from(element.transform!).slice(12)).toEqual([0, 0, 0.005, 1]);
    expect(element.meshes.get('shape0-lines')!.mesh).toBe(meshes);
    expect(kit.call('view.moveShapes', { owner: 'acme.bolt', id })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(
      kit.call('view.updateShapes', {
        owner: 'acme.bolt',
        id,
        shapes: [
          {
            triangles: [
              [0, 0, 0],
              [1, 0, 0],
              [0, 1, 0],
            ],
            color: '#00ff00',
          },
        ],
      }),
    ).toEqual({ value: undefined });
    expect(p.elements.size).toBe(1);
    expect([...element.meshes.keys()]).toEqual(['shape0-triangles']);
    expect(Array.from(element.meshes.get('shape0-triangles')!.mesh.colors!.slice(0, 4))).toEqual([0, 255, 0, 255]);
    // An update with no frame leaves the shapes where they are, and one with a frame moves it.
    expect(Array.from(element.transform!).slice(12)).toEqual([0, 0, 0.005, 1]);
    kit.call('view.updateShapes', {
      owner: 'acme.bolt',
      id,
      shapes: [
        {
          triangles: [
            [0, 0, 0],
            [1, 0, 0],
            [0, 1, 0],
          ],
        },
      ],
      frame: { origin: [1, 0, 0] },
    });
    expect(Array.from(element.transform!).slice(12)).toEqual([0.001, 0, 0, 1]);
  });

  it("takes the model's x for a frame without one, square to z, and its y only when z is along x", () => {
    const p = page();
    const kit = onshapeShapes(p.root);
    const line = { line: { from: [0, 0, 0], to: [0, 0, 1] } };
    kit.call('view.addShapes', { owner: 'acme.bolt', shapes: line, frame: { origin: [0, 0, 0], z: [3, 0, 1] } });
    const tilted = Array.from(first(p.elements).transform!);
    // x lies in the plane of the model's x and the tilted z, not along the model's y.
    expect(tilted[1]).toBeCloseTo(0);
    expect(tilted[0]).toBeGreaterThan(0);
    kit.call('view.endEffects', {});
    kit.call('view.addShapes', { owner: 'acme.bolt', shapes: line, frame: { origin: [0, 0, 0], z: [1, 0, 0] } });
    expect(Array.from(first(p.elements).transform!).slice(0, 3)).toEqual([0, 1, 0]);
  });

  it("keeps each caller's shapes its own, and takes them away when the caller ends or another tab shows", () => {
    const p = page();
    const kit = onshapeShapes(p.root);
    const shape = { line: { from: [0, 0, 0], to: [1, 1, 1] } };
    const one = (kit.call('view.addShapes', { owner: 'acme.one', shapes: shape }) as { value: { id: string } }).value.id;
    kit.call('view.addShapes', { owner: 'acme.two', shapes: shape });
    expect(kit.call('view.moveShapes', { owner: 'acme.two', id: one, frame: { origin: [0, 0, 0] } })).toMatchObject({ error: { code: 'not-found' } });
    // Another caller's remove leaves it, and the owner's own takes it away; again is no error.
    expect(kit.call('view.removeShapes', { owner: 'acme.two', id: one })).toEqual({ value: undefined });
    expect(p.elements.size).toBe(2);
    kit.call('view.endEffects', { owner: 'acme.one' });
    expect(p.elements.size).toBe(1);
    kit.call('view.addShapes', { owner: 'acme.one', shapes: shape });
    p.showTab('e2');
    kit.call('view.addShapes', { owner: 'acme.one', shapes: shape });
    expect(p.elements.size).toBe(1);
    kit.call('view.endEffects', {});
    expect(p.elements.size).toBe(0);
    // Another workspace of the same tab holds other things under the same ids.
    const kept = (kit.call('view.addShapes', { owner: 'acme.one', shapes: shape }) as { value: { id: string } }).value.id;
    p.showWorkspace('w2');
    expect(kit.call('view.moveShapes', { owner: 'acme.one', id: kept, frame: { origin: [0, 0, 0] } })).toMatchObject({ error: { code: 'not-found' } });
    expect(p.elements.size).toBe(0);
  });

  it('draws a copy of a part from its own ranges at an occurrence of its own, see-through in a color, and fills it again after a rebuild', () => {
    const p = page();
    const kit = onshapeShapes(p.root);
    const { id } = (
      kit.call('view.addShapes', { owner: 'acme.bolt', shapes: [{ copy: 'JID', opacity: 0.4 }], frame: { origin: [50, 0, 0] } }) as { value: { id: string } }
    ).value;
    // Copies draw no interface element of their own.
    expect(p.elements.size).toBe(0);
    const [occurrence] = [...p.occurrences.values()];
    expect(occurrence).toMatchObject({ isolated: true, isHiddenFromPick: true });
    expect(Array.from(occurrence!.transform!).slice(12)).toEqual([0.05, 0, 0, 1]);
    const copied = () =>
      p.shared.children[0]!.children[0]!.added as [
        { isPickable: boolean; primitivesHaveTransparency?: boolean },
        unknown,
        { attributeSettings: { map: Map<unknown, unknown> } } | null,
        string,
      ][];
    expect(copied().map(([, , , ranges]) => ranges)).toEqual(['ranges4', 'ranges1']);
    const [faces, edges] = copied() as [NonNullable<ReturnType<typeof copied>[number]>, NonNullable<ReturnType<typeof copied>[number]>];
    expect(faces[0]).toMatchObject({ isPickable: false, primitivesHaveTransparency: true });
    // The part's own color, at the opacity asked for.
    expect(faces[2]!.attributeSettings.map.get(p.color)).toEqual([0.6, 0.8, 0.9, 0.4]);
    // Edges keep their own look, see-through too.
    expect(edges[0]).toMatchObject({ isPickable: false, primitivesHaveTransparency: true });
    // Onshape draws the part again from new ranges after a rebuild: the copy follows.
    p.bodies.children.splice(0, 2, p.leaf(p.P.TRIANGLE_STRIP, true));
    p.fire('BODIES_LOADED');
    expect(copied().map(([, , , ranges]) => ranges)).toEqual(['ranges4']);
    kit.call('view.removeShapes', { owner: 'acme.bolt', id });
    expect(p.shared.children).toEqual([]);
    expect(p.occurrences.size).toBe(0);
    expect(p.listeners.size).toBe(0);
  });

  it('takes a copy off the view later when it could not be taken off at first, and never reuses it', () => {
    const p = page();
    const kit = onshapeShapes(p.root);
    const copy = { owner: 'acme.bolt', shapes: { copy: 'JID' } };
    const { id } = (kit.call('view.addShapes', copy) as { value: { id: string } }).value;
    const broken = p.shared.children[0]!;
    const detach = broken.remove;
    broken.remove = () => {
      throw new Error('cannot detach');
    };
    kit.call('view.removeShapes', { owner: 'acme.bolt', id });
    expect(p.shared.children).toEqual([broken]);
    broken.remove = detach;
    kit.call('view.endEffects', { owner: 'acme.bolt' });
    expect(p.shared.children).toEqual([]);
    expect(p.occurrences.size).toBe(0);
    kit.call('view.addShapes', copy);
    expect(p.shared.children[0]).not.toBe(broken);
  });

  it('refuses a mesh over the point limit before building it', () => {
    const kit = onshapeShapes(page().root);
    const triangles = Array.from({ length: 1_000_002 }, () => [0, 0, 0]);
    expect(kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { triangles } })).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringMatching(/at most 1000000 points/) },
    });
  });

  it('never hands out again a copy whose drawing could not be cleared', () => {
    const p = page();
    const kit = onshapeShapes(p.root);
    const copy = { owner: 'acme.bolt', shapes: { copy: 'JID' } };
    const { id } = (kit.call('view.addShapes', copy) as { value: { id: string } }).value;
    const broken = p.shared.children[0]!;
    broken.children[0]!.remove = () => {
      throw new Error('cannot clear old geometry');
    };
    kit.call('view.removeShapes', { owner: 'acme.bolt', id });
    expect(p.shared.children).toEqual([]);
    expect(kit.call('view.addShapes', copy)).toMatchObject({ value: { id: expect.any(String) } });
    expect(p.shared.children).toHaveLength(1);
    expect(p.shared.children[0]).not.toBe(broken);
  });

  it('draws a copy again at the occurrences it used before, so adding it again at every move makes none new', () => {
    const p = page();
    const kit = onshapeShapes(p.root);
    const { id } = (kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { copy: 'JID' } }) as { value: { id: string } }).value;
    const used = new Set(p.names.keys());
    for (let i = 0; i < 5; i++)
      kit.call('view.updateShapes', { owner: 'acme.bolt', id, shapes: [{ copy: 'JID', opacity: 0.5 }, { line: { from: [0, 0, 0], to: [i + 1, 0, 0] } }] });
    kit.call('view.removeShapes', { owner: 'acme.bolt', id });
    kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { copy: 'JID' } });
    expect(new Set(p.names.keys())).toEqual(used);
    expect(p.shared.children).toHaveLength(1);
  });

  it("leaves Onshape's own occurrence alone when another tab gave a spare one's number to it", () => {
    const p = page();
    const kit = onshapeShapes(p.root);
    kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { copy: 'JID' } });
    const [name, before] = [...p.names][0]!;
    // Another tab shows: Onshape numbers its occurrences again, and the copy's old number is a part's.
    p.showTab('e2');
    p.names.set(name, 200);
    p.names.set('body.part', before);
    const part = { transform: null, isolated: false, isHiddenFromPick: false };
    p.occurrences.set(before, part);
    kit.call('view.endEffects', {});
    kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { copy: 'JID' } });
    expect(p.occurrences.get(before)).toBe(part);
    expect(part).toEqual({ transform: null, isolated: false, isHiddenFromPick: false });
    expect(p.occurrences.get(200)).toMatchObject({ isolated: true, isHiddenFromPick: true });
  });

  it('copies a sub-assembly with all that is inside it, and an instance inside one by its path', async () => {
    const p = page(1);
    const kit = onshapeShapes(p.root);
    const transforms = () => [...p.occurrences].filter(([key]) => key >= 100).map(([, data]) => Array.from(data.transform!).slice(12, 15));
    kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { copy: 'sub1' }, frame: { origin: [0, 0, 10] } });
    expect(transforms()).toEqual([[0, 0.05, 0.01]]);
    kit.call('view.endEffects', {});
    kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { copy: ['sub1', 'a1'] } });
    expect(transforms()).toEqual([[0, 0.05, 0]]);
    expect(await kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { copy: ['sub1', 'a2'] } })).toMatchObject({ error: { code: 'not-found' } });
    expect(kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { copy: ['sub1.a1'] } })).toMatchObject({ error: { code: 'invalid-args' } });
    // What the model hides, the copy hides too.
    p.occurrences.get(17)!.visibility = 0;
    expect(await kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { copy: 'sub1' } })).toMatchObject({ error: { code: 'not-found' } });
  });

  it("draws a copy of an Assembly's instance where the instance is, moved by the frame", () => {
    const p = page(1);
    const kit = onshapeShapes(p.root);
    const { id } = (kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { copy: 'inst1' }, frame: { origin: [0, 0, 10] } }) as { value: { id: string } })
      .value;
    const copy = () => [...p.occurrences].find(([key]) => key >= 100)![1];
    expect(Array.from(copy().transform!).slice(12)).toEqual([0.1, 0, 0.01, 1]);
    // Moving it moves the copy alone, without filling it again.
    const filled = p.shared.children[0]!.children[0];
    kit.call('view.moveShapes', { owner: 'acme.bolt', id, frame: { origin: [0, 5, 0] } });
    expect(Array.from(copy().transform!).slice(12)).toEqual([0.1, 0.005, 0, 1]);
    expect(p.shared.children[0]!.children[0]).toBe(filled);
  });

  it('copies an instance the view draws a moment later, as just after a change inserts it, once the view shows the model as it is', async () => {
    let draw = () => {};
    const p = page(1);
    p.occurrences.get(17)!.visibility = 0;
    const answer = onshapeShapes(p.root, [], () => new Promise((resolve) => (draw = resolve))).call('view.addShapes', {
      owner: 'acme.bolt',
      shapes: { copy: 'sub1' },
    });
    p.occurrences.get(17)!.visibility = 1;
    draw();
    expect(await answer).toMatchObject({ value: { id: expect.any(String) } });
  });

  it('waits for the view on behalf of its caller, so a caller that stops while its copy waits adds nothing', async () => {
    let stop = () => {};
    const owners: (string | undefined)[] = [];
    const p = page(1);
    p.occurrences.get(17)!.visibility = 0;
    const kit = onshapeShapes(
      p.root,
      [],
      (_what, owner) => new Promise((_resolve, reject) => ((stop = () => reject(new Error('stopped'))), owners.push(owner))),
    );
    const answer = kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { copy: 'sub1' } });
    expect(owners).toEqual(['acme.bolt']);
    p.occurrences.get(17)!.visibility = 1;
    stop();
    expect(await answer).toMatchObject({ error: expect.anything() });
  });

  it('lands an update that waited for the view where a later move put it, whatever a refused update in between asked', async () => {
    let draw = () => {};
    const p = page(1);
    const kit = onshapeShapes(p.root, [], () => new Promise((resolve) => (draw = resolve)));
    const { id } = (kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { line: { from: [0, 0, 0], to: [0, 0, 10] } } }) as { value: { id: string } })
      .value;
    const element = first(p.elements);
    p.occurrences.get(17)!.visibility = 0;
    const waited = kit.call('view.updateShapes', {
      owner: 'acme.bolt',
      id,
      shapes: [
        { copy: 'sub1' },
        {
          triangles: [
            [0, 0, 0],
            [1, 0, 0],
            [0, 1, 0],
          ],
        },
      ],
      frame: { origin: [0, 0, 5] },
    });
    expect(kit.call('view.updateShapes', { owner: 'acme.bolt', id, shapes: [] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(kit.call('view.moveShapes', { owner: 'acme.bolt', id, frame: { origin: [0, 3, 0] } })).toEqual({ value: undefined });
    p.occurrences.get(17)!.visibility = 1;
    draw();
    expect(await waited).toEqual({ value: undefined });
    expect([...element.meshes.keys()]).toEqual(['shape0-triangles']);
    expect(Array.from(element.transform!).slice(12)).toEqual([0, 0.003, 0, 1]);
  });

  it('moves shapes where an update that waited for the view asked, though a later update without a frame landed first', async () => {
    let draw = () => {};
    const p = page(1);
    const kit = onshapeShapes(p.root, [], () => new Promise((resolve) => (draw = resolve)));
    const { id } = (kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { line: { from: [0, 0, 0], to: [0, 0, 10] } } }) as { value: { id: string } })
      .value;
    const element = first(p.elements);
    p.occurrences.get(17)!.visibility = 0;
    const waited = kit.call('view.updateShapes', { owner: 'acme.bolt', id, shapes: [{ copy: 'sub1' }], frame: { origin: [0, 0, 5] } });
    expect(
      kit.call('view.updateShapes', {
        owner: 'acme.bolt',
        id,
        shapes: [
          {
            triangles: [
              [0, 0, 0],
              [1, 0, 0],
              [0, 1, 0],
            ],
          },
        ],
      }),
    ).toEqual({ value: undefined });
    p.occurrences.get(17)!.visibility = 1;
    draw();
    expect(await waited).toEqual({ value: undefined });
    expect([...element.meshes.keys()]).toEqual(['shape0-triangles']);
    expect(Array.from(element.transform!).slice(12)).toEqual([0, 0, 0.005, 1]);
  });

  it('refuses a copy of something the tab on screen does not show once it shows the model as it is', async () => {
    let draw = () => {};
    const waited: string[] = [];
    const answer = onshapeShapes(page().root, [], (what) => new Promise((resolve) => ((draw = resolve), waited.push(what)))).call('view.addShapes', {
      owner: 'acme.bolt',
      shapes: { copy: 'NOPE' },
    });
    expect(waited).toEqual(['view.addShapes']);
    draw();
    expect(await answer).toMatchObject({ error: { code: 'not-found' } });
    expect(await onshapeShapes(page(1).root).call('view.addShapes', { owner: 'acme.bolt', shapes: { copy: 'JID' } })).toMatchObject({
      error: { code: 'not-found' },
    });
    expect(onshapeShapes(page(1).root).call('view.addShapes', { owner: 'acme.bolt', shapes: { line: { from: [0, 0, 0], to: [1, 1, 1] } } })).toMatchObject({
      value: { id: expect.any(String) },
    });
    expect(onshapeShapes(page(3).root).call('view.addShapes', { owner: 'acme.bolt', shapes: { line: { from: [0, 0, 0], to: [1, 1, 1] } } })).toMatchObject({
      error: { code: 'wrong-place' },
    });
  });

  it('says what is wrong with a shape and draws nothing of the call', () => {
    const p = page();
    const kit = onshapeShapes(p.root);
    const refused = (shapes: unknown, frame?: unknown) => kit.call('view.addShapes', { owner: 'acme.bolt', shapes, frame });
    expect(refused([])).toMatchObject({ error: { code: 'invalid-args' } });
    expect(refused({ line: { from: [0, 0, 0], to: [0, 0, 'up'] } })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(
      refused({
        triangles: [
          [0, 0, 0],
          [1, 0, 0],
        ],
      }),
    ).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('give 3 for each') } });
    expect(
      refused({
        line: { from: [0, 0, 0], to: [1, 1, 1] },
        triangles: [
          [0, 0, 0],
          [1, 0, 0],
          [0, 1, 0],
        ],
      }),
    ).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('one shape') } });
    expect(refused({ teapot: {} })).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('teapot') } });
    expect(refused({ line: { from: [0, 0, 0], to: [1, 0, 0] }, color: 'red' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(refused({ line: { from: [0, 0, 0], to: [1, 0, 0] } }, { origin: [0, 0, 0], z: [0, 0, 1], x: [0, 0, 2] })).toMatchObject({
      error: { code: 'invalid-args' },
    });
    // A mesh too big is refused before it is built.
    expect(refused({ points: Array.from<number[]>({ length: 1_000_001 }).fill([0, 0, 0]) })).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('at most') },
    });
    expect(p.elements.size).toBe(0);
    expect(kit.call('view.addShapes', { shapes: { line: { from: [0, 0, 0], to: [1, 0, 0] } } })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it("turns shapes off alone when Onshape's renderer is not as cadflow expects", () => {
    const p = page();
    const kit = onshapeShapes(p.root, ['scene']);
    expect(kit.selfTest()).toEqual([expect.objectContaining({ piece: 'scene', ok: false }), expect.objectContaining({ piece: 'copies', ok: false })]);
    expect(kit.call('view.addShapes', { owner: 'acme.bolt', shapes: { line: { from: [0, 0, 0], to: [1, 0, 0] } } })).toMatchObject({
      error: { code: 'not-available' },
    });
    expect(kit.call('view.removeShapes', { owner: 'acme.bolt', id: 'shapes1' })).toEqual({ value: undefined });
    const copiesOff = onshapeShapes(page().root, ['copies']);
    expect(copiesOff.call('view.addShapes', { owner: 'acme.bolt', shapes: { copy: 'JID' } })).toMatchObject({ error: { code: 'not-available' } });
    expect(copiesOff.call('view.addShapes', { owner: 'acme.bolt', shapes: { line: { from: [0, 0, 0], to: [1, 0, 0] } } })).toMatchObject({
      value: { id: expect.any(String) },
    });
  });
});
