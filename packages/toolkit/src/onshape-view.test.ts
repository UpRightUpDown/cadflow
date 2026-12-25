import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageWorld } from './onshape-base.ts';
import { viewKit } from './onshape-view.ts';

// The view has drawn the model unless a test says otherwise.
const onshapeView = (root: unknown, off: string[] = [], drawn: (what: string, owner?: string) => Promise<void> = () => Promise.resolve()) => {
  const world = pageWorld(root);
  for (const piece of off) world.off.set(piece, 'Not found.');
  viewKit(world, drawn);
  return world;
};

// Plain objects with the shapes the view's functions look for. They test cadflow's own rules.
// Whether Onshape's page has these shapes is checked against the real page by the view scenario.
const treeNode = (name: string, displayName?: string) => ({ getMessageName: () => `assembly.tree.GBTAssemblyTree${name}`, displayName });
// The names Onshape shows: a Part Studio's parts, as its part list holds them, and an Assembly's
// instances, as its tree holds them.
const partList = {
  partListModel: {
    getPartsArray: () => [
      { id: 'JHD', name: 'Part 1' },
      { id: 'JID', name: 'Part 2' },
      { id: 'JKD', name: 'Part 3' },
    ],
  },
};
const definition = {
  assemblyTree: {
    pathToNodes: new Map([
      ['M1', treeNode('Instance', 'Bolt <1>')],
      ['M2', treeNode('Instance', 'Frame <1>')],
      ['Minst1', treeNode('Instance', 'Pin <1>')],
      ['Minst2', treeNode('Instance', 'Pin <2>')],
      ['Msub', treeNode('Instance', 'Arm <1>')],
    ]),
  },
};
const shownBy = { controller: { documentcontroller: { Controller: { getOpenDocumentController: () => ({ getActivePartListController: () => partList }) } } } };

function page(elementType = 0) {
  let mode = 0;
  let perspective = false;
  const camera = {
    eye: [0.1, -0.1, 0.1],
    direction: [-0.577, 0.577, -0.577],
    up: [0, 0, 1],
    top: 0.1,
    bottom: -0.1,
    isPerspective: () => perspective,
    getPerspectiveCamera: () => ({ angle: 45 }),
    getOrthographicCamera: () => camera,
  };
  let animating = false;
  const viewer = {
    getCamera: () => camera,
    animateToView: (view: { viewMatrix: number[]; cameraViewport?: number[]; isPerspective: boolean }) => {
      // Onshape drops a turn while another runs.
      if (animating) return;
      animating = true;
      // The camera is all but there a while before the turn ends.
      setTimeout(() => (animating = false), 60);
      const m = view.viewMatrix;
      const direction = m.slice(8, 11).map((n) => -n);
      perspective = view.isPerspective;
      // An orthographic view shows the same from anywhere along its direction, and Onshape moves its eye.
      Object.assign(camera, { up: m.slice(4, 7), direction, eye: m.slice(12, 15).map((n, i) => n + (perspective ? 0 : 0.05) * direction[i]!) });
      // Its extent comes a moment after its turn.
      if (view.cameraViewport) setTimeout(() => Object.assign(camera, { top: view.cameraViewport![0], bottom: view.cameraViewport![1] }), 20);
    },
    getAnimationController: () => ({ isCameraAnimating: () => animating }),
    getRenderingMode: () => mode,
    requestDraw: () => undefined,
  };
  const sections: unknown[] = [];
  const controller = {
    // Onshape keeps its mode while an analysis needs it.
    updateRenderingMode: (n: number) => (mode = locked ? mode : n),
    elementConnection: {},
    getActivePartListController: () => partList,
    connection: {
      callAndPromise: () =>
        Promise.resolve({
          namedViews: {
            Below: { viewMatrix: [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, -0.2, 1], cameraViewport: [0.05, -0.05, 0.05, -0.05], isPerspective: false },
            Wide: { viewMatrix: [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0.3, 0, 1], isPerspective: true },
          },
        }),
    },
  };
  let locked = false;
  // A tab with no 3D view, such as a Drawing, has no active viewer.
  let shown = true;
  let elementId = 'e1';
  let workspaceId = 'w1';
  const element = { get: (key: string) => ({ elementId, elementType })[key], definition };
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
        controller: { documentcontroller: { Controller: { getOpenDocumentController: () => controller } } },
      },
      serialize: { assembly: { BTOccurrence: { getOccurrenceFromPathString: (path: string) => ({ path: path.split('.'), getPathAsString: () => path }) } } },
      graphics: {
        camera: {
          getActiveViewer: () => (shown ? viewer : null),
          loadSectionPlanesFromParameters: (planes: unknown[]) => sections.splice(0, sections.length, ...planes),
          removeSectionPlanes: () => sections.splice(0),
          getCurrentSectionPlaneParameters: () => sections,
          getMaxSectionPlanes: () => 3,
        },
      },
    },
    // Onshape's webpack, with the module of message classes found by its text, made at run time so its
    // source stays as written.
    webpackChunkNewton: {
      push: ([, , take]: [unknown, unknown, (require: unknown) => void]) => {
        const require = () => ({
          GetNamedViews: class {
            getMessageName() {
              return 'ui.GBTUiGetNamedViewsCall';
            }
          },
        });
        take(Object.assign(require, { m: { 1: new Function('return { getMessageName(){return"ui.GBTUiAddFeatureCall"} };') } }));
      },
    },
  };
  return {
    root,
    camera,
    sections,
    lock: () => (locked = true),
    hideViewer: () => (shown = false),
    showTab: (id: string, type = elementType) => ([elementId, elementType] = [id, type]),
    openWorkspace: (id: string) => (workspaceId = id),
    viewer,
  };
}

describe('onshapeView', () => {
  it('sets the render mode by its plain name, and says so when Onshape keeps its own', () => {
    const p = page();
    const view = onshapeView(p.root);
    expect(view.call('view.setRenderMode', { mode: 'translucent' })).toEqual({ value: 'translucent' });
    expect(view.call('view.renderMode', {})).toEqual({ value: 'translucent' });
    expect(view.call('view.setRenderMode', { mode: 'sketchy' })).toMatchObject({ error: { code: 'invalid-args' } });
    p.lock();
    expect(view.call('view.setRenderMode', { mode: 'hiddenEdgesVisible' })).toMatchObject({ error: { code: 'rejected' } });
  });

  it('shows no named view of one workspace in another that opened while it read the named views', async () => {
    const p = page();
    const answer = onshapeView(p.root).call('view.showNamedView', { name: 'Wide' });
    p.openWorkspace('w2');
    await expect(answer).resolves.toMatchObject({ error: { code: 'wrong-place' } });
  });

  it('shows a named view and answers once Onshape shows it', async () => {
    const view = onshapeView(page().root);
    await expect(view.call('view.namedViews', {})).resolves.toEqual({ value: ['Below', 'Wide'] });
    await expect(view.call('view.showNamedView', { name: 'Wide' })).resolves.toEqual({ value: undefined });
    await expect(view.call('view.showNamedView', { name: 'Below' })).resolves.toEqual({ value: undefined });
    await expect(view.call('view.camera', {})).toMatchObject({ value: { eye: [0, 0, -150], direction: [0, 0, 1], height: 100 } });
  });

  it('turns the camera in millimeters and answers once Onshape shows it', async () => {
    const p = page();
    const view = onshapeView(p.root);
    await expect(view.call('view.setCamera', { camera: { eye: [0, -200, 0], direction: [0, 1, 0], up: [0, 0, 1] } })).resolves.toEqual({
      value: { eye: [0, -150, 0], direction: [0, 1, 0], up: [0, 0, 1], perspective: false, height: 200 },
    });
    await expect(view.call('view.setCamera', { camera: { eye: [0, -200, 0], direction: [0, 1, 0], up: [0, 0, 1], height: 300 } })).resolves.toMatchObject({
      value: { height: 300 },
    });
    await expect(view.call('view.setCamera', { camera: { eye: [0, -200, 0], direction: [0, 1, 0], up: [0, 0, 1], perspective: true } })).resolves.toEqual({
      value: { eye: [0, -200, 0], direction: [0, 1, 0], up: [0, 0, 1], perspective: true, height: null },
    });
    await expect(view.call('view.setCamera', { camera: { eye: [0, 0, 0], direction: [0, 0, 0], up: [0, 0, 1] } })).resolves.toMatchObject({
      error: { code: 'invalid-args' },
    });
  });

  it('turns the camera again right after a turn, which Onshape would drop while the first still runs', async () => {
    vi.useFakeTimers();
    try {
      const view = onshapeView(page().root);
      const camera = { eye: [0, -200, 0], direction: [0, 1, 0], up: [0, 0, 1] };
      const both = Promise.resolve(view.call('view.setCamera', { camera: { ...camera, height: 150 } })).then(() =>
        view.call('view.setCamera', { camera: { ...camera, height: 160 } }),
      );
      await vi.advanceTimersByTimeAsync(1000);
      await expect(both).resolves.toMatchObject({ value: { height: 160 } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('turns nothing when the tab on screen changes while the view stops turning', async () => {
    vi.useFakeTimers();
    try {
      const p = page();
      const view = onshapeView(p.root);
      const camera = { eye: [0, -200, 0], direction: [0, 1, 0], up: [0, 0, 1] };
      const first = view.call('view.setCamera', { camera: { ...camera, height: 150 } });
      // The second asks while the first still turns, and the person changes tab as it waits.
      await vi.advanceTimersByTimeAsync(10);
      const second = view.call('view.setCamera', { camera: { ...camera, height: 160 } });
      await vi.advanceTimersByTimeAsync(10);
      p.showTab('e2');
      await vi.advanceTimersByTimeAsync(1000);
      await expect(first).resolves.toMatchObject({ value: { height: 150 } });
      await expect(second).resolves.toMatchObject({ error: { code: 'wrong-place' } });
      expect(p.camera).toMatchObject({ top: 0.075, bottom: -0.075 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('cuts the view with planes given in millimeters, and with none takes the cut away', () => {
    const p = page();
    const view = onshapeView(p.root);
    expect(view.call('view.setSection', { planes: [{ point: [0, 0, 10], normal: [0, 0, -2] }] })).toEqual({
      value: [{ point: [0, 0, 10], normal: [0, 0, -1] }],
    });
    expect(view.call('view.section', {})).toEqual({ value: [{ point: [0, 0, 10], normal: [0, 0, -1] }] });
    expect(p.sections).toHaveLength(1);
    expect(Array.from((p.sections[0] as { center: Float64Array }).center)).toEqual([0, 0, 0.01]);
    expect(Array.from((p.sections[0] as { normal: Float64Array }).normal)).toEqual([0, 0, -1, 0]);
    expect(view.call('view.setSection', { planes: [] })).toEqual({ value: [] });
    expect(p.sections).toEqual([]);
    expect(
      view.call('view.setSection', {
        planes: [
          { point: [0, 0, 0], normal: [0, 0, 1] },
          { point: [0, 0, 0], normal: [0, 0, 1] },
          { point: [0, 0, 0], normal: [0, 0, 1] },
          { point: [0, 0, 0], normal: [0, 0, 1] },
        ],
      }),
    ).toMatchObject({ error: { code: 'invalid-args' } });
  });

  // The place is read through btTs, which a release may drop. Without it cadflow never finds the
  // document open, which is no reason to call the tab the wrong place.
  it('answers not-available when Onshape drops btTs, rather than call the tab the wrong place', async () => {
    const { root } = page();
    delete (root as { btTs?: unknown }).btTs;
    const view = onshapeView(root);
    for (const name of ['view.camera', 'view.setRenderMode', 'view.section', 'view.namedViews']) {
      expect(await view.call(name, { mode: 'shaded' })).toMatchObject({
        error: { code: 'not-available', message: expect.stringContaining('needs the document open with its tab on screen') },
      });
    }
  });

  it('turns nothing off on a tab that is no Part Studio or Assembly', () => {
    expect(
      onshapeView(page(2).root)
        .selfTest()
        .map((check) => check.piece),
    ).toEqual(['documentModel', 'activeElement']);
  });

  it('turns off only the functions whose piece is missing', () => {
    const view = onshapeView(page().root, ['sections']);
    expect(view.selfTest().find((check) => check.piece === 'sections')).toMatchObject({ ok: false });
    expect(view.call('view.section', {})).toMatchObject({ error: { code: 'not-available' } });
    expect(view.call('view.setRenderMode', { mode: 'shaded' })).toEqual({ value: 'shaded' });
    const modes = onshapeView(page().root, ['renderModes']);
    modes.selfTest();
    expect(modes.call('view.renderMode', {})).toMatchObject({ error: { code: 'not-available' } });
  });
});

// Plain objects with the shapes the toolkit looks for in Onshape's 3D view. These test the
// toolkit's own rules: whose effects show, what ends them and what is put back. Whether Onshape's
// page has these shapes, and what they draw, is checked against the real page by the scenarios.

interface Selection {
  id: string;
  occurrence?: string;
  suppressInteriorHighlight: boolean;
  getIdForCollection(): string;
}

// Onshape's selection list: entries by id, and listeners for what changes.
class SelectionList {
  models: Selection[] = [];
  listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
  constructor(readonly name?: string) {}
  on(event: string, fn: (...args: unknown[]) => void) {
    (this.listeners[event] ??= []).push(fn);
  }
  add(selections: Selection[]) {
    for (const s of selections) {
      if (this.models.some((m) => m.getIdForCollection() === s.getIdForCollection())) continue;
      this.models.push(s);
      for (const fn of this.listeners.add ?? []) fn(s);
    }
  }
  remove(selections: Selection | Selection[]) {
    for (const s of [selections].flat()) {
      this.models = this.models.filter((m) => m !== s);
      for (const fn of this.listeners.remove ?? []) fn(s);
    }
  }
  reset() {
    this.models = [];
    for (const fn of this.listeners.reset ?? []) fn();
  }
}

function effectsPage(
  elementType = 0,
  off: string[] = [],
  change: (looks: Record<string, Partial<{ color1: number[]; colorBorder: number[] }>>) => void = () => {},
  drawn?: (what: string, owner?: string) => Promise<void>,
) {
  const known = new Set(['JHD', 'JJD', 'JHC']);
  const selection = (id: string, occurrence?: string): Selection => ({
    id,
    ...(occurrence ? { occurrence } : {}),
    suppressInteriorHighlight: false,
    getIdForCollection: () => (occurrence ? `${id}.${occurrence}` : id),
  });
  // What Onshape's view manager draws: each registered list's entries, in its list's highlight type.
  const lists = new Map<string, { selectionList: SelectionList; highlightType: string }>();
  const redrawn: string[][] = [];
  // Onshape's own lists drawn in a kind cadflow may borrow, which it clears now and then.
  const profileInspector = new SelectionList('profileInspectorSelectionList');
  lists.set('profileInspectorSelectionList', { selectionList: profileInspector, highlightType: 'PROFILE_INSPECTOR' });
  // Whether Onshape added its orange outline of the part around each entry it drew, by id.
  const derived = new Map<string, boolean>();
  const manager = {
    selectionListNameToListAndHighlightType: lists,
    addDerivedEntityHighlights: true,
    handleSelectionListHighlights: (name: string, list: SelectionList, type: string) => {
      lists.set(name, { selectionList: list, highlightType: type });
      list.on('add', (s) => derived.set((s as Selection).getIdForCollection(), manager.addDerivedEntityHighlights));
    },
    removeSelectionListHandler: (name: string) => lists.delete(name),
    resetSelectionListHighlights: (list: SelectionList) => redrawn.push(list.models.map((s) => s.id)),
  };
  const comments = new SelectionList('commentSelectionList');
  const preferences = {
    isolateGhostSliderValue: 1.2,
    isolateTranslucentSliderValue: 30,
    isolateMakeTranslucentModeEnabled: false,
    isolateEnableSelectionDesire: false,
  };
  const isolate = {
    isolated: [] as string[],
    dialogOpen: false,
    isInIsolateMode() {
      return this.isolated.length > 0;
    },
    // Each isolate opens a new Isolate panel, which tells when it closes.
    isolateSelections(list: { models: { getIdForCollection(): string }[] }) {
      this.isolated = list.models.map((s) => s.getIdForCollection());
      this.dialogOpen = true;
      const closed: (() => void)[] = [];
      this.currentIsolateManager.dialog = { destroySubject: { subscribe: (fn: () => void) => closed.push(fn) }, closed };
    },
    // The person isolates parts of their own, from Onshape's menu.
    personIsolates(ids: string[]) {
      this.isolateSelections({ models: ids.map((id) => ({ getIdForCollection: () => id })) });
    },
    clearAllIsolateNoAnimation() {
      this.isolated = [];
      this.dialogOpen = false;
      const { dialog } = this.currentIsolateManager;
      this.currentIsolateManager.dialog = null;
      for (const fn of dialog?.closed ?? []) fn();
    },
    getContextSliderConfig: () => ({ sliderMax: 4 }),
    getContextTranslucencySliderConfig: () => ({ sliderMax: 100 }),
    currentIsolateManager: {
      dialog: null as { destroySubject: { subscribe(fn: () => void): void }; closed: (() => void)[] } | null,
      translucent: false,
      isInPickingMode: false,
      enableTranslucentMode() {
        this.translucent = true;
      },
      disableTranslucentMode() {
        this.translucent = false;
      },
      updateActiveModeOpacity() {},
    },
  };
  // Each kind of Onshape's highlight, with its own color until something changes it.
  const defaults: Record<string, number[]> = {
    COMMENT: [0.26, 0.55, 0.79, 0.5],
    NO_CONNECTION_EDGES: [0.74, 0.19, 0.22, 1],
    FILTERED_ENTITIES: [1, 0.11, 0.02, 0.5],
    OPERATION_PERSISTENT: [0.95, 1, 0.5, 0.4],
    PROFILE_INSPECTOR: [0.74, 0.19, 0.22, 1],
    PROFILE_INSPECTOR_FOCUS: [0.95, 1, 0.5, 0.4],
  };
  const reference = {
    highlights: Object.fromEntries(Object.entries(defaults).map(([type, color]) => [type, { color1: [...color], colorBorder: [...color] }])) as Record<
      string,
      { color1: number[]; colorBorder: number[] }
    >,
    updateHighlightColor(type: string, rgb?: number[]) {
      const h = this.highlights[type]!;
      // With no color, only the color comes back: what else cadflow changed in the look stays.
      h.color1 = [...(rgb ?? defaults[type]!.slice(0, 3)), rgb ? defaults[type]![3]! : h.color1[3]!];
      h.colorBorder = [...h.color1];
    },
  };
  // What a kind looks like now: its own color, or the color cadflow lent it, as #rrggbb.
  const hex = (type: string) => {
    const color = reference.highlights[type]!.color1;
    if (color.every((n, i) => n === defaults[type]![i])) return type;
    return `#${color
      .slice(0, 3)
      .map((n) =>
        Math.round(n * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')}`;
  };
  const viewer = {
    getModelViewManagers: () => ({ getManager: () => manager }),
    getReferenceHighlights: () => reference,
    getResources: () => ({ invalidateHighlightTexture: () => {} }),
    getIsolatedOccurrenceManager: () => isolate,
    getViewerPreferences: () => preferences,
    requestDraw: () => {},
  };
  const tab = { id: 'e1', workspace: 'w1' };
  const element = { get: (key: string) => ({ elementId: tab.id, elementType })[key], definition };
  const root = {
    btTs: {
      ui: {
        model: {
          document: {
            Model: { getOpenDocumentModel: () => ({ get: (key: string) => (key === 'workspaceId' ? tab.workspace : null), getActiveElement: () => element }) },
          },
        },
        ...shownBy,
      },
      graphics: { viewer: { getActiveViewer: () => viewer } },
      selectionMgr: {
        SelectionList,
        createSelectionFromDeterministicId: (id: string, occurrence?: { path: string }) => (known.has(id) ? selection(id, occurrence?.path) : null),
        createSelectionForOccurrence: (occurrence: { path: string }) => selection(occurrence.path, occurrence.path),
        getCommentSelectionList: () => comments,
      },
      serialize: { assembly: { BTOccurrence: { getOccurrenceFromPathString: (path: string) => ({ path }) } } },
    },
  };
  // What shows in cadflow's highlight: each entry's id, and whether it is an outline.
  const shown = () =>
    [...lists.entries()]
      .filter(([name]) => name.startsWith('cadflow'))
      .flatMap(([, { selectionList, highlightType }]) =>
        selectionList.models.map((s) => `${hex(highlightType)} ${s.getIdForCollection()}${s.suppressInteriorHighlight ? ' outline' : ''}`),
      )
      .toSorted();
  // The kinds whose color is not their own.
  const lent = () => Object.keys(defaults).filter((type) => hex(type) !== type);
  change(reference.highlights);
  return { view: onshapeView(root, off, drawn), shown, lent, isolate, preferences, comments, redrawn, known, tab, profileInspector, manager, derived };
}

describe('view.highlight', () => {
  it("shows a package's items in Onshape's comment highlight, and each call replaces the last", () => {
    const { view, shown } = effectsPage();
    expect(view.call('view.highlight', { owner: 'acme', items: ['JHD'] })).toEqual({ value: undefined });
    expect(shown()).toEqual(['COMMENT JHD']);
    view.call('view.highlight', { owner: 'acme', items: ['JJD'], outline: true });
    expect(shown()).toEqual(['COMMENT JJD outline']);
    view.call('view.highlight', { owner: 'acme', items: [] });
    expect(shown()).toEqual([]);
  });

  it("keeps each package's highlight apart, and a fill wins over an outline of the same item", () => {
    const { view, shown } = effectsPage();
    view.call('view.highlight', { owner: 'acme', items: ['JHD'], outline: true });
    view.call('view.highlight', { owner: 'initech', items: ['JHD', 'JJD'] });
    expect(shown()).toEqual(['COMMENT JHD', 'COMMENT JJD']);
    view.call('view.highlight', { owner: 'initech', items: [] });
    expect(shown()).toEqual(['COMMENT JHD outline']);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('refuses an id Onshape still does not show after a while, and shows nothing of that call', async () => {
    vi.useFakeTimers();
    const { view, shown } = effectsPage();
    const answer = view.call('view.highlight', { owner: 'acme', items: ['JHD', 'nope'] });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await answer).toEqual({
      error: { code: 'invalid-args', message: 'Onshape shows nothing with the id nope in this tab.' },
    });
    expect(shown()).toEqual([]);
  });

  it('looks again for an item not shown yet once the view shows the model as it is, as just after the tab opens, and keeps later calls in order', async () => {
    let draw = () => {};
    const waited: string[] = [];
    const { view, shown, known } = effectsPage(
      0,
      [],
      () => {},
      (what) => new Promise((resolve) => ((draw = resolve), waited.push(what))),
    );
    const first = view.call('view.highlight', { owner: 'acme', items: ['JKL'] });
    const second = view.call('view.highlight', { owner: 'acme', items: ['JHD'], outline: true });
    known.add('JKL');
    await Promise.resolve();
    // Nothing shows, the later call neither, until the view has drawn.
    expect(shown()).toEqual([]);
    expect(waited).toEqual(['view.highlight']);
    draw();
    expect(await first).toEqual({ value: undefined });
    expect(await second).toEqual({ value: undefined });
    expect(shown()).toEqual(['COMMENT JHD outline']);
  });

  it("keeps one package's wait for the view from holding up another's highlights or their end, and waits for the package", async () => {
    const owners: (string | undefined)[] = [];
    const { view, shown } = effectsPage(
      0,
      [],
      () => {},
      (_what, owner) => new Promise(() => void owners.push(owner)),
    );
    void view.call('view.highlight', { owner: 'acme', items: ['JKL'] });
    await Promise.resolve();
    expect(owners).toEqual(['acme']);
    expect(await view.call('view.highlight', { owner: 'other', items: ['JHD'] })).toEqual({ value: undefined });
    expect(shown()).toEqual(['COMMENT JHD']);
    await view.call('view.endEffects', { owner: 'other' });
    expect(shown()).toEqual([]);
  });

  it("keeps a highlight that waited for the view when every caller's effects end before it lands, as a moment after a new tab shows", async () => {
    let draw = () => {};
    const { view, shown, known } = effectsPage(
      0,
      [],
      () => {},
      () => new Promise((resolve) => (draw = resolve)),
    );
    const answer = view.call('view.highlight', { owner: 'acme', items: ['JKL'] });
    await Promise.resolve();
    view.call('view.endEffects', {});
    known.add('JKL');
    draw();
    expect(await answer).toEqual({ value: undefined });
    expect(shown()).toEqual(['COMMENT JKL']);
  });

  it("refuses a caller's call queued behind its wait once that caller's effects end, without waiting again", async () => {
    let leave = () => {};
    const waited: string[] = [];
    const { view, shown } = effectsPage(
      0,
      [],
      () => {},
      (what) => new Promise((_resolve, reject) => ((leave = () => reject(new Error('left'))), waited.push(what))),
    );
    const first = view.call('view.highlight', { owner: 'acme', items: ['JKL'] });
    const queued = view.call('view.highlight', { owner: 'acme', items: ['JHD'] });
    await Promise.resolve();
    view.call('view.endEffects', { owner: 'acme' });
    leave();
    await first;
    expect(await queued).toMatchObject({ error: { code: 'wrong-place' } });
    expect([waited, shown()]).toEqual([['view.highlight'], []]);
  });

  it('refuses a call queued behind a wait once Onshape opens another workspace, whose tabs have the same ids', async () => {
    let leave = () => {};
    const { view, shown, tab } = effectsPage(
      0,
      [],
      () => {},
      () => new Promise((_resolve, reject) => (leave = () => reject(new Error('left')))),
    );
    void view.call('view.highlight', { owner: 'acme', items: ['JKL'] });
    const queued = view.call('view.highlight', { owner: 'acme', items: ['JHD'] });
    await Promise.resolve();
    tab.workspace = 'w2';
    leave();
    expect(await queued).toMatchObject({ error: { code: 'wrong-place' } });
    expect(shown()).toEqual([]);
  });

  it('refuses an item the view does not show once it shows the model as it is, without waiting again', async () => {
    let draw = () => {};
    const { view, shown } = effectsPage(
      0,
      [],
      () => {},
      () => new Promise((resolve) => (draw = resolve)),
    );
    const answer = view.call('view.highlight', { owner: 'acme', items: ['JKL'] });
    await Promise.resolve();
    draw();
    expect(await answer).toEqual({ error: { code: 'invalid-args', message: 'Onshape shows nothing with the id JKL in this tab.' } });
    expect(shown()).toEqual([]);
  });

  it("drops an item gone since from the highlight, without holding up another package's", () => {
    const { view, shown, known } = effectsPage();
    view.call('view.highlight', { owner: 'acme', items: ['JHC', 'JHD'] });
    known.delete('JHC');
    expect(view.call('view.highlight', { owner: 'initech', items: ['JJD'] })).toEqual({ value: undefined });
    expect(shown()).toEqual(['COMMENT JHD', 'COMMENT JJD']);
    view.call('view.endEffects', { owner: 'acme' });
    expect(shown()).toEqual(['COMMENT JJD']);
  });

  it('shows nothing when the tab changes while it waits for an item', async () => {
    let draw = () => {};
    const { view, shown, known, tab } = effectsPage(
      0,
      [],
      () => {},
      () => new Promise((resolve) => (draw = resolve)),
    );
    const answer = view.call('view.highlight', { owner: 'acme', items: ['JKL'] });
    await Promise.resolve();
    tab.id = 'e2';
    known.add('JKL');
    draw();
    expect(await answer).toMatchObject({ error: { code: 'wrong-place' } });
    expect(shown()).toEqual([]);
  });

  it('names an instance, or a face of one, in an Assembly', () => {
    const { view, shown } = effectsPage(1);
    view.call('view.highlight', { owner: 'acme', items: ['Minst1', { instance: 'Minst2', id: 'JHC' }] });
    expect(shown()).toEqual(['COMMENT JHC.Minst2', 'COMMENT Minst1.Minst1']);
    // By the names the instance list shows, drawn by id.
    view.call('view.highlight', { owner: 'acme', items: [] });
    expect(view.call('view.highlight', { owner: 'acme', items: ['Pin <1>', { instance: 'Pin <2>', id: 'JHC' }] })).toEqual({ value: undefined });
    expect(shown()).toEqual(['COMMENT JHC.Minst2', 'COMMENT Minst1.Minst1']);
    expect(view.call('view.highlight', { owner: 'acme', items: [{ id: 'JHC' }] })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it('names a face of an instance inside a sub-assembly by its path, as a picked item has it', () => {
    const { view, shown } = effectsPage(1);
    const picked = { kind: 'face', id: 'JHC', surface: 'plane', path: ['Msub', 'Minst3'] };
    expect(view.call('view.highlight', { owner: 'acme', items: [{ path: ['Msub', 'Minst3'], id: 'JHD' }, picked] })).toEqual({ value: undefined });
    expect(shown()).toEqual(['COMMENT JHC.Msub.Minst3', 'COMMENT JHD.Msub.Minst3']);
    expect(view.call('view.highlight', { owner: 'acme', items: [{ instance: 'Msub', path: ['Msub', 'Minst3'], id: 'JHD' }] })).toMatchObject({
      error: { code: 'invalid-args' },
    });
  });

  it('draws its highlight again after Onshape clears its own comment highlight, which clears every one of the type', () => {
    const { view, comments, redrawn } = effectsPage();
    view.call('view.highlight', { owner: 'acme', items: ['JHD'] });
    comments.reset();
    expect(redrawn).toEqual([['JHD']]);
  });
});

describe('view.highlight in a color', () => {
  const amber = '#e6a23c';
  const lilac = '#9b6fe6';

  it("draws a package's items in the color it names, and gives Onshape back its colors once no package uses them", () => {
    const { view, shown, lent } = effectsPage();
    expect(view.call('view.highlight', { owner: 'acme', items: ['JHD'], color: amber })).toEqual({ value: undefined });
    view.call('view.highlight', { owner: 'initech', items: ['JJD'], color: lilac, outline: true });
    view.call('view.highlight', { owner: 'globex', items: ['JHC'] });
    expect(shown()).toEqual([`${lilac} JJD outline`, `${amber} JHD`, 'COMMENT JHC']);
    view.call('view.highlight', { owner: 'acme', items: [] });
    expect(shown()).toEqual([`${lilac} JJD outline`, 'COMMENT JHC']);
    expect(lent()).toHaveLength(1);
    view.call('view.endEffects', {});
    expect(shown()).toEqual([]);
    expect(lent()).toEqual([]);
  });

  it('draws groups in several colors in one call, which replaces the whole of the last, and an empty list clears every color', () => {
    const { view, shown, lent } = effectsPage();
    const groups = [{ items: ['JHD'], color: amber }, { items: ['JJD'], color: lilac, outline: true }, { items: ['JHC'] }];
    expect(view.call('view.highlight', { owner: 'acme', items: groups })).toEqual({ value: undefined });
    expect(shown()).toEqual([`${lilac} JJD outline`, `${amber} JHD`, 'COMMENT JHC']);
    view.call('view.highlight', { owner: 'acme', items: ['JHC'], color: amber });
    expect(shown()).toEqual([`${amber} JHC`]);
    expect(lent()).toHaveLength(1);
    view.call('view.highlight', { owner: 'initech', items: ['JHD'] });
    view.call('view.highlight', { owner: 'acme', items: [] });
    expect(shown()).toEqual(['COMMENT JHD']);
    expect(lent()).toEqual([]);
  });

  it('refuses a list that mixes items and groups, a group with more than its look, and a look beside groups, and changes nothing', () => {
    const { view, shown } = effectsPage();
    view.call('view.highlight', { owner: 'acme', items: ['JHD'] });
    expect(view.call('view.highlight', { owner: 'acme', items: ['JJD', { items: ['JHC'] }] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(view.call('view.highlight', { owner: 'acme', items: [{ items: ['JHC'], hue: amber }] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(view.call('view.highlight', { owner: 'acme', items: [{ items: ['JHC'] }], color: amber })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(view.call('view.highlight', { owner: 'acme', items: [{ items: ['JHC'], color: 'amber' }] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(shown()).toEqual(['COMMENT JHD']);
  });

  it("shows a highlight with no color even when Onshape's colors cannot be found", () => {
    const { view, shown } = effectsPage(0, ['highlightColors']);
    expect(view.call('view.highlight', { owner: 'acme', items: ['JHD'] })).toEqual({ value: undefined });
    expect(shown()).toEqual(['COMMENT JHD']);
    expect(view.call('view.highlight', { owner: 'acme', items: ['JJD'], color: amber })).toMatchObject({ error: { code: 'not-available' } });
  });

  it('gives a lent kind its color back when the tab changes, even after Onshape made its view manager anew', () => {
    const { view, lent, manager, tab } = effectsPage();
    view.call('view.highlight', { owner: 'acme', items: ['JHD'], color: amber });
    manager.removeSelectionListHandler = () => {
      throw new Error('The view manager is gone.');
    };
    tab.id = 'e2';
    view.call('view.endEffects', {});
    expect(lent()).toEqual([]);
  });

  it('lends a kind Onshape shows nothing in before one its own tool is using', () => {
    const { view, lent, profileInspector } = effectsPage();
    profileInspector.add([{ id: 'JHC', suppressInteriorHighlight: false, getIdForCollection: () => 'JHC' }]);
    ['#ff0000', '#00ff00', '#0000ff', '#ffff00'].forEach((color, i) => view.call('view.highlight', { owner: `p${i}`, items: ['JHD'], color }));
    expect(lent()).not.toContain('PROFILE_INSPECTOR');
    expect(lent()).toHaveLength(4);
  });

  it('draws one color named by two packages, in any case of its letters, once', () => {
    const { view, shown, lent } = effectsPage();
    view.call('view.highlight', { owner: 'acme', items: ['JHD'], color: amber });
    view.call('view.highlight', { owner: 'initech', items: ['JJD'], color: amber.toUpperCase() });
    expect(shown()).toEqual([`${amber} JHD`, `${amber} JJD`]);
    expect(lent()).toHaveLength(1);
  });

  it('refuses a color past the ones a tab can show at once, and a color that is not #rrggbb, and changes nothing', () => {
    const { view, shown } = effectsPage();
    const colors = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff'];
    colors.forEach((color, i) => expect(view.call('view.highlight', { owner: `p${i}`, items: ['JHD'], color })).toEqual({ value: undefined }));
    const before = shown();
    expect(view.call('view.highlight', { owner: 'p5', items: ['JJD'], color: '#ff00ff' })).toMatchObject({ error: { code: 'busy' } });
    // Once a color is cleared, another may take its place.
    view.call('view.highlight', { owner: 'p0', items: [] });
    expect(view.call('view.highlight', { owner: 'p5', items: ['JHD'], color: '#ff00ff' })).toEqual({ value: undefined });
    expect(view.call('view.highlight', { owner: 'p5', items: ['JJD'], color: 'amber' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(shown()).toHaveLength(before.length);
  });

  it('draws a color again after Onshape clears the kind it lent with a list of its own', () => {
    const { view, profileInspector, redrawn } = effectsPage();
    ['#ff0000', '#00ff00', '#0000ff'].forEach((color, i) => view.call('view.highlight', { owner: `p${i}`, items: ['JHD'], color }));
    view.call('view.highlight', { owner: 'acme', items: ['JJD'], color: lilac });
    profileInspector.reset();
    expect(redrawn).toEqual([['JJD']]);
  });

  it('gives a kind back when drawing it again after Onshape cleared it fails, and draws it anew with the next call', () => {
    const { view, profileInspector, manager, lent, shown } = effectsPage();
    ['#ff0000', '#00ff00', '#0000ff'].forEach((color, i) => view.call('view.highlight', { owner: `p${i}`, items: ['JHD'], color }));
    view.call('view.highlight', { owner: 'acme', items: ['JJD'], color: lilac });
    expect(lent()).toContain('PROFILE_INSPECTOR');
    const reset = manager.resetSelectionListHighlights;
    manager.resetSelectionListHighlights = () => {
      throw new Error('The view manager is gone.');
    };
    profileInspector.reset();
    expect(lent()).not.toContain('PROFILE_INSPECTOR');
    manager.resetSelectionListHighlights = reset;
    view.call('view.highlight', { owner: 'acme', items: ['JJD'], color: lilac });
    expect(shown()).toContain(`${lilac} JJD`);
  });

  it('gives a color back when Onshape refuses the first draw in it, and answers the error', () => {
    const { view, manager, lent, shown } = effectsPage();
    const handle = manager.handleSelectionListHighlights;
    manager.handleSelectionListHighlights = () => {
      throw new Error('The view manager is gone.');
    };
    expect(view.call('view.highlight', { owner: 'acme', items: ['JHD'], color: lilac })).toMatchObject({ error: {} });
    expect(lent()).toEqual([]);
    manager.handleSelectionListHighlights = handle;
    view.call('view.highlight', { owner: 'acme', items: ['JHD'], color: lilac });
    expect(shown()).toEqual([`${lilac} JHD`]);
  });

  it("draws Onshape's own lists of a lent kind again when cadflow gives the kind back", () => {
    const { view, profileInspector, redrawn, lent } = effectsPage();
    profileInspector.add([{ id: 'JHC', suppressInteriorHighlight: false, getIdForCollection: () => 'JHC' }]);
    ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff'].forEach((color, i) => view.call('view.highlight', { owner: `p${i}`, items: ['JHD'], color }));
    expect(lent()).toContain('PROFILE_INSPECTOR');
    view.call('view.endEffects', {});
    expect(redrawn).toContainEqual(['JHC']);
  });

  it("leaves colors off when a kind's look is not in the shape cadflow knows, and the comment blue on", () => {
    const { view, shown, lent } = effectsPage(0, [], (looks) => delete looks.FILTERED_ENTITIES!.colorBorder);
    expect(view.call('view.highlight', { owner: 'acme', items: ['JJD'], color: lilac })).toMatchObject({ error: { code: 'not-available' } });
    expect(view.call('view.highlight', { owner: 'acme', items: ['JHD'] })).toEqual({ value: undefined });
    expect(shown()).toEqual(['COMMENT JHD']);
    expect(lent()).toEqual([]);
  });

  it("draws a face of an instance in a color without Onshape's outline of its part, as a comment does", () => {
    const { view, manager, derived } = effectsPage(1);
    view.call('view.highlight', { owner: 'acme', items: [{ instance: 'Minst2', id: 'JHC' }], color: lilac });
    expect(derived.get('JHC.Minst2')).toBe(false);
    expect(manager.addDerivedEntityHighlights).toBe(true);
  });
});

describe('view.endEffects', () => {
  it("ends one package's effects, or every package's", () => {
    const { view, shown } = effectsPage();
    view.call('view.highlight', { owner: 'acme', items: ['JHD'] });
    view.call('view.highlight', { owner: 'initech', items: ['JJD'] });
    view.call('view.endEffects', { owner: 'acme' });
    expect(shown()).toEqual(['COMMENT JJD']);
    view.call('view.endEffects', {});
    expect(shown()).toEqual([]);
  });
});

describe('view.isolate', () => {
  it("isolates the package's items with Onshape's own isolate, and gives the person's settings back after", () => {
    const { view, isolate, preferences } = effectsPage();
    expect(view.call('view.isolate', { owner: 'acme', items: ['JJD'], opacity: 0.5, internal: false, selectable: true })).toEqual({ value: undefined });
    expect(isolate.isolated).toEqual(['JJD']);
    expect(preferences.isolateGhostSliderValue).toBe(2);
    expect(isolate.currentIsolateManager.isInPickingMode).toBe(true);
    view.call('view.isolate', { owner: 'acme', items: [] });
    expect(isolate.isolated).toEqual([]);
    expect(preferences).toEqual({
      isolateGhostSliderValue: 1.2,
      isolateTranslucentSliderValue: 30,
      isolateMakeTranslucentModeEnabled: false,
      isolateEnableSelectionDesire: false,
    });
  });

  it('sets the transparency of the translucent mode when the rest shows its inside', () => {
    const { view, isolate, preferences } = effectsPage();
    view.call('view.isolate', { owner: 'acme', items: ['JJD'], opacity: 0.25, internal: true });
    expect(isolate.currentIsolateManager.translucent).toBe(true);
    expect(preferences.isolateTranslucentSliderValue).toBe(25);
    expect(preferences.isolateMakeTranslucentModeEnabled).toBe(true);
  });

  it('is busy while the person, or another package, isolates something', () => {
    const { view, isolate } = effectsPage();
    isolate.personIsolates(['JHD']);
    expect(view.call('view.isolate', { owner: 'acme', items: ['JJD'] })).toMatchObject({ error: { code: 'busy' } });
    isolate.clearAllIsolateNoAnimation();
    view.call('view.isolate', { owner: 'acme', items: ['JJD'] });
    expect(view.call('view.isolate', { owner: 'initech', items: ['JHD'] })).toEqual({
      error: { code: 'busy', message: 'acme already isolates parts in this tab. It must end its isolate first.' },
    });
  });

  it('lets go as soon as the person closes the isolate, and leaves a setting the person changed since', () => {
    const { view, isolate, preferences } = effectsPage();
    view.call('view.isolate', { owner: 'acme', items: ['JJD'], opacity: 0.5, selectable: true });
    // The person moves the slider, then closes Onshape's isolate panel.
    preferences.isolateGhostSliderValue = 3;
    isolate.clearAllIsolateNoAnimation();
    expect(preferences).toMatchObject({ isolateGhostSliderValue: 3, isolateEnableSelectionDesire: false });
    expect(view.call('view.isolate', { owner: 'initech', items: ['JHD'] })).toEqual({ value: undefined });
  });

  it("never ends the person's own isolate, made after they closed the package's", () => {
    const { view, isolate } = effectsPage();
    view.call('view.isolate', { owner: 'acme', items: ['JJD'] });
    isolate.clearAllIsolateNoAnimation();
    isolate.personIsolates(['JHD']);
    view.call('view.isolate', { owner: 'acme', items: [] });
    view.call('view.endEffects', { owner: 'acme' });
    expect(isolate.isolated).toEqual(['JHD']);
    expect(view.call('view.isolate', { owner: 'acme', items: ['JJD'] })).toMatchObject({ error: { code: 'busy' } });
  });

  it('puts back what every isolate of a package set, when it isolates again before it ends', () => {
    const { view, preferences } = effectsPage();
    view.call('view.isolate', { owner: 'acme', items: ['JJD'], opacity: 0.5, selectable: true });
    view.call('view.isolate', { owner: 'acme', items: ['JHD'], internal: true, opacity: 0.1 });
    view.call('view.isolate', { owner: 'acme', items: [] });
    expect(preferences).toEqual({
      isolateGhostSliderValue: 1.2,
      isolateTranslucentSliderValue: 30,
      isolateMakeTranslucentModeEnabled: false,
      isolateEnableSelectionDesire: false,
    });
  });

  it('keeps a setting the person changed during the isolate, when the package isolates again', () => {
    const { view, preferences } = effectsPage();
    view.call('view.isolate', { owner: 'acme', items: ['JJD'], opacity: 0.5 });
    preferences.isolateGhostSliderValue = 3;
    view.call('view.isolate', { owner: 'acme', items: ['JHD'], opacity: 0.25 });
    view.call('view.isolate', { owner: 'acme', items: [] });
    expect(preferences.isolateGhostSliderValue).toBe(3);
  });

  it('puts the settings back when Onshape refuses the isolate', () => {
    const { view, isolate, preferences } = effectsPage();
    isolate.isolateSelections = () => {
      throw new Error('No.');
    };
    expect(view.call('view.isolate', { owner: 'acme', items: ['JJD'], opacity: 0.25 })).toMatchObject({ error: { code: 'failed' } });
    view.call('view.endEffects', { owner: 'acme' });
    expect(preferences.isolateGhostSliderValue).toBe(1.2);
  });

  it("turns isolate off when Onshape's isolate has no panel to tell cadflow's isolate by", () => {
    const { view, isolate } = effectsPage();
    delete (isolate.currentIsolateManager as { dialog?: unknown }).dialog;
    expect(view.selfTest().find((check) => check.piece === 'isolate')).toMatchObject({ ok: false });
    expect(view.call('view.isolate', { owner: 'acme', items: ['JJD'] })).toMatchObject({ error: { code: 'not-available' } });
  });

  it('does nothing on an empty list from a package that isolates nothing, even while another does', () => {
    const { view, isolate } = effectsPage();
    view.call('view.isolate', { owner: 'acme', items: ['JJD'] });
    expect(view.call('view.isolate', { owner: 'initech', items: [] })).toEqual({ value: undefined });
    expect(isolate.isolated).toEqual(['JJD']);
  });

  it('refuses an opacity outside 0 to 1', () => {
    const { view } = effectsPage();
    expect(view.call('view.isolate', { owner: 'acme', items: ['JJD'], opacity: 2 })).toMatchObject({ error: { code: 'invalid-args' } });
  });
});

// btTs is Onshape's own namespace and may go in a release. cadflow then never finds the document
// open, and the view's effects say they wait for it.
describe('the view without btTs', () => {
  it('answers not-available, rather than call the tab the wrong place', () => {
    const view = onshapeView({});
    for (const name of ['view.highlight', 'view.isolate']) {
      expect(view.call(name, { owner: 'acme', items: ['JHD'] })).toMatchObject({
        error: { code: 'not-available', message: expect.stringContaining('needs the document open with its tab on screen') },
      });
    }
  });

  it('turns nothing off on a tab that is no Part Studio or Assembly', () => {
    expect(
      effectsPage(2)
        .view.selfTest()
        .map((check) => check.piece),
    ).toEqual(['documentModel', 'activeElement']);
  });
});

// A Part Studio with two parts, a sketch, a plane, a mate connector and its origin shown and one of each hidden, or an Assembly with an instance and a
// subassembly of two, whose view draws onto a canvas, keeping what each draw used.
function picturePage(elementType = 0) {
  const visibility: Record<string, number> =
    elementType === 1
      ? { M1: 1, M2: 1, 'M2.I1': 1, 'M2.I2': 1, Origin: 1, 'Mate 1': 1, 'Connector 1': 0 }
      : { JHD: 1, JID: 1, JKD: 0, 'Sketch 1': 1, 'Sketch 2': 0, Top: 1, Front: 0, 'Mate connector 1': 1, 'Mate connector 2': 0, Origin: 1 };
  const occurrence = (part: string) =>
    part in visibility ? { getVisibility: () => visibility[part]!, setVisibility: (v: number) => (visibility[part] = v) } : null;
  // What an Assembly draws beside its instances.
  const mark = (id: string) => ({
    get isHidden() {
      return visibility[id] === 0;
    },
    hide: () => (visibility[id] = 0),
    show: () => (visibility[id] = 1),
  });
  type Cam = { eye: number[]; direction: number[]; up: number[]; top: number; bottom: number };
  const makeCamera = (from: Partial<Cam> = {}): Cam & Record<string, unknown> => {
    const c = {
      eye: [0.1, -0.1, 0.1],
      direction: [-0.577, 0.577, -0.577],
      up: [0, 0, 1],
      top: 0.1,
      bottom: -0.1,
      ...from,
      isPerspective: () => false,
      getPerspectiveCamera: () => ({ angle: 45 }),
      getOrthographicCamera: () => c,
      clone: () => makeCamera({ eye: [...c.eye], direction: [...c.direction], up: [...c.up], top: c.top, bottom: c.bottom }),
      copyFrom: (other: Cam) =>
        Object.assign(c, { eye: [...other.eye], direction: [...other.direction], up: [...other.up], top: other.top, bottom: other.bottom }),
      setViewPositionAndOrientation: (eye: ArrayLike<number>, direction: ArrayLike<number>, up: ArrayLike<number>) =>
        Object.assign(c, { eye: Array.from(eye), direction: Array.from(direction), up: Array.from(up) }),
      setExtents: (e: number[]) => Object.assign(c, { bottom: e[1], top: e[4] }),
      getFrame: () => [...c.up, ...c.direction, ...c.eye],
    };
    return c;
  };
  const camera = makeCamera();
  const draws: { camera: Cam | null; shown: string[]; cube: boolean }[] = [];
  let failDraw = false;
  let cube = true;
  const viewer = {
    getCamera: () => camera,
    animateToView: () => undefined,
    getAnimationController: () => ({ isCameraAnimating: () => false }),
    requestDraw: () => undefined,
    isReadyForDrawing: () => true,
    viewManipulator: { hide: () => (cube = false), show: () => (cube = true) },
    getFitBounds: () => ({}),
    // Onshape's fit keeps the camera's turn and moves its eye back from the model.
    getPrimaryViewController: () => ({
      getZoomFitTargetCamera: (frame: number[]) =>
        makeCamera({ up: frame.slice(0, 3), direction: frame.slice(3, 6), eye: frame.slice(3, 6).map((n) => -n), top: 0.05, bottom: -0.05 }),
    }),
    draw: (_time?: number, options?: { camera?: Cam; forPrint?: boolean }) => {
      if (failDraw && options?.camera) throw new Error('lost the GL context');
      const used = options?.camera ?? null;
      draws.push({
        camera: used && { eye: used.eye, direction: used.direction, up: used.up, top: used.top, bottom: used.bottom },
        shown: Object.keys(visibility).filter((part) => visibility[part] === 1),
        cube,
      });
    },
    getModelViewManagers: () => ({
      getManager: () =>
        elementType === 1
          ? {
              displayedElementId: 'e1',
              assemblies: {
                e1: {
                  occurrences: Object.fromEntries(['', 'M1', 'M2', 'M2.I1', 'M2.I2'].map((path) => [path, {}])),
                  originGraphics: mark('Origin'),
                  mateIndicatorGraphics: { m1: mark('Mate 1') },
                  mateConnectorGraphics: { c1: mark('Connector 1') },
                },
              },
            }
          : { displayedPartStudio: studio, getDisplayedPartStudio: () => studio },
    }),
    // The view keeps an Assembly's occurrences by number, given for each path.
    getOccurrenceIdManager: () => ({ getIdForName: (path: string) => Object.keys(visibility).indexOf(path) }),
    getOccurrenceDataManager: () => ({ getOccurrenceData: (id: number) => occurrence(Object.keys(visibility)[id] ?? '') }),
  };
  const beside = (named: string, component: string, hide: string, show: string) => ({
    [component]: { getVisibleFeatureIds: () => Object.keys(visibility).filter((id) => id.startsWith(named) && visibility[id] === 1) },
    [hide]: (id: string) => (visibility[id] = 0),
    [show]: (id: string) => (visibility[id] = 1),
  });
  const studio = {
    bodyComponent: {
      bodyMetaData: { JHD: {}, JID: {}, JKD: {} } as Record<string, { constituentBodyIds_?: string[] }>,
      getBodyOccurrenceData: (part: string) => occurrence(part),
    },
    ...beside('Sketch', 'sketchComponent', 'hideSketch', 'showSketch'),
    ...beside('Top', 'planeComponent', 'hideConstructionPlane', 'showConstructionPlane'),
    ...beside('Mate', 'mateConnectorComponent', 'hideMateConnector', 'showMateConnector'),
    ...beside('Origin', 'pointBodyComponent', 'hidePointBodies', 'showPointBodies'),
  };
  const canvas = { width: 800, height: 600, toDataURL: () => `data:image/png;base64,${Buffer.from(JSON.stringify(draws.at(-1))).toString('base64')}` };
  const element = { get: (key: string) => ({ elementId: 'e1', elementType })[key], definition };
  const root = {
    btTs: {
      ui: { model: { document: { Model: { getOpenDocumentModel: () => ({ get: () => undefined, getActiveElement: () => element }) } } }, ...shownBy },
      graphics: { camera: { getActiveViewer: () => viewer } },
      serialize: { assembly: { BTOccurrence: { getOccurrenceFromPathString: (path: string) => ({ path }) } } },
    },
    document: { querySelector: (selector: string) => (selector === 'canvas#canvas' ? canvas : null) },
  };
  const drawn = (png: string) => JSON.parse(Buffer.from(png, 'base64').toString()) as (typeof draws)[number];
  return { root, camera, studio, visibility, draws, drawn, failDraw: () => (failDraw = true), cube: () => cube };
}

describe('pictures of the view', () => {
  it('draws the picture with a camera of its own and only the parts asked for, then puts the view back as it was', async () => {
    const p = picturePage();
    const view = onshapeView(p.root);
    const answer = (await view.call('view.picture', { camera: { eye: [0, 0, 500], direction: [0, 0, -2], up: [0, 1, 0], height: 40 }, items: ['JHD'] })) as {
      value: { format: string; data: string; width: number; height: number };
    };
    expect(answer.value).toMatchObject({ format: 'png', width: 800, height: 600 });
    expect(p.drawn(answer.value.data)).toEqual({
      camera: { eye: [0, 0, 0.5], direction: [0, 0, -1], up: [0, 1, 0], top: 0.02, bottom: -0.02 },
      shown: ['JHD'],
      cube: false,
    });
    // The person's view is drawn again, in the same moment, as it was: camera, parts and view cube.
    expect(p.draws.at(-1)).toEqual({ camera: null, shown: ['JHD', 'JID', 'Sketch 1', 'Top', 'Mate connector 1', 'Origin'], cube: true });
    expect(p.camera).toMatchObject({ eye: [0.1, -0.1, 0.1], direction: [-0.577, 0.577, -0.577], up: [0, 0, 1], top: 0.1, bottom: -0.1 });
  });

  it('shows the bodies a composite part is made of with it', async () => {
    const p = picturePage();
    p.studio.bodyComponent.bodyMetaData.JKD = { constituentBodyIds_: ['JHD'] };
    p.visibility.JKD = 1;
    const answer = (await onshapeView(p.root).call('view.picture', { items: ['JKD'] })) as { value: { data: string } };
    expect(p.drawn(answer.value.data).shown).toEqual(['JHD', 'JKD']);
  });

  it("fits what the picture shows when its camera has no eye, keeping the camera's turn", async () => {
    const p = picturePage();
    const view = onshapeView(p.root);
    const answer = (await view.call('view.picture', { camera: { direction: [0, 1, 0], up: [0, 0, 1] } })) as { value: { data: string } };
    expect(p.drawn(answer.value.data).camera).toEqual({ eye: [0, -1, 0], direction: [0, 1, 0], up: [0, 0, 1], top: 0.05, bottom: -0.05 });
  });

  it('puts the parts and the view cube back even when the picture cannot be drawn', async () => {
    const p = picturePage();
    const view = onshapeView(p.root);
    p.failDraw();
    expect(await view.call('view.picture', { items: ['JID'] })).toMatchObject({ error: { code: 'failed' } });
    expect(p.cube()).toBe(true);
    expect(p.draws.at(-1)).toEqual({ camera: null, shown: ['JHD', 'JID', 'Sketch 1', 'Top', 'Mate connector 1', 'Origin'], cube: true });
  });

  it('shows every instance of a subassembly it is given, and leaves the other instances, the origin and the mates out', async () => {
    const p = picturePage(1);
    const view = onshapeView(p.root);
    const answer = (await view.call('view.picture', { items: ['M2'] })) as { value: { data: string } };
    expect(p.drawn(answer.value.data).shown).toEqual(['M2', 'M2.I1', 'M2.I2']);
    expect(p.visibility).toEqual({ M1: 1, M2: 1, 'M2.I1': 1, 'M2.I2': 1, Origin: 1, 'Mate 1': 1, 'Connector 1': 0 });
    expect(await view.call('view.picture', { items: ['M2.I3'] })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it('takes items as view.highlight does: a face of an instance shows the whole instance', async () => {
    const p = picturePage(1);
    const view = onshapeView(p.root);
    const answer = (await view.call('view.picture', { items: [{ instance: 'M2.I1', id: 'JHD' }, 'M1'] })) as { value: { data: string } };
    // The subassembly that holds the instance stays shown, and its other instance does not.
    expect(p.drawn(answer.value.data).shown).toEqual(['M1', 'M2', 'M2.I1']);
    const picked = (await view.call('view.picture', {
      items: [
        { path: ['M2', 'I2'], id: 'JHD' },
        { kind: 'face', id: 'JHC', path: ['M1'] },
      ],
    })) as { value: { data: string } };
    expect(p.drawn(picked.value.data).shown).toEqual(['M1', 'M2', 'M2.I2']);
    const inside = (await view.call('view.picture', { items: [{ path: ['M2', 'I2'] }] })) as { value: { data: string } };
    expect(p.drawn(inside.value.data).shown).toEqual(['M2', 'M2.I2']);
  });

  it('refuses a face in a Part Studio, an id the view does not show, and an option it does not take', async () => {
    const p = picturePage();
    const view = onshapeView(p.root);
    expect(await view.call('view.picture', { items: [{ instance: 'M1', id: 'JHD' }] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await view.call('view.picture', { items: ['JZZ'] })).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('JZZ') } });
    expect(await view.call('view.picture', { size: 3 })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(p.draws).toEqual([]);
  });
});
