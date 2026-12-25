/* oxlint-disable cadflow/no-wait-in-tests -- the fake Onshape page answers and fills its lists after
   lags each test sets, and these waits sit those lags out, on the fake clock set below. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pageWorld, piecesIn } from './onshape-base.ts';
import { changesKit } from './onshape-changes.ts';
import { planChanges, type PlannedChange } from './part-studio-changes.ts';

const onshapeChanges = (root: unknown, off: string[] = []) => {
  const world = pageWorld(root);
  for (const piece of off) world.off.set(piece, 'Not found.');
  changesKit(world);
  return world;
};

// A stand-in for the parts of Onshape's page that changing a Part Studio uses. Its server keeps a
// feature list and an undo list the way Onshape's does, so these test the toolkit's own rules: what
// it sends, what it reads back and what it takes back. Whether Onshape's page has these shapes and
// answers this way is checked against the real page by the changing scenario.
type Fields = Record<string, unknown>;
interface Feature {
  featureId: string;
  nodeId: string;
  name: string;
  featureType: string;
  // The Feature Studio a custom feature is from; empty for Onshape's own.
  namespace?: string;
  suppressed: boolean;
  parameters: Fields[];
  // A folder's start or end node, which Onshape keeps in the feature list around what it holds.
  folder?: 'start' | 'end';
}
interface Part {
  id: string;
  name: string;
  material: Fields;
  appearance: { color: Uint8Array; opacity: number };
  hidden?: boolean;
}

// Another document, by the ids in the address of a version of it: a Part Studio and an Assembly.
const elsewhere = {
  documentId: 'dddddddddddddddddddddddd',
  versionId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
  studio: 'eeeeeeeeeeeeeeeeeeeeeeee',
  assembly: 'cccccccccccccccccccccccc',
};

let ids = 0;
// The Insert dialog's read of what a version of another document offers, with each Part Studio's
// inputs, answered as Onshape's service answers: an observable, then its socket's shape.
// This document's own tabs are read in its workspace, as a reference to one of them is.
const thisDocument = 'ffffffffffffffffffffffff';
function otherInsertables(
  inputs: () => unknown[] = () => [
    make('bsedit.GBTMConfigurationParameterEnum', {
      parameterId: 'List_bolt',
      parameterName: 'Size',
      enumName: 'List_bolt_conf',
      options: [
        { option: 'M3', optionName: 'M3' },
        { option: 'M4', optionName: 'M4' },
      ],
      defaultValue: 'M3',
    }),
    make('bsedit.GBTMConfigurationParameterQuantity', {
      parameterId: 'Reach',
      parameterName: 'Reach',
      quantityType: 3,
      rangeAndDefault: make('bsedit.GBTQuantityRange', { units: 'millimeter', minValue: 5, maxValue: 100, defaultValue: 20 }),
    }),
  ],
  own: { elementId: string; name: string; inputs: unknown[] }[] = [],
  refuseVersions: boolean | 'silent' = false,
) {
  return {
    read: [] as unknown[][],
    getInsertables(...args: unknown[]) {
      this.read.push(args);
      return {
        subscribe(o: { next(v: unknown): void; error(e: unknown): void }) {
          if (args[0] === thisDocument && args[1] === 'w' && args[2] === 'w1') o.next({ items: own });
          // Onshape's read of a version that never answers.
          else if (refuseVersions === 'silent') return { unsubscribe() {} };
          else if (refuseVersions || args[0] !== elsewhere.documentId || args[2] !== elsewhere.versionId) o.error({ status: 404 });
          else
            o.next({
              items: [
                { elementId: elsewhere.studio, name: 'Bolts', inputs: inputs() },
                { elementId: elsewhere.assembly, name: 'Frame', inputs: [] },
              ],
            });
          return { unsubscribe() {} };
        },
      };
    },
    restResponseToWebsocketResponse: (answer: { items: { elementId: string; name: string; inputs: unknown[] }[] }) => ({
      contents: answer.items.map((i) => ({ element: { elementId: i.elementId, name: i.name }, configurationParameters: i.inputs })),
    }),
  };
}
const location = () => ({
  nodeId: '',
  before: false,
  beforeNode(id: string) {
    this.nodeId = id;
    this.before = true;
  },
  afterNode(id: string) {
    this.nodeId = id;
    this.before = false;
  },
});
const defaults: Record<string, () => Fields> = {
  'diff.GBTTreeEditList': () => ({ edits: [] }),
  'diff.GBTTreeEditInsertion': () => ({ location: location(), newNode: null }),
  'diff.GBTTreeEditChange': () => ({ oldNode: { nodeId: '' }, newNode: null }),
  'diff.GBTTreeEditMove': () => ({ source: { nodeId: '' }, destination: location() }),
  // As Onshape's: an empty expression, which it takes over the text unless the message leaves it out.
  'ui.sketch.GBTUiSketchAddTextRectangleCall': () => ({ expression: { parameterId: '' } }),
  'diff.GBTTreeEditDeletion': () => ({ node: { nodeId: '' } }),
  'bsedit.GBTMParameterQueryList': () => ({ queries: [] }),
  'ui.GBTUiPartProperty': () => ({ partQuery: { transientId: [] }, name: '', material: { id: '' }, appearance: { color: new Uint8Array(), opacity: 255 } }),
  'ui.GBTUiBatchPartPropertyChange': () => ({ partPropertyCalls: [] }),
  'partstudiofolders.GBTUiCreateFolder': () => ({ begin: location(), end: location() }),
  'partstudiofolders.GBTUiDeleteFolder': () => ({ folderNode: { nodeId: '' } }),
  'ui.configuration.GBTUiRenameConfigurationParameters': () => ({ configurationParameterIdToName: {} }),
  'ui.configuration.GBTUiChangeCurrentConfiguration': () => ({ parameterIdToValue: {} }),
  'bsedit.GBTMParameterReferencePartStudio': () => ({ namespace: '', configuration: [], partQuery: make('bsedit.GBTMParameterQueryList') }),
  'ui.configuration.GBTUiConfigurePassThroughParameters': () => ({ passThroughParametersToConfigure: [] }),
  'ui.document.GBTUiQueryInsertablesForConfiguration': () => ({ filter: {} }),
};
// What Onshape works expressions out to, in meters.
const expressions: Record<string, number> = { 'max(10 mm, 30 mm)': 0.03, '60 mm + 60 mm': 0.12 };
const names = [
  'ui.GBTUiAddFeatureCall',
  'ui.GBTUiCommit',
  'ui.GBTUiCancel',
  'ui.GBTUiQuickEditFeature',
  'ui.GBTUiFeatureSuppressionStatus',
  'ui.GBTUiReorderFeatures',
  'ui.GBTUiDeleteFeature',
  'ui.GBTUiRenameFeature',
  'ui.GBTUiUndo',
  'ui.GBTUiRedo',
  'ui.GBTUiBeginEdit',
  'ui.GBTUiSpecifyFeature',
  'bsedit.GBTMIndividualQuery',
  'bsedit.GBTMIndividualSketchRegionQuery',
  'bsedit.GBTMSketchCurveSegment',
  'bsedit.GBTMSketchCurve',
  'bsedit.GBTCurveGeometryLine',
  'bsedit.GBTCurveGeometryCircle',
  'bsedit.GBTMSketchConstraint',
  'bsedit.GBTMSketchPoint',
  'bsedit.GBTCurveGeometryEllipse',
  'ui.sketch.GBTUiSketchAddSplineCall',
  'ui.sketch.GBTUiSketchSlotCurvesCall',
  'ui.sketch.GBTUiSketchSlotData',
  'ui.sketch.GBTUiGetSketchFontsCall',
  'bsedit.GBTMParameterString',
  'bsedit.GBTMParameterEnum',
  'bsedit.GBTMParameterQuantity',
  'bsedit.GBTMParameterBoolean',
  'bsedit.GBTMParameterQueryList',
  'bsedit.GBTMFeature',
  'bsedit.GBTMSketch',
  'bsedit.GBTMParameterFeatureList',
  'bsedit.GBTMParameterLookupTablePath',
  'bsedit.GBTMParameterArray',
  'bsedit.GBTMArrayParameterItem',
  'bsedit.GBTMConfigurationParameterEnum',
  'bsedit.GBTMConfigurationParameterBoolean',
  'bsedit.GBTMConfigurationParameterString',
  'bsedit.GBTMConfigurationParameterQuantity',
  'bsedit.GBTQuantityRange',
  'ui.configuration.GBTUiAddConfigurationParameter',
  'ui.configuration.GBTUiAddConfigurationEnumOption',
  'ui.configuration.GBTUiDeleteConfigurationEnumOptions',
  'ui.configuration.GBTUiRenameConfigurationParameters',
  'ui.configuration.GBTUiDeleteConfigurationParameters',
  'ui.configuration.GBTUiChangeCurrentConfiguration',
  'ui.GBTUiValidateExpressionCall',
  'ui.GBTUiVariableTableSubscriptionCall',
  'ui.GBTUiVariableTableData',
  'partstudio.GBTUiVariableTableVariableStudioReference',
  'bsedit.GBTMParameterConfigured',
  'ui.configuration.GBTUiGetConfigurationInputReferences',
  'ui.configuration.GBTUiConfigurePassThroughParameter',
  'ui.document.GBTUiInsertablePart',
  'ui.document.GBTUiInsertablePartStudio',
  'ui.document.GBTUiInsertableAssembly',
  ...Object.keys(defaults),
];
// Onshape's spline library's general fit, here one whose end slopes come to 0.03 across and -0.03
// up. It solves through its matrix, with the vector methods it is given, which it keeps for a test.
type Vectors = {
  create(): Float32Array;
  clone(a: number[]): Float32Array;
  dist(a: number[], b: number[]): number;
  scale(out: Float32Array, a: number[], by: number): Float32Array;
  subtract(out: Float32Array, a: number[], b: number[]): Float32Array;
};
const fitted: { vectors?: Vectors; closed?: boolean } = {};
const matrix = { solveGeneric: (_rows: unknown[], vectors: Vectors) => void (fitted.vectors = vectors) };
function generalFit(points: [number, number][], vectors: Vectors, options: { closed: boolean }) {
  matrix.solveGeneric([], vectors);
  fitted.closed = options.closed;
  return { degree: 3, knots: [0, 0, 0, 0, 1, 1, 1, 1], cpts: [points[0]!, [points[0]![0] + 0.01, 0], [0, points.at(-1)![1] + 0.01], points.at(-1)!] };
}
function classOf(name: string) {
  const made = class {
    constructor() {
      Object.assign(this, { nodeId: `N${++ids}` }, defaults[name]?.() ?? {});
    }
  };
  Object.assign(made.prototype, {
    getMessageName: () => name,
    constructEditMessage: (what: string, detail: string) => `${what} : ${detail}`,
    clone(this: Fields) {
      return Object.assign(new made(), this, Array.isArray(this.queries) ? { queries: [...this.queries] } : {});
    },
  });
  return made;
}
const classes = new Map([...new Set(names)].map((name) => [name, classOf(name)]));
const make = (name: string, fields: Fields = {}) => Object.assign(new (classes.get(name)!)(), fields) as Fields & { getMessageName(): string };

// What each feature type offers, as Onshape's feature specs describe it.
const specs: Record<string, { parameters: Fields[] }> = {
  newSketch: { parameters: [{ parameterId: 'sketchPlane', kind: 'bsedit.GBTMParameterQueryList' }] },
  extrude: {
    parameters: [
      { parameterId: 'entities', kind: 'bsedit.GBTMParameterQueryList' },
      { parameterId: 'endBound', kind: 'bsedit.GBTMParameterEnum', options: ['BLIND', 'THROUGH_ALL'], optionNames: ['Blind', 'Through all'], value: 'BLIND' },
      { parameterId: 'depth', kind: 'bsedit.GBTMParameterQuantity', expression: '1 in' },
      { parameterId: 'oppositeDirection', kind: 'bsedit.GBTMParameterBoolean', value: false },
      {
        parameterId: 'operationType',
        kind: 'bsedit.GBTMParameterEnum',
        options: ['NEW', 'ADD', 'REMOVE'],
        optionNames: ['New', 'Add', 'Remove'],
        value: 'NEW',
      },
    ],
  },
  // A Variable feature, as Onshape's spec has it: its type picks the parameter its expression is in.
  assignVariable: {
    parameters: [
      { parameterId: 'mode', kind: 'bsedit.GBTMParameterEnum', options: ['ASSIGNED', 'MEASURED', 'TABLE'], value: 'ASSIGNED' },
      { parameterId: 'variableType', kind: 'bsedit.GBTMParameterEnum', options: ['LENGTH', 'ANGLE', 'NUMBER', 'ANY'], value: 'LENGTH' },
      { parameterId: 'name', kind: 'bsedit.GBTMParameterString', value: '' },
      { parameterId: 'lengthValue', kind: 'bsedit.GBTMParameterQuantity', expression: '0 in' },
      { parameterId: 'angleValue', kind: 'bsedit.GBTMParameterQuantity', expression: '0 deg' },
      { parameterId: 'numberValue', kind: 'bsedit.GBTMParameterQuantity', expression: '0' },
      { parameterId: 'anyValue', kind: 'bsedit.GBTMParameterQuantity', expression: '0' },
    ],
  },
  // A feature pattern names the features it copies; a hole's size comes from a lookup table.
  linearPattern: { parameters: [{ parameterId: 'instanceFunction', kind: 'bsedit.GBTMParameterFeatureList', featureIds: [] }] },
  // A Derived feature, which is how the Part Studio's Insert dialog inserts a part. It takes parts
  // from another Part Studio, in a configuration of that Part Studio.
  importDerived: { parameters: [{ parameterId: 'partStudio', kind: 'bsedit.GBTMParameterReferencePartStudio' }] },
  hole: { parameters: [{ parameterId: 'ansiHoleTableEx', kind: 'bsedit.GBTMParameterLookupTablePath', value: { holeType: 'Drilled', size: '1/4' } }] },
  // An array starts with no items; each item it gets starts from its own parameters' defaults.
  fillet: {
    parameters: [
      { parameterId: 'entities', kind: 'bsedit.GBTMParameterQueryList' },
      {
        parameterId: 'pointOnEdgeSettings',
        kind: 'bsedit.GBTMParameterArray',
        items: [],
        parameters: [
          { parameterId: 'edge', getDefaultValueWithUniqueId: () => make('bsedit.GBTMParameterQueryList', { parameterId: 'edge', queries: [] }) },
          {
            parameterId: 'pointOnEdgeRadius',
            getDefaultValueWithUniqueId: () => make('bsedit.GBTMParameterQuantity', { parameterId: 'pointOnEdgeRadius', expression: '0.1 in' }),
          },
        ],
      },
    ],
  },
};
// Custom features, by the namespace of the Feature Studio each is from: two studios of this document
// share a type, and one of them shares a type with Onshape's own Variable feature.
const gears = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const shafts = 'cccccccccccccccccccccccc';
const customs = [
  { featureType: 'hexShaft', namespace: `e${gears}::m1111`, parameters: [{ parameterId: 'length', kind: 'bsedit.GBTMParameterQuantity', expression: '1 in' }] },
  { featureType: 'gear', namespace: `e${gears}::m1111`, parameters: [{ parameterId: 'teeth', kind: 'bsedit.GBTMParameterQuantity', expression: '20' }] },
  { featureType: 'gear', namespace: `e${shafts}::m2222`, parameters: [] },
  {
    featureType: 'assignVariable',
    namespace: `e${gears}::m1111`,
    parameters: [{ parameterId: 'lengthValue', kind: 'bsedit.GBTMParameterQuantity', expression: '0 in' }],
  },
];
const specFor = (type: string, namespace = '') => {
  const found = namespace ? customs.find((c) => c.featureType === type && c.namespace === namespace) : specs[type];
  return found ? { type, namespace, getBTFeatureSpec: () => found } : null;
};

function studio(
  options: {
    undoUnshown?: boolean;
    editsUnshown?: boolean;
    configLag?: number;
    listLag?: number;
    partsLag?: number;
    undoPartsLag?: number;
    undoBuildLag?: number;
    secondPart?: boolean;
    canEdit?: boolean;
    elementType?: number;
    drop?: string[];
    editing?: boolean;
    beforeSend?: (name: string) => void;
    lag?: number;
    rewrite?: (expression: string) => string;
    ownTitle?: string;
    twin?: boolean;
    second?: string;
    id?: string;
    tabs?: { elementId: string; elementType: number }[];
    otherStudio?: boolean;
    featureStudios?: boolean;
    silent?: string;
    derived?: boolean;
    derivedFrom?: string;
    librariesLimited?: number;
    hiddenPart?: boolean;
    constructorInput?: boolean;
    unanswered?: string;
    widthNoMax?: boolean;
    versionsUnreadable?: boolean | 'silent';
    without?: string[];
    twoFits?: boolean;
    partsNotArray?: boolean;
  } = {},
) {
  const sent: string[] = [];
  // Derived 1 takes Part Studio 2's parts in its Small option of Size, an input whose options are
  // Small and Large, at a Width of 20 mm, not Hollow, with Mark A.
  const studio2 = 'aaaaaaaaaaaaaaaaaaaaaaaa';
  const source = options.derivedFrom ?? `e${studio2}::mM1`;
  // Part Studio 2's inputs, as the Insert dialog's read of this workspace gives them.
  const studio2Inputs = [
    make('bsedit.GBTMConfigurationParameterEnum', {
      parameterId: 'List_src',
      parameterName: 'Size',
      enumName: 'List_src_conf',
      defaultValue: 'Small',
      options: [
        { option: 'Small', optionName: 'Small' },
        { option: 'Large', optionName: 'Large' },
      ],
    }),
    make('bsedit.GBTMConfigurationParameterQuantity', {
      parameterId: 'Width',
      parameterName: 'Width',
      quantityType: 3,
      rangeAndDefault: make('bsedit.GBTQuantityRange', {
        units: 'millimeter',
        minValue: 5,
        ...(options.widthNoMax ? {} : { maxValue: 100 }),
        defaultValue: 20,
      }),
    }),
    make('bsedit.GBTMConfigurationParameterBoolean', { parameterId: 'Hollow', parameterName: 'Hollow', defaultValue: false }),
    make('bsedit.GBTMConfigurationParameterString', { parameterId: 'Mark', parameterName: 'Mark', defaultValue: 'A' }),
    // Onshape makes a text input's id from its name, which can be one every object has.
    ...(options.constructorInput
      ? [make('bsedit.GBTMConfigurationParameterString', { parameterId: 'constructor', parameterName: 'constructor', defaultValue: 'C' })]
      : []),
  ];
  let withheld = false;
  const insertableService = otherInsertables(undefined, [{ elementId: studio2, name: 'Part Studio 2', inputs: studio2Inputs }], options.versionsUnreadable);
  const derived: Feature = {
    featureId: 'FD',
    nodeId: 'ND',
    name: 'Derived 1',
    featureType: 'importDerived',
    suppressed: false,
    parameters: [
      make('bsedit.GBTMParameterReferencePartStudio', {
        parameterId: 'partStudio',
        nodeId: 'NR',
        namespace: source,
        configuration: [
          make('bsedit.GBTMParameterEnum', { parameterId: 'List_src', nodeId: 'NC', enumName: 'List_src_conf', value: 'Small', namespace: source }),
          make('bsedit.GBTMParameterQuantity', { parameterId: 'Width', nodeId: 'NW', units: 'millimeter', value: 0, expression: '20 mm', isInteger: false }),
          make('bsedit.GBTMParameterBoolean', { parameterId: 'Hollow', nodeId: 'NH', value: false }),
          make('bsedit.GBTMParameterString', { parameterId: 'Mark', nodeId: 'NM', value: 'A' }),
          ...(options.constructorInput ? [make('bsedit.GBTMParameterString', { parameterId: 'constructor', nodeId: 'NK', value: 'C' })] : []),
        ],
        partQuery: make('bsedit.GBTMParameterQueryList', { queries: [make('bsedit.GBTMIndividualQuery', { queryString: 'query=qTransient("JSRC");' })] }),
      }),
    ],
  };
  const base: Feature[] = options.derived ? [derived] : [];
  // Onshape's undo list: each entry with the feature list after it.
  const entries: { description: string; after: Feature[]; parts: Part[]; config: Config }[] = [];
  const baseParts: Part[] = [
    { id: 'JID', name: 'Part 1', material: { id: '' }, appearance: { color: new Uint8Array(), opacity: 255 }, ...(options.hiddenPart ? { hidden: true } : {}) },
    ...(options.secondPart
      ? [
          {
            id: 'JKD',
            name: 'Part 2',
            material: { id: 'CustomMaterial', name: 'Oak', libraryName: '', properties: { DENS: { name: 'DENS', value: '700', units: 'kg/m^3' } } },
            appearance: { color: new Uint8Array(), opacity: 255 },
          },
        ]
      : []),
  ];
  // The tab on screen, which the person can change.
  const own = options.id ?? 'e1';
  let tab = own;
  // The part list as the tab shows it, which can trail the undo list, after an undo or redo too.
  let shownParts: Part[] = baseParts;
  const publish = (parts: Part[], lag = options.partsLag) => {
    if (lag) setTimeout(() => (shownParts = parts), lag);
    else shownParts = parts;
  };
  const nowParts = () => (at === 0 ? baseParts : entries[at - 1]!.parts);
  // The part list, hidden parts and all, as Onshape's part list model holds it.
  const listedParts = () =>
    shownParts.map((part) => ({
      ...part,
      isHidden: part.hidden === true,
      visibility: part.hidden ? 0 : 1,
      getFilledInAppearance: () => ({ color: new Uint8Array([153, 153, 153]), opacity: 255 }),
    }));
  // The configuration inputs, each with its options, and the option each list shows.
  // The Variable Studios the Part Studio uses, by name, are kept with its configuration.
  // An input that is not a list keeps its kind, and a quantity its range, as Onshape's specs do.
  type Input = {
    id: string;
    name: string;
    options: { option: string; optionName: string }[];
    defaultValue: string;
    kind?: 'Boolean' | 'String' | 'Quantity';
    range?: Fields;
    quantityType?: number;
  };
  type Config = { inputs: Input[]; current: Record<string, string>; studios?: string[] };
  const baseConfig: Config = { inputs: [], current: {} };
  const nowConfig = () => (at === 0 ? baseConfig : entries[at - 1]!.config);
  // What the configuration panel's service shows, which can trail the undo list by `configLag`.
  let configShown = 0;
  const shownConfig = () => (configShown === 0 ? baseConfig : (entries[configShown - 1]?.config ?? baseConfig));
  const copyConfig = (c: Config): Config => ({
    inputs: c.inputs.map((i) => ({ ...i, options: i.options?.map((o) => ({ ...o })) })),
    current: { ...c.current },
    studios: [...(c.studios ?? [])],
  });
  // The variable tables the server pushes after a subscription: one per Variable Studio used, by its name.
  const tableListeners: ((m: unknown) => void)[] = [];
  const pushTables = () =>
    setTimeout(() => {
      const tables = [
        ...(nowConfig().studios ?? []).map((title) => ({ tableId: `T${title}`, title })),
        { tableId: 'localVariableTable', title: options.ownTitle ?? 'Part Studio 1' },
      ];
      for (const fn of tableListeners) fn({ elementId: own, tables });
    }, 5);
  let at = 0;
  let pending: Feature | null = null;
  // The parameters of the new feature that its dialog set, which Onshape's editing logic leaves alone.
  let specified = new Set<unknown>();
  // A feature's edit opened as its dialog opens it, with the changes specified so far.
  let open: Feature[] | null = null;
  const copy = (list: Feature[]) => list.map((f) => ({ ...f, parameters: f.parameters.map((p) => (p as { clone(): Fields }).clone()) }));
  const now = () => (at === 0 ? base : entries[at - 1]!.after);
  // What the feature list shows, which can trail the undo list by `listLag`.
  let seen = 0;
  const shown = () => (seen === 0 ? base : (entries[seen - 1]?.after ?? base));
  const catchUp = () => {
    const to = at;
    if (options.configLag) setTimeout(() => (configShown = to), options.configLag);
    else configShown = to;
    if (options.listLag) setTimeout(() => (seen = to), options.listLag);
    else seen = to;
  };
  const lists = { undoStrings: [] as string[], redoStrings: [] as string[] };
  // The model's version, which every edit, undo and redo moves as Onshape sends the model.
  let version = 0;
  // Onshape shows its undo list as its push arrives, which can be after the answer.
  const show = (moves = true) => {
    if (moves) version++;
    catchUp();
    const [undo, redo] = [
      entries
        .slice(0, at)
        .map((e) => e.description)
        .toReversed(),
      entries.slice(at).map((e) => e.description),
    ];
    const apply = () => Object.assign(lists, { undoStrings: undo, redoStrings: redo });
    if (options.lag) setTimeout(apply, options.lag);
    else apply();
  };
  const record = (description: string, after: Feature[], parts: Part[] = nowParts(), config: Config = nowConfig()) => {
    entries.splice(at, entries.length - at, { description, after, parts, config });
    publish(parts);
    at = entries.length;
    // An edit the undo list shows whose model never arrives: Onshape's version of it stays where it was.
    show(!options.editsUnshown);
  };
  // An extrude fails when the sketch it extrudes is not before it, or is suppressed.
  const failure = (list: Feature[], f: Feature) => {
    // A Derived feature fails unless it names where its part is, the part, and each option of the
    // configuration it is in by that same place and by the list it is from, as Onshape's does.
    if (f.featureType === 'importDerived') {
      const from = f.parameters.find((p) => p.parameterId === 'partStudio') as {
        namespace: string;
        configuration: Fields[];
        partQuery: { queries: unknown[] };
      };
      // An input passed through holds its option inside.
      const options = from.configuration.map((c) => (Array.isArray(c.values) ? ((c.values as Fields[])[0]!.value as Fields) : c));
      const lists = options.filter((c) => (c as { getMessageName(): string }).getMessageName() === 'bsedit.GBTMParameterEnum');
      if (!(from.namespace && from.partQuery.queries.length === 1 && lists.every((c) => c.enumName && c.namespace === from.namespace)))
        return 'Error regenerating.';
      // Derived 1's Part Studio's list input has only Small and Large.
      return from.namespace === source && lists.some((c) => !['Small', 'Large'].includes(String(c.value))) ? 'Configuration is not valid.' : '';
    }
    // A Variable feature fails on an expression Onshape cannot read, here one ending in +.
    if (f.featureType === 'assignVariable') return f.parameters.some((p) => String(p.expression ?? '').endsWith('+')) ? 'Error regenerating.' : '';
    if (f.featureType !== 'extrude' || f.suppressed) return '';
    // An extrude fails on a variable no Variable feature before it sets.
    const before = list.slice(0, list.indexOf(f));
    const named = (p: Fields | undefined) => p?.value;
    const used = /#(\w+)/.exec(String(f.parameters.find((p) => p.parameterId === 'depth')?.expression ?? ''))?.[1];
    if (used && !before.some((b) => b.featureType === 'assignVariable' && !b.suppressed && named(b.parameters.find((p) => p.parameterId === 'name')) === used))
      return 'Variable not found, is suppressed, or has not been set.';
    const regions = (f.parameters.find((p) => p.parameterId === 'entities')?.queries as Fields[]) ?? [];
    return regions.every((q) => !q.featureId || before.some((b) => b.featureId === q.featureId && !b.suppressed))
      ? ''
      : 'Select face or sketch region to extrude.';
  };
  // After an undo, the feature list shows what it put back a while before Onshape has built it: each
  // feature keeps the build it had until `undoBuildLag` has passed.
  let built: Map<string, string> | null = null;
  const node = (list: Feature[], f: Feature) => {
    const error = built?.get(f.featureId) ?? failure(list, f);
    const attributes: Fields = f.folder
      ? { featureId: f.nodeId, nodeId: f.nodeId, name: f.name, isFolder: true, hasRegenError: 0 }
      : { ...f, hasRegenError: error ? 3 : 0, regenErrorMsg: error, featureMsg: { parameters: f.parameters }, isFeature: true };
    return { get: (key: string) => attributes[key], getNodeMsg: () => ({ isStartFolder: f.folder === 'start', name: f.name }) };
  };
  const fixed = (attributes: Fields) => ({ get: (key: string) => attributes[key] });
  const defaultNode = fixed({ featureId: 'Top', name: 'Top', isDefaultFeature: true });
  const rollbackBar = fixed({ featureId: '', isRollbackBar: true, nodeId: 'RB' });
  const element = {
    get: (key: string) => ({ elementId: tab, elementType: options.elementType ?? 0, idEditingFeature: null, microversionId: { theId: `m${version}` } })[key],
    featuresInitialized: true,
    get nodes() {
      const list = shown();
      return [defaultNode, ...list.map((f) => node(list, f)), rollbackBar];
    },
    getRollbackBarNodeId: () => 'RB',
    locationBeforeNode: (where: ReturnType<typeof location>, id: string) => where.beforeNode(id),
    getVisibleBodiesParts: () => listedParts().filter((part) => part.visibility !== 0),
    getNodeModelFromFeatureId: (id: string) => {
      const list = shown();
      const found = list.find((f) => f.featureId === id && !f.folder);
      return found ? node(list, found) : id === 'Top' ? defaultNode : undefined;
    },
  };
  const server = (message: Fields & { getMessageName(): string }) => {
    const name = message.getMessageName();
    sent.push(name);
    options.beforeSend?.(name);
    if (options.drop?.includes(name)) return;
    const list = copy(now());
    const byNode = (id: unknown) => list.find((f) => f.nodeId === id);
    switch (name) {
      case 'ui.GBTUiAddFeatureCall':
        pending = ((message.newFeature as Fields).edits as Fields[])[0]!.newNode as unknown as Feature;
        specified = new Set();
        return;
      case 'ui.GBTUiBeginEdit':
        open = byNode(message.nodeId) ? list : null;
        return;
      // An edit specified in an open feature changes any node of it, such as one input of a Part Studio reference.
      case 'ui.GBTUiSpecifyFeature':
        for (const edit of (message.featureChange as Fields).edits as Fields[]) {
          const target = (edit.oldNode as Fields).nodeId;
          const feature = pending?.nodeId === message.featureNodeId ? pending : open?.find((f) => f.nodeId === message.featureNodeId);
          for (const parameter of feature?.parameters ?? []) {
            if (feature === pending && parameter.nodeId === target) specified.add(parameter.parameterId);
            if (parameter.nodeId === target) Object.assign(parameter, edit.newNode);
            if (Array.isArray(parameter.configuration))
              parameter.configuration = (parameter.configuration as Fields[]).map((c) => (c.nodeId === target ? (edit.newNode as Fields) : c));
          }
        }
        return;
      case 'ui.GBTUiCommit':
        if (open?.some((f) => f.nodeId === message.featureNodeId)) {
          const edited = open;
          open = null;
          return record(String(message.editDescription), edited);
        }
        if (!pending || pending.nodeId !== message.featureNodeId) return;
        // Onshape's editing logic picks a new extrude's operation unless its dialog set it: here Add, as over a part.
        for (const p of pending.parameters) if (p.parameterId === 'operationType' && !specified.has('operationType')) p.value = 'ADD';
        // Onshape numbers the name a new feature brings.
        list.push({ ...copy([pending])[0]!, name: `${pending.name} ${list.filter((f) => f.featureType === pending!.featureType).length + 1}` });
        pending = null;
        return record(String(message.editDescription), list);
      case 'ui.GBTUiCancel':
        pending = null;
        open = null;
        return;
      // Onshape lists its fonts for an open sketch only.
      case 'ui.sketch.GBTUiGetSketchFontsCall':
        return { fontNames: pending ? ['Orbitron-Bold.ttf', 'OpenSans-Regular.ttf'] : [] };
      // Onshape's sketch tools draw into the open sketch. Its spline tool refuses a spline whose end
      // slopes are not its fit's, as it refuses one with none.
      case 'ui.sketch.GBTUiSketchAddSplineCall':
      case 'ui.sketch.GBTUiSketchSlotCurvesCall':
      case 'ui.sketch.GBTUiSketchAddTextRectangleCall': {
        if (!pending) return;
        const unfitted =
          name.endsWith('SplineCall') && (Math.abs(Number(message.startDerivativeX) - 0.03) > 1e-9 || Math.abs(Number(message.endDerivativeY) + 0.03) > 1e-9);
        if (unfitted || message.text === 'refused') return { sketchError: { statusType: 3, statusMsg: 'Could not create spline through selected points.' } };
        (pending as Feature & { drawn?: Fields[] }).drawn = [...((pending as Feature & { drawn?: Fields[] }).drawn ?? []), message];
        return { sketchError: { statusType: 0, statusMsg: '' } };
      }
      case 'ui.GBTUiQuickEditFeature': {
        let changed = false;
        for (const edit of (message.featureChange as Fields).edits as Fields[]) {
          for (const f of list) {
            const i = f.parameters.findIndex((p) => p.nodeId === (edit.oldNode as Fields).nodeId);
            if (i >= 0) {
              // Onshape keeps its own copy of what it was sent.
              f.parameters[i] = Object.assign(Object.create(Object.getPrototypeOf(edit.newNode)) as Fields, edit.newNode);
              const rewritten = f.parameters[i]!;
              if (options.rewrite && typeof rewritten.expression === 'string') rewritten.expression = options.rewrite(rewritten.expression);
              changed = true;
            }
          }
        }
        // An edit of nothing answers cleanly and changes nothing, as Onshape's does.
        return changed ? record(String(message.editDescription), list) : undefined;
      }
      case 'ui.GBTUiRenameFeature':
        byNode(message.nodeId)!.name = String(message.newName);
        return record(String(message.editDescription), list);
      case 'ui.GBTUiPartProperty':
      case 'ui.GBTUiBatchPartPropertyChange': {
        const parts = nowParts().map((part) => ({ ...part }));
        for (const property of name === 'ui.GBTUiPartProperty' ? [message] : (message.partPropertyCalls as Fields[])) {
          const part = parts.find((p) => p.id === (property.partQuery as { transientId: string[] }).transientId[0]);
          // Onshape drops a change to a part that is not there, and answers cleanly.
          if (!part) return;
          if (property.name) part.name = String(property.name);
          if (property.visibility === 0 || property.visibility === 1) part.hidden = property.isHidden === true;
          if ((property.material as Fields).id) part.material = property.material as Fields;
          const appearance = property.appearance as Part['appearance'];
          if (appearance.color.length === 3) part.appearance = { color: new Uint8Array(appearance.color), opacity: appearance.opacity };
        }
        return record(String(message.editDescription), list, parts);
      }
      case 'partstudiofolders.GBTUiCreateFolder': {
        const [begin, end] = [message.begin, message.end] as ReturnType<typeof location>[];
        const folderId = `D${++ids}`;
        list.splice(list.findIndex((f) => f.nodeId === end!.nodeId) + 1, 0, {
          featureId: '',
          nodeId: `${folderId}.end`,
          name: 'End folder',
          featureType: '',
          suppressed: false,
          parameters: [],
          folder: 'end',
        });
        list.splice(
          list.findIndex((f) => f.nodeId === begin!.nodeId),
          0,
          { featureId: '', nodeId: folderId, name: String(message.folderName), featureType: '', suppressed: false, parameters: [], folder: 'start' },
        );
        record(String(message.editDescription), list);
        return { startFolderNodeId: folderId };
      }
      case 'partstudiofolders.GBTUiDeleteFolder': {
        const start = String((message.folderNode as Fields).nodeId);
        if (!message.keepContents) return;
        return record(
          String(message.editDescription),
          list.filter((f) => f.nodeId !== start && f.nodeId !== `${start}.end`),
        );
      }
      case 'ui.GBTUiFeatureSuppressionStatus':
        for (const id of message.nodeIds as string[]) byNode(id)!.suppressed = Boolean(message.suppress);
        return record(String(message.editDescription), list);
      case 'ui.GBTUiReorderFeatures': {
        const move = message.featureReorder as { source: { nodeId: string }; destination: ReturnType<typeof location> };
        const moving = byNode(move.source.nodeId)!;
        list.splice(list.indexOf(moving), 1);
        const anchor = list.findIndex((f) => f.nodeId === move.destination.nodeId);
        list.splice(move.destination.before ? anchor : anchor + 1, 0, moving);
        return record(String(message.editDescription), list);
      }
      case 'ui.GBTUiDeleteFeature':
        for (const edit of (message.featureDeletion as Fields).edits as { node: { nodeId: string } }[]) list.splice(list.indexOf(byNode(edit.node.nodeId)!), 1);
        return record(String(message.editDescription), list);
      // Onshape names most configuration entries in its own words, whatever the message says.
      case 'ui.configuration.GBTUiAddConfigurationParameter': {
        const config = copyConfig(nowConfig());
        const parameter = message.parameter as Fields;
        const kind = (message.parameter as { getMessageName(): string }).getMessageName().replace('bsedit.GBTMConfigurationParameter', '');
        const id = String(parameter.parameterId);
        const name = String(parameter.parameterName);
        if (kind === 'Enum')
          config.inputs.push({
            id,
            name,
            options: (parameter.options as { option: string; optionName: string }[]).map((o) => ({ ...o })),
            defaultValue: String(parameter.defaultValue),
          });
        else
          config.inputs.push({
            id,
            name,
            options: undefined as unknown as [],
            defaultValue: String(parameter.defaultValue),
            kind: kind as Input['kind'],
            range: parameter.rangeAndDefault as Fields,
            quantityType: parameter.quantityType as number,
          });
        return record(String(message.editDescription), list, undefined, config);
      }
      case 'ui.configuration.GBTUiAddConfigurationEnumOption': {
        const config = copyConfig(nowConfig());
        const input = config.inputs.find((i) => i.id === message.configurationParameterId)!;
        for (const optionName of message.optionNames as string[])
          input.options.push({ option: optionName.replace(/\W/g, '_').replace(/^(\d)/, '_$1'), optionName });
        return record('Add configuration', list, undefined, config);
      }
      case 'ui.configuration.GBTUiDeleteConfigurationEnumOptions': {
        const config = copyConfig(nowConfig());
        const input = config.inputs.find((i) => i.id === message.configurationParameterId)!;
        input.options = input.options.filter((o) => !(message.optionsToDelete as string[]).includes(o.option));
        if (!input.options.some((o) => o.option === input.defaultValue)) input.defaultValue = input.options[0]!.option;
        return record('Delete configuration(s)', list, undefined, config);
      }
      case 'ui.configuration.GBTUiRenameConfigurationParameters': {
        const config = copyConfig(nowConfig());
        for (const [id, newName] of Object.entries(message.configurationParameterIdToName as Record<string, string>))
          config.inputs.find((i) => i.id === id)!.name = newName;
        return record('Rename configuration input', list, undefined, config);
      }
      case 'ui.configuration.GBTUiDeleteConfigurationParameters': {
        const config = copyConfig(nowConfig());
        config.inputs = config.inputs.filter((i) => !(message.configurationParameterIds as string[]).includes(i.id));
        return record('Delete configuration input', list, undefined, config);
      }
      // A configuration input passes through to a Derived feature's input of the same name whose
      // options it all has, as Onshape matches them.
      case 'ui.configuration.GBTUiGetConfigurationInputReferences':
        return {
          references: list
            .filter((f) => f.featureType === 'importDerived')
            .map((f) => ({
              configurableNodeId: f.nodeId,
              referenceParameterNodeId: f.parameters[0]!.nodeId,
              parameterIdToConfiguration: new Map(
                nowConfig()
                  .inputs.filter((i) => ['Size', 'Width', 'Hollow', 'Mark'].includes(i.name))
                  .map((i) => {
                    if (i.name !== 'Size') return [i.id, { status: 1, referenceConfigurationParameterId: i.name, toolTipMessages: [] }];
                    const missing = i.options.find((o) => !['Small', 'Large'].includes(o.option));
                    return [
                      i.id,
                      missing
                        ? { status: 0, toolTipMessages: [`Matching input in referenced tab is missing ${missing.optionName}.`] }
                        : { status: 1, referenceConfigurationParameterId: 'List_src', toolTipMessages: [] },
                    ];
                  }),
              ),
            })),
        };
      case 'ui.configuration.GBTUiConfigurePassThroughParameters': {
        const configured: string[] = [];
        for (const one of message.passThroughParametersToConfigure as Fields[]) {
          const reference = list.flatMap((f) => f.parameters).find((p) => p.nodeId === one.referenceParameterNodeId);
          if (!reference) continue;
          // A list or a checkbox passed through names the input; a quantity or text becomes an
          // expression of it, with no units for text.
          reference.configuration = (reference.configuration as (Fields & { getMessageName(): string })[]).map((c) => {
            if (c.parameterId !== one.referenceConfigurationParameterId) return c;
            const kind = c.getMessageName();
            if (kind === 'bsedit.GBTMParameterQuantity' || kind === 'bsedit.GBTMParameterString')
              return make('bsedit.GBTMParameterQuantity', {
                nodeId: c.nodeId,
                parameterId: c.parameterId,
                units: c.units ?? '',
                value: 0,
                expression: `#${String(one.configurationParameterId)}`,
              });
            const held =
              kind === 'bsedit.GBTMParameterBoolean'
                ? make(kind, { value: false })
                : make('bsedit.GBTMParameterEnum', { enumName: c.enumName, value: 'Small', namespace: c.namespace });
            return make('bsedit.GBTMParameterConfigured', {
              nodeId: c.nodeId,
              parameterId: c.parameterId,
              configurationParameterId: one.configurationParameterId,
              values: [{ value: held }],
            });
          });
          configured.push(String(one.configurationParameterId));
        }
        if (configured.length > 0) record('Input propagation: configured multiple feature parameters', list);
        return { parametersConfigured: configured, parametersSkipped: [] };
      }
      // What a tab offers to insert, as Onshape answers it: another document's Part Studio never with
      // its inputs, and with its parts only for a configuration.
      case 'ui.document.GBTUiQueryInsertablesForConfiguration': {
        const from = String(message.sourceElementId);
        const configuration = message.configuration as Fields[];
        const offer = (name: string, namespace: string, fields: Fields) =>
          make(name, {
            ...fields,
            getImplicitImportNamespace: () => namespace,
            buildMatchingQuery: () => make('bsedit.GBTMIndividualQuery', { queryString: `query=qTransient("${String(fields.deterministicId)}");` }),
          });
        if (message.sourceDocumentId) {
          if (
            message.sourceDocumentId !== elsewhere.documentId ||
            message.sourceVersionId !== elsewhere.versionId ||
            ![elsewhere.studio, elsewhere.assembly].includes(from)
          ) {
            throw new Error('Onshape encountered a problem with your last operation. If the problem persists, contact support.');
          }
          const namespace = `d${elsewhere.documentId}::v${elsewhere.versionId}::e${from}::mM5`;
          if (from === elsewhere.assembly) return { contents: [offer('ui.document.GBTUiInsertableAssembly', namespace, {})] };
          if (configuration.length === 0) return { contents: [offer('ui.document.GBTUiInsertablePartStudio', namespace, {})] };
          const sizes = configuration.filter((p) => p.parameterId === 'List_bolt' && ['M3', 'M4'].includes(String(p.value)));
          return { contents: sizes.length === 1 ? [offer('ui.document.GBTUiInsertablePart', namespace, { deterministicId: 'JHD', partName: 'Bolt' })] : [] };
        }
        if (from !== 'e2') return { contents: [] };
        return {
          contents: [
            offer('ui.document.GBTUiInsertablePartStudio', 'ee2::mM2', {}),
            offer('ui.document.GBTUiInsertablePart', 'ee2::mM2', { deterministicId: 'JID', partName: 'Bracket' }),
          ],
        };
      }
      case 'ui.GBTUiVariableTableSubscriptionCall':
        pushTables();
        return {};
      case 'partstudio.GBTUiVariableTableVariableStudioReference': {
        const config = copyConfig(nowConfig());
        const studio = studios.find((tab) => message.namespace === `e${tab.elementId}::m${tab.microversion}`);
        if (!studio) return { message: 'Could not find the Variable Studio.', allEditsFailed: true };
        config.studios!.push(studio.name);
        record(String(message.editDescription), list, undefined, config);
        pushTables();
        return { message: '', allEditsFailed: false };
      }
      // Onshape's own check of an expression, in meters: these are read, a variable's name once its
      // Variable feature is there, here one in mm, and any other is not.
      case 'ui.GBTUiValidateExpressionCall': {
        const expression = String(((message.featureChange as Fields).newNode as Fields).expression);
        const holding = (f: Feature, id: string) => f.parameters.find((p) => p.parameterId === id);
        const set = list.find((f) => f.featureType === 'assignVariable' && `#${String(holding(f, 'name')?.value)}` === expression);
        const n = set ? Number.parseFloat(String(holding(set, 'lengthValue')?.expression)) / 1000 : expressions[expression];
        return n === undefined
          ? { validationError: 277, evaluatedValue: 0, expressionValidationError: 'Syntax error in expression.' }
          : { validationError: 0, evaluatedValue: n, expressionValidationError: '' };
      }
      case 'ui.configuration.GBTUiChangeCurrentConfiguration': {
        const config = copyConfig(nowConfig());
        // The plain configuration gives each value as text.
        for (const [id, value] of Object.entries(message.parameterIdToValue as Record<string, { value: unknown; expression?: string }>))
          // An expression with a call shows as what it comes to.
          config.current[id] = value.expression! in expressions ? `${expressions[value.expression!]! * 1000} mm` : (value.expression ?? String(value.value));
        return record(String(message.editDescription), list, undefined, config);
      }
      case 'ui.GBTUiUndo':
        if (options.undoBuildLag) {
          const was = shown();
          built = new Map(was.map((f) => [f.featureId, failure(was, f)]));
          setTimeout(() => (built = null), options.undoBuildLag);
        }
        at -= Number(message.undoSteps);
        publish(nowParts(), options.undoPartsLag ?? options.partsLag);
        // A model that never shows the undo: Onshape's version of it stays where it was.
        return show(!options.undoUnshown);
      case 'ui.GBTUiRedo':
        at += Number(message.redoSteps);
        publish(nowParts());
        return show();
    }
  };
  const listeners = new Map<string, ((message: unknown) => void)[]>();
  // Every message the tab sends, as Onshape's connection wraps a call. Onshape completes the stream
  // and starts a new one on the same connection when the tab moves to another workspace or version.
  let outgoing = new Set<{ next: (message: unknown) => void; complete?: () => void }>();
  // The calls Onshape is waiting on an answer for, by call id.
  const waitingPromises: Record<string, unknown> = {};
  const tell = (message: unknown) => {
    for (const watcher of outgoing) watcher.next({ callId: 1, call: message });
  };
  // In Onshape's order: the old stream completes before the new one is put in its place.
  const switchWorkspace = () => {
    for (const watcher of outgoing) watcher.complete?.();
    outgoing = new Set();
  };
  // The document's tabs: this Part Studio and one Variable Studio.
  // A second studio, when asked for, comes first among the tabs.
  const studios = [
    ...(options.twin || options.second ? [{ elementId: 'v2', name: options.second ?? 'Variable Studio 1', microversion: 'm8' }] : []),
    { elementId: 'v1', name: 'Variable Studio 1', microversion: 'm9' },
  ];
  const documentModel = {
    getElements: () => [
      ...(options.tabs ?? [{ elementId: own, elementType: 0 }]).map((t) => ({ get: (key: string) => ({ name: 'Part Studio 1', ...t })[key as 'name'] })),
      ...(options.featureStudios
        ? [gears, shafts].map((elementId, i) => ({ get: (key: string) => ({ elementId, elementType: 3, name: ['Gears', 'Shafts'][i] })[key] }))
        : []),
      ...(options.otherStudio ? [{ get: (key: string) => ({ elementId: 'e2', elementType: 0, name: 'Part Studio 2' })[key] }] : []),
      ...studios.map((v) => ({
        get: (key: string) => ({ elementId: v.elementId, elementType: 8, name: v.name, microversionId: { theId: v.microversion } })[key],
      })),
    ],
    get: (key: string) => ({ canEdit: options.canEdit ?? true, workspaceId: 'w1', documentId: thisDocument })[key],
    // Onshape has no tab of the document on screen for a moment as it changes tabs.
    // A Variable Studio has no feature list.
    getActiveElement: () => (tab === 'none' ? null : tab.startsWith('v') ? { get: (key: string) => ({ elementId: tab, elementType: 8 })[key] } : element),
    on: (name: string, fn: (message: unknown) => void) => listeners.set(name, [...(listeners.get(name) ?? []), fn]),
  };
  const featureList = {
    createBelScriptFeature: (spec: { type: string; namespace: string; getBTFeatureSpec(): { parameters: Fields[] } }) => {
      const n = ++ids;
      return make(spec.type === 'newSketch' ? 'bsedit.GBTMSketch' : 'bsedit.GBTMFeature', {
        featureType: spec.type,
        namespace: spec.namespace,
        featureId: `F${n}_0`,
        name:
          spec.type === 'newSketch'
            ? 'Sketch'
            : spec.type === 'assignVariable'
              ? 'Variable'
              : spec.type === 'extrude'
                ? 'Extrude'
                : spec.type === 'importDerived'
                  ? 'Derived'
                  : spec.type,
        suppressed: false,
        parameters: spec.getBTFeatureSpec().parameters.map(({ kind, options: _options, parameters: _items, ...p }) => make(String(kind), { ...p })),
      });
    },
    createRenameMessage: (fields: Fields) => make('ui.GBTUiRenameFeature', { ...fields, editDescription: `Rename : ${String(fields.newName)}` }),
    getActiveFeatureController: () => (options.editing ? {} : null),
  };
  const controller = {
    documentModel,
    commandToolbarController: { commandToolbarModel: lists },
    getActiveElementController: () => ({}),
    // The document's own connection, which a Part Studio's dialogs use.
    elementConnection: {
      callAndPromise: (message: Fields & { getMessageName(): string }) => {
        tell(message);
        // A message Onshape never answers.
        if (message.getMessageName() === options.silent) return new Promise(() => {});
        // A message Onshape acts on but whose answer, the first time, never comes back.
        if (message.getMessageName() === options.unanswered && !withheld) {
          withheld = true;
          return new Promise(() => void Promise.resolve().then(() => server(message)));
        }
        return Promise.resolve().then(() => server(message));
      },
      send: (message: Fields & { getMessageName(): string }) => {
        tell(message);
        void Promise.resolve().then(() => server(message));
      },
      connection: {
        waitingPromises,
        getMessagesToServerObservable: () => {
          const subject = outgoing;
          return {
            subscribe: (watcher: { next: (m: unknown) => void; complete?: () => void }) => {
              subject.add(watcher);
              return { unsubscribe: () => subject.delete(watcher) };
            },
          };
        },
      },
      getElementId: () => tab,
      getObservableForMessageType: (type: unknown) => ({
        subscribe: (fn: (m: unknown) => void) => (type === classes.get('ui.GBTUiVariableTableData') ? tableListeners.push(fn) : 0),
      }),
    },
    getActiveFeatureListController: () => featureList,
    // As Onshape's part list builds a rename of a part.
    getActivePartListController: () => ({
      partListModel: { getPartsArray: options.partsNotArray ? () => null : listedParts },
      createRenameMessage: (fields: Fields) =>
        make('ui.GBTUiPartProperty', {
          name: fields.newName,
          partQuery: { transientId: [fields.nodeId] },
          editDescription: `Rename part : ${String(fields.newName)}`,
        }),
    }),
    // As Onshape's own undo and redo: its document model hears of the message before it goes.
    sendUndoRedo: (message: Fields & { getMessageName(): string }) => {
      message.elementId = own;
      for (const fn of listeners.get('beforeSendUndoRedoMessage') ?? []) fn(message);
      tell(message);
      void Promise.resolve().then(() => server(message));
    },
  };
  // The document's own connection.
  Object.assign(controller, { connection: controller.elementConnection.connection });
  // Onshape's message classes, less any a release of Onshape may not have.
  const exported = Object.fromEntries([...classes].filter(([name]) => !options.without?.includes(name)).map(([, c], i) => [`x${i}`, c]));
  // Onshape's own material library and one the account added, as its material service reads them.
  const answers = (value: unknown) => ({ subscribe: (to: { next(v: unknown): void }) => void setTimeout(() => to.next(value), 1) });
  const onshapeLibrary = { libraryName: 'Onshape Material Library', documentId: '2718281828459eacfeeda11f', elementId: '6bbab304a1f64e7d640a2d7d' };
  const shopLibrary = { libraryName: 'Shop stock', documentId: 'a'.repeat(24), elementId: 'b'.repeat(24) };
  const library = (ref: Fields, materials: [string, string][]) => ({
    propertyDefinitions: [{ name: 'DENS', category: 'Physical', units: 'kg/m^3', type: 'REAL', displayName: 'Density', description: 'Density' }],
    materials: materials.map(([name, density]) => ({ id: name.trim(), displayName: name, category: 'Metal', propertyValues: { DENS: density } })),
    externalElementReference: ref,
  });
  const onshapeMaterials = library(
    { documentId: onshapeLibrary.documentId, elementId: onshapeLibrary.elementId, versionId: 'v'.repeat(24), elementMicroversionId: 'm'.repeat(24) },
    [
      ['Aluminum - 6061', '2700'],
      ['Polyetherimide ', '1270'],
    ],
  );
  const shopMaterials = library(
    { documentId: shopLibrary.documentId, elementId: shopLibrary.elementId, versionId: 'c'.repeat(24), elementMicroversionId: 'd'.repeat(24) },
    [['Steel', '7850']],
  );
  const materialReads: string[] = [];
  // Onshape's material builder, as its material dialog's service: a material from what its library
  // or Custom tab gives.
  const materials = {
    convertRESTMaterialToSocketMaterial: (rest: {
      id: string;
      displayName: string;
      libraryName: string;
      libraryReference?: Fields | null;
      properties: Fields[];
    }) => {
      const material: Fields = {
        id: rest.id,
        name: rest.displayName,
        libraryName: rest.libraryName,
        libraryReference: rest.libraryReference ?? null,
        properties: Object.fromEntries(rest.properties.map((p) => [p.name, { ...p }])),
      };
      material.clone = () => ({ ...material });
      return { material };
    },
  };
  const require = Object.assign(
    (id: string) =>
      id === '7'
        ? exported
        : id === '9'
          ? { G: materials }
          : id === '10'
            ? { BO: (points: [number, number][]) => points, aG: generalFit, ...(options.twoFits ? { cG: generalFit } : {}), eq: class {} }
            : {},
    {
      // Module sources as Onshape's build writes them; a test transform would rewrite a literal's quotes.
      m: {
        '3': () => 'nothing here',
        '7': new Function('return class { getMessageName(){return"ui.GBTUiAddFeatureCall"} }'),
        '9': new Function('return class { static convertRESTMaterialToSocketMaterial(e){ return e } }'),
        '10': new Function('e', 't', 'n', 'function m(e,t,n){ return v.solveGeneric(I,t) }'),
      },
    },
  );
  const chunks: unknown[] = [];
  chunks.push = (chunk: unknown) => {
    (chunk as [unknown, unknown, (r: unknown) => void])[2](require);
    return 0;
  };
  const root = {
    webpackChunkNewton: chunks,
    btTs: {
      ui: {
        controller: { documentcontroller: { Controller: { getOpenDocumentController: () => controller } } },
        model: { document: { Model: { getOpenDocumentModel: () => controller.documentModel } } },
      },
      elements: {
        featureSpecs: {
          FeatureSpecManager: {
            instance: {
              getFeatureSpec: specFor,
              partStudioElementIdToFeatureSpecSet: { [own]: { specs: options.featureStudios ? customs.map((gbtSpec) => ({ gbtSpec })) : [] } },
            },
          },
        },
      },
      // Onshape's configuration panel's service, which keeps the inputs as the tab shows them.
      injector: {
        DocumentInsertableService: insertableService,
        // The material dialog's reads of the material libraries, each answered as an observable.
        MaterialsResource: {
          findLibraries: (params: { documentId?: string }) => answers(params.documentId === '2718281828459eacfeeda11f' ? [onshapeLibrary] : [shopLibrary]),
          getLibraryAtRecentVersion: (ids: { documentId: string; elementId: string }) => {
            materialReads.push(ids.elementId);
            // Onshape's limit on the account's reads, with a wait of 0 seconds, shown as 1.
            if (materialReads.length <= (options.librariesLimited ?? 0)) {
              return { subscribe: (to: { error(e: unknown): void }) => void setTimeout(() => to.error({ status: 429, headers: { get: () => '0' } }), 1) };
            }
            return answers(ids.elementId === onshapeLibrary.elementId ? onshapeMaterials : shopMaterials);
          },
        },
        ConfigurationsService: {
          getElementConfiguration: () => ({
            getConfigurationParameters: () =>
              shownConfig().inputs.map((i) => ({
                getParameterId: () => i.id,
                getDisplayName: () => i.name,
                gbtConfigurationParameter: make(`bsedit.GBTMConfigurationParameter${i.kind ?? 'Enum'}`, {
                  parameterId: i.id,
                  parameterName: i.name,
                  ...(i.kind ? {} : { options: i.options }),
                  defaultValue: i.kind === 'Boolean' ? i.defaultValue === 'true' : i.defaultValue,
                  ...(i.range ? { rangeAndDefault: i.range, quantityType: i.quantityType } : {}),
                }),
              })),
          }),
          getElementConfigurationPlainObject: () => shownConfig().current,
          createEnumGbtConfigurationParameter: (parameterName: string, parameterId: string) =>
            make('bsedit.GBTMConfigurationParameterEnum', {
              parameterId,
              parameterName,
              options: [{ option: 'Default', optionName: 'Default' }],
              defaultValue: 'Default',
            }),
          getCurrentConfigurationParameter: (parameterId: string) =>
            // As Onshape's do: each kind from its text, a quantity keeping it as its expression.
            ((input) =>
              input
                ? {
                    buildGbtParameterWithValue: (value: string) =>
                      input.kind === 'Quantity'
                        ? make('bsedit.GBTMParameterQuantity', { parameterId, value: 0, expression: value })
                        : input.kind === 'Boolean'
                          ? make('bsedit.GBTMParameterBoolean', { parameterId, value: value === 'true' })
                          : make(input.kind === 'String' ? 'bsedit.GBTMParameterString' : 'bsedit.GBTMParameterEnum', { parameterId, value }),
                  }
                : null)(shownConfig().inputs.find((i) => i.id === parameterId)),
        },
      },
    },
  };
  const features = () =>
    now().map((f) =>
      f.folder === 'start'
        ? `${f.name} {`
        : f.folder === 'end'
          ? '}'
          : `${f.name}${f.suppressed ? ' (suppressed)' : ''}${(built?.get(f.featureId) ?? failure(now(), f)) ? ' (failing)' : ''}`,
    );
  // Ctrl+Z and Ctrl+Y, as Onshape sends them.
  const undo = () => controller.sendUndoRedo(make('ui.GBTUiUndo', { undoSteps: 1 }));
  const redo = () => controller.sendUndoRedo(make('ui.GBTUiRedo', { redoSteps: 1 }));
  // An edit the person makes in Onshape, as cadflow's step runs.
  const personEdits = (description: string, fromThisTab = false) => {
    if (fromThisTab) tell({ editDescription: description });
    record(description, copy(now()));
  };
  // An edit the person sent that Onshape answers, and shows, only after `ms`.
  const personEditsLater = (description: string, ms: number, change: (list: Feature[]) => void = () => {}) => {
    tell({ editDescription: description });
    waitingPromises['7'] = {};
    setTimeout(() => {
      const list = copy(now());
      change(list);
      record(description, list);
      delete waitingPromises['7'];
    }, ms);
  };
  const slow = (ms: number) => (options.lag = ms);
  const partsShown = () => shownParts.map((p) => p.name);
  const partsNow = () =>
    nowParts().map((p) => ({
      name: p.name,
      material: p.material.name ?? '',
      color: Array.from(p.appearance.color),
      opacity: p.appearance.opacity,
      ...(p.hidden ? { hidden: true } : {}),
    }));
  const switchTab = (to: string) => (tab = to);
  // A dialog Onshape opens from its toolbar: it shows once the call that opens it is answered.
  const dialogOpensIn = (ms: number) => {
    waitingPromises['8'] = {};
    setTimeout(() => {
      options.editing = true;
      delete waitingPromises['8'];
    }, ms);
  };
  // A checkbox input, which has no options, as the person might have made it.
  const addCheckbox = (name: string) =>
    nowConfig().inputs.push({ id: 'Box_hollow', name, options: undefined as unknown as [], defaultValue: 'false', kind: 'Boolean' });
  const configuration = () => ({
    inputs: nowConfig().inputs.map((i) =>
      i.kind
        ? `${i.name}: ${i.kind.toLowerCase()}${i.range ? ` ${String(i.range.defaultValue)} ${String(i.range.units)} [${String(i.range.minValue)}, ${String(i.range.maxValue)}]` : ` ${i.defaultValue}`}`
        : `${i.name}: ${i.options.map((o) => (o.option === i.defaultValue ? `${o.optionName}*` : o.optionName)).join(', ')}`,
    ),
    current: nowConfig().current,
  });
  const materialOf = (id: string) => nowParts().find((p) => p.id === id)!.material;
  return {
    root,
    sent,
    features,
    lists,
    undo,
    redo,
    now,
    configuration,
    insertableService,
    editOpen: () => open !== null,
    materialOf,
    materialReads,
    addCheckbox,
    personEdits,
    personEditsLater,
    slow,
    partsNow,
    partsShown,
    switchTab,
    dialogOpensIn,
    studios,
    switchWorkspace,
    controller,
  };
}

// A document of two Part Studios and an Assembly, with the first Part Studio on screen.
function twoTabs(options: Parameters<typeof studio>[0] = {}) {
  const tabs = [
    { elementId: 'e1', elementType: 0 },
    { elementId: 'e2', elementType: 0, name: 'Part Studio 2' },
    { elementId: 'a1', elementType: 1, name: 'Assembly 1' },
  ];
  return studio({ ...options, tabs });
}

const plan = (changes: unknown): PlannedChange[] => {
  const planned = planChanges(changes);
  if ('error' in planned) throw new Error(planned.error.message);
  return planned.plan;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 120));
// Onshape pushes its undo list late, so wait for the entries on top to show rather than for a fixed time.
const untilUndoShows = async (page: { lists: { undoStrings: string[] } }, top: string[]) => {
  for (let tries = 0; tries < 20 && top.some((entry, i) => page.lists.undoStrings[i] !== entry); tries++) await settle();
};
// Well past the 1.5 s a step waits for Onshape to show it, so a slow machine cannot blur the two.
const tooSlow = 2500;
// Onshape's Variable feature for a length, added as any feature is.
const variable = (name: string, expression: string, ref?: string) => ({
  add: { type: 'assignVariable', ...(ref ? { ref } : {}), parameters: { variableType: 'LENGTH', name, lengthValue: expression } },
});
const block = [
  {
    sketch: {
      on: { plane: 'top' },
      ref: 'sketch',
      entities: [{ rectangle: 'r', from: [0, 0], to: [40, 20] }],
      constraints: [{ length: 'r.bottom', value: '40 mm' }],
    },
  },
  { add: { type: 'extrude', ref: 'block', parameters: { entities: [{ sketchRegions: 'sketch' }], depth: '25 mm' } } },
];

// The page's lags and the toolkit's waits pass on a fake clock, which jumps to the next timer
// whenever nothing else is left to run.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setTimerTickMode('nextTimerAsync');
});
afterEach(() => vi.useRealTimers());

describe('onshapeChanges', () => {
  it('adds a sketch and its extrude as one step, which one undo takes back and one redo puts back', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const answer = (await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) })) as {
      value: { added: string[]; refs: Record<string, string> };
    };
    expect(answer.value.added).toHaveLength(2);
    expect(answer.value.refs).toEqual({ sketch: answer.value.added[0], block: answer.value.added[1] });
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
    expect(page.sent).toEqual(['ui.GBTUiAddFeatureCall', 'ui.GBTUiCommit', 'ui.GBTUiAddFeatureCall', 'ui.GBTUiSpecifyFeature', 'ui.GBTUiCommit']);
    expect(page.lists.undoStrings).toEqual(['Insert feature : Extrude (Acme)', 'Insert feature : Sketch (Acme)']);
    page.undo();
    await settle();
    expect(page.features()).toEqual([]);
    page.redo();
    await settle();
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
  });

  it("keeps what a new feature is given over what Onshape's editing logic would pick, as its dialog does", async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const step = [block[0]!, { add: { type: 'extrude', parameters: { entities: [{ sketchRegions: 'sketch' }], depth: '25 mm', operationType: 'New' } } }];
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) })).toHaveProperty('value');
    const extrude = page.now()[1]!.parameters;
    expect(extrude.find((p) => p.parameterId === 'operationType')).toMatchObject({ value: 'NEW' });
    expect(extrude.find((p) => p.parameterId === 'depth')).toMatchObject({ expression: '25 mm' });
    expect(page.lists.undoStrings).toEqual(['Insert feature : Extrude (Acme)', 'Insert feature : Sketch (Acme)']);
  });

  it("draws arcs, points and ellipses into a new sketch, and splines, slots and text with Onshape's own tools, as one step", async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const sketch = {
      on: { plane: 'top' },
      entities: [
        { line: 'path', from: [0, 0], to: [30, 0], construction: true },
        { arc: 'a', center: [0, 0], from: [10, 0], to: [0, 10] },
        { point: 'p', at: [5, 5] },
        { ellipse: 'e', center: [20, 0], radius: 8, minorRadius: 4 },
        {
          spline: [
            [0, 0],
            [10, 10],
            [20, 0],
          ],
        },
        { slot: 'path', width: 6 },
        { text: 'cadflow', at: [0, -20], height: 10 },
      ],
    };
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ sketch }]) })).toHaveProperty('value');
    expect(page.sent).toEqual([
      'ui.GBTUiAddFeatureCall',
      'ui.sketch.GBTUiGetSketchFontsCall',
      'ui.sketch.GBTUiSketchAddSplineCall',
      'ui.sketch.GBTUiSketchSlotCurvesCall',
      'ui.sketch.GBTUiSketchAddTextRectangleCall',
      'ui.GBTUiCommit',
    ]);
    expect(page.lists.undoStrings).toEqual(['Insert feature : Sketch (Acme)']);
    const drawn = page.now()[0] as Feature & { entities: Fields[]; drawn: Fields[] };
    expect(drawn.entities.map((e) => e.entityId)).toEqual(['path', 'a', 'p', 'e']);
    expect(drawn.entities[1]).toMatchObject({ centerId: 'a.center', startParam: 0, endParam: Math.PI / 2, geometry: { radius: 0.01, clockwise: false } });
    expect(drawn.entities[3]).toMatchObject({ geometry: { radius: 0.008, minorRadius: 0.004, xCenter: 0.02, xDir: 1, yDir: 0 } });
    expect(drawn.drawn[0]).toMatchObject({ x: [0, 0.01, 0.02], y: [0, 0.01, 0], isClosed: false, inferenceId: ['', '', ''] });
    expect(drawn.drawn[1]).toMatchObject({ diameter: 0.006, isConstruction: false });
    expect(drawn.drawn[2]).toMatchObject({ text: 'cadflow', firstX: 0, firstY: -0.02, oppositeX: 0.01, oppositeY: -0.01, fontName: 'OpenSans-Regular.ttf' });
    // Onshape takes an expression the message carries over its text.
    expect(drawn.drawn[2]!.expression).toBeUndefined();
  });

  it('closes a new sketch that a sketch tool refused, or with a font Onshape does not have, and lands nothing', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ sketch: { on: { plane: 'top' }, entities: [{ text: 'refused', at: [0, 0], height: 5 }] } }]),
    });
    expect(answer).toEqual({
      error: { code: 'rejected', message: expect.stringContaining('Onshape refused the text "refused": Could not create spline through selected points.') },
    });
    expect(page.sent.at(-1)).toBe('ui.GBTUiCancel');
    expect(page.features()).toEqual([]);
    // Onshape would draw text in a font it does not have in another one.
    const unknown = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ sketch: { on: { plane: 'top' }, entities: [{ text: 'FRC', at: [0, 0], height: 5, font: 'Nope-Regular.ttf' }] } }]),
    });
    expect(unknown).toEqual({
      error: { code: 'invalid-args', message: 'Change 1: Onshape has no font Nope-Regular.ttf. Its fonts are OpenSans-Regular.ttf, Orbitron-Bold.ttf.' },
    });
    expect(page.sent.slice(-3)).toEqual(['ui.GBTUiAddFeatureCall', 'ui.sketch.GBTUiGetSketchFontsCall', 'ui.GBTUiCancel']);
    expect(page.features()).toEqual([]);
  });

  it("fits a spline with Onshape's general fit and 2D vectors in single precision, as its spline tool does", async () => {
    const page = studio();
    const sketch = {
      on: { plane: 'top' },
      entities: [
        {
          spline: [
            [0, 0],
            [10, 10],
            [20, 0],
          ],
          closed: false,
        },
      ],
    };
    expect(
      await onshapeChanges(page.root).call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ sketch }]) }),
    ).toHaveProperty('value');
    const vectors = fitted.vectors!;
    expect(fitted.closed).toBe(false);
    expect(vectors.clone([0.1, 0.2])).toEqual(Float32Array.of(0.1, 0.2));
    expect(vectors.create()).toEqual(new Float32Array(2));
    expect(vectors.dist([1, 1], [4, 5])).toBe(5);
    expect(vectors.scale(vectors.create(), [0.1, 3], 3)).toEqual(Float32Array.of(Math.fround(0.3), 9));
    expect(vectors.subtract(vectors.create(), [0.3, 1], [0.1, 2])).toEqual(Float32Array.of(Math.fround(0.3 - 0.1), -1));
  });

  it("turns off only splines when Onshape's spline library has two functions that could be its fit", async () => {
    const changes = onshapeChanges(studio({ twoFits: true }).root);
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([
          {
            sketch: {
              on: { plane: 'top' },
              entities: [
                {
                  spline: [
                    [0, 0],
                    [1, 1],
                  ],
                },
              ],
            },
          },
        ]),
      }),
    ).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('splineFit') } });
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([
          {
            sketch: {
              on: { plane: 'top' },
              entities: [
                { slot: 'l', width: 1 },
                { line: 'l', from: [0, 0], to: [5, 0] },
              ],
            },
          },
        ]),
      }),
    ).toHaveProperty('value');
  });

  it("turns off only splines when Onshape's spline fit cannot be found", async () => {
    const page = studio();
    const changes = onshapeChanges(page.root, ['splineFit']);
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([
          {
            sketch: {
              on: { plane: 'top' },
              entities: [
                {
                  spline: [
                    [0, 0],
                    [1, 1],
                  ],
                },
              ],
            },
          },
        ]),
      }),
    ).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('splineFit') } });
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([
          {
            sketch: {
              on: { plane: 'top' },
              entities: [
                { slot: 'l', width: 1 },
                { line: 'l', from: [0, 0], to: [5, 0] },
              ],
            },
          },
        ]),
      }),
    ).toHaveProperty('value');
  });

  it('commits no new sketch once its tab has left the screen, and draws nothing more into it', async () => {
    const page: ReturnType<typeof studio> = studio({ beforeSend: (name) => name === 'ui.sketch.GBTUiSketchAddSplineCall' && page.switchTab('e9') });
    const step = {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([
        {
          sketch: {
            on: { plane: 'top' },
            entities: [
              {
                spline: [
                  [0, 0],
                  [1, 1],
                ],
              },
              { line: 'l', from: [0, 0], to: [5, 0] },
              { slot: 'l', width: 1 },
            ],
          },
        },
      ]),
    };
    expect(await onshapeChanges(page.root).call('partStudio.change', step)).toMatchObject({ error: { code: 'wrong-place' } });
    expect(page.sent.slice(-3)).toEqual(['ui.GBTUiAddFeatureCall', 'ui.sketch.GBTUiSketchAddSplineCall', 'ui.GBTUiCancel']);
  });

  it('draws a sketch with no text when Onshape has no font list, and turns off only text', async () => {
    const page = studio({ without: ['ui.sketch.GBTUiGetSketchFontsCall'] });
    const changes = onshapeChanges(page.root);
    // As the app does on load: the self-test finds the class missing and turns off only text.
    expect(
      changes
        .selfTest()
        .filter((check) => !check.ok)
        .map((check) => check.piece),
    ).toEqual(['sketchText']);
    const draw = (entities: unknown[]) =>
      changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ sketch: { on: { plane: 'top' }, entities } }]) });
    expect(
      await draw([
        { line: 'l', from: [0, 0], to: [5, 0] },
        { slot: 'l', width: 1 },
      ]),
    ).toHaveProperty('value');
    expect(await draw([{ text: 'cadflow', at: [0, 0], height: 5 }])).toMatchObject({
      error: { code: 'not-available', message: expect.stringContaining('sketchText') },
    });
  });

  it('changes only the tab on screen, and refuses a step given another tab without opening it', async () => {
    const page = twoTabs();
    const changes = onshapeChanges(page.root);
    for (const tab of ['e2', 'Part Studio 2']) {
      expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', tab, plan: plan(block) })).toEqual({
        error: {
          code: 'wrong-place',
          message: `partStudio.change changes only the tab on screen, and ${tab} is not on screen, so nothing was changed. Open it, then send the step.`,
        },
      });
    }
    expect(page.sent).toEqual([]);
    // The tab on screen as the tab given.
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', tab: 'e1', plan: plan(block) })).toHaveProperty('value');
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
    for (const tab of ['a1', 'v1', 'nope']) {
      expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', tab, plan: plan(block) })).toMatchObject({
        error: { code: 'not-found', message: expect.stringContaining(tab) },
      });
    }
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', tab: 7, plan: plan(block) })).toMatchObject({
      error: { code: 'invalid-args' },
    });
  });

  it('undoes only in the tab it is given', async () => {
    const page = twoTabs();
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    const undo = (tab: unknown) => changes.call('onshape.undo', { elementId: 'e1', workspaceId: 'w1', tab });
    for (const tab of ['e2', 'Part Studio 2'])
      expect(await undo(tab)).toMatchObject({ error: { code: 'wrong-place', message: expect.stringContaining('nothing was undone') } });
    expect(await undo('nope')).toMatchObject({ error: { code: 'not-found' } });
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
    expect(await undo('e1')).toHaveProperty('value');
    expect(page.features()).toEqual([]);
  });

  it('says where a step may go before it is sent, for the runtime to refuse it before anyone hears of it', () => {
    const page = twoTabs();
    const changes = onshapeChanges(page.root);
    const aim = (args: object) => changes.call('step.aim', { elementId: 'e1', workspaceId: 'w1', ...args });
    expect(aim({ change: 'partStudio.change' })).toEqual({ value: null });
    expect(aim({ change: 'partStudio.change', tab: 'e1' })).toEqual({ value: null });
    expect(aim({ change: 'partStudio.change', tab: 'e2' })).toEqual({
      error: {
        code: 'wrong-place',
        message: 'partStudio.change changes only the tab on screen, and e2 is not on screen, so nothing was changed. Open it, then send the step.',
      },
    });
    expect(aim({ change: 'assembly.change' })).toEqual({
      error: { code: 'wrong-place', message: 'assembly.change works only in an Assembly, and the tab on screen is not one.' },
    });
    expect(aim({ change: 'partStudio.change', workspaceId: undefined })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(aim({ change: 'onshape.undo' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(page.sent).toEqual([]);
    // Only cadflow's page runtime asks it, and only once Onshape has opened the document, as for the step.
    expect(changes.calls()['step.aim']).toEqual({ own: true, document: true });
  });

  it('names features, folders, parts, inputs and options as Onshape shows them, and refuses a name that none or several have', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const go = (changes_: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(changes_) });
    await go(block);
    // A name is found as the step is planned: what a change in the same step names, a ref names.
    expect(await go([{ rename: 'Extrude 1', name: 'Block' }])).toHaveProperty('value');
    expect(await go([{ suppress: 'Block' }, { folder: { name: 'Base', holds: ['Sketch 1', 'Block'] } }])).toHaveProperty('value');
    expect(page.features()).toEqual(['Base {', 'Sketch 1', 'Block (suppressed)', '}']);
    expect(
      await go([{ unsuppress: 'Block' }, { edit: 'Block', parameters: { endBound: 'Through all', depth: '5 mm' } }, { rename: 'Base', name: 'Start' }]),
    ).toHaveProperty('value');
    expect(await go([{ move: 'Block', after: 'Start' }, { unpack: 'Start' }])).toHaveProperty('value');
    expect(page.features()).toEqual(['Sketch 1', 'Block']);
    expect(page.now()[1]!.parameters.find((p) => p.parameterId === 'endBound')!.value).toBe('THROUGH_ALL');
    expect(await go([{ part: 'Part 1', name: 'Bracket' }])).toHaveProperty('value');
    expect(await go([{ part: 'Bracket', color: '#ff0000' }])).toHaveProperty('value');
    expect(page.partsNow()).toMatchObject([{ name: 'Bracket', color: [255, 0, 0] }]);
    expect(await go([{ addInput: { name: 'Size', options: ['Small', 'Large'] } }])).toHaveProperty('value');
    expect(
      await go([{ addOption: 'Size', name: 'Extra large' }, { configuration: { Size: 'Extra large' } }, { renameInput: 'Size', name: 'Length' }]),
    ).toHaveProperty('value');
    expect(page.configuration().inputs).toEqual(['Length: Small*, Large, Extra large']);
    expect(Object.values(page.configuration().current)).toEqual(['Extra_large']);
    page.sent.length = 0;
    expect(await go([{ rename: 'Sketch 1', name: 'Block' }])).toHaveProperty('value');
    expect(await go([{ suppress: 'Block' }])).toEqual({
      error: {
        code: 'not-found',
        message: expect.stringMatching(/^This Part Studio has 2 features and folders named Block: give its id, one of .+, .+, or rename one\.$/),
      },
    });
    expect(await go([{ delete: 'Nope' }])).toEqual({
      error: { code: 'not-found', message: 'This Part Studio has no feature or folder named Nope. Its features and folders are Block, Block.' },
    });
    expect(await go([{ part: 'Part 1', name: 'Again' }])).toEqual({
      error: { code: 'not-found', message: 'This Part Studio has no part named Part 1. Its parts are Bracket.' },
    });
    expect(page.sent.filter((name) => name !== 'ui.GBTUiRenameFeature' && !name.includes('Subscription'))).toEqual([]);
  });

  it('refuses the tab on screen as the tab given when it is the wrong kind', async () => {
    const page = twoTabs({ elementType: 1 });
    page.switchTab('a1');
    expect(
      await onshapeChanges(page.root).call('partStudio.change', { elementId: 'a1', workspaceId: 'w1', by: 'Acme', tab: 'a1', plan: plan(block) }),
    ).toMatchObject({ error: { code: 'not-found' } });
    expect(page.sent).toEqual([]);
  });

  it('sends nothing when another workspace opened in the tab after the step was asked for, though its tab has the same id', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w-other', by: 'Acme', plan: plan(block) })).toMatchObject({
      error: { code: 'wrong-place' },
    });
    expect(await changes.call('partStudio.change', { elementId: 'e1', by: 'Acme', plan: plan(block) })).toMatchObject({
      error: { code: 'wrong-place', message: expect.stringContaining('none was open') },
    });
    expect(page.sent).toEqual([]);
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) })).toHaveProperty('value');
  });

  it("inserts a part from another Part Studio of this document and from a version of another document, as Onshape's Derived feature, as one step that one undo takes back", async () => {
    const page = studio({ otherStudio: true });
    const changes = onshapeChanges(page.root);
    const from = { documentId: elsewhere.documentId, versionId: elsewhere.versionId, elementId: elsewhere.studio };
    const answer = (await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([
        { insert: { from: 'Part Studio 2', part: 'Bracket', ref: 'bracket' } },
        // With no configuration, in its default one.
        { insert: { from, part: 'Bolt', name: 'Bolt' } },
        // Named or not, the only part it offers.
        { insert: { from, configuration: { List_bolt: 'M3' }, name: 'Bolt M3' } },
      ]),
    })) as { value: { added: string[]; refs: Record<string, string> } };
    expect(answer.value.added).toHaveLength(3);
    expect(answer.value.refs).toEqual({ bracket: answer.value.added[0] });
    expect(page.features()).toEqual(['Derived 1', 'Bolt', 'Bolt M3']);
    page.undo();
    await settle();
    expect(page.features()).toEqual([]);
  });

  it('refuses an insert in a configuration from a version whose inputs it cannot read, and sends nothing', async () => {
    const from = { documentId: elsewhere.documentId, versionId: elsewhere.versionId, elementId: elsewhere.studio };
    const step = { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ insert: { from, part: 'Bolt', configuration: { List_bolt: 'M3' } } }]) };
    const refused = studio({ otherStudio: true, versionsUnreadable: true });
    expect(await onshapeChanges(refused.root).call('partStudio.change', step)).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('Onshape offers nothing to insert from that tab') },
    });
    expect(refused.sent).toEqual([]);
    const silent = studio({ otherStudio: true, versionsUnreadable: 'silent' });
    expect(await onshapeChanges(silent.root).call('partStudio.change', step)).toMatchObject({ error: { code: 'failed' } });
    expect(silent.sent).toEqual([]);
  });

  it('refuses an insert into a Part Studio that Onshape offers nothing for, before anything is sent', async () => {
    const page = studio({ otherStudio: true });
    const changes = onshapeChanges(page.root);
    const from = { documentId: elsewhere.documentId, versionId: elsewhere.versionId, elementId: elsewhere.studio };
    const refused = (insert: Record<string, unknown>) =>
      changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ insert }]) });
    expect(await refused({ from: 'Part Studio 1', part: 'Part 1' })).toEqual({
      error: { code: 'invalid-args', message: 'A Part Studio cannot be inserted into itself.' },
    });
    expect(await refused({ from: 'Variable Studio 1', part: 'Part 1' })).toEqual({
      error: { code: 'not-found', message: 'This document has no Part Studio named Variable Studio 1. Its Part Studios are Part Studio 1, Part Studio 2.' },
    });
    expect(await refused({ from: { ...from, versionId: 'aaaaaaaaaaaaaaaaaaaaaaaa' }, part: 'Bolt', configuration: { List_bolt: 'M3' } })).toEqual({
      error: {
        code: 'invalid-args',
        message: 'Onshape offers nothing to insert from that tab: check the ids of the document, its version and the tab, and that you can open the document.',
      },
    });
    expect(await refused({ from: { ...from, elementId: elsewhere.assembly }, part: 'Bolt' })).toEqual({
      error: { code: 'invalid-args', message: 'That tab is an Assembly, and a Part Studio inserts only parts.' },
    });
    expect(page.sent.filter((name) => name !== 'ui.document.GBTUiQueryInsertablesForConfiguration')).toEqual([]);
  });

  it('fails in time when Onshape never answers what a tab offers, rather than blame the ids', async () => {
    const page = studio({ silent: 'ui.document.GBTUiQueryInsertablesForConfiguration' });
    const from = { documentId: elsewhere.documentId, versionId: elsewhere.versionId, elementId: elsewhere.studio };
    const answer = onshapeChanges(page.root).call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ insert: { from, part: 'Bolt', configuration: { List_bolt: 'M3' } } }]),
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('did not answer in time') } });
  });

  it('adds a configuration input with its options, adds one more, and shows one, as one step that one undo takes back', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const answer = (await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([
        { addInput: { name: 'Size', options: ['Small', 'Extra large'], ref: 'size' } },
        { addOption: 'size', name: 'Huge' },
        { configuration: { size: 'Extra large' } },
      ]),
    })) as { value: { added: string[]; refs: Record<string, string> } };
    expect(answer.value.added).toEqual([]);
    expect(answer.value.refs.size).toMatch(/^List_[A-Za-z0-9]{14}$/);
    // Onshape's panel makes an input with one option, Default; the asked options replace it.
    expect(page.configuration()).toEqual({ inputs: ['Size: Small*, Extra large, Huge'], current: { [answer.value.refs.size!]: 'Extra_large' } });
    expect(page.lists.undoStrings).toEqual([
      'Change current configuration (Acme)',
      'Add configuration',
      'Add configuration',
      'Delete configuration(s)',
      'Add configuration',
      'Add configuration parameter : Size (Acme)',
    ]);
    page.undo();
    await settle();
    expect(page.configuration()).toEqual({ inputs: [], current: {} });
  });

  it('makes each configuration change wait until the configuration shows the one before it', async () => {
    const page = studio({ configLag: 200 });
    const changes = onshapeChanges(page.root);
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ addInput: { name: 'Size', options: ['Small', 'Large'], ref: 'size' } }, { configuration: { size: 'Large' } }]),
    });
    expect(answer).toHaveProperty('value');
    expect(Object.values(page.configuration().current)).toEqual(['Large']);
  });

  it('keeps the options of a new input in the order asked, with the first the default, wherever Default is', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ addInput: { name: 'Size', options: ['Small', 'Default', 'Large'] } }]),
    });
    expect(page.configuration().inputs).toEqual(['Size: Small*, Default, Large']);
  });

  it('refuses before sending anything an input named as a feature, an option the input lacks, and an option of an input that is not a list', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    expect(await run([{ addInput: { name: 'Size', options: ['A'], ref: 's' } }, { delete: 's' }])).toMatchObject({
      error: { code: 'invalid-args', message: 's is a configuration input, not a feature.' },
    });
    expect(
      await run([
        { addInput: { name: 'Size', options: ['A'], ref: 's' } },
        { add: { type: 'linearPattern', parameters: { instanceFunction: [{ feature: 's' }] } } },
      ]),
    ).toMatchObject({ error: { code: 'invalid-args' } });
    const made = (await run([{ addInput: { name: 'Size', options: ['A', 'B'], ref: 's' } }])) as { value: { refs: Record<string, string> } };
    page.sent.length = 0;
    expect(await run([...block, { configuration: { [made.value.refs.s!]: 'Nope' } }])).toMatchObject({
      error: { code: 'not-found', message: expect.stringContaining('has no option named Nope') },
    });
    page.addCheckbox('Hollow');
    expect(await run([{ addOption: 'Box_hollow', name: 'Yes' }])).toMatchObject({
      error: { code: 'invalid-args', message: 'Hollow is not a list input, so it has no options.' },
    });
    expect(page.sent).toEqual([]);
  });

  it('adds an option to an input that is there and shows it in the same step, and checks each input of a configuration before sending', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const made = (await run([{ addInput: { name: 'Size', options: ['Small', 'Large'], ref: 's' } }])) as { value: { refs: Record<string, string> } };
    const size = made.value.refs.s!;
    expect(await run([{ addOption: size, name: 'Huge' }, { configuration: { [size]: 'Huge' } }])).toHaveProperty('value');
    expect(page.configuration().current).toEqual({ [size]: 'Huge' });
    // By its name, as the panel shows it.
    expect(await run([{ configuration: { Size: 'Large' } }])).toHaveProperty('value');
    expect(page.configuration().current).toEqual({ [size]: 'Large' });
    // By a name an earlier change in the step gives it, which Onshape does not show yet.
    expect(await run([{ renameInput: size, name: 'Width' }, { configuration: { Width: 'Small' } }])).toHaveProperty('value');
    expect(page.configuration().current).toEqual({ [size]: 'Small' });
    expect(await run([{ renameInput: size, name: 'Size' }])).toHaveProperty('value');
    expect(await run([{ configuration: { [size]: 'Large', Size: 'Small' } }])).toMatchObject({
      error: { code: 'invalid-args', message: 'Size is given twice, by its id and its name.' },
    });
    expect(await run([{ addInput: { name: 'Hollow', type: 'checkbox' } }])).toHaveProperty('value');
    expect(
      await run([
        { renameInput: 'Hollow', name: 'Flag' },
        { addOption: 'Flag', name: 'Big' },
      ]),
    ).toMatchObject({ error: { code: 'invalid-args', message: 'Flag is not a list input, so it has no options.' } });
    page.sent.length = 0;
    expect(await run([{ addInput: { name: 'Finish', options: ['Matte'], ref: 'f' } }, { configuration: { f: 'Matte', [size]: 'Nope' } }])).toMatchObject({
      error: { code: 'not-found', message: expect.stringContaining('Size has no option named Nope') },
    });
    expect(page.sent).toEqual([]);
  });

  it('refuses a misspelled plane as a value of the wrong kind before sending anything', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ add: { type: 'extrude', parameters: { entities: [{ plane: 'side' }] } } }]),
      }),
    ).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('a list of geometry') },
    });
    expect(page.sent).toEqual([]);
  });

  it('uses a Variable Studio of the document by its name as one change, sending nothing when it is used already', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    expect(await run([{ useVariableStudio: 'Variable Studio 1' }])).toHaveProperty('value');
    expect(page.lists.undoStrings).toEqual(['Insert Variable Studio 1 (Acme)']);
    page.sent.length = 0;
    expect(await run([{ useVariableStudio: 'v1' }])).toHaveProperty('value');
    expect(page.sent.filter((name) => name.includes('Reference'))).toEqual([]);
    // Whether it is used is asked afresh, as the pane does when it opens.
    expect(page.sent.filter((name) => name.includes('SubscriptionCall'))).toHaveLength(1);
    expect(await run([{ useVariableStudio: 'Variable Studio 9' }])).toMatchObject({
      error: { code: 'not-found', message: 'This document has no Variable Studio named Variable Studio 9. Its Variable Studios are Variable Studio 1.' },
    });
  });

  it('refuses a studio by id whose name another studio shares, since their tables are told apart only by name', async () => {
    const page = studio({ twin: true });
    const changes = onshapeChanges(page.root);
    expect(
      await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ useVariableStudio: 'v1' }]) }),
    ).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('rename one') } });
    expect(page.sent.filter((name) => name.includes('Reference'))).toEqual([]);
  });

  it("takes a studio's id before another studio's name, and refuses a name shared since the step was asked for", async () => {
    let page = studio({ second: 'v1' });
    let changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    expect(await run([{ useVariableStudio: 'v1' }])).toHaveProperty('value');
    expect(page.lists.undoStrings).toEqual(['Insert Variable Studio 1 (Acme)']);
    // The person renames another studio to this one's name while its tables are read.
    page = studio({ second: 'Variable Studio 2', beforeSend: (name) => name.endsWith('SubscriptionCall') && (page.studios[0]!.name = 'Variable Studio 1') });
    changes = onshapeChanges(page.root);
    expect(await run([{ useVariableStudio: 'v1' }])).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('rename one') } });
    expect(page.sent.filter((name) => name.includes('Reference'))).toEqual([]);
  });

  it("does not take the Part Studio's own table, titled with a name a studio may share, for the studio", async () => {
    const page = studio({ ownTitle: 'Variable Studio 1' });
    const changes = onshapeChanges(page.root);
    expect(
      await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ useVariableStudio: 'v1' }]) }),
    ).toHaveProperty('value');
    expect(page.sent.filter((name) => name.includes('Reference'))).toHaveLength(1);
  });

  it('renames and deletes an input, and shows an option by its name or id, sending nothing for what already is so', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const made = (await run([{ addInput: { name: 'Size', options: ['Default', 'Large'], ref: 'size' } }])) as { value: { refs: Record<string, string> } };
    const id = made.value.refs.size!;
    // An input whose first option is Default keeps Onshape's own.
    expect(page.configuration().inputs).toEqual(['Size: Default*, Large']);
    page.sent.length = 0;
    expect(await run([{ configuration: { [id]: 'Default' } }])).toMatchObject({ value: {} });
    expect(page.sent).toEqual([]);
    await run([{ renameInput: id, name: 'Length' }, { configuration: { [id]: 'Large' } }]);
    expect(page.configuration()).toEqual({ inputs: ['Length: Default*, Large'], current: { [id]: 'Large' } });
    expect(await run([{ configuration: { [id]: 'Huge' } }])).toMatchObject({
      error: { code: 'not-found', message: 'Length has no option named Huge. Its options are Default, Large.' },
    });
    expect(await run([{ deleteInput: 'List_none' }])).toMatchObject({ error: { code: 'not-found' } });
    await run([{ deleteInput: id }]);
    expect(page.configuration().inputs).toEqual([]);
    expect(page.lists.undoStrings.slice(0, 3)).toEqual(['Delete configuration input', 'Change current configuration (Acme)', 'Rename configuration input']);
  });

  it('sets a feature list, a lookup table and an array, each with its own kind of value', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const answer = (await run([
      ...block,
      { add: { type: 'linearPattern', ref: 'pattern', parameters: { instanceFunction: [{ feature: 'block' }] } } },
      { add: { type: 'hole', ref: 'hole', parameters: { ansiHoleTableEx: { holeType: 'Tapped', size: '#8' } } } },
      {
        add: {
          type: 'fillet',
          ref: 'fillet',
          parameters: { pointOnEdgeSettings: [{ edge: [{ id: 'JHl' }], pointOnEdgeRadius: '2 mm' }, { edge: [{ id: 'JHp' }] }] },
        },
      },
    ])) as { value: { refs: Record<string, string> } };
    const { refs } = answer.value;
    const parameter = (feature: string, id: string) =>
      page
        .now()
        .find((f) => f.featureId === refs[feature])!
        .parameters.find((p) => p.parameterId === id)!;
    expect(parameter('pattern', 'instanceFunction').featureIds).toEqual([refs.block]);
    expect(parameter('hole', 'ansiHoleTableEx').value).toEqual({ holeType: 'Tapped', size: '#8' });
    const items = parameter('fillet', 'pointOnEdgeSettings').items as { parameters: Fields[] }[];
    expect(
      items.map((item) => item.parameters.map((p) => [p.parameterId, (p.queries as Fields[] | undefined)?.map((q) => q.deterministicIds) ?? p.expression])),
    ).toEqual([
      [
        ['edge', [['JHl']]],
        ['pointOnEdgeRadius', '2 mm'],
      ],
      [
        ['edge', [['JHp']]],
        ['pointOnEdgeRadius', '0.1 in'],
      ],
    ]);
    // An edit of a feature list is told apart from the list as it is.
    page.sent.length = 0;
    await run([{ edit: refs.pattern, parameters: { instanceFunction: [{ feature: refs.sketch }] } }]);
    expect(page.sent).toEqual(['ui.GBTUiQuickEditFeature']);
    expect(parameter('pattern', 'instanceFunction').featureIds).toEqual([refs.sketch]);
  });

  it('refuses a value of the wrong kind for a feature list, a lookup table, an array or geometry', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    expect(await run([{ add: { type: 'linearPattern', parameters: { instanceFunction: [{ id: 'JHl' }] } } }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('a list of features') },
    });
    expect(await run([{ add: { type: 'extrude', parameters: { entities: [{ feature: 'F1' }] } } }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('a list of geometry') },
    });
    expect(await run([{ add: { type: 'hole', parameters: { ansiHoleTableEx: '#8' } } }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('its choices by name') },
    });
    expect(await run([{ add: { type: 'fillet', parameters: { pointOnEdgeSettings: [{ radius: '2 mm' }] } } }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('has no parameter radius') },
    });
    expect(await run([{ add: { type: 'linearPattern', parameters: { instanceFunction: [{ feature: 'nothing' }] } } }])).toMatchObject({
      error: { code: 'not-found' },
    });
    expect(page.sent).toEqual([]);
  });

  it('adds a custom feature from the Feature Studio it names, and edits it as one of that studio', async () => {
    const page = studio({ featureStudios: true });
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const added = (await run([
      { add: { type: 'gear', from: 'Gears', ref: 'pinion', parameters: { teeth: '12' } } },
      { edit: 'pinion', parameters: { teeth: '14' } },
      { add: { type: 'gear', from: shafts, ref: 'spline' } },
      { add: { type: 'assignVariable', from: 'Gears', ref: 'custom', parameters: { lengthValue: '2 in' } } },
    ])) as { value: { refs: Record<string, string> } };
    expect(added).toMatchObject({ value: { refs: { pinion: expect.any(String) } } });
    const at = (ref: string) => page.now().find((f) => f.featureId === added.value.refs[ref])!;
    const valueOf = (ref: string, id: string) => (at(ref).parameters as Fields[]).find((p) => p.parameterId === id)?.expression;
    expect([at('pinion').namespace, valueOf('pinion', 'teeth')]).toEqual([`e${gears}::m1111`, '14']);
    expect(at('spline').namespace).toBe(`e${shafts}::m2222`);
    // A custom feature of the same type as Onshape's Variable feature is no Variable feature.
    expect(await run([{ edit: added.value.refs.custom, parameters: { lengthValue: '3 in' } }])).toHaveProperty('value');
    expect(valueOf('custom', 'lengthValue')).toBe('3 in');
  });

  it('refuses a custom feature it cannot tell which studio gives, before sending anything', async () => {
    const page = studio({ featureStudios: true });
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const refused = async (add: object, code: string, says: string) =>
      expect(await run([{ add }])).toMatchObject({ error: { code, message: expect.stringContaining(says) } });
    await refused({ type: 'rackAndPinion' }, 'invalid-args', 'Onshape has no feature of its own of type rackAndPinion.');
    await refused({ type: 'gear' }, 'invalid-args', 'give from, the Feature Studio it is from, Gears or Shafts.');
    await refused({ type: 'hexShaft', from: 'Shafts' }, 'not-found', 'It offers gear from there.');
    await refused({ type: 'hexShaft', from: 'Bolts' }, 'not-found', 'It offers none from there');
    expect(page.sent).toEqual([]);
  });

  it('refuses a parameter a feature was made before its type had, rather than leave it as it was', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const { value } = (await run(block)) as { value: { refs: Record<string, string> } };
    const made = page.now().find((f) => f.featureId === value.refs.block)!;
    made.parameters.splice(
      made.parameters.findIndex((p) => p.parameterId === 'depth'),
      1,
    );
    page.sent.length = 0;
    expect(await run([{ edit: value.refs.block, parameters: { depth: '5 mm' } }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('was made before its type had the parameter depth') },
    });
    expect(page.sent).toEqual([]);
  });

  it('gives a new feature the name the package chose, in the same step', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([block[0], { add: { ...block[1]!.add, name: 'Block' } }]),
    });
    expect(page.features()).toEqual(['Sketch 1', 'Block']);
    expect(page.lists.undoStrings).toEqual(['Rename : Block (Acme)', 'Insert feature : Extrude (Acme)', 'Insert feature : Sketch (Acme)']);
    page.undo();
    await settle();
    expect(page.features()).toEqual([]);
  });

  it("undoes a whole step and redoes it with Onshape's own undo and redo, as Ctrl+Z and Ctrl+Y do", async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    expect(await changes.call('onshape.undo', { elementId: 'e1', workspaceId: 'w1' })).toEqual({
      value: { entries: ['Insert feature : Extrude (Acme)', 'Insert feature : Sketch (Acme)'] },
    });
    expect(page.features()).toEqual([]);
    expect(page.lists.redoStrings).toEqual(['Insert feature : Sketch (Acme)', 'Insert feature : Extrude (Acme)']);
    expect(await changes.call('onshape.redo', { elementId: 'e1', workspaceId: 'w1' })).toEqual({
      value: { entries: ['Insert feature : Extrude (Acme)', 'Insert feature : Sketch (Acme)'] },
    });
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
    expect(page.sent.filter((name) => name === 'ui.GBTUiUndo' || name === 'ui.GBTUiRedo')).toEqual(['ui.GBTUiUndo', 'ui.GBTUiRedo']);
  });

  it('undoes one entry that is not a step with the message Ctrl+Z sends', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    page.personEdits('Rename : Mine');
    const controller = (
      page.root as {
        btTs: {
          ui: {
            controller: { documentcontroller: { Controller: { getOpenDocumentController(): { sendUndoRedo(message: object, feedback: string): void } } } };
          };
        };
      }
    ).btTs.ui.controller.documentcontroller.Controller.getOpenDocumentController();
    const send = controller.sendUndoRedo;
    const sends: unknown[] = [];
    controller.sendUndoRedo = (message, feedback) => {
      sends.push([{ ...message }, feedback]);
      send(message, feedback);
    };
    expect(await changes.call('onshape.undo', { elementId: 'e1', workspaceId: 'w1' })).toEqual({ value: { entries: ['Rename : Mine'] } });
    expect(sends).toEqual([[expect.objectContaining({ undoSteps: 1, editDescription: 'Undo : 1 step' }), 'Undoing change']]);
    expect(page.lists.undoStrings).toEqual(['Insert feature : Extrude (Acme)', 'Insert feature : Sketch (Acme)']);
  });

  it('refuses an undo or redo with nothing to take back or put back, and sends nothing', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    expect(await changes.call('onshape.undo', { elementId: 'e1', workspaceId: 'w1' })).toEqual({
      error: { code: 'rejected', message: 'There is nothing to undo in this Part Studio.' },
    });
    expect(await changes.call('onshape.redo', { elementId: 'e1', workspaceId: 'w1' })).toEqual({
      error: { code: 'rejected', message: 'There is nothing to redo in this Part Studio.' },
    });
    expect(page.sent).toEqual([]);
  });

  it("sets the configuration a Derived feature takes its Part Studio's parts in, by its inputs' ids and options", async () => {
    const page = studio({ derived: true });
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const entry = () => (page.now()[0]!.parameters[0]!.configuration as Fields[])[0]!;
    expect(await run([{ edit: 'FD', parameters: { partStudio: { List_src: 'Large' } } }])).toHaveProperty('value');
    // As its dialog sends it: Onshape's copy of the reference in the feature list has lost which parts
    // it takes, so only the input's own node is sent, in the feature's open edit.
    expect(page.sent).toEqual(['ui.GBTUiBeginEdit', 'ui.GBTUiSpecifyFeature', 'ui.GBTUiCommit']);
    expect(entry()).toMatchObject({ parameterId: 'List_src', value: 'Large', enumName: 'List_src_conf', namespace: 'eaaaaaaaaaaaaaaaaaaaaaaaa::mM1' });
    expect(page.lists.undoStrings).toEqual(['Edit : Derived 1 (Acme)']);
    // What it holds already sends nothing.
    page.sent.length = 0;
    expect(await run([{ edit: 'FD', parameters: { partStudio: { List_src: 'Large' } } }])).toHaveProperty('value');
    expect(page.sent).toEqual([]);
    expect(await run([{ edit: 'FD', parameters: { partStudio: { List_other: 'Large' } } }])).toMatchObject({
      error: {
        code: 'not-found',
        message: "importDerived's partStudio has no configuration input named List_other. Its configuration inputs are Size, Width, Hollow, Mark.",
      },
    });
    // By the other Part Studio's names for its inputs and options, read as the Insert dialog reads them.
    expect(await run([{ edit: 'FD', parameters: { partStudio: { Size: 'Small' } } }])).toHaveProperty('value');
    // The feature by its name too.
    expect(await run([{ edit: 'Derived 1', parameters: { partStudio: { Size: 'Large' } } }])).toHaveProperty('value');
    expect(entry()).toMatchObject({ value: 'Large' });
    expect(await run([{ edit: 'Derived 1', parameters: { partStudio: { Size: 'Small' } } }])).toHaveProperty('value');
    expect(entry()).toMatchObject({ value: 'Small' });
    expect(await run([{ edit: 'FD', parameters: { partStudio: { List_src: 'Large' } } }])).toHaveProperty('value');
    expect(await run([{ edit: 'FD', parameters: { partStudio: 'Large' } }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining("by its inputs' ids") },
    });
    // An option the input does not have, or a number out of its range, is refused before anything is sent.
    page.sent.length = 0;
    expect(await run([{ edit: 'FD', parameters: { partStudio: { List_src: 'Huge' } } }])).toMatchObject({
      error: { code: 'not-found', message: 'Size has no option named Huge. Its options are Small, Large.' },
    });
    expect(await run([{ edit: 'FD', parameters: { partStudio: { Width: '500 mm' } } }])).toMatchObject({
      error: { code: 'invalid-args', message: 'Width takes 5 mm to 100 mm, and 500 mm is not between them.' },
    });
    expect(page.sent).toEqual([]);
    expect(entry()).toMatchObject({ value: 'Large' });
    // A new Derived feature's reference points at no Part Studio yet.
    expect(await run([{ add: { type: 'importDerived', parameters: { partStudio: { List_src: 'Large' } } } }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('points at no Part Studio') },
    });
  });

  it('takes a variable the same step adds as the value of an input of a Derived feature or an insert, and refuses it before then or out of range', async () => {
    const page = studio({ derived: true, otherStudio: true });
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const entries = (at: number) =>
      (page.now()[at]!.parameters.find((p) => p.parameterId === 'partStudio')!.configuration as Fields[]).map((c) => c.expression);
    const edit = { edit: 'FD', parameters: { partStudio: { Width: '#w' } } };
    const from = { documentId: elsewhere.documentId, versionId: elsewhere.versionId, elementId: elsewhere.studio };
    const insert = { insert: { from, configuration: { List_bolt: 'M3', Reach: '#w' }, name: 'Bolt' } };
    for (const change of [edit, insert])
      expect(await run([change])).toMatchObject({
        error: { code: 'invalid-args', message: expect.stringContaining('cannot be #w. Onshape says: Syntax error') },
      });
    expect(page.sent).not.toContain('ui.GBTUiCommit');
    // Refused a moment ago, it is asked about again.
    expect(await run([variable('w', '30 mm'), edit, insert])).toHaveProperty('value');
    expect(entries(0)).toContain('#w');
    expect(entries(2)).toContain('#w');
    page.undo();
    await settle();
    expect(page.features()).toEqual(['Derived 1']);
    for (const change of [edit, insert])
      expect(await run([variable('w', '300 mm'), change])).toMatchObject({
        error: { code: 'invalid-args', message: expect.stringContaining('takes 5 mm to 100 mm') },
      });
    await settle();
    expect(page.features()).toEqual(['Derived 1']);
  });

  it('commits no reference edit once its tab has left the screen, and refuses a source number without its range', async () => {
    const page: ReturnType<typeof studio> = studio({ derived: true, beforeSend: (name) => name === 'ui.GBTUiBeginEdit' && page.switchTab('e9') });
    const step = { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ edit: 'FD', parameters: { partStudio: { List_src: 'Large' } } }]) };
    expect(await onshapeChanges(page.root).call('partStudio.change', step)).toMatchObject({ error: { code: 'wrong-place' } });
    expect(page.sent).not.toContain('ui.GBTUiCommit');
    expect(page.sent).toContain('ui.GBTUiCancel');
    const noMax = studio({ derived: true, widthNoMax: true });
    const run = (step: unknown[]) => onshapeChanges(noMax.root).call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    expect(await run([{ edit: 'FD', parameters: { partStudio: { Size: 'Large' } } }])).toMatchObject({
      error: { code: 'not-available', message: expect.stringContaining('Onshape gave Width without its range') },
    });
    expect(noMax.sent).toEqual([]);
  });

  it("leaves a reference's input that is not given as it is, whatever its id", async () => {
    const page = studio({ derived: true, constructorInput: true });
    const changes = onshapeChanges(page.root);
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ edit: 'FD', parameters: { partStudio: { Width: '30 mm' } } }]),
      }),
    ).toHaveProperty('value');
    expect((page.now()[0]!.parameters[0]!.configuration as Fields[]).find((c) => c.parameterId === 'constructor')).toMatchObject({ value: 'C' });
  });

  it('checks a number before anything is sent: as given, against an input the step adds, and never takes a small change for none', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    expect(await run([{ addInput: { name: 'Count', type: 'integer', default: 1, min: 1, max: 10 } }, { configuration: { Count: 1.5 } }])).toMatchObject({
      error: { code: 'invalid-args', message: 'Count takes a whole number, and 1.5 is not one.' },
    });
    expect(page.sent).toEqual([]);
    expect(
      await run([
        { addInput: { name: 'Count', type: 'integer', default: 1, min: 1, max: 10 } },
        { addInput: { name: 'Ratio', type: 'real', default: 0, min: 0, max: 1 } },
        { addInput: { name: 'Gap', type: 'length', default: 20, min: 5, max: 100 } },
      ]),
    ).toHaveProperty('value');
    // An expression, as Onshape works it out.
    expect(await run([{ configuration: { Gap: 'max(10 mm, 30 mm)' } }])).toHaveProperty('value');
    expect(await run([{ configuration: { Gap: '60 mm + 60 mm' } }])).toMatchObject({
      error: { code: 'invalid-args', message: 'Gap takes 5 mm to 100 mm, and 60 mm + 60 mm is not between them.' },
    });
    expect(await run([{ configuration: { Gap: '1 1/2 in' } }])).toMatchObject({
      error: { code: 'invalid-args', message: 'Gap cannot be 1 1/2 in. Onshape says: Syntax error in expression.' },
    });
    expect(await run([{ configuration: { Count: 1e-7 } }])).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('takes') } });
    expect(await run([{ configuration: { Count: 1e21 } }])).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('takes') } });
    expect(await run([{ configuration: { Count: '1e+2' } }])).toMatchObject({
      error: { code: 'invalid-args', message: 'Count takes 1 to 10, and 1e+2 is not between them.' },
    });
    expect(await run([{ configuration: { Ratio: '5e-1' } }])).toHaveProperty('value');
    expect(await run([{ configuration: { Ratio: -0.0000000005 } }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('Ratio takes') },
    });
    expect(await run([{ configuration: { Ratio: '-0.0000000005' } }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('Ratio takes') },
    });
    page.sent.length = 0;
    expect(await run([{ configuration: { Ratio: '0.0000000005' } }])).toHaveProperty('value');
    expect(page.sent).toContain('ui.configuration.GBTUiChangeCurrentConfiguration');
  });

  it("closes a reference's edit that Onshape may have opened without answering, and not one it refused to open", async () => {
    const step = { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ edit: 'FD', parameters: { partStudio: { List_src: 'Large' } } }]) };
    const unanswered = studio({ derived: true, unanswered: 'ui.GBTUiBeginEdit' });
    expect(await onshapeChanges(unanswered.root).call('partStudio.change', step)).toHaveProperty('error');
    expect(unanswered.sent).toContain('ui.GBTUiCancel');
    expect(unanswered.editOpen()).toBe(false);
    // The edit it opened is closed, so the same edit again commits once.
    expect(unanswered.lists.undoStrings).toEqual([]);
    expect(await onshapeChanges(unanswered.root).call('partStudio.change', step)).toHaveProperty('value');
    expect(unanswered.lists.undoStrings).toEqual(['Edit : Derived 1 (Acme)']);
    const refused = studio({
      derived: true,
      beforeSend: (name) => {
        if (name === 'ui.GBTUiBeginEdit') throw new Error('Onshape refused it.');
      },
    });
    expect(await onshapeChanges(refused.root).call('partStudio.change', step)).toMatchObject({ error: { code: 'rejected' } });
    expect(refused.sent).not.toContain('ui.GBTUiCancel');
  });

  it('refuses to set a reference to a Part Studio it cannot read, by ids or names, and sends nothing', async () => {
    const step = (parameters: unknown) => ({
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ edit: 'FD', parameters: { partStudio: parameters } }]),
    });
    const unread = studio({ derived: true, derivedFrom: `d${elsewhere.documentId}::v${'9'.repeat(24)}::e${elsewhere.studio}::mM1` });
    const refused = {
      error: {
        code: 'invalid-args',
        message: "cadflow cannot read the inputs of the Part Studio importDerived's partStudio points at, so it cannot set them.",
      },
    };
    expect(await onshapeChanges(unread.root).call('partStudio.change', step({ List_src: 'Large' }))).toEqual(refused);
    expect(await onshapeChanges(unread.root).call('partStudio.change', step({ Size: 'Small' }))).toEqual(refused);
    expect(unread.sent).toEqual([]);
    // A reference whose source cadflow cannot make out is the same.
    const odd = studio({ derived: true, derivedFrom: 'something else' });
    expect(await onshapeChanges(odd.root).call('partStudio.change', step({ List_src: 'Large' }))).toEqual(refused);
    expect(odd.sent).toEqual([]);
  });

  it('sets a length, a checkbox and text a Derived feature takes, each as its kind takes it, and refuses a value of the wrong kind', async () => {
    const page = studio({ derived: true });
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const entries = () => (page.now()[0]!.parameters[0]!.configuration as Fields[]).map((c) => [c.parameterId, c.expression ?? c.value]);
    expect(await run([{ edit: 'FD', parameters: { partStudio: { Width: '1.5 in', Hollow: true, Mark: 'B' } } }])).toHaveProperty('value');
    expect(entries()).toEqual([
      ['List_src', 'Small'],
      ['Width', '1.5 in'],
      ['Hollow', true],
      ['Mark', 'B'],
    ]);
    // A number is in the input's own units, and a change of a quantity alone is sent.
    page.sent.length = 0;
    expect(await run([{ edit: 'FD', parameters: { partStudio: { Width: 30 } } }])).toHaveProperty('value');
    expect(page.sent).toEqual(['ui.GBTUiBeginEdit', 'ui.GBTUiSpecifyFeature', 'ui.GBTUiCommit']);
    expect(entries()[1]).toEqual(['Width', '30 mm']);
    page.sent.length = 0;
    const refused = async (value: unknown) =>
      ((await run([{ edit: 'FD', parameters: { partStudio: value } }])) as { error: { message: string } }).error.message;
    expect(await refused({ Hollow: 'yes' })).toBe('Hollow is a checkbox input: give it true or false.');
    expect(await refused({ Mark: 3 })).toBe('Mark is a text input: give it text.');
    expect(await refused({ Width: false })).toBe("Width is a number input: give it an expression with its units, such as '20 mm', or a number in millimeter.");
    expect(await refused({ List_src: true })).toBe('Size has no option named true. Its options are Small, Large.');
    expect(page.sent).toEqual([]);
  });

  it("passes a configuration input through to a Derived feature's input of the same name, and an option set later takes it off", async () => {
    const page = studio({ derived: true });
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const entry = () => (page.now()[0]!.parameters[0]!.configuration as Fields[])[0]!;
    const answer = (await run([{ addInput: { name: 'Size', options: ['Small', 'Large'], ref: 'size' } }, { passThrough: 'size', to: 'FD' }])) as {
      value: { refs: Record<string, string> };
    };
    const size = answer.value.refs.size!;
    expect((entry() as { getMessageName(): string }).getMessageName()).toBe('bsedit.GBTMParameterConfigured');
    expect(entry()).toMatchObject({ parameterId: 'List_src', configurationParameterId: size });
    expect(page.lists.undoStrings[0]).toBe('Input propagation: configured multiple feature parameters');
    // Passed through already, it sends nothing.
    page.sent.length = 0;
    expect(await run([{ passThrough: size, to: 'FD' }])).toHaveProperty('value');
    expect(page.sent).toEqual([]);
    // One step's undo takes it all back.
    page.undo();
    await settle();
    expect(page.configuration().inputs).toEqual([]);
    page.redo();
    await settle();
    expect(await run([{ edit: 'FD', parameters: { partStudio: { List_src: 'Small' } } }])).toHaveProperty('value');
    expect((entry() as { getMessageName(): string }).getMessageName()).toBe('bsedit.GBTMParameterEnum');
    expect(entry()).toMatchObject({ parameterId: 'List_src', value: 'Small', enumName: 'List_src_conf', namespace: 'eaaaaaaaaaaaaaaaaaaaaaaaa::mM1' });
  });

  it('gives back the ref of an input named as its ref', async () => {
    const page = studio({ derived: true });
    const changes = onshapeChanges(page.root);
    const answer = (await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ addInput: { name: 'Width', type: 'text', ref: 'Width' } }]),
    })) as { value: { refs: Record<string, string> } };
    expect(answer.value.refs).toEqual({ Width: 'Width' });
  });

  it('passes a length, a checkbox and text through, as Onshape holds each, and a value set later takes each off', async () => {
    const page = studio({ derived: true });
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const entries = () =>
      (page.now()[0]!.parameters[0]!.configuration as (Fields & { getMessageName(): string })[]).map((c) => [
        c.getMessageName().replace('bsedit.GBTMParameter', ''),
        c.parameterId,
        c.expression ?? c.configurationParameterId ?? c.value,
      ]);
    const added = [
      { addInput: { name: 'Width', type: 'length', default: 20, min: 5, max: 100, ref: 'w' } },
      { addInput: { name: 'Hollow', type: 'checkbox', ref: 'h' } },
      { addInput: { name: 'Mark', type: 'text', ref: 'm' } },
    ];
    expect(await run([...added, ...['w', 'h', 'm'].map((ref) => ({ passThrough: ref, to: 'FD' }))])).toHaveProperty('value');
    expect(entries()).toEqual([
      ['Enum', 'List_src', 'Small'],
      ['Quantity', 'Width', '#Width'],
      ['Configured', 'Hollow', 'Hollow'],
      ['Quantity', 'Mark', '#Mark'],
    ]);
    // Passed through already, it sends nothing.
    page.sent.length = 0;
    expect(
      await run([
        { passThrough: 'Width', to: 'FD' },
        { passThrough: 'Mark', to: 'FD' },
      ]),
    ).toHaveProperty('value');
    expect(page.sent).toEqual([]);
    // Text that is the same as the expression a passed-through input is held by takes the pass-through off.
    expect(await run([{ edit: 'FD', parameters: { partStudio: { Mark: '#Mark' } } }])).toHaveProperty('value');
    expect(entries().at(-1)).toEqual(['String', 'Mark', '#Mark']);
    // Text held as an expression is set as text again, even text that reads as a number.
    expect(await run([{ passThrough: 'Mark', to: 'FD' }])).toHaveProperty('value');
    expect(entries().at(-1)).toEqual(['Quantity', 'Mark', '#Mark']);
    expect(await run([{ edit: 'FD', parameters: { partStudio: { Width: 25, Hollow: true, Mark: '1234' } } }])).toHaveProperty('value');
    expect(entries()).toEqual([
      ['Enum', 'List_src', 'Small'],
      ['Quantity', 'Width', '25 mm'],
      ['Boolean', 'Hollow', true],
      ['String', 'Mark', '1234'],
    ]);
  });

  it('waits for the feature list to show a reference change, so the next step reads it as it is', async () => {
    const page = studio({ derived: true, listLag: 250 });
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const entry = () => (page.now()[0]!.parameters[0]!.configuration as Fields[])[0]!;
    expect(await run([{ edit: 'FD', parameters: { partStudio: { List_src: 'Large' } } }])).toHaveProperty('value');
    expect(await run([{ edit: 'FD', parameters: { partStudio: { List_src: 'Small' } } }])).toHaveProperty('value');
    expect(entry()).toMatchObject({ value: 'Small' });
    expect(await run([{ addInput: { name: 'Size', options: ['Small', 'Large'], ref: 'size' } }, { passThrough: 'size', to: 'FD' }])).toHaveProperty('value');
    expect(await run([{ edit: 'FD', parameters: { partStudio: { List_src: 'Large' } } }])).toHaveProperty('value');
    expect((entry() as { getMessageName(): string }).getMessageName()).toBe('bsedit.GBTMParameterEnum');
    expect(entry()).toMatchObject({ value: 'Large' });
  });

  it('sends no pass-through once the person stops the step while Onshape matches the inputs', async () => {
    const stop = { now: () => {} };
    const page = studio({ derived: true, beforeSend: (name) => name === 'ui.configuration.GBTUiGetConfigurationInputReferences' && stop.now() });
    const changes = onshapeChanges(page.root);
    stop.now = () => void changes.call('step.stop', {});
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ addInput: { name: 'Size', options: ['Small', 'Large'], ref: 'size' } }, { passThrough: 'size', to: 'FD' }]),
    });
    expect(answer).toMatchObject({ error: { code: 'canceled', message: expect.stringContaining('Stopped after') } });
    expect(page.sent).not.toContain('ui.configuration.GBTUiConfigurePassThroughParameters');
  });

  it('refuses to pass an input through that Onshape cannot match, or to a feature with no Part Studio reference, and takes the step back', async () => {
    const page = studio({ derived: true });
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    expect(await run([{ addInput: { name: 'Size', options: ['Default', 'Large'], ref: 'size' } }, { passThrough: 'size', to: 'FD' }])).toMatchObject({
      error: { code: 'rejected', message: expect.stringContaining('Matching input in referenced tab is missing Default.') },
    });
    expect(page.configuration().inputs).toEqual([]);
    expect(await run([...block, { addInput: { name: 'Size', options: ['Small'], ref: 'size' } }, { passThrough: 'size', to: 'block' }])).toMatchObject({
      error: { code: 'rejected', message: expect.stringContaining('has no Part Studio reference') },
    });
    expect(page.features()).toEqual(['Derived 1']);
    expect(await run([{ passThrough: 'List_none', to: 'FD' }])).toMatchObject({
      error: { code: 'not-found', message: 'This Part Studio has no configuration input named List_none. Its configuration inputs are none.' },
    });
  });

  it('refuses an undo when a dialog opens, or the list empties, while it waits for an edit in flight, and sends nothing', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    page.personEdits('Rename : Mine');
    page.personEditsLater('Rename : Later', 100);
    page.dialogOpensIn(50);
    expect(await changes.call('onshape.undo', { elementId: 'e1', workspaceId: 'w1' })).toMatchObject({ error: { code: 'busy' } });
    expect(page.sent).toEqual([]);
    const other = studio();
    const changing = onshapeChanges(other.root);
    other.personEdits('Rename : Mine');
    other.undo();
    await settle();
    other.personEditsLater('Rename : New', 100);
    expect(await changing.call('onshape.redo', { elementId: 'e1', workspaceId: 'w1' })).toEqual({
      error: { code: 'rejected', message: 'There is nothing to redo in this Part Studio.' },
    });
    expect(other.sent.filter((name) => name === 'ui.GBTUiRedo')).toEqual([]);
  });

  it('refuses an undo at once when the tab on screen changes while it waits for an edit in flight', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    page.personEdits('Rename : Mine');
    page.personEditsLater('Rename : Later', 1000);
    setTimeout(() => page.switchTab('e2'), 50);
    const started = Date.now();
    expect(await changes.call('onshape.undo', { elementId: 'e1', workspaceId: 'w1' })).toEqual({
      error: { code: 'wrong-place', message: 'The Part Studio on screen changed before the undo was sent, so nothing was undone.' },
    });
    expect(Date.now() - started).toBeLessThan(500);
    expect(page.sent.filter((name) => name === 'ui.GBTUiUndo')).toEqual([]);
  });

  // The place is read through btTs, Onshape's own namespace, which a release may drop. Without it
  // cadflow never finds the document open, which is no reason to call the tab the wrong place.
  it('answers not-available when Onshape drops btTs, rather than call the tab the wrong place', async () => {
    const page = studio();
    delete (page.root as { btTs?: unknown }).btTs;
    const changes = onshapeChanges(page.root);
    for (const name of ['partStudio.change', 'assembly.change', 'assembly.configuration', 'onshape.undo', 'onshape.redo']) {
      expect(await changes.call(name, { plan: [], elementId: 'e1', workspaceId: 'w1' })).toMatchObject({ error: { code: 'not-available' } });
    }
  });

  // In the moment the document model has no tab on screen, as while Onshape opens the document, a
  // step that reaches the toolkit says so, whether or not it names its tab, rather than call the tab
  // the wrong place. The page runtime holds it until then; partStudio.change says it is of the document.
  it('answers not-available while the document has no tab on screen, with a tab named or not', async () => {
    const page = studio();
    page.switchTab('none');
    const changes = onshapeChanges(page.root);
    // The runtime binds the step to the tab on screen, which there is none of.
    for (const tab of [undefined, 'Part Studio 1']) {
      expect(await changes.call('partStudio.change', { plan: [], elementId: null, workspaceId: 'w1', ...(tab ? { tab } : {}) })).toMatchObject({
        error: { code: 'not-available', message: expect.stringContaining('needs the document open with its tab on screen') },
      });
    }
  });

  it('looks for none of its own pieces on a tab that is no Part Studio or Assembly', () => {
    expect(
      onshapeChanges(studio({ elementType: 2 }).root)
        .selfTest()
        .map((check) => check.piece),
    ).toEqual(['documentModel', 'activeElement']);
  });

  it("answers not-available, not wrong-place, when the piece of Onshape's page an undo sends through is missing", async () => {
    const page = studio();
    const changes = onshapeChanges(page.root, ['documentController']);
    expect(await changes.call('onshape.undo', { elementId: 'e1', workspaceId: 'w1' })).toMatchObject({ error: { code: 'not-available' } });
  });

  it('refuses an undo while a dialog is open, or once the tab on screen changed', async () => {
    const page = studio({ editing: true });
    const changes = onshapeChanges(page.root);
    page.personEdits('Rename : Mine');
    expect(await changes.call('onshape.undo', { elementId: 'e1', workspaceId: 'w1' })).toEqual({
      error: { code: 'busy', message: 'A feature or sketch is open for editing in Onshape. Close it, then try again.' },
    });
    expect(await changes.call('onshape.undo', { elementId: 'other', workspaceId: 'w1' })).toEqual({
      error: { code: 'wrong-place', message: 'The Part Studio on screen changed before the undo was sent, so nothing was undone.' },
    });
    expect(await changes.call('onshape.undo', { elementId: 'e1', workspaceId: 'w-other' })).toEqual({
      error: { code: 'wrong-place', message: 'The Part Studio on screen changed before the undo was sent, so nothing was undone.' },
    });
    expect(page.sent).toEqual([]);
  });

  it('widens Ctrl+Z over a step after Ctrl+Z took back a one-change step on top of it', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ rename: page.now()[1]!.featureId, name: 'Block' }]),
    });
    page.undo();
    await settle();
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
    page.undo();
    await settle();
    expect(page.features()).toEqual([]);
  });

  it('widens a redo only while the undo list is as the step left it', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    page.personEdits('Rename : Mine');
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    page.undo();
    await settle();
    expect(page.features()).toEqual([]);
    // The person also takes back their own edit, which now tops the redo list, over the step.
    page.undo();
    await settle();
    page.redo();
    await settle();
    expect(page.lists.undoStrings).toEqual(['Rename : Mine']);
    expect(page.features()).toEqual([]);
  });

  it('widens a redo only while the step is the newest on the redo list', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    page.personEdits('Rename : Mine');
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    page.undo();
    await settle();
    // An edit after the undo takes the step off the redo list; taking that edit back leaves the undo
    // list as the step left it, with only the edit to redo.
    page.personEdits('Rename : Later');
    page.undo();
    await settle();
    page.redo();
    await settle();
    expect(page.lists.undoStrings).toEqual(['Rename : Later', 'Rename : Mine']);
    expect(page.features()).toEqual([]);
  });

  it('widens an undo only while the step is on top of the undo list', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    const [, extrude] = page.now();
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ rename: extrude!.featureId, name: 'Block' }]) });
    page.undo();
    await settle();
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
    page.undo();
    await settle();
    expect(page.features()).toEqual([]);
  });

  it('edits, renames, moves, suppresses and deletes, each read back from the feature list', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const { value } = (await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) })) as {
      value: { refs: Record<string, string> };
    };
    const extrude = value.refs.block!;
    const run = (change: unknown) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([change]) });
    expect(await run({ edit: extrude, parameters: { depth: '50 mm', endBound: 'THROUGH_ALL', oppositeDirection: true } })).toHaveProperty('value');
    expect(page.now()[1]!.parameters.map((p) => p.expression ?? p.value)).toEqual([undefined, 'THROUGH_ALL', '50 mm', true, 'ADD']);
    expect(await run({ rename: extrude, name: 'Block' })).toHaveProperty('value');
    expect(await run({ suppress: extrude })).toHaveProperty('value');
    expect(page.features()).toEqual(['Sketch 1', 'Block (suppressed)']);
    // Moved above its sketch, the extrude would fail: suppressed, it does not.
    expect(await run({ move: extrude, after: null })).toHaveProperty('value');
    expect(page.features()).toEqual(['Block (suppressed)', 'Sketch 1']);
    expect(await run({ delete: extrude })).toHaveProperty('value');
    expect(page.features()).toEqual(['Sketch 1']);
    expect(page.lists.undoStrings.slice(0, 5)).toEqual([
      'Delete  : Block (Acme)',
      'Move : Block (Acme)',
      'Suppress : Block (Acme)',
      'Rename : Block (Acme)',
      'Edit : Extrude 1 (Acme)',
    ]);
  });

  it('adds a variable, points a feature at it and sets it, as one step that one undo takes back', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const { value } = (await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) })) as {
      value: { refs: Record<string, string> };
    };
    const step = [
      variable('width', '40 mm', 'width'),
      { move: 'width', after: null },
      { edit: value.refs.block, parameters: { depth: '#width' } },
      { edit: 'width', parameters: { lengthValue: '60 mm' } },
    ];
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) })).toHaveProperty('value');
    expect(page.features()).toEqual(['Variable 1', 'Sketch 1', 'Extrude 1']);
    const holding = (index: number, id: string) => page.now()[index]!.parameters.find((p) => p.parameterId === id)!.expression;
    expect([holding(0, 'lengthValue'), holding(2, 'depth')]).toEqual(['60 mm', '#width']);
    await untilUndoShows(page, ['Edit : Variable 1 (Acme)']);
    page.undo();
    await settle();
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
    expect(holding(1, 'depth')).toBe('25 mm');
  });

  it('answers a step once the feature list shows it, so the next step finds what it added', async () => {
    const page = studio({ listLag: 300 });
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    // The rename counts as made on the undo list's word; the step still answers only once it shows.
    const added = (await run([variable('width', '40 mm', 'w'), { edit: 'w', parameters: { name: 'depth' } }])) as { value: { refs: Record<string, string> } };
    expect(await run([{ edit: added.value.refs.w, parameters: { lengthValue: '60 mm' } }])).toHaveProperty('value');
  });
  it('plans a step once the edit the person sent before it is answered', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    expect(await run([variable('width', '40 mm')])).toHaveProperty('value');
    // The person adds a variable, and a step that edits it is asked for while their call still waits.
    page.personEditsLater('Add', 300, (list) => {
      list.push({
        ...list[0]!,
        featureId: 'Fheight_0',
        nodeId: 'Nheight',
        parameters: list[0]!.parameters.map((p) => Object.assign((p as { clone(): Fields }).clone(), p.parameterId === 'name' ? { value: 'height' } : {})),
      });
    });
    expect(await run([{ edit: 'Fheight_0', parameters: { lengthValue: '5 mm' } }])).toHaveProperty('value');
  });
  it('counts an edit of a Variable feature once what it sets changes, however Onshape writes it, and edits other features without waiting', async () => {
    const page = studio({ rewrite: (expression) => expression.replace(/^(\d+)mm$/, '$1 mm') });
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const { value } = (await run([...block, variable('width', '40 mm', 'w')])) as { value: { refs: Record<string, string> } };
    let started = Date.now();
    expect(await run([{ edit: value.refs.w, parameters: { lengthValue: '60mm' } }])).toHaveProperty('value');
    expect(page.now()[2]!.parameters.find((p) => p.parameterId === 'lengthValue')!.expression).toBe('60 mm');
    expect(Date.now() - started).toBeLessThan(1500);
    started = Date.now();
    expect(await run([{ edit: value.refs.block, parameters: { depth: '50mm' } }])).toHaveProperty('value');
    expect(Date.now() - started).toBeLessThan(1500);
  });
  it('checks what a move of a Variable feature leaves failing once the feature list shows the move', async () => {
    for (const listLag of [0, 300]) {
      const page = studio({ listLag });
      const changes = onshapeChanges(page.root);
      const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
      const made = (await run([variable('width', '40 mm', 'w'), ...block])) as { value: { refs: Record<string, string> } };
      // Setting up: the block is not a Variable feature, so its step may answer before the list shows it.
      await new Promise((resolve) => setTimeout(resolve, listLag + 100));
      expect(await run([{ edit: made.value.refs.block, parameters: { depth: '#width' } }])).toHaveProperty('value');
      await new Promise((resolve) => setTimeout(resolve, listLag + 100));
      expect(
        await run([
          { edit: made.value.refs.w, parameters: { lengthValue: '30 mm' } },
          { move: made.value.refs.w, after: made.value.refs.block },
        ]),
      ).toEqual({
        error: { code: 'rejected', message: 'Onshape could not build the result. Extrude 1: Variable not found, is suppressed, or has not been set.' },
      });
      expect(page.features()).toEqual(['Variable 1', 'Sketch 1', 'Extrude 1']);
    }
  });

  it('answers a refused variable step only once the feature list shows each Variable feature as it was', async () => {
    const page = studio({ listLag: 3500 });
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const made = (await run([variable('width', '40 mm', 'w'), ...block])) as { value: { refs: Record<string, string> } };
    await new Promise((resolve) => setTimeout(resolve, 3600));
    expect(await run([{ edit: made.value.refs.block, parameters: { depth: '#width' } }])).toHaveProperty('value');
    await new Promise((resolve) => setTimeout(resolve, 3600));
    expect(await run([{ delete: made.value.refs.w }])).toMatchObject({ error: { code: 'rejected' } });
    expect(await run([{ edit: made.value.refs.w, parameters: { lengthValue: '50 mm' } }])).toHaveProperty('value');
    // Two edits of one variable, taken back: answered once it shows as it was, not after a long wait.
    const fast = studio();
    const fastChanges = onshapeChanges(fast.root);
    const fastMade = (await fastChanges.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([variable('width', '40 mm', 'w')]),
    })) as { value: { refs: Record<string, string> } };
    const { w } = fastMade.value.refs as { w: string };
    const started = Date.now();
    expect(
      await fastChanges.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([
          { edit: w, parameters: { lengthValue: '60 mm' } },
          { edit: w, parameters: { lengthValue: '60 mm +' } },
        ]),
      }),
    ).toMatchObject({ error: { code: 'rejected' } });
    expect(Date.now() - started).toBeLessThan(2500);
    expect(fast.now()[0]!.parameters.find((p) => p.parameterId === 'lengthValue')!.expression).toBe('40 mm');
  });

  it('takes back a change the undo list shows but the model never does, rather than leave it and say it was not made', async () => {
    const page = studio({ editsUnshown: true, listLag: 3000 });
    const changes = onshapeChanges(page.root);
    const answer = await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    expect(answer).toMatchObject({ error: { code: 'rejected', message: 'Change 1: Onshape made the change, but did not show it in time.' } });
    expect(page.lists.undoStrings).toEqual([]);
  }, 15_000);

  it('counts a change the undo list showed, though another edit hides it before the model shows it, and says what is left', async () => {
    const page = studio({ editsUnshown: true, listLag: 3000 });
    const changes = onshapeChanges(page.root);
    // The person renames something from this tab while the step waits for the model.
    setTimeout(() => page.personEdits('Rename : Mine', true), 500);
    const answer = await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    // It was made, so it is named as left, not as never made.
    expect(answer).toMatchObject({
      error: {
        code: 'failed',
        message: expect.stringMatching(
          /^Change 1: Onshape made the change, but did not show it in time\. Another edit was sent to Onshape from this tab during the step/,
        ),
      },
    });
  }, 15_000);

  it("says so when Onshape's model never shows the undo of a refused step, rather than answer that nothing is left", async () => {
    const page = studio({ undoUnshown: true });
    const changes = onshapeChanges(page.root);
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([variable('width', '40 mm', 'w'), { edit: 'w', parameters: { lengthValue: '60 mm +' } }]),
    });
    expect(answer).toMatchObject({
      error: {
        code: 'failed',
        message: expect.stringContaining("cadflow sent Onshape's undo for the 2 changes the step made, but Onshape has not shown it yet."),
      },
    });
  }, 10_000);

  it('answers a refused step once its Variable features are back where they were, though an earlier change in it moved them', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const made = (await run([variable('height', '5 mm', 'h'), variable('width', '40 mm', 'w')])) as { value: { refs: Record<string, string> } };
    const { h, w } = made.value.refs as { h: string; w: string };
    const started = Date.now();
    expect(await run([{ delete: h }, { edit: w, parameters: { lengthValue: '60 mm +' } }])).toMatchObject({ error: { code: 'rejected' } });
    expect(Date.now() - started).toBeLessThan(2500);
    expect(page.features()).toEqual(['Variable 1', 'Variable 2']);
  });

  it('says it cannot tell whether a variable was made when the person edits while cadflow waits for a late undo entry', async () => {
    const page = studio({ lag: 5350, listLag: 20_000 });
    const changes = onshapeChanges(page.root);
    setTimeout(() => page.personEdits('Rename : Mine', true), 5200);
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([variable('width', '40 mm')]) })).toMatchObject(
      {
        error: { code: 'failed', message: expect.stringContaining('cannot tell whether it was made') },
      },
    );
  });

  it('takes back a variable whose undo entry Onshape shows only after the wait for the feature list', async () => {
    const page = studio({ lag: 5350, listLag: 5800 });
    const changes = onshapeChanges(page.root);
    expect(
      await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([variable('width', '40 mm +')]) }),
    ).toMatchObject({ error: { code: 'rejected' } });
    expect(page.now()).toEqual([]);
  });

  it('refuses a variable added or edited to an expression that fails, however late the feature list shows it', async () => {
    for (const listLag of [300, 2300]) {
      const page = studio({ listLag });
      const changes = onshapeChanges(page.root);
      const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
      expect(await run([variable('width', '40 mm +')])).toMatchObject({ error: { code: 'rejected' } });
      const made = (await run([variable('width', '40 mm', 'w')])) as { value: { refs: Record<string, string> } };
      expect(await run([{ edit: made.value.refs.w, parameters: { lengthValue: '60 mm +' } }])).toMatchObject({ error: { code: 'rejected' } });
      // A Variable feature the step adds is one too, so an edit of it later in the step is strict.
      expect(await run([variable('depth', '5 mm', 'd'), { edit: 'd', parameters: { lengthValue: '6 mm +' } }])).toMatchObject({ error: { code: 'rejected' } });
      expect(page.now().map((f) => f.parameters.find((p) => p.parameterId === 'lengthValue')!.expression)).toEqual(['40 mm']);
    }
  });

  it('waits only for the newest change to show, so a variable edited twice in a step takes no extra wait', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const made = (await run([variable('width', '40 mm', 'w')])) as { value: { refs: Record<string, string> } };
    const { w } = made.value.refs as { w: string };
    const started = Date.now();
    expect(
      await run([
        { edit: w, parameters: { lengthValue: '50 mm' } },
        { edit: w, parameters: { lengthValue: '60 mm' } },
        { edit: w, parameters: { lengthValue: '70 mm' } },
      ]),
    ).toHaveProperty('value');
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it('deletes a Variable feature as any feature', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const run = (step: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) });
    const made = (await run([variable('width', '40 mm', 'w'), variable('depth', '5 mm')])) as { value: { refs: Record<string, string> } };
    expect(await run([{ delete: made.value.refs.w }])).toHaveProperty('value');
    expect(page.now().map((f) => f.parameters.find((p) => p.parameterId === 'name')!.value)).toEqual(['depth']);
  });
  it('sends nothing for a change the model already shows', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const { value } = (await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) })) as {
      value: { refs: Record<string, string> };
    };
    page.sent.length = 0;
    const seen: number[] = [];
    const same = plan([{ edit: value.refs.block!, parameters: { depth: '25 mm' } }, { unsuppress: value.refs.block! }]);
    expect(
      await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: same, progress: (done: number) => seen.push(done) }),
    ).toHaveProperty('value');
    expect(page.sent).toEqual([]);
    // Each still counts as done, and a stop after them says nothing was changed.
    expect(seen).toEqual([0, 1, 2]);
    const stopped = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: same,
      progress: (done: number) => done === 1 && changes.call('step.stop', {}),
    });
    expect(stopped).toEqual({ error: { code: 'canceled', message: 'Stopped after 1 of 2 changes. Nothing was changed.' } });
  });

  it('says what a custom feature reported as it failed, and nothing it said before the step', async () => {
    const page = studio({ featureStudios: true });
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    const extrude = page.now()[1]!;
    const said = (message: string, line: number) => ({
      notice: {
        level: 2,
        message,
        stackTrace: [
          { document: 'onshape/std/feature.fs', line: 61 },
          { document: gears, topLevel: 'boss', line },
        ],
      },
    });
    let known = true;
    const notices = () => ({
      // Onshape still builds before the step, when `known` is off.
      getMicroversion: () =>
        !known && page.now()[0]!.featureId !== extrude.featureId
          ? 'older'
          : ((changes.use('activeElement') as { get(key: string): unknown }).get('microversionId') as { theId: string }).theId,
      getNotices: () => [said('Old news', 3), ...(page.now()[0]!.featureId === extrude.featureId ? [said('Cannot find function evPlan.', 22)] : [])],
    });
    changes.add({
      pieces: piecesIn(['partStudio'], { notices: () => ({ partStudioNoticeSetsByElementId: { e1: { partStudioNoticeSet: notices() } } }) }),
      functions: {},
    });
    const fail = () =>
      changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([
          { rename: extrude.featureId, name: 'Block' },
          { move: extrude.featureId, after: null },
        ]),
      });
    const refused = 'Onshape could not build the result. Block: Select face or sketch region to extrude.';
    expect(await fail()).toEqual({ error: { code: 'rejected', message: `${refused} Cannot find function evPlan, at line 22 of Gears.` } });
    known = false;
    expect(await fail()).toEqual({ error: { code: 'rejected', message: refused } });
  });

  it("takes a whole step back when it leaves a feature failing, with Onshape's message", async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    const before = [...page.lists.undoStrings];
    const [sketch, extrude] = page.now();
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([
        { rename: extrude!.featureId, name: 'Block' },
        { move: extrude!.featureId, after: null },
      ]),
    });
    expect(answer).toEqual({ error: { code: 'rejected', message: 'Onshape could not build the result. Block: Select face or sketch region to extrude.' } });
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
    expect(page.lists.undoStrings).toEqual(before);
    // An extrude of a sketch that is not there is taken out again.
    const bad = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ add: { type: 'extrude', parameters: { entities: [{ sketchRegions: 'F404_0' }] } } }]),
    });
    expect(bad).toMatchObject({ error: { code: 'not-found', message: expect.stringContaining('no feature or folder named F404_0') } });
    const deleted = await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ delete: sketch!.featureId }]) });
    expect(deleted).toMatchObject({ error: { code: 'rejected', message: expect.stringContaining('Extrude 1: Select face or sketch region to extrude.') } });
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
  });

  it('answers a step taken back only once Onshape has built the model it put back', async () => {
    const page = studio({ undoBuildLag: 400 });
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    const [, extrude] = page.now();
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([
        { rename: extrude!.featureId, name: 'Block' },
        { move: extrude!.featureId, after: null },
      ]),
    });
    expect(answer).toMatchObject({ error: { code: 'rejected' } });
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
  });

  describe('a step in parts', () => {
    // The parts a package's function sends after the first, each once the one before answered.
    const parts = (...rest: (PlannedChange[] | { error: { code: string; message: string } })[]) => {
      const results: unknown[] = [];
      const more = async (result: unknown) => {
        results.push(result);
        const next = rest.shift();
        return next === undefined ? null : Array.isArray(next) ? { plan: next } : next;
      };
      return { results, more };
    };

    it('sends each part once the one before answered, refs and all, as one step that one undo takes back', async () => {
      const page = studio();
      const changes = onshapeChanges(page.root);
      const { results, more } = parts(plan([block[1]]));
      const seen: [number, number][] = [];
      const answer = (await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([block[0]]),
        more,
        progress: (done: number, of: number) => seen.push([done, of]),
      })) as { value: { added: string[]; refs: Record<string, string> } };
      const [sketch, extrude] = answer.value.added;
      expect(results).toEqual([
        { added: [sketch], refs: { sketch } },
        { added: [extrude], refs: { block: extrude } },
      ]);
      expect(answer.value.refs).toEqual({ sketch, block: extrude });
      expect(seen).toEqual([
        [0, 1],
        [1, 1],
        [1, 2],
        [2, 2],
      ]);
      expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
      page.undo();
      await settle();
      expect(page.features()).toEqual([]);
    });

    it("sets a reference's inputs by name in a later part, as in the first", async () => {
      const page = studio({ derived: true });
      const changes = onshapeChanges(page.root);
      const { more } = parts(plan([{ edit: 'FD', parameters: { partStudio: { Size: 'Small', Width: '30 mm' } } }]));
      const answer = await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ edit: 'FD', parameters: { partStudio: { Size: 'Large' } } }]),
        more,
      });
      expect(answer).toHaveProperty('value');
      expect((page.now()[0]!.parameters[0]!.configuration as Fields[]).slice(0, 2).map((c) => [c.parameterId, c.expression ?? c.value])).toEqual([
        ['List_src', 'Small'],
        ['Width', '30 mm'],
      ]);
    });

    it('sets an input an earlier part added, by its ref, as its kind takes it', async () => {
      const page = studio();
      const changes = onshapeChanges(page.root);
      const { more } = parts(plan([{ configuration: { flag: true } }]));
      const answer = await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ addInput: { name: 'Flag', type: 'checkbox', ref: 'flag' } }]),
        more,
      });
      expect(answer).toHaveProperty('value');
      expect(page.configuration().current).toMatchObject({ Flag: 'true' });
    });

    it('refuses an option for a checkbox an earlier part added, by its ref, before sending it', async () => {
      const page = studio();
      const changes = onshapeChanges(page.root);
      const { more } = parts(plan([{ addOption: 'flag', name: 'Yes' }]));
      const answer = await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ addInput: { name: 'Flag', type: 'checkbox', ref: 'flag' } }]),
        more,
      });
      expect(answer).toMatchObject({ error: { code: 'invalid-args', message: 'flag is not a list input, so it has no options.' } });
      expect(page.sent).not.toContain('ui.configuration.GBTUiAddConfigurationEnumOption');
    });

    it("reads another document's version once for the whole step, whatever part inserts from it", async () => {
      const page = studio({ otherStudio: true });
      const changes = onshapeChanges(page.root);
      const from = { documentId: elsewhere.documentId, versionId: elsewhere.versionId, elementId: elsewhere.studio };
      const { more } = parts(plan([{ insert: { from, part: 'Bolt', configuration: { Size: 'M4' } } }]));
      expect(
        await changes.call('partStudio.change', {
          elementId: 'e1',
          workspaceId: 'w1',
          by: 'Acme',
          plan: plan([{ insert: { from, part: 'Bolt', configuration: { Size: 'M3' } } }]),
          more,
        }),
      ).toHaveProperty('value');
      expect(page.insertableService.read.filter((args) => args[0] === elsewhere.documentId)).toHaveLength(1);
    });

    it('sets by name, in a later part, the inputs of a reference an earlier part inserted by its ref', async () => {
      const page = studio({ otherStudio: true });
      const changes = onshapeChanges(page.root);
      const from = { documentId: elsewhere.documentId, versionId: elsewhere.versionId, elementId: elsewhere.studio };
      const { more } = parts(plan([{ edit: 'bolt', parameters: { partStudio: { Size: 'M4' } } }]));
      const answer = await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ insert: { from, part: 'Bolt', configuration: { List_bolt: 'M3' }, ref: 'bolt' } }]),
        more,
      });
      expect(answer).toHaveProperty('value');
      expect((page.now()[0]!.parameters[0]!.configuration as Fields[]).map((c) => [c.parameterId, c.value])).toContainEqual(['List_bolt', 'M4']);
    });

    it('waits past its minute for a part the package has sent while it is held, and not once that hold is let go', async () => {
      const page = studio();
      const changes = onshapeChanges(page.root);
      // The part waits two minutes for the person, then the function ends the step.
      const held = await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([block[0]]),
        more: async (_result: unknown, hold: () => () => void) => (hold(), await new Promise((done) => setTimeout(done, 120_000)), null),
      });
      expect(held).toMatchObject({ value: { added: [expect.any(String)] } });
      // The person refused the part, so the hold is let go and the package has its minute again.
      const late = await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([block[0]]),
        more: (_result: unknown, hold: () => () => void) => (hold()(), new Promise(() => {})),
      });
      expect(late).toEqual({ error: { code: 'failed', message: 'The package sent no more changes, nor ended the step, within a minute.' } });
    });

    it('gives the package only the rest of its minute once the person refuses a part it sent', async () => {
      const page = studio();
      const changes = onshapeChanges(page.root);
      let start = 0;
      const late = await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([block[0]]),
        more: async (_result: unknown, hold: () => () => void) => {
          start = Date.now();
          // The part comes 55 seconds in; the person refuses it at once.
          await new Promise((done) => setTimeout(done, 55_000));
          hold()();
          return new Promise(() => {});
        },
      });
      expect(late).toEqual({ error: { code: 'failed', message: 'The package sent no more changes, nor ended the step, within a minute.' } });
      expect(Date.now() - start).toBeLessThan(61_000);
    });

    it('gives a part a library material in a later part, reading the library once for the whole step', async () => {
      const page = studio({ secondPart: true });
      const changes = onshapeChanges(page.root);
      const { more } = parts(plan([{ part: 'JKD', material: { name: 'Polyetherimide' } }]));
      expect(
        await changes.call('partStudio.change', {
          elementId: 'e1',
          workspaceId: 'w1',
          by: 'Acme',
          plan: plan([{ part: 'JID', material: { name: 'Aluminum - 6061' } }]),
          more,
        }),
      ).toHaveProperty('value');
      expect([page.materialOf('JID')?.name, page.materialOf('JKD')?.name]).toEqual(['Aluminum - 6061', 'Polyetherimide ']);
      expect(page.materialReads).toEqual(['6bbab304a1f64e7d640a2d7d']);
    });

    it('takes back every part when a later part is refused, or the function fails', async () => {
      const page = studio();
      const changes = onshapeChanges(page.root);
      const refused = await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([block[0]]),
        more: parts(plan([{ add: { type: 'extrude', parameters: { entities: [{ sketchRegions: 'F404_0' }] } } }])).more,
      });
      expect(refused).toMatchObject({ error: { code: 'not-found', message: expect.stringContaining('F404_0') } });
      expect(page.features()).toEqual([]);
      expect(page.lists.undoStrings).toEqual([]);
      const failed = await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([block[0]]),
        more: parts({ error: { code: 'no-parts', message: 'No parts to mate.' } }).more,
      });
      expect(failed).toEqual({ error: { code: 'no-parts', message: 'No parts to mate.' } });
      expect(page.features()).toEqual([]);
      expect(page.lists.undoStrings).toEqual([]);
      const again = await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([block[0]]),
        more: parts(plan([block[0]])).more,
      });
      expect(again).toEqual({ error: { code: 'invalid-args', message: 'Change 1 of this part gives the ref sketch, which an earlier part gave already.' } });
      expect(page.features()).toEqual([]);
      expect(page.lists.undoStrings).toEqual([]);
    });

    it('takes back a part two parts changed, to how it was before the first', async () => {
      const page = studio();
      const changes = onshapeChanges(page.root);
      const { more } = parts(plan([{ part: 'JID', color: '#ff0000' }]), { error: { code: 'no-room', message: 'No room for the lid.' } });
      const answer = await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ part: 'JID', name: 'Bracket' }]),
        more,
      });
      expect(answer).toEqual({ error: { code: 'no-room', message: 'No room for the lid.' } });
      expect(page.partsNow()).toEqual([{ name: 'Part 1', material: '', color: [], opacity: 255 }]);
      expect(page.lists.undoStrings).toEqual([]);
    });

    it('takes back a variable an earlier part added and a later part edited, to none at all', async () => {
      const page = studio();
      const changes = onshapeChanges(page.root);
      const { more } = parts(plan([{ edit: 'w', parameters: { lengthValue: '60 mm' } }]), { error: { code: 'no-room', message: 'No room for the lid.' } });
      const answer = await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([variable('width', '40 mm', 'w')]),
        more,
      });
      expect(answer).toEqual({ error: { code: 'no-room', message: 'No room for the lid.' } });
      expect(page.features()).toEqual([]);
      expect(page.lists.undoStrings).toEqual([]);
    });

    it('takes back a variable a later part edited, to where it was before an earlier part moved it', async () => {
      const page = studio();
      const changes = onshapeChanges(page.root);
      const seed = (await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([variable('height', '10 mm', 'h'), variable('width', '40 mm', 'w')]),
      })) as { value: { refs: Record<string, string> } };
      const { h, w } = seed.value.refs as { h: string; w: string };
      const { more } = parts(plan([{ edit: w, parameters: { lengthValue: '60 mm +' } }]));
      const answer = await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ delete: h }]), more });
      expect(answer).toMatchObject({ error: { code: 'rejected' } });
      expect(page.features()).toEqual(['Variable 1', 'Variable 2']);
    });

    it('stops at once when asked while it waits for the next part', async () => {
      const page = studio();
      const changes = onshapeChanges(page.root);
      const more = () => {
        setTimeout(() => changes.call('step.stop', {}), 10);
        return new Promise<null>(() => {});
      };
      const answer = await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([block[0]]), more });
      expect(answer).toEqual({ error: { code: 'canceled', message: 'Stopped after 1 of 1 changes. cadflow took them back.' } });
      expect(page.features()).toEqual([]);
    });
  });

  it('says how far a step has got after each change', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const seen: [number, number][] = [];
    await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan(block),
      progress: (done: number, of: number) => seen.push([done, of]),
    });
    expect(seen).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ]);
  });

  it('stops a step before its next change when asked, takes back what it made and says how far it got', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    expect(changes.call('step.stop', {})).toEqual({ value: { stopped: false } });
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan(block),
        progress: () => changes.call('step.stop', {}),
      }),
    ).toEqual({ error: { code: 'canceled', message: 'Stopped before the first change. Nothing was changed.' } });
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan(block),
      progress: (done: number) => done === 1 && changes.call('step.stop', {}),
    });
    expect(answer).toEqual({ error: { code: 'canceled', message: 'Stopped after 1 of 2 changes. cadflow took them back.' } });
    expect(page.features()).toEqual([]);
    expect(page.lists.undoStrings).toEqual([]);
    expect(page.sent.filter((name) => name === 'ui.GBTUiAddFeatureCall')).toHaveLength(1);
    // A stop asked while no step runs stops nothing later.
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) })).toHaveProperty('value');
  });

  it('takes back the first change when the second is answered but not made', async () => {
    const page = studio({ drop: ['ui.GBTUiFeatureSuppressionStatus'] });
    const changes = onshapeChanges(page.root);
    const answer = await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([block[0], { suppress: 'sketch' }]) });
    expect(answer).toEqual({ error: { code: 'rejected', message: 'Change 2: Onshape answered, but did not make the change.' } });
    expect(page.features()).toEqual([]);
    expect(page.lists.undoStrings).toEqual([]);
  });

  it("takes back nothing when the person's own edit is on top of the step's, so it never undoes their work", async () => {
    let page: ReturnType<typeof studio>;
    page = studio({
      drop: ['ui.GBTUiFeatureSuppressionStatus'],
      beforeSend: (name) => name === 'ui.GBTUiFeatureSuppressionStatus' && page.personEdits('Edit : something of theirs'),
    });
    const changes = onshapeChanges(page.root);
    const answer = await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([block[0], { suppress: 'sketch' }]) });
    expect(answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('The undo list changed during the step') } });
    expect(page.lists.undoStrings).toEqual(['Edit : something of theirs', 'Insert feature : Sketch (Acme)']);
  });

  it("takes back nothing of the person's own edit with the same words", async () => {
    let page: ReturnType<typeof studio>;
    // The person suppresses the sketch as the step tries to, so their entry has the step's words, but not its package's label.
    page = studio({
      drop: ['ui.GBTUiFeatureSuppressionStatus'],
      beforeSend: (name) => name === 'ui.GBTUiFeatureSuppressionStatus' && page.personEdits('Suppress : Sketch 1'),
    });
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([block[0]]) });
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ suppress: page.now()[0]!.featureId }]),
    });
    // Nothing of the step was made, so nothing is taken back, and the error is the step's own.
    expect(answer).toMatchObject({ error: { code: 'rejected', message: 'Change 1: Onshape answered, but did not make the change.' } });
    expect(page.lists.undoStrings).toEqual(['Suppress : Sketch 1', 'Insert feature : Sketch (Acme)']);
  });

  it("takes back nothing for a change that never landed, though an earlier step's entry reads the same", async () => {
    const again = studio({ drop: ['ui.GBTUiCommit'] });
    const twice = onshapeChanges(again.root);
    again.personEdits('Insert feature : Sketch (Acme)');
    expect(await twice.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([block[0]]) })).toMatchObject({
      error: { code: 'rejected' },
    });
    expect(again.lists.undoStrings).toEqual(['Insert feature : Sketch (Acme)']);
  });

  it('waits for Onshape to show the undo list before taking a step back', async () => {
    const page = studio({ lag: 200 });
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    await settle();
    const [, extrude] = page.now();
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([
        { rename: extrude!.featureId, name: 'Block' },
        { move: extrude!.featureId, after: null },
      ]),
    });
    expect(answer).toMatchObject({ error: { code: 'rejected' } });
    await settle();
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
  });

  it('starts each step from the undo list as Onshape shows it after the step before', async () => {
    const page = studio({ lag: 200 });
    const changes = onshapeChanges(page.root);
    const run = (change: unknown) =>
      changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(Array.isArray(change) ? change : [change]) });
    await run(block);
    const [, extrude] = page.now();
    expect(await run({ rename: extrude!.featureId, name: 'Block' })).toHaveProperty('value');
    expect(await run({ move: extrude!.featureId, after: null })).toMatchObject({ error: { code: 'rejected' } });
    await settle();
    expect(page.features()).toEqual(['Sketch 1', 'Block']);
  });

  it('takes back nothing when the person sends an edit from the tab during the step, though the undo list does not show it yet', async () => {
    let page: ReturnType<typeof studio>;
    page = studio({ lag: 250, beforeSend: (name) => name === 'ui.GBTUiReorderFeatures' && page.personEdits('Rename : Mine', true) });
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    const [, extrude] = page.now();
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([
        { rename: extrude!.featureId, name: 'Block' },
        { move: extrude!.featureId, after: null },
      ]),
    });
    expect(answer).toMatchObject({
      error: { code: 'failed', message: expect.stringContaining('Another edit was sent to Onshape from this tab during the step') },
    });
    const shown = ['Move : Block (Acme)', 'Rename : Mine', 'Rename : Block (Acme)'];
    await untilUndoShows(page, shown);
    expect(page.lists.undoStrings.slice(0, 3)).toEqual(shown);
  });

  it('takes back nothing when the person sends an edit during a step after the tab moved to another workspace and back', async () => {
    let page: ReturnType<typeof studio>;
    page = studio({ lag: 250, beforeSend: (name) => name === 'ui.GBTUiReorderFeatures' && page.personEdits('Rename : Mine', true) });
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    page.switchWorkspace();
    const [, extrude] = page.now();
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([
        { rename: extrude!.featureId, name: 'Block' },
        { move: extrude!.featureId, after: null },
      ]),
    });
    expect(answer).toMatchObject({
      error: { code: 'failed', message: expect.stringContaining('Another edit was sent to Onshape from this tab during the step') },
    });
  });

  it('counts a change as made when its entry tops the undo list, though Onshape wrote its value its own way', async () => {
    const page = studio({ rewrite: (expression) => (expression === '50mm' ? '0.05 m' : expression) });
    const changes = onshapeChanges(page.root);
    const { value } = (await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) })) as {
      value: { refs: Record<string, string> };
    };
    const started = Date.now();
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ edit: value.refs.block!, parameters: { depth: '50mm' } }]),
      }),
    ).toHaveProperty('value');
    // A feature edit does not wait for a read-back that will never hold.
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('does not widen Ctrl+Z over a step when the person sent an edit during it', async () => {
    let page: ReturnType<typeof studio>;
    page = studio({ lag: 250, beforeSend: (name) => name === 'ui.GBTUiAddFeatureCall' && page.now().length === 1 && page.personEdits('Rename : Mine', true) });
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    await new Promise((resolve) => setTimeout(resolve, 300));
    page.undo();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(page.lists.undoStrings).toEqual(['Rename : Mine', 'Insert feature : Sketch (Acme)']);
  });

  it('starts a step only once the edit the person sent before it is answered', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const run = (change: unknown) =>
      changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(Array.isArray(change) ? change : [change]) });
    await run(block);
    const [, extrude] = page.now();
    page.personEditsLater('Rename : Mine', 300);
    expect(
      await run([
        { rename: extrude!.featureId, name: 'Block' },
        { move: extrude!.featureId, after: null },
      ]),
    ).toMatchObject({ error: { code: 'rejected' } });
    expect(page.lists.undoStrings.slice(0, 2)).toEqual(['Rename : Mine', 'Insert feature : Extrude (Acme)']);
  });

  it('waits for a step whose entry reads the same as the one under it before the next step starts', async () => {
    const page = studio({ lag: 200 });
    const changes = onshapeChanges(page.root);
    const run = (change: unknown) =>
      changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(Array.isArray(change) ? change : [change]) });
    await run(block);
    const [, extrude] = page.now();
    await run({ edit: extrude!.featureId, parameters: { depth: '30 mm' } });
    await run({ edit: extrude!.featureId, parameters: { depth: '40 mm' } });
    expect(
      await run([
        { rename: extrude!.featureId, name: 'Block' },
        { move: extrude!.featureId, after: null },
      ]),
    ).toMatchObject({ error: { code: 'rejected' } });
    await settle();
    await settle();
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
  });

  it('takes nothing back after Onshape was too slow to show an earlier step, rather than guess', async () => {
    const page = studio({ lag: tooSlow });
    const changes = onshapeChanges(page.root);
    const { value } = (await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([block[0]]) })) as {
      value: { refs: Record<string, string> };
    };
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([
        { rename: value.refs.sketch!, name: 'Outline' },
        { delete: 'F404_0'.replace('F404_0', value.refs.sketch!) },
        { rename: value.refs.sketch!, name: 'Gone' },
      ]),
    });
    expect(answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('did not show an earlier step') } });
  });

  it('widens Ctrl+Z over a step after a later step was refused and taken back', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    const [, extrude] = page.now();
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([
          { rename: extrude!.featureId, name: 'Block' },
          { move: extrude!.featureId, after: null },
        ]),
      }),
    ).toMatchObject({ error: { code: 'rejected' } });
    page.undo();
    await settle();
    expect(page.features()).toEqual([]);
  });

  it('widens Ctrl+Z over a step again once the person took back an edit of their own made after it', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    page.personEdits('Rename : Mine', true);
    page.undo();
    await settle();
    page.undo();
    await settle();
    expect(page.features()).toEqual([]);
  });

  it('still takes back a refused step after the person edited during an earlier step', async () => {
    let page: ReturnType<typeof studio>;
    page = studio({ beforeSend: (name) => name === 'ui.GBTUiAddFeatureCall' && page.now().length === 1 && page.personEdits('Rename : Mine', true) });
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    const before = [...page.lists.undoStrings];
    const extrude = page.now()[1]!;
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([
          { rename: extrude.featureId, name: 'Block' },
          { move: extrude.featureId, after: null },
        ]),
      }),
    ).toMatchObject({ error: { code: 'rejected' } });
    expect(page.lists.undoStrings).toEqual(before);
  });

  it('does not widen a Ctrl+Z pressed while a step is being sent', async () => {
    let page: ReturnType<typeof studio>;
    page = studio({ beforeSend: (name) => name === 'ui.GBTUiAddFeatureCall' && page.now().length === 2 && page.undo() });
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ sketch: { on: { plane: 'front' }, entities: [{ circle: 'c', center: [0, 0], radius: 1 }] } }]),
    });
    await settle();
    // Onshape's one-entry undo took back the extrude alone, not the sketch under it.
    expect(page.features()).toHaveLength(2);
  });

  it("does not blame a step for a feature the person's edit, answered as the step waited to start, left failing", async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    const extrude = page.now()[1]!;
    page.personEditsLater('Suppress : Sketch 1', 200, (list) => (list[0]!.suppressed = true));
    expect(
      await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ rename: extrude.featureId, name: 'Block' }]) }),
    ).toHaveProperty('value');
    expect(page.features()).toEqual(['Sketch 1 (suppressed)', 'Block (failing)']);
  });

  it('stops widening Ctrl+Z once Onshape was too slow to show a step', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    page.slow(tooSlow);
    await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ rename: page.now()[1]!.featureId, name: 'Block' }]),
    });
    page.slow(0);
    // Onshape shows the rename at last, before the person presses Ctrl+Z.
    await vi.waitFor(() => expect(page.lists.undoStrings[0]).toBe('Rename : Block (Acme)'), { timeout: tooSlow });
    page.undo();
    await settle();
    page.undo();
    await settle();
    // The block step would come back whole; once unsure, Onshape's one-entry undo takes the extrude alone.
    expect(page.features()).toEqual(['Sketch 1']);
  });

  it('sends nothing when the Part Studio on screen is not the one the step was asked for in', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    expect(await changes.call('partStudio.change', { elementId: 'e2', workspaceId: 'w1', by: 'Acme', plan: plan(block) })).toMatchObject({
      error: { code: 'wrong-place', message: expect.stringContaining('changed before the step was sent') },
    });
    expect(page.sent).toEqual([]);
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) })).toHaveProperty('value');
  });

  it('refuses to move a feature after one an earlier change in the step deleted', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const { value } = (await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) })) as {
      value: { refs: Record<string, string> };
    };
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ delete: value.refs.block! }, { move: value.refs.sketch!, after: value.refs.block! }]),
    });
    expect(answer).toMatchObject({ error: { code: 'rejected', message: expect.stringContaining('is no longer in the feature list') } });
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
  });

  it('checks every change against the feature specs before sending any', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const tries = [
      [{ add: { type: 'loft' } }, 'Onshape has no feature of its own of type loft.'],
      [
        { add: { type: 'extrude', parameters: { length: '1 mm' } } },
        'extrude has no parameter length. Its parameters are entities, endBound, depth, oppositeDirection, operationType.',
      ],
      [
        { add: { type: 'extrude', parameters: { endBound: 'FAR' } } },
        "extrude's endBound has no option named FAR. Its options are Blind, Through all.",
        'not-found',
      ],
      [{ add: { type: 'extrude', parameters: { depth: true } } }, "extrude's depth takes an expression with its unit, such as '25 mm'."],
      [{ add: { type: 'extrude', parameters: { oppositeDirection: 'yes' } } }, "extrude's oppositeDirection takes true or false."],
      [{ add: { type: 'extrude', parameters: { entities: 'sketch' } } }, "extrude's entities takes a list of geometry"],
      [{ rename: 'F404_0', name: 'Block' }, 'This Part Studio has no feature or folder named F404_0.', 'not-found'],
    ] as const;
    for (const [change, message, code = 'invalid-args'] of tries) {
      expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([block[0], change]) })).toEqual({
        error: { code, message: expect.stringContaining(message) },
      });
    }
    expect(page.sent).toEqual([]);
  });

  it('refuses to change while a feature is open, in a document the person cannot edit, or outside a Part Studio', async () => {
    const go = (options: Parameters<typeof studio>[0]) =>
      onshapeChanges(studio(options).root).call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) });
    expect(await go({ editing: true })).toMatchObject({ error: { code: 'busy' } });
    expect(await go({ canEdit: false })).toMatchObject({ error: { code: 'cannot-edit' } });
    expect(await go({ elementType: 1 })).toMatchObject({ error: { code: 'wrong-place' } });
  });

  it('renames a part and gives it a material and a color as one step, which one undo takes back and one redo puts back', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ part: 'JID', name: 'Bracket', material: { name: 'Aluminum 6061', density: 2700 }, color: '#ff0000' }]),
    });
    expect(answer).toMatchObject({ value: { added: [] } });
    expect(page.sent).toEqual(['ui.GBTUiPartProperty', 'ui.GBTUiBatchPartPropertyChange', 'ui.GBTUiBatchPartPropertyChange']);
    expect(page.partsNow()).toEqual([{ name: 'Bracket', material: 'Aluminum 6061', color: [255, 0, 0], opacity: 255 }]);
    expect(page.lists.undoStrings).toEqual(['Change part appearance : Bracket (Acme)', 'Assign material : Bracket (Acme)', 'Rename part : Bracket (Acme)']);
    page.undo();
    await untilUndoShows(page, []);
    expect(page.partsNow()).toEqual([{ name: 'Part 1', material: '', color: [], opacity: 255 }]);
    page.redo();
    await settle();
    expect(page.partsNow()).toEqual([{ name: 'Bracket', material: 'Aluminum 6061', color: [255, 0, 0], opacity: 255 }]);
  });

  it("gives a part a material from Onshape's library or another by its name, as the material dialog does, reading each library once", async () => {
    const page = studio({ secondPart: true });
    const changes = onshapeChanges(page.root);
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([
        { part: 'JID', material: { name: 'Aluminum - 6061' } },
        { part: 'JKD', material: { name: 'Polyetherimide' } },
        { part: 'JKD', material: { name: 'Steel', library: 'Shop stock' } },
      ]),
    });
    expect(answer).toMatchObject({ value: {} });
    expect(page.materialOf('JID')).toMatchObject({
      id: 'Aluminum - 6061',
      name: 'Aluminum - 6061',
      libraryName: 'Onshape Material Library',
      libraryReference: { documentId: '2718281828459eacfeeda11f', elementId: '6bbab304a1f64e7d640a2d7d' },
      properties: { DENS: { name: 'DENS', value: '2700', units: 'kg/m^3', displayName: 'Density' } },
    });
    expect(page.materialOf('JKD')).toMatchObject({ name: 'Steel', libraryName: 'Shop stock', properties: { DENS: { value: '7850' } } });
    expect(page.lists.undoStrings).toEqual(['Assign material : Part 2 (Acme)', 'Assign material : Part 2 (Acme)', 'Assign material : Part 1 (Acme)']);
    expect(page.materialReads).toEqual(['6bbab304a1f64e7d640a2d7d', 'b'.repeat(24)]);
    // Already that material: nothing is sent.
    const sent = page.sent.length;
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ part: 'JID', material: { name: 'Aluminum - 6061' } }]),
      }),
    ).toMatchObject({ value: {} });
    expect(page.sent).toHaveLength(sent);
  });

  it('answers busy with the wait Onshape names when it limits material library reads, asking once', async () => {
    const limited = studio({ librariesLimited: 1 });
    const go = (page: typeof limited) =>
      onshapeChanges(page.root).call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ part: 'JID', material: { name: 'Aluminum - 6061' } }]),
      });
    expect(await go(limited)).toEqual({
      error: { code: 'busy', message: 'Onshape is limiting how often this account reads material libraries. Try again in 1 second, as Onshape asks.' },
    });
    expect(limited.materialReads).toHaveLength(1);
    expect(limited.sent).toEqual([]);
  });

  it('refuses a library or a material it cannot find, naming what is there, and sends nothing', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const go = (material: unknown) =>
      changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([
          { part: 'JID', name: 'Renamed' },
          { part: 'JID', material },
        ]),
      });
    // Only the exact name finds a material: one spelled another way is not guessed at.
    expect(await go({ name: 'Aluminum' })).toEqual({
      error: {
        code: 'not-found',
        message: expect.stringContaining('Onshape Material Library has no material named Aluminum. Its materials are Aluminum - 6061'),
      },
    });
    expect(await go({ name: 'Aluminium - 6061' })).toEqual({
      error: {
        code: 'not-found',
        message: expect.stringContaining('Onshape Material Library has no material named Aluminium - 6061. Its materials are Aluminum - 6061'),
      },
    });
    expect(await go({ name: 'Steel', library: 'Wood' })).toEqual({
      error: {
        code: 'not-found',
        message: expect.stringContaining('There is no material library named Wood. Your libraries are Onshape Material Library, Shop stock.'),
      },
    });
    expect(page.sent).toEqual([]);
    // A name read back with spaces around it is still the library's own.
    expect(await go({ name: ' Aluminum - 6061 ' })).toHaveProperty('value');
  });

  it('keeps a hidden part hidden when its color or material changes', async () => {
    // The person hid it with Onshape's own Hide.
    const page = studio({ hiddenPart: true });
    const changes = onshapeChanges(page.root);
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ part: 'JID', color: '#ff0000', material: { name: 'Oak', density: 700 } }]),
      }),
    ).toMatchObject({ value: {} });
    expect(page.partsNow()).toEqual([{ name: 'Part 1', material: 'Oak', color: [255, 0, 0], opacity: 255, hidden: true }]);
  });

  it("keeps a part's color when only its opacity changes, copies a material, and sends nothing for what a part already has", async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ part: 'JID', opacity: 0.5, material: { name: 'Oak', density: 700 } }]),
    });
    expect(page.partsNow()).toEqual([{ name: 'Part 1', material: 'Oak', color: [153, 153, 153], opacity: 128 }]);
    const sent = page.sent.length;
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ part: 'JID', opacity: 0.5, material: { from: 'JID' }, name: 'Part 1' }]),
      }),
    ).toMatchObject({ value: {} });
    expect(page.sent).toHaveLength(sent);
  });

  it('refuses a part or a material that is not there, sending nothing', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const go = (change: unknown) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([change]) });
    expect(await go({ part: 'JZZ', name: 'Nope' })).toEqual({
      error: { code: 'not-found', message: 'This Part Studio has no part named JZZ. Its parts are Part 1.' },
    });
    expect(await go({ part: 'JID', material: { from: 'JZZ' } })).toEqual({
      error: { code: 'not-found', message: 'This Part Studio has no part named JZZ. Its parts are Part 1.' },
    });
    expect(await go({ part: 'JID', material: { from: 'JID' } })).toEqual({ error: { code: 'rejected', message: 'Change 1: Part 1 has no material to copy.' } });
    expect(page.sent).toEqual([]);
  });

  it('puts features in a folder, renames it, moves a feature out and back in, and unpacks it, each read back', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const go = async (changes_: unknown[]) => {
      const answer = await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(changes_) });
      if ('error' in answer) throw new Error(answer.error.message);
      return answer.value as { refs: Record<string, string> };
    };
    const { refs } = await go(block);
    const { refs: made } = await go([{ folder: { name: 'Base', holds: [refs.block, refs.sketch], ref: 'base' } }]);
    expect(page.features()).toEqual(['Base {', 'Sketch 1', 'Extrude 1', '}']);
    expect(page.lists.undoStrings[0]).toBe('Create folder : Base (Acme)');
    const base = made.base!;
    await go([
      { rename: base, name: 'Block' },
      { move: refs.block, after: base },
    ]);
    expect(page.features()).toEqual(['Block {', 'Sketch 1', '}', 'Extrude 1']);
    await go([{ move: refs.block, into: base }]);
    expect(page.features()).toEqual(['Block {', 'Sketch 1', 'Extrude 1', '}']);
    await go([{ unpack: base }]);
    expect(page.features()).toEqual(['Sketch 1', 'Extrude 1']);
    expect(page.lists.undoStrings[0]).toBe('Unpack folder : Block (Acme)');
  });

  it('refuses a folder of features that do not sit together, and a feature change to a folder', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const go = (changes_: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(changes_) });
    const first = ((await go(block)) as { value: { refs: Record<string, string> } }).value.refs;
    await go(block);
    expect(await go([{ folder: { name: 'Gappy', holds: [first.sketch, 'Fx'] } }])).toMatchObject({ error: { code: 'not-found' } });
    const sent = page.sent.length;
    expect(await go([{ folder: { name: 'Base', holds: [first.sketch!, page.now()[3]!.featureId] } }])).toEqual({
      error: { code: 'invalid-args', message: expect.stringContaining('must sit together in the feature list') },
    });
    expect(page.sent).toHaveLength(sent);
    const folder = ((await go([{ folder: { name: 'Base', holds: [first.sketch!, first.block!], ref: 'f' } }])) as { value: { refs: Record<string, string> } })
      .value.refs.f!;
    expect(await go([{ delete: folder }])).toEqual({
      error: { code: 'invalid-args', message: `${folder} is a folder. Name a feature, or unpack the folder.` },
    });
  });

  it("copies a part's material once the part list shows an earlier change in the step, though the undo list showed it first", async () => {
    const page = studio({ secondPart: true, partsLag: 150 });
    const changes = onshapeChanges(page.root);
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([
        { part: 'JID', material: { name: 'Oak', density: 700 } },
        { part: 'JKD', material: { from: 'JID' } },
      ]),
    });
    expect(answer).toMatchObject({ value: {} });
    await settle();
    expect(page.partsNow().map((part) => part.material)).toEqual(['Oak', 'Oak']);
  });

  it("copies the last material a step gave a part, and waits on nothing else of that part's", async () => {
    const page = studio({ secondPart: true, partsLag: 150 });
    const changes = onshapeChanges(page.root);
    const step = [
      { part: 'JKD', name: 'A' },
      { part: 'JKD', name: 'B' },
      { part: 'JKD', material: { name: 'Oak', density: 700 } },
      { part: 'JKD', material: { name: 'Pine', density: 500 } },
      { part: 'JID', material: { from: 'JKD' } },
    ];
    const started = Date.now();
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) })).toMatchObject({ value: {} });
    expect(Date.now() - started).toBeLessThan(2500);
    await settle();
    expect(page.partsNow().map((part) => part.material)).toEqual(['Pine', 'Pine']);
  });

  it("sends a change the lagging part list seems to show already, once the step's earlier change to that part shows", async () => {
    const page = studio({ secondPart: true, partsLag: 150 });
    const changes = onshapeChanges(page.root);
    const step = [
      { part: 'JKD', material: { name: 'Pine', density: 500 } },
      { part: 'JKD', material: { name: 'Oak', density: 700 } },
    ];
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(step) })).toMatchObject({ value: {} });
    await settle();
    expect(page.partsNow()[1]!.material).toBe('Oak');
  });

  it('answers a step only once the part list shows it, so the next step reads the part as it is', async () => {
    const page = studio({ secondPart: true, partsLag: 150 });
    const changes = onshapeChanges(page.root);
    const go = (material: { name: string; density: number }) =>
      changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ part: 'JKD', material }]) });
    expect(await go({ name: 'Pine', density: 500 })).toMatchObject({ value: {} });
    expect(await go({ name: 'Oak', density: 700 })).toMatchObject({ value: {} });
    await settle();
    expect(page.partsNow()[1]!.material).toBe('Oak');
    expect(page.sent.filter((name) => name === 'ui.GBTUiBatchPartPropertyChange')).toHaveLength(2);
  });

  it('answers each step only once the part list shows it, though the list trails by seconds', async () => {
    const page = studio({ secondPart: true, partsLag: 2500 });
    const changes = onshapeChanges(page.root);
    const go = (material: { name: string; density: number }) =>
      changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ part: 'JKD', material }]) });
    expect(await go({ name: 'Pine', density: 500 })).toMatchObject({ value: {} });
    expect(await go({ name: 'Oak', density: 700 })).toMatchObject({ value: {} });
    expect(page.sent.filter((name) => name === 'ui.GBTUiBatchPartPropertyChange')).toHaveLength(2);
  });

  it("says a part change was made when the part list never shows it, though the person's edit came after", async () => {
    const page = studio({ partsLag: 20_000 });
    const changes = onshapeChanges(page.root);
    setTimeout(() => page.personEdits('Rename part : Mine', true), 300);
    const answer = await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ part: 'JID', name: 'Bracket' }]) });
    expect(answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('Onshape made the change, but did not show it in time') } });
    expect(answer).toMatchObject({ error: { message: expect.stringContaining('did not take back the 1 change') } });
  });

  it("cannot tell whether a part change was made when the person's edit went out with it and the part list never shows it", async () => {
    let page: ReturnType<typeof studio>;
    page = studio({ partsLag: 20_000, beforeSend: (name) => name === 'ui.GBTUiPartProperty' && page.personEdits('Rename : Mine', true) });
    const changes = onshapeChanges(page.root);
    const answer = await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ part: 'JID', name: 'Bracket' }]) });
    expect(answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('cannot tell whether it was made') } });
  });

  it('answers a taken-back part change the part list never showed only once the list shows it and then its undo, so a retry sends it again', async () => {
    const page = studio({ partsLag: 5400 });
    const changes = onshapeChanges(page.root);
    const go = () => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ part: 'JID', name: 'Bracket' }]) });
    expect(await go()).toMatchObject({ error: { code: 'rejected', message: expect.stringContaining('did not show it in time') } });
    // The list has shown the late rename and then its undo, and stays so.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(page.partsShown()).toEqual(['Part 1']);
    await go();
    expect(page.sent.filter((name) => name === 'ui.GBTUiPartProperty')).toHaveLength(2);
  });

  it('counts a take-back as shown when the part list showed the change and its undo while the undo was sent', async () => {
    // The rename shows 150 ms after the step gives up on it, and its undo 100 ms later, both before
    // the undo list shows the undo.
    const page = studio({ partsLag: 5150, undoPartsLag: 250, lag: 400 });
    const changes = onshapeChanges(page.root);
    const started = Date.now();
    const answer = await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ part: 'JID', name: 'Bracket' }]) });
    expect(answer).toMatchObject({ error: { code: 'rejected', message: expect.stringContaining('did not show it in time') } });
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it('says the tab changed when it does before the part list shows a take-back', async () => {
    const page = studio({ partsLag: 5400 });
    const changes = onshapeChanges(page.root);
    setTimeout(() => page.switchTab('e2'), 5300);
    const answer = await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ part: 'JID', name: 'Bracket' }]) });
    expect(answer).toMatchObject({
      error: { code: 'failed', message: expect.stringContaining("The tab on screen changed before Onshape's part list showed the undo") },
    });
  });

  it('answers a taken-back part change the part list showed once the list shows the part as it was', async () => {
    const page = studio({ partsLag: 300, drop: ['partstudiofolders.GBTUiCreateFolder'] });
    const changes = onshapeChanges(page.root);
    const { refs } = (
      (await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) })) as {
        value: { refs: Record<string, string> };
      }
    ).value;
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ part: 'JID', name: 'Bracket' }, { folder: { name: 'Base', holds: [refs.sketch!, refs.block!] } }]),
    });
    expect(answer).toMatchObject({ error: { code: 'rejected' } });
    expect(page.partsShown()).toEqual(['Part 1']);
  });

  it('fails, not wrong-place, when the tab changes after a change was sent and cadflow cannot tell whether it was made', async () => {
    let page: ReturnType<typeof studio>;
    page = studio({
      partsLag: 20_000,
      beforeSend: (name) => {
        if (name !== 'ui.GBTUiPartProperty') return;
        page.personEdits('Rename : Mine', true);
        page.switchTab('e2');
      },
    });
    const changes = onshapeChanges(page.root);
    const answer = await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ part: 'JID', name: 'Bracket' }]) });
    expect(answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('The tab on screen changed during the step') } });
  });

  it('says the tab changed when a change cannot read the model because no tab is on screen', async () => {
    const page = studio({ secondPart: true, partsLag: 300 });
    const changes = onshapeChanges(page.root);
    setTimeout(() => page.switchTab('none'), 100);
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([
        { part: 'JKD', material: { name: 'Pine', density: 500 } },
        { part: 'JID', material: { from: 'JKD' } },
      ]),
    });
    expect(answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('The tab on screen changed during the step') } });
  });

  it('sends nothing more once the tab on screen changed while a change waited to read the model', async () => {
    const page = studio({ secondPart: true, partsLag: 300 });
    const changes = onshapeChanges(page.root);
    setTimeout(() => page.switchTab('e2'), 100);
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([
        { part: 'JKD', material: { name: 'Pine', density: 500 } },
        { part: 'JID', material: { from: 'JKD' } },
      ]),
    });
    expect(answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('The tab on screen changed during the step') } });
    expect(page.sent.filter((name) => name === 'ui.GBTUiBatchPartPropertyChange')).toHaveLength(1);
  });

  it("copies a part's material as an earlier change in the step left it", async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const answer = await changes.call('partStudio.change', {
      elementId: 'e1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([
        { part: 'JID', material: { name: 'Oak', density: 700 } },
        { part: 'JID', material: { from: 'JID' } },
      ]),
    });
    expect(answer).toMatchObject({ value: {} });
    expect(page.partsNow()[0]!.material).toBe('Oak');
  });

  it('puts a feature last when it moves into a folder it is already in, and refuses a folder of a folder an earlier change unpacked', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root);
    const go = (changes_: unknown[]) => changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(changes_) });
    const { refs } = ((await go(block)) as { value: { refs: Record<string, string> } }).value;
    const second = ((await go(block)) as { value: { refs: Record<string, string> } }).value.refs;
    const folder = (
      (await go([{ folder: { name: 'Base', holds: [refs.sketch!, refs.block!, second.sketch!], ref: 'f' } }])) as { value: { refs: Record<string, string> } }
    ).value.refs.f!;
    expect(await go([{ move: refs.block!, into: folder }])).toMatchObject({ value: {} });
    expect(page.features()).toEqual(['Base {', 'Sketch 1', 'Sketch 2', 'Extrude 1', '}', 'Extrude 2']);
    expect(await go([{ unpack: folder }, { folder: { name: 'Again', holds: [folder] } }])).toMatchObject({
      error: { code: 'rejected', message: expect.stringContaining('is no longer in the feature list') },
    });
    expect(page.features()).toEqual(['Base {', 'Sketch 1', 'Sketch 2', 'Extrude 1', '}', 'Extrude 2']);
  });

  it('needs the material builder only for a material of the package’s own', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root, ['materialBuilder']);
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ part: 'JID', name: 'Bracket', color: '#00ff00' }]),
      }),
    ).toMatchObject({ value: {} });
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ part: 'JID', material: { name: 'Oak', density: 700 } }]),
      }),
    ).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('materialBuilder') } });
  });

  it("needs Onshape's material libraries only for a library's material", async () => {
    const page = studio();
    const changes = onshapeChanges(page.root, ['materialLibraries']);
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ part: 'JID', material: { name: 'Oak', density: 700 } }]),
      }),
    ).toMatchObject({ value: {} });
    expect(
      await changes.call('partStudio.change', {
        elementId: 'e1',
        workspaceId: 'w1',
        by: 'Acme',
        plan: plan([{ part: 'JID', material: { name: 'Aluminum - 6061' } }]),
      }),
    ).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('materialLibraries') } });
  });

  it("turns off only part changes when Onshape's part list answers no list, and keeps the rest", async () => {
    const changes = onshapeChanges(studio({ partsNotArray: true }).root);
    expect(
      await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ part: 'JID', name: 'Bracket' }]) }),
    ).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('partProperties') } });
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) })).toMatchObject({ value: {} });
  });

  it('turns off only part changes when the material builder is missing, and keeps the rest', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root, ['partProperties']);
    expect(changes.selfTest()).toContainEqual({ piece: 'partProperties', ok: false, message: 'Not found.' });
    expect(
      await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan([{ part: 'JID', name: 'Bracket' }]) }),
    ).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('partProperties') } });
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) })).toMatchObject({ value: {} });
  });

  it('refuses a step, sending nothing, when a dialog opens while it waits for Onshape to answer', async () => {
    const page = studio();
    page.dialogOpensIn(60);
    expect(await onshapeChanges(page.root).call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) })).toMatchObject({
      error: { code: 'busy' },
    });
    expect(page.sent).toEqual([]);
  });

  it('turns off only changing when a piece it needs is missing, and says which', async () => {
    const page = studio();
    const changes = onshapeChanges(page.root, ['messageClasses']);
    expect(changes.selfTest()).toContainEqual({ piece: 'messageClasses', ok: false, message: 'Not found.' });
    expect(await changes.call('partStudio.change', { elementId: 'e1', workspaceId: 'w1', by: 'Acme', plan: plan(block) })).toMatchObject({
      error: { code: 'not-available', message: expect.stringContaining('messageClasses') },
    });
    expect(onshapeChanges({ ...page.root, webpackChunkNewton: undefined }).selfTest()).toContainEqual({
      piece: 'messageClasses',
      ok: false,
      message: "Onshape's code was not found.",
    });
    expect(
      onshapeChanges(page.root)
        .selfTest()
        .every((check) => check.ok),
    ).toBe(true);
  });
});
