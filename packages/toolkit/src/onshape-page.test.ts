import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onshapePage } from './onshape-page.ts';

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

function page(elementType = 0) {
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
    ...backbone({ elementId: 'e1', name: 'Part Studio 1', elementType, microversionId: { theId: 'm1' } }),
    nodes,
    on: (name: string, fn: () => void) => changes.set(name, (changes.get(name) ?? new Set()).add(fn)),
    off: (name: string, fn: () => void) => changes.get(name)?.delete(fn),
    edited: () => {
      for (const fn of changes.get('change:microversionId') ?? []) fn();
    },
  };
  const selected = selectionList();
  const hovered = selectionList();
  const model = { ...backbone({ documentId: 'd1', workspaceId: 'w1', canEdit: true }), getActiveElement: () => element };
  let shown = 'Trimetric';
  const canvas = { getAttribute: (name: string) => (name === 'data-view-shown' ? shown : null) };
  const viewer = {
    animateToStandardView: (name: string) => {
      turned.push(name);
      if (name !== 'Dimetric') setTimeout(() => (shown = name), 20);
    },
    zoomFit: () => turned.push('fit'),
    // The Part Studio as the view drew it, with no parts, and where it draws each sketch's entities.
    getModelViewManagers: () => ({ getManager: () => ({ displayedPartStudio: { id: 'e1', microversionIdAndConfiguration: { microversion: { theId: 'm1' } }, bodyComponent: { idToMetaData: {} }, sketchComponent: { retrieveSketchEntityDeterministicId: () => null, idToMetaData: {} } } }) }),
    hasPendingBodiesToLoad: () => false,
  };
  const partList = { parts: [] as unknown[], getPartsArray: () => partList.parts };
  const root = {
    btTs: {
      ui: { model: { document: { Model: { getOpenDocumentModel: () => model } } }, controller: { documentcontroller: { Controller: { getOpenDocumentController: () => ({ getActivePartListController: () => ({ partListModel: partList }), getActiveFeatureController: () => null }) } } } },
      graphics: { viewer: { getActiveViewer: () => viewer } },
      selectionMgr: { getSelectionList: () => selected, getPreselectionList: () => hovered },
      elements: { featureSpecs: { FeatureSpecManager: { instance: { partStudioElementIdToFeatureSpecSet: {} } } } },
    },
    document: { body: {}, querySelector: (selector: string) => (selector === 'canvas#canvas' ? canvas : null) },
    // AngularJS, whose services the page keeps, among them its configurations of each tab.
    angular: { element: (at: unknown) => ({ injector: () => (at === root.document.body ? { get: (name: string) => services[name] } : undefined) }) },
  };
  const message = (name: string, fields: Record<string, unknown>) => ({ ...fields, getMessageName: () => name });
  const configuration = {
    inputs: [
      { gbtConfigurationParameter: message('bsedit.GBTMConfigurationParameterEnum', { parameterId: 'List_size', parameterName: 'Size', defaultValue: 'Small', options: [{ option: 'Small', optionName: 'Small' }, { option: 'Large_1', optionName: 'Large' }] }) },
      { gbtConfigurationParameter: message('bsedit.GBTMConfigurationParameterBoolean', { parameterId: 'holes', parameterName: 'Holes', defaultValue: false }) },
    ],
    values: { List_size: 'Large_1', holes: true } as Record<string, unknown>,
  };
  const services: Record<string, unknown> = {
    ConfigurationsService: {
      getElementConfiguration: (id: string) => (id === 'e1' ? { configurationParameters: configuration.inputs } : undefined),
      getElementConfigurationPlainObject: (id: string) => (id === 'e1' ? configuration.values : null),
    },
  };
  return { root, turned, element, model, selected, hovered, changes, configuration, partList };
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
    expect(onshapePage({ fail: [] }, {}).ready()).toBe(false);
    const { root } = page();
    const model = root.btTs.ui.model.document.Model.getOpenDocumentModel();
    const loading = { ...root, btTs: { ...root.btTs, ui: { model: { document: { Model: { getOpenDocumentModel: () => ({ ...model, getActiveElement: () => null }) } } } } } };
    expect(onshapePage({ fail: [] }, loading).ready()).toBe(false);
    expect(onshapePage({ fail: [] }, page().root).ready()).toBe(true);
  });

  it('knows the place from the tab of the document on screen', () => {
    expect(onshapePage({ fail: [] }, page(0).root).place()).toBe('partStudio');
    expect(onshapePage({ fail: [] }, page(1).root).place()).toBe('assembly');
    expect(onshapePage({ fail: [] }, page(5).root).place()).toBe('onshape');
    expect(onshapePage({ fail: [] }, {}).place()).toBe('none');
  });

  it('reads the document and the features, leaving out the default ones and the rollback bar', () => {
    const toolkit = onshapePage({ fail: [] }, page().root);
    expect(toolkit.call('document.info', {})).toEqual({
      value: { documentId: 'd1', workspaceId: 'w1', elementId: 'e1', elementName: 'Part Studio 1', place: 'partStudio', canEdit: true },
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

  it('reads the variables Variable features assign, by name, type and expression, in the order of the feature list', () => {
    const { root, element } = page();
    // A Variable feature's parameters, as its feature message keeps them.
    const variable = (featureId: string, mode: string, type: string, name: string, expression: string) =>
      backbone({
        featureId,
        name: `Variable ${featureId}`,
        featureType: 'assignVariable',
        hasRegenError: 0,
        suppressed: false,
        featureMsg: {
          parameters: [
            { parameterId: 'mode', value: mode },
            { parameterId: 'variableType', value: type },
            { parameterId: 'name', value: name },
            { parameterId: 'lengthValue', expression: type === 'LENGTH' ? expression : '0 in' },
            { parameterId: 'numberValue', expression: type === 'NUMBER' ? expression : '0' },
          ],
        },
      });
    element.nodes.splice(1, 0, variable('V1', 'ASSIGNED', 'LENGTH', 'width', '40 mm'), variable('V2', 'MEASURED', 'LENGTH', 'gap', ''));
    element.nodes.splice(4, 0, variable('V3', 'ASSIGNED', 'NUMBER', 'count', '#width / 10 mm'));
    expect(onshapePage({ fail: [] }, root).call('partStudio.variables', {})).toEqual({
      value: [
        { name: 'width', type: 'length', expression: '40 mm', feature: 'V1' },
        { name: 'count', type: 'number', expression: '#width / 10 mm', feature: 'V3' },
      ],
    });
  });

  it("reads each part's name, material, colour, opacity and whether it is hidden, leaving out what it has none of its own", () => {
    const { root, partList } = page();
    Object.assign(partList, {
      parts: [
        { id: 'JID', name: 'Part 1', isHidden: true, material: { id: '', name: '', libraryName: '', properties: {} }, appearance: { color: new Uint8Array(), opacity: 255 } },
        { id: 'JKD', name: 'Bracket', material: { id: 'Aluminum - 6061', name: 'Aluminum - 6061', libraryName: 'Onshape Material Library', properties: { DENS: { value: '2720', units: 'kg/m^3' } } }, appearance: { color: new Uint8Array([255, 0, 0]), opacity: 128 } },
        { id: 'JLD', name: 'Block', material: { id: 'CustomMaterial', name: 'Oak', libraryName: '', properties: { DENS: { value: '0.7', units: 'g/cm^3' } } }, appearance: { color: new Uint8Array([0, 128, 255]), opacity: 255 } },
      ],
    });
    expect(onshapePage({ fail: [] }, root).call('partStudio.parts', {})).toEqual({
      value: [
        { id: 'JID', name: 'Part 1', material: null, color: null, opacity: 1, hidden: true },
        { id: 'JKD', name: 'Bracket', material: { name: 'Aluminum - 6061', library: 'Onshape Material Library', density: 2720 }, color: '#ff0000', opacity: 0.5, hidden: false },
        { id: 'JLD', name: 'Block', material: { name: 'Oak', library: null, density: null }, color: '#0080ff', opacity: 1, hidden: false },
      ],
    });
  });

  it("reads the Part Studio's configuration inputs, each list's options, and the option each list is set to", () => {
    const { root, configuration } = page();
    expect(onshapePage({ fail: [] }, root).call('partStudio.configuration', {})).toEqual({
      value: {
        inputs: [
          { id: 'List_size', name: 'Size', type: 'list', options: [{ id: 'Small', name: 'Small' }, { id: 'Large_1', name: 'Large' }], default: 'Small' },
          { id: 'holes', name: 'Holes', type: 'checkbox' },
        ],
        values: { List_size: 'Large_1' },
      },
    });
    configuration.inputs.length = 0;
    expect(onshapePage({ fail: [] }, root).call('partStudio.configuration', {})).toEqual({ value: { inputs: [], values: {} } });
    expect(onshapePage({ fail: [] }, { ...root, angular: undefined }).call('partStudio.configuration', {})).toMatchObject({ error: { code: 'not-available' } });
  });

  it("lists Onshape's own kinds of feature with each parameter's kind, an array's items and a choice's options", async () => {
    const { root } = page();
    const spec = (kind: string, fields: Record<string, unknown>) => ({ getMessageName: () => `bsedit.GBTParameterSpec${kind}`, ...fields });
    const specs = [
      {
        gbtSpec: {
          featureType: 'fillet',
          featureTypeName: 'Fillet',
          namespace: '',
          parameters: [
            spec('Enum', { parameterId: 'filletType', parameterName: 'Fillet type', options: ['EDGE', 'FULL_ROUND'], optionNames: ['Edge', 'Full round'] }),
            spec('Array', { parameterId: 'pointOnEdgeSettings', parameterName: 'Points on edges', parameters: [spec('Query', { parameterId: 'edge', parameterName: 'Edge' })] }),
            spec('ReferenceImage', { parameterId: 'image', parameterName: 'Image' }),
          ],
        },
      },
      { gbtSpec: { featureType: 'linearPattern', featureTypeName: 'Linear pattern', namespace: '', parameters: [spec('FeatureList', { parameterId: 'instanceFunction', parameterName: 'Features to pattern' })] } },
      { gbtSpec: { featureType: 'gear', featureTypeName: 'Gear', namespace: 'd1::v2::e3::m4', parameters: [] } },
    ];
    const withSpecs = { ...root, btTs: { ...(root as { btTs: object }).btTs, elements: { featureSpecs: { FeatureSpecManager: { instance: { partStudioElementIdToFeatureSpecSet: { e1: { specs } } } } } } } };
    expect(await onshapePage({ fail: [] }, withSpecs).call('partStudio.featureTypes', {})).toEqual({
      value: [
        {
          type: 'fillet',
          name: 'Fillet',
          parameters: [
            { id: 'filletType', name: 'Fillet type', kind: 'choice', options: [{ id: 'EDGE', name: 'Edge' }, { id: 'FULL_ROUND', name: 'Full round' }] },
            { id: 'pointOnEdgeSettings', name: 'Points on edges', kind: 'list', items: [{ id: 'edge', name: 'Edge', kind: 'geometry' }] },
            { id: 'image', name: 'Image', kind: 'other' },
          ],
        },
        { type: 'linearPattern', name: 'Linear pattern', parameters: [{ id: 'instanceFunction', name: 'Features to pattern', kind: 'features' }] },
      ],
    });
  });

  it('waits for Onshape to load what a Part Studio offers, and says so when it never does', async () => {
    try {
      const { root } = page();
      const answer = onshapePage({ fail: [] }, root).call('partStudio.featureTypes', {});
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('did not load') } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads the folders of the feature list and what each holds', () => {
    const { root, element } = page();
    const folder = (nodeId: string, name: string, isStartFolder: boolean) => ({ ...backbone({ featureId: nodeId, nodeId, name, isFolder: true, hasRegenError: 0 }), getNodeMsg: () => ({ isStartFolder }) });
    const [origin, f1, f2, f3, bar] = element.nodes;
    const withNode = (n: typeof f1) => backbone({ ...n!.attributes, nodeId: `N${String(n!.attributes.featureId)}` });
    element.nodes.splice(0, element.nodes.length, origin!, withNode(f1), folder('D1', 'Base', true), withNode(f2), folder('D2', 'Inner', true), withNode(f3), folder('D2e', 'End folder', false), folder('D1e', 'End folder', false), bar!);
    const toolkit = onshapePage({ fail: [] }, root);
    expect(toolkit.call('partStudio.folders', {})).toEqual({
      value: [
        { id: 'D1', name: 'Base', folder: null, holds: ['F2', 'D2'] },
        { id: 'D2', name: 'Inner', folder: 'D1', holds: ['F3'] },
      ],
    });
    expect(toolkit.call('partStudio.features', {})).toEqual({ value: expect.arrayContaining([{ id: 'F2', name: 'Extrude 1', type: 'extrude', state: 'error' }]) });
  });

  // The shapes and values Onshape's 3D view kept for a 40 x 20 x 25 mm block with a 10 mm hole
  // through it, and a 16 mm boss beside it, in metres.
  function geometry(element: ReturnType<typeof page>['element'], root: ReturnType<typeof page>['root']) {
    const points = (list: number[][]) => new Float32Array(list.flat());
    const ring = (center: number[], radius: number, n = 36) => Array.from({ length: n + 1 }, (_, i) => [center[0]! + radius * Math.cos((2 * Math.PI * i) / n), center[1]! + radius * Math.sin((2 * Math.PI * i) / n), center[2]!]);
    // An edge drawn as wide lines: each segment's two ends, there and back.
    const segments = (list: number[][]) => list.slice(1).flatMap((to, i) => [list[i]!, to, to, list[i]!]);
    const face = (surfaceType: number, surfaceParameters: number[], flipComputedNormals: boolean, mesh: number[][]) => ({ bodyId: 'JID', geometries: [{ surfaceType, surfaceParameters, flipComputedNormals }], meshIncrement: { points: points(mesh) } });
    const edge = (edgeType: number, mesh: number[][]) => ({ bodyId: 'JID', geometries: [{ edgeType, isClosed: edgeType === 3 }], meshIncrement: { points: points(segments(mesh)) } });
    const idToMetaData: Record<string, unknown> = {
      hole: face(1, [0.0127, 0.0063, 0.025, 0, 0, -1, -1, 0, 0, 0.00635], true, [...ring([0.0127, 0.0063, 0.025], 0.00635), ...ring([0.0127, 0.0063, 0], 0.00635)]),
      boss: face(1, [0.1, 0, 0.03, 0, 0, -1, -1, 0, 0, 0.008], false, [...ring([0.1, 0, 0.03], 0.008), ...ring([0.1, 0, 0], 0.008)]),
      bottom: face(0, [0.1, 0, 0, 0, 0, 1, 1, 0, 0], true, ring([0.1, 0, 0], 0.008)),
      rim: edge(3, ring([0.0127, 0.0063, 0.025], 0.00635)),
      side: edge(1, [[0, 0, 0], [0.04, 0, 0]]),
      corner: { bodyId: 'JID', geometries: [{ point: [] }], meshIncrement: { points: points([[0.04, 0.02, 0.025], [0.04, 0.02, 0.025]]) } },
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

  it("reads a part's faces, edges and vertices by id, a hole and a boss among them, in millimetres", async () => {
    const { root, element } = page();
    geometry(element, root);
    const answer = await onshapePage({ fail: [] }, root).call('partStudio.geometry', { ids: ['hole', 'boss', 'bottom', 'rim', 'side', 'corner', 'bare', 'planeFace', 'JZZ'] });
    expect(answer).toEqual({
      value: [
        { kind: 'face', id: 'hole', surface: 'cylinder', origin: [12.7, 6.3, 25], axis: [0, 0, -1], radius: 6.35, hole: true, ends: [[12.7, 6.3, 25], [12.7, 6.3, 0]] },
        { kind: 'face', id: 'boss', surface: 'cylinder', origin: [100, 0, 30], axis: [0, 0, -1], radius: 8, hole: false, ends: [[100, 0, 30], [100, 0, 0]] },
        { kind: 'face', id: 'bottom', surface: 'plane', origin: [100, 0, 0], normal: [0, 0, -1] },
        { kind: 'edge', id: 'rim', curve: 'circle', center: [12.7, 6.3, 25], axis: [0, 0, 1], radius: 6.35 },
        { kind: 'edge', id: 'side', curve: 'line', from: [0, 0, 0], to: [40, 0, 0], length: 40 },
        { kind: 'vertex', id: 'corner', point: [40, 20, 25] },
        { kind: 'face', id: 'bare', surface: 'sphere' },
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
    await expect(onshapePage({ fail: [] }, root).call('partStudio.geometry', { ids: ['later'] })).resolves.toEqual({ value: [{ kind: 'vertex', id: 'later', point: [40, 20, 25] }] });
    loading(100);
    setTimeout(() => (idToMetaData.loaded = idToMetaData.corner), 50);
    await expect(onshapePage({ fail: [] }, root).call('partStudio.geometry', { ids: ['loaded'] })).resolves.toEqual({ value: [{ kind: 'vertex', id: 'loaded', point: [40, 20, 25] }] });
    expect(onshapePage({ fail: [] }, root).call('partStudio.geometry', { ids: 'later' })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it('reads geometry only once the 3D view shows the tab on screen, whose ids are its own', async () => {
    const { root, element } = page();
    const { idToMetaData, studio } = geometry(element, root);
    // The view still shows another tab, at the same version, as a new branch's tabs can be.
    studio.id = 'e0';
    setTimeout(() => (studio.id = 'e1'), 100);
    setTimeout(() => (idToMetaData.later = idToMetaData.corner), 50);
    await expect(onshapePage({ fail: [] }, root).call('partStudio.geometry', { ids: ['later'] })).resolves.toEqual({ value: [{ kind: 'vertex', id: 'later', point: [40, 20, 25] }] });
  });

  it("says the read is off when the view's geometry for the tab on screen is not in the shape cadflow expects", async () => {
    const { root, element } = page();
    const { studio } = geometry(element, root);
    Object.assign(studio, { bodyComponent: { idToMetaData: null } });
    await expect(onshapePage({ fail: [] }, root).call('partStudio.geometry', { ids: ['hole'] })).resolves.toMatchObject({ error: { code: 'not-available' } });
  });

  it("reads a feature's parameters in the shapes a change takes, with each quantity's expression", () => {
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
        items: [message('bsedit.GBTMArrayParameterItem', { parameters: [message('bsedit.GBTMParameterQueryList', { parameterId: 'edge', queries: [message('bsedit.GBTMIndividualQuery', { deterministicIds: ['JHl'] })] }), message('bsedit.GBTMParameterQuantity', { parameterId: 'radius', expression: '2 mm' })] })],
      }),
      message('bsedit.GBTMParameterReference', { parameterId: 'imported' }),
      // Onshape keeps an array item's selection but its copy here has no ids: reading it back as an
      // empty selection would clear it, so the whole array is left out.
      message('bsedit.GBTMParameterArray', {
        parameterId: 'edges',
        items: [message('bsedit.GBTMArrayParameterItem', { parameters: [message('bsedit.GBTMParameterQueryList', { parameterId: 'edge', queries: [message('bsedit.GBTMIndividualQuery', { deterministicIds: [] })] })] })],
      }),
      message('bsedit.GBTMParameterQueryList', { parameterId: 'unresolved', queries: [message('bsedit.GBTMIndividualQuery', { deterministicIds: [] })] }),
      message('bsedit.GBTMParameterQueryList', { parameterId: 'noSketch', queries: [message('bsedit.GBTMIndividualSketchRegionQuery', { deterministicIds: [] })] }),
    ];
    element.nodes[2] = backbone({ ...element.nodes[2]!.attributes, namespace: '', featureMsg: { parameters } });
    element.nodes[3] = backbone({ ...element.nodes[3]!.attributes, namespace: 'e123::m456', featureMsg: { parameters: [] } });
    const toolkit = onshapePage({ fail: [] }, root);
    expect(toolkit.call('partStudio.feature', { id: 'F2' })).toEqual({
      value: {
        id: 'F2',
        name: 'Extrude 1',
        type: 'extrude',
        state: 'error',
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
    expect(toolkit.call('partStudio.feature', { id: 'F9' })).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('F9') } });
    expect(toolkit.call('partStudio.feature', { id: 'F3' })).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('custom feature') } });
  });

  it("reads a sketch's entities where the 3D view draws them, in millimetres in the sketch's plane, with its constraints and dimensions", () => {
    const { root, element } = page();
    const message = (name: string, fields: Record<string, unknown>) => ({ ...fields, getMessageName: () => name });
    const line = (geometry: Record<string, number>) => message('bsedit.GBTCurveGeometryLine', geometry);
    const circle = (geometry: Record<string, unknown>) => message('bsedit.GBTCurveGeometryCircle', geometry);
    // What the sketch keeps is where it was drawn, before Onshape solved it: these are not where it is.
    const entities = [
      message('bsedit.GBTMSketchCurveSegment', { entityId: 'a', isConstruction: false, startPointId: 'a.start', endPointId: 'a.end', geometry: line({ pntX: 0, pntY: 0, dirX: 1, dirY: 0 }) }),
      message('bsedit.GBTMSketchCurve', { entityId: 'k', isConstruction: true, centerId: 'k.center', geometry: circle({ radius: 0.001, xCenter: 0, yCenter: 0, clockwise: false }) }),
      message('bsedit.GBTMSketchCurveSegment', { entityId: 'arc', isConstruction: false, startPointId: 'arc.start', endPointId: 'arc.end', centerId: 'arc.center', geometry: circle({ radius: 0.001, xCenter: 0, yCenter: 0, clockwise: true }) }),
      message('bsedit.GBTMSketchPoint', { entityId: 'p', isConstruction: false, x: 0, y: 0 }),
      message('bsedit.GBTMSketchCurve', { entityId: 'e', isConstruction: false, centerId: 'e.center', geometry: message('bsedit.GBTCurveGeometryEllipse', {}) }),
    ];
    const text = (parameterId: string, value: string) => message('bsedit.GBTMParameterString', { parameterId, value });
    const constraints = [
      message('bsedit.GBTMSketchConstraint', { entityId: 'c1', constraintType: 1, parameters: [text('localFirst', 'p'), text('localSecond', 'a.end')] }),
      message('bsedit.GBTMSketchConstraint', {
        entityId: 'c2',
        constraintType: 12,
        parameters: [text('localFirst', 'a.start'), message('bsedit.GBTMParameterQueryList', { parameterId: 'externalSecond', queries: [message('bsedit.GBTMIndividualQuery', { deterministicIds: ['JDC'] })] }), message('bsedit.GBTMParameterEnum', { parameterId: 'direction', value: 'HORIZONTAL' }), message('bsedit.GBTMParameterQuantity', { parameterId: 'length', expression: '#gap' })],
      }),
      // Onshape's own dimension tool also keeps where its label sits.
      message('bsedit.GBTMSketchConstraint', { entityId: 'c3', constraintType: 22, parameters: [text('localFirst', 'e'), message('bsedit.GBTMParameterQuantity', { parameterId: 'labelDistance', expression: '0.01 m' }), message('bsedit.GBTMParameterQuantity', { parameterId: 'length', expression: '8 mm' })] }),
      message('bsedit.GBTMSketchConstraint', { entityId: 'c4', constraintType: 99, parameters: [text('localFirst', 'a')] }),
    ];
    // A sketch on the Front plane: its x is the model's x, its y the model's z, and it sits 5 mm along y.
    const planeMatrix = { m00: 1, m01: 0, m02: 0, m03: 0, m10: 0, m11: 0, m12: -1, m13: 0.005, m20: 0, m21: 1, m22: 0, m23: 0 };
    element.nodes[1] = backbone({ ...element.nodes[1]!.attributes, isSketch: true, featureMsg: message('bsedit.GBTMSketch', { entities, constraints }), computedDataMsg: { planeMatrix } });
    // Where the 3D view draws each entity, in the model's metres, as Float32Array points.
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
      idToMetaData: Object.fromEntries(Object.entries(drawn).map(([name, points]) => [ids[name], { meshIncrement: { points: new Float32Array(points.flat()) } }])),
    };
    const viewer = root.btTs.graphics.viewer.getActiveViewer() as Record<string, unknown>;
    viewer.getModelViewManagers = () => ({ getManager: () => ({ displayedPartStudio: { sketchComponent } }) });
    const toolkit = onshapePage({ fail: [] }, root);
    expect(toolkit.call('partStudio.sketch', { id: 'F1' })).toEqual({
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
    expect(toolkit.call('partStudio.sketch', { id: 'F2' })).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('not a sketch') } });
    // A sketch the 3D view does not draw, such as one below the rollback bar, has no place to read.
    // A tilted plane's axes keep Onshape's precision, so origin + a * x + b * y lands on the point.
    const tilted = { ...planeMatrix, m00: Math.SQRT1_2, m10: Math.SQRT1_2, m01: -Math.SQRT1_2, m11: 0, m21: Math.SQRT1_2 };
    element.nodes[1] = backbone({ ...element.nodes[1]!.attributes, computedDataMsg: { planeMatrix: tilted } });
    expect(toolkit.call('partStudio.sketch', { id: 'F1' })).toMatchObject({ value: { plane: { x: [Math.SQRT1_2, Math.SQRT1_2, 0], y: [-Math.SQRT1_2, 0, Math.SQRT1_2] } } });
    element.nodes[1] = backbone({ ...element.nodes[1]!.attributes, computedDataMsg: { planeMatrix } });
    element.nodes[1] = backbone({ ...element.nodes[1]!.attributes, computedDataMsg: { planeMatrix: {} } });
    expect(toolkit.call('partStudio.sketch', { id: 'F1' })).toMatchObject({ error: { code: 'not-available' } });
    element.nodes[1] = backbone({ ...element.nodes[1]!.attributes, computedDataMsg: { planeMatrix } });
    delete sketchComponent.idToMetaData[ids['a.start']!];
    expect(toolkit.call('partStudio.sketch', { id: 'F1' })).toMatchObject({ error: { code: 'failed' } });
    // A suppressed sketch has no plane: Onshape did not build it.
    element.nodes[1] = backbone({ ...element.nodes[1]!.attributes, suppressed: true, computedDataMsg: {} });
    expect(toolkit.call('partStudio.sketch', { id: 'F1' })).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('suppressed') } });
    // A view that has not drawn the Part Studio yet passes the self-test, and the read answers when it has.
    element.nodes[1] = backbone({ ...element.nodes[1]!.attributes, suppressed: false, computedDataMsg: { planeMatrix } });
    sketchComponent.idToMetaData[ids['a.start']!] = { meshIncrement: { points: new Float32Array(drawn['a.start']!.flat()) } };
    let shown: unknown = null;
    viewer.getModelViewManagers = () => ({ getManager: () => shown });
    const early = onshapePage({ fail: [] }, root);
    expect(early.selfTest().find((check) => check.piece === 'sketchGeometry')).toEqual({ piece: 'sketchGeometry', ok: true });
    expect(early.call('partStudio.sketch', { id: 'F1' })).toMatchObject({ error: { code: 'not-available' } });
    shown = { displayedPartStudio: { sketchComponent } };
    expect(early.call('partStudio.sketch', { id: 'F1' })).toMatchObject({ value: { id: 'F1' } });
  });

  it('turns the view to a standard view by its plain name, answering once Onshape shows it, and refuses one it does not know', async () => {
    const { root, turned } = page();
    const toolkit = onshapePage({ fail: [] }, root);
    await expect(toolkit.call('view.turnTo', { view: 'top' })).resolves.toEqual({ value: { view: 'top' } });
    expect(toolkit.call('view.fit', {})).toEqual({ value: {} });
    expect(turned).toEqual(['XY', 'fit']);
    expect(toolkit.call('view.turnTo', { view: 'sideways' })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it('says so when Onshape never shows the view it was asked for, rather than claim it did', async () => {
    const toolkit = onshapePage({ fail: [] }, page().root);
    await expect(toolkit.call('view.turnTo', { view: 'dimetric' })).resolves.toEqual({
      error: { code: 'failed', message: 'Onshape did not turn the view to dimetric. It may still be loading the model: try again.' },
    });
  });

  it('ends a turn with an error when Onshape takes the canvas away while it waits', async () => {
    const { root } = page();
    const toolkit = onshapePage({ fail: [] }, root);
    const turning = toolkit.call('view.turnTo', { view: 'dimetric' });
    (root as unknown as { document: { querySelector: () => unknown } }).document.querySelector = () => null;
    await expect(turning).resolves.toMatchObject({ error: { code: 'not-available' } });
  });

  it('says plainly when a function is called in a place it does not work in', () => {
    const toolkit = onshapePage({ fail: [] }, page(1).root);
    expect(toolkit.call('partStudio.features', {})).toEqual({
      error: { code: 'wrong-place', message: 'partStudio.features works only in a Part Studio, and the tab on screen is an Assembly.' },
    });
  });

  it('turns off only the functions that need a piece the self-test could not find', () => {
    const toolkit = onshapePage({ fail: ['viewer'] }, page().root);
    expect(toolkit.selfTest()).toEqual([
      { piece: 'documentModel', ok: true },
      { piece: 'activeElement', ok: true },
      { piece: 'featureList', ok: true },
      { piece: 'parts', ok: true },
      { piece: 'shownView', ok: true },
      { piece: 'viewer', ok: false, message: 'Not found (simulated by CADFLOW_TOOLKIT_FAIL).' },
      { piece: 'selection', ok: true },
      { piece: 'pointer', ok: true },
      { piece: 'modelVersion', ok: true },
      { piece: 'featureSpecs', ok: true },
      { piece: 'configurations', ok: true },
      { piece: 'partGeometry', ok: false, message: 'Not found (simulated by CADFLOW_TOOLKIT_FAIL).' },
      { piece: 'sketchGeometry', ok: false, message: 'Not found (simulated by CADFLOW_TOOLKIT_FAIL).' },
      { piece: 'standardViews', ok: false, message: 'Not found (simulated by CADFLOW_TOOLKIT_FAIL).' },
      { piece: 'zoomFit', ok: false, message: 'Not found (simulated by CADFLOW_TOOLKIT_FAIL).' },
      { piece: 'featureDialogs', ok: true },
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
    const toolkit = onshapePage({ fail: [] }, root);
    expect(toolkit.selfTest().find((check) => check.piece === 'zoomFit')).toEqual({ piece: 'zoomFit', ok: false, message: 'Not found on the viewer.' });
    expect(toolkit.call('view.fit', {})).toMatchObject({ error: { code: 'not-available' } });
    await expect(toolkit.call('view.turnTo', { view: 'front' })).resolves.toEqual({ value: { view: 'front' } });
  });

  it('only looks, without turning anything off, while the self-test is not committed', () => {
    const { root } = page();
    const viewers = root.btTs.graphics.viewer as { getActiveViewer: () => unknown };
    const mounted = viewers.getActiveViewer;
    viewers.getActiveViewer = () => null;
    const toolkit = onshapePage({ fail: [] }, root);
    expect(toolkit.selfTest(false).find((check) => check.piece === 'viewer')?.ok).toBe(false);
    viewers.getActiveViewer = mounted;
    expect(toolkit.selfTest(false).every((check) => check.ok)).toBe(true);
    expect(toolkit.call('view.fit', {})).toEqual({ value: {} });
  });

  it('refuses to report a document without its ids', () => {
    const { root } = page();
    const model = root.btTs.ui.model.document.Model.getOpenDocumentModel() as { attributes: Record<string, unknown> };
    delete model.attributes.documentId;
    expect(onshapePage({ fail: [] }, root).call('document.info', {})).toMatchObject({ error: { code: 'not-available' } });
  });

  // btTs is Onshape's own namespace and may go in a release. Every piece found through it turns off,
  // every function says so by name, and nothing reaches into Onshape's page.
  it('turns off everything found through btTs when Onshape drops it, and says so for each function', () => {
    const { root } = page();
    delete (root as { btTs?: unknown }).btTs;
    const toolkit = onshapePage({ fail: [] }, root);
    expect(toolkit.ready()).toBe(false);
    expect(toolkit.place()).toBe('none');
    const off = toolkit.selfTest().filter((check) => !check.ok).map((check) => check.piece);
    expect(off).toEqual(expect.arrayContaining(['documentModel', 'activeElement', 'viewer', 'selection', 'pointer', 'featureSpecs']));
    for (const name of ['document.info', 'partStudio.features', 'partStudio.variables', 'partStudio.configuration', 'partStudio.featureTypes', 'partStudio.parts', 'partStudio.folders', 'assembly.tree', 'view.turnTo', 'view.fit']) {
      expect(toolkit.call(name, { view: 'front' })).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('Onshape itself is fine.') } });
    }
    expect(toolkit.watch('selection', () => {})).toBeNull();
    expect(toolkit.watch('model', () => {})).toBeNull();
  });

  it('checks only the pieces that the place on screen uses', () => {
    expect(onshapePage({ fail: [] }, page(1).root).selfTest().map((check) => check.piece)).toEqual(['documentModel', 'activeElement', 'shownView', 'viewer', 'selection', 'pointer', 'modelVersion', 'assemblyTree', 'occurrences', 'standardViews', 'zoomFit', 'featureDialogs']);
  });

  describe('watch', () => {
    const later = () => new Promise((resolve) => setTimeout(resolve, 0));

    it("tells of each change to the selection, after Onshape's own code, and stops when asked", async () => {
      const { root, selected } = page();
      const seen: unknown[] = [];
      const stop = onshapePage({ fail: [] }, root).watch('selection', (data) => seen.push(data));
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
      onshapePage({ fail: [] }, root).watch('selection', (data) => seen.push(data));
      selected.change([{ path: ['Mpattern', 'Minstance'] }]);
      await later();
      expect(seen).toEqual([{ ids: ['Minstance'] }]);
    });

    it('tells what is under the pointer, and nothing when it is the same', async () => {
      const { root, hovered } = page();
      const seen: unknown[] = [];
      onshapePage({ fail: [] }, root).watch('pointer', (data) => seen.push(data));
      hovered.change(['JDC']);
      hovered.change(['JDC']);
      hovered.change([]);
      await later();
      expect(seen).toEqual([{ over: 'JDC' }, { over: null }]);
    });

    it('tells of each change to the model, by its version', async () => {
      const { root, element, changes } = page();
      const seen: unknown[] = [];
      const stop = onshapePage({ fail: [] }, root).watch('model', (data) => seen.push(data));
      element.edited();
      await later();
      element.edited();
      await later();
      stop?.();
      expect(seen).toEqual([{ elementId: 'e1' }, { elementId: 'e1' }]);
      expect(changes.get('change:microversionId')?.size).toBe(0);
    });

    it('tells of each feature dialog once its rows show, with their parameters, even when the same feature opens again', async () => {
      const { root } = page();
      // The dialog Onshape shows, and the feature its active feature controller edits.
      // Onshape shows a dialog empty, then draws its rows a moment later.
      let dialog: { rows: string[]; querySelectorAll: () => { getAttribute: () => string }[] } | null = null;
      let feature: { getFeatureType(): string; getFeatureId(): string; getIsNewFeature(): boolean } | null = null;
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
      (root.btTs.ui.controller.documentcontroller.Controller as Record<string, unknown>).getOpenDocumentController = () => ({ getActiveFeatureController: () => (feature ? { featureModel: feature } : null) });
      const open = (type: string, id: string, isNew: boolean, rows: string[]) => {
        const shown = { rows: [] as string[], querySelectorAll: () => shown.rows.map((row) => ({ getAttribute: () => row })) };
        dialog = shown;
        feature = { getFeatureType: () => type, getFeatureId: () => id, getIsNewFeature: () => isNew };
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
      const stop = onshapePage({ fail: [] }, root).watch('dialog', (data) => seen.push(data));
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
      // Watching starts again while a dialog is open, as after a step visits another tab: that
      // dialog was told already.
      const again: unknown[] = [];
      onshapePage({ fail: [] }, root).watch('dialog', (data) => again.push(data));
      for (const fn of pageChanged) fn();
      await later();
      expect(again).toEqual([]);
      expect(onshapePage({ fail: ['featureDialogs'] }, root).watch('dialog', () => {})).toBeNull();
    });

    it('watches nothing when its piece is off, and never lets a watcher that fails reach Onshape', async () => {
      const { root, selected } = page();
      expect(onshapePage({ fail: ['selection'] }, root).watch('selection', () => {})).toBeNull();
      onshapePage({ fail: [] }, root).watch('selection', () => {
        throw new Error('the package broke');
      });
      expect(() => selected.change(['JDC'])).not.toThrow();
      await later();
    });
  });

  it('answers an unknown function with an error, not a throw', () => {
    expect(onshapePage({ fail: [] }, page().root).call('model.explode', {})).toMatchObject({ error: { code: 'unknown-function' } });
    expect(onshapePage({ fail: [] }, page().root).call('constructor', {})).toMatchObject({ error: { code: 'unknown-function' } });
  });
  it('reads the instances, mates, mate connectors and relations at the top of an Assembly', () => {
    const { root, element, model } = page(1);
    const node = (name: string, fields: Record<string, unknown>) => ({ getMessageName: () => name, status: { statusType: 0, suppressed: false }, ...fields });
    const tree = new Map<string, unknown>([
      ['', node('assembly.tree.GBTAssemblyTreeInstance', {})],
      ['mateList', node('assembly.tree.GBTAssemblyTreeFolder', {})],
      ['Ma', node('assembly.tree.GBTAssemblyTreeInstance', { displayName: 'Part 1 <1>', partOrFeatureId: 'JID', referenceData: { documentId: '', elementId: 'p1' } })],
      // A suppressed instance, as Onshape's tree has it: in its common flags, not its status.
      // From a version of another document that has a newer version, as Onshape marks it.
      ['Mb', node('assembly.tree.GBTAssemblyTreeInstance', { displayName: 'Gear <1>', partOrFeatureId: 'JKD', referenceData: { documentId: 'd2', elementId: 'p2', versionId: 'v1' }, commonFlags: 1 })],
      ['mateList.F1', node('assembly.tree.GBTAssemblyTreeMate', { displayName: 'Fastened 1', mateType: 'FASTENED', mateConnectors: ['C1', 'C2'], status: { statusType: 3, statusMsg: 'Mate cannot resolve mate connectors.', suppressed: false } })],
      ['mateList.F1.C1', node('assembly.tree.GBTAssemblyTreeMateConnector', { occurrences: ['Ma'] })],
      ['mateList.C2', node('assembly.tree.GBTAssemblyTreeMateConnector', { displayName: 'Top', occurrences: ['Mb'] })],
      // Standard content, which Onshape never marks out of date.
      ['Me', node('assembly.tree.GBTAssemblyTreeInstance', { displayName: 'Bolt <1>', partOrFeatureId: 'JBD', referenceData: { documentId: 'd3', elementId: 'p3', versionId: 'v1' }, standardContent: true })],
      // From a revision, which Onshape's instance list does not mark from versions either.
      ['Mf', node('assembly.tree.GBTAssemblyTreeInstance', { displayName: 'Shaft <1>', partOrFeatureId: 'JCD', referenceData: { documentId: 'd4', elementId: 'p4', versionId: 'v1' }, revisionData: { isValidRevisionReference: () => true } })],
      ['G1', node('assembly.tree.GBTAssemblyTreeFolder', { displayName: 'Pair' })],
      ['G1.Mc', node('assembly.tree.GBTAssemblyTreeInstance', { displayName: 'Part 1 <2>', partOrFeatureId: 'JID', referenceData: { documentId: '', elementId: 'p1' } })],
      ['Mb.Md', node('assembly.tree.GBTAssemblyTreeInstance', { displayName: 'Inside a subassembly' })],
      ['mateList.R1', node('assembly.tree.GBTAssemblyTreeMateRelation', { displayName: 'Relation 1', relationType: 'RACK_AND_PINION', mates: ['F1', 'F2'] })],
      ['P1', node('assembly.tree.GBTAssemblyTreeParametricInstance', { displayName: 'Linear pattern 1', status: { statusType: 0, suppressed: false }, commonFlags: 1 })],
      ['P1.I1', node('assembly.tree.GBTAssemblyTreeInstance', { displayName: 'Part 1 <3>' })],
    ]);
    Object.assign(element, { definition: { assemblyTree: { pathToNodes: tree } } });
    Object.assign(model, { externalOutOfDateReferenceData: { versionIdAndElementIdToVersionInfo: { v1p2: { isOutOfDate: true, latestVersionId: 'v2' }, v1p3: { isOutOfDate: true, latestVersionId: 'v2' }, v1p4: { isOutOfDate: true, latestVersionId: 'v2' } } } });
    const transform = (x: number) => ({ m03: x, m13: 0.02, m23: -0.0125 });
    const occurrences = {
      Ma: { occurrenceData: { transform: transform(0), isFixed: true, isHidden: false } },
      Mb: { occurrenceData: { transform: transform(0.06), isFixed: false, isHidden: true } },
      Mc: { occurrenceData: { transform: transform(0), isFixed: false, isHidden: false } },
    };
    Object.assign(root.btTs.graphics.viewer.getActiveViewer(), { getModelViewManagers: () => ({ getManager: () => ({ assemblies: { e1: { occurrences } } }) }) });
    expect(onshapePage({ fail: [] }, root).call('assembly.tree', {})).toEqual({
      value: {
        instances: [
          { id: 'Ma', name: 'Part 1 <1>', source: { documentId: 'd1', elementId: 'p1', partId: 'JID', versionId: '' }, outOfDate: false, position: [0, 20, -12.5], fixed: true, hidden: false, suppressed: false, folder: null },
          { id: 'Mb', name: 'Gear <1>', source: { documentId: 'd2', elementId: 'p2', partId: 'JKD', versionId: 'v1' }, outOfDate: true, position: [60, 20, -12.5], fixed: false, hidden: true, suppressed: true, folder: null },
          { id: 'Me', name: 'Bolt <1>', source: { documentId: 'd3', elementId: 'p3', partId: 'JBD', versionId: 'v1' }, outOfDate: false, position: [0, 0, 0], fixed: false, hidden: false, suppressed: false, folder: null },
          { id: 'Mf', name: 'Shaft <1>', source: { documentId: 'd4', elementId: 'p4', partId: 'JCD', versionId: 'v1' }, outOfDate: false, position: [0, 0, 0], fixed: false, hidden: false, suppressed: false, folder: null },
          { id: 'Mc', name: 'Part 1 <2>', source: { documentId: 'd1', elementId: 'p1', partId: 'JID', versionId: '' }, outOfDate: false, position: [0, 20, -12.5], fixed: false, hidden: false, suppressed: false, folder: 'G1' },
        ],
        folders: [{ id: 'G1', name: 'Pair', folder: null, holds: ['Mc'] }],
        mates: [{ id: 'F1', name: 'Fastened 1', type: 'fastened', state: 'error', message: 'Mate cannot resolve mate connectors.', instances: ['Ma', 'Mb'] }],
        connectors: [{ id: 'C2', name: 'Top', instance: 'Mb', state: 'ok' }],
        relations: [{ id: 'R1', name: 'Relation 1', type: 'rackAndPinion', mates: ['F1', 'F2'], state: 'ok' }],
        patterns: [{ id: 'P1', name: 'Linear pattern 1', state: 'suppressed' }],
      },
    });
    expect(onshapePage({ fail: [] }, page(0).root).call('assembly.tree', {})).toEqual({ error: { code: 'wrong-place', message: 'assembly.tree works only in an Assembly, and the tab on screen is a Part Studio.' } });
  });
});
