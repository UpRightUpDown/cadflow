/* oxlint-disable cadflow/no-wait-in-tests -- the fake Onshape page answers and fills its lists after
   lags each test sets, and these waits sit those lags out, on the fake clock set below. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planAssemblyChanges } from './assembly-changes.ts';
import { pageWorld } from './onshape-base.ts';
import { changesKit } from './onshape-changes.ts';

const onshapeChanges = (root: unknown, off: string[] = []) => {
  const world = pageWorld(root);
  for (const piece of off) world.off.set(piece, 'Not found.');
  changesKit(world);
  return world;
};

// A stand-in for the parts of Onshape's page that changing an Assembly uses. Its server keeps the
// instances, mates and connectors and an undo list the way Onshape's does, so these test the
// toolkit's own rules for an Assembly: what it sends, reads back and takes back. Whether Onshape's
// page has these shapes is checked against the real page by the assembly scenario.
type Fields = Record<string, unknown>;
type Message = Fields & { getMessageName(): string; constructEditMessage(what: string, detail: string): string };
interface Instance {
  name: string;
  at: [number, number, number];
  fixed: boolean;
  hidden: boolean;
  // The folder it is in, and its place among what is beside it.
  folder?: string;
  order: number;
  // An instance of a whole Assembly, which Onshape offers no fix for.
  assembly?: boolean;
  // The tab it comes from, and the options its configuration sets that are not the defaults.
  source?: string;
  configuration?: Record<string, string>;
  suppressed?: boolean;
  // Standard content: the parameters Onshape made it with.
  standard?: string;
  // The version of another document it comes from; none when it follows a tab of this workspace.
  version?: string;
  // From a revision, or from a version Onshape has yet to check.
  revision?: boolean;
  unchecked?: boolean;
}
interface Feature {
  featureType: 'mate' | 'mateConnector' | 'mateGroup' | 'mateRelation' | 'geometryMate' | 'widthMate';
  suppressed?: boolean;
  name: string;
  failing: string;
  parameters: Fields[];
  owner?: string;
  hidden?: boolean;
  // Where a mate holds its second side from its first, by Onshape's number for each degree of freedom.
  values?: Record<number, number>;
  // The places a mate was made between, each a hidden connector of its own unless it is one of the
  // Assembly's, as Onshape keeps them.
  sides?: Fields[];
  // The folder of the mate list it is in, and its place among what is beside it.
  folder?: string;
  order?: number;
}
// A pattern or mirror: the node at the top of the tree, with the parameters it was made with.
interface Parametric {
  name: string;
  parameters: Fields[];
  failing: string;
  seeds: string[];
  suppressed?: boolean;
}
interface State {
  instances: Record<string, Instance>;
  features: Record<string, Feature>;
  folders: Record<string, { name: string; order: number; mates?: true }>;
  parametric: Record<string, Parametric>;
  // The Assembly's own origin, hidden with its eye in the instance list.
  originHidden?: boolean;
}

// Another document the account can open: a version of it holding a configured Part Studio of
// bolts and an Assembly.
const other = {
  documentId: 'dddddddddddddddddddddddd',
  versionId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
  studio: 'eeeeeeeeeeeeeeeeeeeeeeee',
  plain: '999999999999999999999999',
  // A Part Studio whose part Onshape lists in its version, but not when asked for the tab alone.
  unlisted: '888888888888888888888888',
  assembly: 'cccccccccccccccccccccccc',
};

// Onshape's standard content as its AngularJS service answers it, live: each level of the hierarchy
// names the choices of the next, a component's parameters are solved one call at a time, and the
// content it makes comes back as a REST insertable and encoded data, read with the page's own
// reader and parser.
const catalog: Record<string, Record<string, Record<string, Record<string, string>>>> = {
  'ANSI inch': { 'Bolts & screws': { 'Hex bolts': { 'Hex bolt': 'ansi-hex-bolt' } } },
  ISO: { Nuts: { 'Hex nuts': { 'Hex flange nut ISO 4161': 'iso-flange-nut', 'Hex nut grade A & B ISO 4032': 'iso-hex-nut' } } },
};
const observable = (answer: () => unknown) => ({
  subscribe: ({ next, error }: { next: (value: unknown) => void; error: (e: unknown) => void }) => {
    const timer = setTimeout(() => {
      try {
        next(answer());
      } catch (failure) {
        error(failure);
      }
    }, 1);
    return { unsubscribe: () => clearTimeout(timer) };
  },
});
// `rateLimited` reads are refused as too many, each naming the wait `retryAfter` gives in seconds.
function standardContent(options: { rateLimited?: number; retryAfter?: string } = {}) {
  const calls: string[] = [];
  const names = (o: object | undefined) => Object.keys(o ?? {});
  let refused = 0;
  const limit = () => {
    if (refused < (options.rateLimited ?? 0)) {
      refused += 1;
      throw {
        status: 429,
        error: { message: 'Too many requests' },
        headers: { get: (name: string) => (name === 'Retry-After' ? (options.retryAfter ?? null) : null) },
      };
    }
  };
  type Q = { standard: string | null; category: string | null; types: string | null; type: string | null };
  const solved = (id: string, given: Record<string, string>) => {
    const size = ['M5', 'M6', 'M8'].includes(given.SizeId ?? '') ? given.SizeId! : 'M5';
    const finish = ['Plain', ' Zinc'].includes(given.finish ?? '') ? given.finish! : 'Plain';
    return [
      {
        parameterId: 'SizeId',
        displayName: 'Size',
        defaultValue: size,
        parameterValues: ['M5', 'M6', 'M8'],
        valueFieldType: 0,
        visible: true,
        isCustomParameter: false,
        isDrivingConfiguration: true,
      },
      {
        parameterId: 'material',
        displayName: 'Material',
        defaultValue: '{"id":"Steel"}',
        parameterValues: ['{"id":"Steel"}'],
        valueFieldType: 4,
        visible: true,
        isCustomParameter: true,
        isDrivingConfiguration: true,
      },
      {
        parameterId: 'finish',
        displayName: 'Finish',
        defaultValue: finish,
        parameterValues: ['Plain', ' Zinc'],
        valueFieldType: 0,
        visible: true,
        isCustomParameter: true,
        isDrivingConfiguration: true,
      },
      {
        parameterId: 'description',
        displayName: 'Description',
        defaultValue: given.description ?? `${id} ${size}`,
        parameterValues: [`${id} ${size}`],
        valueFieldType: 1,
        visible: true,
        isCustomParameter: true,
        isDrivingConfiguration: false,
      },
    ];
  };
  const given = (data: { parameters: { parameterId: string; defaultValue: string }[] | null }) =>
    Object.fromEntries((data.parameters ?? []).map((p) => [p.parameterId, p.defaultValue]));
  const service = {
    getHierarchy: (q: Q) =>
      observable(() => {
        calls.push('getHierarchy');
        limit();
        if (!q.standard) return { standard: names(catalog), category: names(catalog['ANSI inch']), types: [], type: [] };
        const categories = catalog[q.standard];
        if (!q.category) return { standard: null, category: names(categories), types: [], type: [] };
        const types = categories?.[q.category];
        if (!q.types) return { category: null, types: names(types), type: [] };
        const components = types?.[q.types];
        return { types: null, type: names(components), componentDocumentId: q.type ? (components?.[q.type] ?? null) : null };
      }),
    getContentForId: (id: string, data: { parameters: { parameterId: string; defaultValue: string }[] | null }) =>
      observable(() => {
        calls.push('getContentForId');
        return { parameters: solved(id, given(data)) };
      }),
    createContentForId: (id: string, data: { parameters: { parameterId: string; defaultValue: string }[] | null }) =>
      observable(() => {
        calls.push('createContentForId');
        const made = Object.fromEntries(solved(id, given(data)).map((p) => [p.parameterId, p.defaultValue]));
        const encoded = JSON.stringify({
          configuration: [{ parameterId: 'MajorDiameter', value: Number(made.SizeId!.slice(1)), expression: `${made.SizeId!.slice(1)} mm` }],
          standardContentParametersId: `${id} ${made.SizeId} ${made.finish!.trim()}`,
        });
        return { insertableComponent: { elementName: id === 'iso-flange-nut' ? 'Hex flange nut ISO 4161' : id }, insertableData: btoa(encoded) };
      }),
  };
  class Reader {
    bytes: Uint8Array;
    constructor(bytes: Uint8Array) {
      this.bytes = bytes;
    }
    extractSerializeVersion() {
      return 1;
    }
    readMessage() {
      return JSON.parse(new TextDecoder().decode(this.bytes)) as unknown;
    }
  }
  // A class with a static method, as Onshape's build has it.
  class Parser {
    static parseInsertableRestResponse(list: { elementName: string }[]) {
      return list.map((c) => make('ui.document.GBTUiInsertablePartStudio', { standard: true, source: 'standard', getInsertableName: () => c.elementName }));
    }
  }
  // The modules Onshape's build writes them in, found by their own text.
  const modules = {
    '20': new Function('return class { extractSerializeVersion(){ return 1 } readMessage(){} }'),
    '21': new Function('return class { static parseInsertableRestResponse(e){ return e } }'),
  };
  const exports: Record<string, Record<string, unknown>> = { '20': { CJP: Reader }, '21': { L: Parser } };
  return { service, modules, exports, calls };
}

let ids = 0;
function classOf(name: string) {
  const made = class {
    constructor() {
      const defaults: Record<string, () => Fields> = {
        'diff.GBTTreeEditChange': () => ({ oldNode: { nodeId: '' }, newNode: null }),
        'ui.assembly.GBTUiAssemblyInsertOccurrence': () => ({ initialTransform: {} }),
        'assembly.GBTAlignAxisTransformOccurrences': () => ({ sourceOrigin: {}, sourceZ: {}, sourceX: {}, targetOrigin: {}, targetZ: {}, targetX: {} }),
        'ui.document.GBTUiQueryInsertablesForConfiguration': () => ({ filter: {} }),
        'ui.assembly.GBTUiAssemblyRestructure': () => ({ sourceOccurrences: [], targetOccurrence: { path: [] } }),
        'ui.assembly.GBTUiCreateAssemblyFolder': () => ({ includedNodeIds: [] }),
      };
      Object.assign(this, { nodeId: `N${++ids}` }, defaults[name]?.() ?? {});
    }
  };
  Object.assign(made.prototype, {
    getMessageName: () => name,
    constructEditMessage: (what: string, detail: string) => `${what} : ${detail}`,
    clone(this: Fields) {
      return Object.assign(new made(), this);
    },
  });
  return made;
}
// A part of another document, as Onshape offers it to insert.
const plate = (source: string) =>
  make('ui.document.GBTUiInsertablePart', {
    documentId: other.documentId,
    documentVersionId: other.versionId,
    deterministicId: 'JPD',
    partName: 'Plate',
    source,
    getInsertableName: () => 'Plate',
  });
const names = [
  // Part Studio classes the toolkit also looks for in the same module.
  'ui.GBTUiAddFeatureCall',
  'ui.GBTUiFeatureSuppressionStatus',
  'ui.GBTUiReorderFeatures',
  'diff.GBTTreeEditList',
  'diff.GBTTreeEditInsertion',
  'diff.GBTTreeEditMove',
  'diff.GBTTreeEditDeletion',
  'bsedit.GBTMIndividualQuery',
  'bsedit.GBTMIndividualSketchRegionQuery',
  'bsedit.GBTMSketchCurveSegment',
  'bsedit.GBTMSketchCurve',
  'bsedit.GBTCurveGeometryLine',
  'bsedit.GBTCurveGeometryCircle',
  'bsedit.GBTMSketchConstraint',
  'bsedit.GBTMParameterString',
  'bsedit.GBTMParameterEnum',
  'bsedit.GBTMParameterQuantity',
  'bsedit.GBTMParameterBoolean',
  'diff.GBTTreeEditChange',
  'ui.GBTUiCommit',
  'ui.GBTUiCancel',
  'ui.GBTUiQuickEditFeature',
  'ui.GBTUiDeleteFeature',
  'ui.GBTUiRenameFeature',
  'ui.GBTUiUndo',
  'ui.GBTUiRedo',
  'ui.document.GBTUiQueryInsertablesForConfiguration',
  'ui.document.GBTUiInsertablePart',
  'ui.document.GBTUiInsertableAssembly',
  'ui.document.GBTUiInsertablePartStudio',
  'ui.assembly.GBTUiAssemblyUpdateInstanceConfiguration',
  'ui.GBTUiValidateExpressionCall',
  'bsedit.GBTMConfigurationParameterEnum',
  'bsedit.GBTMConfigurationParameterQuantity',
  'bsedit.GBTMConfigurationParameterBoolean',
  'bsedit.GBTMConfigurationParameterString',
  'bsedit.GBTQuantityRange',
  'fsvalue.GBTFSValueWithUnits',
  'ui.assembly.GBTUiAssemblyInsertOccurrence',
  'ui.assembly.GBTUiCreateInferencedMate',
  'ui.assembly.GBTUiAssemblyAddNode',
  'ui.assembly.GBTUiAssemblyTreeItemDefinitionRequest',
  'ui.assembly.GBTUiChangeOccurrenceFixedStatus',
  'ui.assembly.GBTUiChangeOccurrenceVisibility',
  'ui.assembly.GBTUiSetFeatureOccurrenceVisibility',
  'assembly.GBTFeatureReference',
  'assembly.GBTAlignAxisTransformOccurrences',
  'assembly.GBTOccurrence',
  'assembly.GBTMInferenceQueryWithOccurrence',
  'assembly.GBTMFeatureQueryWithOccurrence',
  'assembly.tree.GBTAssemblyTreeInstance',
  'assembly.tree.GBTAssemblyTreeFolder',
  'assembly.tree.GBTAssemblyTreeOrigin',
  'assembly.tree.GBTAssemblyTreeMate',
  'assembly.tree.GBTAssemblyTreeMateConnector',
  'assembly.GBTMMate',
  'assembly.GBTMMateConnector',
  'assembly.GBTMGeometryMate',
  'assembly.GBTMWidthMate',
  'assembly.GBTMPartStudioMateConnectorQuery',
  'ui.assembly.GBTUiAssemblyReorderMates',
  'bsedit.GBTMParameterNullableQuantity',
  'ui.GBTUiBatchPartPropertyChange',
  'ui.GBTUiPartProperty',
  'partstudiofolders.GBTUiCreateFolder',
  'partstudiofolders.GBTUiDeleteFolder',
  'ui.assembly.GBTUiCreateAssemblyFolder',
  'ui.assembly.GBTUiAssemblyRestructure',
  'assembly.GBTMMateGroup',
  'assembly.GBTAssemblyPattern',
  'assembly.GBTMAssemblyPatternFeature',
  'assembly.mirror.GBTAssemblyMirror',
  'assembly.mirror.GBTMAssemblyMirrorFeature',
  'assembly.GBTMIndividualOccurrenceQuery',
  'assembly.GBTMIndividualQueryWithOccurrence',
  'assembly.GBTMParameterQueryWithOccurrenceList',
  'ui.assembly.GBTUiCreateMateConnector',
  'assembly.tree.GBTAssemblyTreeParametricInstance',
  'assembly.GBTMMateRelation',
  'assembly.GBTAssemblyReplicate',
  'assembly.GBTMAssemblyReplicateFeature',
  'assembly.GBTUiAssemblySetMateValuesRequest',
  'assembly.GBTAssemblyMateValue',
  'ui.assembly.GBTUiUpdateExternalReferences',
  'ui.externalreference.GBTChangeReferenceItem',
  'ui.externalreference.GBTChangeReferenceMatchVersion',
  'ui.externalreference.GBTChangeReferenceToVersion',
  'ui.assembly.GBTUiBeginOperation',
  'ui.assembly.GBTUiAssemblyReplace',
];
const classes = new Map(names.map((name) => [name, classOf(name)]));
const make = (name: string, fields: Fields = {}) => Object.assign(new (classes.get(name)!)(), fields) as Message;
const mateSpec = {
  parameters: [{ parameterId: 'mateType', options: ['SLIDER', 'CYLINDRICAL', 'REVOLUTE', 'PIN_SLOT', 'PLANAR', 'BALL', 'FASTENED', 'PARALLEL'] }],
};
// A mate's parameters as Onshape makes them: each limit a quantity that may be no limit.
const limitIds = ['X', 'Y', 'Z', 'AxialX', 'AxialY', 'AxialZ'].flatMap((axis) => [`limit${axis}Min`, `limit${axis}Max`]);
const mateParameters = (type: string) => [
  make('bsedit.GBTMParameterEnum', { parameterId: 'mateType', value: type }),
  make('assembly.GBTMParameterQueryWithOccurrenceList', { parameterId: 'mateConnectorsQuery', queries: [] }),
  make('bsedit.GBTMParameterBoolean', { parameterId: 'mateOffsetEnabled', value: false }),
  ...['X', 'Y', 'Z'].map((axis) =>
    make('bsedit.GBTMParameterQuantity', { parameterId: `mateOffsetDistance${axis}`, expression: '0 mm', value: 0, units: 'millimeter' }),
  ),
  make('bsedit.GBTMParameterEnum', { parameterId: 'rotationType', value: 'ABOUT_X' }),
  make('bsedit.GBTMParameterQuantity', { parameterId: 'rotation', expression: '0 deg', value: 0, units: 'degree' }),
  make('bsedit.GBTMParameterBoolean', { parameterId: 'limitsEnabled', value: false }),
  ...[...limitIds, 'limitEulerConeAngleMax'].map((id) =>
    make('bsedit.GBTMParameterNullableQuantity', { parameterId: id, isNull: true, value: 0, units: 'inch', expression: '' }),
  ),
  make('bsedit.GBTMParameterBoolean', { parameterId: 'primaryAxisAlignment', value: false }),
  make('bsedit.GBTMParameterEnum', { parameterId: 'secondaryAxisAlignment', value: 'PLUS_X' }),
];
const value = (parameterId: string, className: string, fields: Fields) => ({
  parameterId,
  getDefaultValueWithUniqueId: () => make(className, { parameterId, ...fields }),
});
const flag = (parameterId: string) => value(parameterId, 'bsedit.GBTMParameterBoolean', { value: false });
// The configuration inputs of each Part Studio that has any: Sizes has a list, Gauges one of each kind.
const size = () =>
  make('bsedit.GBTMConfigurationParameterEnum', {
    parameterId: 'List_size',
    parameterName: 'Size',
    enumName: 'List_size_conf',
    defaultValue: 'Small',
    options: [
      { option: 'Small', optionName: 'Small' },
      { option: 'Large', optionName: 'Large' },
    ],
  });
const inputs: Record<string, () => Message[]> = {
  p3: () => [size()],
  p4: () => [
    size(),
    make('bsedit.GBTMConfigurationParameterQuantity', {
      parameterId: 'Length',
      parameterName: 'Length',
      quantityType: 3,
      rangeAndDefault: make('bsedit.GBTQuantityRange', { units: 'millimeter', minValue: 10, maxValue: 500, defaultValue: 100 }),
    }),
    make('bsedit.GBTMConfigurationParameterQuantity', {
      parameterId: 'Count',
      parameterName: 'Count',
      quantityType: 1,
      rangeAndDefault: make('bsedit.GBTQuantityRange', { units: '', minValue: 1, maxValue: 10, defaultValue: 2 }),
    }),
    make('bsedit.GBTMConfigurationParameterBoolean', { parameterId: 'Threaded', parameterName: 'Threaded', defaultValue: false }),
    make('bsedit.GBTMConfigurationParameterString', { parameterId: 'Note', parameterName: 'Note', defaultValue: '' }),
  ],
};
// What Onshape works expressions out to, in meters.
const expressions: Record<string, number> = { '3/2 in + 2 in': 0.0889, 'max(100 mm, 200 mm)': 0.2, '20 in + 20 in': 1.016 };
// What an instance's configuration keeps of each value, as text: a quantity's expression.
const kept = (parameters: Fields[]) =>
  Object.fromEntries(
    parameters
      .filter((p) => p.value !== 'Small')
      .map((p) => [
        String(p.parameterId),
        String((p as { getMessageName?: () => string }).getMessageName?.() === 'bsedit.GBTMParameterQuantity' ? p.expression : p.value),
      ]),
  );
// An instance's definition holds each value as FeatureScript does: a length in meters, made by
// multiplying, or by dividing when `divide` says so, as Onshape may.
const held = (input: Message | undefined, value: string, divide = false) => {
  const kind = input?.getMessageName();
  if (kind === 'bsedit.GBTMConfigurationParameterQuantity' && (input!.rangeAndDefault as Fields).units) {
    if (value in expressions) return make('fsvalue.GBTFSValueWithUnits', { value: expressions[value] });
    const [n, unit] = value.split(' ');
    const size = ({ mm: 0.001, in: 0.0254 } as Record<string, number>)[unit!]!;
    return make('fsvalue.GBTFSValueWithUnits', { value: divide ? Number(n) / (1 / size) : Number(n) * size });
  }
  if (kind === 'bsedit.GBTMConfigurationParameterQuantity') return { value: Number(value) };
  if (kind === 'bsedit.GBTMConfigurationParameterBoolean') return { value: value === 'true' };
  return { typeTag: `${String(input?.parameterId)}_conf`, value };
};
// The degrees of freedom Onshape lets each kind of mate move by: x, y, z and the turn about z.
const freedomsOf: Record<string, number[]> = {
  SLIDER: [2],
  REVOLUTE: [3],
  CYLINDRICAL: [2, 3],
  PIN_SLOT: [0, 3],
  PLANAR: [0, 1, 3],
  PARALLEL: [0, 1, 2, 3],
  FASTENED: [],
  BALL: [],
};
const typeNames = ['SLIDER', 'CYLINDRICAL', 'REVOLUTE', 'PIN_SLOT', 'PLANAR', 'BALL', 'FASTENED', 'PARALLEL'];
const typeTitle = (type: string) => `${type[0]}${type.slice(1).toLowerCase().replace(/_/g, ' ')}`;
// An Assembly's own features, as their specs describe them: each parameter makes its own default.
const queries = (parameterId: string) => ({
  parameterId,
  getDefaultValueWithUniqueId: () => make('assembly.GBTMParameterQueryWithOccurrenceList', { parameterId, queries: [] }),
});
const assemblySpecs = [
  { featureType: 'mateGroup', featureTypeName: 'Group', parameters: [queries('occurrencesQuery')] },
  {
    featureType: 'pattern',
    featureTypeName: 'Pattern',
    parameters: [
      { parameterId: 'patternType', getDefaultValueWithUniqueId: () => make('bsedit.GBTMParameterEnum', { parameterId: 'patternType', value: 'LINEAR' }) },
      queries('seeds'),
      queries('direction'),
      queries('axis'),
      {
        parameterId: 'distance',
        getDefaultValueWithUniqueId: () =>
          make('bsedit.GBTMParameterQuantity', { parameterId: 'distance', expression: '25 mm', value: 25, units: 'millimeter' }),
      },
      {
        parameterId: 'angle',
        getDefaultValueWithUniqueId: () => make('bsedit.GBTMParameterQuantity', { parameterId: 'angle', expression: '360 deg', value: 360, units: 'degree' }),
      },
      {
        parameterId: 'instanceCount',
        getDefaultValueWithUniqueId: () => make('bsedit.GBTMParameterQuantity', { parameterId: 'instanceCount', expression: '2', value: 2 }),
      },
    ],
  },
  { featureType: 'assemblyMirror', featureTypeName: 'Mirror', parameters: [queries('seedInstances'), queries('mirrorPlane')] },
  {
    featureType: 'mateRelation',
    featureTypeName: 'Relation',
    parameters: [
      { parameterId: 'relationType', getDefaultValueWithUniqueId: () => make('bsedit.GBTMParameterEnum', { parameterId: 'relationType', value: 'GEAR' }) },
      queries('matesQuery'),
      {
        parameterId: 'relationRatio',
        getDefaultValueWithUniqueId: () => make('bsedit.GBTMParameterQuantity', { parameterId: 'relationRatio', expression: '1', value: 1, units: '' }),
      },
      {
        parameterId: 'relationLength',
        getDefaultValueWithUniqueId: () => make('bsedit.GBTMParameterQuantity', { parameterId: 'relationLength', expression: '1 in', value: 1, units: 'inch' }),
      },
      {
        parameterId: 'reverseDirection',
        getDefaultValueWithUniqueId: () => make('bsedit.GBTMParameterBoolean', { parameterId: 'reverseDirection', value: false }),
      },
    ],
  },
  { featureType: 'replicate', featureTypeName: 'Replicate', parameters: [queries('seedInstances'), queries('seedMate'), queries('targetInstances')] },
  {
    featureType: 'mateConnector',
    featureTypeName: 'Mate connector',
    parameters: [
      value('originType', 'bsedit.GBTMParameterEnum', { value: 'ON_ENTITY' }),
      queries('originQuery'),
      queries('originAdditionalQuery'),
      flag('realign'),
      queries('primaryAxisQuery'),
      queries('secondaryAxisQuery'),
      flag('transform'),
      ...['X', 'Y', 'Z'].map((axis) => value(`translation${axis}`, 'bsedit.GBTMParameterQuantity', { expression: '0 mm', value: 0, units: 'millimeter' })),
      value('rotationType', 'bsedit.GBTMParameterEnum', { value: 'ABOUT_Z' }),
      value('rotation', 'bsedit.GBTMParameterQuantity', { expression: '0 deg', value: 0, units: 'degree' }),
      flag('flipPrimary'),
      value('secondaryAxisType', 'bsedit.GBTMParameterEnum', { value: 'PLUS_X' }),
    ],
  },
  {
    featureType: 'geometryMate',
    featureTypeName: 'Tangent',
    parameters: [queries('firstEntityQuery'), queries('secondEntityQuery'), flag('autoExtend'), flag('flipAlignment')],
  },
  { featureType: 'widthMate', featureTypeName: 'Width', parameters: [queries('tabMateConnectorsQuery'), queries('widthMateConnectorsQuery')] },
].map((gbtSpec) => ({ gbtSpec }));

// How many times a version of another document has been read for its inputs.
let versionReads = 0;
// What an instance takes from the insertable it is made from: its name, numbered as Onshape numbers
// it, its source and configuration, and the parameters standard content was made with.
function sourceOf(insertables: Message[], message: Fields, number: number): Omit<Instance, 'at' | 'fixed' | 'hidden' | 'order'> {
  const offer = insertables[0]! as Message & { standard?: boolean; getInsertableName(): string };
  const whole = offer.getMessageName() === 'ui.document.GBTUiInsertableAssembly';
  const name = `${whole ? 'Assembly 2' : offer.standard ? offer.getInsertableName() : 'Part 1'} <${number}>`;
  const configuration = kept(message.configuration as Fields[]);
  return {
    name,
    ...(whole ? { assembly: true } : {}),
    source: String((offer as Fields).source ?? 'p1'),
    configuration,
    ...(message.standardContentParametersId ? { standard: String(message.standardContentParametersId) } : {}),
  };
}

function assembly(
  options: {
    without?: string[];
    refuseConfiguration?: boolean;
    // Onshape takes a change of a configuration and changes nothing.
    keepConfiguration?: boolean;
    refuse?: string[];
    secondPart?: boolean;
    compositePart?: boolean;
    failingInside?: boolean;
    modelLag?: number;
    viewLag?: number;
    versionLag?: number;
    viewGoneAfter?: string;
    unreadable?: boolean;
    onRead?: (count: number) => void;
    onRefuse?: () => void;
    onSend?: (name: string) => void;
    listLag?: number;
    rateLimited?: number;
    retryAfter?: string;
    refuseReplace?: boolean;
    divide?: boolean;
  } = {},
) {
  const sent: string[] = [];
  let state: State = { instances: {}, features: {}, folders: {}, parametric: {} };
  const entries: { description: string; after: State }[] = [];
  let at = 0;
  let pending: { node: Message; owner: string } | null = null;
  // An operation open on the server, such as Replace instance's, and the model before it.
  let operation: { id: string; before: State } | null = null;
  let operationInProgress = false;
  const copy = (s: State): State =>
    structuredClone({
      instances: s.instances,
      folders: s.folders,
      features: Object.fromEntries(Object.entries(s.features).map(([k, f]) => [k, { ...f, parameters: [] }])),
      parametric: Object.fromEntries(Object.entries(s.parametric).map(([k, f]) => [k, { ...f, parameters: [] }])),
      originHidden: s.originHidden,
    }) as State;
  // structuredClone drops classes, so parameters are copied by hand.
  const snapshot = (s: State): State => {
    const c = copy(s);
    for (const [k, f] of Object.entries(s.features)) c.features[k]!.parameters = f.parameters.map((p) => (p as { clone(): Fields }).clone());
    for (const [k, f] of Object.entries(s.parametric)) c.parametric[k]!.parameters = f.parameters;
    return c;
  };
  const lists = { undoStrings: [] as string[], redoStrings: [] as string[] };
  const show = () => {
    const next = {
      undoStrings: entries
        .slice(0, at)
        .map((e) => e.description)
        .toReversed(),
      redoStrings: entries.slice(at).map((e) => e.description),
    };
    if (options.listLag) setTimeout(() => Object.assign(lists, next), options.listLag);
    else Object.assign(lists, next);
  };
  // The model's version, which every edit and undo moves, and what the 3D view shows of each
  // instance with the version it shows, which can trail the undo list.
  let version = 0;
  let modelVersion = 'v0';
  let shown: Record<string, Instance> = {};
  let shownVersion = 'v0';
  let viewGone = false;
  const view = () => {
    const [now, at] = [structuredClone(state.instances), `v${++version}`];
    const apply = () => ([shown, shownVersion] = [now, at]);
    if (options.viewLag) setTimeout(apply, options.viewLag);
    else apply();
    if (options.versionLag) setTimeout(() => (modelVersion = at), options.versionLag);
    else modelVersion = at;
  };
  const record = (description: string) => {
    entries.splice(at, entries.length - at, { description, after: snapshot(state) });
    at = entries.length;
    show();
    view();
  };
  // Onshape shows its undo list before the model it undid.
  const restore = () => {
    const back = snapshot(at === 0 ? { instances: {}, features: {}, folders: {}, parametric: {} } : entries[at - 1]!.after);
    show();
    const apply = () => {
      state = back;
      view();
    };
    if (options.modelLag) setTimeout(apply, options.modelLag);
    else apply();
  };
  // Where a mate query points, or why Onshape cannot resolve it.
  const resolve = (q: Fields): [number, number, number] | string => {
    if (q.getMessageName && (q as Message).getMessageName() === 'assembly.GBTMFeatureQueryWithOccurrence') {
      if (q.featureId === 'Origin') return q.queryData ? [0, 0, 0] : 'Mate cannot resolve mate connectors.';
      // A connector made in the Assembly an instance is of, which sits at the instance here.
      const inside = (q.path as string[])[0];
      if (inside) return state.instances[inside]?.at ?? 'Mate cannot resolve mate connectors.';
      const f = state.features[String(q.featureId)];
      if (!f || f.featureType !== 'mateConnector') return 'Mate cannot resolve mate connectors.';
      const offset = f.parameters.filter((p) => String(p.parameterId).startsWith('translation')).map((p) => Number.parseFloat(String(p.expression)) / 1000);
      return (f.owner ? state.instances[f.owner]!.at : [0, 0, 0]).map((v, i) => v + (offset[i] ?? 0)) as [number, number, number];
    }
    const id = (q.path as string[])[0]!;
    return state.instances[id] ? state.instances[id].at : 'Failed to resolve the instance for mate.';
  };
  let reads = 0;
  // Writes sent while a call of the person's still waited on Onshape.
  const overlapping: string[] = [];
  const server = (message: Message): unknown => {
    const name = message.getMessageName();
    sent.push(name);
    options.onSend?.(name);
    if (waitingPromises.person && typeof message.editDescription === 'string') overlapping.push(name);
    if (name === options.viewGoneAfter) setTimeout(() => (viewGone = true), 0);
    if (options.refuse?.includes(name)) {
      options.onRefuse?.();
      return { error: 'Onshape refused this on purpose.' };
    }
    const s = state;
    switch (name) {
      case 'ui.document.GBTUiQueryInsertablesForConfiguration': {
        const from = String(message.sourceElementId);
        // Another document, as Onshape answers it: never with its Part Studio's inputs, and with a
        // configured Part Studio's parts only for a configuration, whose unknown inputs it ignores.
        if (message.sourceDocumentId) {
          if (
            message.sourceDocumentId !== other.documentId ||
            message.sourceVersionId !== other.versionId ||
            ![other.studio, other.plain, other.unlisted, other.assembly].includes(from)
          ) {
            throw new Error('Onshape encountered a problem with your last operation. If the problem persists, contact support.');
          }
          const where = { documentId: other.documentId, documentVersionId: other.versionId };
          if (from === other.assembly)
            return { contents: [make('ui.document.GBTUiInsertableAssembly', { ...where, source: from, getInsertableName: () => 'Gearbox' })] };
          // A Part Studio with no inputs holds its parts inside its own offer.
          if (from === other.plain || from === other.unlisted) {
            const children = from === other.plain ? [plate(from)] : [];
            return { contents: [make('ui.document.GBTUiInsertablePartStudio', { ...where, configurationParameters: [], children })] };
          }
          const options = (message.configuration as Fields[]).filter((p) => p.parameterId === 'List_bolt').map((p) => String(p.value));
          const parts =
            options.length === 1 && ['M3', 'M4'].includes(options[0]!)
              ? [make('ui.document.GBTUiInsertablePart', { ...where, deterministicId: 'JHD', partName: 'Bolt', source: from, getInsertableName: () => 'Bolt' })]
              : [];
          return {
            contents: [
              ...((message.configuration as Fields[]).length > 0 && options.length !== 1 ? [] : parts),
              ...((message.configuration as Fields[]).length === 0
                ? [make('ui.document.GBTUiInsertablePartStudio', { ...where, configurationParameters: [] })]
                : []),
            ],
          };
        }
        const studio = make('ui.document.GBTUiInsertablePartStudio', { configurationParameters: inputs[from]?.() ?? [] });
        // A configured Part Studio offers its parts only for a configuration that sets every input, as Onshape's does.
        const configured = (message.configuration as Fields[]).length === (inputs[from]?.().length ?? 0);
        return {
          contents: [
            ...((message.filter as Fields).includePartStudios && from.startsWith('p') ? [studio] : []),
            ...(['p1', 'p3', 'p4'].includes(from) && configured
              ? [
                  make('ui.document.GBTUiInsertablePart', { deterministicId: 'JID', partName: 'Part 1', source: from, getInsertableName: () => 'Part 1' }),
                  ...(options.secondPart
                    ? [make('ui.document.GBTUiInsertablePart', { deterministicId: 'JJD', partName: 'Part 2', source: from, getInsertableName: () => 'Part 2' })]
                    : []),
                  // A composite part is offered as a part, but only to a read that asks for them.
                  ...(options.compositePart && (message.filter as Fields).includeCompositeParts
                    ? [make('ui.document.GBTUiInsertablePart', { deterministicId: 'JKD', partName: 'Motor', source: from, getInsertableName: () => 'Motor' })]
                    : []),
                ]
              : []),
            ...(from === 'a2' ? [make('ui.document.GBTUiInsertableAssembly', { getInsertableName: () => 'Assembly 2' })] : []),
          ],
        };
      }
      case 'ui.assembly.GBTUiAssemblyInsertOccurrence': {
        const id = `M${++ids}`;
        const t = message.initialTransform as Record<string, number>;
        s.instances[id] = {
          at: [t.m03!, t.m13!, t.m23!],
          fixed: false,
          hidden: false,
          order: ++ids,
          ...sourceOf(message.insertables as Message[], message, Object.keys(s.instances).length + 1),
        };
        record(String(message.editDescription));
        return { error: '', insertedOccurrences: [{ path: [id] }] };
      }
      // Replace instance, inside its operation: the instance keeps its id, place and mates, and takes
      // the new source, as do the others of the same source with `allOccurrences`.
      case 'ui.assembly.GBTUiBeginOperation':
        operation = { id: String(message.operationId), before: snapshot(s) };
        return undefined;
      case 'ui.assembly.GBTUiAssemblyReplace': {
        if (!operation) return { errorEnum: 1, error: 'No operation is open.' };
        if (options.refuseReplace) return { errorEnum: 848, error: 'Cannot replace instances in subassemblies.' };
        const id = ((message.toReplace as Fields[])[0]!.path as string[])[0]!;
        const seed = s.instances[id];
        if (!seed) return { errorEnum: 846, error: 'No instance to replace.' };
        const same = (i: Instance) =>
          i.source === seed.source && JSON.stringify(i.configuration) === JSON.stringify(seed.configuration) && i.standard === seed.standard;
        const targets = message.allOccurrences ? Object.entries(s.instances).filter(([, i]) => same(i)) : [[id, seed] as const];
        for (const [key, target] of targets) {
          const { assembly: _assembly, standard: _standard, ...kept } = target;
          s.instances[key] = { ...kept, ...sourceOf([message.replaceInsertable as Message], message, Number(/<(\d+)>/.exec(target.name)![1])) };
        }
        return { errorEnum: 0, error: '' };
      }
      case 'ui.assembly.GBTUiCreateInferencedMate': {
        const id = `F${++ids}`;
        // Not added yet: Onshape answers the new mate, which the commit after it adds.
        if (message.addToModel === false) {
          const type = typeNames[Number(message.mateType)]!;
          const node = make('assembly.GBTMMate', {
            featureId: id,
            nodeId: id,
            featureType: 'mate',
            name: `${typeTitle(type)} 1`,
            parameters: mateParameters(type),
            queries: message.queries,
          });
          return { error: '', newMate: node };
        }
        const [first, second] = (message.queries as Fields[]).map(resolve);
        // A mate between two places on one instance holds nothing.
        const owners = (message.queries as Fields[]).map((q) => (q.featureId ? s.features[String(q.featureId)]?.owner : (q.path as string[])[0]));
        const failing =
          typeof first === 'string' ? first : typeof second === 'string' ? second : owners[0] === owners[1] ? 'Mate cannot resolve mate connectors.' : '';
        const type = typeNames[Number(message.mateType)]!;
        // A fastened mate brings the first side's instance to the second side.
        if (!failing && type === 'FASTENED') s.instances[((message.queries as Fields[])[0]!.path as string[])[0]!]!.at = second as [number, number, number];
        s.features[id] = {
          featureType: 'mate',
          name: `${type[0]}${type.slice(1).toLowerCase()} ${Object.keys(s.features).length + 1}`,
          failing,
          parameters: mateParameters(type),
          hidden: true,
        };
        record(String(message.editDescription));
        return { error: '', newMate: { featureId: id } };
      }
      case 'ui.assembly.GBTUiAssemblyAddNode':
        pending = { node: message.node as Message, owner: String((message.node as Fields).owner) };
        return undefined;
      case 'ui.GBTUiCommit': {
        if (operation && message.featureNodeId === operation.id) {
          operation = null;
          record(String(message.editDescription));
          return {};
        }
        const node = pending?.node;
        // A pattern's, mirror's or replicate's own feature is inside the node that was added.
        const inner = (node?.patternFeature ?? node?.mirrorFeature ?? node?.replicateFeature) as Message | undefined;
        if (!node || (inner ?? node).nodeId !== message.featureNodeId) return undefined;
        const parameters = ((inner ?? node).parameters as Fields[]) ?? [];
        const named = (id: string) => parameters.find((p) => p.parameterId === id);
        const paths = (id: string) => ((named(id)?.queries as Fields[] | undefined) ?? []).map((q) => (q.path as string[])[0]!);
        if (inner) {
          // A pattern fails on a seed that is not there; a mirror on a plane it never got; a
          // replicate on a mate to match that it was not given.
          const kind = inner.getMessageName();
          const seeds = paths(kind.includes('Pattern') ? 'seeds' : 'seedInstances');
          const failing =
            kind.includes('Mirror') && !named('mirrorPlane')?.filled
              ? 'Mirror plane is missing.'
              : kind.includes('Replicate') && ((named('seedMate')?.queries as Fields[] | undefined) ?? []).length === 0
                ? 'Missing mate to be matched.'
                : '';
          s.parametric[`P${++ids}`] = { name: `${String(inner.name)} ${Object.keys(s.parametric).length + 1}`, parameters, failing, seeds };
        } else if (node.getMessageName() === 'assembly.GBTMMateRelation') {
          // A gear turns one mate with another: Onshape builds one only between mates that turn.
          const type = String(named('relationType')!.value);
          const turns = ((named('matesQuery')!.queries as Fields[]) ?? []).every((q) =>
            ['REVOLUTE', 'CYLINDRICAL'].includes(String(s.features[String(q.featureId)]?.parameters[0]!.value)),
          );
          const failing = type === 'GEAR' && !turns ? 'Gear relations require two rotational degrees of freedom.' : '';
          s.features[String(node.featureId)] = { featureType: 'mateRelation', name: `Relation ${Object.keys(s.features).length + 1}`, failing, parameters };
        } else if (node.getMessageName() === 'assembly.GBTMMateGroup') {
          s.features[String(node.featureId)] = {
            featureType: 'mateGroup',
            name: `Group ${Object.keys(s.features).length + 1}`,
            failing: paths('occurrencesQuery').length < 2 ? 'A group needs two instances.' : '',
            parameters,
          };
        } else if (node.getMessageName() === 'assembly.GBTMMate') {
          const queries = node.queries as Fields[];
          const [first, second] = queries.map(resolve);
          // A mate between two places on one instance holds nothing.
          const owners = queries.map((q) => (q.featureId ? s.features[String(q.featureId)]?.owner : (q.path as string[])[0]));
          const type = String(named('mateType')!.value);
          const turned =
            named('mateOffsetEnabled')!.value === true &&
            named('rotationType')!.value === 'ABOUT_Z' &&
            Number.parseFloat(String(named('rotation')!.expression)) !== 0 &&
            ['REVOLUTE', 'PLANAR', 'PIN_SLOT'].includes(type);
          const failing =
            typeof first === 'string'
              ? first
              : typeof second === 'string'
                ? second
                : owners[0] === owners[1]
                  ? 'Mate cannot resolve mate connectors.'
                  : turned
                    ? 'Invalid rotation type.'
                    : '';
          // A fastened mate brings the first side's instance to the second side.
          if (!failing && type === 'FASTENED' && owners[0]) s.instances[owners[0]]!.at = second as [number, number, number];
          const sides = queries.map((q) => ({ ...q, kind: (q as Message).getMessageName() }));
          s.features[String(node.featureId)] = {
            featureType: 'mate',
            name: `${typeTitle(type)} ${Object.keys(s.features).length + 1}`,
            failing,
            parameters,
            sides,
            hidden: true,
          };
        } else if (node.getMessageName() === 'assembly.GBTMGeometryMate' || node.getMessageName() === 'assembly.GBTMWidthMate') {
          const tangent = node.getMessageName() === 'assembly.GBTMGeometryMate';
          const filled = tangent
            ? paths('firstEntityQuery').length === 1 && paths('secondEntityQuery').length === 1
            : paths('tabMateConnectorsQuery').length === 2 && paths('widthMateConnectorsQuery').length === 2;
          s.features[String(node.featureId)] = {
            featureType: tangent ? 'geometryMate' : 'widthMate',
            name: `${tangent ? 'Tangent' : 'Width'} ${Object.keys(s.features).length + 1}`,
            failing: filled ? '' : 'Select entities.',
            parameters,
            hidden: true,
          };
        } else {
          const origin = (named('originQuery')?.queries as Fields[] | undefined)?.[0];
          const owner = origin && Array.isArray(origin.path) ? (origin.path as string[])[0] : undefined;
          s.features[String(node.featureId)] = {
            featureType: 'mateConnector',
            name: `Mate connector ${Object.keys(s.features).length + 1}`,
            failing: origin ? '' : 'Select an origin.',
            parameters,
            ...(owner ? { owner } : {}),
          };
        }
        pending = null;
        record(String(message.editDescription));
        return {};
      }
      // A plane for the feature open for editing: Onshape makes a hidden mate connector and fills the parameter.
      case 'ui.assembly.GBTUiCreateMateConnector': {
        const inner = (pending?.node.mirrorFeature ?? pending?.node.patternFeature ?? pending?.node) as Fields | undefined;
        const parameter = (inner?.parameters as Fields[] | undefined)?.find((p) => p.parameterId === message.parameterId);
        if (!parameter) return { error: 'No feature is open for editing.' };
        parameter.filled = (message.inferenceQuery as Fields | undefined)?.path ?? true;
        // A width mate's side: a hidden connector of its own at the place picked.
        if (Array.isArray(parameter.queries)) parameter.queries = [...parameter.queries, message.inferenceQuery];
        return { newFeatureId: `F${++ids}` };
      }
      case 'ui.GBTUiFeatureSuppressionStatus': {
        for (const id of message.nodeIds as string[]) (s.instances[id] ?? s.features[id] ?? s.parametric[id])!.suppressed = Boolean(message.suppress);
        record(String(message.editDescription));
        return {};
      }
      case 'ui.GBTUiCancel':
        if (operation && message.featureNodeId === operation.id) {
          state = operation.before;
          operation = null;
          view();
        }
        pending = null;
        return {};
      // Onshape's Set mate value. A value it cannot apply, such as one beyond what the solve can
      // reach, still makes an undo entry, and answers its refusal.
      case 'assembly.GBTUiAssemblySetMateValuesRequest': {
        for (const edited of message.editedMateValues as Fields[]) {
          const f = s.features[String((edited.mateFeatureQuery as Fields).featureId)]!;
          const values = edited.dofValues as Record<number, number>;
          const allowed = freedomsOf[String(f.parameters[0]!.value)]!;
          if (Object.entries(values).some(([dof, value]) => !allowed.includes(Number(dof)) || (Number(dof) < 3 && Math.abs(value) > 1))) {
            record(String(message.editDescription));
            return { errorEnum: 625, error: 'Value cannot be applied.' };
          }
          f.values = { ...f.values, ...values };
        }
        record(String(message.editDescription));
        return { errorEnum: 0, error: '' };
      }
      // Onshape's own check of an expression, in meters: these are read, and any other is not.
      case 'ui.GBTUiValidateExpressionCall': {
        const n = expressions[String(((message.featureChange as Fields).newNode as Fields).expression)];
        return n === undefined
          ? { validationError: 277, evaluatedValue: 0, expressionValidationError: 'Syntax error in expression.' }
          : { validationError: 0, evaluatedValue: n, expressionValidationError: '' };
      }
      case 'ui.assembly.GBTUiAssemblyTreeItemDefinitionRequest': {
        options.onRead?.(++reads);
        if (options.unreadable && entries.some((e) => e.description.startsWith('Edit'))) return { error: 'Onshape could not read it.' };
        // An instance's definition carries its source's inputs and the options its configuration sets.
        const instance = s.instances[String(message.nodeId)];
        if (instance) {
          const values = Object.fromEntries(
            Object.entries(instance.configuration ?? {}).map(([id, value]) => [
              id,
              held(
                inputs[instance.source ?? '']?.().find((i) => i.parameterId === id),
                value,
                options.divide,
              ),
            ]),
          );
          return {
            node: {},
            computedData: {
              configurationParameters: inputs[instance.source ?? '']?.() ?? [],
              elementReference: { fullElementId: { microversionIdAndConfiguration: { configurationParameterIdToValue: values } } },
            },
          };
        }
        const f = s.features[String(message.nodeId)]!;
        // Onshape's answer leaves the face, edge or vertex out of every query, as seen live.
        const strip = (q: Fields) => Object.assign((q as { clone(): Fields }).clone(), Array.isArray(q.deterministicIds) ? { deterministicIds: [] } : {});
        const parameters = f.parameters.map((p) =>
          Object.assign((p as { clone(): Fields }).clone(), Array.isArray(p.queries) ? { queries: (p.queries as Fields[]).map(strip) } : {}),
        );
        // A mate's sides are its own hidden connectors, but for connectors of the Assembly.
        const hidden = (f.sides ?? []).map((side, i) =>
          side.kind === 'assembly.GBTMFeatureQueryWithOccurrence' && side.featureId !== 'Origin'
            ? null
            : {
                featureId: `${String(message.nodeId)}.h${i}`,
                featureType: 'mateConnector',
                parameters: [
                  make('assembly.GBTMParameterQueryWithOccurrenceList', { parameterId: 'originQuery', queries: [strip(make(String(side.kind), side))] }),
                ],
              },
        );
        if (f.sides) {
          const query = parameters.find((p) => p.parameterId === 'mateConnectorsQuery')!;
          query.queries = f.sides.map((side, i) =>
            make('assembly.GBTMFeatureQueryWithOccurrence', {
              path: hidden[i] ? [] : side.path,
              featureId: hidden[i]?.featureId ?? side.featureId,
              queryData: '',
            }),
          );
        }
        return {
          node: { featureId: String(message.nodeId), featureType: f.featureType, parameters, mateConnectors: hidden.filter(Boolean) },
          computedData: {},
        };
      }
      case 'ui.GBTUiQuickEditFeature': {
        for (const edit of (message.featureChange as Fields).edits as Fields[]) {
          for (const f of Object.values(s.features)) {
            const i = f.parameters.findIndex((p) => p.nodeId === (edit.oldNode as Fields).nodeId);
            // Onshape writes a quantity's text its own way, as '10.0 mm' for '10 mm'.
            if (i >= 0)
              f.parameters[i] = Object.assign(
                (edit.newNode as { clone(): Fields }).clone(),
                typeof (edit.newNode as Fields).units === 'string' ? { expression: `${Number((edit.newNode as Fields).value).toFixed(1)} mm` } : {},
              );
          }
        }
        record(String(message.editDescription));
        return {};
      }
      case 'ui.assembly.GBTUiAssemblyUpdateInstanceConfiguration':
        if (options.refuseConfiguration) return { error: 'Onshape could not build this configuration.' };
        for (const id of options.keepConfiguration ? [] : (message.instanceNodeIds as string[])) {
          s.instances[id]!.configuration = kept(message.configuration as Fields[]);
        }
        record(String(message.editDescription));
        return { error: '' };
      // The Reference manager's selective update: each item's instances from the version it matches
      // move to the version it names.
      case 'ui.assembly.GBTUiUpdateExternalReferences':
        for (const item of message.changeItems as Fields[]) {
          const from = item.matchCriteria as Fields;
          for (const id of item.nodeIds as string[]) {
            const instance = s.instances[id]!;
            if (instance.version === from.versionId && (!from.elementId || instance.source === from.elementId))
              instance.version = String((item.toState as Fields).versionId);
          }
        }
        record(String(message.editDescription));
        return {};
      case 'ui.GBTUiRenameFeature':
        (s.features[String(message.featureId)] ?? s.folders[String(message.featureId)])!.name = String(message.newName);
        record(String(message.editDescription));
        return {};
      case 'assembly.GBTAlignAxisTransformOccurrences': {
        const id = ((message.occurrences as Fields[])[0]!.path as string[])[0]!;
        if (s.instances[id]!.fixed) return { error: 'Moving instances had no effect.' };
        const o = message.targetOrigin as Record<string, number>;
        s.instances[id]!.at = [o.x!, o.y!, o.z!];
        record(String(message.editDescription));
        return { error: '' };
      }
      case 'ui.assembly.GBTUiChangeOccurrenceFixedStatus':
      case 'ui.assembly.GBTUiChangeOccurrenceVisibility':
        for (const o of message.occurrences as Fields[]) {
          const instance = s.instances[(o.path as string[])[0]!]!;
          // Onshape adds an undo entry for fixing an Assembly instance, but fixes nothing.
          if (name.endsWith('FixedStatus')) instance.fixed = instance.assembly ? instance.fixed : Boolean(message.fixed);
          else instance.hidden = Boolean(message.hidden);
        }
        record(String(message.editDescription));
        return {};
      // The eye of a row in the instance or mate list: the origin, a mate or a mate connector, by feature id.
      case 'ui.assembly.GBTUiSetFeatureOccurrenceVisibility':
        for (const f of message.features as Fields[]) {
          if (f.featureId === 'Origin') s.originHidden = message.visibility === 1;
          else s.features[String(f.featureId)]!.hidden = message.visibility === 1;
        }
        record(String(message.editDescription));
        return {};
      case 'ui.GBTUiDeleteFeature':
        for (const id of message.nodeIds as string[]) {
          delete s.instances[id];
          delete s.features[id];
          delete s.parametric[id];
        }
        record(String(message.editDescription));
        return {};
      case 'ui.assembly.GBTUiCreateAssemblyFolder': {
        const id = `G${++ids}`;
        // A folder of the mate list holds mates, mate connectors and relations.
        const mates = (message.includedNodeIds as string[]).every((member) => s.features[member]);
        const members = (message.includedNodeIds as string[]).map((member) => (s.instances[member] ?? s.features[member])!) as {
          order?: number;
          folder?: string;
        }[];
        s.folders[id] = {
          name: String(message.userDefinedName),
          order: Math.min(...members.map((m) => m.order ?? 0)),
          ...(mates ? { mates: true as const } : {}),
        };
        for (const member of members) member.folder = id;
        // Onshape writes its own words for a new folder in its undo list.
        record(`Insert folder : ${String(message.userDefinedName)}`);
        return { error: '' };
      }
      case 'ui.assembly.GBTUiAssemblyRestructure': {
        const moving = s.instances[((message.sourceOccurrences as Fields[])[0]!.path as string[])[0]!]!;
        const target = ((message.targetOccurrence as Fields).path as string[])[0]!;
        const into = message.targetOption === 2;
        if (into && !s.folders[target]) return { error: 'Cannot move into an instance.' };
        const parent = into ? target : s.instances[target]?.folder;
        moving.folder = parent;
        moving.order = into ? ++ids : (s.instances[target] ?? s.folders[target])!.order + 0.5;
        // Onshape writes Restructure, within one folder too.
        record(String(message.editDescription));
        return { error: '' };
      }
      case 'ui.assembly.GBTUiAssemblyReorderMates': {
        const moving = s.features[String((message.sourceFeatures as Fields[])[0]!.featureId)]!;
        const target = String((message.targetFeature as Fields).featureId);
        const into = message.targetOption === 2;
        if (into && !s.folders[target]?.mates) return { error: 'Cannot move into a mate.' };
        moving.folder = into ? target : s.features[target]?.folder;
        moving.order = into ? ++ids : (s.features[target]?.order ?? 0) + 0.5;
        record(String(message.editDescription));
        return { error: '' };
      }
      case 'partstudiofolders.GBTUiDeleteFolder': {
        const id = String((message.folderNode as Fields).nodeId);
        const unpacked = s.folders[id]!.name;
        for (const i of [...Object.values(s.instances), ...Object.values(s.features)]) if (i.folder === id) i.folder = undefined;
        delete s.folders[id];
        // Onshape writes its own words for an unpack in its undo list, whatever the message says.
        record(`Unpack folder : ${unpacked}`);
        return { error: '' };
      }
      case 'ui.GBTUiUndo':
        at -= Number(message.undoSteps);
        return restore();
      case 'ui.GBTUiRedo':
        at += Number(message.redoSteps);
        return restore();
    }
    return undefined;
  };
  const listeners = new Map<string, ((message: unknown) => void)[]>();
  // The calls Onshape has yet to answer, by call id.
  const waitingPromises: Record<string, unknown> = {};
  const outgoing = new Set<{ next: (message: unknown) => void }>();
  const tell = (message: unknown) => {
    for (const watcher of outgoing) watcher.next({ callId: 1, call: message });
  };
  // A pattern or mirror fails, as Onshape's does, once a seed it copies is gone.
  const parametricFailing = (f: Parametric) =>
    f.failing || (f.seeds.some((id) => !state.instances[id] || state.instances[id].suppressed) ? 'Pattern cannot be computed.' : '');
  const featureModel = (id: string) => {
    const f = state.features[id];
    if (state.folders[id]?.mates) return { name_: state.folders[id].name, nodeId: id, featureType: 'ASSEMBLY_FOLDER', folderType: 1 };
    return (
      f && {
        name_: f.name,
        nodeId: id,
        featureType: f.featureType,
        hasRegenError: f.failing ? 3 : 0,
        regenErrorMsg: f.failing,
        suppressed: f.suppressed === true,
      }
    );
  };
  const element = {
    get: (key: string) =>
      ({ elementId: 'a1', elementType: 1, idEditingFeature: '', isOperationInProgress: operationInProgress, microversionId: { theId: modelVersion } })[key],
    set: (key: string, value: unknown) => {
      if (key === 'isOperationInProgress') operationInProgress = value === true;
    },
    // Onshape's own start of an operation, which marks the Assembly busy until its dialog closes.
    createOperationMessage: (operationName: string, operationType: number) => {
      operationInProgress = true;
      return make('ui.assembly.GBTUiBeginOperation', { elementId: 'a1', operationName, operationType, operationId: `O${++ids}` });
    },
    get definition() {
      const tree = new Map<string, Message>([
        ['', make('assembly.tree.GBTAssemblyTreeInstance')],
        ['mateList', make('assembly.tree.GBTAssemblyTreeFolder')],
      ]);
      // Each entry's place among what is beside it, as Onshape numbers it.
      const rank = (folder: string | undefined, order: number) =>
        [
          ...Object.values(state.instances)
            .filter((i) => i.folder === folder)
            .map((i) => i.order),
          ...(folder ? [] : Object.values(state.folders).map((f) => f.order)),
        ].filter((o) => o < order).length;
      for (const [id, f] of Object.entries(state.folders))
        if (!f.mates) tree.set(id, make('assembly.tree.GBTAssemblyTreeFolder', { displayName: f.name, indexInParent: rank(undefined, f.order) }));
      for (const [id, instance] of Object.entries(state.instances))
        tree.set(
          instance.folder ? `${instance.folder}.${id}` : id,
          make('assembly.tree.GBTAssemblyTreeInstance', {
            displayName: instance.name,
            indexInParent: rank(instance.folder, instance.order),
            type: instance.assembly ? 1 : 0,
            referenceData: { documentId: instance.version ? 'd2' : '', elementId: instance.source ?? 'p1', versionId: instance.version ?? '' },
            standardContent: instance.standard !== undefined,
            revisionData: { isValidRevisionReference: () => instance.revision === true },
          }),
        );
      // Onshape lists what is inside an inserted Assembly too, by its path, such as a replicate that fails there.
      if (options.failingInside)
        for (const [id, instance] of Object.entries(state.instances))
          if (instance.assembly)
            tree.set(
              `${id}.R1`,
              make('assembly.tree.GBTAssemblyTreeParametricInstance', {
                displayName: 'Replicate 1',
                status: { statusType: 3, statusMsg: 'One or more seed instances are not valid.', suppressed: false },
                commonFlags: 0,
              }),
            );
      // A hidden row's tree node has the second of its common flags.
      tree.set('Origin', make('assembly.tree.GBTAssemblyTreeOrigin', { displayName: 'Origin', commonFlags: state.originHidden ? 2 : 0 }));
      // The mate list: its folders, and in them or at its top each mate, connector and relation.
      const mateRank = (folder: string | undefined, order: number) =>
        Object.values(state.features).filter((f) => f.folder === folder && (f.order ?? 0) < order).length;
      for (const [id, f] of Object.entries(state.folders))
        if (f.mates) tree.set(`mateList.${id}`, make('assembly.tree.GBTAssemblyTreeFolder', { displayName: f.name }));
      for (const [id, f] of Object.entries(state.features)) {
        const className = f.featureType === 'mateConnector' ? 'assembly.tree.GBTAssemblyTreeMateConnector' : 'assembly.tree.GBTAssemblyTreeMate';
        // A mate's row names its kind, as Onshape's does.
        const mateType = f.parameters.find((p) => p.parameterId === 'mateType')?.value;
        tree.set(
          `mateList.${f.folder ? `${f.folder}.` : ''}${id}`,
          make(className, {
            displayName: f.name,
            indexInParent: mateRank(f.folder, f.order ?? 0),
            commonFlags: f.hidden ? 2 : 0,
            ...(mateType ? { mateType } : {}),
          }),
        );
      }
      for (const [id, f] of Object.entries(state.parametric)) {
        const failing = parametricFailing(f);
        // As Onshape marks a suppressed pattern: in the common flags, with status.suppressed false.
        tree.set(
          id,
          make('assembly.tree.GBTAssemblyTreeParametricInstance', {
            displayName: f.name,
            status: { statusType: failing ? 3 : 0, statusMsg: failing, suppressed: false },
            commonFlags: f.suppressed === true ? 1 : 0,
          }),
        );
      }
      return { assemblyTree: { pathToNodes: tree } };
    },
    getNodeModelFromFeatureId: featureModel,
    getNodeModelFromNodeId: (id: string) =>
      state.instances[id] || (state.folders[id] && !state.folders[id].mates) || state.parametric[id]
        ? { nodeId: id, suppressed: (state.instances[id] ?? state.parametric[id])?.suppressed === true }
        : featureModel(id),
    // Onshape's own suppression, as its tree builds it.
    createToggleSuppressionMessage: (nodes: { nodeId: string }[], suppress: boolean) =>
      make('ui.GBTUiFeatureSuppressionStatus', {
        nodeIds: nodes.map((n) => n.nodeId),
        suppress,
        editDescription: `${suppress ? 'Suppress' : 'Unsuppress'} : ${nodes.map((n) => (state.instances[n.nodeId] ?? state.features[n.nodeId] ?? state.parametric[n.nodeId])!.name).join(', ')}`,
      }),
    // Onshape's own unpack or delete of a folder.
    createDeleteFolderMessage: (node: { nodeId: string }, keepContents: boolean) =>
      make('partstudiofolders.GBTUiDeleteFolder', {
        folderNode: { nodeId: node.nodeId },
        keepContents,
        editDescription: `Unpack folder : ${state.folders[node.nodeId]!.name}`,
      }),
    createDeleteNodesMessage: (nodes: { nodeId: string }[]) =>
      make('ui.GBTUiDeleteFeature', {
        nodeIds: nodes.map((n) => n.nodeId),
        editDescription: `Delete : ${nodes.map((n) => state.instances[n.nodeId]?.name ?? state.features[n.nodeId]?.name).join(', ')}`,
      }),
  };
  const tabs = [
    { elementId: 'p1', name: 'Part Studio 1', elementType: 0 },
    { elementId: 'a1', name: 'Assembly 1', elementType: 1 },
    { elementId: 'a2', name: 'Assembly 2', elementType: 1 },
    { elementId: 'p3', name: 'Sizes', elementType: 0 },
    { elementId: 'p4', name: 'Gauges', elementType: 0 },
  ].map((tab) => ({ get: (key: string) => (tab as Fields)[key] }));
  // The other document's versions, newest last, and what Onshape knows of each instance's version.
  const versions = { v1: 'V1', v2: 'V2' };
  const documentModel = {
    get externalOutOfDateReferenceData() {
      const used = Object.values(state.instances).filter((i) => i.version && !i.unchecked);
      const info = (i: Instance) =>
        i.version === 'v2'
          ? { isOutOfDate: false, latestVersionId: null, latestVersionName: '' }
          : { isOutOfDate: true, latestVersionId: 'v2', latestVersionName: versions.v2 };
      return {
        versionIdAndElementIdToVersionInfo: Object.fromEntries(
          used.map((i) => [`${i.version}${i.source ?? 'p1'}`, { id: i.version, name: versions[i.version as keyof typeof versions], ...info(i) }]),
        ),
      };
    },
    get: (key: string) => ({ canEdit: true, workspaceId: 'w1' })[key],
    getActiveElement: () => element,
    getElements: () => tabs,
    on: (name: string, fn: (message: unknown) => void) => listeners.set(name, [...(listeners.get(name) ?? []), fn]),
  };
  const controller = {
    documentModel,
    commandToolbarController: { commandToolbarModel: lists },
    getActiveElementController: () => ({}),
    getActiveFeatureListController: () => null,
    getActiveAssemblyTreeController: () => ({
      createRenameMessage: (fields: Fields) => make('ui.GBTUiRenameFeature', { ...fields, editDescription: `Rename : ${String(fields.newName)}` }),
    }),
    elementConnection: {
      callAndPromise: (message: Message) => {
        tell(message);
        return Promise.resolve().then(() => server(message));
      },
      send: (message: Message) => {
        tell(message);
        void Promise.resolve().then(() => server(message));
      },
      connection: {
        waitingPromises,
        getMessagesToServerObservable: () => ({
          subscribe: (watcher: { next: (m: unknown) => void }) => (outgoing.add(watcher), { unsubscribe: () => outgoing.delete(watcher) }),
        }),
      },
    },
    // Onshape's undo is a call, answered only once its new version and display data are in.
    sendUndoRedo: (message: Message) => {
      message.elementId = 'a1';
      for (const fn of listeners.get('beforeSendUndoRedoMessage') ?? []) fn(message);
      tell(message);
      const call = `undo${++ids}`;
      waitingPromises[call] = {};
      void Promise.resolve().then(() => server(message));
      setTimeout(() => delete waitingPromises[call], Math.max(options.viewLag ?? 0, options.versionLag ?? 0, options.modelLag ?? 0) + 1);
    },
  };
  const exported = Object.fromEntries([...classes].filter(([name]) => !options.without?.includes(name)).map(([, c], i) => [`x${i}`, c]));
  const standard = standardContent({ rateLimited: options.rateLimited, retryAfter: options.retryAfter });
  // Onshape's own mate data, which its mate value display works out a mate's values from: the
  // frame of each side in the Assembly, column-major, the first moved from the second by its values.
  class MateData {
    f: Feature | undefined;
    constructor(f: Feature | undefined) {
      this.f = f;
    }
    static createFromComputedData(node: Fields) {
      return new MateData(state.features[String(node.featureId)]);
    }
    isValidData() {
      return this.f?.featureType === 'mate' && !this.f.failing;
    }
    getMateType() {
      return String(this.f!.parameters[0]!.value);
    }
    getFirstTransform() {
      const v = this.f!.values ?? {};
      const turn = v[3] ?? 0;
      return [Math.cos(turn), Math.sin(turn), 0, 0, -Math.sin(turn), Math.cos(turn), 0, 0, 0, 0, 1, 0, v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, 1];
    }
    getSecondTransform() {
      return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    }
  }
  const modules: Record<string, () => unknown> = {
    '7': () => exported,
    '8': () => (options.without?.includes('MateData') ? {} : { a: MateData }),
  };
  const require = Object.assign((id: string) => modules[id]?.() ?? standard.exports[id] ?? {}, {
    m: {
      '7': new Function('return class { getMessageName(){return"ui.GBTUiAddFeatureCall"} }'),
      '8': new Function('return class { static createFromComputedData(e,t,n){} }'),
      ...standard.modules,
    },
  });
  const chunks: unknown[] = [];
  chunks.push = (chunk: unknown) => {
    (chunk as [unknown, unknown, (r: unknown) => void])[2](require);
    return 0;
  };
  const occurrences = () =>
    Object.fromEntries(
      Object.entries(shown).map(([id, i]) => [
        id,
        {
          occurrenceData: {
            transform: { m00: 1, m10: 0, m20: 0, m02: 0, m12: 0, m22: 1, m03: i.at[0], m13: i.at[1], m23: i.at[2] },
            isFixed: i.fixed,
            isHidden: i.hidden,
          },
        },
      ]),
    );
  // The viewer's own object for the Assembly: its instances and the version it shows.
  const assembly1 = {
    get occurrences() {
      return occurrences();
    },
    get microversionIdAndConfiguration() {
      return { microversion: { theId: shownVersion } };
    },
  };
  const root = {
    webpackChunkNewton: chunks,
    document: { body: {} },
    angular: {
      element: () => ({
        injector: () => ({
          get: (name: string) => {
            if (name !== 'StandardContentService' || options.without?.includes('StandardContentService')) throw new Error(`Unknown provider: ${name}Provider`);
            return standard.service;
          },
        }),
      }),
    },
    btTs: {
      ui: {
        controller: { documentcontroller: { Controller: { getOpenDocumentController: () => controller } } },
        model: { document: { Model: { getOpenDocumentModel: () => controller.documentModel } } },
      },
      // The Insert dialog's read of what a version of another document offers, with each Part
      // Studio's inputs: an observable, then its socket's shape.
      injector: {
        DocumentInsertableService: {
          getInsertables: (documentId: string, _kind: string, versionId: string) => ({
            subscribe(o: { next(v: unknown): void; error(e: unknown): void }) {
              versionReads++;
              if (documentId !== other.documentId || versionId !== other.versionId) o.error({ status: 404 });
              else
                o.next({
                  items: [
                    { elementId: other.studio, name: 'Bolts' },
                    { elementId: other.unlisted, name: 'Plates' },
                    { elementId: other.assembly, name: 'Gearbox' },
                  ],
                });
              return { unsubscribe() {} };
            },
          }),
          restResponseToWebsocketResponse: (answer: { items: { elementId: string; name: string }[] }) => ({
            contents: answer.items.map((i) => ({
              element: { elementId: i.elementId, name: i.name },
              getMessageName: () => `ui.document.GBTUiInsertable${i.elementId === other.assembly ? 'Assembly' : 'PartStudio'}`,
              children: i.elementId === other.unlisted ? [plate(i.elementId)] : [],
              configurationParameters:
                i.elementId === other.studio
                  ? [
                      make('bsedit.GBTMConfigurationParameterEnum', {
                        parameterId: 'List_bolt',
                        parameterName: 'Size',
                        enumName: 'List_bolt_conf',
                        defaultValue: 'M3',
                        options: ['M3', 'M4', 'M5'].map((o) => ({ option: o, optionName: o })),
                      }),
                    ]
                  : [],
            })),
          }),
        },
      },
      elements: {
        featureSpecs: {
          FeatureSpecManager: {
            instance: {
              getFeatureSpec: (type: string) =>
                type === 'mate'
                  ? { getBTFeatureSpec: () => mateSpec }
                  : type === 'mateConnector' || type === 'mateRelation'
                    ? { getBTFeatureSpec: () => ({ parameters: [] }) }
                    : null,
              assemblyFeatureSpecSet: { specs: assemblySpecs },
            },
          },
        },
      },
      graphics: {
        viewer: { getActiveViewer: () => ({ getModelViewManagers: () => ({ getManager: () => ({ assemblies: viewGone ? {} : { a1: assembly1 } }) }) }) },
      },
    },
  };
  const undo = () => controller.sendUndoRedo(make('ui.GBTUiUndo', { undoSteps: 1 }));
  const redo = () => controller.sendUndoRedo(make('ui.GBTUiRedo', { redoSteps: 1 }));
  // What the Assembly holds, as a person would read it.
  const tree = () => [
    ...(state.originHidden ? ['Origin (hidden)'] : []),
    ...Object.values(state.instances).map(
      (i) =>
        `${i.name} at ${i.at.map((v) => Math.round(v * 1000)).join(',')}${i.fixed ? ' fixed' : ''}${i.hidden ? ' hidden' : ''}${i.suppressed ? ' suppressed' : ''}${i.folder ? ` in ${state.folders[i.folder]!.name}` : ''}`,
    ),
    ...Object.values(state.features).map(
      (f) => `${f.name}${f.failing ? ' (failing)' : ''}${f.suppressed ? ' (suppressed)' : ''}${f.hidden ? ' (hidden)' : ''}`,
    ),
    ...Object.values(state.parametric).map((f) => `${f.name}${parametricFailing(f) ? ' (failing)' : ''}${f.suppressed ? ' (suppressed)' : ''}`),
  ];
  const writes = () => sent.filter((name) => !/(Request|QueryInsertablesForConfiguration|ValidateExpressionCall)$/.test(name));
  // A call from the tab, such as the person's own edit, that Onshape answers after `ms`.
  const callPending = (ms: number, description = '') => {
    if (description) tell({ editDescription: description });
    waitingPromises.person = {};
    setTimeout(() => delete waitingPromises.person, ms);
  };
  // An edit from another tab or person: the model's version moves, with no call from this tab.
  const remoteEdit = () => view();
  return {
    root,
    sent,
    writes,
    lists,
    tree,
    undo,
    redo,
    callPending,
    remoteEdit,
    overlapping,
    state: () => state,
    standardCalls: standard.calls,
    operationInProgress: () => operationInProgress,
  };
}

const plan = (changes: unknown) => {
  const planned = planAssemblyChanges(changes);
  if ('error' in planned) throw new Error(planned.error.message);
  return planned.plan;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 120));
const pair = [
  { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'a' } },
  { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'b', at: [60, 0, 0] } },
  { mate: { type: 'fastened', between: [{ origin: 'b' }, { origin: 'a' }], ref: 'pair', name: 'Pair' } },
];
type Answer = { value: { added: string[]; refs: Record<string, string> } } | { error: { code: string; message: string } };
const step = async (page: ReturnType<typeof assembly>, changes: unknown, changing = onshapeChanges(page.root)) =>
  (await changing.call('assembly.change', { elementId: 'a1', workspaceId: 'w1', by: 'Acme', plan: plan(changes) })) as Answer;

// The page's lags and the toolkit's waits pass on a fake clock, which jumps to the next timer
// whenever nothing else is left to run.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setTimerTickMode('nextTimerAsync');
});
afterEach(() => vi.useRealTimers());

describe('onshapeChanges in an Assembly', () => {
  it('groups, patterns and mirrors instances, and suppresses them, as one step that one undo takes back', async () => {
    const page = assembly();
    const answer = await step(page, [
      ...pair.slice(0, 2),
      { group: { holds: ['a', 'b'], name: 'Pair', ref: 'g' } },
      { pattern: { type: 'linear', seeds: ['a'], direction: { instance: 'a', id: 'JHl' }, distance: '30 mm', count: 3, ref: 'row' } },
      { mirror: { seeds: ['b'], plane: { instance: 'b', id: 'JHK' }, ref: 'm' } },
      { suppress: 'row' },
      { suppress: 'g' },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    const { refs } = answer.value;
    expect(answer.value.added).toEqual(expect.arrayContaining([refs.g, refs.row, refs.m]));
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0', 'Part 1 <2> at 60,0,0', 'Pair (suppressed)', 'Linear pattern 1 (suppressed)', 'Mirror 2']);
    // The pattern's node holds what was asked, as its dialog fills it.
    const pattern = page.state().parametric[refs.row!]!.parameters;
    const value = (id: string) => pattern.find((p) => p.parameterId === id)!;
    expect(value('patternType').value).toBe('LINEAR');
    expect((value('seeds').queries as Fields[]).map((q) => q.path)).toEqual([[refs.a]]);
    expect((value('direction').queries as Fields[]).map((q) => [q.path, q.deterministicIds])).toEqual([[[refs.a], ['JHl']]]);
    expect([value('distance').expression, value('distance').value, value('distance').units, value('instanceCount').value]).toEqual([
      '30 mm',
      30,
      'millimeter',
      3,
    ]);
    // A mirror's plane is the mate connector Onshape makes for the open feature, before its commit.
    expect(
      page
        .writes()
        .filter((name) => /AddNode|CreateMateConnector$|Commit/.test(name))
        .slice(-3),
    ).toEqual(['ui.assembly.GBTUiAssemblyAddNode', 'ui.assembly.GBTUiCreateMateConnector', 'ui.GBTUiCommit']);
    expect(page.lists.undoStrings.slice(0, 2)).toEqual(['Suppress : Pair (Acme)', 'Suppress : Linear pattern 1 (Acme)']);
    page.undo();
    await settle();
    expect(page.tree()).toEqual([]);
  });

  it('patterns along an edge and mirrors across a face of an instance named by its path, its first step a ref', async () => {
    const page = assembly();
    const answer = await step(page, [
      ...pair.slice(0, 2),
      { pattern: { type: 'linear', seeds: ['a'], direction: { path: ['a', 'Minner'], id: 'JHl' }, distance: '30 mm', count: 2, ref: 'row' } },
      { mirror: { seeds: ['b'], plane: { path: ['b'], id: 'JHK' }, ref: 'm' } },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    const { refs } = answer.value;
    const direction = page.state().parametric[refs.row!]!.parameters.find((p) => p.parameterId === 'direction')!;
    expect((direction.queries as Fields[]).map((q) => [q.path, q.deterministicIds])).toEqual([[[refs.a, 'Minner'], ['JHl']]]);
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0', 'Part 1 <2> at 60,0,0', 'Linear pattern 1', 'Mirror 2']);
  });

  it("mirrors across a face of a pattern's copy, named by the copy's path under the pattern, by its id or its ref", async () => {
    const page = assembly();
    const first = await step(page, [
      ...pair.slice(0, 2),
      { pattern: { type: 'linear', seeds: ['a'], direction: { instance: 'a', id: 'JHl' }, distance: '30 mm', count: 2, ref: 'row' } },
      { mirror: { seeds: ['b'], plane: { path: ['row', 'Icopy'], id: 'JHK' }, ref: 'm' } },
    ]);
    if (!('value' in first)) throw new Error(first.error.message);
    const { row, m } = first.value.refs;
    const plane = (ref: string) => page.state().parametric[ref]!.parameters.find((p) => p.parameterId === 'mirrorPlane');
    expect(plane(m!)).toMatchObject({ filled: [row, 'Icopy'] });
    const again = await step(page, [{ mirror: { seeds: [first.value.refs.b!], plane: { path: [row!, 'Icopy'], id: 'JHK' }, ref: 'n' } }]);
    if (!('value' in again)) throw new Error(again.error.message);
    expect(plane(again.value.refs.n!)).toMatchObject({ filled: [row, 'Icopy'] });
    expect(await step(page, [{ mirror: { seeds: [first.value.refs.b!], plane: { instance: row!, id: 'JHK' } } }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('name a copy it made by its path') },
    });
  });

  it('relates mates with a gear and a screw, named, as one step that one undo takes back', async () => {
    const page = assembly();
    const answer = await step(page, [
      ...pair.slice(0, 2),
      { mate: { type: 'revolute', between: [{ origin: 'b' }, { origin: 'a' }], ref: 'turn' } },
      { mate: { type: 'cylindrical', between: [{ origin: 'a' }, { origin: 'b' }], ref: 'spin' } },
      { relation: { type: 'gear', mates: ['turn', 'spin'], ratio: 2, reverse: true, name: 'Drive', ref: 'g' } },
      { relation: { type: 'screw', mates: ['spin'], perTurn: '1.5 mm', ref: 's' } },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    const { refs } = answer.value;
    expect(answer.value.added).toEqual(expect.arrayContaining([refs.g, refs.s]));
    expect(page.tree().slice(2)).toEqual(['Revolute 1 (hidden)', 'Cylindrical 2 (hidden)', 'Drive', 'Relation 4']);
    // Each relation's node holds what was asked, as its dialog fills it.
    const held = (ref: string) =>
      Object.fromEntries(
        page
          .state()
          .features[refs[ref]!]!.parameters.map((p) => [
            p.parameterId,
            p.queries ? (p.queries as Fields[]).map((q) => q.featureId) : (p.expression ?? p.value),
          ]),
      );
    expect(held('g')).toEqual({ relationType: 'GEAR', matesQuery: [refs.turn, refs.spin], relationRatio: '2', relationLength: '1 in', reverseDirection: true });
    expect(held('s')).toMatchObject({ relationType: 'SCREW', matesQuery: [refs.spin], relationLength: '1.5 mm' });
    expect(page.state().features[refs.s!]!.parameters.find((p) => p.parameterId === 'relationLength')).toMatchObject({ value: 1.5, units: 'millimeter' });
    page.undo();
    await settle();
    expect(page.tree()).toEqual([]);
  });

  it('takes back a relation Onshape cannot build, with its message, and refuses one of what is not a mate before sending', async () => {
    const page = assembly();
    const made = await step(page, [...pair, { connector: { on: 'a', ref: 'c' } }]);
    const refs = 'value' in made ? made.value.refs : {};
    const before = page.tree();
    const refused = await step(page, [
      { mate: { type: 'slider', between: [{ origin: refs.b! }, { origin: refs.a! }], ref: 'slide' } },
      { relation: { type: 'gear', mates: ['slide', refs.pair!] } },
    ]);
    expect(refused).toEqual({ error: { code: 'rejected', message: expect.stringContaining('Gear relations require two rotational degrees of freedom.') } });
    expect(page.tree()).toEqual(before);
    page.sent.length = 0;
    expect(await step(page, [{ relation: { type: 'linear', mates: [refs.pair!, refs.c!] } }])).toEqual({
      error: { code: 'invalid-args', message: `${refs.c} is a mate connector, not a mate.` },
    });
    expect(await step(page, [{ relation: { type: 'linear', mates: [refs.pair!, refs.a!] } }])).toEqual({
      error: { code: 'invalid-args', message: `${refs.a} is an instance, not a mate.` },
    });
    expect(page.writes()).toEqual([]);
  });

  it('replicates an instance onto the faces of others that match where its mate holds it, and refuses a mate that is not one', async () => {
    const page = assembly();
    const answer = await step(page, [
      ...pair,
      { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'plate', at: [0, 100, 0] } },
      { replicate: { seeds: ['b'], mate: 'pair', targets: ['plate'], ref: 'r' } },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    const { refs } = answer.value;
    expect(answer.value.added).toContain(refs.r);
    expect(page.tree().at(-1)).toBe('Replicate 1');
    const held = Object.fromEntries(
      page.state().parametric[refs.r!]!.parameters.map((p) => [p.parameterId, (p.queries as Fields[]).map((q) => q.featureId ?? q.path)]),
    );
    expect(held).toEqual({ seedInstances: [[refs.b]], seedMate: [refs.pair], targetInstances: [[refs.plate]] });
    expect(page.lists.undoStrings[0]).toBe('Insert feature : Replicate (Acme)');
    expect(await step(page, [{ replicate: { seeds: [refs.b!], mate: refs.b!, targets: [refs.plate!] } }])).toEqual({
      error: { code: 'invalid-args', message: `${refs.b} is an instance, not a mate.` },
    });
  });

  it('drives mates to values, reads each back in millimeters and degrees, and one undo takes the step back', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const values = (mate: string) => changing.call('assembly.mateValues', { mate });
    const made = await step(
      page,
      [
        ...pair.slice(0, 2),
        { mate: { type: 'revolute', between: [{ origin: 'b' }, { origin: 'a' }], ref: 'hinge', name: 'Hinge' } },
        { mate: { type: 'cylindrical', between: [{ origin: 'a' }, { origin: 'b' }], ref: 'shaft' } },
      ],
      changing,
    );
    if (!('value' in made)) throw new Error(made.error.message);
    const { refs } = made.value;
    expect(await values(refs.hinge!)).toEqual({ value: { angle: 0 } });
    const driven = await step(
      page,
      [
        { drive: refs.hinge!, to: { angle: 90 } },
        { drive: refs.shaft!, to: { z: 12.5, angle: -30 } },
      ],
      changing,
    );
    expect(driven).toEqual({ value: { added: [], refs: {} } });
    expect(await values(refs.hinge!)).toEqual({ value: { angle: 90 } });
    expect(await values(refs.shaft!)).toEqual({ value: { z: 12.5, angle: -30 } });
    expect(page.lists.undoStrings.slice(0, 2)).toEqual(['Set mate value : Cylindrical 2 (Acme)', 'Set mate value : Hinge (Acme)']);
    // A turn reads back between -180 and 180 degrees, so a whole turn more is already there.
    page.sent.length = 0;
    expect(await step(page, [{ drive: refs.hinge!, to: { angle: 450 } }], changing)).toEqual({ value: { added: [], refs: {} } });
    expect(page.writes()).toEqual([]);
    page.undo();
    await settle();
    expect(await values(refs.hinge!)).toEqual({ value: { angle: 0 } });
    expect(await values(refs.shaft!)).toEqual({ value: { z: 0, angle: 0 } });
  });

  it('refuses a move a mate does not make before sending, and takes back a value Onshape cannot apply though it made an undo entry', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const made = await step(
      page,
      [
        ...pair.slice(0, 2),
        { mate: { type: 'slider', between: [{ origin: 'b' }, { origin: 'a' }], ref: 'slide', name: 'Slide' } },
        { connector: { on: 'a', ref: 'c' } },
      ],
      changing,
    );
    const refs = 'value' in made ? made.value.refs : {};
    const before = [...page.lists.undoStrings];
    expect(await step(page, [{ drive: refs.slide!, to: { angle: 10 } }], changing)).toEqual({
      error: { code: 'invalid-args', message: 'Slide is a slider mate, which moves by z only.' },
    });
    expect(await step(page, [{ drive: refs.c!, to: { z: 1 } }], changing)).toEqual({
      error: { code: 'invalid-args', message: `${refs.c} is a mate connector, not a mate.` },
    });
    expect(await changing.call('assembly.mateValues', { mate: refs.c! })).toEqual({
      error: { code: 'invalid-args', message: `${refs.c} is a mate connector, not a mate.` },
    });
    expect(page.writes().filter((name) => name.includes('MateValues'))).toEqual([]);
    const refused = await step(page, [{ drive: refs.slide!, to: { z: 5000 } }], changing);
    expect(refused).toEqual({ error: { code: 'rejected', message: expect.stringContaining('Value cannot be applied.') } });
    expect(page.lists.undoStrings).toEqual(before);
    expect(await changing.call('assembly.mateValues', { mate: refs.slide! })).toEqual({ value: { z: 0 } });
    // A mate edited earlier in the step is checked as the edit leaves it.
    expect(
      await step(
        page,
        [
          { edit: refs.slide!, settings: { type: 'revolute' } },
          { drive: refs.slide!, to: { angle: 30 } },
        ],
        changing,
      ),
    ).toEqual({ value: { added: [], refs: {} } });
    expect(await changing.call('assembly.mateValues', { mate: refs.slide! })).toEqual({ value: { angle: 30 } });
    // A suppressed mate holds nothing, though Onshape still answers its last values.
    expect(await step(page, [{ suppress: refs.slide! }], changing)).toHaveProperty('value');
    const suppressed = { error: { code: 'rejected', message: 'Slide is suppressed, so it holds nothing to read or drive. Unsuppress it first.' } };
    expect(await changing.call('assembly.mateValues', { mate: refs.slide! })).toEqual(suppressed);
    expect(await step(page, [{ drive: refs.slide!, to: { angle: 10 } }], changing)).toEqual({
      error: { code: 'rejected', message: `Change 1: ${suppressed.error.message}` },
    });
    // A move its kind does not make is refused before anything is sent, suppressed or not.
    const sent = page.writes().length;
    expect(await step(page, [{ unsuppress: 'Slide' }, { drive: refs.slide!, to: { z: 1 } }], changing)).toEqual({
      error: { code: 'invalid-args', message: 'Slide is a revolute mate, which moves by angle only.' },
    });
    expect(page.writes().length).toBe(sent);
    // A step that unsuppresses the mate first drives it, whether it names the mate the same way or not.
    expect(await step(page, [{ unsuppress: 'Slide' }, { drive: refs.slide!, to: { angle: 45 } }], changing)).toHaveProperty('value');
    expect(await changing.call('assembly.mateValues', { mate: refs.slide! })).toEqual({ value: { angle: 45 } });
  });

  it("turns off only driving and reading mates when Onshape's mate values are missing", async () => {
    const page = assembly({ without: ['MateData'] });
    const changing = onshapeChanges(page.root);
    const made = await step(page, [...pair.slice(0, 2), { mate: { type: 'revolute', between: [{ origin: 'b' }, { origin: 'a' }], ref: 'hinge' } }], changing);
    const refs = 'value' in made ? made.value.refs : {};
    expect(await changing.call('assembly.mateValues', { mate: refs.hinge! })).toEqual({ error: { code: 'not-available', message: expect.any(String) } });
    expect(await step(page, [{ drive: refs.hinge!, to: { angle: 5 } }], changing)).toEqual({ error: { code: 'not-available', message: expect.any(String) } });
    expect(await step(page, [{ fix: refs.a! }], changing)).toEqual({ value: { added: [], refs: {} } });
  });

  it('takes back a pattern Onshape cannot compute, and refuses what it cannot plan before sending', async () => {
    const page = assembly();
    await step(page, pair.slice(0, 1));
    const [a] = Object.keys(page.state().instances);
    const refused = await step(page, [{ pattern: { type: 'circular', seeds: [a!], axis: { instance: a!, id: 'JHl' }, count: 4 } }, { delete: a! }]);
    expect(refused).toMatchObject({ error: { code: 'rejected', message: expect.stringContaining('Pattern cannot be computed.') } });
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0']);
    page.sent.length = 0;
    expect(
      await step(page, [{ pattern: { type: 'linear', seeds: [a!], direction: { instance: a!, id: 'JHl' }, distance: '30 deg', count: 2 } }]),
    ).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('distance') } });
    expect(await step(page, [{ mirror: { seeds: ['nothing'], plane: { instance: a!, id: 'JHK' } } }])).toMatchObject({ error: { code: 'not-found' } });
    expect(page.writes()).toEqual([]);
  });

  it('names instances, mates, connectors and folders as Onshape shows them, in changes and reads, and refuses a name that none or several have', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    expect(await step(page, [...pair, { connector: { on: { origin: 'a' }, name: 'Grip' } }], changing)).toHaveProperty('value');
    expect(
      await step(
        page,
        [{ move: 'Part 1 <2>', to: [10, 0, 0] }, { fix: 'Part 1 <1>' }, { hide: 'Part 1 <2>' }, { suppress: 'Pair' }, { rename: 'Grip', name: 'Handle' }],
        changing,
      ),
    ).toHaveProperty('value');
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0 fixed', 'Part 1 <2> at 10,0,0 hidden', 'Pair (suppressed) (hidden)', 'Handle']);
    expect(
      await step(
        page,
        [{ unsuppress: 'Pair' }, { edit: 'Pair', settings: { type: 'revolute' } }, { folder: { name: 'Both', holds: ['Part 1 <1>', 'Part 1 <2>'] } }],
        changing,
      ),
    ).toHaveProperty('value');
    expect(await step(page, [{ rename: 'Both', name: 'Pieces' }], changing)).toHaveProperty('value');
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0 fixed in Pieces', 'Part 1 <2> at 10,0,0 hidden in Pieces', 'Pair (hidden)', 'Handle']);
    expect(await changing.call('assembly.mate', { mate: 'Pair' })).toMatchObject({ value: { name: 'Pair', type: 'revolute' } });
    expect(await changing.call('assembly.connector', { connector: 'Handle' })).toMatchObject({ value: { name: 'Handle' } });
    expect(await changing.call('assembly.configuration', { instance: 'Part 1 <1>' })).toMatchObject({ value: { inputs: [] } });
    const sent = page.writes().length;
    expect(await step(page, [{ rename: 'Handle', name: 'Pair' }], changing)).toHaveProperty('value');
    expect(await step(page, [{ delete: 'Pair' }], changing)).toEqual({
      error: {
        code: 'not-found',
        message: expect.stringMatching(
          /^This Assembly has 2 instances, patterns, mates and mate connectors named Pair: give its id, one of .+, .+, or rename one\.$/,
        ),
      },
    });
    expect(await step(page, [{ suppress: 'Part 1 <3>' }], changing)).toEqual({
      error: {
        code: 'not-found',
        message:
          'This Assembly has no instance, pattern, mate or mate connector named Part 1 <3>. Its instances, patterns, mates and mate connectors are Part 1 <1>, Part 1 <2>, Pair, Pair.',
      },
    });
    expect(await changing.call('assembly.mate', { mate: 'Part 1 <1>' })).toEqual({ error: { code: 'invalid-args', message: 'Part 1 <1> is not a mate.' } });
    expect(page.writes()).toHaveLength(sent + 1);
  });

  it('suppresses an instance and unsuppresses it in a later step, and the tree shows each', async () => {
    const page = assembly();
    const made = await step(page, [...pair.slice(0, 1), { suppress: 'a' }]);
    if (!('value' in made)) throw new Error(made.error.message);
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0 suppressed']);
    expect(await step(page, [{ unsuppress: made.value.refs.a! }])).toHaveProperty('value');
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0']);
    expect(page.lists.undoStrings[0]).toBe('Unsuppress : Part 1 <1> (Acme)');
  });

  it('refuses and takes back suppressing the seed of a pattern made before, which leaves it failing', async () => {
    const page = assembly();
    const made = await step(page, [
      ...pair.slice(0, 1),
      { pattern: { type: 'linear', seeds: ['a'], direction: { instance: 'a', id: 'JHl' }, distance: '30 mm', count: 2, ref: 'row' } },
    ]);
    if (!('value' in made)) throw new Error(made.error.message);
    expect(await step(page, [{ suppress: made.value.refs.a! }])).toMatchObject({
      error: { code: 'rejected', message: expect.stringContaining('Linear pattern 1: Pattern cannot be computed.') },
    });
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0', 'Linear pattern 1']);
    expect(await step(page, [{ rename: made.value.refs.row!, name: 'Row' }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('a pattern or mirror, not a mate') },
    });
    // Suppressed with its seed, the pattern counts for nothing, failing or not.
    expect(await step(page, [{ suppress: made.value.refs.a! }, { suppress: made.value.refs.row! }])).toHaveProperty('value');
  });

  it('inserts a configured part in the configuration asked for, by input and option names, and refuses an option it has not', async () => {
    const page = assembly();
    const answer = await step(page, [{ insert: { from: 'Sizes', part: 'Part 1', configuration: { Size: 'Large' }, ref: 'big' } }]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(page.state().instances[answer.value.refs.big!]!.configuration).toEqual({ List_size: 'Large' });
    expect(await step(page, [{ insert: { from: 'Sizes', part: 'Part 1', configuration: { Size: 'Huge' } } }])).toMatchObject({
      error: { code: 'not-found', message: 'Size has no option named Huge. Its options are Small, Large.' },
    });
    expect(await step(page, [{ insert: { from: 'Sizes', part: 'Part 1', configuration: { Color: 'Red' } } }])).toMatchObject({
      error: { code: 'not-found', message: expect.stringContaining('no configuration input named Color') },
    });
  });

  it('inserts the only part a Part Studio offers when none is named, here and from another document, and asks for a name when it offers several', async () => {
    const page = assembly();
    const from = { documentId: other.documentId, versionId: other.versionId, elementId: other.studio };
    const answer = await step(page, [
      { insert: { from: 'Sizes', configuration: { Size: 'Large' }, ref: 'big' } },
      { insert: { from, configuration: { Size: 'M4' }, ref: 'bolt' } },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(page.state().instances[answer.value.refs.big!]!.configuration).toEqual({ List_size: 'Large' });
    expect(page.state().instances[answer.value.refs.bolt!]).toMatchObject({ source: other.studio, configuration: { List_bolt: 'M4' } });

    const several = assembly({ secondPart: true });
    expect(await step(several, [{ insert: { from: 'Sizes' } }])).toEqual({
      error: { code: 'invalid-args', message: 'Sizes has 2 parts, so name the one to insert. Its parts are Part 1, Part 2.' },
    });
    expect(several.writes()).toEqual([]);
  });

  it("inserts a part or an Assembly from a version of another document, configured by Onshape's ids, as one step", async () => {
    const page = assembly();
    const from = { documentId: other.documentId, versionId: other.versionId, elementId: other.studio };
    const answer = await step(page, [
      { insert: { from, part: 'Bolt', configuration: { List_bolt: 'M4' }, ref: 'bolt' } },
      { insert: { from: { ...from, elementId: other.assembly }, ref: 'box', at: [100, 0, 0] } },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(page.state().instances[answer.value.refs.bolt!]).toMatchObject({ source: other.studio, configuration: { List_bolt: 'M4' } });
    expect(page.state().instances[answer.value.refs.box!]).toMatchObject({ source: other.assembly, assembly: true });
    expect(page.lists.undoStrings).toEqual(['Insert : Gearbox (Acme)', 'Insert : Bolt (Acme)']);
  });

  it('reads a version of another document for its inputs once in a step, however many inserts it gives', async () => {
    const page = assembly();
    const from = { documentId: other.documentId, versionId: other.versionId, elementId: other.studio };
    const before = versionReads;
    const answer = await step(page, [
      { insert: { from, part: 'Bolt', configuration: { Size: 'M4' } } },
      { insert: { from, part: 'Bolt', configuration: { Size: 'M4' }, at: [50, 0, 0] } },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(versionReads - before).toBe(1);
  });

  it("inserts Onshape's standard content as its Insert dialog makes it, in the size and finish asked for, as one step", async () => {
    const page = assembly();
    const nut = { standard: 'ISO', category: 'Nuts', type: 'Hex nuts', component: 'Hex flange nut ISO 4161' };
    // Description is text, which Onshape answers with a value listed, and takes whatever is given.
    const answer = await step(page, [
      { insert: { from: nut, configuration: { Finish: 'Zinc', Size: 'M8', Description: 'Flange nut for the lid' }, ref: 'nut', at: [10, 0, 0] } },
      { fix: 'nut' },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(page.state().instances[answer.value.refs.nut!]).toMatchObject({
      name: 'Hex flange nut ISO 4161 <1>',
      at: [0.01, 0, 0],
      fixed: true,
      standard: 'iso-flange-nut M8 Zinc',
      configuration: { MajorDiameter: '8' },
    });
    expect(page.writes()).toEqual(['ui.assembly.GBTUiAssemblyInsertOccurrence', 'ui.assembly.GBTUiChangeOccurrenceFixedStatus']);
    // The hierarchy level by level, the component solved, each parameter in the dialog's order, and the content made.
    expect(page.standardCalls).toEqual([
      'getHierarchy',
      'getHierarchy',
      'getHierarchy',
      'getHierarchy',
      'getHierarchy',
      'getContentForId',
      'getContentForId',
      'getContentForId',
      'getContentForId',
      'createContentForId',
    ]);
  });

  it('refuses standard content Onshape does not offer, naming what it does, before anything is made or sent', async () => {
    const page = assembly();
    const nut = { standard: 'ISO', category: 'Nuts', type: 'Hex nuts', component: 'Hex flange nut ISO 4161' };
    const refused = async (from: object, configuration?: Record<string, string>) => {
      const answer = await step(page, [{ insert: { from: { ...nut, ...from }, ...(configuration ? { configuration } : {}) } }]);
      return 'error' in answer ? answer.error.message : 'inserted';
    };
    expect(await refused({ standard: 'JIS' })).toBe("Onshape's standard content has no standard JIS. Its standards are ANSI inch, ISO.");
    expect(await refused({ category: 'Washers' })).toBe('ISO has no category Washers. Its categories are Nuts.');
    expect(await refused({ type: 'Square nuts' })).toBe('Nuts has no type Square nuts. Its types are Hex nuts.');
    expect(await refused({ component: 'Wing nut' })).toBe(
      'Hex nuts has no component Wing nut. Its components are Hex flange nut ISO 4161, Hex nut grade A & B ISO 4032.',
    );
    expect(await refused({}, { Size: 'M99' })).toBe('Size has no option M99. Its options are M5, M6, M8.');
    expect(await refused({}, { Material: 'Oak' })).toBe(
      'Hex flange nut ISO 4161 has no parameter Material that cadflow sets. Its parameters are Size, Finish, Description.',
    );
    expect(page.standardCalls).not.toContain('createContentForId');
    expect(page.writes()).toEqual([]);
  });

  it('answers busy with the wait Onshape names when it limits standard content reads, asking once, and turns off only standard content when its service is missing', async () => {
    const nut = { standard: 'ISO', category: 'Nuts', type: 'Hex nuts', component: 'Hex flange nut ISO 4161' };
    const far = assembly({ rateLimited: 1, retryAfter: '120' });
    expect(await step(far, [{ insert: { from: nut } }])).toEqual({
      error: { code: 'busy', message: 'Onshape is limiting how often this account reads standard content. Try again in 120 seconds, as Onshape asks.' },
    });
    expect(far.standardCalls).toEqual(['getHierarchy']);
    expect(far.writes()).toEqual([]);
    const unnamed = assembly({ rateLimited: 1 });
    expect(await step(unnamed, [{ insert: { from: nut } }])).toEqual({
      error: { code: 'busy', message: 'Onshape is limiting how often this account reads standard content. Try again in a while.' },
    });
    const without = assembly({ without: ['StandardContentService'] });
    expect(await step(without, [{ insert: { from: nut } }])).toMatchObject({
      error: { code: 'not-available', message: expect.stringContaining('standard content service was not found') },
    });
    expect(await step(without, [{ insert: { from: 'Part Studio 1', part: 'Part 1' } }])).toHaveProperty('value');
  });

  it('reads standard content once for every insert of it in a step, and again only for what it has not read', async () => {
    const page = assembly();
    const nut = { standard: 'ISO', category: 'Nuts', type: 'Hex nuts', component: 'Hex flange nut ISO 4161' };
    const forty = Array.from({ length: 40 }, (_, i) => ({ insert: { from: nut, configuration: { Size: 'M8' }, at: [i * 10, 0, 0] } }));
    const answer = await step(page, [...forty, { insert: { from: nut, configuration: { Size: 'M6' } } }]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(answer.value.added).toHaveLength(41);
    expect(Object.values(page.state().instances).filter((i) => i.standard === 'iso-flange-nut M8 Plain')).toHaveLength(40);
    // The hierarchy and the component's own parameters once, then each size solved and made once.
    expect(page.standardCalls).toEqual([
      'getHierarchy',
      'getHierarchy',
      'getHierarchy',
      'getHierarchy',
      'getHierarchy',
      'getContentForId',
      'getContentForId',
      'createContentForId',
      'getContentForId',
      'createContentForId',
    ]);
  });

  it('replaces an instance with another part, keeping its id, place and mate, as one step that one undo takes back', async () => {
    const page = assembly();
    const made = await step(page, pair);
    if (!('value' in made)) throw new Error(made.error.message);
    const { a, b } = made.value.refs as { a: string; b: string };
    const before = page.tree();
    const answer = await step(page, [{ replace: a, with: { from: 'Sizes', part: 'Part 1', configuration: { Size: 'Large' } } }]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(page.state().instances[a]).toMatchObject({ name: 'Part 1 <1>', source: 'p3', configuration: { List_size: 'Large' } });
    expect(page.state().instances[b]).toMatchObject({ source: 'p1' });
    expect(page.tree()).toEqual(before);
    expect(page.lists.undoStrings[0]).toBe('Replace Part 1 <1> (Acme)');
    expect(page.writes().slice(-3)).toEqual(['ui.assembly.GBTUiBeginOperation', 'ui.assembly.GBTUiAssemblyReplace', 'ui.GBTUiCommit']);
    expect(page.operationInProgress()).toBe(false);
    page.undo();
    await settle();
    expect(page.state().instances[a]).toMatchObject({ source: 'p1', configuration: {} });
  });

  it('replaces standard content with another size, and every instance of the same with all, from what the step already read', async () => {
    const page = assembly();
    const nut = { standard: 'ISO', category: 'Nuts', type: 'Hex nuts', component: 'Hex flange nut ISO 4161' };
    const answer = await step(page, [
      { insert: { from: nut, configuration: { Size: 'M8' }, ref: 'first' } },
      { insert: { from: nut, configuration: { Size: 'M8' }, ref: 'second', at: [20, 0, 0] } },
      { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'plate' } },
      { replace: 'first', with: { from: nut, configuration: { Size: 'M6' } }, all: true },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    const { first, second, plate } = answer.value.refs as Record<string, string>;
    expect(page.state().instances[first!]).toMatchObject({ name: 'Hex flange nut ISO 4161 <1>', standard: 'iso-flange-nut M6 Plain' });
    expect(page.state().instances[second!]).toMatchObject({ standard: 'iso-flange-nut M6 Plain', at: [0.02, 0, 0] });
    expect(page.state().instances[plate!]).toMatchObject({ source: 'p1' });
    expect(page.standardCalls.filter((c) => c === 'getHierarchy')).toHaveLength(5);
  });

  it('takes back a replace Onshape refuses, with its message and no operation left open, and refuses what it cannot replace before sending', async () => {
    const page = assembly({ refuseReplace: true });
    const made = await step(page, pair.slice(0, 1));
    if (!('value' in made)) throw new Error(made.error.message);
    const { a } = made.value.refs as { a: string };
    const sent = page.writes().length;
    expect(await step(page, [{ replace: a, with: { from: 'Sizes', part: 'Part 1' } }])).toEqual({
      error: { code: 'rejected', message: 'Change 1: Onshape refused it: Cannot replace instances in subassemblies.' },
    });
    expect(page.writes().slice(sent)).toEqual(['ui.assembly.GBTUiBeginOperation', 'ui.assembly.GBTUiAssemblyReplace', 'ui.GBTUiCancel']);
    expect(page.state().instances[a]).toMatchObject({ source: 'p1' });
    expect(page.operationInProgress()).toBe(false);
    expect(await step(page, [{ replace: 'nothing', with: { from: 'Sizes', part: 'Part 1' } }])).toMatchObject({ error: { code: 'not-found' } });
    expect(await step(page, [{ replace: a, with: { from: 'Sizes', part: 'Part 9' } }])).toEqual({
      error: { code: 'not-found', message: 'Sizes has no part named Part 9. Its parts are Part 1.' },
    });
    expect(page.writes()).toHaveLength(sent + 3);
  });

  it('takes back a replace whose commit Onshape refuses, leaving the instance as it was', async () => {
    const page = assembly({ refuse: ['ui.GBTUiCommit'] });
    const made = await step(page, [{ insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'a' } }]);
    const a = 'value' in made ? made.value.refs.a! : '';
    const sent = page.writes().length;
    expect(await step(page, [{ replace: a, with: { from: 'Sizes', part: 'Part 1' } }])).toMatchObject({ error: { code: 'rejected' } });
    expect(page.writes().slice(sent)).toEqual(['ui.assembly.GBTUiBeginOperation', 'ui.assembly.GBTUiAssemblyReplace', 'ui.GBTUiCommit', 'ui.GBTUiCancel']);
    expect(page.state().instances[a]).toMatchObject({ source: 'p1' });
    expect(page.operationInProgress()).toBe(false);
  });

  it('fixes an instance of an Assembly that an earlier change in the step replaces with a part', async () => {
    const page = assembly();
    const answer = await step(page, [
      { insert: { from: 'Assembly 2', ref: 'sub' } },
      { replace: 'sub', with: { from: 'Part Studio 1', part: 'Part 1' } },
      { fix: 'sub' },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(page.state().instances[answer.value.refs.sub!]).toMatchObject({ source: 'p1', fixed: true });
    const every = await step(page, [
      { insert: { from: 'Assembly 2', ref: 'next' } },
      { replace: 'next', with: { from: 'Part Studio 1', part: 'Part 1' }, all: true },
      { fix: 'next' },
    ]);
    if (!('value' in every)) throw new Error(every.error.message);
    expect(page.state().instances[every.value.refs.next!]).toMatchObject({ source: 'p1', fixed: true });
  });

  it('inserts a configured part from another document in its default configuration when none is given', async () => {
    const page = assembly();
    const from = { documentId: other.documentId, versionId: other.versionId, elementId: other.studio };
    const answer = await step(page, [{ insert: { from, part: 'Bolt', ref: 'bolt' } }]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(page.state().instances[answer.value.refs.bolt!]).toMatchObject({ source: other.studio, configuration: { List_bolt: 'M3' } });
  });

  it.each(['plain', 'unlisted'] as const)('inserts a part of another document whose Part Studio has no configuration (%s)', async (studio) => {
    const page = assembly();
    const from = { documentId: other.documentId, versionId: other.versionId, elementId: other[studio] };
    const answer = await step(page, [{ insert: { from, ref: 'plate' } }]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(page.state().instances[answer.value.refs.plate!]).toMatchObject({ source: other[studio], configuration: {} });
  });

  it('inserts a composite part, as the Insert dialog offers it', async () => {
    const page = assembly({ compositePart: true });
    expect(await step(page, [{ insert: { from: 'Part Studio 1', part: 'Motor' } }])).toHaveProperty('value');
  });

  it('keeps an inserted Assembly that has a pattern failing inside it', async () => {
    const page = assembly({ failingInside: true });
    expect(await step(page, [{ insert: { from: 'Assembly 2' } }])).toHaveProperty('value');
    expect(page.tree()).toEqual(['Assembly 2 <1> at 0,0,0']);
  });

  it('refuses an insert from another document that Onshape offers nothing for, before anything is sent', async () => {
    const page = assembly();
    const from = { documentId: other.documentId, versionId: other.versionId, elementId: other.studio };
    const refused = async (insert: Record<string, unknown>) => {
      const answer = await step(page, [{ insert: { from, ...insert } }]);
      return 'error' in answer ? answer.error : answer;
    };
    expect(await refused({ part: 'Bolt', configuration: { List_bolt: 'M99' } })).toEqual({
      code: 'not-found',
      message: 'Size has no option named M99. Its options are M3, M4, M5.',
    });
    // Onshape offers no part for M5.
    expect(await refused({ part: 'Bolt', configuration: { Size: 'M5' } })).toEqual({
      code: 'invalid-args',
      message: 'Onshape offers no parts of that tab in that configuration.',
    });
    expect(await refused({ part: 'Nut', configuration: { List_bolt: 'M3' } })).toEqual({
      code: 'not-found',
      message: 'That tab has no part named Nut. Its parts are Bolt.',
    });
    expect(await step(page, [{ insert: { from: { ...from, elementId: other.assembly }, part: 'Bolt' } }])).toEqual({
      error: { code: 'invalid-args', message: 'That tab is an Assembly: it is inserted whole, with no part.' },
    });
    for (const configuration of [undefined, { List_bolt: 'M3' }]) {
      expect(await step(page, [{ insert: { from: { ...from, versionId: 'aaaaaaaaaaaaaaaaaaaaaaaa' }, part: 'Bolt', configuration } }])).toEqual({
        error: {
          code: 'invalid-args',
          message:
            'Onshape offers nothing to insert from that tab: check the ids of the document, its version and the tab, and that you can open the document.',
        },
      });
    }
    expect(page.writes()).toEqual([]);
  });

  it("undoes a whole step and redoes it with Onshape's own undo and redo, as Ctrl+Z and Ctrl+Y do", async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    await step(page, pair, changing);
    const entries = ['Rename : Pair (Acme)', 'Insert feature : Fastened (Acme)', 'Insert : Part 1 (Acme)', 'Insert : Part 1 (Acme)'];
    expect(await changing.call('onshape.undo', { elementId: 'a1', workspaceId: 'w1' })).toEqual({ value: { entries } });
    expect(page.tree()).toEqual([]);
    expect(await changing.call('onshape.redo', { elementId: 'a1', workspaceId: 'w1' })).toEqual({ value: { entries } });
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0', 'Part 1 <2> at 0,0,0', 'Pair (hidden)']);
  });

  it('answers an undo only once Onshape answered it and the 3D view shows the model it left', async () => {
    const page = assembly({ viewLag: 300 });
    const changing = onshapeChanges(page.root);
    await step(page, [pair[0]], changing);
    const connection = page.root.btTs.ui.controller.documentcontroller.Controller.getOpenDocumentController().elementConnection as {
      connection: { waitingPromises: object };
    };
    expect(await changing.call('onshape.undo', { elementId: 'a1', workspaceId: 'w1' })).toEqual({ value: { entries: ['Insert : Part 1 (Acme)'] } });
    expect(Object.keys(connection.connection.waitingPromises)).toEqual([]);
  });

  it('inserts a part twice and fastens the two as one step, which one undo takes back and one redo puts back', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const answer = await step(page, pair, changing);
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(answer.value.added).toHaveLength(3);
    expect(answer.value.refs).toEqual({ a: answer.value.added[0], b: answer.value.added[1], pair: answer.value.added[2] });
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0', 'Part 1 <2> at 0,0,0', 'Pair (hidden)']);
    // As Onshape's mate dialog makes one: the new mate is answered, added and committed.
    expect(page.writes()).toEqual([
      'ui.assembly.GBTUiAssemblyInsertOccurrence',
      'ui.assembly.GBTUiAssemblyInsertOccurrence',
      'ui.assembly.GBTUiCreateInferencedMate',
      'ui.assembly.GBTUiAssemblyAddNode',
      'ui.GBTUiCommit',
      'ui.GBTUiRenameFeature',
    ]);
    expect(page.lists.undoStrings).toEqual(['Rename : Pair (Acme)', 'Insert feature : Fastened (Acme)', 'Insert : Part 1 (Acme)', 'Insert : Part 1 (Acme)']);
    page.undo();
    await settle();
    expect(page.tree()).toEqual([]);
    page.redo();
    await settle();
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0', 'Part 1 <2> at 0,0,0', 'Pair (hidden)']);
  });

  it('inserts two parts, reads the tree, then fastens them by the ids the first part answered, all as one step that one undo takes back', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const read: string[][] = [];
    const more = async (result: { refs: Record<string, string> }) => {
      if (read.length > 0) return null;
      read.push(page.tree());
      return { plan: plan([{ mate: { type: 'fastened', between: [{ origin: result.refs.b }, { origin: result.refs.a }], ref: 'pair', name: 'Pair' } }]) };
    };
    const answer = (await changing.call('assembly.change', { elementId: 'a1', workspaceId: 'w1', by: 'Acme', plan: plan(pair.slice(0, 2)), more })) as Answer;
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(read).toEqual([['Part 1 <1> at 0,0,0', 'Part 1 <2> at 60,0,0']]);
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0', 'Part 1 <2> at 0,0,0', 'Pair (hidden)']);
    expect(answer.value.refs).toEqual({ a: answer.value.added[0], b: answer.value.added[1], pair: answer.value.added[2] });
    page.undo();
    await settle();
    expect(page.tree()).toEqual([]);
  });

  it('fixes, in a later part, an instance of an Assembly an earlier part replaced with a part', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    let sent = false;
    const more = async () => (sent ? null : ((sent = true), { plan: plan([{ fix: 'sub' }]) }));
    const answer = (await changing.call('assembly.change', {
      elementId: 'a1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ insert: { from: 'Assembly 2', ref: 'sub' } }, { replace: 'sub', with: { from: 'Part Studio 1', part: 'Part 1' } }]),
      more,
    })) as Answer;
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(page.state().instances[answer.value.refs.sub!]).toMatchObject({ source: 'p1', fixed: true });
  });

  it('reads standard content once for a step, however many parts insert it', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const nut = { standard: 'ISO', category: 'Nuts', type: 'Hex nuts', component: 'Hex flange nut ISO 4161' };
    const rest = [
      plan([{ insert: { from: nut, configuration: { Size: 'M8' }, at: [20, 0, 0] } }]),
      plan([{ insert: { from: nut, configuration: { Size: 'M8' }, at: [40, 0, 0] } }]),
    ];
    const more = async () => (rest.length > 0 ? { plan: rest.shift() } : null);
    const answer = (await changing.call('assembly.change', {
      elementId: 'a1',
      workspaceId: 'w1',
      by: 'Acme',
      plan: plan([{ insert: { from: nut, configuration: { Size: 'M8' } } }]),
      more,
    })) as Answer;
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(answer.value.added).toHaveLength(3);
    expect(page.standardCalls.filter((c) => c === 'getHierarchy')).toHaveLength(5);
  });

  it('inserts onto a connector made in the same step, which takes the instance there', async () => {
    const page = assembly();
    const answer = await step(page, [
      { insert: { from: 'Part Studio 1', part: 'JID', ref: 'base' } },
      { connector: { on: 'base', offset: [0, 0, 25], ref: 'top', name: 'Top' } },
      { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'lid', onto: { connector: 'top' } } },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0', 'Part 1 <2> at 0,0,25', 'Top', 'Fastened 2 (hidden)']);
    expect(Object.keys(answer.value.refs)).toEqual(['base', 'top', 'lid']);
    expect(page.writes()).toContain('ui.assembly.GBTUiAssemblyAddNode');
  });

  it('moves, fixes, hides, shows and unfixes, each one entry, and sends nothing for what already is', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const answer = await step(page, [pair[0]], changing);
    const id = 'value' in answer ? answer.value.added[0]! : '';
    await step(page, [{ move: id, to: [10, 20, 30] }], changing);
    await step(page, [{ fix: id }, { hide: id }], changing);
    expect(page.tree()).toEqual(['Part 1 <1> at 10,20,30 fixed hidden']);
    const before = page.writes().length;
    await step(page, [{ fix: id }, { hide: id }, { move: id, to: [10, 20, 30] }], changing);
    expect(page.writes()).toHaveLength(before);
    await step(page, [{ show: id }, { unfix: id }], changing);
    expect(page.tree()).toEqual(['Part 1 <1> at 10,20,30']);
    expect(page.lists.undoStrings.slice(0, 4)).toEqual([
      'Unfix : Part 1 <1> (Acme)',
      'Show : Part 1 <1> (Acme)',
      'Hide : Part 1 <1> (Acme)',
      'Fix : Part 1 <1> (Acme)',
    ]);
  });

  it("hides and shows the origin, a mate and a mate connector as their rows' eyes do, each one entry", async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    // Onshape makes a mate hidden and a mate connector shown.
    const made = await step(page, [...pair, { connector: { on: 'a', ref: 'c' } }, { hide: 'origin' }, { show: 'pair' }, { hide: 'c' }], changing);
    if (!('value' in made)) throw new Error(made.error.message);
    const { pair: mate, c } = made.value.refs;
    expect(page.tree()).toEqual(['Origin (hidden)', 'Part 1 <1> at 0,0,0', 'Part 1 <2> at 0,0,0', 'Pair', 'Mate connector 2 (hidden)']);
    expect(page.lists.undoStrings.slice(0, 3)).toEqual(['Hide : Mate connector 2 (Acme)', 'Show : Pair (Acme)', 'Hide : Origin (Acme)']);
    // What already is sends nothing.
    const before = page.writes().length;
    await step(page, [{ hide: 'origin' }, { show: mate! }, { hide: c! }], changing);
    expect(page.writes()).toHaveLength(before);
    // By the names the tree shows, as by the ids.
    expect(await step(page, [{ show: 'origin' }, { hide: 'Pair' }, { show: 'Mate connector 2' }], changing)).toMatchObject({ value: {} });
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0', 'Part 1 <2> at 0,0,0', 'Pair (hidden)', 'Mate connector 2']);
    // One Ctrl+Z takes the whole step back.
    page.undo();
    await settle();
    expect(page.tree()).toEqual(['Origin (hidden)', 'Part 1 <1> at 0,0,0', 'Part 1 <2> at 0,0,0', 'Pair', 'Mate connector 2 (hidden)']);
  });

  it('hides and shows a mate inside a folder of mates, and refuses the folder', async () => {
    const page = assembly();
    const made = await step(page, [...pair, { folder: { name: 'Joints', holds: ['pair'], ref: 'f' } }]);
    if (!('value' in made)) throw new Error(made.error.message);
    const { pair: mate, f } = made.value.refs;
    // Onshape makes a mate hidden.
    expect(page.tree()).toContain('Pair (hidden)');
    expect(await step(page, [{ show: mate! }])).toMatchObject({ value: {} });
    expect(page.tree()).toContain('Pair');
    expect(await step(page, [{ hide: mate! }])).toMatchObject({ value: {} });
    expect(page.tree()).toContain('Pair (hidden)');
    const before = page.writes().length;
    await step(page, [{ hide: mate! }]);
    expect(page.writes()).toHaveLength(before);
    expect(await step(page, [{ hide: f! }])).toEqual({ error: { code: 'invalid-args', message: `${f!} is a folder of mates. Hide the mates in it.` } });
  });

  it('refuses to hide a folder, a group, and what is not in the Assembly', async () => {
    const page = assembly();
    const made = await step(page, [...pair.slice(0, 2), { folder: { name: 'Pair', holds: ['a', 'b'], ref: 'f' } }]);
    if (!('value' in made)) throw new Error(made.error.message);
    expect(await step(page, [{ hide: made.value.refs.f! }])).toEqual({
      error: { code: 'invalid-args', message: `${made.value.refs.f!} is a folder. Hide the instances in it.` },
    });
    // Onshape's mate list has no eye on a group, relation or replicate.
    const grouped = await step(page, [{ group: { holds: [made.value.refs.a!, made.value.refs.b!], ref: 'g' } }]);
    if (!('value' in grouped)) throw new Error(grouped.error.message);
    const refused = { error: { code: 'invalid-args', message: expect.stringContaining('has no eye to hide it') } };
    expect(await step(page, [{ hide: grouped.value.refs.g! }])).toEqual(refused);
    expect(await step(page, [{ group: { holds: [made.value.refs.a!, made.value.refs.b!], ref: 'h' } }, { hide: 'h' }])).toEqual(refused);
    expect(await step(page, [{ hide: 'nothing' }])).toEqual({
      error: {
        code: 'not-found',
        message:
          'This Assembly has no instance, mate or mate connector named nothing. Its instances, mates and mate connectors are Part 1 <1>, Part 1 <2>, Group 1.',
      },
    });
  });

  it('takes the whole step back when Onshape refuses a change, and answers with its message', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const first = await step(page, [pair[0]], changing);
    const id = 'value' in first ? first.value.added[0]! : '';
    await step(page, [{ fix: id }], changing);
    const moved = await step(page, [pair[1], { move: id, to: [5, 0, 0] }], changing);
    expect(moved).toEqual({ error: { code: 'rejected', message: 'Change 2: Onshape refused it: Moving instances had no effect.' } });
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0 fixed']);
  });

  it('reads each change only once the 3D view shows the one before it', async () => {
    const page = assembly({ viewLag: 300 });
    const changing = onshapeChanges(page.root);
    const first = await step(page, [pair[0]], changing);
    const id = 'value' in first ? first.value.added[0]! : '';
    expect(await step(page, [{ fix: id }, { unfix: id }], changing)).toMatchObject({ value: {} });
    expect(page.writes().filter((name) => name.endsWith('FixedStatus'))).toHaveLength(2);
    expect(page.state().instances[id]!.fixed).toBe(false);
  });

  it('fails and takes the step back when Onshape never shows a change it made', async () => {
    const page = assembly({ viewLag: 8000 });
    const changing = onshapeChanges(page.root);
    const step1 = await step(page, [pair[0]], changing);
    // The undo goes, but the 3D view does not show it either, so the answer says to look.
    expect(step1).toEqual({
      error: {
        code: 'failed',
        message: expect.stringMatching(
          /^Change 1: Onshape made the change, but did not show it in time\. cadflow sent Onshape's undo for the 1 change the step made, but Onshape has not shown it yet/,
        ),
      },
    });
    expect(page.lists.undoStrings).toEqual([]);
  });

  it('reads what a mate moved only once the 3D view shows the solve', async () => {
    const page = assembly({ viewLag: 900 });
    const changing = onshapeChanges(page.root);
    const made = await step(page, [pair[0], pair[1]], changing);
    const refs = 'value' in made ? made.value.refs : {};
    // The mate brings b to a, at the origin, while the 3D view still shows b at 60 mm.
    const answer = await step(
      page,
      [{ mate: { type: 'fastened', between: [{ origin: refs.b! }, { origin: refs.a! }] } }, { move: refs.b!, to: [60, 0, 0] }],
      changing,
    );
    expect(answer).toMatchObject({ value: {} });
    expect(page.writes()).toContain('assembly.GBTAlignAxisTransformOccurrences');
    expect(page.state().instances[refs.b!]!.at).toEqual([0.06, 0, 0]);
  });

  it("waits for a view of the version a write made, though the model's version is late too", async () => {
    const page = assembly({ viewLag: 900, versionLag: 250 });
    const changing = onshapeChanges(page.root);
    const made = await step(page, [pair[0], pair[1]], changing);
    const refs = 'value' in made ? made.value.refs : {};
    const answer = await step(
      page,
      [{ mate: { type: 'fastened', between: [{ origin: refs.b! }, { origin: refs.a! }] } }, { move: refs.b!, to: [60, 0, 0] }],
      changing,
    );
    expect(answer).toMatchObject({ value: {} });
    expect(page.state().instances[refs.b!]!.at).toEqual([0.06, 0, 0]);
  });

  it('starts a step only once the 3D view shows the model after a step taken back', async () => {
    const page = assembly({ viewLag: 900 });
    const changing = onshapeChanges(page.root);
    const made = await step(page, [pair[0], pair[1]], changing);
    const refs = 'value' in made ? made.value.refs : {};
    await step(page, [{ fix: refs.a! }], changing);
    expect(
      await step(page, [{ mate: { type: 'fastened', between: [{ origin: refs.b! }, { origin: refs.a! }] } }, { move: refs.a!, to: [5, 0, 0] }], changing),
    ).toMatchObject({ error: { code: 'rejected' } });
    expect(await step(page, [{ move: refs.b!, to: [0, 0, 0] }], changing)).toMatchObject({ value: {} });
    expect(page.state().instances[refs.b!]!.at).toEqual([0, 0, 0]);
  });

  it("starts after the person's undo has landed, though the model's version and the view are late", async () => {
    const page = assembly({ viewLag: 300, versionLag: 250 });
    const changing = onshapeChanges(page.root);
    const made = await step(page, [pair[0], pair[1]], changing);
    const refs = 'value' in made ? made.value.refs : {};
    await step(page, [{ fix: refs.a! }], changing);
    page.undo();
    const answer = await step(
      page,
      [{ mate: { type: 'fastened', between: [{ origin: refs.b! }, { origin: refs.a! }] } }, { move: refs.b!, to: [60, 0, 0] }],
      changing,
    );
    expect(answer).toMatchObject({ value: {} });
    expect(page.state().instances[refs.b!]!.at).toEqual([0.06, 0, 0]);
  });

  it('starts only when no call waits and the view is current, in the same instant', async () => {
    const page = assembly({ viewLag: 300 });
    const changing = onshapeChanges(page.root);
    const made = await step(page, [pair[0]], changing);
    const id = 'value' in made ? made.value.added[0]! : '';
    page.remoteEdit();
    // A call from the person, sent while the view still trails the other edit.
    setTimeout(() => page.callPending(400), 100);
    expect(await step(page, [{ fix: id }], changing)).toMatchObject({ value: {} });
    expect(page.overlapping).toEqual([]);
  });

  it('stops a step when another edit is sent from the tab during it, rather than guess which version shows it', async () => {
    const page = assembly({ viewLag: 300 });
    const changing = onshapeChanges(page.root);
    const made = await step(page, [pair[0], pair[1]], changing);
    const refs = 'value' in made ? made.value.refs : {};
    setTimeout(() => page.callPending(10, 'Hide : Part 1 <1>'), 50);
    const answer = await step(page, [{ fix: refs.a! }], changing);
    // The fix was made and stays, and the answer says so, as take-back never undoes another's edit.
    expect(answer).toMatchObject({
      error: {
        code: 'failed',
        message: expect.stringMatching(
          /^Change 1 was made\. Another edit was sent to Onshape from this tab during the step, so cadflow did not take back the 1 change it made/,
        ),
      },
    });
    expect(page.state().instances[refs.a!]!.fixed).toBe(true);
  });

  it('answers a refused step with its own refusal once the undo shows, though a change in it put a value back', async () => {
    const page = assembly({ refuse: ['ui.assembly.GBTUiChangeOccurrenceVisibility'] });
    const changing = onshapeChanges(page.root);
    const made = await step(page, [pair[0]], changing);
    const id = 'value' in made ? made.value.added[0]! : '';
    const started = Date.now();
    expect(await step(page, [{ fix: id }, { unfix: id }, { hide: id }], changing)).toEqual({
      error: { code: 'rejected', message: 'Change 3: Onshape refused it: Onshape refused this on purpose.' },
    });
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('does not pass over a change once another edit was sent while it was read', async () => {
    let person = () => {};
    const page = assembly({ onRead: (count) => count === 2 && person() });
    const changing = onshapeChanges(page.root);
    const made = await step(page, pair, changing);
    const refs = 'value' in made ? made.value.refs : {};
    person = () => page.callPending(50, 'Undo : 1 steps');
    // The mate already is fastened, so the edit would be passed over.
    expect(await step(page, [{ edit: refs.pair!, settings: { type: 'fastened' } }], changing)).toMatchObject({ error: { code: 'failed' } });
  });

  it('adds no mate once another edit is sent while Onshape answers what the mate would be', async () => {
    let person = () => {};
    const page = assembly({ onSend: (name) => name === 'ui.assembly.GBTUiCreateInferencedMate' && person() });
    const changing = onshapeChanges(page.root);
    const made = await step(page, [pair[0], pair[1]], changing);
    const refs = 'value' in made ? made.value.refs : {};
    person = () => page.callPending(50, 'Undo : 1 steps');
    const before = page.writes().length;
    const answer = await step(page, [{ mate: { type: 'fastened', between: [{ origin: refs.b! }, { origin: refs.a! }] } }], changing);
    expect(answer).toEqual({ error: { code: 'failed', message: 'Change 1: Another edit was sent from this tab during the step, so cadflow sent nothing.' } });
    expect(page.writes().slice(before)).toEqual(['ui.assembly.GBTUiCreateInferencedMate']);
  });

  it('cancels a width mate it opened once another edit is sent while Onshape makes its connector', async () => {
    let person = () => {};
    const page = assembly({ onSend: (name) => name === 'ui.assembly.GBTUiCreateMateConnector' && person() });
    const changing = onshapeChanges(page.root);
    const made = await step(page, [pair[0], pair[1]], changing);
    const refs = 'value' in made ? made.value.refs : {};
    person = () => page.callPending(50, 'Undo : 1 steps');
    const answer = await step(
      page,
      [
        {
          mate: {
            type: 'width',
            tab: [
              { instance: refs.b!, id: 'JTG', at: 'centroid' },
              { instance: refs.b!, id: 'JTK', at: 'centroid' },
            ],
            width: [{ origin: refs.a! }, { origin: refs.a! }],
          },
        },
      ],
      changing,
    );
    expect(answer).toEqual({
      error: { code: 'failed', message: 'Change 1: Another edit was sent from this tab during the step, so cadflow canceled the change it had opened.' },
    });
    expect(page.writes().at(-1)).toBe('ui.GBTUiCancel');
    expect(page.writes()).not.toContain('ui.GBTUiCommit');
  });

  it('checks an edit to a mate or connector the same step makes before anything is sent', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const made = await step(page, [pair[0], pair[1]], changing);
    const refs = 'value' in made ? made.value.refs : {};
    const before = page.writes().length;
    const mate = { mate: { type: 'fastened', between: [{ origin: refs.b! }, { origin: refs.a! }], ref: 'joint' } };
    expect(await step(page, [mate, { edit: 'joint', settings: { limits: { z: { max: 4 } } } }], changing)).toEqual({
      error: { code: 'invalid-args', message: 'joint is a fastened mate, which Onshape gives no limits.' },
    });
    expect(await step(page, [mate, { edit: 'joint', settings: { type: 'revolute', rotation: { axis: 'z', angle: 30 } } }], changing)).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('turns freely about its z axis') },
    });
    expect(await step(page, [mate, { edit: 'joint', parameters: { mateOffsetEnabled: true } }], changing)).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('joint is a mate: give its settings') },
    });
    expect(await step(page, [{ connector: { on: refs.a!, ref: 'c' } }, { edit: 'c', settings: { limits: null } }], changing)).toEqual({
      error: { code: 'invalid-args', message: 'c is a mate connector, which has no limits setting.' },
    });
    // Checked as the edit leaves the mate, on top of what it was made with.
    const turned = { mate: { type: 'fastened', between: [{ origin: refs.b! }, { origin: refs.a! }], rotation: { axis: 'z', angle: 30 }, ref: 'joint' } };
    expect(await step(page, [turned, { edit: 'joint', settings: { type: 'revolute' } }], changing)).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('turns freely about its z axis') },
    });
    const rail = { mate: { type: 'slider', between: [{ origin: refs.b! }, { origin: refs.a! }], limits: { z: { max: 10 } }, ref: 'rail' } };
    expect(await step(page, [rail, { edit: 'rail', settings: { limits: { z: { min: 20 } } } }], changing)).toEqual({
      error: { code: 'invalid-args', message: "rail's z limit would run from 20 mm to 10 mm: its min is more than its max." },
    });
    expect(page.writes().slice(before)).toEqual([]);
    // Limits taken away by an earlier edit do not hold a later one back.
    expect(
      await step(page, [rail, { edit: 'rail', settings: { limits: null } }, { edit: 'rail', settings: { limits: { z: { min: 20 } } } }], changing),
    ).toMatchObject({ value: expect.any(Object) });
  });

  it('claims no undo for a step that made nothing', async () => {
    let person = () => {};
    const page = assembly({ onRead: (count) => count === 2 && person() });
    const changing = onshapeChanges(page.root);
    const made = await step(page, pair, changing);
    const refs = 'value' in made ? made.value.refs : {};
    person = () => page.callPending(5300, 'Undo : 1 steps');
    const answer = await step(page, [{ edit: refs.pair!, settings: { type: 'revolute' } }], changing);
    expect(answer).toEqual({ error: { code: 'failed', message: 'Change 1: Another edit was sent from this tab during the step, so cadflow sent nothing.' } });
  });

  it("never undoes the person's edit sent while a refused step waits to be taken back", async () => {
    let person = () => {};
    const page = assembly({ refuse: ['assembly.GBTAlignAxisTransformOccurrences'], onRefuse: () => person(), listLag: 500 });
    const changing = onshapeChanges(page.root);
    const made = await step(page, [pair[0]], changing);
    const id = 'value' in made ? made.value.added[0]! : '';
    // Onshape shows the step's entry half a second late, and the person's hide goes out while take-back
    // waits for it, after its first look for another edit.
    person = () => setTimeout(() => page.callPending(30, 'Hide : Part 1 <1>'), 50);
    const answer = await step(page, [{ fix: id }, { move: id, to: [5, 0, 0] }], changing);
    expect(answer).toMatchObject({
      error: { code: 'failed', message: expect.stringContaining('Another edit was sent to Onshape from this tab during the step') },
    });
    expect(page.sent.filter((name) => name === 'ui.GBTUiUndo')).toEqual([]);
  });

  it('sends nothing more once another edit is sent while a change is being read', async () => {
    // The person's Ctrl+Z goes while cadflow reads the mate's definition to send the edit: the
    // first read checks the edit before the step starts, the second is the one before it is sent.
    let person = () => {};
    const page = assembly({ onRead: (count) => count === 2 && person() });
    const changing = onshapeChanges(page.root);
    const made = await step(page, pair, changing);
    const refs = 'value' in made ? made.value.refs : {};
    person = () => page.callPending(50, 'Undo : 1 steps');
    const before = page.writes().length;
    const answer = step(page, [{ edit: refs.pair!, settings: { type: 'revolute' } }], changing);
    expect(await answer).toMatchObject({
      error: { code: 'failed', message: 'Change 1: Another edit was sent from this tab during the step, so cadflow sent nothing.' },
    });
    expect(page.writes().slice(before)).toEqual([]);
  });

  it('takes back a change Onshape made when the 3D view goes missing', async () => {
    const page = assembly({ viewGoneAfter: 'ui.assembly.GBTUiCreateInferencedMate' });
    const changing = onshapeChanges(page.root);
    const made = await step(page, [pair[0], pair[1]], changing);
    const refs = 'value' in made ? made.value.refs : {};
    const answer = await step(page, [{ mate: { type: 'fastened', between: [{ origin: refs.b! }, { origin: refs.a! }] } }], changing);
    expect(answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('Onshape has not shown it yet') } });
    expect(page.tree().filter((line) => line.startsWith('Fastened'))).toEqual([]);
  });

  it('sends nothing for a number a mate already holds, however Onshape wrote it', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const made = await step(page, pair, changing);
    const refs = 'value' in made ? made.value.refs : {};
    await step(page, [{ edit: refs.pair!, settings: { offset: [0, 0, 10] } }], changing);
    const before = page.writes().length;
    expect(await step(page, [{ edit: refs.pair!, settings: { offset: [0, 0, 10] } }], changing)).toMatchObject({ value: {} });
    expect(page.writes()).toHaveLength(before);
  });

  it('replaces a formula with the number asked for, though they agree', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const made = await step(page, pair, changing);
    const refs = 'value' in made ? made.value.refs : {};
    await step(page, [{ edit: refs.pair!, settings: { offset: [0, 0, 10] } }], changing);
    Object.assign(
      page.state().features[refs.pair!]!.parameters.find((p) => p.parameterId === 'mateOffsetDistanceZ')!,
      { expression: '#gap', value: 10, units: 'millimeter' },
    );
    const before = page.writes().length;
    expect(await step(page, [{ edit: refs.pair!, settings: { offset: [0, 0, 10] } }], changing)).toMatchObject({ value: {} });
    expect(page.writes().slice(before)).toEqual(['ui.GBTUiQuickEditFeature']);
  });

  it('takes back an edit Onshape made, even when reading it back fails', async () => {
    const page = assembly({ unreadable: true });
    const changing = onshapeChanges(page.root);
    const made = await step(page, [...pair, { fix: 'a' }], changing);
    const refs = 'value' in made ? made.value.refs : {};
    const refused = await step(
      page,
      [
        { edit: refs.pair!, settings: { type: 'revolute' } },
        { move: refs.a!, to: [5, 0, 0] },
      ],
      changing,
    );
    expect(refused).toMatchObject({ error: { code: 'rejected' } });
    expect(page.state().features[refs.pair!]!.parameters[0]!.value).toBe('FASTENED');
  });

  it('answers a refused step only once the model no longer shows what was taken back', async () => {
    const page = assembly({ modelLag: 300 });
    const changing = onshapeChanges(page.root);
    const first = await step(page, [pair[0]], changing);
    const id = 'value' in first ? first.value.added[0]! : '';
    await step(page, [{ fix: id }], changing);
    await step(page, [{ unfix: id }], changing);
    const refs = { a: id };
    const bad = await step(
      page,
      [{ connector: { on: refs.a, ref: 'c' } }, { mate: { type: 'revolute', between: [{ origin: refs.a }, { connector: 'c' }] } }],
      changing,
    );
    expect(bad).toMatchObject({ error: { code: 'rejected' } });
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0']);
  });

  it('takes back a mate Onshape leaves failing, with its message, and leaves no edit open', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const first = await step(page, [pair[0], { connector: { on: 'a', ref: 'c' } }], changing);
    const refs = 'value' in first ? first.value.refs : {};
    const bad = await step(page, [{ mate: { type: 'revolute', between: [{ origin: refs.a! }, { connector: refs.c! }] } }], changing);
    expect(bad).toEqual({ error: { code: 'rejected', message: 'Onshape could not build the result. Revolute 2: Mate cannot resolve mate connectors.' } });
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0', 'Mate connector 1']);
  });

  it('puts two instances in a folder, renames it, moves one out and back in, and unpacks it, each read back', async () => {
    const page = assembly();
    const { value } = (await step(page, pair.slice(0, 2))) as { value: { refs: Record<string, string> } };
    const [a, b] = [value.refs.a!, value.refs.b!];
    const made = await step(page, [{ folder: { name: 'Pair', holds: [a, b], ref: 'pair' } }]);
    if (!('value' in made)) throw new Error(made.error.message);
    const folder = made.value.refs.pair!;
    expect(made.value.added).toEqual([folder]);
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0 in Pair', 'Part 1 <2> at 60,0,0 in Pair']);
    expect(page.lists.undoStrings[0]).toBe('Insert folder : Pair');
    expect(
      await step(page, [
        { rename: folder, name: 'Blocks' },
        { move: b, after: folder },
      ]),
    ).toMatchObject({ value: {} });
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0 in Blocks', 'Part 1 <2> at 60,0,0']);
    expect(page.lists.undoStrings.slice(0, 2)).toEqual(['Restructure : Part 1 <2> (Acme)', 'Rename : Blocks (Acme)']);
    expect(await step(page, [{ move: b, into: folder }])).toMatchObject({ value: {} });
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0 in Blocks', 'Part 1 <2> at 60,0,0 in Blocks']);
    // An instance in a folder is still found by its id.
    expect(await step(page, [{ hide: b }, { show: b }])).toMatchObject({ value: {} });
    expect(await step(page, [{ unpack: folder }])).toMatchObject({ value: {} });
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0', 'Part 1 <2> at 60,0,0']);
    // One Ctrl+Z takes the unpack back, and then the step that moved it in.
    page.undo();
    await settle();
    expect(page.tree()).toEqual(['Part 1 <1> at 0,0,0 in Blocks', 'Part 1 <2> at 60,0,0 in Blocks']);
  });

  it('puts an instance last when it moves into the folder it is already in', async () => {
    const page = assembly();
    const { value } = (await step(page, [...pair.slice(0, 2), { folder: { name: 'Pair', holds: ['a', 'b'], ref: 'pair' } }])) as {
      value: { refs: Record<string, string> };
    };
    expect(await step(page, [{ move: value.refs.a!, into: value.refs.pair! }])).toMatchObject({ value: {} });
    expect(page.lists.undoStrings[0]).toBe('Restructure : Part 1 <1> (Acme)');
    const tree =
      page.root.btTs.ui.controller.documentcontroller.Controller.getOpenDocumentController().documentModel.getActiveElement().definition.assemblyTree
        .pathToNodes;
    expect([value.refs.a!, value.refs.b!].map((id) => (tree.get(`${value.refs.pair!}.${id}`) as unknown as { indexInParent: number }).indexInParent)).toEqual([
      1, 0,
    ]);
  });

  it('refuses to delete a folder or rename an instance, and a folder of what is not there', async () => {
    const page = assembly();
    const { value } = (await step(page, [...pair.slice(0, 2), { folder: { name: 'Pair', holds: ['a', 'b'], ref: 'pair' } }])) as {
      value: { refs: Record<string, string> };
    };
    expect(await step(page, [{ delete: value.refs.pair! }])).toEqual({
      error: { code: 'invalid-args', message: `${value.refs.pair!} is a folder. Unpack it, or delete what it holds.` },
    });
    expect(await step(page, [{ rename: value.refs.a!, name: 'Left' }])).toEqual({
      error: { code: 'invalid-args', message: `Onshape does not rename instances, and ${value.refs.a!} is one. Rename mates, mate connectors and folders.` },
    });
    expect(await step(page, [{ folder: { name: 'None', holds: ['Mzz'] } }])).toMatchObject({
      error: { code: 'not-found', message: expect.stringContaining('no instance, mate, mate connector or folder named Mzz') },
    });
    expect(await step(page, [{ move: value.refs.a!, into: value.refs.b! }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('is not a folder') },
    });
  });

  it('refuses what is not there before sending anything', async () => {
    const page = assembly();
    expect(await step(page, [{ mate: { type: 'fastened', between: [{ origin: 'a' }, { connector: 'nowhere' }] } }])).toEqual({
      error: { code: 'not-found', message: 'This Assembly has no instance named a. Its instances are none.' },
    });
    expect(await step(page, [{ insert: { from: 'Part Studio 1', part: 'Gear' } }])).toEqual({
      error: { code: 'not-found', message: 'Part Studio 1 has no part named Gear. Its parts are Part 1.' },
    });
    expect(await step(page, [{ insert: { from: 'Assembly 1' } }])).toEqual({
      error: { code: 'invalid-args', message: 'An Assembly cannot be inserted into itself.' },
    });
    expect(await step(page, [...pair, { mate: { type: 'revolute', between: [{ origin: 'a' }, { connector: 'pair' }] } }])).toEqual({
      error: { code: 'invalid-args', message: 'pair is a mate, not a mate connector.' },
    });
    expect(page.writes()).toEqual([]);
    // A ref of the package's own never meets one cadflow uses for an insert onto a connector.
    const onto = await step(page, [
      { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'cadflow.inserted3' } },
      { connector: { on: 'cadflow.inserted3', ref: 'c' } },
      { insert: { from: 'Part Studio 1', part: 'Part 1', onto: { connector: 'c' } } },
      { fix: 'cadflow.inserted3' },
    ]);
    expect(onto).toMatchObject({ value: {} });
  });

  it('refuses to fix or unfix an instance of an Assembly before sending anything, as Onshape offers no fix for one', async () => {
    const page = assembly();
    const whole = await step(page, [{ insert: { from: 'Assembly 2', ref: 'sub' } }]);
    const sub = 'value' in whole ? whole.value.refs.sub! : '';
    expect(page.tree()).toEqual(['Assembly 2 <1> at 0,0,0']);
    const sent = page.writes().length;
    const refused = (given: string) => ({
      error: { code: 'invalid-args', message: `${given} is an instance of an Assembly, and Onshape fixes and unfixes only instances of parts.` },
    });
    expect(await step(page, [{ fix: sub }])).toEqual(refused(sub));
    expect(await step(page, [{ unfix: sub }])).toEqual(refused(sub));
    expect(await step(page, [{ insert: { from: 'Assembly 2', ref: 'again' } }, { fix: 'again' }])).toEqual(refused('again'));
    expect(page.writes()).toHaveLength(sent);
    expect(page.tree()).toEqual(['Assembly 2 <1> at 0,0,0']);
  });

  it("edits and renames a mate by its settings, refuses its parameters, checks a relation's parameters first, and deletes what it made", async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const made = await step(
      page,
      [
        ...pair,
        { mate: { type: 'cylindrical', between: [{ origin: 'a' }, { origin: 'b' }], ref: 'spin' } },
        { relation: { type: 'screw', mates: ['spin'], perTurn: '1.5 mm', ref: 's' } },
      ],
      changing,
    );
    const refs = 'value' in made ? made.value.refs : {};
    const sent = page.writes().length;
    expect(await step(page, [{ edit: refs.pair!, parameters: { mateType: 'REVOLUTE' } }], changing)).toEqual({
      error: { code: 'invalid-args', message: "Pair is a mate: give its settings, such as { settings: { flip: true } }, not Onshape's parameters." },
    });
    const typo = await step(page, [{ edit: refs.s!, parameters: { relationLenght: '2 mm' } }], changing);
    expect(typo).toEqual({
      error: { code: 'invalid-args', message: expect.stringMatching(/^A mate relation has no parameter relationLenght\. Its parameters are /) },
    });
    expect(await step(page, [{ edit: refs.s!, parameters: { relationLength: '#gap * 2' } }], changing)).toEqual({
      error: { code: 'invalid-args', message: "A mate relation's relationLength takes a number with its unit, such as '10 mm' or '30 deg'." },
    });
    expect(page.writes()).toHaveLength(sent);
    await step(
      page,
      [
        { edit: refs.pair!, settings: { type: 'revolute', offset: [0, 0, 10] } },
        { rename: refs.pair!, name: 'Hinge' },
      ],
      changing,
    );
    const held = (id: string) => page.state().features[refs.pair!]!.parameters.find((p) => p.parameterId === id)!;
    expect([held('mateType').value, held('mateOffsetEnabled').value, held('mateOffsetDistanceZ').value, held('mateOffsetDistanceZ').units]).toEqual([
      'REVOLUTE',
      true,
      10,
      'millimeter',
    ]);
    expect(page.tree()).toContain('Hinge (hidden)');
    await step(page, [{ delete: refs.s! }, { delete: refs.spin! }, { delete: refs.pair! }, { delete: refs.b! }, { delete: refs.a! }], changing);
    expect(page.tree()).toEqual([]);
    expect(await step(page, [{ rename: 'nothing', name: 'x' }], changing)).toEqual({
      error: { code: 'not-found', message: expect.stringContaining('no instance, mate, mate connector or folder named nothing') },
    });
  });

  it("answers rejected when Onshape refuses to read an instance's configuration", async () => {
    const page = assembly({ refuse: ['ui.assembly.GBTUiAssemblyTreeItemDefinitionRequest'] });
    const changing = onshapeChanges(page.root);
    const made = await step(page, [{ insert: { from: 'Sizes', part: 'Part 1', ref: 'p' } }], changing);
    if (!('value' in made)) throw new Error(made.error.message);
    expect(await changing.call('assembly.configuration', { instance: made.value.refs.p! })).toEqual({
      error: { code: 'rejected', message: expect.any(String) },
    });
  });

  it("inserts from a configured Part Studio in its default configuration, and switches an instance's configuration as one step that one undo takes back", async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const made = await step(page, [{ insert: { from: 'Sizes', part: 'Part 1', ref: 'p' } }], changing);
    if (!('value' in made)) throw new Error(made.error.message);
    const id = made.value.refs.p!;
    const read = () => changing.call('assembly.configuration', { instance: id });
    const inputs = [
      {
        id: 'List_size',
        name: 'Size',
        type: 'list',
        options: [
          { id: 'Small', name: 'Small' },
          { id: 'Large', name: 'Large' },
        ],
        default: 'Small',
      },
    ];
    expect(await read()).toEqual({ value: { inputs, values: { List_size: 'Small' } } });
    // Reading needs only its own message, not the ones that change an Assembly.
    expect(await onshapeChanges(page.root, ['assemblyClasses']).call('assembly.configuration', { instance: id })).toEqual({
      value: { inputs, values: { List_size: 'Small' } },
    });
    expect(await step(page, [{ configure: id, values: { List_size: 'Large' } }], changing)).toHaveProperty('value');
    expect(await read()).toEqual({ value: { inputs, values: { List_size: 'Large' } } });
    expect(page.lists.undoStrings[0]).toBe('Change configuration : Part 1 <1> (Acme)');
    page.undo();
    await settle();
    expect(await read()).toEqual({ value: { inputs, values: { List_size: 'Small' } } });
    // In the same step as its insert.
    const both = await step(page, [{ insert: { from: 'Sizes', part: 'Part 1', ref: 'q' } }, { configure: 'q', values: { List_size: 'Large' } }], changing);
    if (!('value' in both)) throw new Error(both.error.message);
    expect(page.state().instances[both.value.refs.q!]!.configuration).toEqual({ List_size: 'Large' });
  });

  it("reads an instance's configuration with only its own message, though messages that change a model are missing", async () => {
    const page = assembly();
    const made = await step(page, [{ insert: { from: 'Sizes', part: 'Part 1', ref: 'p' } }]);
    if (!('value' in made)) throw new Error(made.error.message);
    const reading = assembly({ without: ['ui.GBTUiQuickEditFeature', 'assembly.GBTAlignAxisTransformOccurrences'] });
    Object.assign(reading.state(), page.state());
    expect(await onshapeChanges(reading.root).call('assembly.configuration', { instance: made.value.refs.p })).toMatchObject({
      value: { values: { List_size: 'Small' } },
    });
  });

  it("refuses a configuration that is not one of the instance's options before sending anything, and takes back a step Onshape refuses", async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const made = await step(
      page,
      [{ insert: { from: 'Sizes', part: 'Part 1', ref: 'p' } }, { insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'plain' } }],
      changing,
    );
    if (!('value' in made)) throw new Error(made.error.message);
    const { p, plain } = made.value.refs as { p: string; plain: string };
    const before = page.writes().length;
    expect(await step(page, [{ configure: p, values: { List_size: 'Huge' } }], changing)).toEqual({
      error: { code: 'not-found', message: 'Size has no option named Huge. Its options are Small, Large.' },
    });
    expect(await step(page, [{ configure: p, values: { List_colour: 'Red' } }], changing)).toEqual({
      error: { code: 'not-found', message: 'Part 1 <1> has no configuration input named List_colour. Its configuration inputs are Size.' },
    });
    expect(await step(page, [{ configure: plain, values: { List_size: 'Large' } }], changing)).toEqual({
      error: { code: 'not-found', message: 'Part 1 <2> has no configuration input named List_size. Its configuration inputs are none.' },
    });
    expect(page.writes().length).toBe(before);
    const refusing = assembly({ refuseConfiguration: true });
    const refusingChanges = onshapeChanges(refusing.root);
    const answer = await step(
      refusing,
      [{ insert: { from: 'Sizes', part: 'Part 1', ref: 'p' } }, { configure: 'p', values: { List_size: 'Large' } }],
      refusingChanges,
    );
    expect(answer).toEqual({ error: { code: 'rejected', message: 'Change 2: Onshape refused it: Onshape could not build this configuration.' } });
    expect(refusing.tree()).toEqual([]);
  });

  it('inserts from and configures a Part Studio with inputs of every kind, each value checked against its input before anything is sent', async () => {
    const options = { keepConfiguration: false };
    const page = assembly(options);
    const changing = onshapeChanges(page.root);
    const made = await step(
      page,
      [{ insert: { from: 'Gauges', part: 'Part 1', ref: 'g', configuration: { Length: '2 in', Count: 3, Threaded: true, Note: 'cut' } } }],
      changing,
    );
    if (!('value' in made)) throw new Error(made.error.message);
    const g = made.value.refs.g!;
    expect(page.state().instances[g]!.configuration).toEqual({ Length: '2 in', Count: '3', Threaded: 'true', Note: 'cut' });
    // The definition keeps the length in meters; the read gives it in the input's units.
    const read = async () => ((await changing.call('assembly.configuration', { instance: g })) as { value: { inputs: unknown[]; values: unknown } }).value;
    expect((await read()).values).toEqual({ List_size: 'Small', Length: '50.8 mm', Count: '3', Threaded: true, Note: 'cut' });
    expect((await read()).inputs).toEqual([
      {
        id: 'List_size',
        name: 'Size',
        type: 'list',
        options: [
          { id: 'Small', name: 'Small' },
          { id: 'Large', name: 'Large' },
        ],
        default: 'Small',
      },
      { id: 'Length', name: 'Length', type: 'length', units: 'millimeter', min: 10, max: 500, default: '100 mm' },
      { id: 'Count', name: 'Count', type: 'integer', units: '', min: 1, max: 10, default: '2' },
      { id: 'Threaded', name: 'Threaded', type: 'checkbox', default: false },
      { id: 'Note', name: 'Note', type: 'text', default: '' },
    ]);
    // A number is in the input's own units; inputs left out keep their values; a value already so sends nothing.
    expect(await step(page, [{ configure: g, values: { Length: 120, Threaded: false } }], changing)).toHaveProperty('value');
    expect((await read()).values).toEqual({ List_size: 'Small', Length: '120 mm', Count: '3', Threaded: false, Note: 'cut' });
    const before = page.writes().length;
    expect(await step(page, [{ configure: g, values: { Length: '12 cm' } }], changing)).toHaveProperty('value');
    expect(page.writes().length).toBe(before);
    const refused = async (values: Record<string, unknown>) =>
      ((await step(page, [{ configure: g, values }], changing)) as { error: { message: string } }).error.message;
    expect(await refused({ Length: '30 in' })).toBe('Length takes 10 mm to 500 mm, and 30 in is not between them.');
    expect(await refused({ Count: 2.5 })).toBe('Count takes a whole number, and 2.5 is not one.');
    expect(await refused({ Threaded: 'yes' })).toBe('Threaded is a checkbox input: give it true or false.');
    expect(await refused({ Note: 5 })).toBe('Note is a text input: give it text.');
    expect(await refused({ List_size: 'Large', Size: 'Small' })).toContain('Size is given twice, by its id and its name.');
    expect(await refused({ Length: true })).toBe(
      "Length is a number input: give it an expression with its units, such as '100 mm', or a number in millimeter.",
    );
    // Onshape would set the first to its default, and keep the second without showing it.
    expect(await refused({ Length: '1 1/2 in' })).toBe('Length cannot be 1 1/2 in. Onshape says: Syntax error in expression.');
    expect(await refused({ Length: '20 in + 20 in' })).toBe('Length takes 10 mm to 500 mm, and 20 in + 20 in is not between them.');
    expect(page.writes().length).toBe(before);
    // An expression lands as what it comes to, and not while the instance holds something else.
    expect(await step(page, [{ configure: g, values: { Length: 'max(100 mm, 200 mm)' } }], changing)).toHaveProperty('value');
    expect((await read()).values).toMatchObject({ Length: '200 mm' });
    options.keepConfiguration = true;
    expect(await refused({ Length: '3/2 in + 2 in' })).toContain('did not show it in time');
  });

  it('keeps a length it was not asked to change as the instance holds it, not as it is read rounded', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const made = await step(page, [{ insert: { from: 'Gauges', part: 'Part 1', ref: 'g', configuration: { Length: '12.345678901234567 mm' } } }], changing);
    if (!('value' in made)) throw new Error(made.error.message);
    const g = made.value.refs.g!;
    expect(await step(page, [{ configure: g, values: { Threaded: true } }], changing)).toHaveProperty('value');
    expect(page.state().instances[g]!.configuration?.Length).toBe('12.345678901234567 mm');
    // A length meters leave noise in goes back as it was typed.
    expect(await step(page, [{ configure: g, values: { Length: '15.7 mm' } }], changing)).toHaveProperty('value');
    expect(await step(page, [{ configure: g, values: { Threaded: false } }], changing)).toHaveProperty('value');
    expect(page.state().instances[g]!.configuration?.Length).toBe('15.7 mm');
    // Meters made by dividing differ by a hair, and the length still goes back as it was typed.
    const dividing = assembly({ divide: true });
    const dividingChanges = onshapeChanges(dividing.root);
    const typed = await step(dividing, [{ insert: { from: 'Gauges', part: 'Part 1', ref: 'g', configuration: { Length: '10.05 mm' } } }], dividingChanges);
    if (!('value' in typed)) throw new Error(typed.error.message);
    expect(await step(dividing, [{ configure: typed.value.refs.g!, values: { Threaded: true } }], dividingChanges)).toHaveProperty('value');
    expect(dividing.state().instances[typed.value.refs.g!]!.configuration?.Length).toBe('10.05 mm');
  });

  it('updates an instance from an older version of another document to its newest version, as one step that one undo takes back', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    // Instances from versions of another document come only from Onshape's own Insert dialog.
    Object.assign(page.state().instances, {
      Mold: { name: 'Gear <1>', at: [0, 0, 0], fixed: false, hidden: false, order: 1, source: 'p9', version: 'v1' },
      Mnew: { name: 'Gear <2>', at: [0, 0, 0], fixed: false, hidden: false, order: 2, source: 'p9', version: 'v2' },
      Mstd: { name: 'Bolt <1>', at: [0, 0, 0], fixed: false, hidden: false, order: 3, source: 'p8', version: 'v1', standard: 'bolt' },
      Mrev: { name: 'Gear <3>', at: [0, 0, 0], fixed: false, hidden: false, order: 4, source: 'p7', version: 'v1', revision: true },
      Mnot: { name: 'Gear <4>', at: [0, 0, 0], fixed: false, hidden: false, order: 5, source: 'p6', version: 'v1', unchecked: true },
    });
    const made = await step(page, [{ insert: { from: 'Part Studio 1', part: 'Part 1', ref: 'here' } }], changing);
    if (!('value' in made)) throw new Error(made.error.message);
    expect(await step(page, [{ update: 'Mold' }], changing)).toHaveProperty('value');
    expect(page.state().instances.Mold!.version).toBe('v2');
    expect(page.lists.undoStrings[0]).toBe('Update version : Gear <1> to V2 (Acme)');
    page.undo();
    await settle();
    expect(page.state().instances.Mold!.version).toBe('v1');
    // An instance already at the newest version needs nothing sent.
    const before = page.writes().length;
    expect(await step(page, [{ update: 'Mnew' }], changing)).toHaveProperty('value');
    expect(page.writes().length).toBe(before);
    // One that follows a tab of this workspace has no version to update.
    expect(await step(page, [{ update: made.value.refs.here! }], changing)).toEqual({
      error: { code: 'invalid-args', message: 'Part 1 <6> follows its tab in this workspace, so it has no version to update.' },
    });
    expect(await step(page, [{ update: 'Mstd' }], changing)).toEqual({
      error: { code: 'invalid-args', message: 'Bolt <1> is standard content, which Onshape does not update.' },
    });
    expect(await step(page, [{ update: 'Mrev' }], changing)).toEqual({
      error: { code: 'invalid-args', message: 'Gear <3> comes from a revision, and cadflow updates only instances from versions.' },
    });
    // Before Onshape has checked a version, nothing of the step is sent.
    expect(await step(page, [{ update: 'Mold' }, { update: 'Mnot' }], changing)).toEqual({
      error: { code: 'busy', message: 'Onshape has not yet checked whether Gear <4> has a newer version. Try again in a moment.' },
    });
    expect(page.writes().length).toBe(before);
    // Without Onshape's update message, only updating is off.
    const off = onshapeChanges(assembly({ without: ['ui.assembly.GBTUiUpdateExternalReferences'] }).root);
    expect(await off.call('assembly.change', { elementId: 'a1', workspaceId: 'w1', by: 'Acme', plan: plan([{ update: 'Mold' }]) })).toMatchObject({
      error: { code: 'not-available' },
    });
    expect(await off.call('assembly.change', { elementId: 'a1', workspaceId: 'w1', by: 'Acme', plan: plan([pair[0]]) })).toHaveProperty('value');
  });

  it('turns off only changing an Assembly when an Assembly piece is missing, and works only in an Assembly', async () => {
    const page = assembly();
    const off = onshapeChanges(page.root, ['assemblyClasses']);
    expect(off.selfTest(false)).toContainEqual({ piece: 'assemblyClasses', ok: false, message: 'Not found.' });
    expect(await off.call('assembly.change', { elementId: 'a1', workspaceId: 'w1', by: 'Acme', plan: plan([pair[0]]) })).toEqual({
      error: { code: 'not-available', message: expect.stringContaining('could not find the assemblyClasses') },
    });
    expect(await onshapeChanges(page.root).call('partStudio.change', { elementId: 'a1', plan: [] })).toEqual({
      error: { code: 'wrong-place', message: 'partStudio.change works only in a Part Studio, and the tab on screen is not one.' },
    });
  });

  it("turns off only mates on a part's own connector when that piece is missing, not a mate whose name says partConnector", async () => {
    const page = assembly();
    const off = onshapeChanges(page.root, ['partConnectors']);
    const made = await step(
      page,
      [...pair.slice(0, 2), { mate: { type: 'fastened', between: [{ origin: 'b' }, { origin: 'a' }], name: 'partConnector' } }],
      off,
    );
    expect(made).toMatchObject({ value: expect.any(Object) });
    const refs = 'value' in made ? made.value.refs : {};
    expect(await step(page, [{ mate: { type: 'fastened', between: [{ instance: refs.b!, partConnector: 'Fpc' }, { origin: refs.a! }] } }], off)).toMatchObject({
      error: { code: 'not-available' },
    });
  });

  it('turns off folders, specs and reads only with the pieces each uses', async () => {
    const page = assembly();
    const made = await step(page, [...pair, { mate: { type: 'revolute', between: [{ origin: 'a' }, { origin: 'b' }], ref: 'turn' } }]);
    const refs = 'value' in made ? made.value.refs : {};
    // Without the instance list's folders, the mate list's still work.
    const noInstanceFolders = onshapeChanges(page.root, ['assemblyFolders']);
    const folder = await step(page, [{ folder: { name: 'Joints', holds: [refs.pair!], ref: 'f' } }, { move: refs.turn!, into: 'f' }], noInstanceFolders);
    if (!('value' in folder)) throw new Error(folder.error.message);
    expect(await step(page, [{ unpack: folder.value.refs.f! }], noInstanceFolders)).toMatchObject({ value: expect.any(Object) });
    expect(await step(page, [{ folder: { name: 'Parts', holds: [refs.a!] } }], noInstanceFolders)).toMatchObject({ error: { code: 'not-available' } });
    // Each of the mate list's folder changes needs only its own piece.
    const noUnpack = onshapeChanges(page.root, ['mateUnpacks']);
    const kept = await step(page, [{ folder: { name: 'Joints', holds: [refs.pair!], ref: 'f' } }, { move: refs.turn!, into: 'f' }], noUnpack);
    if (!('value' in kept)) throw new Error(kept.error.message);
    expect(await step(page, [{ unpack: kept.value.refs.f! }], noUnpack)).toMatchObject({ error: { code: 'not-available' } });
    const noMoves = onshapeChanges(page.root, ['mateMoves']);
    expect(await step(page, [{ move: refs.turn!, after: refs.pair! }], noMoves)).toMatchObject({ error: { code: 'not-available' } });
    expect(await step(page, [{ unpack: kept.value.refs.f! }], noMoves)).toMatchObject({ value: expect.any(Object) });
    // Without groups, patterns and mirrors, a connector is still built from the specs.
    const noPatterns = onshapeChanges(page.root, ['assemblyFeatures']);
    expect(await step(page, [{ connector: { on: refs.a!, ref: 'c' } }], noPatterns)).toMatchObject({ value: expect.any(Object) });
    // A width mate of connectors alone needs no hidden ones.
    const noPoints = onshapeChanges(page.root, ['widthPoints']);
    const sides = await step(
      page,
      [0, 1, 2, 3].map((i) => ({ connector: { on: i < 2 ? refs.b! : refs.a!, ref: `s${i}` } })),
      noPoints,
    );
    if (!('value' in sides)) throw new Error(sides.error.message);
    const [s0, s1, s2, s3] = ['s0', 's1', 's2', 's3'].map((ref) => ({ connector: (sides.value.refs as Record<string, string>)[ref]! }));
    expect(await step(page, [{ mate: { type: 'width', tab: [s0!, s1!], width: [s2!, s3!] } }], noPoints)).toMatchObject({ value: expect.any(Object) });
    expect(await step(page, [{ mate: { type: 'width', tab: [s0!, s1!], width: [s2!, { origin: refs.a! }] } }], noPoints)).toMatchObject({
      error: { code: 'not-available' },
    });
    // Without what a step sends, a mate still reads back.
    const noSteps = onshapeChanges(page.root, ['assemblyClasses']);
    expect(await noSteps.call('assembly.mate', { mate: refs.turn! })).toMatchObject({ value: { type: 'revolute' } });
  });

  it('reads no mate while the socket is closed, at once rather than after a wait', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const made = await step(page, pair, changing);
    const refs = 'value' in made ? made.value.refs : {};
    const connection = page.root.btTs.ui.controller.documentcontroller.Controller.getOpenDocumentController().elementConnection as {
      connection: { isClosed?: () => boolean };
    };
    connection.connection.isClosed = () => true;
    const before = page.writes().length;
    const started = Date.now();
    expect(await changing.call('assembly.mate', { mate: refs.pair! })).toEqual({
      error: {
        code: 'failed',
        message: "Onshape's connection to the document is closed for the moment, so cadflow sent nothing more. Try again once it is back.",
      },
    });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(page.writes().length).toBe(before);
    connection.connection.isClosed = () => false;
    expect(await changing.call('assembly.mate', { mate: refs.pair! })).toMatchObject({ value: { id: refs.pair } });
  });

  it('takes a mate and a connector back as they read, and a turn of null turns one back', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const made = await step(page, [...pair, { connector: { on: 'a', ref: 'c' } }], changing);
    const refs = 'value' in made ? made.value.refs : {};
    const mate = (await changing.call('assembly.mate', { mate: refs.pair! })) as { value: Record<string, unknown> };
    const { type, flip, reorient, offset, rotation, limits } = mate.value;
    expect(rotation).toBeNull();
    expect(await step(page, [{ edit: refs.pair!, settings: { type, flip, reorient, offset, rotation, limits } }], changing)).toMatchObject({
      value: expect.any(Object),
    });
    const connector = (await changing.call('assembly.connector', { connector: refs.c! })) as { value: Record<string, unknown> };
    expect(
      await step(
        page,
        [
          {
            edit: refs.c!,
            settings: { offset: connector.value.offset, rotation: connector.value.rotation, flip: connector.value.flip, reorient: connector.value.reorient },
          },
        ],
        changing,
      ),
    ).toMatchObject({ value: expect.any(Object) });
    const held = (id: string) => page.state().features[refs.pair!]!.parameters.find((p) => p.parameterId === id)!;
    await step(page, [{ edit: refs.pair!, settings: { rotation: { axis: 'x', angle: 90 } } }], changing);
    expect(await step(page, [{ edit: refs.pair!, settings: { rotation: null } }], changing)).toMatchObject({ value: expect.any(Object) });
    expect([held('mateOffsetEnabled').value, held('rotation').value]).toEqual([false, 0]);
    // A kind of mate Onshape has and cadflow does not know is not read as one it does.
    Object.assign(held('mateType'), { value: 'WELDED' });
    expect(await changing.call('assembly.mate', { mate: refs.pair! })).toMatchObject({ error: { code: 'not-available' } });
  });

  it("mates at every place Onshape's mate dialog picks, with its settings, as one step that one undo takes back", async () => {
    const page = assembly();
    const answer = await step(page, [
      ...pair.slice(0, 2),
      { connector: { on: 'a', ref: 'c' } },
      {
        mate: {
          type: 'fastened',
          between: [
            { instance: 'b', id: 'JHB', at: 'center' },
            { instance: 'a', id: 'JMB', at: 'center' },
          ],
          ref: 'rim',
        },
      },
      {
        mate: {
          type: 'revolute',
          between: [{ instance: 'b', partConnector: 'Fpc' }, { connector: 'c' }],
          offset: [0, 0, 2.5],
          rotation: { axis: 'x', angle: 90 },
          flip: true,
          reorient: '-y',
          ref: 'hinge',
        },
      },
      { mate: { type: 'slider', between: [{ origin: 'b' }, { assemblyOrigin: 'y' }], limits: { z: { min: -5, max: 10 } }, ref: 'slide' } },
      { mate: { type: 'pinSlot', between: [{ instance: 'b', id: 'JbW', at: 'loopCenter', second: 'JbR' }, { origin: 'a' }], ref: 'pin' } },
      { mate: { type: 'ball', between: [{ origin: 'b' }, { origin: 'a' }], limits: { cone: 30 }, ref: 'ball' } },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    const { refs } = answer.value;
    expect(page.tree().slice(2)).toEqual([
      'Mate connector 1',
      'Fastened 2 (hidden)',
      'Revolute 3 (hidden)',
      'Slider 4 (hidden)',
      'Pin slot 5 (hidden)',
      'Ball 6 (hidden)',
    ]);
    // Each side is Onshape's own query for the place.
    const sides = (ref: string) =>
      page
        .state()
        .features[refs[ref]!]!.sides!.map((q) =>
          [q.kind, q.path, q.deterministicIds ?? q.featureId, q.inferenceType ?? q.queryData, q.secondDeterministicId].filter((v) => v !== undefined),
        );
    expect(sides('rim')).toEqual([
      ['assembly.GBTMInferenceQueryWithOccurrence', [refs.b], ['JHB'], 3],
      ['assembly.GBTMInferenceQueryWithOccurrence', [refs.a], ['JMB'], 3],
    ]);
    expect(sides('hinge')).toEqual([
      ['assembly.GBTMPartStudioMateConnectorQuery', [refs.b], 'Fpc', ''],
      ['assembly.GBTMFeatureQueryWithOccurrence', [], refs.c, ''],
    ]);
    expect(sides('slide')[1]).toEqual(['assembly.GBTMFeatureQueryWithOccurrence', [], 'Origin', 'ORIGIN_Y']);
    expect(sides('pin')[0]).toEqual(['assembly.GBTMInferenceQueryWithOccurrence', [refs.b], ['JbW'], 11, 'JbR']);
    // The settings are in the mate as it is added, as the dialog sets them.
    const held = (ref: string, id: string) => page.state().features[refs[ref]!]!.parameters.find((p) => p.parameterId === id)!;
    expect(
      ['mateOffsetEnabled', 'mateOffsetDistanceZ', 'rotationType', 'rotation', 'primaryAxisAlignment', 'secondaryAxisAlignment'].map(
        (id) => held('hinge', id).expression ?? held('hinge', id).value,
      ),
    ).toEqual([true, '2.5 mm', 'ABOUT_X', '90 deg', true, 'MINUS_Y']);
    expect([
      held('slide', 'limitsEnabled').value,
      held('slide', 'limitZMin').isNull,
      held('slide', 'limitZMin').value,
      held('slide', 'limitZMax').expression,
      held('slide', 'limitXMin').isNull,
    ]).toEqual([true, false, -5, '10 mm', true]);
    expect([held('ball', 'limitEulerConeAngleMax').isNull, held('ball', 'limitEulerConeAngleMax').units]).toEqual([false, 'degree']);
    expect(page.lists.undoStrings.slice(0, 2)).toEqual(['Insert feature : Ball (Acme)', 'Insert feature : Pin slot (Acme)']);
    page.undo();
    await settle();
    expect(page.tree()).toEqual([]);
  });

  it('refuses a setting a kind of mate does not have before sending anything, and a turn about the axis a mate turns freely about', async () => {
    const page = assembly();
    const made = await step(page, pair);
    const refs = 'value' in made ? made.value.refs : {};
    page.sent.length = 0;
    const mate = (type: string, settings: Fields) => step(page, [{ mate: { type, between: [{ origin: refs.b! }, { origin: refs.a! }], ...settings } }]);
    expect(await mate('revolute', { rotation: { axis: 'z', angle: 30 } })).toEqual({
      error: {
        code: 'invalid-args',
        message:
          'The new revolute mate is a revolute mate, which turns freely about its z axis, and Onshape leaves one turned about that axis failing. Turn it about x or y.',
      },
    });
    expect(await mate('fastened', { limits: { z: { max: 1 } } })).toEqual({
      error: { code: 'invalid-args', message: 'The new fastened mate is a fastened mate, which Onshape gives no limits.' },
    });
    expect(await mate('revolute', { offset: [1, 0, 0] })).toEqual({
      error: { code: 'invalid-args', message: 'The new revolute mate is a revolute mate, which Onshape gives no offset along x.' },
    });
    expect(await mate('cylindrical', { rotation: { axis: 'x', angle: 90 } })).toEqual({
      error: { code: 'invalid-args', message: 'The new cylindrical mate is a cylindrical mate, which Onshape gives no rotation.' },
    });
    expect(await mate('slider', { limits: { angle: { max: 10 } } })).toEqual({
      error: { code: 'invalid-args', message: 'The new slider mate is a slider mate, which Onshape gives no limit on its turn.' },
    });
    expect(page.writes()).toEqual([]);
    // An offset of nothing along an axis the mate has no offset on is no offset.
    expect(await mate('revolute', { offset: [0, 0, 3] })).toMatchObject({ value: expect.any(Object) });
    expect(page.writes().filter((name) => name.endsWith('Commit'))).toHaveLength(1);
  });

  it('makes a mate connector anywhere a mate attaches, turned and moved by its settings, and inserts onto a point on a face', async () => {
    const page = assembly();
    const answer = await step(page, [
      ...pair.slice(0, 2),
      {
        connector: { on: { instance: 'a', id: 'JTC', at: 'axisMiddle' }, offset: [0, 0, 5], rotation: { axis: 'z', angle: 22.5 }, reorient: '+y', ref: 'bore' },
      },
      { connector: { on: { assemblyOrigin: 'x' }, ref: 'world' } },
      { connector: { on: 'b', align: { primary: { instance: 'a', id: 'JTG' } }, between: { path: ['a', 'Minner'], id: 'JTK' }, ref: 'mid' } },
      { connector: { on: { connector: 'world' }, offset: [0, 0, 20], ref: 'stacked' } },
      { insert: { from: 'Part Studio 1', part: 'Part 1', onto: { instance: 'a', id: 'JMB', at: 'center' }, ref: 'bolt' } },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    const { refs } = answer.value;
    const held = (ref: string) =>
      Object.fromEntries(
        page
          .state()
          .features[refs[ref]!]!.parameters.map((p) => [
            p.parameterId,
            p.queries
              ? (p.queries as Fields[]).map((q) => [
                  q.getMessageName ? (q as Message).getMessageName().split('.').at(-1) : '',
                  q.path,
                  q.deterministicIds ?? q.featureId,
                  q.inferenceType ?? q.queryData,
                ])
              : (p.expression ?? p.value),
          ]),
      );
    expect(held('bore')).toMatchObject({
      originQuery: [['GBTMInferenceQueryWithOccurrence', [refs.a], ['JTC'], 6]],
      transform: true,
      translationZ: '5 mm',
      rotationType: 'ABOUT_Z',
      rotation: '22.5 deg',
      secondaryAxisType: 'PLUS_Y',
    });
    expect(held('world')).toMatchObject({ originQuery: [['GBTMFeatureQueryWithOccurrence', [], 'Origin', 'ORIGIN_X']], transform: false });
    expect(held('mid')).toMatchObject({
      originType: 'BETWEEN_ENTITIES',
      originAdditionalQuery: [['GBTMIndividualQueryWithOccurrence', [refs.a, 'Minner'], ['JTK'], undefined]],
      realign: true,
      primaryAxisQuery: [['GBTMIndividualQueryWithOccurrence', [refs.a], ['JTG'], undefined]],
      secondaryAxisQuery: [],
    });
    expect(held('stacked')).toMatchObject({ originQuery: [['GBTMFeatureQueryWithOccurrence', [], refs.world, '']], translationZ: '20 mm' });
    expect(page.tree().slice(2, 5)).toEqual(['Part 1 <3> at 0,0,0', 'Mate connector 1', 'Mate connector 2']);
    expect(page.state().features[answer.value.added.at(-1)!]!.sides!.map((q) => q.deterministicIds)).toEqual([[], ['JMB']]);
    // A face inside a sub-assembly reads back by its path.
    expect(await onshapeChanges(page.root).call('assembly.connector', { connector: refs.mid! })).toMatchObject({
      value: { align: { primary: { instance: refs.a } }, between: { path: [refs.a, 'Minner'] } },
    });
  });

  it('mates by a connector made in the Assembly an instance is of, and by a point on a part inside one, and reads both back', async () => {
    const page = assembly();
    const answer = await step(page, [
      ...pair.slice(0, 2),
      {
        mate: {
          type: 'fastened',
          between: [
            { instance: 'b', connector: 'Mmount' },
            { path: ['a', 'Minner'], id: 'JMB', at: 'center' },
          ],
          ref: 'mount',
        },
      },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    const { refs } = answer.value;
    const sides = page.state().features[refs.mount!]!.sides!;
    expect(sides.map((q) => [q.kind, q.path, q.deterministicIds ?? q.featureId, q.inferenceType ?? q.queryData])).toEqual([
      ['assembly.GBTMFeatureQueryWithOccurrence', [refs.b], 'Mmount', ''],
      ['assembly.GBTMInferenceQueryWithOccurrence', [refs.a, 'Minner'], ['JMB'], 3],
    ]);
    expect(await onshapeChanges(page.root).call('assembly.mate', { mate: refs.mount! })).toMatchObject({
      value: {
        between: [
          { instance: refs.b, connector: 'Mmount' },
          { path: [refs.a, 'Minner'], at: 'center' },
        ],
      },
    });
  });

  it('makes tangent and width mates from their specs, a width mate with a hidden connector for each point picked', async () => {
    const page = assembly();
    const answer = await step(page, [
      ...pair.slice(0, 2),
      { connector: { on: 'a', ref: 'c' } },
      {
        mate: {
          type: 'tangent',
          between: [
            { instance: 'b', id: 'JHC' },
            { instance: 'a', id: 'JKC' },
          ],
          propagate: true,
          name: 'Cam',
          ref: 't',
        },
      },
      {
        mate: {
          type: 'width',
          tab: [
            { instance: 'b', id: 'JTG', at: 'centroid' },
            { instance: 'b', id: 'JTK', at: 'centroid' },
          ],
          width: [{ connector: 'c' }, { origin: 'a' }],
          ref: 'w',
        },
      },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    const { refs } = answer.value;
    expect(page.tree().slice(2)).toEqual(['Mate connector 1', 'Cam (hidden)', 'Width 3 (hidden)']);
    const held = (ref: string, id: string) => page.state().features[refs[ref]!]!.parameters.find((p) => p.parameterId === id)!;
    expect([held('t', 'autoExtend').value, held('t', 'flipAlignment').value, (held('t', 'firstEntityQuery').queries as Fields[])[0]!.deterministicIds]).toEqual(
      [true, false, ['JHC']],
    );
    // The connector goes in as it is; the origin and the two points get hidden connectors on the open mate.
    expect((held('w', 'widthMateConnectorsQuery').queries as Fields[]).map((q) => q.featureId ?? q.inferenceType)).toEqual([refs.c, 0]);
    expect((held('w', 'tabMateConnectorsQuery').queries as Fields[]).map((q) => q.inferenceType)).toEqual([2, 2]);
    expect(page.writes().filter((name) => name.endsWith('CreateMateConnector'))).toHaveLength(3);
    expect(await step(page, [{ edit: refs.t!, settings: { limits: null } }])).toEqual({
      error: { code: 'invalid-args', message: 'Cam is a tangent mate, which has no limits setting.' },
    });
    expect(await step(page, [{ edit: refs.w!, settings: { flip: true } }])).toEqual({
      error: { code: 'invalid-args', message: 'Width 3 is a width mate, which has no settings to edit: delete it and make it again with other sides.' },
    });
    expect(await step(page, [{ edit: refs.w!, parameters: { flipped: true } }])).toEqual({
      error: { code: 'invalid-args', message: 'Width 3 is a width mate, which has no settings to edit: delete it and make it again with other sides.' },
    });
    expect(await step(page, [{ edit: refs.t!, parameters: { autoExtend: false } }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('such as { settings: { flip: true } }') },
    });
  });

  it('hides and shows tangent and width mates, by a ref in the same step and by id', async () => {
    const page = assembly();
    const answer = await step(page, [
      ...pair.slice(0, 2),
      { connector: { on: 'a', ref: 'c' } },
      {
        mate: {
          type: 'tangent',
          between: [
            { instance: 'b', id: 'JHC' },
            { instance: 'a', id: 'JKC' },
          ],
          name: 'Cam',
          ref: 't',
        },
      },
      {
        mate: {
          type: 'width',
          tab: [
            { instance: 'b', id: 'JTG', at: 'centroid' },
            { instance: 'b', id: 'JTK', at: 'centroid' },
          ],
          width: [{ connector: 'c' }, { origin: 'a' }],
          ref: 'w',
        },
      },
      { hide: 't' },
      { hide: 'w' },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    const { refs } = answer.value;
    // Onshape makes a mate hidden, so hiding a new one sends nothing.
    expect(page.tree().slice(2)).toEqual(['Mate connector 1', 'Cam (hidden)', 'Width 3 (hidden)']);
    expect(page.writes()).not.toContain('ui.assembly.GBTUiSetFeatureOccurrenceVisibility');
    expect(await step(page, [{ show: refs.t! }, { show: refs.w! }])).toMatchObject({ value: {} });
    expect(page.tree().slice(2)).toEqual(['Mate connector 1', 'Cam', 'Width 3']);
    expect(await step(page, [{ hide: refs.t! }, { hide: refs.w! }])).toMatchObject({ value: {} });
    expect(page.tree().slice(2)).toEqual(['Mate connector 1', 'Cam (hidden)', 'Width 3 (hidden)']);
  });

  it('starts limits it turns on from none, and checks an end given alone against the one it keeps', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const made = await step(page, pair, changing);
    if (!('value' in made)) throw new Error(made.error.message);
    const joint = made.value.refs.pair!;
    const limits = async () => ((await changing.call('assembly.mate', { mate: joint })) as { value: { limits: unknown } }).value.limits;
    expect(await step(page, [{ edit: joint, settings: { type: 'slider', limits: { z: { min: 0, max: 10 } } } }], changing)).toMatchObject({
      value: expect.any(Object),
    });
    expect(await step(page, [{ edit: joint, settings: { limits: { z: { min: 20 } } } }], changing)).toEqual({
      error: { code: 'invalid-args', message: "Pair's z limit would run from 20 mm to 10.0 mm: its min is more than its max." },
    });
    expect(await step(page, [{ edit: joint, settings: { limits: { z: { min: 5 } } } }], changing)).toMatchObject({ value: expect.any(Object) });
    expect(await limits()).toEqual({ z: { min: 5, max: 10 } });
    // Taken away, then turned on again with one end: the max taken away does not come back.
    expect(await step(page, [{ edit: joint, settings: { limits: null } }], changing)).toMatchObject({ value: expect.any(Object) });
    expect(await step(page, [{ edit: joint, settings: { limits: { z: { min: 2 } } } }], changing)).toMatchObject({ value: expect.any(Object) });
    expect(await limits()).toEqual({ z: { min: 2, max: null } });
  });

  it('edits a mate and a connector by their settings, sends nothing for what already holds, and reads back what it set', async () => {
    const page = assembly();
    const changing = onshapeChanges(page.root);
    const made = await step(page, [...pair, { connector: { on: { instance: 'a', id: 'JTC', at: 'axisTop' }, ref: 'c' } }], changing);
    if (!('value' in made)) throw new Error(made.error.message);
    const { refs } = made.value;
    const edited = await step(
      page,
      [
        { edit: refs.pair!, settings: { type: 'slider', limits: { z: { min: null, max: 4 } }, offset: [1, 2, 0] } },
        { edit: refs.c!, settings: { offset: [0, 0, 5], flip: true } },
      ],
      changing,
    );
    expect(edited).toMatchObject({ value: expect.any(Object) });
    expect(await changing.call('assembly.mate', { mate: refs.pair! })).toEqual({
      value: {
        id: refs.pair,
        name: 'Pair',
        type: 'slider',
        // Onshape's answer leaves out which face or edge a point is on.
        between: [{ origin: refs.b }, { origin: refs.a }],
        flip: false,
        reorient: '+x',
        offset: [1, 2, 0],
        rotation: null,
        limits: { z: { min: null, max: 4 } },
      },
    });
    expect(await changing.call('assembly.connector', { connector: refs.c! })).toEqual({
      value: {
        id: refs.c,
        name: 'Mate connector 2',
        on: { instance: refs.a, at: 'axisTop' },
        offset: [0, 0, 5],
        rotation: null,
        flip: true,
        reorient: '+x',
        align: null,
        between: null,
      },
    });
    page.sent.length = 0;
    expect(await step(page, [{ edit: refs.pair!, settings: { limits: { z: { max: 4 } } } }], changing)).toMatchObject({ value: expect.any(Object) });
    expect(page.writes()).toEqual([]);
    await step(page, [{ edit: refs.pair!, settings: { limits: null } }], changing);
    expect(await changing.call('assembly.mate', { mate: refs.pair! })).toMatchObject({ value: { limits: null } });
    expect(await changing.call('assembly.mate', { mate: refs.c! })).toEqual({ error: { code: 'invalid-args', message: `${refs.c} is not a mate.` } });
    expect(await changing.call('assembly.connector', { connector: refs.pair! })).toEqual({
      error: { code: 'invalid-args', message: `${refs.pair} is not a mate connector.` },
    });
  });

  it('checks an edit against the kind of mate earlier edits in the step leave, and against a turn about z it would leave on', async () => {
    const page = assembly();
    const made = await step(page, pair);
    const refs = 'value' in made ? made.value.refs : {};
    expect(
      await step(page, [
        { edit: refs.pair!, settings: { type: 'slider' } },
        { edit: refs.pair!, settings: { limits: { z: { max: 3 } } } },
      ]),
    ).toMatchObject({ value: expect.any(Object) });
    expect(await step(page, [{ edit: refs.pair!, settings: { type: 'fastened', rotation: { axis: 'z', angle: 30 } } }])).toMatchObject({
      value: expect.any(Object),
    });
    page.sent.length = 0;
    expect(await step(page, [{ edit: refs.pair!, settings: { type: 'revolute' } }])).toEqual({
      error: {
        code: 'invalid-args',
        message: 'Pair is a revolute mate, which turns freely about its z axis, and Onshape leaves one turned about that axis failing. Turn it about x or y.',
      },
    });
    expect(page.writes()).toEqual([]);
    // A turn taken away earlier in the step is not there to refuse.
    expect(
      await step(page, [
        { edit: refs.pair!, settings: { rotation: { axis: 'z', angle: 0 } } },
        { edit: refs.pair!, settings: { type: 'revolute' } },
      ]),
    ).toMatchObject({ value: expect.any(Object) });
    page.sent.length = 0;
    expect(await step(page, [{ edit: refs.pair!, settings: { rotation: { axis: 'z', angle: 30 } } }])).toEqual({
      error: {
        code: 'invalid-args',
        message: 'Pair is a revolute mate, which turns freely about its z axis, and Onshape leaves one turned about that axis failing. Turn it about x or y.',
      },
    });
    expect(page.writes()).toEqual([]);
    // One turned about z by hand is already failing, so an edit that keeps it so is not what turns it.
    const parameter = (id: string) => page.state().features[refs.pair!]!.parameters.find((p) => p.parameterId === id)!;
    Object.assign(parameter('rotation'), { expression: '30 deg', value: 30 });
    Object.assign(parameter('rotationType'), { value: 'ABOUT_Z' });
    Object.assign(parameter('mateOffsetEnabled'), { value: true });
    expect(await step(page, [{ edit: refs.pair!, settings: { offset: [0, 0, 2] } }])).toMatchObject({ value: expect.any(Object) });
    expect(await step(page, [{ edit: refs.pair!, settings: { rotation: { axis: 'z', angle: 30 }, limits: { angle: { min: -90, max: 90 } } } }])).toMatchObject({
      value: expect.any(Object),
    });
  });

  it('starts what an edit leaves out from zero when the edit switches on an offset that was off', async () => {
    const page = assembly();
    const made = await step(page, pair);
    const refs = 'value' in made ? made.value.refs : {};
    const held = (id: string) => page.state().features[refs.pair!]!.parameters.find((p) => p.parameterId === id)!;
    // A value Onshape keeps under the box while it is off, as one left by hand.
    Object.assign(held('mateOffsetDistanceZ'), { expression: '25 mm', value: 25, units: 'millimeter' });
    expect(held('mateOffsetEnabled').value).toBe(false);
    expect(await step(page, [{ edit: refs.pair!, settings: { rotation: { axis: 'x', angle: 90 } } }])).toMatchObject({ value: expect.any(Object) });
    expect([held('mateOffsetEnabled').value, held('mateOffsetDistanceZ').value, held('rotation').value]).toEqual([true, 0, 90]);
  });

  it('keeps what an edit leaves out under an offset box the edit leaves off', async () => {
    const page = assembly();
    const made = await step(page, pair);
    const refs = 'value' in made ? made.value.refs : {};
    const held = (id: string) => page.state().features[refs.pair!]!.parameters.find((p) => p.parameterId === id)!;
    Object.assign(held('rotation'), { expression: '30 deg', value: 30, units: 'degree' });
    expect(await step(page, [{ edit: refs.pair!, settings: { offset: [0, 0, 0] } }])).toMatchObject({ value: expect.any(Object) });
    expect([held('mateOffsetEnabled').value, held('rotation').value]).toEqual([false, 30]);
  });

  it('makes a folder of mates, moves mates into and out of it, renames and unpacks it, and checks a mate inside it as one at the top', async () => {
    const page = assembly();
    const made = await step(page, [
      ...pair,
      { mate: { type: 'revolute', between: [{ origin: 'a' }, { origin: 'b' }], ref: 'turn' } },
      { connector: { on: 'a', ref: 'c' } },
    ]);
    if (!('value' in made)) throw new Error(made.error.message);
    const { refs } = made.value;
    const answer = await step(page, [
      { folder: { name: 'Joints', holds: [refs.pair!], ref: 'f' } },
      { move: refs.turn!, into: 'f' },
      { rename: 'f', name: 'Hinges' },
    ]);
    if (!('value' in answer)) throw new Error(answer.error.message);
    const folder = answer.value.refs.f!;
    expect(page.state().folders[folder]).toMatchObject({ name: 'Hinges', mates: true });
    expect([page.state().features[refs.pair!]!.folder, page.state().features[refs.turn!]!.folder]).toEqual([folder, folder]);
    expect(
      page
        .writes()
        .filter((name) => /ReorderMates|AssemblyFolder|Rename/.test(name))
        .slice(-3),
    ).toEqual(['ui.assembly.GBTUiCreateAssemblyFolder', 'ui.assembly.GBTUiAssemblyReorderMates', 'ui.GBTUiRenameFeature']);
    // Into a folder is last in it, for a mate already in it too.
    page.sent.length = 0;
    await step(page, [{ move: refs.pair!, into: folder }]);
    expect(page.writes()).toEqual(['ui.assembly.GBTUiAssemblyReorderMates']);
    expect(page.state().features[refs.pair!]!.order).toBeGreaterThan(page.state().features[refs.turn!]!.order!);
    // A mate Onshape leaves failing in a folder fails the step as one at the top does.
    const tree = page.tree();
    const bad = await step(page, [
      { mate: { type: 'revolute', between: [{ origin: refs.a! }, { connector: refs.c! }], ref: 'bad' } },
      { move: 'bad', into: folder },
    ]);
    expect(bad).toMatchObject({ error: { code: 'rejected', message: expect.stringContaining('Mate cannot resolve mate connectors.') } });
    expect(page.tree()).toEqual(tree);
    expect(await step(page, [{ folder: { name: 'Mixed', holds: [refs.c!, refs.a!] } }])).toEqual({
      error: {
        code: 'invalid-args',
        message: `A folder holds things of one list, and ${refs.a} is not in the mate list: make one folder of instances and another of mates.`,
      },
    });
    await step(page, [{ move: refs.turn!, after: refs.c! }, { unpack: folder }]);
    expect(page.state().folders[folder]).toBeUndefined();
    expect(page.state().features[refs.turn!]!.folder).toBeUndefined();
    expect(await step(page, [{ delete: refs.turn! }])).toMatchObject({ value: expect.any(Object) });
  });
});
