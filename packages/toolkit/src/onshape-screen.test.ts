import { describe, expect, it } from 'vitest';
import { Missing, pageWorld, type ToolkitFunction } from './onshape-base.ts';
import { dialogsKit } from './onshape-dialogs.ts';
import { screenKit } from './onshape-screen.ts';

// The screen on the toolkit's base, with `readers` standing in for the page's own geometry reads.
const onshapeScreen = (root: unknown, readers: Record<string, ToolkitFunction> = {}) => {
  const world = pageWorld(root);
  world.add({ functions: readers });
  return { ...screenKit(world, dialogsKit(world)), selfTest: world.selfTest, call: world.call };
};

// A document area as Onshape keeps one: its width set inline.
function area(width: number) {
  const style: Record<string, string> = { width: `${width}px` };
  return {
    style,
    getAttribute: (name: string) =>
      name === 'style'
        ? Object.entries(style)
            .map(([key, value]) => `${key}: ${value};`)
            .join(' ')
        : null,
    getBoundingClientRect: () => ({ left: 0, top: 40, width: Number.parseFloat(style.width ?? '0'), height: 600 }),
  };
}

// A page whose document area the test swaps, and whose changes it announces as the page would.
function page() {
  const state = { current: area(1000) as ReturnType<typeof area> | null };
  const watchers: (() => void)[] = [];
  const resized: string[] = [];
  const root = {
    addEventListener: () => {},
    document: {
      querySelector: (selector: string) => (selector.includes('document-content-container') ? state.current : null),
      querySelectorAll: () => [],
      createElement: () => ({}),
      body: null,
      documentElement: {},
    },
    MutationObserver: class {
      readonly #fn: () => void;
      constructor(fn: () => void) {
        this.#fn = fn;
      }
      observe() {
        watchers.push(this.#fn);
      }
      disconnect() {
        const at = watchers.indexOf(this.#fn);
        if (at >= 0) watchers.splice(at, 1);
      }
    },
    requestAnimationFrame: (fn: () => void) => fn(),
    // The 3D view, which draws again at the size its area has when told.
    btTs: { graphics: { viewer: { getActiveViewer: () => ({ onResize: () => resized.push(state.current?.style.width ?? 'none') }) } } },
  };
  return { state, resized, screen: onshapeScreen(root), changed: () => [...watchers].forEach((fn) => fn()) };
}

describe('onshapeScreen.makeRoom', () => {
  it('narrows an area Onshape makes anew while a panel is open, and gives the old one its room back', () => {
    const { state, screen, changed } = page();
    const first = state.current!;
    screen.makeRoom(320);
    expect(first.style.width).toBe('680px');
    state.current = area(1000);
    changed();
    expect(state.current.style.width).toBe('680px');
    expect(first.style.width).toBe('1000px');
    screen.makeRoom(0);
    expect(state.current.style.width).toBe('1000px');
  });

  it('gives the room back when the last panel closes, even with no area on the page then', () => {
    const { state, screen, resized } = page();
    const first = state.current!;
    screen.makeRoom(320);
    expect(resized).toEqual(['680px']);
    state.current = null;
    screen.makeRoom(0);
    expect(first.style.width).toBe('1000px');
    // The view is told, so it draws across the whole area again.
    expect(resized).toHaveLength(2);
  });
});

describe('onshapeScreen.makeRoom, other styles', () => {
  it('takes no more room when Onshape writes another property of the area', () => {
    const { state, screen, changed } = page();
    const first = state.current!;
    screen.makeRoom(320);
    first.style.left = '0px';
    changed();
    expect(first.style.width).toBe('680px');
    // Onshape setting a new width is taken from as before.
    first.style.width = '1200px';
    changed();
    expect(first.style.width).toBe('880px');
  });
});

// btTs is Onshape's own namespace and may go in a release. The screen then says which piece it
// cannot find.
describe('onshapeScreen without btTs', () => {
  it('says which piece is missing', async () => {
    const screen = onshapeScreen({
      addEventListener: () => {},
      document: { querySelector: () => null, querySelectorAll: () => [], createElement: () => ({}), body: null, documentElement: {} },
    });
    expect(await screen.geometry('x')).toEqual({ error: { code: 'not-available', message: expect.stringContaining('could not find the hover') } });
    expect(screen.pointAt(1, 1)).toEqual({ error: { code: 'not-available', message: expect.stringContaining('could not find the pointDepth') } });
  });
});

// Entries of Onshape's selection lists, with the fields the reads use. `type` is Onshape's kind of
// selection: 0 a face, edge or vertex, 1 a feature, 2 a part, 3 an instance, 7 a mate, 9 a point on an edge.
const face = (id: string, extra: Record<string, unknown> = {}) => ({
  selectionId: id,
  type: 0,
  entityMetaData: {
    bodyId: 'JID',
    bodyMetaData: { type: 0 },
    featureIds: ['Fextrude'],
    geometries: [{ surfaceType: 0, surfaceParameters: [0.02, 0.01, 0.025, 0, 0, 1], flipComputedNormals: false }],
  },
  ...extra,
});
const vertex = {
  selectionId: 'JII',
  type: 0,
  entityMetaData: {
    bodyId: 'JID',
    bodyMetaData: { type: 0 },
    featureIds: ['Fextrude'],
    geometries: [{ point: new Float32Array(0) }],
    meshIncrement: { getPoint: () => new Float32Array([0.04, 0, 0]) },
  },
};
const plane = {
  selectionId: 'JDC',
  type: 0,
  entityMetaData: { bodyId: 'JDD', featureIds: ['Top'], geometries: [{ surfaceType: 0, surfaceParameters: [0, 0, 0, 0, 0, 1], flipComputedNormals: false }] },
};

function onshape(elementType: number, selected: unknown[], hovered: unknown[] = [], known: unknown[] = [], readers: Record<string, ToolkitFunction> = {}) {
  const listeners: ((event: { clientX: number; clientY: number }) => void)[] = [];
  const canvas = { getBoundingClientRect: () => ({ left: 100, top: 50, width: 800, height: 600 }) };
  // A camera looking straight down at the model from 1 m up: a pixel is a millimeter, and canvas pixel (400, 300) is over the origin.
  const camera = { canvasToWorld: ([x, y, depth]: number[]) => [(x! - 400) / 1000, (300 - y!) / 1000, 1 - depth!] };
  const depths: [number, number, boolean][] = [];
  const viewer = {
    getCamera: () => camera,
    getEffectiveDevicePixelRatio: () => 1,
    // What Onshape drew there: Onshape's planes in front of the model unless left out.
    findDepthsInRect: (x: number, y: number, _w: number, _h: number, planes = true) => {
      depths.push([x, y, planes]);
      return [[x, y, planes ? 0.5 : 0.98]];
    },
    depthRetrievalPass: { setRetrieveFromPreview: () => {} },
  };
  const element = { get: (key: string) => ({ elementType, elementId: 'e1' })[key] };
  const root = {
    document: { querySelector: (selector: string) => (selector === 'canvas#canvas' ? canvas : null), querySelectorAll: () => [], body: null },
    addEventListener: (type: string, fn: (event: { clientX: number; clientY: number }) => void) => type === 'pointermove' && listeners.push(fn),
    btTs: {
      ui: { model: { document: { Model: { getOpenDocumentModel: () => ({ get: () => undefined, getActiveElement: () => element }) } } } },
      graphics: { viewer: { getActiveViewer: () => viewer } },
      selectionMgr: {
        getSelectionList: () => ({ models: selected }),
        getPreselectionList: () => ({ models: hovered }),
        // Onshape makes a selection only of an id it has drawn in the tab on screen.
        createSelectionFromDeterministicId: (id: string) => known.find((entry) => (entry as { selectionId: unknown }).selectionId === id) ?? null,
        addSelectionsToSelectionList: (entries: unknown[]) => {
          selected.push(...entries);
          return entries;
        },
        clearSelection: () => selected.splice(0),
      },
    },
  };
  const screen = onshapeScreen(root, readers);
  return { screen, depths, selected, move: (x: number, y: number) => listeners.forEach((fn) => fn({ clientX: x, clientY: y })) };
}

describe('onshapeScreen, the selection', () => {
  it('reads each item selected in a Part Studio as its kind', async () => {
    const { screen } = onshape(0, [
      face('JIK'),
      vertex,
      plane,
      {
        selectionId: 'JIF',
        type: 9,
        entityMetaData: { bodyId: 'JID', featureIds: ['Fextrude'], geometries: [{ point: new Float32Array([0.04, 0, 0.0125]) }] },
      },
      { selectionId: 'JID', type: 2, name: 'Part 1' },
      { selectionId: 'Fextrude', type: 1, featureType: 'extrude' },
      {
        selectionId: 'JHole',
        type: 0,
        entityMetaData: {
          bodyId: 'JID',
          bodyMetaData: { type: 0 },
          featureIds: ['Fhole'],
          geometries: [{ surfaceType: 1, surfaceParameters: new Float32Array([0.01, 0.01, 0, 0, 0, 1, 1, 0, 0, 0.003]) }],
        },
      },
    ]);
    expect(await screen.call('selection.items', {})).toEqual({
      value: [
        { kind: 'face', id: 'JIK', surface: 'plane', origin: [20, 10, 25], normal: [0, 0, 1], part: 'JID', feature: 'Fextrude' },
        { kind: 'vertex', id: 'JII', point: [40, 0, 0], part: 'JID', feature: 'Fextrude' },
        { kind: 'face', id: 'JDC', surface: 'plane', origin: [0, 0, 0], normal: [0, 0, 1], feature: 'Top' },
        { kind: 'point', id: 'JIF', point: [40, 0, 12.5] },
        { kind: 'part', id: 'JID', name: 'Part 1' },
        { kind: 'feature', id: 'Fextrude', type: 'extrude' },
        // What a round face of a part is, the page's reader answers: see withScreen.
        { kind: 'face', id: 'JHole', surface: 'cylinder', part: 'JID', feature: 'Fhole' },
      ],
    });
  });

  it('reads instances, patterns and mates in an Assembly, and what an item is on by its path', async () => {
    const { screen } = onshape(1, [
      face('JHK', { occurrence: { path: ['Mpattern', 'Ione'] } }),
      { selectionId: { path: ['Minstance'] }, type: 3, name: 'Part 1 <2>', occurrenceTypes: 1, occurrence: { path: ['Minstance'] } },
      { selectionId: { path: ['Mpattern'] }, type: 3, name: 'Linear pattern 1', occurrenceTypes: 2052, occurrence: { path: ['Mpattern'] } },
      { selectionId: 'Mmate', type: 7, featureType: 'mate' },
    ]);
    // With no instance transform to read, positions and directions are left out: they would be the part's own.
    expect(await screen.call('selection.items', {})).toEqual({
      value: [
        { kind: 'face', id: 'JHK', surface: 'plane', part: 'JID', feature: 'Fextrude', path: ['Mpattern', 'Ione'] },
        { kind: 'instance', id: 'Minstance', name: 'Part 1 <2>', path: ['Minstance'] },
        { kind: 'pattern', id: 'Mpattern', name: 'Linear pattern 1' },
        { kind: 'feature', id: 'Mmate', type: 'mate' },
      ],
    });
  });

  it('works only where there is a 3D view', async () => {
    expect(await onshape(5, []).screen.call('selection.items', {})).toEqual({
      error: { code: 'wrong-place', message: expect.stringContaining('Part Studio or an Assembly') },
    });
  });
});

describe('onshapeScreen, setting the selection', () => {
  const part = { selectionId: 'JID', type: 2, name: 'Part 1' };

  it('selects faces, edges, vertices and parts by id in place of what was selected, and answers what is selected', async () => {
    const { screen } = onshape(0, [plane], [], [face('JIK'), vertex, part]);
    expect(await screen.call('selection.set', { ids: ['JIK', 'JID'] })).toEqual({
      value: [
        { kind: 'face', id: 'JIK', surface: 'plane', origin: [20, 10, 25], normal: [0, 0, 1], part: 'JID', feature: 'Fextrude' },
        { kind: 'part', id: 'JID', name: 'Part 1' },
      ],
    });
  });

  it('adds to what is selected with add, and clears the selection with no ids', async () => {
    const { screen, selected } = onshape(0, [plane], [], [vertex]);
    expect(await screen.call('selection.set', { ids: ['JII'], add: true })).toMatchObject({ value: [{ id: 'JDC' }, { id: 'JII' }] });
    expect(await screen.call('selection.set', { ids: [] })).toEqual({ value: [] });
    expect(selected).toEqual([]);
  });

  it('changes nothing when Onshape does not know one of the ids, and names it', async () => {
    const { screen, selected } = onshape(0, [plane], [], [vertex]);
    expect(await screen.call('selection.set', { ids: ['JII', 'JXX'] })).toEqual({ error: { code: 'invalid-args', message: expect.stringContaining('JXX') } });
    expect(selected).toEqual([plane]);
  });

  it('refuses ids that are not a list of text', async () => {
    const { screen } = onshape(0, []);
    expect(await screen.call('selection.set', { ids: 'JII' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await screen.call('selection.set', { ids: [3] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await screen.call('selection.set', { ids: [''] })).toEqual({
      error: { code: 'invalid-args', message: expect.stringContaining('list of Onshape ids') },
    });
    expect(await screen.call('selection.set', { ids: ['JII'], add: 'yes' })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it('works only in a Part Studio', async () => {
    expect(await onshape(1, [], [], [vertex]).screen.call('selection.set', { ids: ['JII'] })).toEqual({
      error: { code: 'wrong-place', message: expect.stringContaining('only in a Part Studio') },
    });
  });
});

describe('onshapeScreen, the pointer', () => {
  it("reads what is under the pointer and the point on it, leaving out Onshape's planes in front of it", async () => {
    const { screen, depths, move } = onshape(0, [], [vertex]);
    const item = { kind: 'vertex', id: 'JII', point: [40, 0, 0], part: 'JID', feature: 'Fextrude' };
    // Before the pointer has moved over the page, where it is is not known.
    expect(await screen.call('selection.pointer', {})).toEqual({ value: { item, at: null, ray: null } });
    move(510, 360);
    expect(await screen.call('selection.pointer', {})).toEqual({ value: { item, at: [10, -10, 20], ray: { from: [10, -10, 1000], direction: [0, 0, -1] } } });
    expect(depths).toEqual([[410, 310, false]]);
  });

  it('puts the point on a flat face exactly, along the line from the eye', async () => {
    const { screen, move } = onshape(0, [], [face('JIK')]);
    move(520, 270);
    expect(await screen.call('selection.pointer', {})).toEqual({
      value: { item: expect.objectContaining({ kind: 'face', id: 'JIK' }), at: [20, 80, 25], ray: expect.any(Object) },
    });
  });

  it('answers no point while the pointer is off the view, as over the feature list, where Onshape still keeps what it is over', async () => {
    const { screen, depths, move } = onshape(0, [], [face('JIK')]);
    move(20, 200);
    expect(await screen.call('selection.pointer', {})).toEqual({ value: { item: expect.objectContaining({ kind: 'face', id: 'JIK' }), at: null, ray: null } });
    expect(depths).toEqual([]);
  });

  it('answers only the line of sight over empty space', async () => {
    const { screen, move } = onshape(0, [], []);
    move(520, 270);
    expect(await screen.call('selection.pointer', {})).toEqual({ value: { item: null, at: null, ray: { from: [20, 80, 1000], direction: [0, 0, -1] } } });
  });
});

describe('onshapeScreen.geometry', () => {
  // Onshape's hover in an Assembly: the face as its Part Studio has it, in meters, and the instance
  // it is on, whose transform (column-major, in meters) puts it where the instance is.
  function assembly(transform: number[]) {
    const model = {
      selectionId: 'JIC',
      type: 0,
      occurrence: { path: ['M0AdgIf7eXytCL8vM'] },
      sourcePick: { occurrenceId: 20 },
      entityMetaData: {
        bodyId: 'JID',
        bodyMetaData: { type: 0 },
        geometries: [{ surfaceType: 0, surfaceParameters: [0.02, 0, 0.025, 0, 1, 0, 0, 0, 1], flipComputedNormals: false }],
      },
    };
    const viewer = { getOccurrenceDataManager: () => ({ getOccurrenceData: (id: number) => (id === 20 ? { transform } : null) }) };
    const root = {
      addEventListener: () => {},
      document: { querySelector: () => null, querySelectorAll: () => [], body: null, documentElement: {} },
      btTs: { selectionMgr: { getPreselectionList: () => ({ models: [model] }) }, graphics: { viewer: { getActiveViewer: () => viewer } } },
    };
    return onshapeScreen(root);
  }

  it('answers a face in an Assembly where its instance puts it, with the path to the instance', async () => {
    // Turned a quarter about z, and 25 mm down.
    const answer = await assembly([0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, -0.025, 1]).geometry('JIC');
    expect(answer).toEqual({
      value: { kind: 'face', id: 'JIC', path: ['M0AdgIf7eXytCL8vM'], surface: 'plane', origin: [0, 20, 0], normal: [-1, 0, 0], part: 'JID' },
    });
  });
});

describe("the screen beside the page's reader", () => {
  // The screen, beside the page's one reader, which answers a face, edge or vertex of a part fully.
  function kit(selected: unknown[], hovered: unknown[] = [], elementType = 0) {
    const asked: unknown[] = [];
    const read = (id: string, path?: unknown) => ({
      kind: 'face',
      id,
      surface: 'cylinder',
      origin: [10, 10, 0],
      axis: [0, 0, 1],
      radius: 3,
      hole: true,
      ends: [
        [10, 10, 0],
        [10, 10, 5],
      ],
      part: 'JID',
      ...(path ? { path } : {}),
    });
    const readers: Record<string, ToolkitFunction> = {
      'partStudio.drawnGeometry': {
        needs: [],
        run: (args) => {
          asked.push({ name: 'partStudio.drawnGeometry', args });
          return Promise.resolve((args.ids as string[]).map((id) => read(id)));
        },
      },
      'assembly.drawnGeometry': {
        needs: [],
        run: (args) => {
          asked.push({ name: 'assembly.drawnGeometry', args });
          return Promise.resolve((args.items as { id: string; path: string[] }[]).map(({ id, path }) => read(id, path)));
        },
      },
    };
    return { asked, screen: onshape(elementType, selected, hovered, [], readers).screen };
  }
  const hole = {
    selectionId: 'JHole',
    type: 0,
    entityMetaData: {
      bodyId: 'JID',
      bodyMetaData: { type: 0 },
      featureIds: ['Fhole'],
      geometries: [{ surfaceType: 1, surfaceParameters: [0.01, 0.01, 0, 0, 0, 1, 1, 0, 0, 0.003] }],
    },
  };
  const filled = {
    kind: 'face',
    id: 'JHole',
    surface: 'cylinder',
    origin: [10, 10, 0],
    axis: [0, 0, 1],
    radius: 3,
    hole: true,
    ends: [
      [10, 10, 0],
      [10, 10, 5],
    ],
    part: 'JID',
  };

  it("answers a selected face, edge or vertex of a part as the page's reader does, and the rest as the screen reads it", async () => {
    const { screen, asked } = kit([hole, plane, { selectionId: 'JID', type: 2, name: 'Part 1' }]);
    expect(await screen.call('selection.items', {})).toEqual({
      value: [
        filled,
        { kind: 'face', id: 'JDC', surface: 'plane', origin: [0, 0, 0], normal: [0, 0, 1], feature: 'Top' },
        { kind: 'part', id: 'JID', name: 'Part 1' },
      ],
    });
    expect(asked).toEqual([{ name: 'partStudio.drawnGeometry', args: { ids: ['JHole'] } }]);
  });

  it('answers what is under the pointer, and what pick is over, as the selection does', async () => {
    const { screen } = kit([], [hole]);
    expect(await screen.call('selection.pointer', {})).toEqual({ value: { item: filled, at: null, ray: null } });
    expect(await screen.geometry('JHole')).toEqual({ value: filled });
    expect(await screen.geometry('JOther')).toEqual({ value: null });
  });

  it('reads an item in an Assembly on its instance, by its path', async () => {
    const { screen, asked } = kit([{ ...hole, occurrence: { path: ['M1', 'M2'] } }], [], 1);
    expect(await screen.call('selection.items', {})).toEqual({ value: [{ ...filled, path: ['M1', 'M2'] }] });
    expect(asked).toEqual([{ name: 'assembly.drawnGeometry', args: { items: [{ id: 'JHole', path: ['M1', 'M2'] }] } }]);
  });

  // The selection and pick keep working when the page's reader is off or behind, or no longer has the item.
  it("keeps what the screen read when the page's reader cannot read the item", async () => {
    const thin = { kind: 'face', id: 'JHole', surface: 'cylinder', part: 'JID', feature: 'Fhole' };
    const off = () => {
      throw new Missing('Not found.');
    };
    for (const run of [off, () => Promise.resolve([null])]) {
      const { screen } = onshape(0, [hole], [hole], [], { 'partStudio.drawnGeometry': { needs: [], run } });
      expect(await screen.call('selection.items', {})).toEqual({ value: [thin] });
      expect(await screen.geometry('JHole')).toEqual({ value: thin });
    }
  });
});

// A page as Onshape draws a document: the body and the box the document sits in each fixed, so
// each a stacking context, with cadflow's layer where page-dom.ts first puts it, last in the page.
// `held` is false for a document area no longer inside Onshape's box.
function stacked({ document = true, held = true } = {}) {
  type Box = {
    name: string;
    parentElement: Box | null;
    children: Box[];
    style: Record<string, string>;
    append(child: Box): void;
    closest(selector: string): Box | null;
    getAttribute(name: string): string | null;
    isConnected: boolean;
  };
  const box = (name: string, parent: Box | null, style: Record<string, string> = {}): Box => {
    const made: Box = {
      name,
      parentElement: parent,
      children: [],
      style,
      append(child) {
        child.parentElement?.children.splice(child.parentElement.children.indexOf(child), 1);
        child.parentElement = made;
        made.children.push(child);
      },
      closest: (selector) => (name === 'area' && held && selector === 'osx-row.os-content-container' ? content : null),
      getAttribute: (attribute) => (attribute === 'data-cadflow-screens' && name === 'layer' ? '' : null),
      isConnected: true,
    };
    parent?.children.push(made);
    return made;
  };
  const html = box('html', null);
  const body = box('body', html, { position: 'fixed' });
  const content = box('content', body, { position: 'fixed' });
  const area = box('area', content, { position: 'absolute' });
  const layer = box('layer', html, { position: 'fixed' });
  const root = {
    addEventListener: () => {},
    document: {
      querySelector: (selector: string) =>
        selector.includes('document-content-container') ? (document ? area : null) : selector === '[data-cadflow-screens]' ? layer : null,
      querySelectorAll: () => [],
      body,
      documentElement: html,
    },
    getComputedStyle: (at: Box) => ({ position: at.style.position ?? 'static' }),
  };
  return { html, content, layer, screen: onshapeScreen(root) };
}

describe('onshapeScreen.layer', () => {
  it("puts cadflow's layer last in the fixed box the document is drawn in, with no z-index of its own", () => {
    const { content, layer, screen } = stacked();
    screen.layer();
    expect(layer.parentElement).toBe(content);
    expect(content.children.at(-1)).toBe(layer);
    expect(layer.style.zIndex).toBeUndefined();
  });

  it('puts the layer back in the box after Onshape takes it out', () => {
    const { html, content, layer, screen } = stacked();
    screen.layer();
    // Onshape's redraw drops it, and page-dom.ts puts it back at the end of the page.
    html.append(layer);
    screen.layer();
    expect(layer.parentElement).toBe(content);
  });

  it("leaves the layer where it is when the document's box is not fixed, or does not hold the document", () => {
    const notFixed = stacked();
    notFixed.content.style.position = 'relative';
    notFixed.screen.layer();
    expect(notFixed.layer.parentElement).toBe(notFixed.html);
    const notHeld = stacked({ held: false });
    notHeld.screen.layer();
    expect(notHeld.layer.parentElement).toBe(notHeld.html);
  });

  it('leaves the layer where it is on a page with no document', () => {
    const { html, layer, screen } = stacked({ document: false });
    screen.layer();
    expect(layer.parentElement).toBe(html);
  });
});
