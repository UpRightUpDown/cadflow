import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pageWorld } from './onshape-base.ts';
import { dialogsKit } from './onshape-dialogs.ts';
import { pageKit } from './onshape-page.ts';

const onshapePage = (root: unknown, off: string[] = []) => {
  const world = pageWorld(root);
  for (const piece of off) world.off.set(piece, 'Not found.');
  return { ...world, ...pageKit(world, dialogsKit(world)) };
};

// Plain objects with the shapes the toolkit looks for. These test the toolkit's own rules: what it
// does when a piece is there, missing or the wrong shape. Whether Onshape's page has these shapes
// is checked against the real page by the scenarios.
function backbone(attributes: Record<string, unknown>) {
  return { attributes, get: (key: string) => attributes[key] };
}

// A list of Onshape's selection manager: its entries, and a stream that tells of each change.
function selectionList() {
  const subscribers = new Set<() => void>();
  return {
    models: [] as { selectionId: unknown }[],
    eventObservable: {
      subscribe: (fn: () => void) => {
        subscribers.add(fn);
        return { unsubscribe: () => subscribers.delete(fn) };
      },
    },
    change(ids: unknown[]) {
      this.models = ids.map((selectionId) => ({ selectionId }));
      for (const fn of subscribers) fn();
    },
    subscribers,
  };
}

function page(elementType = 0, dataType = '') {
  const turned: string[] = [];
  const nodes = [
    backbone({ featureId: 'Origin', name: 'Origin', featureType: 'origin', isDefaultFeature: true, hasRegenError: 0, suppressed: false }),
    backbone({ featureId: 'F1', name: 'Sketch 1', featureType: 'newSketch', hasRegenError: 0, suppressed: false }),
    backbone({ featureId: 'F2', name: 'Extrude 1', featureType: 'extrude', hasRegenError: 3, suppressed: false }),
    backbone({ featureId: 'F3', name: 'Fillet 1', featureType: 'fillet', hasRegenError: 0, suppressed: true }),
    backbone({ featureId: 'F4', name: '###name = #value', displayName: '#width = 40 mm', featureType: 'assignVariable', hasRegenError: 0, suppressed: false }),
    backbone({ featureId: '', name: '', featureType: null, isRollbackBar: true, hasRegenError: 0, suppressed: false }),
  ];
  const changes = new Map<string, Set<() => void>>();
  const element = {
    ...backbone({ elementId: 'e1', name: 'Part Studio 1', elementType, dataType, microversionId: { theId: 'm1' } }),
    nodes,
    featuresInitialized: true,
    on: (name: string, fn: () => void) => changes.set(name, (changes.get(name) ?? new Set()).add(fn)),
    off: (name: string, fn: () => void) => changes.get(name)?.delete(fn),
    edited: () => {
      for (const fn of changes.get('change:microversionId') ?? []) fn();
    },
  };
  const selected = selectionList();
  const hovered = selectionList();
  // The tab on screen, which the document tells of as another comes on screen.
  let active: { attributes: Record<string, unknown>; get: (key: string) => unknown } = element;
  const model = {
    ...backbone({ documentId: 'd1', workspaceId: 'w1', canEdit: true }),
    getActiveElement: () => active,
    getElements: () => [element],
    on: (name: string, fn: () => void) => heard.set(name, (heard.get(name) ?? new Set()).add(fn)),
    off: (name: string, fn: () => void) => heard.get(name)?.delete(fn),
    edited: () => {
      for (const fn of heard.get('change:microversionId') ?? []) fn();
    },
    show: (tab: typeof active) => {
      active = tab;
      for (const fn of heard.get('change:activeElement') ?? []) fn();
    },
  };
  let shown = 'Trimetric';
  const canvas = { getAttribute: (name: string) => (name === 'data-view-shown' ? shown : null) };
  // Onshape drops a turn or fit while another runs, and shows the view's name a while before it ends.
  let animating = false;
  const animate = (shows: () => void) => {
    animating = true;
    setTimeout(shows, 20);
    setTimeout(() => (animating = false), 60);
  };
  const viewer = {
    animateToStandardView: (name: string) => {
      if (animating) return;
      turned.push(name);
      if (name !== 'Dimetric') animate(() => (shown = name));
    },
    zoomFit: () => {
      if (animating) return;
      turned.push('fit');
      animate(() => undefined);
    },
    getAnimationController: () => ({ isCameraAnimating: () => animating }),
    // The Part Studio as the view drew it, with no parts, and where it draws each sketch's entities.
    getModelViewManagers: () => ({
      getManager: () => ({
        displayedPartStudio: {
          id: 'e1',
          microversionIdAndConfiguration: { microversion: { theId: 'm1' } },
          bodyComponent: { idToMetaData: {} },
          sketchComponent: { retrieveSketchEntityDeterministicId: () => null, idToMetaData: {} },
        },
      }),
    }),
    hasPendingBodiesToLoad: () => false,
    // The view's own events, which it fires as it draws.
    getEventDispatcher: () => events,
  };
  const heard = new Map<string, Set<() => void>>();
  const events = {
    on: (name: string, fn: () => void) => heard.set(name, (heard.get(name) ?? new Set()).add(fn)),
    off: (name: string, fn: () => void) => heard.get(name)?.delete(fn),
    fire: (name: string) => {
      for (const fn of heard.get(name) ?? []) fn();
    },
  };
  const partList = { parts: [] as unknown[], getPartsArray: () => partList.parts };
  const root = {
    btTs: {
      ui: {
        model: { document: { Model: { getOpenDocumentModel: () => model } } },
        controller: {
          documentcontroller: {
            Controller: {
              getOpenDocumentController: () => ({ getActivePartListController: () => ({ partListModel: partList }), getActiveFeatureController: () => null }),
            },
          },
        },
      },
      graphics: { viewer: { getActiveViewer: () => viewer } },
      selectionMgr: { getSelectionList: () => selected, getPreselectionList: () => hovered },
      elements: {
        featureSpecs: {
          FeatureSpecManager: {
            instance: { partStudioElementIdToFeatureSpecSet: {}, getFeatureSpec: () => null, getAreFeatureSpecsLoadedForCurrentElement: () => true },
          },
        },
      },
      // Onshape's AngularJS services, as btTs holds them, among them its configurations of each tab.
      get injector() {
        return services;
      },
    },
    document: { body: {}, querySelector: (selector: string) => (selector === 'canvas#canvas' ? canvas : null) },
  };
  const message = (name: string, fields: Record<string, unknown>) => ({ ...fields, getMessageName: () => name });
  const configuration = {
    inputs: [
      {
        gbtConfigurationParameter: message('bsedit.GBTMConfigurationParameterEnum', {
          parameterId: 'List_size',
          parameterName: 'Size',
          defaultValue: 'Small',
          options: [
            { option: 'Small', optionName: 'Small' },
            { option: 'Large_1', optionName: 'Large' },
          ],
        }),
      },
      { gbtConfigurationParameter: message('bsedit.GBTMConfigurationParameterBoolean', { parameterId: 'holes', parameterName: 'Holes', defaultValue: false }) },
      {
        gbtConfigurationParameter: message('bsedit.GBTMConfigurationParameterQuantity', {
          parameterId: 'Length',
          parameterName: 'Length',
          quantityType: 3,
          rangeAndDefault: { units: 'inch', minValue: 0.5, maxValue: 48, defaultValue: 4 },
        }),
      },
      { gbtConfigurationParameter: message('bsedit.GBTMConfigurationParameterString', { parameterId: 'Note', parameterName: 'Note', defaultValue: 'A' }) },
    ],
    // As Onshape's plain configuration gives it: each value as text, none for an input at its default.
    values: { List_size: 'Large_1', holes: 'true', Length: '150 mm' } as Record<string, unknown>,
  };
  const services: Record<string, unknown> = {
    ConfigurationsService: {
      getElementConfiguration: (id: string) => (id === 'e1' ? { configurationParameters: configuration.inputs } : undefined),
      getElementConfigurationPlainObject: (id: string) => (id === 'e1' ? configuration.values : null),
    },
  };
  return { root, turned, element, model, selected, hovered, changes, configuration, partList, events, heard };
}

// The page's lags and the toolkit's waits pass on a fake clock, which jumps to the next timer
// whenever nothing else is left to run.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setTimerTickMode('nextTimerAsync');
});
afterEach(() => vi.useRealTimers());

describe('onshapePage', () => {
  it('is not ready until a document is open with its tab on screen', () => {
    expect(onshapePage({}).ready()).toBe(false);
    const { root } = page();
    const model = root.btTs.ui.model.document.Model.getOpenDocumentModel();
    const loading = {
      ...root,
      btTs: { ...root.btTs, ui: { model: { document: { Model: { getOpenDocumentModel: () => ({ ...model, getActiveElement: () => null }) } } } } },
    };
    expect(onshapePage(loading).ready()).toBe(false);
    expect(onshapePage(page().root).ready()).toBe(true);
  });

  it('knows the place from the tab of the document on screen', () => {
    expect(onshapePage(page(0).root).place()).toBe('partStudio');
    expect(onshapePage(page(1).root).place()).toBe('assembly');
    expect(onshapePage(page(8).root).place()).toBe('variableStudio');
    expect(onshapePage(page(5).root).place()).toBe('onshape');
    expect(onshapePage(page(5, 'onshape-app/drawing').root).place()).toBe('drawing');
    expect(onshapePage({}).place()).toBe('none');
  });

  it('reads the document and the features, leaving out the default ones and the rollback bar', () => {
    const toolkit = onshapePage(page().root);
    expect(toolkit.call('document.info', {})).toEqual({
      value: { documentId: 'd1', workspaceId: 'w1', elementId: 'e1', elementName: 'Part Studio 1', place: 'partStudio', canEdit: true, versionId: null },
    });
    const saved = `https://cad.onshape.com/documents/${'d'.repeat(24)}/v/${'a'.repeat(24)}/e/${'e'.repeat(24)}`;
    expect(onshapePage(Object.assign(page().root, { location: { href: saved } })).call('document.info', {})).toMatchObject({
      value: { versionId: 'a'.repeat(24) },
    });
    expect(toolkit.call('partStudio.features', {})).toEqual({
      value: [
        { id: 'F1', name: 'Sketch 1', type: 'newSketch', state: 'ok' },
        { id: 'F2', name: 'Extrude 1', type: 'extrude', state: 'error' },
        { id: 'F3', name: 'Fillet 1', type: 'fillet', state: 'suppressed' },
        { id: 'F4', name: '#width = 40 mm', type: 'assignVariable', state: 'ok' },
      ],
    });
  });

  it("lists the document's tabs in the order of the tab bar, with their kinds, a Drawing's too", () => {
    const { root } = page();
    const tab = (elementId: string, name: string, elementType: number, index: number, dataType = '') =>
      backbone({ elementId, name, elementType, index, dataType });
    Object.assign(root.btTs.ui.model.document.Model.getOpenDocumentModel(), {
      getElements: () => [
        tab('a1', 'Assembly 1', 1, 1),
        tab('e1', 'Part Studio 1', 0, 0),
        tab('d1', 'Drawing 1', 5, 2, 'onshape-app/drawing'),
        tab('v1', 'Sizes', 8, 3),
        tab('f1', 'Gear tools', 3, 4),
        tab('b1', 'bracket.step', 2, 5),
      ],
    });
    expect(onshapePage(root).call('document.tabs', {})).toEqual({
      value: [
        { elementId: 'e1', name: 'Part Studio 1', type: 'partStudio' },
        { elementId: 'a1', name: 'Assembly 1', type: 'assembly' },
        { elementId: 'd1', name: 'Drawing 1', type: 'drawing' },
        { elementId: 'v1', name: 'Sizes', type: 'variableStudio' },
        { elementId: 'f1', name: 'Gear tools', type: 'featureStudio' },
        { elementId: 'b1', name: 'bracket.step', type: 'other' },
      ],
    });
  });

  it('is not available for a tab without an id, rather than answer a made-up one', () => {
    const { root } = page();
    Object.assign(root.btTs.ui.model.document.Model.getOpenDocumentModel(), { getElements: () => [backbone({ name: 'Part Studio 1', elementType: 0 })] });
    expect(onshapePage(root).call('document.tabs', {})).toMatchObject({ error: { code: 'not-available' } });
  });

  it("reads each part's name, material, color, opacity and whether it is hidden, leaving out what it has none of its own", () => {
    const { root, partList } = page();
    Object.assign(partList, {
      parts: [
        {
          id: 'JID',
          name: 'Part 1',
          isHidden: true,
          material: { id: '', name: '', libraryName: '', properties: {} },
          appearance: { color: new Uint8Array(), opacity: 255 },
        },
        {
          id: 'JKD',
          name: 'Bracket',
          material: {
            id: 'Aluminum - 6061',
            name: 'Aluminum - 6061',
            libraryName: 'Onshape Material Library',
            properties: { DENS: { value: '2720', units: 'kg/m^3' } },
          },
          appearance: { color: new Uint8Array([255, 0, 0]), opacity: 128 },
        },
        {
          id: 'JLD',
          name: 'Block',
          material: { id: 'CustomMaterial', name: 'Oak', libraryName: '', properties: { DENS: { value: '0.7', units: 'g/cm^3' } } },
          appearance: { color: new Uint8Array([0, 128, 255]), opacity: 255 },
        },
      ],
    });
    expect(onshapePage(root).call('partStudio.parts', {})).toEqual({
      value: [
        { id: 'JID', name: 'Part 1', material: null, color: null, opacity: 1, hidden: true },
        {
          id: 'JKD',
          name: 'Bracket',
          material: { name: 'Aluminum - 6061', library: 'Onshape Material Library', density: 2720 },
          color: '#ff0000',
          opacity: 0.5,
          hidden: false,
        },
        { id: 'JLD', name: 'Block', material: { name: 'Oak', library: null, density: null }, color: '#0080ff', opacity: 1, hidden: false },
      ],
    });
  });

  it("reads the Part Studio's configuration inputs of every kind, and the value each is set to", () => {
    const { root, configuration } = page();
    expect(onshapePage(root).call('partStudio.configuration', {})).toEqual({
      value: {
        inputs: [
          {
            id: 'List_size',
            name: 'Size',
            type: 'list',
            options: [
              { id: 'Small', name: 'Small' },
              { id: 'Large_1', name: 'Large' },
            ],
            default: 'Small',
          },
          { id: 'holes', name: 'Holes', type: 'checkbox', default: false },
          { id: 'Length', name: 'Length', type: 'length', units: 'inch', min: 0.5, max: 48, default: '4 in' },
          { id: 'Note', name: 'Note', type: 'text', default: 'A' },
        ],
        values: { List_size: 'Large_1', holes: true, Length: '150 mm', Note: 'A' },
      },
    });
    // A value in a form other than text, or a checkbox's other than 'true' or 'false', would be read wrong.
    for (const odd of [true, 'yes']) {
      configuration.values.holes = odd;
      expect(onshapePage(root).call('partStudio.configuration', {})).toMatchObject({ error: { code: 'not-available' } });
    }
    configuration.values.holes = 'true';
    // A number with no default, or a kind cadflow does not know, would be read wrong.
    const length = configuration.inputs[2]!.gbtConfigurationParameter as unknown as { rangeAndDefault: { defaultValue?: number } };
    delete length.rangeAndDefault.defaultValue;
    expect(onshapePage(root).call('partStudio.configuration', {})).toMatchObject({ error: { code: 'not-available' } });
    configuration.inputs.splice(2, 1, { gbtConfigurationParameter: { getMessageName: () => 'bsedit.GBTMConfigurationParameterColor' } });
    expect(onshapePage(root).call('partStudio.configuration', {})).toMatchObject({ error: { code: 'not-available' } });
    configuration.inputs.length = 0;
    expect(onshapePage(root).call('partStudio.configuration', {})).toEqual({ value: { inputs: [], values: {} } });
    expect(onshapePage({ ...root, btTs: { ...root.btTs, injector: {} } }).call('partStudio.configuration', {})).toMatchObject({
      error: { code: 'not-available' },
    });
  });

  it("lists the kinds of feature a Part Studio offers with the Feature Studio of a custom one, each parameter's kind, an array's items and a choice's options", async () => {
    const { root } = page();
    Object.assign(root.btTs.ui.model.document.Model.getOpenDocumentModel(), {
      getElements: () => [backbone({ elementId: '3'.repeat(24), name: 'Gears', elementType: 3 })],
    });
    const spec = (kind: string, fields: Record<string, unknown>) => ({ getMessageName: () => `bsedit.GBTParameterSpec${kind}`, ...fields });
    // Onshape lists a custom feature among its own; one can share a type with one of Onshape's. The
    // studio is a tab of this document, or one of another document, which has no name here.
    const specs = [
      {
        gbtSpec: {
          featureType: 'fillet',
          featureTypeName: 'Soft fillet',
          namespace: `d${'1'.repeat(24)}::v${'2'.repeat(24)}::e${'5'.repeat(24)}::m${'4'.repeat(24)}`,
          parameters: [],
        },
      },
      {
        gbtSpec: {
          featureType: 'fillet',
          featureTypeName: 'Fillet',
          namespace: '',
          parameters: [
            spec('Enum', { parameterId: 'filletType', parameterName: 'Fillet type', options: ['EDGE', 'FULL_ROUND'], optionNames: ['Edge', 'Full round'] }),
            spec('Array', {
              parameterId: 'pointOnEdgeSettings',
              parameterName: 'Points on edges',
              parameters: [spec('Query', { parameterId: 'edge', parameterName: 'Edge' })],
            }),
            spec('ReferenceImage', { parameterId: 'image', parameterName: 'Image' }),
          ],
        },
      },
      {
        gbtSpec: {
          featureType: 'linearPattern',
          featureTypeName: 'Linear pattern',
          namespace: '',
          parameters: [spec('FeatureList', { parameterId: 'instanceFunction', parameterName: 'Features to pattern' })],
        },
      },
      {
        gbtSpec: {
          featureType: 'importDerived',
          featureTypeName: 'Derived',
          namespace: '',
          parameters: [spec('ReferencePartStudio', { parameterId: 'partStudio', parameterName: 'Part Studio' })],
        },
      },
      {
        gbtSpec: {
          featureType: 'gear',
          featureTypeName: 'Gear',
          namespace: `e${'3'.repeat(24)}::m${'4'.repeat(24)}`,
          parameters: [spec('Quantity', { parameterId: 'teeth', parameterName: 'Teeth' })],
        },
      },
    ];
    const withSpecs = {
      ...root,
      btTs: {
        ...(root as { btTs: object }).btTs,
        elements: {
          featureSpecs: {
            FeatureSpecManager: {
              instance: {
                partStudioElementIdToFeatureSpecSet: { e1: { specs } },
                getFeatureSpec: () => null,
                getAreFeatureSpecsLoadedForCurrentElement: () => true,
              },
            },
          },
        },
      },
    };
    expect(await onshapePage(withSpecs).call('partStudio.featureTypes', {})).toEqual({
      value: [
        { type: 'fillet', name: 'Soft fillet', from: { elementId: '5'.repeat(24), name: null }, parameters: [] },
        {
          type: 'fillet',
          name: 'Fillet',
          from: null,
          parameters: [
            {
              id: 'filletType',
              name: 'Fillet type',
              kind: 'choice',
              options: [
                { id: 'EDGE', name: 'Edge' },
                { id: 'FULL_ROUND', name: 'Full round' },
              ],
            },
            { id: 'pointOnEdgeSettings', name: 'Points on edges', kind: 'list', items: [{ id: 'edge', name: 'Edge', kind: 'geometry' }] },
            { id: 'image', name: 'Image', kind: 'other' },
          ],
        },
        { type: 'linearPattern', name: 'Linear pattern', from: null, parameters: [{ id: 'instanceFunction', name: 'Features to pattern', kind: 'features' }] },
        { type: 'importDerived', name: 'Derived', from: null, parameters: [{ id: 'partStudio', name: 'Part Studio', kind: 'partStudio' }] },
        {
          type: 'gear',
          name: 'Gear',
          from: { elementId: '3'.repeat(24), name: 'Gears' },
          parameters: [{ id: 'teeth', name: 'Teeth', kind: 'quantity' }],
        },
      ],
    });
  });

  it('waits for Onshape to load what a Part Studio offers, and says so when it never does', async () => {
    try {
      const { root } = page();
      const answer = onshapePage(root).call('partStudio.featureTypes', {});
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('did not load') } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('answers no features of another workspace that opened while it waited, though its Part Studio has the same id', async () => {
    const { root, model } = page();
    const sets: Record<string, unknown> = {};
    let loaded = false;
    const instance = { partStudioElementIdToFeatureSpecSet: sets, getFeatureSpec: () => null, getAreFeatureSpecsLoadedForCurrentElement: () => loaded };
    const loading = { ...root, btTs: { ...(root as { btTs: object }).btTs, elements: { featureSpecs: { FeatureSpecManager: { instance } } } } };
    const offers = (type: string) => (sets.e1 = { specs: [{ gbtSpec: { featureType: type, featureTypeName: type, namespace: '', parameters: [] } }] });
    const on = onshapePage(loading);
    const answer = on.call('partStudio.featureTypes', {});
    model.attributes.workspaceId = 'w2';
    offers('gear');
    expect(await answer).toMatchObject({ error: { code: 'wrong-place' } });
    // Asked for right after another opened, while the page still has what the one before it offered.
    model.attributes.workspaceId = 'w3';
    const next = on.call('partStudio.featureTypes', {});
    setTimeout(() => (offers('shaft'), (loaded = true)), 20);
    expect(await next).toMatchObject({ value: [{ type: 'shaft' }] });
  });

  it('reads the folders of the feature list and what each holds', () => {
    const { root, element } = page();
    const folder = (nodeId: string, name: string, isStartFolder: boolean) => ({
      ...backbone({ featureId: nodeId, nodeId, name, isFolder: true, hasRegenError: 0 }),
      getNodeMsg: () => ({ isStartFolder }),
    });
    const [origin, f1, f2, f3, bar] = element.nodes;
    const withNode = (n: typeof f1) => backbone({ ...n!.attributes, nodeId: `N${String(n!.attributes.featureId)}` });
    element.nodes.splice(
      0,
      element.nodes.length,
      origin!,
      withNode(f1),
      folder('D1', 'Base', true),
      withNode(f2),
      folder('D2', 'Inner', true),
      withNode(f3),
      folder('D2e', 'End folder', false),
      folder('D1e', 'End folder', false),
      bar!,
    );
    const toolkit = onshapePage(root);
    expect(toolkit.call('partStudio.folders', {})).toEqual({
      value: [
        { id: 'D1', name: 'Base', folder: null, holds: ['F2', 'D2'] },
        { id: 'D2', name: 'Inner', folder: 'D1', holds: ['F3'] },
      ],
    });
    expect(toolkit.call('partStudio.features', {})).toEqual({
      value: expect.arrayContaining([{ id: 'F2', name: 'Extrude 1', type: 'extrude', state: 'error' }]),
    });
  });

  // The shapes and values Onshape's 3D view kept for a 40 x 20 x 25 mm block with a 10 mm hole
  // through it, and a 16 mm boss beside it, in meters.
  function geometry(element: ReturnType<typeof page>['element'], root: ReturnType<typeof page>['root']) {
    const points = (list: number[][]) => new Float32Array(list.flat());
    const ring = (center: number[], radius: number, n = 36) =>
      Array.from({ length: n + 1 }, (_, i) => [
        center[0]! + radius * Math.cos((2 * Math.PI * i) / n),
        center[1]! + radius * Math.sin((2 * Math.PI * i) / n),
        center[2]!,
      ]);
    // An edge drawn as wide lines: each segment's two ends, there and back.
    const segments = (list: number[][]) => list.slice(1).flatMap((to, i) => [list[i]!, to, to, list[i]!]);
    const face = (surfaceType: number, surfaceParameters: number[], flipComputedNormals: boolean, mesh: number[][]) => ({
      bodyId: 'JID',
      geometries: [{ surfaceType, surfaceParameters, flipComputedNormals }],
      meshIncrement: { points: points(mesh) },
    });
    const edge = (edgeType: number, mesh: number[][]) => ({
      bodyId: 'JID',
      geometries: [{ edgeType, isClosed: edgeType === 3 }],
      meshIncrement: { points: points(segments(mesh)) },
    });
    const idToMetaData: Record<string, unknown> = {
      // The feature that made the hole.
      hole: {
        ...face(1, [0.0127, 0.0063, 0.025, 0, 0, -1, -1, 0, 0, 0.00635], true, [
          ...ring([0.0127, 0.0063, 0.025], 0.00635),
          ...ring([0.0127, 0.0063, 0], 0.00635),
        ]),
        featureIds: ['F2'],
      },
      boss: face(1, [0.1, 0, 0.03, 0, 0, -1, -1, 0, 0, 0.008], false, [...ring([0.1, 0, 0.03], 0.008), ...ring([0.1, 0, 0], 0.008)]),
      bottom: face(0, [0.1, 0, 0, 0, 0, 1, 1, 0, 0], true, ring([0.1, 0, 0], 0.008)),
      rim: edge(3, ring([0.0127, 0.0063, 0.025], 0.00635)),
      side: edge(1, [
        [0, 0, 0],
        [0.04, 0, 0],
      ]),
      corner: {
        bodyId: 'JID',
        geometries: [{ point: [] }],
        meshIncrement: {
          points: points([
            [0.04, 0.02, 0.025],
            [0.04, 0.02, 0.025],
          ]),
        },
      },
      // The round a fillet leaves at the foot of a boss.
      round: face(4, [0.1, 0, 0.01, 0, 0, 1, 1, 0, 0, 0.009, 0.001], true, []),
      // A face Onshape gives no surface for.
      bare: { bodyId: 'JID', geometries: [{ surfaceType: 3 }] },
      // A face of a plane, which belongs to no part.
      planeFace: { geometries: [{ surfaceType: 0, surfaceParameters: [0, 0, 0, 0, 0, 1, 1, 0, 0] }] },
    };
    const shown = { microversion: { theId: 'm1' } };
    const studio = { id: 'e1', microversionIdAndConfiguration: shown, bodyComponent: { idToMetaData } };
    let pending = false;
    const viewer = root.btTs.graphics.viewer.getActiveViewer() as Record<string, unknown>;
    Object.assign(viewer, { getModelViewManagers: () => ({ getManager: () => ({ displayedPartStudio: studio }) }), hasPendingBodiesToLoad: () => pending });
    return {
      idToMetaData,
      studio,
      // The model changed, and the view shows it only a moment later.
      edit: (after: number) => {
        Object.assign(element.attributes, { microversionId: { theId: 'm2' } });
        setTimeout(() => (shown.microversion = { theId: 'm2' }), after);
      },
      // The view is still loading bodies, for a moment.
      loading: (after: number) => {
        pending = true;
        setTimeout(() => (pending = false), after);
      },
    };
  }

  it("reads a part's faces, edges and vertices by id, a hole and a boss among them, in millimeters", async () => {
    const { root, element } = page();
    geometry(element, root);
    const answer = await onshapePage(root).call('partStudio.geometry', {
      ids: ['hole', 'boss', 'bottom', 'rim', 'side', 'corner', 'round', 'bare', 'planeFace', 'JZZ'],
    });
    expect(answer).toEqual({
      value: [
        {
          kind: 'face',
          id: 'hole',
          box: [
            [6.35, -0.05, 0],
            [19.05, 12.65, 25],
          ],
          surface: 'cylinder',
          origin: [12.7, 6.3, 25],
          axis: [0, 0, -1],
          radius: 6.35,
          hole: true,
          ends: [
            [12.7, 6.3, 25],
            [12.7, 6.3, 0],
          ],
          part: 'JID',
          feature: 'F2',
        },
        {
          kind: 'face',
          id: 'boss',
          box: [
            [92, -8, 0],
            [108, 8, 30],
          ],
          surface: 'cylinder',
          origin: [100, 0, 30],
          axis: [0, 0, -1],
          radius: 8,
          hole: false,
          ends: [
            [100, 0, 30],
            [100, 0, 0],
          ],
          part: 'JID',
        },
        {
          kind: 'face',
          id: 'bottom',
          box: [
            [92, -8, 0],
            [108, 8, 0],
          ],
          surface: 'plane',
          origin: [100, 0, 0],
          normal: [0, 0, -1],
          part: 'JID',
        },
        {
          kind: 'edge',
          id: 'rim',
          box: [
            [6.35, -0.05, 25],
            [19.05, 12.65, 25],
          ],
          curve: 'circle',
          center: [12.7, 6.3, 25],
          axis: [0, 0, 1],
          radius: 6.35,
          part: 'JID',
        },
        {
          kind: 'edge',
          id: 'side',
          box: [
            [0, 0, 0],
            [40, 0, 0],
          ],
          curve: 'line',
          from: [0, 0, 0],
          to: [40, 0, 0],
          length: 40,
          part: 'JID',
        },
        { kind: 'vertex', id: 'corner', point: [40, 20, 25], part: 'JID' },
        { kind: 'face', id: 'round', surface: 'torus', origin: [100, 0, 10], axis: [0, 0, 1], radius: 9, minorRadius: 1, part: 'JID' },
        { kind: 'face', id: 'bare', surface: 'sphere', part: 'JID' },
        null,
        null,
      ],
    });
  });

  it('reads geometry only once the 3D view shows the model as it is now', async () => {
    const { root, element } = page();
    const { edit, loading, idToMetaData } = geometry(element, root);
    edit(100);
    setTimeout(() => (idToMetaData.later = idToMetaData.corner), 50);
    await expect(onshapePage(root).call('partStudio.geometry', { ids: ['later'] })).resolves.toEqual({
      value: [{ kind: 'vertex', id: 'later', point: [40, 20, 25], part: 'JID' }],
    });
    loading(100);
    setTimeout(() => (idToMetaData.loaded = idToMetaData.corner), 50);
    await expect(onshapePage(root).call('partStudio.geometry', { ids: ['loaded'] })).resolves.toEqual({
      value: [{ kind: 'vertex', id: 'loaded', point: [40, 20, 25], part: 'JID' }],
    });
    expect(onshapePage(root).call('partStudio.geometry', { ids: 'later' })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it("reads what the view draws at once for the selection, as with a dialog's preview showing, only for cadflow's own code", async () => {
    const { root, element } = page();
    geometry(element, root);
    // The view shows another version than the model's, as a feature dialog's preview does, for good.
    Object.assign(element.attributes, { microversionId: { theId: 'preview' } });
    expect(onshapePage(root).calls()).toMatchObject({ 'partStudio.drawnGeometry': { own: true }, 'assembly.drawnGeometry': { own: true } });
    await expect(onshapePage(root).call('partStudio.drawnGeometry', { ids: ['corner'] })).resolves.toEqual({
      value: [{ kind: 'vertex', id: 'corner', point: [40, 20, 25], part: 'JID' }],
    });
  });

  it('refuses at once, rather than wait, to read what the view draws while it still shows another tab', async () => {
    const { root, element } = page();
    const { studio } = geometry(element, root);
    // Another tab's ids may be the same, so its faces must never answer for this one's.
    studio.id = 'e0';
    await expect(onshapePage(root).call('partStudio.drawnGeometry', { ids: ['corner'] })).resolves.toMatchObject({
      error: { code: 'failed', message: expect.stringContaining('does not show the tab on screen yet') },
    });
  });

  it('reads geometry only once the 3D view shows the tab on screen, whose ids are its own', async () => {
    const { root, element } = page();
    const { idToMetaData, studio } = geometry(element, root);
    // The view still shows another tab, at the same version, as a new branch's tabs can be.
    studio.id = 'e0';
    setTimeout(() => (studio.id = 'e1'), 100);
    setTimeout(() => (idToMetaData.later = idToMetaData.corner), 50);
    await expect(onshapePage(root).call('partStudio.geometry', { ids: ['later'] })).resolves.toEqual({
      value: [{ kind: 'vertex', id: 'later', point: [40, 20, 25], part: 'JID' }],
    });
  });

  it("says the read is off when the view's geometry for the tab on screen is not in the shape cadflow expects", async () => {
    const { root, element } = page();
    const { studio } = geometry(element, root);
    Object.assign(studio, { bodyComponent: { idToMetaData: null } });
    await expect(onshapePage(root).call('partStudio.geometry', { ids: ['hole'] })).resolves.toMatchObject({ error: { code: 'not-available' } });
  });

  // An Assembly of the same part three times: at the origin, turned a quarter about z and moved
  // 100 mm along x inside a sub-assembly, and once more that Onshape has not drawn.
  function assembly() {
    const { root, element } = page(1);
    const { idToMetaData } = geometry(element, root);
    const occurrence = (path: string[], rows: number[][], at: number[], partIds = ['JID']) => ({
      partIds,
      occurrenceData: {
        occurrence: { path },
        transform: Object.fromEntries(rows.flatMap((row, i) => [...row.map((n, j) => [`m${i}${j}`, n]), [`m${i}3`, at[i]]])),
      },
    });
    const flat = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    const occurrences: Record<string, unknown> = {
      A: occurrence(['A'], flat, [0, 0, 0]),
      S: occurrence(['S'], flat, [0, 0, 0], []),
      'S.B': occurrence(
        ['S', 'B'],
        [
          [0, -1, 0],
          [1, 0, 0],
          [0, 0, 1],
        ],
        [0.1, 0, 0],
      ),
      C: occurrence(['C'], flat, [0, 0.2, 0]),
    };
    const bodyMetaData = { JID: { isTessellationLoaded: true } };
    const drawn = { id: 'p1', microversionIdAndConfiguration: { microversion: { theId: 'm9' } }, bodyComponent: { idToMetaData, bodyMetaData } };
    const unloaded = { ...drawn, bodyComponent: { idToMetaData, bodyMetaData: { JID: { isTessellationLoaded: false } } } };
    const shown = { occurrences, microversionIdAndConfiguration: { microversion: { theId: 'm1' } } };
    const manager = {
      assemblies: { e1: shown },
      getPartStudioDataFromOccurrence: (o: { path: string[] }) => (o.path.at(-1) === 'C' ? unloaded : drawn),
    };
    Object.assign(root.btTs.graphics.viewer.getActiveViewer(), { getModelViewManagers: () => ({ getManager: () => manager }) });
    return { root, element, shown, idToMetaData };
  }

  it("reads any instance's faces, edges and vertices by id, where the instance puts them, sub-assemblies included", async () => {
    const { root } = assembly();
    const answer = await onshapePage(root).call('assembly.geometry', {
      items: [
        { instance: 'A', id: 'hole' },
        { path: ['S', 'B'], id: 'hole' },
        { path: ['S', 'B'], id: 'rim' },
        { path: ['S', 'B'], id: 'side' },
        { path: ['S', 'B'], id: 'corner' },
        { instance: 'A', id: 'planeFace' },
        { instance: 'A', id: 'JZZ' },
      ],
    });
    expect(answer).toEqual({
      value: [
        {
          kind: 'face',
          id: 'hole',
          box: [
            [6.35, -0.05, 0],
            [19.05, 12.65, 25],
          ],
          surface: 'cylinder',
          origin: [12.7, 6.3, 25],
          axis: [0, 0, -1],
          radius: 6.35,
          hole: true,
          ends: [
            [12.7, 6.3, 25],
            [12.7, 6.3, 0],
          ],
          part: 'JID',
          feature: 'F2',
          path: ['A'],
        },
        {
          kind: 'face',
          id: 'hole',
          box: [
            [87.35, 6.35, 0],
            [100.05, 19.05, 25],
          ],
          surface: 'cylinder',
          origin: [93.7, 12.7, 25],
          axis: [0, 0, -1],
          radius: 6.35,
          hole: true,
          ends: [
            [93.7, 12.7, 25],
            [93.7, 12.7, 0],
          ],
          part: 'JID',
          feature: 'F2',
          path: ['S', 'B'],
        },
        {
          kind: 'edge',
          id: 'rim',
          box: [
            [87.35, 6.35, 25],
            [100.05, 19.05, 25],
          ],
          curve: 'circle',
          center: [93.7, 12.7, 25],
          axis: [0, 0, 1],
          radius: 6.35,
          part: 'JID',
          path: ['S', 'B'],
        },
        {
          kind: 'edge',
          id: 'side',
          box: [
            [100, 0, 0],
            [100, 40, 0],
          ],
          curve: 'line',
          from: [100, 0, 0],
          to: [100, 40, 0],
          length: 40,
          part: 'JID',
          path: ['S', 'B'],
        },
        { kind: 'vertex', id: 'corner', point: [80, 40, 25], part: 'JID', path: ['S', 'B'] },
        null,
        null,
      ],
    });
  });

  it('says which instance it cannot read: one not there, one of an Assembly, and one Onshape has not drawn', async () => {
    const { root } = assembly();
    const read = (items: unknown) => onshapePage(root).call('assembly.geometry', { items });
    await expect(read([{ path: ['S', 'Z'], id: 'hole' }])).resolves.toMatchObject({ error: { code: 'not-found', message: expect.stringContaining('S > Z') } });
    await expect(read([{ instance: 'S', id: 'hole' }])).resolves.toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('instance of an Assembly') },
    });
    await expect(read([{ instance: 'C', id: 'hole' }])).resolves.toMatchObject({ error: { code: 'failed', message: expect.stringContaining('not drawn') } });
    expect(read([{ id: 'hole' }])).toMatchObject({ error: { code: 'invalid-args' } });
    expect(read([{ instance: 'A', path: ['A'], id: 'hole' }])).toMatchObject({ error: { code: 'invalid-args' } });
    expect(read('hole')).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it("turns the Assembly's geometry reads off when the view keeps no table of its Assemblies", async () => {
    const { root } = assembly();
    const manager = (root.btTs.graphics.viewer.getActiveViewer() as unknown as { getModelViewManagers: () => { getManager: () => { assemblies: unknown } } })
      .getModelViewManagers()
      .getManager();
    manager.assemblies = null;
    await expect(onshapePage(root).call('assembly.geometry', { items: [{ instance: 'A', id: 'hole' }] })).resolves.toMatchObject({
      error: { code: 'not-available' },
    });
  });

  it('reads an Assembly only once the 3D view shows it as it is now', async () => {
    const { root, shown, idToMetaData } = assembly();
    setTimeout(() => (shown.microversionIdAndConfiguration = { microversion: { theId: 'm2' } }), 100);
    setTimeout(() => (idToMetaData.later = idToMetaData.corner), 50);
    const { element } = { element: root.btTs.ui.model.document.Model.getOpenDocumentModel().getActiveElement() };
    Object.assign(element.attributes, { microversionId: { theId: 'm2' } });
    await expect(onshapePage(root).call('assembly.geometry', { items: [{ instance: 'A', id: 'later' }] })).resolves.toEqual({
      value: [{ kind: 'vertex', id: 'later', point: [40, 20, 25], part: 'JID', path: ['A'] }],
    });
  });

  // A block 40 by 20 by 25 mm with a hole 10 mm across through it at (20, 10), as the 3D view
  // keeps it: each face drawn with the points of the edges around it, each edge as wide lines.
  function block() {
    const m = (v: number[]) => v.map((n) => n / 1000);
    const corner = (x: number, y: number, z: number) => m([x * 40, y * 20, z * 25]);
    const ring = (z: number) =>
      Array.from({ length: 37 }, (_, i) => m([20 + 5 * Math.cos((2 * Math.PI * i) / 36), 10 + 5 * Math.sin((2 * Math.PI * i) / 36), z]));
    const flat = (list: number[][]) => new Float32Array(list.flat());
    const segments = (list: number[][]) => list.slice(1).flatMap((to, i) => [list[i]!, to, to, list[i]!]);
    const v = (name: string) => corner(Number(name[1]), Number(name[2]), Number(name[3]));
    const vertex = (name: string) => ({ bodyId: 'JID', geometries: [{ point: [] }], meshIncrement: { points: flat([v(name)]) } });
    const line = (a: string, b: string) => ({ bodyId: 'JID', geometries: [{ edgeType: 1 }], meshIncrement: { points: flat(segments([v(a), v(b)])) } });
    const circle = (z: number) => ({ bodyId: 'JID', geometries: [{ edgeType: 3, isClosed: true }], meshIncrement: { points: flat(segments(ring(z))) } });
    const plane = (origin: number[], normal: number[], flip: boolean, points: number[][]) => ({
      bodyId: 'JID',
      geometries: [{ surfaceType: 0, surfaceParameters: [...origin, ...normal, 1, 0, 0], flipComputedNormals: flip }],
      meshIncrement: { points: flat(points) },
    });
    const corners = (...names: string[]) => names.map(v);
    const idToMetaData: Record<string, unknown> = {
      top: plane(m([0, 0, 25]), [0, 0, 1], false, [...corners('v001', 'v101', 'v111', 'v011'), ...ring(25)]),
      bottom: plane(m([0, 0, 0]), [0, 0, 1], true, [...corners('v000', 'v100', 'v110', 'v010'), ...ring(0)]),
      front: plane(m([0, 0, 0]), [0, 1, 0], true, corners('v000', 'v100', 'v101', 'v001')),
      right: plane(m([40, 0, 0]), [1, 0, 0], false, corners('v100', 'v110', 'v111', 'v101')),
      back: plane(m([0, 20, 0]), [0, 1, 0], false, corners('v110', 'v010', 'v011', 'v111')),
      left: plane(m([0, 0, 0]), [1, 0, 0], true, corners('v010', 'v000', 'v001', 'v011')),
      hole: {
        bodyId: 'JID',
        geometries: [{ surfaceType: 1, surfaceParameters: [...m([20, 10, 25]), 0, 0, -1, 1, 0, 0, 0.005], flipComputedNormals: true }],
        meshIncrement: { points: flat([...ring(25), ...ring(0)]) },
      },
      t1: line('v001', 'v101'),
      t2: line('v101', 'v111'),
      t3: line('v111', 'v011'),
      t4: line('v011', 'v001'),
      b1: line('v000', 'v100'),
      b2: line('v100', 'v110'),
      b3: line('v110', 'v010'),
      b4: line('v010', 'v000'),
      s1: line('v000', 'v001'),
      s2: line('v100', 'v101'),
      s3: line('v110', 'v111'),
      s4: line('v010', 'v011'),
      rimTop: circle(25),
      rimBottom: circle(0),
      ...Object.fromEntries(['v000', 'v100', 'v110', 'v010', 'v001', 'v101', 'v111', 'v011'].map((name) => [name, vertex(name)])),
      // Another part's face, which is not this part's.
      other: { bodyId: 'JKD', geometries: [{ surfaceType: 0, surfaceParameters: [0, 0, 0, 0, 0, 1, 1, 0, 0] }], meshIncrement: { points: flat([[0, 0, 0]]) } },
    };
    return { idToMetaData, bodyMetaData: { JID: { isTessellationLoaded: true }, JKD: { isTessellationLoaded: false } } };
  }

  it("lists a part's faces with their loops in order, its edges with the faces they bound, and its vertices", async () => {
    const { root, element } = page();
    const { studio } = geometry(element, root);
    Object.assign(studio, { bodyComponent: block() });
    const answer = (await onshapePage(root).call('partStudio.partGeometry', { part: 'JID' })) as {
      value: { faces: { id: string; loops: unknown }[]; edges: { id: string; faces: string[]; vertices: string[] }[]; vertices: unknown[]; box: unknown };
    };
    const { faces, edges, vertices, box } = answer.value;
    expect(box).toEqual([
      [0, 0, 0],
      [40, 20, 25],
    ]);
    expect(faces.map((face) => face.id)).toEqual(['top', 'bottom', 'front', 'right', 'back', 'left', 'hole']);
    // The outer loop first, counter-clockwise seen from the side the face faces, then the hole.
    expect(faces[0]).toEqual({
      kind: 'face',
      id: 'top',
      surface: 'plane',
      origin: [0, 0, 25],
      normal: [0, 0, 1],
      part: 'JID',
      box: [
        [0, 0, 25],
        [40, 20, 25],
      ],
      loops: [
        { edges: ['t1', 't2', 't3', 't4'], vertices: ['v001', 'v101', 'v111', 'v011'] },
        { edges: ['rimTop'], vertices: [] },
      ],
    });
    expect(faces[1]!.loops).toEqual([
      { edges: ['b4', 'b3', 'b2', 'b1'], vertices: ['v000', 'v010', 'v110', 'v100'] },
      { edges: ['rimBottom'], vertices: [] },
    ]);
    expect(faces[6]).toMatchObject({ surface: 'cylinder', hole: true, radius: 5, loops: [{ edges: ['rimTop'] }, { edges: ['rimBottom'] }] });
    expect(edges.find((edge) => edge.id === 'rimTop')).toEqual({
      kind: 'edge',
      id: 'rimTop',
      curve: 'circle',
      center: [20, 10, 25],
      axis: [0, 0, 1],
      radius: 5,
      part: 'JID',
      box: [
        [15, 5, 25],
        [25, 15, 25],
      ],
      faces: ['top', 'hole'],
      vertices: [],
    });
    expect(edges.find((edge) => edge.id === 't1')).toMatchObject({ from: [0, 0, 25], to: [40, 0, 25], faces: ['top', 'front'], vertices: ['v001', 'v101'] });
    expect(edges).toHaveLength(14);
    expect(vertices).toHaveLength(8);
  });

  it('lists a part by the name the parts list shows, and refuses a name that is no part or more than one', async () => {
    const { root, element, partList } = page();
    const { studio } = geometry(element, root);
    Object.assign(studio, { bodyComponent: block() });
    partList.parts = [
      { id: 'JID', name: 'Block' },
      { id: 'JKD', name: 'Plate' },
    ];
    const read = (part: string) => onshapePage(root).call('partStudio.partGeometry', { part });
    expect(await read('Block')).toEqual(await read('JID'));
    await expect(read('Nope')).resolves.toMatchObject({ error: { code: 'not-found', message: expect.stringContaining('Block, Plate') } });
    partList.parts.push({ id: 'JKF', name: 'Block' });
    await expect(read('Block')).resolves.toMatchObject({ error: { code: 'not-found', message: expect.stringContaining('JID, JKF') } });
  });

  it('keeps each body of a composite part to its own loops, where two bodies touch', async () => {
    const { root, element } = page();
    const { idToMetaData } = block();
    // A second block against the first, 40 mm along x, as its own body of one composite part.
    const beside = Object.fromEntries(
      Object.entries(idToMetaData).flatMap(([id, meta]) => {
        const entity = meta as { bodyId: string; meshIncrement?: { points: Float32Array } };
        if (entity.bodyId !== 'JID') return [];
        const points = entity.meshIncrement && new Float32Array(Array.from(entity.meshIncrement.points, (n, i) => (i % 3 === 0 ? n + 0.04 : n)));
        return [[`${id}B`, { ...entity, bodyId: 'JIE', ...(points ? { meshIncrement: { points } } : {}) }]];
      }),
    );
    const bodyMetaData = {
      JIC: { isTessellationLoaded: true, isComposite: true, constituentBodyIds_: ['JID', 'JIE'] },
      JID: { isTessellationLoaded: true },
      JIE: { isTessellationLoaded: true },
    };
    Object.assign(geometry(element, root).studio, { bodyComponent: { idToMetaData: { ...idToMetaData, ...beside }, bodyMetaData } });
    const answer = (await onshapePage(root).call('partStudio.partGeometry', { part: 'JIC' })) as {
      value: { faces: { id: string; loops: unknown }[]; edges: { id: string; faces: string[]; vertices: string[] }[] };
    };
    expect(answer.value.faces.find((face) => face.id === 'top')!.loops).toEqual([
      { edges: ['t1', 't2', 't3', 't4'], vertices: ['v001', 'v101', 'v111', 'v011'] },
      { edges: ['rimTop'], vertices: [] },
    ]);
    expect(answer.value.edges.find((edge) => edge.id === 't2')).toMatchObject({ faces: ['top', 'right'], vertices: ['v101', 'v111'] });
  });

  it('lists the part of an instance where the instance puts it, and refuses a part it cannot read', async () => {
    const { root } = assembly();
    const drawn = (
      root.btTs.graphics.viewer.getActiveViewer() as unknown as {
        getModelViewManagers: () => { getManager: () => { getPartStudioDataFromOccurrence: (o: unknown) => { bodyComponent: unknown } } };
      }
    )
      .getModelViewManagers()
      .getManager()
      .getPartStudioDataFromOccurrence({ path: ['A'] });
    drawn.bodyComponent = block();
    const answer = (await onshapePage(root).call('assembly.partGeometry', { path: ['S', 'B'] })) as { value: { faces: { id: string }[]; box: unknown } };
    expect(answer.value.box).toEqual([
      [80, 0, 0],
      [100, 40, 25],
    ]);
    expect(answer.value.faces[0]).toMatchObject({
      kind: 'face',
      id: 'top',
      surface: 'plane',
      origin: [100, 0, 25],
      normal: [0, 0, 1],
      part: 'JID',
      path: ['S', 'B'],
      loops: [
        { edges: ['t1', 't2', 't3', 't4'], vertices: ['v001', 'v101', 'v111', 'v011'] },
        { edges: ['rimTop'], vertices: [] },
      ],
    });
    expect(answer.value.faces[6]).toMatchObject({ id: 'hole', origin: [90, 20, 25], axis: [0, 0, -1] });
    await expect(onshapePage(root).call('assembly.partGeometry', { instance: 'C' })).resolves.toMatchObject({ error: { code: 'failed' } });
    await expect(onshapePage(root).call('assembly.partGeometry', { instance: 'S' })).resolves.toMatchObject({ error: { code: 'invalid-args' } });
    // An instance mirrored across x: its outline still runs counterclockwise seen from the side the face faces.
    const occurrences = (
      root.btTs.graphics.viewer.getActiveViewer() as unknown as {
        getModelViewManagers: () => { getManager: () => { assemblies: { e1: { occurrences: Record<string, unknown> } } } };
      }
    )
      .getModelViewManagers()
      .getManager().assemblies.e1.occurrences;
    occurrences.R = {
      partIds: ['JID'],
      occurrenceData: {
        occurrence: { path: ['R'] },
        transform: { m00: -1, m01: 0, m02: 0, m03: 0, m10: 0, m11: 1, m12: 0, m13: 0, m20: 0, m21: 0, m22: 1, m23: 0 },
      },
    };
    const mirrored = (await onshapePage(root).call('assembly.partGeometry', { instance: 'R' })) as { value: { faces: { id: string }[] } };
    expect(mirrored.value.faces[0]).toMatchObject({
      id: 'top',
      origin: [0, 0, 25],
      normal: [0, 0, 1],
      loops: [{ edges: ['t4', 't3', 't2', 't1'], vertices: ['v001', 'v011', 'v111', 'v101'] }, { edges: ['rimTop'] }],
    });
    const { root: studioRoot, element } = page();
    Object.assign(geometry(element, studioRoot).studio, { bodyComponent: block() });
    await expect(onshapePage(studioRoot).call('partStudio.partGeometry', { part: 'JKD' })).resolves.toMatchObject({ error: { code: 'failed' } });
    await expect(onshapePage(studioRoot).call('partStudio.partGeometry', { part: 'JZZ' })).resolves.toMatchObject({ error: { code: 'not-found' } });
  });

  it("reads a feature's parameters in the shapes a change takes, with each quantity's expression, and whether it is a custom feature", () => {
    const { root, element } = page();
    const message = (name: string, fields: Record<string, unknown>) => ({ ...fields, getMessageName: () => name });
    const parameters = [
      message('bsedit.GBTMParameterBoolean', { parameterId: 'midplane', value: false }),
      message('bsedit.GBTMParameterEnum', { parameterId: 'endBound', value: 'BLIND' }),
      // Onshape's own number can trail the expression; the expression is what a change sets.
      message('bsedit.GBTMParameterQuantity', { parameterId: 'depth', value: 1, units: 'inch', expression: '25 mm' }),
      message('bsedit.GBTMParameterString', { parameterId: 'note', value: 'hello' }),
      message('bsedit.GBTMParameterQueryList', {
        parameterId: 'entities',
        queries: [
          message('bsedit.GBTMIndividualSketchRegionQuery', { featureId: 'F1', deterministicIds: [] }),
          message('bsedit.GBTMIndividualSketchRegionQuery', { featureId: 'F1', deterministicIds: ['JHC'] }),
          message('bsedit.GBTMIndividualQuery', { deterministicIds: ['JDC', 'JHD'] }),
        ],
      }),
      message('bsedit.GBTMParameterQueryList', { parameterId: 'faces', queries: [message('bsedit.GBTMIndividualCreatedByQuery', {})] }),
      message('bsedit.GBTMParameterFeatureList', { parameterId: 'instanceFunction', featureIds: ['F1'] }),
      message('bsedit.GBTMParameterLookupTablePath', { parameterId: 'size', value: { holeType: 'Tapped', size: '#8' } }),
      message('bsedit.GBTMParameterArray', {
        parameterId: 'points',
        items: [
          message('bsedit.GBTMArrayParameterItem', {
            parameters: [
              message('bsedit.GBTMParameterQueryList', {
                parameterId: 'edge',
                queries: [message('bsedit.GBTMIndividualQuery', { deterministicIds: ['JHl'] })],
              }),
              message('bsedit.GBTMParameterQuantity', { parameterId: 'radius', expression: '2 mm' }),
            ],
          }),
        ],
      }),
      message('bsedit.GBTMParameterReference', { parameterId: 'imported' }),
      // Onshape keeps an array item's selection but its copy here has no ids: reading it back as an
      // empty selection would clear it, so the whole array is left out.
      message('bsedit.GBTMParameterArray', {
        parameterId: 'edges',
        items: [
          message('bsedit.GBTMArrayParameterItem', {
            parameters: [
              message('bsedit.GBTMParameterQueryList', { parameterId: 'edge', queries: [message('bsedit.GBTMIndividualQuery', { deterministicIds: [] })] }),
            ],
          }),
        ],
      }),
      message('bsedit.GBTMParameterQueryList', { parameterId: 'unresolved', queries: [message('bsedit.GBTMIndividualQuery', { deterministicIds: [] })] }),
      message('bsedit.GBTMParameterQueryList', {
        parameterId: 'noSketch',
        queries: [message('bsedit.GBTMIndividualSketchRegionQuery', { deterministicIds: [] })],
      }),
    ];
    element.nodes[2] = backbone({ ...element.nodes[2]!.attributes, namespace: '', featureMsg: { parameters } });
    element.nodes[3] = backbone({
      ...element.nodes[3]!.attributes,
      namespace: 'd9::v8::e123::m456',
      featureMsg: { parameters: [message('bsedit.GBTMParameterQuantity', { parameterId: 'teeth', expression: '12' })] },
    });
    const toolkit = onshapePage(root);
    expect(toolkit.call('partStudio.feature', { id: 'F2' })).toEqual({
      value: {
        id: 'F2',
        name: 'Extrude 1',
        type: 'extrude',
        state: 'error',
        custom: false,
        parameters: {
          midplane: false,
          endBound: 'BLIND',
          depth: '25 mm',
          note: 'hello',
          entities: [{ sketchRegions: 'F1' }, { id: 'JHC' }, { id: 'JDC' }, { id: 'JHD' }],
          instanceFunction: [{ feature: 'F1' }],
          size: { holeType: 'Tapped', size: '#8' },
          points: [{ edge: [{ id: 'JHl' }], radius: '2 mm' }],
        },
      },
    });
    expect(toolkit.call('partStudio.feature', { id: 'F9' })).toMatchObject({ error: { code: 'not-found', message: expect.stringContaining('F9') } });
    // By the name the feature list shows.
    expect(toolkit.call('partStudio.feature', { id: 'Extrude 1' })).toMatchObject({ value: { name: 'Extrude 1', type: 'extrude' } });
    // A custom feature reads the same way, as one cadflow does not change.
    expect(toolkit.call('partStudio.feature', { id: 'F3' })).toMatchObject({ value: { id: 'F3', custom: true, parameters: { teeth: '12' } } });
  });

  it("reads a sketch's entities where the 3D view draws them, in millimeters in the sketch's plane, with its constraints and dimensions", async () => {
    const { root, element } = page();
    const message = (name: string, fields: Record<string, unknown>) => ({ ...fields, getMessageName: () => name });
    const line = (geometry: Record<string, number>) => message('bsedit.GBTCurveGeometryLine', geometry);
    const circle = (geometry: Record<string, unknown>) => message('bsedit.GBTCurveGeometryCircle', geometry);
    // What the sketch keeps is where it was drawn, before Onshape solved it: these are not where it is.
    const entities = [
      message('bsedit.GBTMSketchCurveSegment', {
        entityId: 'a',
        isConstruction: false,
        startPointId: 'a.start',
        endPointId: 'a.end',
        geometry: line({ pntX: 0, pntY: 0, dirX: 1, dirY: 0 }),
      }),
      message('bsedit.GBTMSketchCurve', {
        entityId: 'k',
        isConstruction: true,
        centerId: 'k.center',
        geometry: circle({ radius: 0.001, xCenter: 0, yCenter: 0, clockwise: false }),
      }),
      message('bsedit.GBTMSketchCurveSegment', {
        entityId: 'arc',
        isConstruction: false,
        startPointId: 'arc.start',
        endPointId: 'arc.end',
        centerId: 'arc.center',
        geometry: circle({ radius: 0.001, xCenter: 0, yCenter: 0, clockwise: true }),
      }),
      message('bsedit.GBTMSketchPoint', { entityId: 'p', isConstruction: false, x: 0, y: 0 }),
      message('bsedit.GBTMSketchCurve', {
        entityId: 'e',
        isConstruction: false,
        centerId: 'e.center',
        geometry: message('bsedit.GBTCurveGeometryEllipse', {}),
      }),
    ];
    const text = (parameterId: string, value: string) => message('bsedit.GBTMParameterString', { parameterId, value });
    const constraints = [
      message('bsedit.GBTMSketchConstraint', { entityId: 'c1', constraintType: 1, parameters: [text('localFirst', 'p'), text('localSecond', 'a.end')] }),
      message('bsedit.GBTMSketchConstraint', {
        entityId: 'c2',
        constraintType: 12,
        parameters: [
          text('localFirst', 'a.start'),
          message('bsedit.GBTMParameterQueryList', {
            parameterId: 'externalSecond',
            queries: [message('bsedit.GBTMIndividualQuery', { deterministicIds: ['JDC'] })],
          }),
          message('bsedit.GBTMParameterEnum', { parameterId: 'direction', value: 'HORIZONTAL' }),
          message('bsedit.GBTMParameterQuantity', { parameterId: 'length', expression: '#gap' }),
        ],
      }),
      // Onshape's own dimension tool also keeps where its label sits.
      message('bsedit.GBTMSketchConstraint', {
        entityId: 'c3',
        constraintType: 22,
        parameters: [
          text('localFirst', 'e'),
          message('bsedit.GBTMParameterQuantity', { parameterId: 'labelDistance', expression: '0.01 m' }),
          message('bsedit.GBTMParameterQuantity', { parameterId: 'length', expression: '8 mm' }),
        ],
      }),
      message('bsedit.GBTMSketchConstraint', { entityId: 'c4', constraintType: 99, parameters: [text('localFirst', 'a')] }),
    ];
    // A sketch on the Front plane: its x is the model's x, its y the model's z, and it sits 5 mm along y.
    const planeMatrix = { m00: 1, m01: 0, m02: 0, m03: 0, m10: 0, m11: 0, m12: -1, m13: 0.005, m20: 0, m21: 1, m22: 0, m23: 0 };
    element.nodes[1] = backbone({
      ...element.nodes[1]!.attributes,
      isSketch: true,
      featureMsg: message('bsedit.GBTMSketch', { entities, constraints }),
      computedDataMsg: { planeMatrix },
    });
    // Where the 3D view draws each entity, in the model's meters, as Float32Array points.
    const at = (x: number, y: number) => [x / 1000, 0.005, y / 1000];
    const drawn: Record<string, number[][]> = {
      a: [at(10, 0), at(20, 5)],
      'a.start': [at(10, 0)],
      'a.end': [at(20, 5)],
      k: [at(35, 40), at(30, 45)],
      'k.center': [at(30, 40)],
      arc: [at(16, 10), at(10, 4)],
      'arc.start': [at(16, 10)],
      'arc.end': [at(10, 4)],
      'arc.center': [at(10, 10)],
      p: [at(20, 5)],
      e: [at(0, 0)],
    };
    const ids = Object.fromEntries(Object.keys(drawn).map((name, i) => [name, `J${i}`]));
    const sketchComponent = {
      retrieveSketchEntityDeterministicId: (feature: string, name: string) => (feature === 'F1' ? (ids[name] ?? null) : null),
      idToMetaData: Object.fromEntries(
        Object.entries(drawn).map(([name, points]) => [ids[name], { meshIncrement: { points: new Float32Array(points.flat()) } }]),
      ),
    };
    const viewer = root.btTs.graphics.viewer.getActiveViewer() as Record<string, unknown>;
    // The view shows the model as it is: the tab's version, with no bodies left to load.
    const studio = { id: 'e1', microversionIdAndConfiguration: { microversion: { theId: 'm1' } }, bodyComponent: { idToMetaData: {} }, sketchComponent };
    Object.assign(viewer, { getModelViewManagers: () => ({ getManager: () => ({ displayedPartStudio: studio }) }), hasPendingBodiesToLoad: () => false });
    const toolkit = onshapePage(root);
    expect(await toolkit.call('partStudio.sketch', { id: 'F1' })).toEqual({
      value: {
        id: 'F1',
        name: 'Sketch 1',
        plane: { origin: [0, 5, 0], x: [1, 0, 0], y: [0, 0, 1] },
        entities: [
          { line: 'a', from: [10, 0], to: [20, 5], construction: false },
          { circle: 'k', center: [30, 40], radius: 5, construction: true },
          { arc: 'arc', center: [10, 10], radius: 6, from: [16, 10], to: [10, 4], clockwise: true, construction: false },
          { point: 'p', at: [20, 5] },
          { other: 'e', kind: 'ellipse', construction: false },
        ],
        constraints: [
          { id: 'c1', type: 'coincident', holds: ['p', 'a.end'] },
          { id: 'c2', type: 'distance', holds: ['a.start'], external: ['JDC'], value: '#gap', direction: 'horizontal' },
          { id: 'c3', type: 'majorDiameter', holds: ['e'], value: '8 mm' },
          { id: 'c4', type: 'other', holds: ['a'] },
        ],
      },
    });
    // Right after a change the view still draws the model as it was, with no sketch: the read waits
    // for the view to draw the new version.
    Object.assign(element.attributes, { microversionId: { theId: 'm2' } });
    Object.assign(studio, { sketchComponent: { retrieveSketchEntityDeterministicId: () => null, idToMetaData: {} } });
    setTimeout(() => Object.assign(studio, { microversionIdAndConfiguration: { microversion: { theId: 'm2' } }, sketchComponent }), 30);
    expect(await toolkit.call('partStudio.sketch', { id: 'F1' })).toMatchObject({
      value: { entities: expect.arrayContaining([{ line: 'a', from: [10, 0], to: [20, 5], construction: false }]) },
    });
    // With a feature open for editing the view draws its preview, for good: it is read as drawn.
    Object.assign(element.attributes, { microversionId: { theId: 'preview' }, idEditingFeature: 'F9' });
    expect(await toolkit.call('partStudio.sketch', { id: 'F1' })).toMatchObject({ value: { id: 'F1' } });
    Object.assign(element.attributes, { microversionId: { theId: 'm2' }, idEditingFeature: '' });
    expect(await toolkit.call('partStudio.sketch', { id: 'F2' })).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('not a sketch') },
    });
    // A sketch the 3D view does not draw, such as one below the rollback bar, has no place to read.
    // A tilted plane's axes keep Onshape's precision, so origin + a * x + b * y lands on the point.
    const tilted = { ...planeMatrix, m00: Math.SQRT1_2, m10: Math.SQRT1_2, m01: -Math.SQRT1_2, m11: 0, m21: Math.SQRT1_2 };
    element.nodes[1] = backbone({ ...element.nodes[1]!.attributes, computedDataMsg: { planeMatrix: tilted } });
    expect(await toolkit.call('partStudio.sketch', { id: 'F1' })).toMatchObject({
      value: { plane: { x: [Math.SQRT1_2, Math.SQRT1_2, 0], y: [-Math.SQRT1_2, 0, Math.SQRT1_2] } },
    });
    element.nodes[1] = backbone({ ...element.nodes[1]!.attributes, computedDataMsg: { planeMatrix } });
    element.nodes[1] = backbone({ ...element.nodes[1]!.attributes, computedDataMsg: { planeMatrix: {} } });
    expect(await toolkit.call('partStudio.sketch', { id: 'F1' })).toMatchObject({ error: { code: 'not-available' } });
    element.nodes[1] = backbone({ ...element.nodes[1]!.attributes, computedDataMsg: { planeMatrix } });
    delete sketchComponent.idToMetaData[ids['a.start']!];
    expect(await toolkit.call('partStudio.sketch', { id: 'F1' })).toMatchObject({ error: { code: 'failed' } });
    // A suppressed sketch has no plane: Onshape did not build it.
    element.nodes[1] = backbone({ ...element.nodes[1]!.attributes, suppressed: true, computedDataMsg: {} });
    expect(await toolkit.call('partStudio.sketch', { id: 'F1' })).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('suppressed') } });
    // A view that has not drawn the Part Studio yet passes the self-test, and the read waits until it has.
    element.nodes[1] = backbone({ ...element.nodes[1]!.attributes, suppressed: false, computedDataMsg: { planeMatrix } });
    sketchComponent.idToMetaData[ids['a.start']!] = { meshIncrement: { points: new Float32Array(drawn['a.start']!.flat()) } };
    let shown: unknown = null;
    viewer.getModelViewManagers = () => ({ getManager: () => shown });
    const early = onshapePage(root);
    expect(early.selfTest().find((check) => check.piece === 'sketchGeometry')).toEqual({ piece: 'sketchGeometry', ok: true });
    setTimeout(() => (shown = { displayedPartStudio: studio }), 30);
    expect(await early.call('partStudio.sketch', { id: 'F1' })).toMatchObject({ value: { id: 'F1' } });
  });

  it('turns the view to a standard view by its plain name, answering once Onshape shows it, and refuses one it does not know', async () => {
    const { root, turned } = page();
    const toolkit = onshapePage(root);
    await expect(toolkit.call('view.turnTo', { view: 'top' })).resolves.toEqual({ value: undefined });
    await expect(toolkit.call('view.fit', {})).resolves.toEqual({ value: undefined });
    await expect(toolkit.call('view.turnTo', { view: 'front' })).resolves.toEqual({ value: undefined });
    expect(turned).toEqual(['XY', 'fit', 'XZ']);
    expect(toolkit.call('view.turnTo', { view: 'sideways' })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  // The view as drawn at `version`, which the view's own event says it has caught up to.
  const drawnAt = (root: { btTs: { graphics: { viewer: { getActiveViewer: () => unknown } } } }, version: string) =>
    Object.assign(root.btTs.graphics.viewer.getActiveViewer() as object, {
      getModelViewManagers: () => ({
        getManager: () => ({
          displayedPartStudio: { id: 'e1', microversionIdAndConfiguration: { microversion: { theId: version } }, bodyComponent: { idToMetaData: {} } },
        }),
      }),
    });

  it('fits once the view shows the model as it is, however long that takes, looking again as the view draws', async () => {
    const { root, turned, events, heard } = page();
    drawnAt(root, 'm0');
    const toolkit = onshapePage(root);
    let answer: unknown;
    void (toolkit.call('view.fit', {}) as Promise<unknown>).then((a) => (answer = a));
    await vi.advanceTimersByTimeAsync(60_000);
    expect([answer, turned]).toEqual([undefined, []]);
    drawnAt(root, 'm1');
    events.fire('NON_TRIVIAL_PART_STUDIO_DATA_PROCESSED');
    await vi.advanceTimersByTimeAsync(100);
    expect([answer, turned]).toEqual([{ value: undefined }, ['fit']]);
    // Nothing is left listening.
    expect([...heard.values()].every((fns) => fns.size === 0)).toBe(true);
  });

  it('ends a wait for the view to draw when Onshape shows another tab, and nothing is left listening', async () => {
    const { root, turned, model, heard } = page();
    drawnAt(root, 'm0');
    const toolkit = onshapePage(root);
    const answer = toolkit.call('view.turnTo', { view: 'top' });
    model.show(backbone({ elementId: 'e2', elementType: 0, microversionId: { theId: 'n1' } }));
    await expect(answer).resolves.toEqual({
      error: { code: 'wrong-place', message: 'The tab on screen changed before Onshape drew it, so view.turnTo did nothing.' },
    });
    expect(turned).toEqual([]);
    expect([...heard.values()].every((fns) => fns.size === 0)).toBe(true);
  });

  it('ends a wait for the view to draw when Onshape opens another workspace, whose tabs have the same ids', async () => {
    const { root, events, model } = page();
    drawnAt(root, 'm0');
    const toolkit = onshapePage(root);
    const answer = toolkit.drawn('view.fit');
    const Model = root.btTs.ui.model.document.Model as { getOpenDocumentModel: () => unknown };
    Model.getOpenDocumentModel = () => ({ ...model });
    events.fire('NON_TRIVIAL_PART_STUDIO_DATA_PROCESSED');
    await expect(answer).rejects.toMatchObject({ code: 'wrong-place' });
  });

  it("goes on waiting for the tab on screen when every caller's effects end, as they do a moment after a new tab shows", async () => {
    const { root, turned, events } = page();
    drawnAt(root, 'm0');
    const toolkit = onshapePage(root);
    let answer: unknown;
    void (toolkit.call('view.fit', {}) as Promise<unknown>).then((a) => (answer = a));
    toolkit.call('view.endEffects', {});
    await vi.advanceTimersByTimeAsync(100);
    expect(answer).toBeUndefined();
    drawnAt(root, 'm1');
    events.fire('BODIES_LOADED');
    await vi.advanceTimersByTimeAsync(100);
    expect([answer, turned]).toEqual([{ value: undefined }, ['fit']]);
  });

  it('ends a wait for the view to draw when the caller it waits for stops, and only that one', async () => {
    const { root, events } = page();
    drawnAt(root, 'm0');
    const toolkit = onshapePage(root);
    const ended = toolkit.drawn('view.addShapes', 'acme.ends');
    const going = toolkit.drawn('view.addShapes', 'acme.goes');
    toolkit.call('view.endEffects', { owner: 'acme.ends' });
    await expect(ended).rejects.toMatchObject({ code: 'wrong-place' });
    drawnAt(root, 'm1');
    events.fire('NON_TRIVIAL_PART_STUDIO_DATA_PROCESSED');
    await expect(going).resolves.toBeUndefined();
  });

  it('looks again once Onshape has handled the event that tells the view drew, in case it sets the version after telling', async () => {
    const { root, events } = page();
    drawnAt(root, 'm0');
    const toolkit = onshapePage(root);
    let done = false;
    void toolkit.drawn('view.fit').then(() => (done = true));
    events.fire('DISPLAYED_PART_STUDIO');
    drawnAt(root, 'm1');
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
  });

  it("waits only for the view to show the tab while a feature's dialog is open, as its preview is never the model as it is", async () => {
    const { root, turned, element } = page();
    drawnAt(root, 'preview');
    element.attributes.idEditingFeature = 'F9';
    const toolkit = onshapePage(root);
    await expect(toolkit.call('view.fit', {})).resolves.toEqual({ value: undefined });
    expect(turned).toEqual(['fit']);
  });

  it('asks Onshape to turn even when the canvas already shows that view', async () => {
    const { root, turned } = page();
    const toolkit = onshapePage(root);
    await expect(toolkit.call('view.turnTo', { view: 'front' })).resolves.toEqual({ value: undefined });
    await expect(toolkit.call('view.turnTo', { view: 'front' })).resolves.toEqual({ value: undefined });
    expect(turned).toEqual(['XZ', 'XZ']);
  });

  it('says so when Onshape never shows the view it was asked for, rather than claim it did', async () => {
    const toolkit = onshapePage(page().root);
    await expect(toolkit.call('view.turnTo', { view: 'dimetric' })).resolves.toEqual({
      error: { code: 'failed', message: 'Onshape did not turn the view to dimetric. It may still be loading the model: try again.' },
    });
  });

  it('ends a turn with an error when Onshape takes the canvas away while it waits', async () => {
    const { root } = page();
    const toolkit = onshapePage(root);
    const turning = toolkit.call('view.turnTo', { view: 'dimetric' });
    (root as unknown as { document: { querySelector: () => unknown } }).document.querySelector = () => null;
    await expect(turning).resolves.toMatchObject({ error: { code: 'not-available' } });
  });

  it('says plainly when a function is called in a place it does not work in', () => {
    const toolkit = onshapePage(page(1).root);
    expect(toolkit.call('partStudio.features', {})).toEqual({
      error: { code: 'wrong-place', message: 'partStudio.features works only in a Part Studio, and the tab on screen is an Assembly.' },
    });
  });

  it('turns off only the functions that need a piece the self-test could not find', () => {
    const toolkit = onshapePage(page().root, ['viewer']);
    expect(toolkit.selfTest()).toEqual([
      { piece: 'documentModel', ok: true },
      { piece: 'activeElement', ok: true },
      { piece: 'featureSpecs', ok: true },
      { piece: 'configurations', ok: true },
      { piece: 'featureDialogs', ok: true },
      { piece: 'dialogShape', ok: true },
      { piece: 'featureSpecSets', ok: true },
      { piece: 'featureList', ok: true },
      { piece: 'parts', ok: true },
      { piece: 'shownView', ok: true },
      { piece: 'viewer', ok: false, message: 'Not found.' },
      { piece: 'viewEvents', ok: false, message: 'Not found.' },
      { piece: 'tabChanges', ok: true },
      { piece: 'selection', ok: true },
      { piece: 'pointer', ok: true },
      { piece: 'modelVersion', ok: true },
      { piece: 'partGeometry', ok: false, message: 'Not found.' },
      { piece: 'sketchGeometry', ok: false, message: 'Not found.' },
      { piece: 'standardViews', ok: false, message: 'Not found.' },
      { piece: 'zoomFit', ok: false, message: 'Not found.' },
      { piece: 'cameraAnimation', ok: false, message: 'Not found.' },
    ]);
    expect(toolkit.call('view.fit', {})).toEqual({
      error: { code: 'not-available', message: "view.fit is off: Onshape's page has changed and cadflow could not find the viewer. Onshape itself is fine." },
    });
    expect(toolkit.call('partStudio.features', {})).toHaveProperty('value');
  });

  it('turns a piece off when what it finds has the wrong shape, rather than guess, and leaves the rest', async () => {
    const { root } = page();
    const viewer = root.btTs.graphics.viewer.getActiveViewer() as Record<string, unknown>;
    viewer.zoomFit = 'not a function';
    const toolkit = onshapePage(root);
    expect(toolkit.selfTest().find((check) => check.piece === 'zoomFit')).toEqual({ piece: 'zoomFit', ok: false, message: 'Not found on the viewer.' });
    expect(toolkit.call('view.fit', {})).toMatchObject({ error: { code: 'not-available' } });
    await expect(toolkit.call('view.turnTo', { view: 'front' })).resolves.toEqual({ value: undefined });
  });

  it('turns the feature list off when Onshape no longer marks it loaded, since readiness then goes on without it', () => {
    const { root } = page();
    const element = root.btTs.ui.model.document.Model.getOpenDocumentModel().getActiveElement() as { featuresInitialized?: unknown };
    delete element.featuresInitialized;
    const toolkit = onshapePage(root);
    expect(toolkit.ready()).toBe(true);
    expect(toolkit.selfTest().find((check) => check.piece === 'featureList')).toEqual({
      piece: 'featureList',
      ok: false,
      message: 'Found, but not in the shape cadflow expects.',
    });
    expect(toolkit.call('partStudio.features', {})).toMatchObject({ error: { code: 'not-available' } });
  });

  it('only looks, without turning anything off, while the self-test is not committed', async () => {
    const { root } = page();
    const viewers = root.btTs.graphics.viewer as { getActiveViewer: () => unknown };
    const mounted = viewers.getActiveViewer;
    viewers.getActiveViewer = () => null;
    const toolkit = onshapePage(root);
    expect(toolkit.selfTest(false).find((check) => check.piece === 'viewer')?.ok).toBe(false);
    viewers.getActiveViewer = mounted;
    expect(toolkit.selfTest(false).every((check) => check.ok)).toBe(true);
    await expect(toolkit.call('view.fit', {})).resolves.toEqual({ value: undefined });
  });

  it('refuses to report a document without its ids', () => {
    const { root } = page();
    const model = root.btTs.ui.model.document.Model.getOpenDocumentModel() as { attributes: Record<string, unknown> };
    delete model.attributes.documentId;
    expect(onshapePage(root).call('document.info', {})).toMatchObject({ error: { code: 'not-available' } });
  });

  // btTs is Onshape's own namespace and may go in a release. cadflow then never finds the document
  // open, every function says it cannot run, and nothing reaches into Onshape's page.
  it('is never ready when Onshape drops btTs, and says so for each function', () => {
    const { root } = page();
    delete (root as { btTs?: unknown }).btTs;
    const toolkit = onshapePage(root);
    expect(toolkit.ready()).toBe(false);
    expect(toolkit.place()).toBe('none');
    for (const name of [
      'document.info',
      'partStudio.features',
      'partStudio.configuration',
      'partStudio.featureTypes',
      'partStudio.parts',
      'partStudio.folders',
      'assembly.tree',
      'view.turnTo',
      'view.fit',
    ]) {
      expect(toolkit.call(name, { view: 'front' })).toMatchObject({
        error: { code: 'not-available', message: expect.stringContaining('Onshape itself is fine.') },
      });
    }
    expect(toolkit.watch('selection', () => {})).toBeNull();
    expect(toolkit.watch('model', () => {})).toBeNull();
  });

  it('checks only the pieces that the place on screen uses', () => {
    expect(
      onshapePage(page(1).root)
        .selfTest()
        .map((check) => check.piece),
    ).toEqual([
      'documentModel',
      'activeElement',
      'featureSpecs',
      'configurations',
      'featureDialogs',
      'dialogShape',
      'shownView',
      'viewer',
      'viewEvents',
      'tabChanges',
      'selection',
      'pointer',
      'modelVersion',
      'assemblyTree',
      'occurrences',
      'assemblyGeometry',
      'standardViews',
      'zoomFit',
      'cameraAnimation',
    ]);
  });

  describe('watch', () => {
    const later = () => new Promise((resolve) => setTimeout(resolve, 0));

    it("tells of each change to the selection, after Onshape's own code, and stops when asked", async () => {
      const { root, selected } = page();
      const seen: unknown[] = [];
      const stop = onshapePage(root).watch('selection', (data) => seen.push(data));
      selected.change(['JDC']);
      expect(seen).toEqual([]);
      await later();
      selected.change(['JDC']);
      selected.change(['JDC', 'JHD']);
      await later();
      stop?.();
      selected.change([]);
      await later();
      expect(seen).toEqual([{ ids: ['JDC'] }, { ids: ['JDC', 'JHD'] }]);
      expect(selected.subscribers.size).toBe(0);
    });

    it('tells of an instance selected in an Assembly by its id, which Onshape keeps as its path', async () => {
      const { root, selected } = page(1);
      const seen: unknown[] = [];
      onshapePage(root).watch('selection', (data) => seen.push(data));
      selected.change([{ path: ['Mpattern', 'Minstance'] }]);
      await later();
      expect(seen).toEqual([{ ids: ['Minstance'] }]);
    });

    it('tells what is under the pointer, and nothing when it is the same', async () => {
      const { root, hovered } = page();
      const seen: unknown[] = [];
      onshapePage(root).watch('pointer', (data) => seen.push(data));
      hovered.change(['JDC']);
      hovered.change(['JDC']);
      hovered.change([]);
      await later();
      expect(seen).toEqual([{ over: 'JDC' }, { over: null }]);
    });

    it('tells of each change to the model once: an edit, a configuration switch, and a change elsewhere in the document', async () => {
      const { root, element, model, changes, heard } = page();
      const seen: unknown[] = [];
      // Past the moment the watch gathers one change in.
      const settled = () => vi.advanceTimersByTimeAsync(100);
      const stop = onshapePage(root).watch('model', (data) => seen.push(data));
      const bulk = () => {
        for (const fn of changes.get('change:bulkModelUpdate') ?? []) fn();
      };
      // An edit, as Onshape tells it: the tab's version, its model and the document's version.
      element.edited();
      bulk();
      model.edited();
      await settled();
      expect(seen).toHaveLength(1);
      // A configuration switch, then a change in another tab.
      bulk();
      await settled();
      model.edited();
      await settled();
      expect(seen).toEqual([{ elementId: 'e1' }, { elementId: 'e1' }, { elementId: 'e1' }]);
      // A change heard just before the watch stops is still told, once, though it is stopped twice.
      element.edited();
      stop?.();
      stop?.();
      await settled();
      expect(seen).toHaveLength(4);
      element.edited();
      await settled();
      expect(seen).toHaveLength(4);
      expect([...changes.values(), ...heard.values()].every((fns) => fns.size === 0)).toBe(true);
    });

    it('tells of each feature dialog once it shows whole, with its parameters, even when the same feature opens again', async () => {
      const { root } = page();
      // The dialog Onshape shows, and the feature its active feature controller edits.
      // Onshape shows a dialog empty, then draws its rows a moment later.
      let dialog: { rows: string[]; querySelectorAll: () => { getAttribute: () => string }[]; getAttribute: () => string; isConnected: boolean } | null = null;
      let feature: { getFeatureType(): string; getFeatureId(): string; getIsNewFeature(): boolean; parameters: { getParameterId(): string }[] } | null = null;
      const pageChanged = new Set<() => void>();
      const dom = root as unknown as Record<string, unknown>;
      dom.document = { ...root.document, documentElement: {}, querySelector: (selector: string) => (selector === '#feature-dialog' ? dialog : null) };
      dom.MutationObserver = class {
        constructor(readonly fn: () => void) {}
        observe() {
          pageChanged.add(this.fn);
        }
        disconnect() {
          pageChanged.delete(this.fn);
        }
      };
      (root.btTs.ui.controller.documentcontroller.Controller as Record<string, unknown>).getOpenDocumentController = () => ({
        getActiveFeatureController: () => (feature ? { featureModel: feature } : null),
      });
      const open = (type: string, id: string, isNew: boolean, rows: string[]) => {
        const shown = {
          rows: [] as string[],
          querySelectorAll: () => shown.rows.map((row) => ({ getAttribute: () => row })),
          getAttribute: () => type,
          get isConnected(): boolean {
            return dialog === shown;
          },
        };
        dialog = shown;
        feature = {
          getFeatureType: () => type,
          getFeatureId: () => id,
          getIsNewFeature: () => isNew,
          parameters: rows.map((row) => ({ getParameterId: () => row })),
        };
        for (const fn of pageChanged) fn();
        shown.rows = rows;
        for (const fn of pageChanged) fn();
      };
      const close = () => {
        dialog = null;
        feature = null;
        for (const fn of pageChanged) fn();
      };
      const seen: unknown[] = [];
      const stop = onshapePage(root).watch('dialog', (data) => seen.push(data));
      open('extrude', 'F9', true, ['depth', 'symmetric']);
      // Onshape redraws the open dialog's rows as the person works: the same dialog, not a new one.
      for (const fn of pageChanged) fn();
      await later();
      close();
      open('linearPattern', 'F3', false, ['distance']);
      await later();
      close();
      open('linearPattern', 'F3', false, ['distance']);
      await later();
      // A dialog that closes before it is told is not told, nor is one open as watching stops.
      close();
      open('sweep', 'F11', true, ['path']);
      close();
      await later();
      open('extrude', 'F12', true, ['depth']);
      stop?.();
      await later();
      close();
      open('extrude', 'F10', true, ['depth']);
      await later();
      expect(seen).toEqual([
        { feature: 'extrude', featureId: 'F9', isNew: true, parameters: ['depth', 'symmetric'] },
        { feature: 'linearPattern', featureId: 'F3', isNew: false, parameters: ['distance'] },
        { feature: 'linearPattern', featureId: 'F3', isNew: false, parameters: ['distance'] },
      ]);
      expect(pageChanged.size).toBe(0);
      // Watching starts again while a dialog is open, as when the place changes: that
      // dialog was told already.
      const again: unknown[] = [];
      onshapePage(root).watch('dialog', (data) => again.push(data));
      for (const fn of pageChanged) fn();
      await later();
      expect(again).toEqual([]);
      expect(onshapePage(root, ['featureDialogs']).watch('dialog', () => {})).toBeNull();
    });

    it('watches nothing when its piece is off, and never lets a watcher that fails reach Onshape', async () => {
      const { root, selected } = page();
      expect(onshapePage(root, ['selection']).watch('selection', () => {})).toBeNull();
      onshapePage(root).watch('selection', () => {
        throw new Error('the package broke');
      });
      expect(() => selected.change(['JDC'])).not.toThrow();
      await later();
    });
  });

  it('answers an unknown function with an error, not a throw', () => {
    expect(onshapePage(page().root).call('model.explode', {})).toMatchObject({ error: { code: 'unknown-function' } });
    expect(onshapePage(page().root).call('constructor', {})).toMatchObject({ error: { code: 'unknown-function' } });
  });
  it('reads the origin, the instances with those inside sub-assemblies, and the mates, mate connectors and relations of an Assembly, at the top and in folders', () => {
    const { root, element, model } = page(1);
    const node = (name: string, fields: Record<string, unknown>) => ({ getMessageName: () => name, status: { statusType: 0, suppressed: false }, ...fields });
    const tree = new Map<string, unknown>([
      ['', node('assembly.tree.GBTAssemblyTreeInstance', {})],
      ['mateList', node('assembly.tree.GBTAssemblyTreeFolder', {})],
      // A row hidden with its eye: the second of its tree node's common flags.
      ['Origin', node('assembly.tree.GBTAssemblyTreeOrigin', { displayName: 'Origin', commonFlags: 2 })],
      [
        'Ma',
        node('assembly.tree.GBTAssemblyTreeInstance', {
          displayName: 'Part 1 <1>',
          partOrFeatureId: 'JID',
          referenceData: { documentId: '', elementId: 'p1' },
        }),
      ],
      // A suppressed instance, as Onshape's tree has it: in its common flags, not its status.
      // From a version of another document that has a newer version, as Onshape marks it.
      [
        'Mb',
        node('assembly.tree.GBTAssemblyTreeInstance', {
          displayName: 'Gear <1>',
          partOrFeatureId: 'JKD',
          referenceData: { documentId: 'd2', elementId: 'p2', versionId: 'v1' },
          commonFlags: 1,
        }),
      ],
      [
        'mateList.F1',
        node('assembly.tree.GBTAssemblyTreeMate', {
          displayName: 'Fastened 1',
          mateType: 'FASTENED',
          mateConnectors: ['C1', 'C2'],
          status: { statusType: 3, statusMsg: 'Mate cannot resolve mate connectors.', suppressed: false },
          indexInParent: 1,
          commonFlags: 2,
        }),
      ],
      ['mateList.F1.C1', node('assembly.tree.GBTAssemblyTreeMateConnector', { occurrences: ['Ma'] })],
      ['mateList.C2', node('assembly.tree.GBTAssemblyTreeMateConnector', { displayName: 'Top', occurrences: ['Mb'], indexInParent: 3, commonFlags: 1 })],
      // Standard content, which Onshape never marks out of date.
      [
        'Me',
        node('assembly.tree.GBTAssemblyTreeInstance', {
          displayName: 'Bolt <1>',
          partOrFeatureId: 'JBD',
          referenceData: { documentId: 'd3', elementId: 'p3', versionId: 'v1' },
          standardContent: true,
        }),
      ],
      // From a revision, which Onshape's instance list does not mark from versions either.
      [
        'Mf',
        node('assembly.tree.GBTAssemblyTreeInstance', {
          displayName: 'Shaft <1>',
          partOrFeatureId: 'JCD',
          referenceData: { documentId: 'd4', elementId: 'p4', versionId: 'v1' },
          revisionData: { isValidRevisionReference: () => true },
        }),
      ],
      ['G1', node('assembly.tree.GBTAssemblyTreeFolder', { displayName: 'Pair' })],
      [
        'G1.Mc',
        node('assembly.tree.GBTAssemblyTreeInstance', {
          displayName: 'Part 1 <2>',
          partOrFeatureId: 'JID',
          referenceData: { documentId: '', elementId: 'p1' },
        }),
      ],
      ['Mb.Md', node('assembly.tree.GBTAssemblyTreeInstance', { displayName: 'Inside a subassembly' })],
      [
        'mateList.R1',
        node('assembly.tree.GBTAssemblyTreeMateRelation', {
          displayName: 'Relation 1',
          relationType: 'RACK_AND_PINION',
          mates: ['F1', 'F2'],
          indexInParent: 2,
          commonFlags: 1,
        }),
      ],
      // A folder of the mate list, holding a tangent mate, which names its instances itself, and a
      // mate onto a part's own connector, named by the instance and the connector's feature. It is
      // first in the mate list though later in the tree, so its mates come before F1.
      ['mateList.K1', node('assembly.tree.GBTAssemblyTreeFolder', { displayName: 'Joints', indexInParent: 0 })],
      // A kind of mate the api does not name, suppressed: Onshape marks it in the common flags only.
      [
        'mateList.W1',
        node('assembly.tree.GBTAssemblyTreeMate', {
          displayName: 'Welded 1',
          mateType: 'WELDED',
          mateConnectors: ['C1', 'C2'],
          indexInParent: 4,
          status: { statusType: 0, suppressed: false },
          commonFlags: 1,
        }),
      ],
      [
        'mateList.K1.T1',
        node('assembly.tree.GBTAssemblyTreeMate', {
          displayName: 'Tangent 1',
          mateType: 'geometryMate',
          occurrences: ['Ma', 'Mb'],
          mateConnectors: [],
          indexInParent: 1,
        }),
      ],
      [
        'mateList.K1.F2',
        node('assembly.tree.GBTAssemblyTreeMate', { displayName: 'Fastened 2', mateType: 'PIN_SLOT', mateConnectors: ['Mb.Fpc', 'H1'], indexInParent: 0 }),
      ],
      ['mateList.K1.F2.H1', node('assembly.tree.GBTAssemblyTreeMateConnector', { occurrences: [] })],
      [
        'P1',
        node('assembly.tree.GBTAssemblyTreeParametricInstance', {
          displayName: 'Linear pattern 1',
          status: { statusType: 0, suppressed: false },
          commonFlags: 1,
        }),
      ],
      ['P1.I1', node('assembly.tree.GBTAssemblyTreeInstance', { displayName: 'Part 1 <3>' })],
      // An instance of an Assembly, whose own instances, lists and folders sit under its path.
      [
        'S',
        node('assembly.tree.GBTAssemblyTreeInstance', {
          displayName: 'Drive <1>',
          type: 1,
          partOrFeatureId: '',
          referenceData: { documentId: '', elementId: 'a2' },
        }),
      ],
      [
        'S.Sa',
        node('assembly.tree.GBTAssemblyTreeInstance', {
          displayName: 'Part 1 <1>',
          type: 0,
          partOrFeatureId: 'JID',
          referenceData: { documentId: '', elementId: 'p1' },
        }),
      ],
      ['S.G2', node('assembly.tree.GBTAssemblyTreeFolder', { displayName: 'Inner' })],
      [
        'S.G2.Sb',
        node('assembly.tree.GBTAssemblyTreeInstance', {
          displayName: 'Part 1 <2>',
          type: 0,
          partOrFeatureId: 'JID',
          referenceData: { documentId: '', elementId: 'p1' },
          commonFlags: 1,
        }),
      ],
      ['S.itemList', node('assembly.tree.GBTAssemblyTreeFolder', { displayName: 'Items' })],
      ['S.mateList', node('assembly.tree.GBTAssemblyTreeFolder', { displayName: 'Mate features' })],
    ]);
    Object.assign(element, { definition: { assemblyTree: { pathToNodes: tree } } });
    Object.assign(model, {
      externalOutOfDateReferenceData: {
        versionIdAndElementIdToVersionInfo: {
          v1p2: { isOutOfDate: true, latestVersionId: 'v2' },
          v1p3: { isOutOfDate: true, latestVersionId: 'v2' },
          v1p4: { isOutOfDate: true, latestVersionId: 'v2' },
        },
      },
    });
    // Row by row, in meters, as Onshape keeps it: the axes are the first three columns.
    const transform = (
      x: number,
      rows = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
    ) => {
      const [[m00, m01, m02], [m10, m11, m12], [m20, m21, m22]] = rows as [number[], number[], number[]];
      return { m00, m01, m02, m03: x, m10, m11, m12, m13: 0.02, m20, m21, m22, m23: -0.0125 };
    };
    // A quarter turn about z, and a turn that takes z to x and x to y.
    const quarter = [
      [0, -1, 0],
      [1, 0, 0],
      [0, 0, 1],
    ];
    const corner = [
      [0, 0, 1],
      [1, 0, 0],
      [0, 1, 0],
    ];
    const occurrences = {
      Ma: { occurrenceData: { transform: transform(0), isFixed: true, isHidden: false } },
      Mb: { occurrenceData: { transform: transform(0.06, quarter), isFixed: false, isHidden: true } },
      Mc: { occurrenceData: { transform: transform(0), isFixed: false, isHidden: false } },
      // Each instance in the Assembly's own frame, those in the sub-assembly too, by the instances' ids alone.
      S: { occurrenceData: { transform: transform(0.1, quarter), isFixed: false, isHidden: false } },
      'S.Sa': { occurrenceData: { transform: transform(0.1, quarter), isFixed: false, isHidden: false } },
      'S.Sb': { occurrenceData: { transform: transform(0.2, corner), isFixed: false, isHidden: true } },
    };
    Object.assign(root.btTs.graphics.viewer.getActiveViewer(), {
      getModelViewManagers: () => ({ getManager: () => ({ assemblies: { e1: { occurrences } } }) }),
    });
    // The tab bar names the tabs of this workspace; a version's or another document's are not on it.
    Object.assign(model, {
      getElements: () => [
        backbone({ elementId: 'p1', elementType: 0, name: 'Part Studio 1', index: 0 }),
        backbone({ elementId: 'a2', elementType: 1, name: 'Drive', index: 1 }),
      ],
    });
    expect(onshapePage(root).call('assembly.tree', {})).toEqual({
      value: {
        origin: { hidden: true },
        instances: [
          {
            id: 'Ma',
            path: ['Ma'],
            name: 'Part 1 <1>',
            source: { documentId: 'd1', versionId: '', elementId: 'p1', tab: 'Part Studio 1', partId: 'JID' },
            outOfDate: false,
            position: [0, 20, -12.5],
            axes: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] },
            fixed: true,
            hidden: false,
            suppressed: false,
            folder: null,
          },
          {
            id: 'Mb',
            path: ['Mb'],
            name: 'Gear <1>',
            source: { documentId: 'd2', versionId: 'v1', elementId: 'p2', tab: null, partId: 'JKD' },
            outOfDate: true,
            position: [60, 20, -12.5],
            axes: { x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1] },
            fixed: false,
            hidden: true,
            suppressed: true,
            folder: null,
          },
          {
            id: 'Me',
            path: ['Me'],
            name: 'Bolt <1>',
            source: { documentId: 'd3', versionId: 'v1', elementId: 'p3', tab: null, partId: 'JBD' },
            outOfDate: false,
            position: [0, 0, 0],
            axes: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] },
            fixed: false,
            hidden: false,
            suppressed: false,
            folder: null,
          },
          {
            id: 'Mf',
            path: ['Mf'],
            name: 'Shaft <1>',
            source: { documentId: 'd4', versionId: 'v1', elementId: 'p4', tab: null, partId: 'JCD' },
            outOfDate: false,
            position: [0, 0, 0],
            axes: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] },
            fixed: false,
            hidden: false,
            suppressed: false,
            folder: null,
          },
          {
            id: 'Mc',
            path: ['Mc'],
            name: 'Part 1 <2>',
            source: { documentId: 'd1', versionId: '', elementId: 'p1', tab: 'Part Studio 1', partId: 'JID' },
            outOfDate: false,
            position: [0, 20, -12.5],
            axes: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] },
            fixed: false,
            hidden: false,
            suppressed: false,
            folder: 'G1',
          },
          {
            id: 'S',
            path: ['S'],
            name: 'Drive <1>',
            source: { documentId: 'd1', versionId: '', elementId: 'a2', tab: 'Drive', partId: '' },
            outOfDate: false,
            position: [100, 20, -12.5],
            axes: { x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1] },
            fixed: false,
            hidden: false,
            suppressed: false,
            folder: null,
            instances: [
              {
                id: 'Sa',
                path: ['S', 'Sa'],
                name: 'Part 1 <1>',
                source: { documentId: 'd1', versionId: '', elementId: 'p1', tab: 'Part Studio 1', partId: 'JID' },
                outOfDate: false,
                position: [100, 20, -12.5],
                axes: { x: [0, 1, 0], y: [-1, 0, 0], z: [0, 0, 1] },
                fixed: false,
                hidden: false,
                suppressed: false,
                folder: null,
              },
              {
                id: 'Sb',
                path: ['S', 'Sb'],
                name: 'Part 1 <2>',
                source: { documentId: 'd1', versionId: '', elementId: 'p1', tab: 'Part Studio 1', partId: 'JID' },
                outOfDate: false,
                position: [200, 20, -12.5],
                axes: { x: [0, 1, 0], y: [0, 0, 1], z: [1, 0, 0] },
                fixed: false,
                hidden: true,
                suppressed: true,
                folder: 'G2',
              },
            ],
          },
        ],
        folders: [{ id: 'G1', name: 'Pair', folder: null, holds: ['Mc'] }],
        mates: [
          { id: 'F2', name: 'Fastened 2', type: 'pinSlot', state: 'ok', instances: ['Mb', null], folder: 'K1', hidden: false },
          { id: 'T1', name: 'Tangent 1', type: 'tangent', state: 'ok', instances: ['Ma', 'Mb'], folder: 'K1', hidden: false },
          {
            id: 'F1',
            name: 'Fastened 1',
            type: 'fastened',
            state: 'error',
            message: 'Mate cannot resolve mate connectors.',
            instances: ['Ma', 'Mb'],
            folder: null,
            hidden: true,
          },
          { id: 'W1', name: 'Welded 1', type: 'other', state: 'suppressed', instances: [null, 'Mb'], folder: null, hidden: false },
        ],
        connectors: [{ id: 'C2', name: 'Top', instance: 'Mb', state: 'suppressed', folder: null, hidden: false }],
        relations: [{ id: 'R1', name: 'Relation 1', type: 'rackAndPinion', mates: ['F1', 'F2'], state: 'suppressed', folder: null }],
        mateFolders: [{ id: 'K1', name: 'Joints', folder: null, holds: ['F2', 'T1'] }],
        patterns: [{ id: 'P1', name: 'Linear pattern 1', state: 'suppressed' }],
      },
    });
    expect(onshapePage(page(0).root).call('assembly.tree', {})).toEqual({
      error: { code: 'wrong-place', message: 'assembly.tree works only in an Assembly, and the tab on screen is a Part Studio.' },
    });
  });
});
