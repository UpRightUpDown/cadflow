// Changing the Part Studio, Assembly or Variable Studio on screen: the toolkit's code that sends
// changes, so it names Onshape's internals. In apps/docs/src/content/docs/contribute/internals/onshape/,
// changing-the-model.mdoc, changing-the-model-assembly.mdoc, changing-the-model-parts-and-tabs.mdoc
// and documents-and-tabs.mdoc say what it relies on.
//
// It runs in the page's own world, as onshape-base.ts says, and takes a plan from
// part-studio-changes.ts, assembly-changes.ts or variable-studio-changes.ts, which was checked
// before it got here.

import type { PlannedAssemblyChange, PlannedConnector, PlannedSettings, StandardContent } from './assembly-changes.ts';
import {
  call,
  fail,
  Failure,
  has,
  Missing,
  oneNamed,
  opening,
  sendToOnshape,
  shapeless,
  studioOf,
  tabNamesOf,
  tryAgain,
  type PageWorld,
  type Place,
  type ToolkitFunction,
} from './onshape-base.ts';
import { noticesIn } from './onshape-featurescript.ts';
import type { OtherDocumentTab, PlannedChange, PlannedValue } from './part-studio-changes.ts';
import type { PlannedStudioChange } from './variable-studio-changes.ts';

export function changesKit(world: PageWorld): void {
  type Any = Record<string, unknown> & ((...args: unknown[]) => unknown);
  type Msg = Record<string, unknown> & { getMessageName(): string; constructEditMessage(what: string, detail: string): string; clone(): Msg };
  type Node = { get(key: string): unknown };
  const { use, btTs, messageClasses, modulesWith, findRequire } = world;
  const any = world.root as Any;
  const codeOf = (failure: Failure) => failure.code;
  // Onshape's message classes, by their names, such as ui.GBTUiAddFeatureCall. Every one sits in
  // one module of Onshape's code, found by its text through webpack's own require, since its
  // export names change with every build and its names do not.
  const needed = [
    'ui.GBTUiAddFeatureCall',
    'ui.GBTUiCommit',
    'ui.GBTUiCancel',
    'ui.GBTUiQuickEditFeature',
    'ui.GBTUiFeatureSuppressionStatus',
    'ui.GBTUiReorderFeatures',
    'ui.GBTUiDeleteFeature',
    'ui.GBTUiUndo',
    'diff.GBTTreeEditList',
    'diff.GBTTreeEditInsertion',
    'diff.GBTTreeEditChange',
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
  ];
  const allClasses = () => messageClasses() as Map<string, new () => Msg>;
  function findClasses(): Map<string, new () => Msg> {
    const found = allClasses();
    if (!needed.every((name) => found.has(name))) throw shapeless();
    return found;
  }
  // The classes only some changes need, in the same module, so a missing one turns off only those
  // changes: assemblyClasses only assembly.change.
  const extraNeeded: Record<string, string[]> = {
    assemblyClasses: [
      'ui.document.GBTUiQueryInsertablesForConfiguration',
      'ui.assembly.GBTUiAssemblyInsertOccurrence',
      'ui.assembly.GBTUiCreateInferencedMate',
      'ui.assembly.GBTUiAssemblyAddNode',
      'ui.assembly.GBTUiAssemblyTreeItemDefinitionRequest',
      'ui.assembly.GBTUiChangeOccurrenceFixedStatus',
      'ui.assembly.GBTUiChangeOccurrenceVisibility',
      'assembly.GBTAlignAxisTransformOccurrences',
      'assembly.GBTOccurrence',
      'assembly.GBTMInferenceQueryWithOccurrence',
      'assembly.GBTMFeatureQueryWithOccurrence',
    ],
    partProperties: ['ui.GBTUiBatchPartPropertyChange', 'ui.GBTUiPartProperty'],
    variableStudios: ['ui.GBTUiVariableTableSubscriptionCall', 'ui.GBTUiVariableTableData', 'partstudio.GBTUiVariableTableVariableStudioReference'],
    variableRows: [
      'ui.GBTUiVariableTableSubscriptionCall',
      'ui.GBTUiVariableTableData',
      'partstudio.GBTUiVariableTableEditCells',
      'ui.GBTUiTableChangeCell',
      'partstudio.GBTUiVariableTableAddVariables',
      'partstudio.GBTUiVariableTableDeleteVariable',
    ],
    configurations: [
      'ui.configuration.GBTUiAddConfigurationParameter',
      'ui.configuration.GBTUiAddConfigurationEnumOption',
      'ui.configuration.GBTUiDeleteConfigurationEnumOptions',
      'ui.configuration.GBTUiRenameConfigurationParameters',
      'ui.configuration.GBTUiDeleteConfigurationParameters',
      'ui.configuration.GBTUiChangeCurrentConfiguration',
    ],
    references: ['ui.GBTUiBeginEdit', 'ui.GBTUiSpecifyFeature'],
    passThrough: [
      'ui.configuration.GBTUiGetConfigurationInputReferences',
      'ui.configuration.GBTUiConfigurePassThroughParameters',
      'ui.configuration.GBTUiConfigurePassThroughParameter',
    ],
    featureFolders: ['partstudiofolders.GBTUiCreateFolder', 'partstudiofolders.GBTUiDeleteFolder'],
    assemblyFolders: ['ui.assembly.GBTUiCreateAssemblyFolder', 'ui.assembly.GBTUiAssemblyRestructure'],
    featureVisibility: ['ui.assembly.GBTUiSetFeatureOccurrenceVisibility', 'assembly.GBTFeatureReference'],
    instanceUpdates: [
      'ui.assembly.GBTUiUpdateExternalReferences',
      'ui.externalreference.GBTChangeReferenceItem',
      'ui.externalreference.GBTChangeReferenceMatchVersion',
      'ui.externalreference.GBTChangeReferenceToVersion',
    ],
    assemblyFeatures: [
      'assembly.GBTMMateGroup',
      'assembly.GBTAssemblyPattern',
      'assembly.GBTMAssemblyPatternFeature',
      'assembly.mirror.GBTAssemblyMirror',
      'assembly.mirror.GBTMAssemblyMirrorFeature',
      'assembly.GBTMIndividualOccurrenceQuery',
      'assembly.GBTMIndividualQueryWithOccurrence',
      'ui.assembly.GBTUiCreateMateConnector',
    ],
    mateRelations: ['assembly.GBTMMateRelation'],
    instanceReplace: ['ui.assembly.GBTUiAssemblyReplace'],
    replicates: ['assembly.GBTAssemblyReplicate', 'assembly.GBTMAssemblyReplicateFeature'],
    mateValues: ['assembly.GBTUiAssemblySetMateValuesRequest', 'assembly.GBTAssemblyMateValue', 'ui.assembly.GBTUiAssemblyTreeItemDefinitionRequest'],
    sketchShapes: ['bsedit.GBTMSketchPoint', 'bsedit.GBTCurveGeometryEllipse'],
    sketchSlots: ['ui.sketch.GBTUiSketchSlotCurvesCall', 'ui.sketch.GBTUiSketchSlotData'],
    sketchText: ['ui.sketch.GBTUiSketchAddTextRectangleCall', 'ui.sketch.GBTUiGetSketchFontsCall'],
    mateConnectors: ['assembly.GBTMMateConnector', 'assembly.GBTMIndividualQueryWithOccurrence'],
    partConnectors: ['assembly.GBTMPartStudioMateConnectorQuery'],
    tangentMates: ['assembly.GBTMGeometryMate', 'assembly.GBTMIndividualQueryWithOccurrence'],
    widthMates: ['assembly.GBTMWidthMate'],
    // A width mate's side at a point Onshape infers, which gets a hidden connector of its own.
    widthPoints: ['ui.assembly.GBTUiCreateMateConnector'],
    mateFolders: ['ui.assembly.GBTUiCreateAssemblyFolder'],
    mateMoves: ['ui.assembly.GBTUiAssemblyReorderMates', 'assembly.GBTFeatureReference'],
  };
  const classesFor = (piece: string) => {
    const found = findClasses();
    if (!extraNeeded[piece]!.every((name) => found.has(name))) throw shapeless();
  };
  const make = (name: string, fields: Record<string, unknown> = {}) => {
    const found = allClasses().get(name);
    if (!found) throw new Missing(`Onshape's message ${name} was not found.`);
    return Object.assign(new found(), fields);
  };

  // Looked for in the places whose changes need them (`needs` and `extras` below), and everywhere
  // when the place cannot be told.
  const finds: Record<string, () => unknown> = {
    messageClasses: findClasses,
    // Each kind of feature's spec, which a new feature and the values a change gives are built from.
    featureSpecLookup: () => {
      const specs = use('featureSpecs');
      if (!has(specs, 'getFeatureSpec')) throw shapeless();
      return specs;
    },
    documentController: () => {
      const found = ((((btTs()?.ui as Any | undefined)?.controller as Any | undefined)?.documentcontroller as Any | undefined)?.Controller as Any | undefined)
        ?.getOpenDocumentController;
      const controller = typeof found === 'function' ? (found as () => unknown)() : undefined;
      if (controller == null) throw new Missing('Not found.');
      if (
        !has(controller, 'getActiveElementController', 'getActiveFeatureListController', 'sendUndoRedo') ||
        !has((controller as Any).documentModel, 'on', 'get')
      )
        throw shapeless();
      return controller;
    },
    featureListController: () => {
      const list = call(use('documentController'), 'getActiveFeatureListController');
      if (list == null) throw new Missing('Not found.');
      if (!has(list, 'createBelScriptFeature', 'createRenameMessage', 'getActiveFeatureController')) throw shapeless();
      return list;
    },
    // The connection the document's own dialogs use, the same in a Part Studio and an Assembly.
    connection: () => {
      const connection = (use('documentController') as Any).elementConnection;
      if (connection == null) throw opening();
      const raw = (connection as Any).connection as Any | undefined;
      if (!has(connection, 'callAndPromise', 'send') || !has(raw, 'getMessagesToServerObservable') || typeof raw?.waitingPromises !== 'object')
        throw shapeless();
      watch(raw!);
      return connection;
    },
    assemblyClasses: () => classesFor('assemblyClasses'),
    treeController: () => {
      const tree = call(use('documentController'), 'getActiveAssemblyTreeController');
      if (tree == null) throw new Missing('Not found.');
      if (!has(tree, 'createRenameMessage')) throw shapeless();
      return tree;
    },
    // Where each instance is, and whether it is fixed or hidden, as the 3D view shows it, and the
    // version of the model it shows.
    assemblyView: () => {
      const viewers = (btTs()?.graphics as Any | undefined)?.viewer;
      const viewer = has(viewers, 'getActiveViewer') ? call(viewers, 'getActiveViewer') : null;
      const managers = has(viewer, 'getModelViewManagers') ? call(viewer, 'getModelViewManagers') : null;
      const manager = has(managers, 'getManager') ? (call(managers, 'getManager') as Any | null) : null;
      const assemblies = manager?.assemblies as Record<string, { occurrences?: unknown; microversionIdAndConfiguration?: unknown }> | undefined;
      if (assemblies == null) throw new Missing('Not found.');
      const found = assemblies[String(active().get('elementId'))];
      if (typeof found?.occurrences !== 'object' || found.occurrences === null || typeof found.microversionIdAndConfiguration !== 'object') throw shapeless();
      return found;
    },
    // A part's properties: Onshape's part list builds a rename, and its dialogs' messages carry a
    // material or a color.
    partProperties: () => {
      classesFor('partProperties');
      const partList = call(use('documentController'), 'getActivePartListController');
      if (partList == null) throw new Missing('The part list was not found.');
      if (!has(partList, 'createRenameMessage') || !has((partList as Any).partListModel, 'getPartsArray')) throw shapeless();
      if (!Array.isArray((partList as { partListModel: { getPartsArray(): unknown } }).partListModel.getPartsArray())) throw shapeless();
      return partList;
    },
    // The material dialog's own service builds a material of the package's own, so it is sent exactly
    // as the dialog sends it: a material built by hand once broke every part read of its Part Studio.
    materialBuilder: () => {
      if (materialBuilder) return materialBuilder;
      const found = modulesWith('static convertRESTMaterialToSocketMaterial(');
      if (found.length !== 1) throw new Missing("Onshape's material builder was not found.");
      const builder = Object.values(findRequire()(found[0]!)).find(
        (value) => typeof (value as { convertRESTMaterialToSocketMaterial?: unknown } | null)?.convertRESTMaterialToSocketMaterial === 'function',
      );
      if (!builder) throw shapeless();
      return (materialBuilder = builder);
    },
    // The material dialog's reads of the material libraries, which ask Onshape's server as the person.
    materialLibraries: () => {
      use('materialBuilder');
      const resource = (btTs()?.injector as Any | undefined)?.MaterialsResource;
      if (resource == null) throw new Missing("Onshape's material libraries were not found.");
      if (!has(resource, 'findLibraries', 'getLibraryAtRecentVersion')) throw shapeless();
      return resource;
    },
    featureFolders: () => classesFor('featureFolders'),
    // A Part Studio reference's inputs, set as a Derived feature's dialog sets them, and passed
    // through as Onshape's Input propagation dialog does.
    references: () => classesFor('references'),
    passThrough: () => classesFor('passThrough'),
    sketchShapes: () => classesFor('sketchShapes'),
    sketchSlots: () => classesFor('sketchSlots'),
    sketchText: () => classesFor('sketchText'),
    // Onshape's spline tool sends the slopes at a spline's ends that its own fit through the points
    // gives, and refuses a spline without them. The tool's fit is its spline library's general fit
    // given 2D vectors, and only the general fit solves through `.solveGeneric(`.
    splineFit: () => {
      if (splineFit) return splineFit;
      if (!allClasses().has('ui.sketch.GBTUiSketchAddSplineCall')) throw shapeless();
      const found = modulesWith('.solveGeneric(');
      if (found.length !== 1) throw new Missing("Onshape's spline fit was not found.");
      const fits = Object.values(findRequire()(found[0]!)).filter(
        (value) => typeof value === 'function' && Function.prototype.toString.call(value).includes('.solveGeneric('),
      );
      if (fits.length !== 1) throw shapeless();
      const fit = fits[0] as (points: [number, number][], vectors: typeof vec2, options: { closed: boolean }) => ReturnType<SplineFit>;
      return (splineFit = (points, options) => fit(points, vec2, options));
    },
    // The Variable Studios a Part Studio uses, as its variable table lists and adds them.
    variableStudios: () => {
      classesFor('variableStudios');
      if (!has(use('connection'), 'getObservableForMessageType')) throw shapeless();
    },
    // A Variable Studio's own table, as its pane reads and edits it.
    variableRows: () => {
      classesFor('variableRows');
      if (!has(use('connection'), 'getObservableForMessageType')) throw shapeless();
    },
    // The Part Studio's configuration inputs, as Onshape's configuration panel keeps and builds
    // them: the same service the configurations are read through.
    configurationChanges: () => {
      classesFor('configurations');
      const service = use('configurations');
      if (!has(service, 'createEnumGbtConfigurationParameter', 'getCurrentConfigurationParameter')) throw shapeless();
      return service;
    },
    // Suppression in an Assembly, built by the Assembly itself as its tree builds it. Its message
    // class is one every change needs.
    assemblySuppression: () => {
      findClasses();
      if (!has(active(), 'createToggleSuppressionMessage')) throw shapeless();
    },
    // Onshape's word on each version an instance comes from, kept on the document model, and the
    // Reference manager's own update.
    instanceUpdates: () => {
      classesFor('instanceUpdates');
      if (!('externalOutOfDateReferenceData' in ((use('documentController') as Any).documentModel as object))) throw shapeless();
    },
    // Onshape's Replace instance: an operation the Assembly itself opens, as the dialog's does.
    instanceReplace: () => {
      classesFor('instanceReplace');
      if (!has(active(), 'createOperationMessage', 'set')) throw shapeless();
    },
    // An Assembly's own features beyond mates and connectors, each built from its spec as Onshape's
    // assembly toolbar builds it.
    assemblyFeatures: () => {
      classesFor('assemblyFeatures');
      return use('assemblySpecs');
    },
    // The specs every Assembly feature is built from, which each kind's own piece reaches alone.
    assemblySpecs: () => {
      const set = (use('featureSpecLookup') as { assemblyFeatureSpecSet?: { specs?: unknown } }).assemblyFeatureSpecSet;
      if (!Array.isArray(set?.specs)) throw shapeless();
      return set.specs as { gbtSpec?: { featureType: string; featureTypeName: string; parameters: { getDefaultValueWithUniqueId(): Msg }[] } }[];
    },
    // Relations, replicates, mate connectors, tangent and width mates are built from the same
    // specs, and each turns off alone when its own classes go.
    mateRelations: () => {
      classesFor('mateRelations');
      return use('assemblySpecs');
    },
    replicates: () => {
      classesFor('replicates');
      return use('assemblySpecs');
    },
    mateConnectors: () => {
      classesFor('mateConnectors');
      return use('assemblySpecs');
    },
    tangentMates: () => {
      classesFor('tangentMates');
      return use('assemblySpecs');
    },
    widthMates: () => {
      classesFor('widthMates');
      return use('assemblySpecs');
    },
    partConnectors: () => classesFor('partConnectors'),
    widthPoints: () => classesFor('widthPoints'),
    // The mate list's folders: made and unpacked as the instance list's are, and filled with
    // Onshape's own reorder of mates. Each needs only its own.
    mateFolders: () => classesFor('mateFolders'),
    mateMoves: () => classesFor('mateMoves'),
    mateUnpacks: () => {
      if (!has(active(), 'createDeleteFolderMessage')) throw shapeless();
    },
    // Onshape's mate value display works out where a mate holds its instances with a class of its
    // own, from the mate's definition and the 3D view; cadflow reads a mate's values with the same.
    mateValues: () => {
      classesFor('mateValues');
      if (mateData) return mateData;
      const found = modulesWith('static createFromComputedData(');
      if (found.length !== 1) throw new Missing("Onshape's mate value display was not found.");
      const data = Object.values(findRequire()(found[0]!)).find(
        (value) => typeof (value as { createFromComputedData?: unknown } | null)?.createFromComputedData === 'function',
      ) as MateData | undefined;
      const proto = (data as { prototype?: unknown } | undefined)?.prototype;
      if (!data || !has(proto, 'isValidData', 'getMateType', 'getFirstTransform', 'getSecondTransform')) throw shapeless();
      return (mateData = data);
    },
    // The eye of the origin's, a mate's or a mate connector's row.
    featureVisibility: () => classesFor('featureVisibility'),
    assemblyFolders: () => {
      classesFor('assemblyFolders');
      if (!has(active(), 'createDeleteFolderMessage')) throw shapeless();
    },
    // Onshape's standard content, as its Insert dialog makes it: its own AngularJS service reads the
    // choices and makes the content, and its own reader and parser turn the answer into the insert.
    standardContent: () => {
      if (standardContent) return standardContent;
      const angular = any.angular as { element?: (at: unknown) => { injector?: () => { get: (name: string) => unknown } | undefined } } | undefined;
      const injector =
        typeof angular?.element === 'function' ? angular.element((any.document as { body?: unknown } | undefined)?.body).injector?.() : undefined;
      let service: unknown;
      try {
        service = injector?.get('StandardContentService');
      } catch {
        // Not there.
      }
      if (service == null) throw new Missing("Onshape's standard content service was not found.");
      if (!has(service, 'getHierarchy', 'getContentForId', 'createContentForId')) throw shapeless();
      // Each needle names one module, as the material builder's does.
      const exported = (needle: string, fits: (value: unknown) => boolean) => {
        const found = modulesWith(needle);
        return found.length === 1 ? Object.values(findRequire()(found[0]!)).find(fits) : undefined;
      };
      const Reader = exported(
        'extractSerializeVersion(){',
        (value) => typeof value === 'function' && has((value as { prototype?: unknown }).prototype, 'readMessage', 'extractSerializeVersion'),
      );
      const parser = exported('static parseInsertableRestResponse(', (value) => has(value, 'parseInsertableRestResponse'));
      if (!Reader || !parser) throw new Missing("Onshape's reader of standard content was not found.");
      return (standardContent = { service, Reader: Reader as new (bytes: Uint8Array) => { readMessage(): unknown }, parser });
    },
    // The Insert dialog's service that reads what a version of another document offers, with each
    // Part Studio's inputs, which Onshape's socket does not name.
    otherInputs: () => {
      const found = (btTs()?.injector as Any | undefined)?.DocumentInsertableService;
      if (found == null) throw new Missing('Not found.');
      if (!has(found, 'getInsertables', 'restResponseToWebsocketResponse')) throw shapeless();
      return found;
    },
    undoList: () => {
      const list = ((use('documentController') as Any).commandToolbarController as Any | undefined)?.commandToolbarModel as Any | undefined;
      if (list == null) throw new Missing('Not found.');
      if (!Array.isArray(list.undoStrings) || !Array.isArray(list.redoStrings)) throw shapeless();
      return list;
    },
  };
  let materialBuilder: unknown;
  type SplineFit = (points: [number, number][], options: { closed: boolean }) => { degree: number; knots: number[]; cpts: ArrayLike<number>[] };
  let splineFit: SplineFit | undefined;
  // 2D vectors as the spline tool gives them to the fit: gl-matrix's vec2, which Onshape leaves at
  // its default of single precision, so the slopes come out as the tool's do.
  const vec2 = {
    create: () => new Float32Array(2),
    clone: (a: ArrayLike<number>) => Float32Array.of(a[0]!, a[1]!),
    dist: (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!),
    scale: (out: Float32Array, a: ArrayLike<number>, by: number) => ((out[0] = a[0]! * by), (out[1] = a[1]! * by), out),
    subtract: (out: Float32Array, a: ArrayLike<number>, b: ArrayLike<number>) => ((out[0] = a[0]! - b[0]!), (out[1] = a[1]! - b[1]!), out),
  };
  let standardContent: { service: unknown; Reader: new (bytes: Uint8Array) => { readMessage(): unknown }; parser: unknown } | undefined;
  type MateData = {
    createFromComputedData(
      node: unknown,
      nodes: unknown,
      computedData: unknown,
      a?: undefined,
      b?: undefined,
      owner?: string,
    ): { isValidData(): boolean; getMateType(): string; getFirstTransform(): ArrayLike<number>; getSecondTransform(): ArrayLike<number> };
  };
  let mateData: MateData | undefined;
  const documentModel = () => (use('documentController') as { documentModel: Any & Node }).documentModel;
  // The tab on screen, whichever kind it is.
  const active = () => {
    const found = call(documentModel(), 'getActiveElement') as Any | null;
    if (found == null || !has(found, 'get', 'getNodeModelFromFeatureId')) throw new Missing('The tab on screen was not found.');
    return found as Any & Node;
  };
  // Whether the tab on screen is still this one: none on screen is another.
  // The workspace a running step was asked for in: another workspace can have a tab of the same id.
  let stepWorkspace: string | undefined;
  const shownId = () => (call(documentModel(), 'getActiveElement') as Node | null)?.get('elementId');
  const onTab = (elementId: string) => {
    try {
      if (stepWorkspace !== undefined && documentModel().get('workspaceId') !== stepWorkspace) return false;
      return shownId() === elementId;
    } catch {
      return false;
    }
  };
  const element = () => {
    const found = active();
    if (!has(found, 'getRollbackBarNodeId', 'locationBeforeNode') || !Array.isArray(found.nodes)) throw new Missing('The Part Studio was not found.');
    return found as Any & Node & { nodes: Node[] };
  };
  type Kind = 'partStudio' | 'assembly' | 'variableStudio';
  const placeNow = (): Kind | null => {
    const here = world.place();
    return here === 'partStudio' || here === 'assembly' || here === 'variableStudio' ? here : null;
  };
  const tabName: Record<Kind, string> = { partStudio: 'Part Studio', assembly: 'Assembly', variableStudio: 'Variable Studio' };
  // Onshape's number for each kind of tab, as its elementType.
  const tabType: Record<Kind, number> = { partStudio: 0, assembly: 1, variableStudio: 8 };
  // Letters and digits, as the ids Onshape's own panels make.
  const randomId = (length: number) => {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    return Array.from({ length }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
  };

  // Onshape's numbers for the kinds of sketch constraint, as its messages carry them.
  const constraintNumbers: Record<string, number> = {
    COINCIDENT: 1,
    PARALLEL: 2,
    VERTICAL: 3,
    HORIZONTAL: 4,
    PERPENDICULAR: 5,
    CONCENTRIC: 6,
    TANGENT: 9,
    EQUAL: 10,
    LENGTH: 11,
    DISTANCE: 12,
    RADIUS: 14,
    FIX: 16,
    DIAMETER: 25,
  };
  const answerWithin = 20_000;

  // Sends one message through the connection Onshape's own dialogs use, and waits for its answer.
  // Onshape's promise has no time limit of its own.
  // The messages steps sent, so an edit anything else sends while a step runs is told apart.
  const sending = new WeakSet<object>();
  // The variable tables of each Part Studio or Variable Studio, as the server pushes them: its own,
  // and one per Variable Studio it uses, by the studio's name. A fresh read asks again, as the variable table
  // pane does when it opens, and waits for a push after that; the person closing the pane takes the
  // subscription back. Kept per connection, so a late push on the workspace before answers nothing.
  type VariableTableMsg = { tableId?: string; title?: string };
  type Pushed = { tables: Map<string, VariableTableMsg[]>; pushes: Map<string, number>; subscribed: Set<string> };
  const pushedOn = new WeakMap<object, Pushed>();
  async function variableTables(elementId: string, fresh: boolean): Promise<VariableTableMsg[]> {
    const connection = use('connection') as Any;
    const found = pushedOn.get(connection) ?? { tables: new Map(), pushes: new Map(), subscribed: new Set<string>() };
    pushedOn.set(connection, found);
    if (!found.subscribed.has(elementId)) {
      const observable = call(connection, 'getObservableForMessageType', findClasses().get('ui.GBTUiVariableTableData'));
      call(observable, 'subscribe', (message: { elementId?: unknown; tables?: VariableTableMsg[] }) => {
        try {
          // Every push names its tab.
          if (Array.isArray(message?.tables) && message.elementId === elementId) {
            found.tables.set(elementId, message.tables);
            found.pushes.set(elementId, (found.pushes.get(elementId) ?? 0) + 1);
          }
        } catch {
          // Not a table this tab asked for.
        }
      });
      found.subscribed.add(elementId);
      fresh = true;
    }
    if (fresh) {
      const before = found.pushes.get(elementId) ?? 0;
      await send(make('ui.GBTUiVariableTableSubscriptionCall', { elementId, unsubscribe: false }));
      if (!(await until(() => (found.pushes.get(elementId) ?? 0) > before, 10_000)))
        throw fail('failed', "Onshape did not send the tab's variable tables in time.");
    }
    return found.tables.get(elementId) ?? [];
  }
  // A message written while the socket is closed is lost or never answered, so it is not written at all.
  function refuseClosed(): void {
    const raw = (use('connection') as Any).connection as Any | undefined;
    if (has(raw, 'isClosed') && call(raw, 'isClosed') === true)
      throw fail('failed', "Onshape's connection to the document is closed for the moment, so cadflow sent nothing more. Try again once it is back.");
  }
  function send(message: Msg): Promise<unknown> {
    try {
      refuseClosed();
    } catch (error) {
      return Promise.reject(error);
    }
    sending.add(message);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(fail('failed', 'Onshape did not answer in time. The change may still be made: look at the feature list.')),
        answerWithin,
      );
      const settle = (fn: () => void) => {
        clearTimeout(timer);
        // Onshape's own handlers of what the answer brought run first.
        setTimeout(fn, 0);
      };
      try {
        (sendToOnshape(use('connection'), 'callAndPromise', message) as PromiseLike<unknown>).then(
          (value) => {
            // Some answers come back as answers but carry Onshape's refusal, such as a move that
            // mates hold in place.
            const refused = (value as { error?: unknown } | null)?.error;
            settle(() => (typeof refused === 'string' && refused ? reject(fail('rejected', `Onshape refused it: ${refused}`)) : resolve(value)));
          },
          (error: unknown) => {
            const text =
              (error as { message?: unknown; data?: { message?: unknown } } | null)?.message ??
              (error as { data?: { message?: unknown } } | null)?.data?.message;
            settle(() => reject(fail('rejected', `Onshape refused it: ${typeof text === 'string' ? text : String(error)}`)));
          },
        );
      } catch (error) {
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  // An answer from one of Onshape's services that ask its server as the person, such as the Insert
  // dialog's, bounded by a timeout. Onshape limits them for the whole account: one it refuses as one
  // too many answers busy with Onshape's wait, and the caller decides when to ask again.
  function observed<T>(observable: unknown, what: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let done = false;
      let subscription: { unsubscribe(): void } | undefined;
      const timer = setTimeout(() => {
        done = true;
        subscription?.unsubscribe();
        reject(fail('failed', 'Onshape did not answer in time.'));
      }, answerWithin);
      const settle = (fn: () => void) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        fn();
      };
      // A subscribe that throws settles here, so the timer never fires on its own.
      try {
        subscription = call(observable, 'subscribe', {
          next: (value: unknown) => settle(() => resolve((value ?? {}) as T)),
          error: (error: { status?: unknown; error?: { message?: unknown } } | null) =>
            settle(() =>
              reject(
                error?.status === 429
                  ? fail('busy', `Onshape is limiting how often this account reads ${what}. Try again ${tryAgain(error)}.`)
                  : fail(
                      'rejected',
                      `Onshape refused it: ${typeof error?.error?.message === 'string' ? error.error.message : `status ${String(error?.status)}`}`,
                    ),
              ),
            ),
        }) as { unsubscribe(): void } | undefined;
      } catch (error) {
        settle(() => reject(error));
      }
    });
  }

  // A step's reads from those services, such as of standard content or material libraries, each made
  // once a step by what it asked, since every read counts against the account's limit.
  function reads(what: string) {
    const made = new Map<string, Promise<unknown>>();
    const once = <T>(key: string, ask: () => Promise<T>): Promise<T> => {
      if (!made.has(key))
        made.set(
          key,
          ask().catch((error: unknown) => {
            made.delete(key);
            throw error;
          }),
        );
      return made.get(key) as Promise<T>;
    };
    const ask = <T>(key: string, observable: () => unknown): Promise<T> => once(key, async () => observed<T>(observable(), what));
    return { once, ask };
  }

  // A change that is one message, under the undo entry it makes.
  const sends = (message: Msg, description = String(message.editDescription)): Started => ({ description, send: () => send(message).then(() => {}) });

  // Sends a message Onshape's own dialogs send with no answer, such as the start of an edit.
  function post(message: Msg): void {
    refuseClosed();
    sending.add(message);
    sendToOnshape(use('connection'), 'send', message);
  }

  // Every edit this tab sends that no step sent, such as the person's own or their Ctrl+Z, counted
  // from the first look at the connection. While the count stays the same, Onshape's undo list holds
  // nothing from this tab but the steps' changes. A socket reconnect keeps the stream; a move to
  // another workspace or version keeps the connection but ends its stream, so it is watched anew.
  let others = 0;
  const watched = new WeakSet<object>();
  // No call waits on Onshape: every edit sent so far is answered, and Onshape sends its undo list
  // before it answers, so the undo list holds them all.
  const idle = () => Object.keys(((use('connection') as Any).connection as { waitingPromises: object }).waitingPromises).length === 0;
  // A step is being sent: its changes are in the undo list or on their way.
  let running = false;
  // Whether the person asked the running step to stop: it stops before its next change, or at once
  // while it waits for a package's next part, which `wake` ends.
  let stopAsked = false;
  let wake: (() => void) | undefined;
  const late = Symbol('late');
  const halted = Symbol('halted');
  function watch(raw: Any): void {
    if (watched.has(raw)) return;
    const observable = call(raw, 'getMessagesToServerObservable');
    if (!has(observable, 'subscribe')) throw shapeless();
    watched.add(raw);
    let subscribing = true;
    call(observable, 'subscribe', {
      next: (message: unknown) => {
        try {
          // Runs inside Onshape's sending: never throws. A message from before the watch is not one.
          const sent = ((message as { call?: unknown } | null)?.call ?? message) as { editDescription?: unknown } | null;
          if (!subscribing && sent && typeof sent.editDescription === 'string' && sent.editDescription && !sending.has(sent)) others++;
        } catch {
          // Whatever it was, no step sent it.
        }
      },
      // The stream ended: the next look at the connection watches the one Onshape put in its place.
      complete: () => watched.delete(raw),
    });
    subscribing = false;
  }

  // Looks every so often until `done` holds; a change Onshape never shows did not happen.
  // A look that throws, as when Onshape took the Part Studio away, ends the wait with its error.
  // A look may be a read Onshape answers, such as a mate's definition.
  function until(done: () => boolean | Promise<boolean>, within = 3000): Promise<boolean> {
    const end = Date.now() + within;
    return new Promise((resolve, reject) => {
      const after = (seen: boolean) => {
        if (seen) return resolve(true);
        if (Date.now() >= end) return resolve(false);
        setTimeout(look, 50);
      };
      const look = () => {
        let seen: boolean | Promise<boolean>;
        try {
          seen = done();
        } catch (error) {
          return reject(error);
        }
        if (seen instanceof Promise) seen.then(after, reject);
        else after(seen);
      };
      look();
    });
  }

  // The name the feature list shows, such as `#width = 2.362 in` for a Variable feature whose own
  // name is the template `###name = #value`.
  const shownName = (found: Node) => String(found.get('displayName') || found.get('name'));
  const nodeOf = (featureId: string) => (call(element(), 'getNodeModelFromFeatureId', featureId) as Node | null | undefined) ?? undefined;
  const features = () =>
    element().nodes.filter((n) => !n.get('isDefaultFeature') && !n.get('isRollbackBar') && !n.get('isFolder') && n.get('isFeature') !== false);
  // The feature list as Onshape draws it: a folder is a start node and an end node around what it
  // holds, and is known by its start node's id. Each node's folder, and where each folder ends.
  const layout = () => {
    const inside = new Map<string, string | null>();
    const ends = new Map<string, string>();
    const names = new Map<string, string>();
    const open: string[] = [];
    const order: string[] = [];
    for (const n of element().nodes) {
      if (n.get('isDefaultFeature') || n.get('isRollbackBar')) continue;
      const nodeId = String(n.get('nodeId'));
      order.push(nodeId);
      if (!n.get('isFolder')) {
        inside.set(nodeId, open.at(-1) ?? null);
      } else if ((call(n, 'getNodeMsg') as { isStartFolder?: unknown }).isStartFolder) {
        inside.set(nodeId, open.at(-1) ?? null);
        names.set(nodeId, String(n.get('name')));
        open.push(nodeId);
      } else {
        const start = open.pop();
        if (start) ends.set(start, nodeId);
      }
    }
    return { inside, ends, names, order };
  };
  // The Part Studio's parts, as its part list holds them, hidden ones too, leaving out the sheet
  // metal flat and bend lines it draws but lists under their part.
  type PartModel = Msg & {
    id: string;
    name: string;
    isHidden: boolean;
    visibility: number;
    material: Msg;
    appearance: { color: Uint8Array; opacity: number };
    isFlattenedSheetMetalBody?: boolean;
    isBendCenterLineBody?: boolean;
  };
  const partsNow = () =>
    (use('partProperties') as { partListModel: { getPartsArray(): PartModel[] } }).partListModel
      .getPartsArray()
      .filter((p) => !p.isFlattenedSheetMetalBody && !p.isBendCenterLineBody);
  // A material's own words, for telling one material from another.
  const materialKey = (m: Msg) => {
    const properties = Object.values((m.properties ?? {}) as Record<string, Msg>).map((p) => [p.name, p.value, p.units]);
    return JSON.stringify([m.id, m.name, m.libraryName, properties.sort()]);
  };
  const failing = () =>
    new Set(
      features()
        .filter((n) => n.get('hasRegenError') === 3 && n.get('suppressed') !== true)
        .map((n) => n.get('featureId') as string),
    );
  // What custom features said went wrong as the Part Studio was last built, each with the line it
  // happened on, or null while Onshape still builds: the list's own message is often only "Error regenerating."
  const { problemsOf, builtNotices } = noticesIn(world);
  function errorsSaid(elementId: string): string[] | null {
    try {
      const notices = builtNotices(elementId);
      if (!notices) return null;
      return (
        problemsOf(notices)
          // Onshape gives what stopped a feature as a warning, from its own code that ran the feature: the
          // line to mend is the innermost one in the document.
          .flatMap(({ level, message, at }) => {
            const place = at.find(({ elementId: own }) => own !== null);
            return level !== 'info' && place ? [`${message.replace(/\.$/, '')}, at line ${place.line} of ${place.file}.`] : [];
          })
      );
    } catch {
      // Notices only explain a refusal, which stands without them.
      return [];
    }
  }
  // Without what was said before the step, nothing says which of these are the step's own.
  async function scriptErrors(elementId: string, before: string[] | null): Promise<string[]> {
    if (!before) return [];
    await until(() => !onTab(elementId) || errorsSaid(elementId) !== null);
    return onTab(elementId) ? [...new Set(errorsSaid(elementId))].filter((each) => !before.includes(each)) : [];
  }
  const sameList = (list: unknown[], start: unknown[]) => start.length <= list.length && start.every((item, i) => list[i] === item);
  // Whether the undo list is `made`'s entries, newest first, on top of the whole list as it was
  // before. Were Onshape to keep only so many entries, this would not hold, and a step would leave
  // the model as it is rather than guess.
  const aligned = (list: string[], made: string[], before: string[]) =>
    list.length === before.length + made.length && sameList(list, made.toReversed()) && list.slice(made.length).every((entry, i) => before[i] === entry);

  // Ctrl+Z and Ctrl+Y take back and put back a whole step: Onshape keeps one entry per
  // change, and tells its document model just before it sends an undo or redo, so a one-step undo
  // with a step on top of the undo list becomes an undo of the whole step. A step is on top while
  // the undo list is exactly the list as it was right after the step, no step is being sent and no
  // other edit is waiting on Onshape.
  // Onshape keeps an undo list per tab, so each tab keeps its own steps: a step in another tab leaves
  // this one's Ctrl+Z as it was.
  interface Step {
    descriptions: string[];
    after: string[];
  }
  const done = new Map<string, Step[]>();
  const undone = new Map<string, Step[]>();
  const stepsIn = (steps: Map<string, Step[]>, elementId: unknown) => {
    const key = String(elementId);
    if (!steps.has(key)) steps.set(key, []);
    return steps.get(key)!;
  };
  const hooked = new WeakSet<object>();
  function widen(message: Msg): void {
    try {
      const lists = use('undoList') as { undoStrings: string[]; redoStrings: string[] };
      const name = message.getMessageName();
      if (name === 'ui.GBTUiUndo' && message.undoSteps === 1) {
        const step = stepsIn(done, message.elementId).at(-1);
        if (
          !step ||
          running ||
          unsure.has(String(message.elementId)) ||
          !idle() ||
          !sameList(lists.undoStrings, step.after) ||
          lists.undoStrings.length !== step.after.length
        )
          return;
        sending.add(message);
        message.undoSteps = step.descriptions.length;
        message.editDescription = message.constructEditMessage('Undo', `${step.descriptions.length} steps`);
        stepsIn(undone, message.elementId).push(stepsIn(done, message.elementId).pop()!);
      } else if (name === 'ui.GBTUiRedo' && message.redoSteps === 1) {
        const step = stepsIn(undone, message.elementId).at(-1);
        if (!step || running || unsure.has(String(message.elementId)) || !idle()) return;
        const under = step.after.slice(step.descriptions.length);
        if (!sameList(lists.undoStrings, under) || lists.undoStrings.length !== under.length || !sameList(lists.redoStrings, step.descriptions)) return;
        sending.add(message);
        message.redoSteps = step.descriptions.length;
        message.editDescription = message.constructEditMessage('Redo', `${step.descriptions.length} steps`);
        stepsIn(done, message.elementId).push(stepsIn(undone, message.elementId).pop()!);
      }
    } catch {
      // Runs inside Onshape's own undo: whatever happens here, its undo goes ahead unchanged.
    }
  }
  // Waits until Onshape shows a step's entries, so the next step starts from the undo list as it
  // is, and keeps the step for Ctrl+Z and Ctrl+Y.
  // The tabs where Onshape once failed to show a step's entries in time, though nothing else was
  // sent: there the undo list cannot be relied on, and no later step takes anything back.
  const unsure = new Set<string>();
  async function remember(elementId: string, descriptions: string[], before: string[], othersAtStart: number): Promise<void> {
    if (descriptions.length === 0) return;
    const lists = use('undoList') as { undoStrings: string[] };
    // Another edit sent during the step is in the list too, so the list cannot show the step alone.
    const shown = (await until(() => others !== othersAtStart || aligned(lists.undoStrings, descriptions, before), 1500)) && others === othersAtStart;
    if (!shown && others === othersAtStart) unsure.add(elementId);
    // A step of one change is kept too, so its Ctrl+Z is a step's and not another edit.
    if (!shown) return;
    const model = documentModel();
    if (!hooked.has(model)) {
      call(model, 'on', 'beforeSendUndoRedoMessage', widen);
      hooked.add(model);
    }
    const steps = stepsIn(done, elementId);
    steps.push({ descriptions, after: [...lists.undoStrings] });
    if (steps.length > 50) steps.shift();
    stepsIn(undone, elementId).length = 0;
  }

  // What a parameter holds, for comparing a change with what Onshape read back.
  function holds(parameter: Msg): string {
    const queries = Array.isArray(parameter.queries) ? (parameter.queries as Msg[]).map((q) => [q.deterministicIds, q.featureId]) : undefined;
    // A lookup table's choices are a plain object, kept in whatever order Onshape sends them.
    const value = typeof parameter.value === 'object' && parameter.value !== null ? Object.entries(parameter.value).toSorted() : parameter.value;
    const items = Array.isArray(parameter.items)
      ? (parameter.items as Msg[]).map((item) => (item.parameters as Msg[]).map((p) => [p.parameterId, holds(p)]))
      : undefined;
    // A Part Studio reference's inputs: each a value, a quantity's by its expression, or passed
    // through from an input of this Part Studio, by its kind too, as text passed through is held as
    // a quantity's expression the same text could be.
    const configuration = Array.isArray(parameter.configuration)
      ? (parameter.configuration as Msg[]).map((c) => [
          c.parameterId,
          c.getMessageName(),
          c.getMessageName() === 'bsedit.GBTMParameterQuantity' ? c.expression : c.value,
          c.configurationParameterId,
        ])
      : undefined;
    return JSON.stringify([value, parameter.expression, queries, parameter.featureIds, items, configuration]);
  }

  /**
   * One change, ready to send: `start` looks at the model as the changes before it left it, and
   * answers null when the model already is as the change would make it, so nothing is sent.
   */
  /** What a step, or one part of it, added: ids, and by ref those it gave a ref. */
  interface StepResult {
    added: string[];
    refs: Record<string, string>;
  }
  /**
   * Asks a step in parts' package for its next part, given what the last one added. `hold` stops
   * the minute the package has for it, as once the part is sent and waits for the person, and
   * answers what starts that minute again if the part is never given.
   */
  type StepMore = (result: StepResult, hold: () => () => void) => unknown;
  interface Started {
    description: string;
    /** `still` throws once the step can no longer go on: a change that waits on Onshape between writes calls it before the next, saying whether it has an edit open. */
    send(this: Started, still: (opened?: boolean) => void): Promise<void>;
  }
  interface Prepared {
    start(): Started | null | Promise<Started | null>;
    landed(): boolean | Promise<boolean>;
    /** Counts only once the model shows it, as a part's properties do: the next change reads them. */
    strict?: boolean;
    /** Whether the model shows what it was before the step, for a strict change taken back. */
    restored?(): boolean;
    /** The Variable feature the change is to, which makes it strict against the feature list. */
    variableOf?: string;
    /** A strict change the feature list shows, not the part list. */
    onFeatureList?: true;
    /** Counts only once Onshape's configuration panel shows it: the next change reads the inputs there. */
    showsFirst?: true;
  }
  // A parameter's spec, from a feature's spec or from an array's spec for its items.
  type ParameterSpec = { parameterId: string; options?: string[]; optionNames?: string[]; parameters?: ParameterSpec[]; getDefaultValueWithUniqueId?(): Msg };

  const specsOf = (spec: Any) => (call(spec, 'getBTFeatureSpec') as { parameters?: ParameterSpec[] }).parameters ?? [];
  // Sets a parameter to a value, by the kind of parameter Onshape's spec gives it. Geometry is a
  // Part Studio's: an Assembly's references are made by its own changes, never set by value.
  // `specs` are the specs of the parameters beside it, a feature's or an array item's. A feature
  // list names features, which `features` finds by id or ref. `own` gives the kind of one of this Part
  // Studio's configuration inputs, for a reference's input passed through from it.
  const fill = (
    parameter: Msg,
    type: string,
    specs: ParameterSpec[],
    value: PlannedValue,
    geometry?: (given: unknown[]) => Msg[],
    features?: (given: unknown[]) => string[],
    own?: (inputId: string) => string | undefined,
  ) => {
    const id = String(parameter.parameterId);
    const kind = parameter.getMessageName();
    const wrong = (what: string) => new RangeError(`${type}'s ${id} takes ${what}.`);
    const spec = specs.find((p) => p.parameterId === id);
    if (kind === 'bsedit.GBTMParameterBoolean') {
      if (!('boolean' in value)) throw wrong('true or false');
      parameter.value = value.boolean;
    } else if (kind === 'bsedit.GBTMParameterEnum') {
      // An option by its id or the name its dialog shows.
      const choices = (Array.isArray(spec?.options) ? spec.options : []).map((option, i) => ({ id: option, name: String(spec?.optionNames?.[i] ?? option) }));
      if (!('text' in value)) throw wrong(`one of ${choices.map((c) => c.name).join(', ')}`);
      parameter.value = oneNamed(value.text, choices, ['option', 'options'], `${type}'s ${id}`);
    } else if (kind === 'bsedit.GBTMParameterQuantity') {
      if (!('text' in value)) throw wrong("an expression with its unit, such as '25 mm'");
      parameter.expression = value.text;
    } else if (kind === 'bsedit.GBTMParameterString') {
      if (!('text' in value)) throw wrong('text');
      parameter.value = value.text;
    } else if (kind === 'bsedit.GBTMParameterQueryList' && geometry) {
      if (!('geometry' in value) || value.geometry.some((g) => 'feature' in (g as object))) throw wrong('a list of geometry, such as [{ plane: "top" }]');
      parameter.queries = geometry(value.geometry);
    } else if (kind === 'bsedit.GBTMParameterFeatureList' && features) {
      if (!('geometry' in value) || !value.geometry.every((g) => 'feature' in (g as object))) throw wrong('a list of features, such as [{ feature: "F1" }]');
      parameter.featureIds = features(value.geometry);
    } else if (kind === 'bsedit.GBTMParameterLookupTablePath') {
      if (!('lookup' in value)) throw wrong("its choices by name, such as { holeType: 'Tapped', size: '#8' }");
      // The choices given over the ones it holds, as its dialog's dropdowns set them one by one;
      // Onshape checks them as it builds.
      const notText = Object.entries(value.lookup).find(([, choice]) => typeof choice !== 'string');
      if (notText) throw new RangeError(`${type}'s ${id} takes its choices by name: ${notText[0]} is not one.`);
      parameter.value = { ...(parameter.value as Record<string, string> | null), ...value.lookup };
    } else if (kind === 'bsedit.GBTMParameterArray' && geometry) {
      const itemSpecs = specs.find((p) => p.parameterId === id)?.parameters ?? [];
      const empty = 'geometry' in value && value.geometry.length === 0;
      if (!empty && !('items' in value)) throw wrong('a list of items, each with its own parameters, such as [{ edge: [{ id: "JHl" }] }]');
      // Each item starts as Onshape's dialog adds one: every parameter at its default, with ids of its own.
      parameter.items = (empty ? [] : (value as { items: Record<string, PlannedValue>[] }).items).map((given, i) => {
        const item = make('bsedit.GBTMArrayParameterItem', { parameters: itemSpecs.map((p) => p.getDefaultValueWithUniqueId!()) });
        for (const [inner, innerValue] of Object.entries(given)) {
          const found = (item.parameters as Msg[]).find((p) => p.parameterId === inner);
          if (!found)
            throw new RangeError(`An item of ${type}'s ${id} has no parameter ${inner}. Its parameters are ${itemSpecs.map((p) => p.parameterId).join(', ')}.`);
          try {
            fill(found, type, itemSpecs, innerValue, geometry, features, own);
          } catch (error) {
            throw error instanceof RangeError ? new RangeError(`Item ${i + 1} of ${id}: ${error.message}`) : error;
          }
        }
        return item;
      });
    } else if (kind.startsWith('bsedit.GBTMParameterReference') && Array.isArray(parameter.configuration)) {
      // A Part Studio reference, such as a Derived feature's: the option of each input of the Part
      // Studio it points at, as its dialog sets them. An input passed through from this Part Studio's
      // own configuration takes the option and follows it no more, as the dialog does.
      if (!('lookup' in value)) throw wrong("the option of each input of the Part Studio it points at, by its inputs' ids, such as { List_abc: 'Large' }");
      if (!parameter.namespace)
        throw new RangeError(
          `${type}'s ${id} points at no Part Studio yet: cadflow sets the configuration of a Part Studio reference that Onshape's dialog made.`,
        );
      const entries = parameter.configuration as Msg[];
      const known = entries.map((entry) => String(entry.parameterId));
      const unknown = Object.keys(value.lookup).find((input) => !known.includes(input));
      if (unknown !== undefined) throw new RangeError(`${type}'s ${id} has no input ${unknown}. Its inputs are ${known.join(', ') || 'none'}.`);
      parameter.configuration = entries.map((entry) => {
        if (!Object.hasOwn(value.lookup, String(entry.parameterId))) return entry;
        const given = value.lookup[String(entry.parameterId)]!;
        // An input passed through keeps the value it would hold among its values.
        const held = entry.getMessageName() === 'bsedit.GBTMParameterConfigured' ? ((entry.values as Msg[] | undefined)?.[0]?.value as Msg | undefined) : entry;
        // Text passed through is held as a quantity's expression naming this Part Studio's input, as
        // a count is: that input's own kind tells them apart.
        const passed =
          held?.getMessageName() === 'bsedit.GBTMParameterQuantity' && /^#\w+$/.test(String(held.expression))
            ? own?.(String(held.expression).slice(1))
            : undefined;
        const kind = passed?.endsWith('String') ? 'bsedit.GBTMParameterString' : held?.getMessageName();
        const input = `${String(entry.parameterId)} of ${type}'s ${id}`;
        const base = { nodeId: entry.nodeId, parameterId: entry.parameterId };
        if (kind === 'bsedit.GBTMParameterEnum') {
          if (typeof given !== 'string') throw new RangeError(`${input} is a list input: give it an option's id.`);
          return make(kind, { ...base, enumName: held!.enumName, value: given, namespace: held!.namespace });
        }
        if (kind === 'bsedit.GBTMParameterBoolean') {
          if (typeof given !== 'boolean') throw new RangeError(`${input} is a checkbox input: give it true or false.`);
          return make(kind, { ...base, value: given });
        }
        if (kind === 'bsedit.GBTMParameterString') {
          if (typeof given !== 'string') throw new RangeError(`${input} is a text input: give it text.`);
          return make(kind, { ...base, value: given });
        }
        if (kind === 'bsedit.GBTMParameterQuantity') {
          const units = String(held!.units ?? '');
          if (typeof given === 'boolean' || given === '')
            throw new RangeError(
              `${input} is a number input: give it an expression${units ? ' with its units' : ''}, or a number${units ? ` in ${units}` : ''}.`,
            );
          return make(kind, { ...base, units, isInteger: held!.isInteger, expression: typeof given === 'number' ? expressionOf(given, units) : given });
        }
        throw new RangeError(`${input} is a kind of input cadflow does not know (${String(kind)}).`);
      });
    } else {
      throw new RangeError(`cadflow cannot set ${type}'s ${id}: it is a ${kind.replace(/^.*GBTMParameter/, '').toLowerCase()} parameter.`);
    }
  };

  // A material from a material library, as the material dialog makes one when it is picked from
  // the library's latest version: what the builder takes, not yet built.
  type LibraryMaterial = Record<string, unknown>;
  // The library Onshape's own material dialog lists first, by the document its code names.
  const onshapeLibraries = '2718281828459eacfeeda11f';
  const nameMatch = (a: string, b: string) => a.trim() === b.trim();
  // Each library is read once a step, whatever number of parts take its materials.
  async function libraryMaterials(plan: PlannedChange[], { ask }: ReturnType<typeof reads>): Promise<Map<PlannedChange, LibraryMaterial>> {
    const found = new Map<PlannedChange, LibraryMaterial>();
    const asked = plan.filter((change) => 'part' in change && change.material !== undefined && 'library' in change.material);
    if (asked.length === 0) return found;
    const resource = use('materialLibraries');
    type Library = { libraryName: string; documentId: string; elementId: string };
    type Read = {
      materials?: { id: string; displayName: string; description?: string; category?: string; propertyValues?: Record<string, string> }[];
      propertyDefinitions?: Record<string, unknown>[];
      externalElementReference?: unknown;
    };
    for (const change of asked) {
      const { name, library } = (change as { material: { library: { name: string; library: string | null } } }).material.library;
      // Onshape's own libraries, and the ones the account has, as the material dialog lists them.
      const libraries = [
        ...(await ask<Library[]>('onshape', () => call(resource, 'findLibraries', { documentId: onshapeLibraries }))),
        ...(library === null ? [] : await ask<Library[]>('theirs', () => call(resource, 'findLibraries', {}))),
      ];
      const from = library === null ? libraries.find((l) => l.documentId === onshapeLibraries) : libraries.find((l) => nameMatch(l.libraryName, library));
      if (!from) {
        if (library === null) throw fail('failed', 'Onshape did not list its own material library.');
        throw fail('not-found', `There is no material library named ${library}. Your libraries are ${libraries.map((l) => l.libraryName).join(', ')}.`);
      }
      const {
        materials = [],
        propertyDefinitions = [],
        externalElementReference,
      } = await ask<Read>(`${from.documentId}/${from.elementId}`, () =>
        call(resource, 'getLibraryAtRecentVersion', { documentId: from.documentId, elementId: from.elementId }),
      );
      const id = oneNamed(
        name.trim(),
        materials.map((m) => ({ id: m.id, name: m.displayName.trim() })),
        ['material', 'materials'],
        from.libraryName,
      );
      const material = materials.find((m) => m.id === id)!;
      // As the dialog picks one: its own words, the library's name and reference, and a value for
      // each property the library defines.
      found.set(change, {
        id: material.id,
        displayName: material.displayName,
        ...(material.description === undefined ? {} : { description: material.description }),
        ...(material.category === undefined ? {} : { category: material.category }),
        libraryName: from.libraryName,
        libraryReference: externalElementReference,
        properties: propertyDefinitions.map((d) => ({
          name: d.name,
          category: d.category,
          units: d.units,
          type: d.type,
          displayName: d.displayName,
          description: d.description,
          value: material.propertyValues?.[String(d.name)],
        })),
      });
    }
    return found;
  }

  // `kept` holds each part and Variable feature as it was before the step first changed it, across all
  // of a step's parts. One an earlier part made was not there before, so taken back it is gone.
  function prepare(
    plan: PlannedChange[],
    elementId: string,
    by: string,
    known: Map<string, { featureId: string; type: string; namespace?: string; kind?: 'input' | 'folder'; ref?: true }>,
    inserts: Map<PlannedChange, Insertable | (() => Promise<Insertable>)>,
    materials: Map<PlannedChange, LibraryMaterial>,
    kept: { parts: Map<string, string>; variables: Map<string, string>; atStart?: { parts: Set<string>; features: Set<string> } } = {
      parts: new Map(),
      variables: new Map(),
    },
  ): Prepared[] {
    // Each change's entry in Onshape's undo list names the package, so the person sees who made it
    // and an edit of their own never reads as the step's.
    const label = (text: string) => `${text} (${by})`;
    const flc = use('featureListController');
    const specs = use('featureSpecLookup');
    // A kind of feature: Onshape's own, or a custom one by the namespace of the Feature Studio it is from.
    const specFor = (type: string, namespace = '') => {
      const spec = call(specs, 'getFeatureSpec', type, namespace) as Any | null;
      if (spec && has(spec, 'getBTFeatureSpec')) return spec;
      if (namespace) throw fail('failed', `Onshape has not loaded ${type} from its Feature Studio. Open the studio in Onshape to see why.`);
      const studios = customTypes().filter((c) => c.type === type);
      throw new RangeError(
        studios.length > 0
          ? `${type} is a custom feature: give from, the Feature Studio it is from, ${studios.map((c) => c.from.name ?? c.from.elementId).join(' or ')}.`
          : `Onshape has no feature of its own of type ${type}. A custom feature takes from, the Feature Studio it is from.`,
      );
    };
    const customTypes = () => {
      const sets = (specs as { partStudioElementIdToFeatureSpecSet?: Record<string, { specs?: { gbtSpec?: { featureType: string; namespace: string } }[] }> })
        .partStudioElementIdToFeatureSpecSet;
      const names = tabNamesOf(documentModel());
      return (sets?.[elementId]?.specs ?? []).flatMap(({ gbtSpec }) =>
        gbtSpec?.namespace ? [{ type: gbtSpec.featureType, namespace: gbtSpec.namespace, from: studioOf(gbtSpec.namespace, names) }] : [],
      );
    };
    const namespaceOf = (type: string, from: string) => {
      const offered = customTypes().filter((c) => c.from.elementId === from || c.from.name === from);
      const found = offered.filter((c) => c.type === type);
      if (found.length === 1) return found[0]!.namespace;
      if (found.length > 1) throw fail('not-found', `This Part Studio offers ${type} from ${found.length} Feature Studios or versions that ${from} names.`);
      const listed = offered.map((c) => c.type).join(', ');
      throw fail(
        'not-found',
        `This Part Studio offers no custom feature ${type} from ${from}. ${listed ? `It offers ${listed} from there.` : 'It offers none from there: a Feature Studio offers what it had when it was last committed.'}`,
      );
    };
    // A feature or folder by the ref an earlier change in the step gave it, its id, or its name.
    const inList = (given: string) => {
      if (known.has(given) || layout().names.has(given) || features().some((n) => n.get('featureId') === given)) return given;
      const named = [
        ...features().map((n) => ({ id: String(n.get('featureId')), name: shownName(n) })),
        ...[...layout().names].map(([id, name]) => ({ id, name })),
      ];
      return oneNamed(given, named, ['feature or folder', 'features and folders'], 'This Part Studio');
    };
    const isFolder = (given: string) => {
      const id = inList(given);
      return known.get(id)?.kind === 'folder' || layout().names.has(id);
    };
    const target = (given: string) => {
      if (isFolder(given)) throw new RangeError(`${given} is a folder. Name a feature, or unpack the folder.`);
      const id = inList(given);
      const ref = known.get(id);
      if (ref?.kind === 'input') throw new RangeError(`${given} is a configuration input, not a feature.`);
      if (ref) return ref;
      const found = node(id);
      return { featureId: id, type: String(found.get('featureType')) };
    };
    // A folder, found now and read when it is sent, since a folder this step makes gets its id only
    // once Onshape makes it.
    const folder = (given: string): (() => string) => {
      if (!isFolder(given)) throw new RangeError(`${given} is not a folder.`);
      const id = inList(given);
      const ref = known.get(id);
      return ref ? () => ref.featureId : () => id;
    };
    // Where a feature or folder sits when a change is sent, by its node id: a folder by its start
    // node. Checked as the step is planned, when a feature an earlier change adds is not there yet.
    const locate = (given: string): (() => string) => {
      if (isFolder(given)) return folder(given);
      const { featureId } = target(given);
      return () => String(node(featureId).get('nodeId'));
    };
    const partNamed = (id: string) => partsNow().find((p) => p.id === id);
    const partId = (given: string) =>
      oneNamed(
        given,
        partsNow().map((p) => ({ id: p.id, name: p.name })),
        ['part', 'parts'],
        'This Part Studio',
      );
    // Only a part change reads which parts were there, and none is made without Onshape's part list.
    const partIds = () => (world.found('partProperties') ? partsNow().map((p) => p.id) : []);
    const first = kept.atStart === undefined;
    kept.atStart ??= { parts: new Set(partIds()), features: new Set(features().map((n) => String(n.get('featureId')))) };
    const atStart = kept.atStart;
    const part = (id: string) =>
      partNamed(id) ??
      (() => {
        throw fail('rejected', `${id} is no longer a part in this Part Studio.`);
      })();
    const node = (featureId: string) => {
      const found = nodeOf(featureId);
      if (!found) throw fail('rejected', `${featureId} is no longer in the feature list.`);
      return found;
    };
    const nameOf = (featureId: string) => shownName(node(featureId));
    const geometry = (given: unknown[]): Msg[] =>
      (given as ({ ids: string[] } | { sketchRegions: string })[]).map((g) =>
        'ids' in g
          ? make('bsedit.GBTMIndividualQuery', { deterministicIds: g.ids })
          : make('bsedit.GBTMIndividualSketchRegionQuery', { featureId: target(g.sketchRegions).featureId }),
      );
    const ownKind = (inputId: string) =>
      (
        (
          call(use('configurationChanges'), 'getElementConfiguration', elementId) as
            | { getConfigurationParameters?: () => { gbtConfigurationParameter: Msg }[] }
            | undefined
        )?.getConfigurationParameters?.() ?? []
      )
        .map((w) => w.gbtConfigurationParameter)
        .find((p) => p.parameterId === inputId)
        ?.getMessageName();
    const featuresNamed = (given: unknown[]): string[] => (given as { feature: string }[]).map((g) => target(g.feature).featureId);
    const fillAll = (parameters: Msg[], type: string, spec: Any, values: Record<string, PlannedValue>) => {
      for (const [id, value] of Object.entries(values)) {
        const parameter = parameters.find((p) => p.parameterId === id);
        if (!parameter) throw new RangeError(`${type} has no parameter ${id}. Its parameters are ${parameters.map((p) => p.parameterId).join(', ')}.`);
        fill(parameter, type, specsOf(spec), value, geometry, featuresNamed, ownKind);
      }
    };

    // Onshape's own rename, which its feature list builds.
    const renaming = (featureId: string, name: string): Prepared => {
      const named = () => node(featureId).get('name') === name;
      return {
        start() {
          if (named()) return null;
          const message = call(flc, 'createRenameMessage', {
            elementId,
            featureId,
            nodeId: node(featureId).get('nodeId'),
            newName: name,
            isDefaultFeature: false,
          }) as Msg;
          message.editDescription = label(String(message.editDescription));
          return sends(message);
        },
        landed: named,
      };
    };

    // Onshape's own quick edit of a feature's parameters.
    const editing = (featureId: string, type: string, parameters: Record<string, PlannedValue>): Prepared => {
      const existing = nodeOf(featureId);
      // A custom feature's namespace names its Feature Studio, and its parameters are that studio's.
      const spec = specFor(type, String((existing ? existing.get('namespace') : known.get(featureId)?.namespace) ?? ''));
      const current = () => (node(featureId).get('featureMsg') as Msg).parameters as Msg[];
      const defaults = (call(flc, 'createBelScriptFeature', spec) as Msg).parameters as Msg[];
      // A feature made before its type had a parameter can lack it, and a quick edit changes only
      // what the feature has, so that is refused before the step sends anything. One the step adds
      // is not there yet, and is made with every parameter its type has.
      for (const id of Object.keys(parameters)) {
        if (!defaults.some((p) => p.parameterId === id))
          throw new RangeError(`${type} has no parameter ${id}. Its parameters are ${defaults.map((p) => p.parameterId).join(', ')}.`);
        if (existing && !current().some((p) => String(p.parameterId) === id))
          throw new RangeError(
            `${nameOf(featureId)} was made before its type had the parameter ${id}, so cadflow cannot set it. Set it in Onshape's dialog for the feature.`,
          );
      }
      // Checked now against the feature as it is, or a default feature of the type for one this step
      // adds, and sent against the feature as it is: a Part Studio reference's inputs are its own.
      fillAll(existing ? current().map((p) => p.clone()) : defaults, type, spec, parameters);
      let wanted: Msg[] = [];
      const matches = () => wanted.every((w) => holds(w) === holds(current().find((p) => p.parameterId === w.parameterId)!));
      // A Part Studio reference's edit counts once the feature list shows it, as the next change reads
      // the reference's inputs there.
      const references = existing !== undefined && current().some((p) => Object.hasOwn(parameters, String(p.parameterId)) && Array.isArray(p.configuration));
      if (references) use('references');
      return {
        ...(references ? { showsFirst: true as const } : {}),
        start() {
          wanted = current()
            .filter((p) => Object.hasOwn(parameters, String(p.parameterId)))
            .map((p) => {
              const copy = p.clone();
              copy.nodeId = p.nodeId;
              fill(copy, type, specsOf(spec), parameters[String(p.parameterId)]!, geometry, featuresNamed, ownKind);
              return copy;
            });
          if (matches()) return null;
          return {
            description: label(`Edit : ${nameOf(featureId)}`),
            async send() {
              const change = (newNode: Msg) => {
                const edit = make('diff.GBTTreeEditChange', { newNode });
                (edit.oldNode as Msg).nodeId = newNode.nodeId;
                return edit;
              };
              const reference = (w: Msg) => Array.isArray(w.configuration);
              if (!wanted.some(reference)) {
                await send(
                  make('ui.GBTUiQuickEditFeature', {
                    elementId,
                    featureChange: make('diff.GBTTreeEditList', { edits: wanted.map(change) }),
                    editDescription: this.description,
                  }),
                );
                return;
              }
              // The feature list's copy of a Part Studio reference has lost which parts it takes, so,
              // as its dialog does, only the inputs that change are sent, in the feature's open edit.
              const edits = wanted.flatMap((w) => {
                if (!reference(w)) return [change(w)];
                const before = (current().find((p) => p.parameterId === w.parameterId)!.configuration as Msg[]).map((c) => [c.nodeId, holds(c)]);
                return (w.configuration as Msg[]).filter((c) => !before.some(([nodeId, held]) => nodeId === c.nodeId && held === holds(c))).map(change);
              });
              const featureNodeId = node(featureId).get('nodeId');
              let opening = true;
              try {
                await send(make('ui.GBTUiBeginEdit', { elementId, nodeId: featureNodeId, rollbackState: 1 }));
                opening = false;
                // The edit is made in this tab, as the step is: one that left the screen is not committed.
                const stillHere = () => {
                  if (!onTab(elementId)) throw fail('wrong-place', 'The tab on screen changed during the step.');
                };
                stillHere();
                await send(
                  make('ui.GBTUiSpecifyFeature', {
                    elementId,
                    featureNodeId,
                    featureChange: make('diff.GBTTreeEditList', { edits }),
                    editDescription: 'Change configuration : Part Studio',
                  }),
                );
                stillHere();
                await send(make('ui.GBTUiCommit', { elementId, featureNodeId, editDescription: this.description }));
              } catch (error) {
                // Without its commit the feature's edit stays open on the server, even one whose
                // opening Onshape did not answer in time: close it. An opening it refused opened none.
                if (!(opening && (error as { code?: unknown }).code === 'rejected'))
                  await send(make('ui.GBTUiCancel', { elementId, featureNodeId })).catch(() => {});
                throw error;
              }
            },
          };
        },
        landed: matches,
      };
    };
    // The Part Studio's configuration inputs, each change the message Onshape's configuration panel
    // sends. Onshape names most of their undo entries in its own words, whatever the message says.
    type Input = {
      getParameterId(): string;
      getDisplayName(): string;
      gbtConfigurationParameter: { options?: { option: string; optionName: string }[]; defaultValue?: unknown };
    };
    const inputs = () => {
      const found =
        (
          call(use('configurationChanges'), 'getElementConfiguration', elementId) as { getConfigurationParameters?: () => Input[] } | undefined
        )?.getConfigurationParameters?.() ?? [];
      return Array.isArray(found) ? found : [];
    };
    const inputNow = (id: string) => inputs().find((i) => i.getParameterId() === id);
    const optionsNow = (id: string) => inputNow(id)?.gbtConfigurationParameter.options ?? [];
    // An input by the ref an earlier change in the step gave the input it added, its id, or its name.
    const input = (given: string, list = false): string => {
      const ref = known.get(given);
      if (ref?.kind === 'input') {
        const now = inputNow(ref.featureId);
        if (list && (notLists.has(ref.featureId) || (now && !Array.isArray(now.gbtConfigurationParameter.options))))
          throw new RangeError(`${given} is not a list input, so it has no options.`);
        return ref.featureId;
      }
      if (ref) throw new RangeError(`${given} is a ref to a feature or folder, not to a configuration input.`);
      // A name the step's earlier changes give an input, which Onshape does not show yet.
      const planned = inputNow(given) ? undefined : plannedNames.get(given);
      if (planned !== undefined) {
        const now = inputNow(planned);
        if (list && (notLists.has(planned) || (now && !Array.isArray(now.gbtConfigurationParameter.options))))
          throw new RangeError(`${given} is not a list input, so it has no options.`);
        return planned;
      }
      const id = oneNamed(
        given,
        inputs().map((i) => ({ id: i.getParameterId(), name: i.getDisplayName() })),
        ['configuration input', 'configuration inputs'],
        'This Part Studio',
      );
      if (list && !Array.isArray(inputNow(id)!.gbtConfigurationParameter.options))
        throw new RangeError(`${inputNow(id)!.getDisplayName()} is not a list input, so it has no options.`);
      return id;
    };
    // An option of an input by its id or its name, with the names the step's earlier changes add to it.
    const optionOf = (id: string, option: string, added: string[] = []) =>
      oneNamed(
        option,
        [...optionsNow(id).map((o) => ({ id: o.option, name: o.optionName })), ...added.map((name) => ({ id: name, name }))],
        ['option', 'options'],
        inputNow(id)?.getDisplayName() ?? id,
      );
    // The option names each input gains from the step's earlier changes, by the input's id, so a
    // later change can name them before Onshape has made them.
    const plannedOptions = new Map<string, string[]>();
    // The names the step's earlier changes give inputs, to the inputs' ids.
    const plannedNames = new Map<string, string>();
    // The inputs the step's earlier changes add that are not lists, by their specs, which check the
    // values a later change gives them before anything is sent.
    const notLists = new Map<string, Msg>();
    const addsTo = (id: string, names: string[]) => plannedOptions.set(id, [...(plannedOptions.get(id) ?? []), ...names]);
    const configuring = (
      change: Extract<
        PlannedChange,
        { addInput: unknown } | { addOption: string } | { renameInput: string } | { deleteInput: string } | { configuration: unknown }
      >,
    ): Prepared[] => {
      const service = use('configurationChanges');
      const gone = (id: string) => fail('rejected', `${id} is no longer a configuration input of this Part Studio.`);
      // Adds options by name; Onshape makes each option's id from its name.
      const adding = (id: string, names: string[]): Prepared => {
        const missing = () => names.filter((n) => !optionsNow(id).some((o) => o.optionName === n));
        return {
          start() {
            if (!inputNow(id)) throw gone(id);
            const asked = missing();
            if (asked.length === 0) return null;
            const message = make('ui.configuration.GBTUiAddConfigurationEnumOption', {
              elementId,
              configurationParameterId: id,
              optionNames: asked,
              optionIdToDuplicate: '',
            });
            message.editDescription = label(`Add configuration option : ${asked.join(', ')}`);
            return sends(message, 'Add configuration');
          },
          landed: () => missing().length === 0,
        };
      };
      if ('addInput' in change && !('options' in change.addInput)) {
        const asked = change.addInput;
        const { name, ref } = asked;
        // As Onshape's own dialog names an input that is not a list: by its name, made an id.
        const taken = new Set(inputs().map((i) => i.getParameterId()));
        const stem = name.replace(/\W+/g, '_').replace(/^(?=\d)/, '_') || 'Input';
        let id = stem;
        for (let n = 2; taken.has(id) || known.has(id); n++) id = `${stem}_${n}`;
        known.set(id, { featureId: id, type: '', kind: 'input' });
        if (ref) known.set(ref, { featureId: id, type: '', kind: 'input', ref: true });
        plannedNames.set(name, id);
        const quantityTypes = { integer: 1, real: 2, length: 3, angle: 4 } as const;
        const parameter =
          asked.type === 'checkbox'
            ? make('bsedit.GBTMConfigurationParameterBoolean', { parameterId: id, parameterName: name, defaultValue: asked.default })
            : asked.type === 'text'
              ? make('bsedit.GBTMConfigurationParameterString', { parameterId: id, parameterName: name, defaultValue: asked.default })
              : make('bsedit.GBTMConfigurationParameterQuantity', {
                  parameterId: id,
                  parameterName: name,
                  quantityType: quantityTypes[asked.type],
                  rangeAndDefault: make('bsedit.GBTQuantityRange', {
                    units: asked.units,
                    minValue: asked.min,
                    maxValue: asked.max,
                    defaultValue: asked.default,
                  }),
                });
        notLists.set(id, parameter);
        return [
          {
            showsFirst: true,
            start() {
              const message = make('ui.configuration.GBTUiAddConfigurationParameter', { elementId, parameter });
              message.editDescription = label(`Add configuration parameter : ${name}`);
              return sends(message);
            },
            landed: () => inputNow(id) !== undefined,
          },
        ];
      }
      if ('addInput' in change && 'options' in change.addInput) {
        const { name, options, ref } = change.addInput;
        // A list input's id, as Onshape's own panel makes one.
        const id = `List_${randomId(14)}`;
        known.set(id, { featureId: id, type: '', kind: 'input' });
        if (ref) known.set(ref, { featureId: id, type: '', kind: 'input', ref: true });
        plannedNames.set(name, id);
        // Onshape's panel makes a new input with one option, Default. Unless that is the first asked
        // for, the first is added, Default deleted, which makes the first the default, and the rest
        // added after it, so the options stand in the order asked.
        const first = 'Default';
        const creating: Prepared = {
          start() {
            const parameter = call(service, 'createEnumGbtConfigurationParameter', name, id) as Msg;
            const message = make('ui.configuration.GBTUiAddConfigurationParameter', { elementId, parameter });
            message.editDescription = label(`Add configuration parameter : ${name}`);
            return sends(message);
          },
          landed: () => inputNow(id) !== undefined,
        };
        addsTo(id, options);
        const keepsDefault = options[0] === first;
        const steps = [creating, ...(keepsDefault ? [] : [adding(id, [options[0]!])])];
        if (!keepsDefault) {
          steps.push({
            start() {
              if (!optionsNow(id).some((o) => o.option === first)) return null;
              const message = make('ui.configuration.GBTUiDeleteConfigurationEnumOptions', {
                elementId,
                configurationParameterId: id,
                optionsToDelete: [first],
              });
              message.editDescription = label('Delete configuration option : Default');
              return sends(message, 'Delete configuration(s)');
            },
            landed: () => !optionsNow(id).some((o) => o.option === first),
          });
        }
        if (options.length > 1) steps.push(adding(id, options.slice(1)));
        return steps.map((s) => ({ ...s, showsFirst: true as const }));
      }
      if ('addOption' in change) {
        const id = input(change.addOption, true);
        addsTo(id, [change.name]);
        return [{ ...adding(id, [change.name]), showsFirst: true }];
      }
      if ('renameInput' in change) {
        const id = input(change.renameInput);
        plannedNames.set(change.name, id);
        const named = () =>
          (
            inputNow(id) ??
            (() => {
              throw gone(id);
            })()
          ).getDisplayName() === change.name;
        return [
          {
            showsFirst: true,
            start() {
              if (named()) return null;
              const message = make('ui.configuration.GBTUiRenameConfigurationParameters', { elementId });
              (message.configurationParameterIdToName as Record<string, string>)[id] = change.name;
              message.editDescription = label(`Rename configuration input : ${change.name}`);
              return sends(message, 'Rename configuration input');
            },
            landed: named,
          },
        ];
      }
      if ('deleteInput' in change) {
        const id = input(change.deleteInput);
        return [
          {
            showsFirst: true,
            start() {
              if (!inputNow(id)) throw gone(id);
              const message = make('ui.configuration.GBTUiDeleteConfigurationParameters', { elementId, configurationParameterIds: [id] });
              message.editDescription = label(`Delete configuration input : ${inputNow(id)!.getDisplayName()}`);
              return sends(message, 'Delete configuration input');
            },
            landed: () => inputNow(id) === undefined,
          },
        ];
      }
      if (!('configuration' in change)) throw new RangeError('cadflow does not know that change.');
      // The configuration the Part Studio shows: a list's option by its id or name, a checkbox's
      // true or false, a quantity's expression and a text's text.
      type Wrapper = { getParameterId(): string; gbtConfigurationParameter: Msg };
      const specsNow = () =>
        (call(use('configurationChanges'), 'getElementConfiguration', elementId) as { getConfigurationParameters?: () => Wrapper[] } | undefined)
          ?.getConfigurationParameters?.()
          ?.map((w) => w.gbtConfigurationParameter) ?? [];
      const asked = Object.entries(change.configuration).map(([given, value]) => [input(given), value] as const);
      const twice = asked.find(([id], i) => asked.findIndex(([other]) => other === id) !== i);
      if (twice) throw new RangeError(`${inputNow(twice[0])?.getDisplayName() ?? twice[0]} is given twice, by its id and its name.`);
      // Each value is checked against the input as it is when the change is sent, since an earlier
      // change in the step can add the input or its options.
      const wanted = () =>
        asked.map(([id, value]) => {
          const found = described(specsNow()).find((i) => i.id === id);
          if (!found) throw gone(id);
          return [id, found.set(value)] as const;
        });
      // The plain configuration gives each value as text.
      const shown = () => {
        const set = (call(service, 'getElementConfigurationPlainObject', elementId) ?? {}) as Record<string, unknown>;
        const inputs = described(specsNow());
        return wanted().every(([id, value]) => {
          const found = inputs.find((i) => i.id === id);
          // The plain configuration gives each value as text, a checkbox's as 'true' or 'false', and
          // leaves out an input at its default.
          const held = Object.hasOwn(set, id) ? set[id] : undefined;
          return found
            ? found.same(found.type === 'checkbox' && typeof held === 'string' ? held === 'true' : ((held as Given | undefined) ?? found.fallback), value)
            : false;
        });
      };
      // Each value is checked now, before anything is sent, against the input and the options the
      // step's earlier changes add to it. Onshape makes an option's id when it adds it, so a new one
      // is named by its name. An input the step adds is checked against the spec it is added with.
      for (const [id, value] of asked) {
        const planned = notLists.get(id);
        if (planned) {
          described([planned])[0]!.set(value);
          continue;
        }
        // An input an earlier part of the step added is there now, with its own kind.
        const found = described(specsNow()).find((i) => i.id === id);
        if (found ? found.type === 'list' : known.get(id)?.kind === 'input') optionOf(id, String(value), plannedOptions.get(id));
        else found?.set(value);
      }
      return [
        {
          showsFirst: true,
          async start() {
            await workOut(elementId, specsNow(), Object.fromEntries(asked));
            if (shown()) return null;
            const message = make('ui.configuration.GBTUiChangeCurrentConfiguration', {
              elementId,
              usage: 0,
              messageId: `cadflow${Date.now()}${Math.floor(Math.random() * 1e6)}`,
            });
            for (const [id, value] of wanted()) {
              const current = call(service, 'getCurrentConfigurationParameter', id) as { buildGbtParameterWithValue(value: string): Msg } | null;
              if (!current) throw gone(id);
              // Onshape's panel sets each kind from its text: a checkbox from 'true' or 'false'.
              (message.parameterIdToValue as Record<string, Msg>)[id] = current.buildGbtParameterWithValue(String(value));
            }
            message.editDescription = label('Change current configuration');
            return sends(message);
          },
          landed: shown,
        },
      ];
    };
    // A Variable Studio of this document whose variables the Part Studio uses, as its variable
    // table's Insert Variable Studio adds it: it shows as a table of its own, by the studio's name.
    // An input of this Part Studio passed through to the input of the same name in the Part Studio a
    // feature's reference points at, as Onshape's Input propagation dialog does. Onshape matches the
    // two, and says why when it cannot.
    const passing = (inputId: string, featureId: string): Prepared => {
      const references = () => ((node(featureId).get('featureMsg') as Msg).parameters as Msg[]).filter((p) => Array.isArray(p.configuration));
      // A list or a checkbox passed through names the input; Onshape passes a quantity or text
      // through as an expression of it.
      const passed = () =>
        references().some((p) =>
          (p.configuration as Msg[]).some(
            (c) => c.configurationParameterId === inputId || (c.getMessageName() === 'bsedit.GBTMParameterQuantity' && c.expression === `#${inputId}`),
          ),
        );
      type Match = { status?: unknown; referenceConfigurationParameterId?: unknown; toolTipMessages?: unknown };
      type Reference = { configurableNodeId?: unknown; referenceParameterNodeId?: unknown; parameterIdToConfiguration?: Map<string, Match> };
      return {
        async start() {
          const input = inputNow(inputId);
          if (!input) throw fail('rejected', `${inputId} is no longer a configuration input of this Part Studio.`);
          if (references().length === 0)
            throw fail('rejected', `${nameOf(featureId)} has no Part Studio reference to pass ${input.getDisplayName()} through to.`);
          if (passed()) return null;
          const answer = (await send(make('ui.configuration.GBTUiGetConfigurationInputReferences', { elementId }))) as { references?: Reference[] } | null;
          const nodeId = node(featureId).get('nodeId');
          const found = (answer?.references ?? [])
            .filter((r) => r.configurableNodeId === nodeId)
            .map((r) => ({ reference: r, match: r.parameterIdToConfiguration?.get(inputId) }));
          const matched = found.filter(({ match }) => match?.status === 1 && typeof match.referenceConfigurationParameterId === 'string');
          if (matched.length === 0) {
            const why = found.flatMap(({ match }) => (Array.isArray(match?.toolTipMessages) ? match.toolTipMessages.map(String) : []));
            const none = found.some(({ match }) => match) ? 'Onshape gives no reason.' : 'the Part Studio it points at has no input of that name.';
            throw fail('rejected', `Onshape cannot pass ${input.getDisplayName()} through to ${nameOf(featureId)}: ${why.join(' ') || none}`);
          }
          const message = make('ui.configuration.GBTUiConfigurePassThroughParameters', {
            elementId,
            passThroughParametersToConfigure: matched.map(({ reference, match }) =>
              make('ui.configuration.GBTUiConfigurePassThroughParameter', {
                configurationParameterId: inputId,
                referenceParameterNodeId: reference.referenceParameterNodeId,
                referenceConfigurationParameterId: match!.referenceConfigurationParameterId,
              }),
            ),
          });
          message.editDescription = label('Configure multiple parameters');
          return {
            // Onshape names the undo entry in its own words.
            description: 'Input propagation: configured multiple feature parameters',
            async send() {
              const done = (await send(message)) as { parametersConfigured?: unknown } | null;
              if (!Array.isArray(done?.parametersConfigured) || done.parametersConfigured.length === 0)
                throw fail('rejected', `Onshape passed nothing through to ${nameOf(featureId)}: its reference may have changed.`);
            },
          };
        },
        landed: passed,
        // The next change reads the reference's inputs in the feature list.
        showsFirst: true,
      };
    };
    const usingStudio = (given: string): Prepared => {
      use('variableStudios');
      const studiosNow = () => (call(documentModel(), 'getElements') as Node[]).filter((tab) => tab.get('elementType') === 8);
      const id = oneNamed(
        given,
        studiosNow().map((tab) => ({ id: String(tab.get('elementId')), name: String(tab.get('name')) })),
        ['Variable Studio', 'Variable Studios'],
        'This document',
      );
      const studio = studiosNow().find((tab) => tab.get('elementId') === id)!;
      // The Part Studio's tables name a studio only by its name, so it must be the only one with it,
      // checked again after the tables are read.
      const alone = () => {
        const twins = studiosNow().filter((tab) => tab.get('name') === studio.get('name')).length;
        if (twins > 1)
          throw new RangeError(`This document has ${twins} Variable Studios named ${String(studio.get('name'))}: rename one so cadflow can tell them apart.`);
      };
      alone();
      const name = () => String(studio.get('name'));
      // The Part Studio's own table is titled with its own name, which a studio's name may match.
      const used = async (fresh = false) => (await variableTables(elementId, fresh)).some((t) => t.tableId !== 'localVariableTable' && t.title === name());
      return {
        async start() {
          const already = await used(true);
          alone();
          if (already) return null;
          const version = (studio.get('microversionId') as { theId?: unknown } | undefined)?.theId;
          if (typeof version !== 'string') throw shapeless();
          const message = make('partstudio.GBTUiVariableTableVariableStudioReference', {
            elementId,
            referenceId: randomId(15),
            namespace: `e${String(studio.get('elementId'))}::m${version}`,
            configuration: [],
            entireVariableStudio: true,
            variableNames: [],
            partNumber: '',
            revision: '',
          });
          message.editDescription = label(`Insert ${name()}`);
          return {
            description: String(message.editDescription),
            async send() {
              const answer = (await send(message)) as { message?: unknown; allEditsFailed?: unknown } | null;
              if (answer?.allEditsFailed === true || (typeof answer?.message === 'string' && answer.message))
                throw fail('rejected', `Onshape refused it: ${String(answer?.message || 'the Variable Studio was not added')}`);
            },
          };
        },
        landed: () => used(),
        // The next change and step read the Part Studio's variable tables.
        showsFirst: true,
      };
    };
    // Onshape's own delete of a feature.
    const deleting = (featureId: string): Prepared => {
      return {
        start: () => ({
          description: label(`Delete  : ${nameOf(featureId)}`),
          async send() {
            const deletion = make('diff.GBTTreeEditDeletion');
            (deletion.node as Msg).nodeId = node(featureId).get('nodeId');
            await send(
              make('ui.GBTUiDeleteFeature', {
                elementId,
                featureDeletion: make('diff.GBTTreeEditList', { edits: [deletion] }),
                editDescription: this.description,
              }),
            );
          },
        }),
        landed: () => nodeOf(featureId) === undefined,
      };
    };

    // The Variable features as the step leaves them change by change, by feature id: those in the
    // feature list when the step is planned, and those the step's own changes add.
    const variables = new Set<string>();
    // Onshape's own Variable feature: a custom feature can have the same type.
    for (const n of features()) if (n.get('featureType') === 'assignVariable' && !n.get('namespace')) variables.add(String(n.get('featureId')));

    // A part's name, material and color, each the message Onshape's own part list or dialog sends,
    // so each is one entry in its undo list.
    // Each part as it was before the step first changed it.
    const partsBefore = kept.parts;
    const partChanges = (change: Extract<PlannedChange, { part: string }>): Prepared[] => {
      const partList = use('partProperties');
      const id = partId(change.part);
      const prepared: Prepared[] = [];
      // One part's property call, as Onshape's dialogs build it.
      const batch = (what: string, set: (property: Msg) => void) => {
        const property = make('ui.GBTUiPartProperty', { elementId, isHidden: part(id).isHidden, visibility: part(id).visibility });
        (property.partQuery as Msg).transientId = [id];
        set(property);
        const message = make('ui.GBTUiBatchPartPropertyChange', { elementId, partPropertyCalls: [property] });
        message.editDescription = label(message.constructEditMessage(what, part(id).name));
        return sends(message);
      };
      // A change reads the part to see whether it is already as asked, so each counts only once the part
      // list shows it, and the change after it reads the part as it is. Taken back, it counts as undone
      // once the part list shows the part as it was before the step's first change to it.
      const state = () => {
        const p = part(id);
        return JSON.stringify([p.name, materialKey(p.material), Array.from(p.appearance?.color ?? []), p.appearance?.opacity]);
      };
      const strictly = (landed: () => boolean, start: () => Started | null): Prepared => ({
        start() {
          if (!partsBefore.has(id)) partsBefore.set(id, atStart.parts.has(id) ? state() : 'gone');
          return start();
        },
        landed,
        strict: true,
        restored: () => (partNamed(id) ? state() : 'gone') === partsBefore.get(id),
      });
      if (change.name !== undefined) {
        const named = () => part(id).name === change.name;
        prepared.push(
          strictly(named, () => {
            if (named()) return null;
            const p = part(id);
            const message = call(partList, 'createRenameMessage', { newName: change.name, isHidden: p.isHidden, nodeId: id, visibility: p.visibility }) as Msg;
            message.editDescription = label(String(message.editDescription));
            return sends(message);
          }),
        );
      }
      if (change.material) {
        const given = change.material;
        let wanted: Msg;
        // A copy is of the material the other part has when the change is sent. A change the step made
        // to that part before counted only once the part list showed it, so this reads it as it is.
        let copy = () => wanted;
        const build = (rest: unknown) => (call(use('materialBuilder'), 'convertRESTMaterialToSocketMaterial', rest) as { material: Msg }).material;
        if ('custom' in given) {
          // As the material dialog's Custom tab makes one: no library, and a density in kg/m^3.
          wanted = build({
            id: 'CustomMaterial',
            displayName: given.custom.name,
            libraryName: '',
            libraryReference: null,
            properties: [{ name: 'DENS', value: String(given.custom.density), units: 'kg/m^3', displayName: 'Density' }],
          });
        } else if ('library' in given) {
          wanted = build(materials.get(change));
        } else {
          const from = partId(given.from);
          copy = () => {
            const held = part(from);
            if (!held.material?.id) throw fail('rejected', `${held.name} has no material to copy.`);
            return held.material.clone();
          };
        }
        const assigned = () => wanted !== undefined && materialKey(part(id).material) === materialKey(wanted);
        prepared.push(
          strictly(assigned, () => {
            wanted = copy();
            return assigned() ? null : batch('Assign material', (property) => (property.material = wanted));
          }),
        );
      }
      if (change.color || change.opacity !== undefined) {
        // What is not asked for stays as it is: the part's own color, or the one Onshape draws it in.
        const now = () => {
          const p = part(id);
          const own = Array.from(p.appearance?.color ?? []);
          const drawn = own.length === 3 ? own : Array.from((call(p, 'getFilledInAppearance') as { color: Uint8Array }).color);
          return { color: drawn, opacity: own.length === 3 ? p.appearance.opacity : 255 };
        };
        const wanted = () => ({ color: change.color ?? now().color, opacity: change.opacity ?? now().opacity });
        const shows = () => {
          const p = part(id);
          return JSON.stringify([Array.from(p.appearance?.color ?? []), p.appearance?.opacity]) === JSON.stringify([wanted().color, wanted().opacity]);
        };
        prepared.push(
          strictly(shows, () => {
            if (shows()) return null;
            const { color, opacity } = wanted();
            return batch('Change part appearance', (property) => Object.assign(property.appearance as object, { color: new Uint8Array(color), opacity }));
          }),
        );
      }
      return prepared;
    };

    // A feature made as Onshape's toolbar makes one, added at the end of the feature list. The
    // parameters `given` are set in it as its dialog sets them, so Onshape's editing logic picks only
    // the rest, such as an extrude's Add or New. A new sketch's tools draw into it after them, as they
    // do while the person has it open.
    const adding = (feature: Msg, type: string, name: string | undefined, ref: string | undefined, tools: SketchTool[] = [], given: Msg[] = []): Prepared[] => {
      const featureId = String(feature.featureId);
      // Onshape's own Variable feature: a custom feature can have the same type.
      const variable = type === 'assignVariable' && !feature.namespace;
      const made = { featureId, type, namespace: String(feature.namespace ?? '') };
      known.set(featureId, made);
      if (variable) variables.add(featureId);
      if (ref) known.set(ref, made);
      const adding: Prepared = {
        start: () => ({
          description: label(`Insert feature : ${String(feature.name)}`),
          async send(still) {
            const insertion = make('diff.GBTTreeEditInsertion');
            call(element(), 'locationBeforeNode', insertion.location, call(element(), 'getRollbackBarNodeId'));
            insertion.newNode = feature;
            const add = make('ui.GBTUiAddFeatureCall', { elementId, rollbackState: 1, newFeature: make('diff.GBTTreeEditList', { edits: [insertion] }) });
            add.editDescription = add.constructEditMessage('Insert feature', '');
            await send(add);
            try {
              // The feature is set, drawn and committed in this tab, as the step is: one that left the screen is not.
              if (given.length > 0) {
                still(true);
                const edits = given.map((newNode) => {
                  const edit = make('diff.GBTTreeEditChange', { newNode });
                  (edit.oldNode as Msg).nodeId = newNode.nodeId;
                  return edit;
                });
                await send(
                  make('ui.GBTUiSpecifyFeature', {
                    elementId,
                    featureNodeId: feature.nodeId,
                    featureChange: make('diff.GBTTreeEditList', { edits }),
                    editDescription: this.description,
                  }),
                );
              }
              for (const { message, what, check } of tools) {
                still(true);
                const answer = await send(message);
                const error = (answer as { sketchError?: { statusType?: unknown; statusMsg?: unknown } } | null)?.sketchError;
                if (typeof error?.statusType === 'number' && error.statusType >= 3)
                  throw fail('rejected', `Onshape refused the ${what}: ${String(error.statusMsg)}`);
                check?.(answer);
              }
              still(true);
              await send(make('ui.GBTUiCommit', { elementId, featureNodeId: feature.nodeId, editDescription: this.description }));
            } catch (error) {
              // Without its commit the feature's edit stays open on the server: close it.
              await send(make('ui.GBTUiCancel', { elementId, featureNodeId: feature.nodeId })).catch(() => {});
              throw error;
            }
          },
        }),
        landed: () => nodeOf(featureId) !== undefined,
        ...(variable ? { variableOf: featureId } : {}),
      };
      // Onshape numbers the name a new feature brings, so a name of the package's own is a rename.
      return name ? [adding, renaming(featureId, name)] : [adding];
    };

    const planned = plan.flatMap((change): Prepared | Prepared[] => {
      if ('add' in change || 'sketch' in change) {
        const { type, from, name, ref } =
          'add' in change ? change.add : { type: 'newSketch', from: undefined, name: change.sketch.name, ref: change.sketch.ref };
        const spec = specFor(type, from === undefined ? '' : namespaceOf(type, from));
        // Onshape's own default feature of that type, with its own new id, as its toolbar makes one.
        const feature = call(flc, 'createBelScriptFeature', spec) as Msg;
        if ('add' in change) {
          // The package's values, on copies: the feature goes in at Onshape's defaults.
          const parameters = (feature.parameters as Msg[]).map((p) => Object.assign(p.clone(), { nodeId: p.nodeId }));
          fillAll(parameters, type, spec, change.add.parameters);
          return adding(
            feature,
            type,
            name,
            ref,
            [],
            parameters.filter((p) => Object.hasOwn(change.add.parameters, String(p.parameterId))),
          );
        }
        return adding(feature, type, name, ref, sketch(feature, change.sketch, geometry, elementId));
      }
      if ('insert' in change) {
        // As the Part Studio's Insert dialog inserts a part: a Derived feature that takes it from
        // where Onshape offers it, in the configuration it was offered in.
        const found = inserts.get(change)!;
        const feature = call(flc, 'createBelScriptFeature', specFor('importDerived')) as Msg;
        const from = (feature.parameters as Msg[]).find((p) => p.parameterId === 'partStudio');
        if (!from) throw fail('rejected', "Onshape's Derived feature has changed, and cadflow cannot fill it in.");
        const take = ({ offer, configuration }: Insertable) => {
          const namespace = String(call(offer, 'getImplicitImportNamespace'));
          from.namespace = namespace;
          // A list's option names the list it is from and where, as the dialog's do; a list with no name
          // is named as Onshape names a list input's own: its id and _conf.
          from.configuration = configuration.map((given) => {
            if (given.getMessageName() !== 'bsedit.GBTMParameterEnum') return given;
            const { parameterId, value, enumName } = given;
            return make('bsedit.GBTMParameterEnum', { parameterId, value, enumName: enumName || `${String(parameterId)}_conf`, namespace });
          });
          (from.partQuery as Msg).queries = [call(offer, 'buildMatchingQuery')];
        };
        if (typeof found !== 'function') take(found);
        const [add, ...rest] = adding(feature, 'importDerived', change.insert.name, change.insert.ref);
        if (typeof found !== 'function') return [add!, ...rest];
        return [
          {
            ...add!,
            async start() {
              take(await found());
              return add!.start();
            },
          },
          ...rest,
        ];
      }
      if ('edit' in change) {
        const { featureId, type } = target(change.edit);
        const edited = editing(featureId, type, change.parameters);
        const check = checks.get(change);
        if (check)
          return {
            ...edited,
            async start() {
              await check();
              return edited.start();
            },
          };
        if (!variables.has(featureId)) return edited;
        // Shown once it holds what was asked, or once what it sets has changed, however Onshape
        // writes it.
        const asked = () =>
          JSON.stringify(
            ((node(featureId).get('featureMsg') as Msg).parameters as Msg[]).filter((p) => Object.hasOwn(change.parameters, String(p.parameterId))).map(holds),
          );
        let was = '';
        return {
          ...edited,
          start() {
            was = asked();
            return edited.start();
          },
          landed: () => (edited.landed() as boolean) || asked() !== was,
          variableOf: featureId,
        };
      }
      if ('rename' in change && isFolder(change.rename)) {
        const id = folder(change.rename);
        const named = () => layout().names.get(id()) === change.name;
        return {
          start() {
            if (named()) return null;
            // As Onshape's feature list renames a folder: its name field, by the folder's kind.
            const message = call(flc, 'createRenameMessage', {
              elementId,
              featureId: id(),
              nodeId: id(),
              newName: change.name,
              isDefaultFeature: false,
              folderType: 2,
            }) as Msg;
            message.editDescription = label(String(message.editDescription));
            return sends(message);
          },
          landed: named,
        };
      }
      if ('rename' in change) return [renaming(target(change.rename).featureId, change.name)];
      if ('move' in change && 'into' in change) {
        use('featureFolders');
        const { featureId } = target(change.move);
        const into = folder(change.into);
        // In the folder and last in it: just before its end node.
        const there = () => {
          const { inside, ends, order } = layout();
          const at = String(node(featureId).get('nodeId'));
          return inside.get(at) === into() && order[order.indexOf(at) + 1] === ends.get(into());
        };
        return {
          start() {
            if (there()) return null;
            const end = layout().ends.get(into());
            if (!end) throw fail('rejected', `${change.into} is no longer a folder in the feature list.`);
            return {
              description: label(`Move : ${nameOf(featureId)}`),
              async send() {
                // Last in the folder: just before its end node, as a drop into a folder is.
                const move = make('diff.GBTTreeEditMove');
                (move.source as Msg).nodeId = node(featureId).get('nodeId');
                call(move.destination, 'beforeNode', end);
                await send(make('ui.GBTUiReorderFeatures', { elementId, featureReorder: move, editDescription: this.description }));
              },
            };
          },
          landed: there,
          ...(variables.has(featureId) ? { variableOf: featureId } : {}),
        };
      }
      if ('move' in change) {
        const { featureId } = target(change.move);
        if (change.after !== null && !isFolder(change.after) && target(change.after).featureId === featureId)
          throw new RangeError(`${change.move} cannot move after itself.`);
        const anchored = change.after === null ? null : locate(change.after);
        const afterFolder = change.after !== null && isFolder(change.after);
        // After a folder is after all it holds.
        const anchor = () => {
          if (anchored === null) return null;
          const id = anchored();
          return afterFolder ? (layout().ends.get(id) ?? id) : id;
        };
        const moved = () => {
          const order = layout().order;
          const at = order.indexOf(String(nodeOf(featureId)?.get('nodeId')));
          const after = anchor();
          // A feature or anchor an earlier change took out cannot be moved, or moved after.
          if (at === -1 || (after !== null && !order.includes(after)))
            throw fail('rejected', `${at === -1 ? featureId : change.after} is no longer in the feature list.`);
          return at === (after === null ? 0 : order.indexOf(after) + 1);
        };
        return {
          start: () =>
            moved()
              ? null
              : {
                  description: label(`Move : ${nameOf(featureId)}`),
                  async send() {
                    const move = make('diff.GBTTreeEditMove');
                    (move.source as Msg).nodeId = node(featureId).get('nodeId');
                    const after = anchor();
                    if (after === null) call(move.destination, 'beforeNode', layout().order[0]);
                    else call(move.destination, 'afterNode', after);
                    await send(make('ui.GBTUiReorderFeatures', { elementId, featureReorder: move, editDescription: this.description }));
                  },
                },
          landed: moved,
          ...(variables.has(featureId) ? { variableOf: featureId } : {}),
        };
      }
      if ('part' in change) return partChanges(change);
      if ('folder' in change) {
        use('featureFolders');
        const { name, holds: held, ref } = change.folder;
        // Checked now; what it holds is found again when it is sent, after the changes before it.
        const located = held.map(locate);
        const made = { featureId: '', type: '', kind: 'folder' as const };
        if (ref) known.set(ref, made);
        const members = () => located.map((at) => at());
        return {
          start() {
            const { inside, ends, order } = layout();
            const gone = held.find((_, i) => !order.includes(members()[i]!));
            if (gone !== undefined) throw fail('rejected', `${gone} is no longer in the feature list.`);
            // A folder holds a run of the feature list, and a folder in it holds all of its own.
            const covered = new Set<number>();
            for (const id of members()) {
              const from = order.indexOf(id);
              const to = order.indexOf(ends.get(id) ?? id);
              for (let i = from; i <= to; i++) covered.add(i);
            }
            const [first, last] = [Math.min(...covered), Math.max(...covered)];
            if (covered.size !== last - first + 1)
              throw new RangeError(
                `The features in folder ${name} must sit together in the feature list, with nothing between them. Move them together first.`,
              );
            const parent = inside.get(order[first]!);
            if (members().some((id) => inside.get(id) !== parent)) throw new RangeError(`What folder ${name} holds must all be in the same folder now.`);
            const message = make('partstudiofolders.GBTUiCreateFolder', { elementId, folderName: name });
            message.editDescription = label(message.constructEditMessage('Create folder', name));
            call(message.begin, 'beforeNode', order[first]);
            call(message.end, 'afterNode', order[last]);
            return {
              description: String(message.editDescription),
              async send() {
                const answer = (await send(message)) as { startFolderNodeId?: unknown } | null;
                if (typeof answer?.startFolderNodeId !== 'string' || !answer.startFolderNodeId) throw fail('rejected', 'Onshape answered, but made no folder.');
                made.featureId = answer.startFolderNodeId;
              },
            };
          },
          landed: () => made.featureId !== '' && members().every((id) => layout().inside.get(id) === made.featureId),
        };
      }
      if ('unpack' in change) {
        use('featureFolders');
        const id = folder(change.unpack);
        return {
          start() {
            const name = layout().names.get(id());
            if (name === undefined) throw fail('rejected', `${change.unpack} is no longer a folder in the feature list.`);
            const message = make('partstudiofolders.GBTUiDeleteFolder', { elementId, keepContents: true });
            (message.folderNode as Msg).nodeId = id();
            message.editDescription = label(message.constructEditMessage('Unpack folder', name));
            return sends(message);
          },
          landed: () => !layout().names.has(id()),
        };
      }
      if ('suppress' in change) {
        const { featureId } = target(change.suppress);
        const is = () => node(featureId).get('suppressed') === change.suppressed;
        return {
          start: () =>
            is()
              ? null
              : {
                  description: label(`${change.suppressed ? 'Suppress' : 'Unsuppress'} : ${nameOf(featureId)}`),
                  async send() {
                    await send(
                      make('ui.GBTUiFeatureSuppressionStatus', {
                        elementId,
                        nodeIds: [node(featureId).get('nodeId')],
                        suppress: change.suppressed,
                        editDescription: this.description,
                      }),
                    );
                  },
                },
          landed: is,
          ...(variables.has(featureId) ? { variableOf: featureId } : {}),
        };
      }
      if ('addInput' in change || 'addOption' in change || 'renameInput' in change || 'deleteInput' in change || 'configuration' in change)
        return configuring(change);
      if ('useVariableStudio' in change) return [usingStudio(change.useVariableStudio)];
      if ('passThrough' in change) return [passing(input(change.passThrough), target(change.to).featureId)];
      const featureId = target(change.delete).featureId;
      const deleted = deleting(featureId);
      return variables.delete(featureId) ? { ...deleted, variableOf: featureId } : deleted;
    });
    // A step plans from the feature list and checks a variable's own failure there, so a change to
    // a Variable feature counts only once the feature list shows it, and a refused one counts as
    // taken back once the feature list shows the feature as it was before the step, as it is now,
    // once no call waits and before anything is sent.
    const before = kept.variables;
    const looksNow = (featureId: string) => {
      const found = nodeOf(featureId);
      if (!found) return 'gone';
      const at = features()
        .map((n) => n.get('featureId'))
        .indexOf(featureId);
      return JSON.stringify([at, found.get('suppressed'), ((found.get('featureMsg') as Msg).parameters as Msg[]).map(holds)]);
    };
    // Each Variable feature as the step found it, before its first part moved any of them.
    if (first)
      for (const n of features()) if (n.get('featureType') === 'assignVariable') before.set(String(n.get('featureId')), looksNow(String(n.get('featureId'))));
    for (const { variableOf } of planned)
      if (variableOf !== undefined && !before.has(variableOf)) before.set(variableOf, atStart.features.has(variableOf) ? looksNow(variableOf) : 'gone');
    return planned.map((pending) => {
      const featureId = pending.variableOf;
      if (featureId === undefined) return pending;
      return {
        ...pending,
        strict: true,
        onFeatureList: true,
        restored: () => looksNow(featureId) === before.get(featureId),
      };
    });
  }

  // Fills a new sketch: its plane, its entities, and its constraints and dimensions. Answers what
  // Onshape's own sketch tools draw into it once it is open, each with what it is for an error.
  function sketch(
    feature: Msg,
    planned: Extract<PlannedChange, { sketch: unknown }>['sketch'],
    geometry: (given: unknown[]) => Msg[],
    elementId: string,
  ): SketchTool[] {
    const plane = (feature.parameters as Msg[]).find((p) => p.parameterId === 'sketchPlane');
    if (!plane) throw shapeless();
    plane.queries = geometry([planned.plane]);
    feature.entities = planned.entities.map((e) => {
      if ('line' in e) {
        return make('bsedit.GBTMSketchCurveSegment', {
          entityId: e.line,
          startPointId: `${e.line}.start`,
          endPointId: `${e.line}.end`,
          startParam: 0,
          endParam: e.length,
          isConstruction: e.construction,
          geometry: make('bsedit.GBTCurveGeometryLine', { pntX: e.x, pntY: e.y, dirX: e.dx, dirY: e.dy }),
        });
      }
      if ('arc' in e) {
        return make('bsedit.GBTMSketchCurveSegment', {
          entityId: e.arc,
          startPointId: `${e.arc}.start`,
          endPointId: `${e.arc}.end`,
          centerId: `${e.arc}.center`,
          startParam: 0,
          endParam: e.sweep,
          isConstruction: e.construction,
          geometry: make('bsedit.GBTCurveGeometryCircle', { radius: e.radius, xCenter: e.x, yCenter: e.y, xDir: e.dirX, yDir: e.dirY, clockwise: e.clockwise }),
        });
      }
      if ('point' in e) return make('bsedit.GBTMSketchPoint', { entityId: e.point, x: e.x, y: e.y, isConstruction: e.construction, isUserPoint: true });
      if ('ellipse' in e) {
        return make('bsedit.GBTMSketchCurve', {
          entityId: e.ellipse,
          centerId: `${e.ellipse}.center`,
          isConstruction: e.construction,
          geometry: make('bsedit.GBTCurveGeometryEllipse', {
            radius: e.radius,
            minorRadius: e.minorRadius,
            xCenter: e.x,
            yCenter: e.y,
            xDir: e.dirX,
            yDir: e.dirY,
            clockwise: false,
          }),
        });
      }
      return make('bsedit.GBTMSketchCurve', {
        entityId: e.circle,
        centerId: `${e.circle}.center`,
        isConstruction: e.construction,
        geometry: make('bsedit.GBTCurveGeometryCircle', { radius: e.radius, xCenter: e.x, yCenter: e.y, xDir: 1, yDir: 0, clockwise: false }),
      });
    });
    const tools = planned.tools.map((t): SketchTool => {
      if ('spline' in t) {
        // The slopes at the ends, worked out from Onshape's fit as its spline tool works them out.
        const fitted = (use('splineFit') as SplineFit)(t.spline, { closed: t.closed });
        const { degree: r, knots, cpts } = fitted;
        const o = cpts?.length ?? 0;
        if (typeof r !== 'number' || !Array.isArray(knots) || o < 2) throw shapeless();
        const [a, l] = [knots[r + 1]! - knots[1]!, knots[o + r - 1]! - knots[o - 1]!];
        const slope = (to: number, from: number, by: number, axis: number) => (r * (cpts[to]![axis]! - cpts[from]![axis]!)) / by;
        return {
          what: 'spline',
          message: make('ui.sketch.GBTUiSketchAddSplineCall', {
            elementId,
            isClosed: t.closed,
            x: t.spline.map((p) => p[0]),
            y: t.spline.map((p) => p[1]),
            inferenceId: t.spline.map(() => ''),
            isConstruction: t.construction,
            startDerivativeX: slope(1, 0, a, 0),
            startDerivativeY: slope(1, 0, a, 1),
            endDerivativeX: slope(o - 1, o - 2, l, 0),
            endDerivativeY: slope(o - 1, o - 2, l, 1),
          }),
        };
      }
      if ('slot' in t) {
        // Its width dimension sits beside the start of its path, as a click there would put it.
        const path = planned.entities.find(
          (e): e is Extract<typeof e, { line: string } | { arc: string }> => ('line' in e && e.line === t.slot) || ('arc' in e && e.arc === t.slot),
        )!;
        const [x, y] =
          'line' in path
            ? [path.x - path.dy * t.width, path.y + path.dx * t.width]
            : [path.x + (path.radius + t.width) * path.dirX, path.y + (path.radius + t.width) * path.dirY];
        const slots = [make('ui.sketch.GBTUiSketchSlotData', { curveId: t.slot, deterministicId: '' })];
        return {
          what: `slot around ${t.slot}`,
          message: make('ui.sketch.GBTUiSketchSlotCurvesCall', { elementId, slots, diameter: t.width, isConstruction: t.construction, labelX: x, labelY: y }),
        };
      }
      // The tool's box sets where the text starts and how tall it is; its letters set its width. The
      // message's expression is for text an expression gives, and Onshape takes it over the text
      // unless it is left out, as the tool's dialog leaves it.
      return {
        what: `text ${JSON.stringify(t.text)}`,
        message: make('ui.sketch.GBTUiSketchAddTextRectangleCall', {
          elementId,
          firstX: t.at[0],
          firstY: t.at[1],
          oppositeX: t.at[0] + t.height,
          oppositeY: t.at[1] + t.height,
          isConstruction: t.construction,
          fontName: t.font,
          text: t.text,
          expression: undefined,
          mirrorHorizontal: false,
          mirrorVertical: false,
        }),
      };
    });
    const text = (parameterId: string, value: string) => make('bsedit.GBTMParameterString', { parameterId, value });
    feature.constraints = planned.constraints.map((c) =>
      make('bsedit.GBTMSketchConstraint', {
        entityId: c.id,
        constraintType: constraintNumbers[c.type],
        parameters: [
          text('localFirst', c.first),
          ...(c.second === undefined ? [] : [text('localSecond', c.second)]),
          ...(c.direction === undefined
            ? []
            : [make('bsedit.GBTMParameterEnum', { parameterId: 'direction', enumName: 'DimensionDirection', value: c.direction })]),
          ...(c.value === undefined ? [] : [make('bsedit.GBTMParameterQuantity', { parameterId: 'length', expression: c.value })]),
        ],
      }),
    );
    // Onshape draws text in a font it does not have in another one, so a font is checked first
    // against the ones its text dialog offers, which it lists only for an open sketch.
    const fonts = [...new Set(planned.tools.flatMap((t) => ('text' in t ? [t.font] : [])))];
    // Without text the list is not asked for, so a release without it turns off only text.
    if (fonts.length === 0) return tools;
    const offered: SketchTool = {
      what: 'list of fonts',
      message: make('ui.sketch.GBTUiGetSketchFontsCall', { elementId }),
      check(answer) {
        const names = (answer as { fontNames?: unknown } | null)?.fontNames;
        if (!Array.isArray(names)) throw shapeless();
        const missing = names.length > 0 && fonts.find((font) => !names.includes(font));
        if (missing) throw fail('invalid-args', `Onshape has no font ${missing}. Its fonts are ${(names as string[]).toSorted().join(', ')}.`);
      },
    };
    return [offered, ...tools];
  }
  type SketchTool = { message: Msg; what: string; check?: (answer: unknown) => void };

  // The Assembly on screen: its tree, by path, and Onshape's own ways to name and delete what is in it.
  type TreeNode = {
    [key: string]: unknown;
    name_?: unknown;
    nodeId?: unknown;
    hasRegenError?: unknown;
    regenErrorMsg?: unknown;
    suppressed?: unknown;
    featureType?: unknown;
  };
  const assembly = () => {
    const found = active();
    const tree = (found.definition as { assemblyTree?: { pathToNodes?: unknown } } | undefined)?.assemblyTree?.pathToNodes;
    if (!has(found, 'getNodeModelFromNodeId', 'createDeleteNodesMessage') || !(tree instanceof Map)) throw new Missing('The Assembly was not found.');
    return { element: found, tree: tree as Map<string, Msg> };
  };
  // An instance at the top of the Assembly sits in its tree by its own id, and one in a folder by
  // the folder's path, a dot and its id; a folder the same way. A mate or mate connector sits by
  // `mateList.` and its feature id. The other top entries are Onshape's own lists.
  const onshapeLists = new Set(['', 'Origin', 'itemList', 'loadList', 'mateList']);
  const kindIn = (tree: Map<string, Msg>, path: string) => tree.get(path)?.getMessageName().replace('assembly.tree.GBTAssemblyTree', '');
  const pathOf = (id: string): string | undefined => {
    const { tree } = assembly();
    for (const path of tree.keys()) {
      if (path !== id && !path.endsWith(`.${id}`)) continue;
      const steps = path.split('.');
      if (onshapeLists.has(steps[0]!)) continue;
      if (steps.slice(0, -1).every((_, i) => kindIn(tree, steps.slice(0, i + 1).join('.')) === 'Folder')) return path;
    }
    return undefined;
  };
  const kindOf = (id: string) => {
    const path = pathOf(id);
    return path === undefined ? undefined : kindIn(assembly().tree, path);
  };
  const isInstance = (id: string) => kindOf(id) === 'Instance';
  const isTreeFolder = (id: string) => kindOf(id) === 'Folder';
  // The folder an instance or folder is in, or null at the top.
  const parentOf = (id: string) => {
    const path = pathOf(id);
    return path === undefined ? undefined : (path.split('.').at(-2) ?? null);
  };
  // A mate, mate connector, relation or folder of the mate list sits under `mateList.`, by the path
  // of the folders it is in, a dot and its id. A mate's own hidden connectors sit under the mate.
  const matePathOf = (id: string): string | undefined => {
    const { tree } = assembly();
    if (tree.has(`mateList.${id}`)) return `mateList.${id}`;
    for (const path of tree.keys()) {
      if (!path.startsWith('mateList.') || !path.endsWith(`.${id}`)) continue;
      const steps = path.split('.');
      if (steps.slice(1, -1).every((_, i) => kindIn(tree, steps.slice(0, i + 2).join('.')) === 'Folder')) return path;
    }
    return undefined;
  };
  const isMateFolder = (id: string) => {
    const path = matePathOf(id);
    return path !== undefined && kindIn(assembly().tree, path) === 'Folder';
  };
  // The mate list's folder something is in, or null at the top.
  const mateParentOf = (id: string) => {
    const above = matePathOf(id)?.split('.').at(-2);
    return above === undefined ? undefined : above === 'mateList' ? null : above;
  };
  // What the mate list holds, at the top and in its folders, by path and kind: not a mate's hidden connectors.
  const mateListItems = () => {
    const { tree } = assembly();
    return [...tree.keys()]
      .filter(
        (path) =>
          path.startsWith('mateList.') &&
          path
            .split('.')
            .slice(1, -1)
            .every((_, i, steps) => kindIn(tree, ['mateList', ...steps.slice(0, i + 1)].join('.')) === 'Folder'),
      )
      .map((path) => ({ id: path.split('.').at(-1)!, kind: kindIn(tree, path) }));
  };
  const mateFolders = () =>
    mateListItems()
      .filter((item) => item.kind === 'Folder')
      .map((item) => item.id);
  const featureNode = (featureId: string) =>
    matePathOf(featureId) !== undefined && !isMateFolder(featureId)
      ? ((call(assembly().element, 'getNodeModelFromFeatureId', featureId) as TreeNode | null) ?? undefined)
      : undefined;
  const occurrence = (id: string) =>
    (use('assemblyView') as { occurrences: Record<string, { occurrenceData?: { transform: Record<string, number>; isFixed: boolean; isHidden: boolean } }> })
      .occurrences[id]?.occurrenceData;
  // A pattern, mirror or replicate sits at the top of the tree by its own id, with what it makes under it.
  const isParametric = (id: string) => kindIn(assembly().tree, id) === 'ParametricInstance';
  // Only this Assembly's own mates and patterns: one that fails inside an inserted Assembly, which the
  // tree lists too, was failing there before.
  const failingInAssembly = () =>
    new Set([
      ...mateListItems()
        .filter((item) => item.kind !== 'Folder')
        .map((item) => item.id)
        .filter((featureId) => {
          const found = call(assembly().element, 'getNodeModelFromFeatureId', featureId) as TreeNode | null;
          return found?.hasRegenError === 3 && found.suppressed !== true;
        }),
      ...[...assembly().tree.entries()]
        // A pattern's suppression is the first of its tree node's common flags, as the tree reads it.
        .filter(
          ([path, node]) =>
            !path.includes('.') &&
            isParametric(path) &&
            (node.status as { statusType?: number } | undefined)?.statusType === 3 &&
            !(node.status as { suppressed?: boolean }).suppressed &&
            ((Number(node.commonFlags) || 0) & 1) === 0,
        )
        .map(([path]) => path),
    ]);
  // What the Assembly lists, each with the name Onshape shows: an instance, folder or pattern of the
  // instance list, or a mate, mate connector, folder or anything else of the mate list.
  type Listed = 'instance' | 'folder' | 'pattern' | 'mate' | 'connector' | 'mateItem' | 'mateFolder';
  const mateListKinds: Record<string, Listed> = { Folder: 'mateFolder', Mate: 'mate', MateConnector: 'connector' };
  const listed = () => {
    const { tree } = assembly();
    const found: { id: string; name: string; kind: Listed }[] = [];
    for (const [path, node] of tree) {
      const steps = path.split('.');
      const mates = steps[0] === 'mateList';
      if (mates ? steps.length < 2 : onshapeLists.has(steps[0]!)) continue;
      const from = mates ? 1 : 0;
      if (!steps.slice(from, -1).every((_, i) => kindIn(tree, steps.slice(0, from + i + 1).join('.')) === 'Folder')) continue;
      const raw = String(kindIn(tree, path));
      const kind = mates
        ? (mateListKinds[raw] ?? 'mateItem')
        : raw === 'Instance'
          ? 'instance'
          : raw === 'Folder'
            ? 'folder'
            : raw === 'ParametricInstance' && steps.length === 1
              ? 'pattern'
              : undefined;
      if (kind) found.push({ id: steps.at(-1)!, name: String(node.displayName ?? ''), kind });
    }
    return found;
  };
  // Something in the Assembly by its id, or by the one name Onshape shows among those of `kinds`. An
  // id, or the one name, of another kind is answered as its id, so the caller says what it is.
  const inAssembly = (given: string, kinds: Listed[], what: [string, string]) => {
    const all = listed();
    if (all.some((item) => item.id === given)) return given;
    const fitting = all.filter((item) => kinds.includes(item.kind));
    const other = all.filter((item) => item.name === given);
    if (!fitting.some((item) => item.name === given) && other.length === 1) return other[0]!.id;
    return oneNamed(given, fitting, what, 'This Assembly');
  };
  // A mate itself, not a group, relation or connector, by its id: what relations, replicates and
  // mate values take.
  const mateNamed = (given: string) => {
    if (isInstance(given)) throw new RangeError(`${given} is an instance, not a mate.`);
    const found = featureNode(given);
    if (found?.featureType === 'mateConnector') throw new RangeError(`${given} is a mate connector, not a mate.`);
    if (found?.featureType !== 'mate') throw new RangeError(`${given} is not a mate in this Assembly.`);
    return found;
  };
  // The degrees of freedom each kind of mate moves by, by Onshape's numbers for them: along its x, y
  // and z, and the turn about its z. A ball's cone angle is left out.
  // A fastened mate does not move; a ball mate moves by angles this table leaves out.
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
  // Where a mate holds its first side from its second, by degree of freedom, in meters and radians,
  // as Onshape's mate value display works it out: the second side's frame undone from the first's.
  // A turn reads between -pi and pi.
  async function mateValuesOf(elementId: string, featureId: string): Promise<{ type: string; values: Record<number, number> }> {
    const data = use('mateValues') as MateData;
    const node = featureNode(featureId);
    if (!node) throw fail('rejected', `${featureId} is no longer in the Assembly.`);
    // Onshape still answers a suppressed mate's last values, which hold nothing.
    if (node.suppressed === true) throw fail('rejected', `${String(node.name_)} is suppressed, so it holds nothing to read or drive. Unsuppress it first.`);
    const answer = (await send(make('ui.assembly.GBTUiAssemblyTreeItemDefinitionRequest', { elementId, nodeId: String(node.nodeId) }))) as {
      node?: unknown;
      computedData?: unknown;
    } | null;
    if (!answer?.node) throw shapeless();
    const mate = data.createFromComputedData(answer.node, assembly().element, answer.computedData, undefined, undefined, '');
    if (!mate.isValidData())
      throw fail('rejected', `Onshape does not say where ${String(node.name_)} holds its instances: it may fail to solve, or be suppressed.`);
    const [f, t] = [Array.from(mate.getFirstTransform()), Array.from(mate.getSecondTransform())];
    // The rotation of the second frame transposed, applied to the first's axes and the gap between origins.
    const back = (v: number[]) => [0, 1, 2].map((i) => t[i * 4]! * v[0]! + t[i * 4 + 1]! * v[1]! + t[i * 4 + 2]! * v[2]!);
    const [x, y, z] = back([f[12]! - t[12]!, f[13]! - t[13]!, f[14]! - t[14]!]);
    const xAxis = back([f[0]!, f[1]!, f[2]!]);
    const all = [x!, y!, z!, Math.atan2(xAxis[1]!, xAxis[0]!)];
    const type = mate.getMateType();
    return { type, values: Object.fromEntries((freedomsOf[type] ?? []).map((dof) => [dof, all[dof]!])) };
  }

  // Onshape's numbers and names for the kinds of mate.
  const mateNumbers: Record<string, number> = { SLIDER: 0, CYLINDRICAL: 1, REVOLUTE: 2, PIN_SLOT: 3, PLANAR: 4, BALL: 5, FASTENED: 6, PARALLEL: 7 };
  // The api's word for a kind of mate, such as pinSlot, and the one Onshape's lists use, such as Pin slot.
  const typeWord = (type: string) => type.toLowerCase().replace(/_(.)/g, (_, letter: string) => letter.toUpperCase());
  const typeTitle = (type: string) => `${type[0]}${type.slice(1).toLowerCase().replace(/_/g, ' ')}`;
  // Onshape's number for the kind of operation Replace instance opens.
  const replaceOperation = 5;
  // Onshape's names for the units a quantity in an Assembly can take.
  const units: Record<string, string> = { mm: 'millimeter', cm: 'centimeter', m: 'meter', in: 'inch', ft: 'foot', deg: 'degree', rad: 'radian' };
  // How many millimeters or degrees each of Onshape's units is.
  const unitSize: Record<string, number> = { millimeter: 1, centimeter: 10, meter: 1000, inch: 25.4, foot: 304.8, degree: 1, radian: 180 / Math.PI };
  // A quantity's number with its unit, as an Assembly solves with it: its value in its units.
  const literal = (text: string, what: string) => {
    const found = /^\s*(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s*(mm|cm|m|in|ft|deg|rad)\s*$/.exec(text);
    if (!found) throw new RangeError(`${what} takes a number with its unit, such as '10 mm' or '30 deg'.`);
    return { expression: text.trim(), value: Number(found[1]), units: units[found[2]!]! };
  };
  // A quantity's text, such as '10 mm', in millimeters or degrees.
  const quantityOf = (text: string) => {
    const { value, units: unit } = literal(text, 'A quantity');
    return value * (unitSize[unit] ?? 1);
  };
  // What a mate made in the step holds once an edit's settings go on top. Limits it turns on start
  // from none, as applySettings sets them; under limits already on, an end left out stays.
  const settledWith = (was: PlannedSettings, s: PlannedSettings): PlannedSettings => {
    const now: PlannedSettings = { ...was };
    for (const key of Object.keys(s) as (keyof PlannedSettings)[]) if (key !== 'limits' && s[key] !== undefined) Object.assign(now, { [key]: s[key] });
    if (s.limits === null) now.limits = null;
    else if (s.limits) {
      const limits = { ...was.limits };
      for (const axis of ['x', 'y', 'z', 'angle'] as const) if (s.limits[axis]) limits[axis] = { ...was.limits?.[axis], ...s.limits[axis] };
      if (s.limits.cone !== undefined) limits.cone = s.limits.cone;
      now.limits = limits;
    }
    return now;
  };
  // A quantity parameter's value in millimeters or degrees.
  const amountOf = (parameter: Msg | undefined) => Number(parameter?.value ?? 0) * (unitSize[String(parameter?.units)] ?? 1);

  // The kinds of mate Onshape's mate dialog offers each setting on, from the conditions in its spec.
  const offers: Record<string, string[]> = {
    offsetX: ['FASTENED', 'SLIDER'],
    offsetY: ['FASTENED', 'SLIDER'],
    offsetZ: ['FASTENED', 'REVOLUTE', 'PLANAR', 'PIN_SLOT'],
    rotation: ['FASTENED', 'SLIDER', 'REVOLUTE', 'PLANAR', 'PIN_SLOT'],
    limits: ['SLIDER', 'CYLINDRICAL', 'REVOLUTE', 'PIN_SLOT', 'PLANAR', 'BALL', 'PARALLEL'],
    x: ['PIN_SLOT', 'PLANAR', 'PARALLEL'],
    y: ['PLANAR', 'PARALLEL'],
    z: ['SLIDER', 'CYLINDRICAL', 'PARALLEL'],
    angle: ['REVOLUTE', 'CYLINDRICAL', 'PIN_SLOT', 'PLANAR', 'PARALLEL'],
    cone: ['BALL'],
  };
  // The mates that turn freely about their z axis: Onshape leaves one turned about z failing with
  // "Invalid rotation type.", as seen live.
  const turnsAboutZ = ['REVOLUTE', 'PLANAR', 'PIN_SLOT'];
  const turnedAboutZ = (what: string, type: string) =>
    new RangeError(
      `${what} is a ${typeWord(type)} mate, which turns freely about its z axis, and Onshape leaves one turned about that axis failing. Turn it about x or y.`,
    );
  const limitIds = { x: 'limitX', y: 'limitY', z: 'limitZ', angle: 'limitAxialZ' } as const;
  // The settings each kind of feature takes, by its feature type.
  const settingsOf: Record<string, (keyof PlannedSettings)[]> = {
    mate: ['type', 'flip', 'reorient', 'offset', 'rotation', 'limits'],
    geometryMate: ['flip', 'propagate'],
    mateConnector: ['offset', 'rotation', 'flip', 'reorient', 'align', 'between'],
  };
  // The kinds of feature `edit` sets by settings only.
  const settingsKinds = ['mate', 'geometryMate', 'mateConnector', 'widthMate'];
  // What an edit of each kind of feature looks like, for the message that refuses its parameters.
  const settingExamples: Record<string, string> = {
    mate: '{ settings: { flip: true } }',
    mateConnector: '{ settings: { offset: [0, 0, 10] } }',
    geometryMate: '{ settings: { flip: true } }',
  };
  const unsettable = (name: string) => new RangeError(`${name} is a width mate, which has no settings to edit: delete it and make it again with other sides.`);
  const featureWords: Record<string, string> = {
    mate: 'a mate',
    geometryMate: 'a tangent mate',
    mateConnector: 'a mate connector',
    widthMate: 'a width mate',
    mateRelation: 'a mate relation',
    mateGroup: 'a group',
  };
  // Refuses settings a feature does not have, as Onshape's dialog offers them: `type` is the kind
  // of mate the mate is or becomes.
  function checkSettings(featureType: string, type: string | undefined, s: PlannedSettings, what: string): void {
    if (featureType === 'widthMate') throw unsettable(what);
    const given = (Object.keys(s) as (keyof PlannedSettings)[]).filter((key) => s[key] !== undefined);
    const extra = given.find((key) => !(settingsOf[featureType] ?? []).includes(key));
    if (extra) throw new RangeError(`${what} is ${featureWords[featureType] ?? featureType}, which has no ${extra} setting.`);
    if (featureType === 'mateConnector' && s.align && !s.align.primary && !s.align.secondary)
      throw new RangeError(`Give ${what}'s align a primary or a secondary face or edge, or null to take it away.`);
    if (featureType !== 'mate' || type === undefined) return;
    const refuse = (setting: string) => new RangeError(`${what} is a ${typeWord(type)} mate, which Onshape gives no ${setting}.`);
    (['X', 'Y', 'Z'] as const).forEach((axis, i) => {
      if (s.offset && !offers[`offset${axis}`]!.includes(type) && literal(s.offset[i]!, 'An offset').value !== 0)
        throw refuse(`offset along ${axis.toLowerCase()}`);
    });
    if (s.rotation && !offers.rotation!.includes(type)) throw refuse('rotation');
    if (s.limits && !offers.limits!.includes(type)) throw refuse('limits');
    for (const axis of ['x', 'y', 'z', 'angle', 'cone'] as const) {
      if (s.limits?.[axis] !== undefined && !offers[axis]!.includes(type))
        throw refuse(axis === 'angle' ? 'limit on its turn' : axis === 'cone' ? 'cone limit' : `limit along ${axis}`);
    }
  }
  // The faces and edges a connector's settings name, as Onshape's queries.
  type SettingQueries = { primary?: () => Msg; secondary?: () => Msg; between?: () => Msg };
  // A feature's parameters that the settings change, each a copy with the new value, checked first.
  function applySettings(featureType: string, parameters: Msg[], s: PlannedSettings, what: string, queries: SettingQueries): Msg[] {
    const changed = new Map<string, Msg>();
    const now = (id: string) => changed.get(id) ?? parameters.find((p) => p.parameterId === id);
    const set = (id: string, fields: Record<string, unknown>) => {
      let copy = changed.get(id);
      if (!copy) {
        const current = parameters.find((p) => p.parameterId === id);
        if (!current) throw shapeless();
        copy = current.clone();
        copy.nodeId = current.nodeId;
        changed.set(id, copy);
      }
      Object.assign(copy, fields);
    };
    const quantity = (id: string, text: string) =>
      set(id, { ...literal(text, `${what}'s ${id}`), ...(now(id)?.getMessageName() === 'bsedit.GBTMParameterNullableQuantity' ? { isNull: false } : {}) });
    const type = featureType === 'mate' ? (s.type ?? String(now('mateType')?.value)) : undefined;
    checkSettings(featureType, type, s, what);
    if (featureType === 'geometryMate') {
      if (s.flip !== undefined) set('flipAlignment', { value: s.flip });
      if (s.propagate !== undefined) set('autoExtend', { value: s.propagate });
      return [...changed.values()];
    }
    const mate = featureType === 'mate';
    if (s.type) set('mateType', { value: s.type });
    if (s.flip !== undefined) set(mate ? 'primaryAxisAlignment' : 'flipPrimary', { value: s.flip });
    if (s.reorient) set(mate ? 'secondaryAxisAlignment' : 'secondaryAxisType', { value: s.reorient });
    const along = (axis: string) => (mate ? `mateOffsetDistance${axis}` : `translation${axis}`);
    // An offset a kind of mate does not have is zero, checked above, and left as it is.
    if (s.offset) (['X', 'Y', 'Z'] as const).forEach((axis, i) => (!mate || offers[`offset${axis}`]!.includes(type!)) && quantity(along(axis), s.offset![i]!));
    if (s.rotation) {
      set('rotationType', { value: s.rotation.axis });
      quantity('rotation', s.rotation.angle);
    } else if (s.rotation === null && (!mate || offers.rotation!.includes(type!)) && amountOf(now('rotation')) !== 0) quantity('rotation', '0 deg');
    // Onshape moves and turns by these only while the check box over them is on.
    if (s.offset || s.rotation !== undefined) {
      const box = mate ? 'mateOffsetEnabled' : 'transform';
      const offered = (axis: 'X' | 'Y' | 'Z') => !mate || offers[`offset${axis}`]!.includes(type!);
      const shifting = () => (['X', 'Y', 'Z'] as const).some((axis) => offered(axis) && amountOf(now(along(axis))) !== 0);
      const turning = () => (!mate || offers.rotation!.includes(type!)) && amountOf(now('rotation')) !== 0;
      // What sits under a box that is off does nothing and reads as nothing. Only what this edit
      // gives turns the box on, and then what it leaves out starts from zero; otherwise it is kept.
      const on = now(box)?.value === true;
      const asked = Boolean((s.offset && shifting()) || (s.rotation && turning()));
      if (!on && asked) {
        if (!s.offset) (['X', 'Y', 'Z'] as const).forEach((axis) => offered(axis) && amountOf(now(along(axis))) !== 0 && quantity(along(axis), '0 mm'));
        if (!s.rotation && amountOf(now('rotation')) !== 0) quantity('rotation', '0 deg');
      }
      const moved = (on || asked) && (shifting() || turning());
      if (Boolean(now(box)?.value) !== moved) set(box, { value: moved });
    }
    // Refused when the edit leaves a mate turned about the z axis it turns freely about and it was
    // not before, as a new type, offset or turn can. One already turned is failing, and an edit
    // that keeps it so, such as one sent back as it was read, goes through.
    const turned = (get: (id: string) => Msg | undefined) =>
      turnsAboutZ.includes(String(get('mateType')?.value)) &&
      get('mateOffsetEnabled')?.value === true &&
      get('rotationType')?.value === 'ABOUT_Z' &&
      amountOf(get('rotation')) !== 0;
    if (mate && turned(now) && !turned((id) => parameters.find((p) => p.parameterId === id))) throw turnedAboutZ(what, type!);
    if (s.limits === null) set('limitsEnabled', { value: false });
    else if (s.limits) {
      // As with the offset box, limits this edit turns on start from none, so an end taken away
      // before does not come back; under limits already on, an end left out stays as it is.
      const fresh = now('limitsEnabled')?.value !== true;
      const unset = (id: string) =>
        now(id)?.getMessageName() === 'bsedit.GBTMParameterNullableQuantity' && now(id)?.isNull !== true && set(id, { isNull: true });
      set('limitsEnabled', { value: true });
      for (const axis of ['x', 'y', 'z', 'angle'] as const) {
        for (const end of ['min', 'max'] as const) {
          const value = s.limits[axis]?.[end];
          const id = `${limitIds[axis]}${end === 'min' ? 'Min' : 'Max'}`;
          if (value === null || (value === undefined && fresh)) unset(id);
          else if (value !== undefined) quantity(id, value);
        }
        // An end given alone is checked against the one it keeps.
        const [min, max] = [now(`${limitIds[axis]}Min`), now(`${limitIds[axis]}Max`)];
        if (s.limits[axis] && min && max && min.isNull !== true && max.isNull !== true && amountOf(min) > amountOf(max)) {
          throw new RangeError(
            `${what}'s ${axis === 'angle' ? 'turn' : axis} limit would run from ${String(min.expression)} to ${String(max.expression)}: its min is more than its max.`,
          );
        }
      }
      if (s.limits.cone !== undefined) quantity('limitEulerConeAngleMax', s.limits.cone);
      else if (fresh) unset('limitEulerConeAngleMax');
    }
    if (s.align === null) set('realign', { value: false });
    else if (s.align) {
      set('realign', { value: true });
      if (queries.primary) set('primaryAxisQuery', { queries: [queries.primary()] });
      if (queries.secondary) set('secondaryAxisQuery', { queries: [queries.secondary()] });
    }
    if (s.between === null) {
      set('originType', { value: 'ON_ENTITY' });
      set('originAdditionalQuery', { queries: [] });
    } else if (s.between) {
      set('originType', { value: 'BETWEEN_ENTITIES' });
      set('originAdditionalQuery', { queries: [queries.between!()] });
    }
    return [...changed.values()];
  }
  // A feature's parameters with those changed put in their places.
  const replaced = (parameters: Msg[], changed: Msg[]) => parameters.map((p) => changed.find((c) => c.parameterId === p.parameterId) ?? p);
  const near = (a: number[], b: number[]) => a.every((value, i) => Math.abs(value - b[i]!) < 1e-7);

  // Whether the 3D view shows the Assembly's model as it is now: the view keeps the version of the
  // display data it last placed the instances from, and the model's version moves with every edit.
  const modelVersion = () => {
    try {
      const id = (active().get('microversionId') as { theId?: unknown } | undefined)?.theId;
      return typeof id === 'string' ? id : '';
    } catch {
      return '';
    }
  };
  // Whether the 3D view shows a version of the model newer than `before`, the model's version just
  // before a write: the model's version has moved past it, and the view shows that version. A view
  // that cannot be read shows nothing.
  const viewShowsAfter = (before: string) => {
    try {
      const shown = (use('assemblyView') as { microversionIdAndConfiguration?: { microversion?: { theId?: unknown } } }).microversionIdAndConfiguration
        ?.microversion?.theId;
      const model = modelVersion();
      return model !== '' && model !== before && shown === model;
    } catch {
      return false;
    }
  };
  // Whether the 3D view shows the model as it is now, as after an undo or another's edit.
  const viewCurrent = () => viewShowsAfter('');

  // Configuration inputs, as Onshape's specs of them describe each: a list with its options, a
  // checkbox, a quantity with its units and range, or text. `set` checks a value given for one and
  // answers it as cadflow reads it back: a list's option id, a quantity's expression; `choose` makes
  // the parameter that sets it.
  type Spec = Msg & {
    parameterId: string;
    parameterName: string;
    enumName?: string;
    defaultValue?: unknown;
    options?: { option: string; optionName: string }[];
    quantityType?: number;
    rangeAndDefault?: { units?: string; minValue?: number; maxValue?: number; defaultValue?: number };
  };
  type Given = string | number | boolean;
  const inputTypes: Record<string, string> = { Enum: 'list', Boolean: 'checkbox', Quantity: 'quantity', String: 'text' };
  // Onshape's number for an expression with no unit where one is needed.
  const noUnit = 407;
  const quantityWords: Record<number, string> = { 1: 'integer', 2: 'real', 3: 'length', 4: 'angle' };
  // Onshape's units, as an expression writes them.
  const unitWords: Record<string, string> = {
    millimeter: 'mm',
    centimeter: 'cm',
    meter: 'm',
    inch: 'in',
    foot: 'ft',
    yard: 'yd',
    degree: 'deg',
    radian: 'rad',
  };
  const expressionOf = (n: number, units: string) => (units ? `${n} ${unitWords[units] ?? units}` : String(n));
  // What Onshape says each expression given for a number input comes to, in meters, radians or as a
  // plain number, or why it takes none, by the kind of number and the expression. Each step starts
  // with none, as what an expression that names a variable comes to changes with the variable.
  const workedOut = new Map<string, { n: number } | { why: string }>();
  // A plain number with its units, or an expression Onshape has worked out, in the units given; null
  // for one Onshape has not been asked about.
  const unitSizes: Record<string, number> = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048, yd: 0.9144, deg: Math.PI / 180, rad: 1 };
  const plainIn = (expression: string, units: string): number | null => {
    const found = /^\s*(-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?)\s*(mm|cm|m|in|ft|yd|deg|rad)?\s*$/.exec(expression);
    if (!found) return null;
    const n = Number(found[1]);
    const from = found[2] ?? '';
    const to = unitWords[units] ?? units;
    if (from === to) return n;
    if (!from || !to) return null;
    const [a, b] = [unitSizes[from], unitSizes[to]];
    return a && b && (from === 'deg' || from === 'rad') === (to === 'deg' || to === 'rad') ? (n * a) / b : null;
  };
  // The kind of number an input takes, in Onshape's numbers for them.
  const quantityTypeOf = (spec: Spec, units: string) => spec.quantityType || (units === '' ? 2 : units === 'degree' || units === 'radian' ? 4 : 3);
  const described = (specs: unknown) =>
    (Array.isArray(specs) ? (specs as Spec[]) : []).map((spec) => {
      const kind = spec.getMessageName().replace('bsedit.GBTMConfigurationParameter', '');
      const type = inputTypes[kind] ?? kind.toLowerCase();
      const id = spec.parameterId;
      const name = spec.parameterName;
      const options = (spec.options ?? []).map((o) => ({ id: o.option, name: o.optionName }));
      const range = spec.rangeAndDefault ?? {};
      const units = String(range.units ?? '');
      // A number without its range or default would be checked or filled in wrong.
      if (type === 'quantity' && ![range.minValue, range.maxValue, range.defaultValue].every(Number.isFinite))
        throw fail('not-available', `Onshape gave ${name} without its range and default, so cadflow cannot check a value for it or read it.`);
      const fallback: Given =
        type === 'list'
          ? String(spec.defaultValue)
          : type === 'checkbox'
            ? spec.defaultValue === true
            : type === 'quantity'
              ? expressionOf(Number(range.defaultValue ?? 0), units)
              : String(spec.defaultValue ?? '');
      // What an expression for this input comes to in its units.
      const valueIn = (expression: string): number | null => {
        const plain = plainIn(expression, units);
        const answer = plain === null ? workedOut.get(`${quantityTypeOf(spec, units)} ${expression}`) : undefined;
        return answer && 'n' in answer ? answer.n / (unitSizes[unitWords[units] ?? units] ?? 1) : plain;
      };
      const wrong = (what: string) => new RangeError(`${name} is a ${type === 'quantity' ? 'number' : type} input: give it ${what}.`);
      const set = (given: Given): Given => {
        if (type === 'list') {
          return oneNamed(String(given), options, ['option', 'options'], name);
        }
        if (type === 'checkbox') {
          if (typeof given !== 'boolean') throw wrong('true or false');
          return given;
        }
        if (type === 'quantity') {
          if (typeof given !== 'number' && (typeof given !== 'string' || given.trim() === ''))
            throw wrong(
              units ? `an expression with its units, such as '${expressionOf(Number(range.defaultValue ?? 1), units)}', or a number in ${units}` : 'a number',
            );
          const expression = typeof given === 'number' ? expressionOf(given, units) : given;
          const answer = typeof given === 'number' || plainIn(given, units) !== null ? undefined : workedOut.get(`${quantityTypeOf(spec, units)} ${given}`);
          if (answer && 'why' in answer) throw new RangeError(`${name} cannot be ${given}. ${answer.why}`);
          // Onshape keeps a value out of range without showing it, so it is checked here.
          const n = typeof given === 'number' ? given : valueIn(expression);
          const [min, max] = [Number(range.minValue), Number(range.maxValue)];
          // An expression worked out or in other units may round past a bound by a hair; a number in the input's own is exact.
          const slack = !answer && (typeof given === 'number' || /([a-z]*)\s*$/.exec(expression)![1] === (unitWords[units] ?? units)) ? 0 : 1e-9;
          if (n !== null && (n < min - slack || n > max + slack))
            throw new RangeError(`${name} takes ${expressionOf(min, units)} to ${expressionOf(max, units)}, and ${expression} is not between them.`);
          if (n !== null && spec.quantityType === 1 && Math.abs(n - Math.round(n)) > slack)
            throw new RangeError(`${name} takes a whole number, and ${expression} is not one.`);
          return expression;
        }
        if (type === 'text') {
          if (typeof given !== 'string') throw wrong('text');
          return given;
        }
        throw unknown();
      };
      const unknown = () => new RangeError(`${name} is a kind of input cadflow does not know (${kind}).`);
      const choose = (value: Given) => {
        if (type === 'list') return make('bsedit.GBTMParameterEnum', { parameterId: id, enumName: spec.enumName, value, namespace: '' });
        if (type === 'quantity')
          return make('bsedit.GBTMParameterQuantity', { parameterId: id, units, expression: String(value), isInteger: spec.quantityType === 1 });
        if (type === 'checkbox' || type === 'text')
          return make(type === 'checkbox' ? 'bsedit.GBTMParameterBoolean' : 'bsedit.GBTMParameterString', { parameterId: id, value });
        throw unknown();
      };
      const about =
        type === 'list'
          ? { options, default: fallback }
          : type === 'quantity'
            ? { units, min: Number(range.minValue), max: Number(range.maxValue), default: fallback }
            : { default: fallback };
      // Whether two values are the same: quantities by what they come to, as Onshape may write one
      // in other units.
      const same = (a: Given | undefined, b: Given | undefined) => {
        if (type !== 'quantity' || typeof a !== 'string' || typeof b !== 'string') return String(a) === String(b);
        const [x, y] = [valueIn(a), valueIn(b)];
        return x !== null && y !== null ? Math.abs(x - y) <= 1e-9 * Math.max(Math.abs(x), Math.abs(y)) : a.trim() === b.trim();
      };
      // A number input is read by its kind, in the words `addInput` takes.
      const shownType =
        type === 'quantity'
          ? (quantityWords[spec.quantityType ?? 0] ?? (units === '' ? 'real' : units === 'degree' || units === 'radian' ? 'angle' : 'length'))
          : type;
      return { id, name, type: shownType, ...about, spec, fallback, set, choose, same };
    });
  // A configuration's value as a parameter, or an instance's definition, holds it, read as `set`
  // answers it. A definition holds a length or an angle in meters or radians, given here in the
  // input's own units.
  const heldValue = (held: unknown, units: string, exact = false): Given | undefined => {
    const p = held as { getMessageName?: () => string; value?: unknown; expression?: unknown; units?: unknown } | null | undefined;
    if (p == null) return undefined;
    const kind = typeof p.getMessageName === 'function' ? p.getMessageName() : '';
    if (kind === 'bsedit.GBTMParameterQuantity')
      return typeof p.expression === 'string' && p.expression !== ''
        ? p.expression
        : typeof p.value === 'number'
          ? expressionOf(p.value, String(p.units ?? ''))
          : undefined;
    if (kind === 'fsvalue.GBTFSValueWithUnits' && typeof p.value === 'number') {
      const size = unitSizes[unitWords[units] ?? units] ?? 1;
      // Meters back in inches or degrees carry noise in the last digits: rounded to 12 figures to
      // read. Written back, the fewest figures up to 15 within one step of a double of the meters,
      // however Onshape turned the typed value into them, or else all that give them exactly.
      const v = p.value;
      const at = (n: number) => Number((v / size).toPrecision(n));
      const figures = exact
        ? ([12, 13, 14, 15].find((n) => Math.abs(at(n) * size - v) <= Number.EPSILON * Math.abs(v)) ?? [16, 17].find((n) => at(n) * size === v))
        : 12;
      return expressionOf(figures ? at(figures) : v / size, units);
    }
    if (typeof p.value === 'number') return String(p.value);
    return typeof p.value === 'string' || typeof p.value === 'boolean' ? p.value : undefined;
  };
  // Asks Onshape what each expression given for a number input comes to, as its number boxes do, for
  // `set` and `same` to read. Onshape sets an input to its default, with no error, when it cannot
  // read the expression an edit gives, such as 1 1/2 in, so each is asked about before it is sent. An
  // expression can name a variable an earlier change makes, so it is asked as each change starts.
  async function workOut(elementId: string, specs: unknown, asked: Record<string, Given>): Promise<void> {
    const asking = described(specs).flatMap(({ id, name, type, spec }) => {
      const units = String(spec.rangeAndDefault?.units ?? '');
      if (['list', 'checkbox', 'text'].includes(type)) return [];
      return Object.entries(asked).flatMap(([key, given]) =>
        (key === id || key === name) && typeof given === 'string' && given.trim() !== '' && plainIn(given, units) === null ? [{ spec, units, given }] : [],
      );
    });
    await Promise.all(
      asking.map(async ({ spec, units, given }) => {
        const quantityType = quantityTypeOf(spec, units);
        const newNode = make('bsedit.GBTMParameterQuantity', { parameterId: spec.parameterId, expression: given, isInteger: quantityType === 1 });
        const featureChange = make('diff.GBTTreeEditChange', { newNode });
        const answer = (await send(make('ui.GBTUiValidateExpressionCall', { elementId, featureChange, quantityType }))) as {
          validationError?: unknown;
          evaluatedValue?: unknown;
          expressionValidationError?: unknown;
        } | null;
        if (typeof answer?.validationError !== 'number' || typeof answer.evaluatedValue !== 'number') throw shapeless();
        const why =
          answer.validationError === noUnit ? 'It needs a unit.' : `Onshape says: ${String(answer.expressionValidationError || 'Enter a valid expression.')}`;
        workedOut.set(`${quantityType} ${given}`, answer.validationError === 0 ? { n: answer.evaluatedValue } : { why });
      }),
    );
  }
  // The expressions an edit gives another Part Studio's inputs, asked about and checked as it starts.
  const checks = new WeakMap<PlannedChange, () => Promise<void>>();
  // The values asked for, by the id of the input each key names, by its id first and then by its
  // name, each checked by its input.
  const valuesFor = (owner: string, inputs: ReturnType<typeof described>, asked: Record<string, Given>) => {
    const byId = new Map<string, Given>();
    for (const [given, value] of Object.entries(asked)) {
      const id = oneNamed(given, inputs, ['configuration input', 'configuration inputs'], owner);
      const input = inputs.find((i) => i.id === id)!;
      if (byId.has(input.id)) throw new RangeError(`${owner}'s ${input.name} is given twice, by its id and its name.`);
      byId.set(input.id, input.set(value));
    }
    return byId;
  };
  // The parameters that set every input, each to the value asked for by its id or name, the rest to
  // their defaults, or to `current` when given.
  const configurationFor = (owner: string, specs: unknown, asked: Record<string, Given>, current: Record<string, Given> = {}) => {
    const inputs = described(specs);
    const given = valuesFor(owner, inputs, asked);
    const values = Object.fromEntries(
      inputs.map((input) => [input.id, given.get(input.id) ?? (Object.hasOwn(current, input.id) ? current[input.id] : undefined) ?? input.fallback] as const),
    );
    return { inputs, values, parameters: inputs.map((input) => input.choose(values[input.id]!)) };
  };
  // An instance's configuration, as its definition carries it: its source's inputs, and the value
  // its configuration sets each to, the default where it sets none.
  async function configurationOf(elementId: string, instanceId: string) {
    type Answer = {
      computedData?: {
        configurationParameters?: unknown;
        elementReference?: { fullElementId?: { microversionIdAndConfiguration?: { configurationParameterIdToValue?: Record<string, unknown> } } };
      };
    };
    const answer = (await send(make('ui.assembly.GBTUiAssemblyTreeItemDefinitionRequest', { elementId, nodeId: instanceId }))) as Answer | null;
    const set = answer?.computedData?.elementReference?.fullElementId?.microversionIdAndConfiguration?.configurationParameterIdToValue ?? {};
    const inputs = described(answer?.computedData?.configurationParameters);
    const held = (exact: boolean) =>
      Object.fromEntries(
        inputs.map((i) => [
          i.id,
          heldValue(Object.hasOwn(set, i.id) ? set[i.id] : undefined, String(i.spec.rangeAndDefault?.units ?? ''), exact) ?? i.fallback,
        ]),
      );
    return {
      specs: answer?.computedData?.configurationParameters,
      inputs: inputs.map(({ spec: _s, fallback: _f, set: _set, choose: _c, same: _same, ...input }) => input),
      values: held(false),
      exact: held(true),
    };
  }

  // A part Onshape offers to insert, by its id or name.
  // With no part named, the only one it offers: a part's id and name can change with the configuration.
  const partOffered = (parts: Msg[], given: string | undefined, where: string) => {
    if (given === undefined) {
      if (parts.length === 1) return parts[0]!;
      if (parts.length === 0) throw new RangeError(`${where} offers no part to insert.`);
      throw new RangeError(`${where} has ${parts.length} parts, so name the one to insert. Its parts are ${parts.map((o) => String(o.partName)).join(', ')}.`);
    }
    const id = oneNamed(
      given,
      parts.map((o) => ({ id: String(o.deterministicId), name: String(o.partName) })),
      ['part', 'parts'],
      where,
    );
    return parts.find((o) => o.deterministicId === id)!;
  };
  // What a Part Studio or an Assembly is given to insert, found as Onshape's Insert dialog finds it.
  type Insertable = { offer: Msg; configuration: Msg[]; standardContentParametersId?: string };
  function insertables(elementId: string, into: Kind) {
    // What the Part Studios and Assemblies of this document offer to insert, asked once per tab,
    // with the configuration they are offered in: a configured Part Studio offers its parts only for
    // a configuration, so its parts are asked for in its default one.
    const offers = new Map<string, { offered: Msg[]; configuration: Msg[] }>();
    // Every other read the step makes, by what it asked, so inserting the same thing again asks
    // Onshape nothing.
    const { once, ask } = reads('standard content');
    const { ask: documents } = reads('documents');
    // A tab in a version of another document, as the Insert dialog asks for one. Onshape's socket
    // names neither its kind nor its inputs, so what it is comes from what Onshape offers, and its
    // inputs, when a configuration is asked for, from the dialog's own read of the version.
    // The tabs of a version or workspace, with their inputs and parts, as the Insert dialog reads them:
    // one read in a step, however many changes use it.
    type Offered = Msg & { element?: { elementId?: unknown; name?: unknown }; configurationParameters?: unknown };
    const contents = async (documentId: string, kind: 'v' | 'w', id: string): Promise<Offered[]> => {
      const service = use('otherInputs');
      const filter = { includeParts: true, includeCompositeParts: true, includeAssemblies: true, includePartStudios: true };
      const answer = await documents(JSON.stringify(['contents', documentId, kind, id]), () => call(service, 'getInsertables', documentId, kind, id, filter));
      return ((call(service, 'restResponseToWebsocketResponse', answer) as { contents?: Msg[] } | null)?.contents ?? []) as Offered[];
    };
    const otherInsertable = async (from: OtherDocumentTab, part: string | undefined, asked: Record<string, Given>) => {
      // Onshape answers a tab, version or document it cannot open with its support message; no
      // answer in time stays a failure of its own.
      const nothing = () =>
        new RangeError(
          'Onshape offers nothing to insert from that tab: check the ids of the document, its version and the tab, and that you can open the document.',
        );
      const orNothing = (error: unknown) => {
        throw (error as { code?: unknown }).code === 'rejected' ? nothing() : error;
      };
      const inVersion = async () => {
        const tab = (await contents(from.documentId, 'v', from.versionId).catch(orNothing)).find((o) => o.element?.elementId === from.elementId);
        if (!tab) throw nothing();
        await workOut(elementId, tab.configurationParameters, asked);
        return { tab, configuration: configurationFor(String(tab.element?.name ?? 'That tab'), tab.configurationParameters, asked).parameters };
      };
      // What was offered, by kind. The parts of a Part Studio with no inputs come inside its own offer.
      const byKind = (top: Msg[]) => {
        const offered = [...top, ...top.flatMap((o) => (Array.isArray(o.children) ? (o.children as Msg[]) : []))];
        return (kind: string) => offered.filter((o) => o.getMessageName() === `ui.document.GBTUiInsertable${kind}`);
      };
      const offers = async (configuration: Msg[]) => {
        const answer = (await once(JSON.stringify(['other', from, asked, configuration.length]), () => {
          const query = make('ui.document.GBTUiQueryInsertablesForConfiguration', {
            elementId,
            sourceDocumentId: from.documentId,
            sourceVersionId: from.versionId,
            sourceElementId: from.elementId,
            configuration,
          });
          Object.assign(query.filter as object, { includeParts: true, includeCompositeParts: true, includeAssemblies: true, includePartStudios: true });
          return send(query).catch(orNothing);
        })) as { contents?: Msg[] } | null;
        return byKind(Array.isArray(answer?.contents) ? answer.contents : []);
      };
      let configuration: Msg[] = Object.keys(asked).length > 0 ? (await inVersion()).configuration : [];
      let named = await offers(configuration);
      // A Part Studio offered with no parts may be a configured one, whose parts come only for a
      // configuration: its default one, as the dialog opens it. Of one with no inputs, Onshape can
      // leave out the parts when asked for the tab alone, and still list them in its version.
      if (configuration.length === 0 && named('PartStudio').length > 0 && named('Part').length === 0) {
        const { tab, configuration: defaults } = await inVersion();
        configuration = defaults;
        named = defaults.length > 0 ? await offers(defaults) : byKind([tab]);
      }
      const parts = named('Part');
      if (named('Assembly').length > 0) {
        if (into === 'partStudio') throw new RangeError('That tab is an Assembly, and a Part Studio inserts only parts.');
        if (part !== undefined) throw new RangeError('That tab is an Assembly: it is inserted whole, with no part.');
        return { offer: named('Assembly')[0]!, configuration };
      }
      if (parts.length === 0 && named('PartStudio').length === 0 && configuration.length === 0) throw nothing();
      if (parts.length === 0) throw new RangeError(`Onshape offers no parts of that tab${configuration.length > 0 ? ' in that configuration' : ''}.`);
      return { offer: partOffered(parts, part, 'That tab'), configuration };
    };
    // Standard content, as its Insert dialog makes it: each choice checked against what the one before
    // offers, the parameters solved one at a time in the dialog's order, since one can change what
    // the next offers, and the content made. Each read is a call on the person's own session that
    // Onshape limits per account, so a step makes no more of them than the dialog would, and makes
    // each only once however many times it inserts the same content.
    const standardInsertable = async (from: StandardContent, given: Record<string, Given>): Promise<Insertable> => {
      const asked = Object.fromEntries(Object.entries(given).map(([key, value]) => [key, String(value)]));
      const { service, Reader, parser } = use('standardContent') as NonNullable<typeof standardContent>;
      type Level = { standard?: unknown; category?: unknown; types?: unknown; type?: unknown; componentDocumentId?: unknown };
      const level = (asking: Record<string, string>) =>
        ask<Level>(JSON.stringify(['level', asking]), () =>
          call(service, 'getHierarchy', { standard: null, category: null, types: null, type: null, ...asking }),
        );
      const pick = (given: string, offered: unknown, what: string, plural: string, where: string) => {
        const names = Array.isArray(offered) ? offered.map(String) : [];
        if (!names.includes(given)) throw new RangeError(`${where} has no ${what} ${given}. Its ${plural} are ${names.join(', ') || 'none'}.`);
      };
      const { standard, category, type, component } = from;
      pick(standard, (await level({})).standard, 'standard', 'standards', "Onshape's standard content");
      pick(category, (await level({ standard })).category, 'category', 'categories', standard);
      pick(type, (await level({ standard, category })).types, 'type', 'types', category);
      pick(component, (await level({ standard, category, types: type })).type, 'component', 'components', type);
      const typeId = (await level({ standard, category, types: type, type: component })).componentDocumentId;
      if (typeof typeId !== 'string' || !typeId) throw fail('rejected', `Onshape answered, but named no content for ${component}.`);

      type Parameter = {
        parameterId: string;
        displayName: string;
        defaultValue: unknown;
        parameterValues?: unknown;
        valueFieldType?: unknown;
        visible?: unknown;
        isCustomParameter?: unknown;
        isDrivingConfiguration?: unknown;
      };
      const target = { targetDocumentId: String(documentModel().get('documentId')), targetElementId: elementId, parametersId: '', parametersIdVersion: '' };
      // As the dialog sends them: only what it reads back, with a check box as Onshape writes one.
      const minimal = (all: Parameter[]) =>
        all.map(({ parameterId, defaultValue, visible, isCustomParameter, isDrivingConfiguration }) => ({
          parameterId,
          defaultValue: typeof defaultValue === 'boolean' ? (defaultValue ? 'checked' : 'unchecked') : defaultValue,
          visible,
          isCustomParameter,
          isDrivingConfiguration,
        }));
      const solve = async (given: Parameter[] | null) => {
        const data = { parameters: given && minimal(given), ...target };
        const answer = await ask<{ parameters?: unknown }>(JSON.stringify(['solve', typeId, data]), () =>
          call(service, 'getContentForId', typeId, data, false),
        );
        if (!Array.isArray(answer.parameters)) throw fail('rejected', `Onshape answered, but gave no parameters for ${component}.`);
        return answer.parameters as Parameter[];
      };
      let parameters = await solve(null);
      // cadflow sets a choice from a list and text; a material is set on the part afterwards.
      const settable = (p: Parameter) => p.valueFieldType === 0 || p.valueFieldType === 1;
      const find = (key: string) => parameters.find((p) => p.parameterId === key) ?? parameters.find((p) => p.displayName === key);
      const optionsOf = (p: Parameter) => (Array.isArray(p.parameterValues) ? p.parameterValues.map(String).filter((o) => o.trim() !== '') : []);
      const order = (key: string) => parameters.findIndex((p) => p === find(key));
      for (const key of Object.keys(asked)) {
        const p = find(key);
        if (!p || !settable(p))
          throw new RangeError(
            `${component} has no parameter ${key} that cadflow sets. Its parameters are ${parameters
              .filter(settable)
              .map((q) => q.displayName)
              .join(', ')}.`,
          );
      }
      for (const key of Object.keys(asked).toSorted((a, b) => order(a) - order(b))) {
        // Solving one parameter can take away another.
        const p = find(key);
        if (!p) throw fail('rejected', `Onshape took away ${key} from ${component} with the parameters before it.`);
        const options = optionsOf(p);
        // Text takes what is given. Onshape writes some options with spaces around them, which its dialog does not show.
        const value = p.valueFieldType === 1 ? asked[key]! : options.find((o) => o.trim() === asked[key]!.trim());
        if (value === undefined)
          throw new RangeError(`${p.displayName} has no option ${asked[key]}. Its options are ${options.map((o) => o.trim()).join(', ') || 'none'}.`);
        parameters = await solve(parameters.map((q) => (q === p ? { ...q, defaultValue: value } : q)));
      }
      for (const key of Object.keys(asked)) {
        const p = find(key);
        if (String(p?.defaultValue).trim() !== asked[key]!.trim())
          throw fail('rejected', `Onshape did not keep ${p?.displayName ?? key} ${asked[key]} for ${component}.`);
      }
      const making = { parameters: minimal(parameters), ...target };
      const made = await ask<{ insertableComponent?: unknown; insertableData?: unknown }>(JSON.stringify(['make', typeId, making]), () =>
        call(service, 'createContentForId', typeId, making),
      );
      if (made.insertableComponent == null || typeof made.insertableData !== 'string')
        throw fail('rejected', `Onshape answered, but made no ${component} to insert.`);
      const data = new Reader(Uint8Array.from(atob(made.insertableData), (c) => c.charCodeAt(0))).readMessage() as {
        configuration?: unknown;
        standardContentParametersId?: unknown;
      } | null;
      const offer = (call(parser, 'parseInsertableRestResponse', [made.insertableComponent]) as Msg[] | undefined)?.[0];
      if (!offer || !Array.isArray(data?.configuration) || typeof data?.standardContentParametersId !== 'string')
        throw fail('rejected', `Onshape made ${component}, but not in the shape cadflow expects.`);
      return { offer, configuration: data!.configuration as Msg[], standardContentParametersId: data!.standardContentParametersId };
    };
    const insertable = async (
      from: string | OtherDocumentTab | StandardContent,
      part: string | undefined,
      asked: Record<string, Given> = {},
    ): Promise<Insertable> => {
      if (typeof from === 'object' && 'standard' in from) return standardInsertable(from, asked);
      if (typeof from !== 'string') return otherInsertable(from, part, asked);
      // A Part Studio takes parts only from other Part Studios.
      const kinds = into === 'assembly' ? [0, 1] : [0];
      const tabs = (call(documentModel(), 'getElements') as Node[]).filter((tab) => kinds.includes(tab.get('elementType') as number));
      const tabId = oneNamed(
        from,
        tabs.map((tab) => ({ id: String(tab.get('elementId')), name: String(tab.get('name')) })),
        into === 'assembly' ? ['Part Studio or Assembly', 'Part Studios and Assemblies'] : ['Part Studio', 'Part Studios'],
        'This document',
      );
      const tab = tabs.find((t) => t.get('elementId') === tabId)!;
      if (tabId === elementId) throw new RangeError(`${into === 'assembly' ? 'An Assembly' : 'A Part Studio'} cannot be inserted into itself.`);
      const isStudio = tab.get('elementType') === 0;
      if (!isStudio && part !== undefined) throw new RangeError(`${String(tab.get('name'))} is an Assembly: it is inserted whole, with no part.`);
      // An input by its id or name, and an option by its id or name; the rest at their defaults.
      const key = `${tabId} ${JSON.stringify(Object.entries(asked).toSorted())}`;
      if (!offers.has(key)) {
        const ask = async (configuration: Msg[]) => {
          const query = make('ui.document.GBTUiQueryInsertablesForConfiguration', { elementId, sourceElementId: tabId, configuration });
          Object.assign(query.filter as object, { includeParts: true, includeCompositeParts: true, includeAssemblies: true, includePartStudios: isStudio });
          const answer = (await send(query)) as { contents?: Msg[] } | null;
          return Array.isArray(answer?.contents) ? answer.contents : [];
        };
        let offered = await ask([]);
        const studio = offered.find((o) => o.getMessageName() === 'ui.document.GBTUiInsertablePartStudio');
        await workOut(elementId, studio?.configurationParameters, asked);
        const configuration = configurationFor(String(tab.get('name')), studio?.configurationParameters, asked).parameters;
        if (configuration.length > 0) offered = await ask(configuration);
        offers.set(key, { offered, configuration });
      }
      const { offered, configuration } = offers.get(key)!;
      if (!isStudio) {
        const whole = offered.find((o) => o.getMessageName() === 'ui.document.GBTUiInsertableAssembly');
        if (!whole) throw new RangeError(`Onshape does not offer ${String(tab.get('name'))} to insert.`);
        return { offer: whole, configuration };
      }
      const parts = offered.filter((o) => o.getMessageName() === 'ui.document.GBTUiInsertablePart');
      return { offer: partOffered(parts, part, String(tab.get('name'))), configuration };
    };
    // The inputs of the Part Studio a reference points at, by the reference's namespace: a tab in a
    // version of another document, `d<document>::v<version>::e<tab>::m<microversion>`, or one of this
    // document, `e<tab>::m<microversion>`, read in this workspace.
    const referencedInputs = async (namespace: string): Promise<unknown> => {
      const found = /^(?:d([0-9a-f]{24})::v([0-9a-f]{24})::)?e([0-9a-f]{24})::m/.exec(namespace);
      if (!found) return undefined;
      const [, documentId, versionId, tab] = found;
      const offered =
        documentId && versionId
          ? await contents(documentId, 'v', versionId)
          : await contents(String(documentModel().get('documentId')), 'w', String(documentModel().get('workspaceId')));
      return offered.find((o) => o.element?.elementId === tab)?.configurationParameters;
    };
    return Object.assign(insertable, { referencedInputs });
  }
  // A mate, group or relation is a `mate`; only a mate itself is a `joint`, which relations and replicates take.
  // `feature` is the feature type of a mate or connector the step makes, `type` a mate's kind.
  type Known = {
    kind: 'instance' | 'mate' | 'connector' | 'folder' | 'mateFolder' | 'parametric';
    id?: string;
    assembly?: true;
    joint?: true;
    feature?: string;
    type?: string;
    settings?: PlannedSettings;
  };
  const knownWords: Record<Known['kind'], string> = {
    instance: 'an instance',
    mate: 'a mate',
    connector: 'a mate connector',
    folder: 'a folder',
    mateFolder: 'a folder',
    parametric: 'a pattern or mirror',
  };
  // `insertable` is the step's, so every part of a step shares its reads of standard content.
  async function prepareAssembly(
    plan: PlannedAssemblyChange[],
    elementId: string,
    by: string,
    known: Map<string, Known>,
    added: string[],
    insertable = insertables(elementId, 'assembly'),
  ): Promise<Prepared[]> {
    const label = (text: string) => `${text} (${by})`;
    const tree = use('treeController');
    const specs = use('featureSpecLookup');
    // What a change names, by the ref an earlier change in the step gave it, its id or its name,
    // found now and read when it is sent, since an instance or mate this step makes gets its id only
    // once Onshape makes it.
    const idOf = (given: string, kinds: Listed[], what: [string, string]) => (known.has(given) ? given : inAssembly(given, kinds, what));
    const instance = (given: string): (() => string) => {
      const id = idOf(given, ['instance'], ['instance', 'instances']);
      const ref = known.get(id);
      if (ref && ref.kind !== 'instance') throw new RangeError(`${given} is ${knownWords[ref.kind]}, not an instance.`);
      if (ref) return () => ref.id!;
      if (!isInstance(id)) throw new RangeError(`${given} is not an instance at the top of this Assembly or in one of its folders.`);
      return () => id;
    };
    // A face or edge's instance, by its id, ref or name, or by its path from the top, whose first
    // step may be a ref or name too. A copy a pattern or mirror made sits under the pattern's id.
    const ownerOf = (given: { instance: string } | { path: string[] }): (() => string[]) => {
      const path = 'path' in given ? given.path : [given.instance];
      const first = idOf(path[0]!, ['instance', 'pattern'], ['instance or pattern', 'instances and patterns']);
      const ref = known.get(first);
      if (ref ? ref.kind === 'parametric' : isParametric(first)) {
        if (path.length === 1)
          throw new RangeError(
            `${path[0]} is a pattern or mirror, not an instance: name a copy it made by its path, [${path[0]}, the copy's instance id], as the selection gives it.`,
          );
        return () => [ref ? ref.id! : first, ...path.slice(1)];
      }
      const top = instance(first);
      return () => [top(), ...path.slice(1)];
    };
    // What a step's earlier change named, as its later ones name it: an instance, or something of
    // the mate list, by ref, id or name alike.
    const instanceKey = (given: string) => idOf(given, ['instance'], ['instance', 'instances']);
    const mateKey = (given: string) => idOf(given, ['mate', 'connector', 'mateItem'], ['mate or mate connector', 'mates and mate connectors']);
    const feature = (given: string, connectorOnly = false): (() => string) => {
      const id = idOf(
        given,
        connectorOnly ? ['connector'] : ['mate', 'connector', 'mateItem'],
        connectorOnly ? ['mate connector', 'mate connectors'] : ['mate or mate connector', 'mates and mate connectors'],
      );
      const ref = known.get(id);
      if (ref?.kind === 'instance' || ref?.kind === 'folder' || ref?.kind === 'mateFolder' || ref?.kind === 'parametric')
        throw new RangeError(`${given} is ${knownWords[ref.kind]}, not a mate or mate connector.`);
      if (!ref && isParametric(id)) throw new RangeError(`${given} is a pattern or mirror, not a mate or mate connector.`);
      if (!ref && isMateFolder(id)) throw new RangeError(`${given} is a folder, not a mate or mate connector.`);
      if (ref?.kind === 'mate' && connectorOnly) throw new RangeError(`${given} is a mate, not a mate connector.`);
      if (ref) return () => ref.id!;
      const found = featureNode(id);
      if (!found || (connectorOnly && found.featureType !== 'mateConnector'))
        throw new RangeError(`${given} is not a ${connectorOnly ? 'mate connector' : 'mate or mate connector'}.`);
      return () => id;
    };
    // A mate itself, not a group, relation or connector: what relations and replicates take.
    const joint = (given: string): (() => string) => {
      const id = idOf(given, ['mate'], ['mate', 'mates']);
      const ref = known.get(id);
      if (ref?.kind === 'instance') throw new RangeError(`${given} is an instance, not a mate.`);
      if (ref && ref.kind !== 'mate') throw new RangeError(`${given} is ${knownWords[ref.kind]}, not a mate.`);
      if (ref) {
        if (!ref.joint) throw new RangeError(`${given} is not a mate, so it takes no part in this.`);
        return () => ref.id!;
      }
      mateNamed(id);
      return () => id;
    };
    const anything = (given: string) => {
      const id = idOf(
        given,
        ['instance', 'pattern', 'mate', 'connector', 'mateItem'],
        ['instance, pattern, mate or mate connector', 'instances, patterns, mates and mate connectors'],
      );
      const ref = known.get(id);
      if (ref?.kind === 'folder' || ref?.kind === 'mateFolder' || (!ref && (isTreeFolder(id) || isMateFolder(id))))
        throw new RangeError(`${given} is a folder. Unpack it, or delete what it holds.`);
      if (ref?.kind === 'instance' || (!ref && isInstance(id))) return { kind: 'instance' as const, id: instance(id) };
      if (ref?.kind === 'parametric') return { kind: 'parametric' as const, id: () => ref.id! };
      if (!ref && isParametric(id)) return { kind: 'parametric' as const, id: () => id };
      if (ref || featureNode(id)) return { kind: 'feature' as const, id: feature(id) };
      throw new RangeError(`${given} is not an instance, mate or mate connector.`);
    };
    const gone = (what: string) => fail('rejected', `${what} is no longer in the Assembly.`);
    const instanceName = (id: string) => {
      const node = assembly().tree.get(pathOf(id) ?? id);
      if (!node) throw gone(id);
      return String(node.displayName);
    };
    const featureOf = (featureId: string) =>
      featureNode(featureId) ??
      (() => {
        throw gone(featureId);
      })();
    const treeFolder = (given: string): (() => string) => {
      const id = idOf(given, ['folder'], ['folder', 'folders']);
      const ref = known.get(id);
      if (ref?.kind === 'folder') return () => ref.id!;
      if (ref || !isTreeFolder(id)) throw new RangeError(`${given} is not a folder of the instance list.`);
      return () => id;
    };
    // Each predicate below finds what it is given by any of these, so the change it picks takes it
    // the same way.
    const listedHere: Listed[] = ['instance', 'folder', 'pattern', 'mate', 'connector', 'mateItem', 'mateFolder'];
    const thing = (given: string) => idOf(given, listedHere, ['instance, mate, mate connector or folder', 'instances, mates, mate connectors and folders']);
    // What hide and show take: an instance, mate or mate connector, or the Assembly's own origin.
    const shown = (given: string) =>
      given === 'origin' && !known.has(given)
        ? given
        : idOf(given, ['instance', 'mate', 'connector'], ['instance, mate or mate connector', 'instances, mates and mate connectors']);
    const isInstanceHere = (id: string) => known.get(id)?.kind === 'instance' || (!known.has(id) && isInstance(id));
    const isFolderOfInstances = (given: string) => {
      const id = thing(given);
      return known.get(id)?.kind === 'folder' || (!known.has(id) && isTreeFolder(id));
    };
    const instanceOrFolder = (given: string) => (isFolderOfInstances(given) ? treeFolder(given) : instance(given));
    const folders = () => [...assembly().tree.keys()].map((path) => path.split('.').at(-1)!).filter(isTreeFolder);
    // What sits in the mate list, which its own folders hold: a mate, mate connector, relation or
    // one of its folders.
    const mateListed = (given: string): (() => string) | undefined => {
      const id = thing(given);
      const ref = known.get(id);
      if (ref) return ['mate', 'connector', 'mateFolder'].includes(ref.kind) ? () => ref.id! : undefined;
      return featureNode(id) !== undefined || isMateFolder(id) ? () => id : undefined;
    };
    const mateFolder = (given: string): (() => string) => {
      const id = idOf(given, ['mateFolder'], ['folder of the mate list', 'folders of the mate list']);
      const ref = known.get(id);
      if (ref?.kind === 'mateFolder') return () => ref.id!;
      if (ref || !isMateFolder(id)) throw new RangeError(`${given} is not a folder of the mate list.`);
      return () => id;
    };
    const isMateListFolder = (given: string) => {
      const id = thing(given);
      return known.get(id)?.kind === 'mateFolder' || (!known.has(id) && isMateFolder(id));
    };
    const keep = (ref: string | undefined, kind: Known['kind']) => {
      const entry: Known = { kind };
      if (ref) known.set(ref, entry);
      return entry;
    };
    // Onshape's own query for where a mate attaches. `made` is an instance this step inserts, by
    // what the step knows of it rather than by a ref, which belongs to the package.
    const attach = (given: PlannedConnector | { made: Known }): (() => Msg) => {
      if ('origin' in given || 'made' in given) {
        const id = 'made' in given ? () => given.made.id! : instance(given.origin);
        return () => make('assembly.GBTMInferenceQueryWithOccurrence', { path: [id()], deterministicIds: [], inferenceType: 0 });
      }
      // A point Onshape infers on a face, edge or vertex, as its mate dialog picks one.
      if ('inference' in given) {
        const owner = ownerOf(given);
        const second = given.second === undefined ? {} : { secondDeterministicId: given.second };
        return () =>
          make('assembly.GBTMInferenceQueryWithOccurrence', { path: owner(), deterministicIds: [given.id], inferenceType: given.inference, ...second });
      }
      // A mate connector of the part's own, by its feature in the part's Part Studio.
      if ('partConnector' in given) {
        use('partConnectors');
        const id = instance(given.instance);
        return () => make('assembly.GBTMPartStudioMateConnectorQuery', { path: [id()], featureId: given.partConnector, queryData: '' });
      }
      // A mate connector made in the Assembly the instance is of.
      if ('instance' in given) {
        const id = instance(given.instance);
        return () => make('assembly.GBTMFeatureQueryWithOccurrence', { featureId: given.connector, queryData: '', path: [id()] });
      }
      // The Assembly's origin, with the connector's z along the axis it names.
      if ('assemblyOrigin' in given)
        return () => make('assembly.GBTMFeatureQueryWithOccurrence', { featureId: 'Origin', queryData: given.assemblyOrigin, path: [] });
      const id = feature(given.connector, true);
      return () => make('assembly.GBTMFeatureQueryWithOccurrence', { featureId: id(), queryData: '', path: [] });
    };
    // A face, edge or vertex of an instance.
    const onInstance = (given: ({ instance: string } | { path: string[] }) & { id: string }) => {
      const owner = ownerOf(given);
      return () => make('assembly.GBTMIndividualQueryWithOccurrence', { path: owner(), deterministicIds: [given.id], entityQuery: '' });
    };
    const settingQueries = (s: PlannedSettings): SettingQueries => ({
      ...(s.align?.primary ? { primary: onInstance(s.align.primary) } : {}),
      ...(s.align?.secondary ? { secondary: onInstance(s.align.secondary) } : {}),
      ...(s.between ? { between: onInstance(s.between) } : {}),
    });
    // A mate or connector's definition, which the tab does not keep.
    const definition = async (featureId: string) => {
      const answer = (await send(make('ui.assembly.GBTUiAssemblyTreeItemDefinitionRequest', { elementId, nodeId: String(featureOf(featureId).nodeId) }))) as {
        node?: Msg;
      } | null;
      if (!answer?.node || !Array.isArray(answer.node.parameters)) throw shapeless();
      return answer.node;
    };
    const specFor = (type: string) => {
      const spec = call(specs, 'getFeatureSpec', type, '') as Any | null;
      if (!spec || !has(spec, 'getBTFeatureSpec')) throw shapeless();
      return spec;
    };
    // The parameters of a definition with the package's values put in, checked by kind.
    const filled = (node: Msg, values: Record<string, PlannedValue>) => {
      const type = String(node.featureType);
      const spec = specFor(type);
      const parameters = node.parameters as Msg[];
      const word = featureWords[type] ?? `a ${type}`;
      const what = `${word[0]!.toUpperCase()}${word.slice(1)}`;
      return Object.entries(values).map(([id, value]) => {
        const current = parameters.find((p) => p.parameterId === id);
        if (!current) throw new RangeError(`${what} has no parameter ${id}. Its parameters are ${parameters.map((p) => p.parameterId).join(', ')}.`);
        const copy = current.clone();
        copy.nodeId = current.nodeId;
        fill(copy, type, specsOf(spec), value);
        // An Assembly solves with a quantity's value in its units, not its expression, so a quantity
        // here is a number with its unit, set in all three.
        if (copy.getMessageName() === 'bsedit.GBTMParameterQuantity') {
          const literal = /^\s*(-?\d+(?:\.\d+)?)\s*(mm|cm|m|in|ft|deg|rad)\s*$/.exec(String(copy.expression));
          if (!literal) throw new RangeError(`${what}'s ${id} takes a number with its unit, such as '10 mm' or '30 deg'.`);
          Object.assign(copy, { value: Number(literal[1]), units: units[literal[2]!] });
        }
        return copy;
      });
    };
    // Onshape's own rename, which its assembly tree builds.
    const renaming = (id: () => string, name: string): Prepared => {
      const named = () => featureOf(id()).name_ === name;
      return {
        start() {
          if (named()) return null;
          const message = call(tree, 'createRenameMessage', {
            elementId,
            featureId: id(),
            nodeId: featureOf(id()).nodeId,
            newName: name,
            isDefaultFeature: false,
          }) as Msg;
          message.editDescription = label(String(message.editDescription));
          return sends(message);
        },
        landed: named,
      };
    };
    // A feature as Onshape's assembly toolbar starts one: each parameter at its default.
    type AssemblySpec = { gbtSpec?: { featureType: string; featureTypeName: string; parameters: { getDefaultValueWithUniqueId(): Msg }[] } };
    const startFeature = (piece: string, className: string, type: string) => {
      const found =
        (use(piece) as AssemblySpec[]).map((s) => s.gbtSpec).find((g) => g?.featureType === type) ??
        (() => {
          throw shapeless();
        })();
      const made = make(className, {
        featureType: type,
        name: found.featureTypeName,
        suppressed: false,
        parameters: found.parameters.map((p) => p.getDefaultValueWithUniqueId()),
      });
      made.featureId = made.nodeId;
      return made;
    };
    const parameter = (f: Msg, id: string) =>
      (f.parameters as Msg[]).find((p) => p.parameterId === id) ??
      (() => {
        throw shapeless();
      })();
    // A feature added as Onshape's own dialogs add one: the new node opens an edit, the mate
    // connectors it asks for are made on it, and its commit closes it. A mate, group, relation or
    // mate connector is known by its feature id; a pattern, mirror or replicate is the new node at
    // the top of the tree, which Onshape answers no id for.
    type Built = { node: Msg; feature: Msg; connectors?: { parameterId: string; query: () => Msg }[] };
    const adding = (kind: Known['kind'], ref: string | undefined, what: string, build: () => Built, name?: string): Prepared[] => {
      const made = keep(ref, kind);
      let before = new Set<string>();
      let featureId = '';
      const find = () => {
        if (made.id === undefined) {
          if (kind !== 'parametric') {
            if (!featureNode(featureId)) return false;
            made.id = featureId;
          } else {
            const found = [...assembly().tree.keys()].find((path) => isParametric(path) && !before.has(path));
            if (found === undefined) return false;
            made.id = found;
          }
          added.push(made.id);
        }
        return kind !== 'parametric' ? featureNode(made.id) !== undefined : isParametric(made.id);
      };
      const adds: Prepared = {
        start() {
          const { node, feature: f, connectors = [] } = build();
          featureId = String(f.featureId);
          const commit = make('ui.GBTUiCommit', { elementId, featureNodeId: f.nodeId });
          commit.editDescription = label(commit.constructEditMessage('Insert feature', what));
          return {
            description: String(commit.editDescription),
            async send(still) {
              before = new Set([...assembly().tree.keys()].filter(isParametric));
              const add = make('ui.assembly.GBTUiAssemblyAddNode', { elementId, node });
              add.editDescription = add.constructEditMessage('Insert feature', what);
              post(add);
              try {
                for (const c of connectors) {
                  still(true);
                  await send(
                    make('ui.assembly.GBTUiCreateMateConnector', {
                      elementId,
                      inferenceQuery: c.query(),
                      parameterId: c.parameterId,
                      editDescription: 'Create mate connector',
                    }),
                  );
                }
                still(true);
                await send(commit);
              } catch (error) {
                await send(make('ui.GBTUiCancel', { elementId, featureNodeId: f.nodeId })).catch(() => {});
                throw error;
              }
            },
          };
        },
        landed: find,
      };
      return name ? [adds, renaming(() => made.id!, name)] : [adds];
    };
    // A mate between two connectors, as Onshape's mate dialog makes one: Onshape makes the mate and
    // its hidden connectors from the two places, the settings go in, and the commit adds it.
    const mating = (
      type: string,
      between: [PlannedConnector | { made: Known }, PlannedConnector],
      settings: PlannedSettings,
      name: string | undefined,
      ref: string | undefined,
    ): Prepared[] => {
      const sides = between.map(attach);
      const what = `The new ${typeWord(type)} mate`;
      checkSettings('mate', type, settings, what);
      // Refused before anything is sent; an edit is checked against what it leaves, in applySettings.
      if (settings.rotation?.axis === 'ABOUT_Z' && turnsAboutZ.includes(type) && literal(settings.rotation.angle, 'A rotation').value !== 0)
        throw turnedAboutZ(what, type);
      const made = keep(ref, 'mate');
      Object.assign(made, { joint: true, feature: 'mate', type, settings });
      const creating: Prepared = {
        start: () => {
          const commit = make('ui.GBTUiCommit', { elementId });
          commit.editDescription = label(commit.constructEditMessage('Insert feature', typeTitle(type)));
          return {
            description: String(commit.editDescription),
            async send(still) {
              const asked = make('ui.assembly.GBTUiCreateInferencedMate', {
                elementId,
                flipPrimary: false,
                secondAxisAlignment: 0,
                mateType: mateNumbers[type],
                addToModel: false,
                queries: sides.map((side) => side()),
              });
              asked.editDescription = asked.constructEditMessage('Insert feature', typeTitle(type));
              const node = ((await send(asked)) as { newMate?: Msg } | null)?.newMate;
              if (typeof node?.featureId !== 'string' || !Array.isArray(node.parameters)) throw fail('rejected', 'Onshape answered, but made no mate.');
              // Nothing is written yet, and the tab may have changed while Onshape answered.
              still();
              node.parameters = replaced(node.parameters as Msg[], applySettings('mate', node.parameters as Msg[], settings, what, {}));
              commit.featureNodeId = node.nodeId;
              const add = make('ui.assembly.GBTUiAssemblyAddNode', { elementId, node });
              add.editDescription = add.constructEditMessage('Insert feature', typeTitle(type));
              post(add);
              try {
                await send(commit);
              } catch (error) {
                await send(make('ui.GBTUiCancel', { elementId, featureNodeId: node.nodeId })).catch(() => {});
                throw error;
              }
              made.id = node.featureId;
              added.push(made.id);
            },
          };
        },
        landed: () => made.id !== undefined && featureNode(made.id) !== undefined,
      };
      return name ? [creating, renaming(() => made.id!, name)] : [creating];
    };

    // Every change is checked, and what it inserts looked up, before the first is sent.
    const prepared: Prepared[] = [];
    // The parameters earlier edits in the step leave each feature with, which a later edit is checked against.
    const leftWith = new Map<string, Msg[]>();
    // The instances a change replaces, or '*' when one replaces all of a kind, which can change
    // what a later change finds them to be.
    const replacing = new Set<string>();
    for (const change of plan) {
      if ('insert' in change) {
        const { from, part, ref, at, onto } = change.insert;
        const { offer, configuration, standardContentParametersId } = await insertable(from, part, change.insert.configuration);
        const made = keep(ref, 'instance');
        if (offer.getMessageName() === 'ui.document.GBTUiInsertableAssembly') made.assembly = true;
        prepared.push({
          start: () => {
            const message = make('ui.assembly.GBTUiAssemblyInsertOccurrence', {
              elementId,
              startDrag: false,
              applyFilters: true,
              filterState: [0],
              insertables: [offer],
              configuration,
              ...(standardContentParametersId ? { standardContentParametersId } : {}),
            });
            Object.assign(message.initialTransform as object, { m00: 1, m11: 1, m22: 1, m03: at[0], m13: at[1], m23: at[2] });
            message.editDescription = label(message.constructEditMessage('Insert', String(call(offer, 'getInsertableName'))));
            return {
              description: String(message.editDescription),
              async send() {
                const answer = (await send(message)) as { insertedOccurrences?: { path?: unknown }[] } | null;
                const path = answer?.insertedOccurrences?.[0]?.path;
                if (!Array.isArray(path) || typeof path.at(-1) !== 'string') throw fail('rejected', 'Onshape answered, but inserted nothing.');
                made.id = path.at(-1) as string;
                added.push(made.id);
              },
            };
          },
          // The tree shows a new instance before the 3D view does, which the changes after it read.
          landed: () => made.id !== undefined && isInstance(made.id) && occurrence(made.id) !== undefined,
        });
        // Onto a connector: the new instance's origin fastened to it, which moves it there.
        if (onto) {
          prepared.push(...mating('FASTENED', [{ made }, onto], {}, undefined, undefined));
        }
      } else if ('mate' in change && change.mate.type === 'TANGENT') {
        const { between, settings, name, ref } = change.mate;
        use('tangentMates');
        const [first, second] = between.map(onInstance);
        const queries = {};
        checkSettings('geometryMate', undefined, settings, 'A tangent mate');
        prepared.push(
          ...adding(
            'mate',
            ref,
            'Tangent',
            () => {
              const f = startFeature('tangentMates', 'assembly.GBTMGeometryMate', 'geometryMate');
              parameter(f, 'firstEntityQuery').queries = [first!()];
              parameter(f, 'secondEntityQuery').queries = [second!()];
              f.parameters = replaced(f.parameters as Msg[], applySettings('geometryMate', f.parameters as Msg[], settings, 'A tangent mate', queries));
              return { node: f, feature: f };
            },
            name,
          ),
        );
        if (ref) known.get(ref)!.feature = 'geometryMate';
      } else if ('mate' in change && change.mate.type === 'WIDTH') {
        const { tab, width, name, ref } = change.mate;
        use('widthMates');
        // An existing connector, a part's own or the Assembly's origin goes in as it is; a point
        // Onshape infers gets a hidden connector, as the width dialog makes one for a pick.
        const sides = [
          ...tab.map((side) => ['tabMateConnectorsQuery', side] as const),
          ...width.map((side) => ['widthMateConnectorsQuery', side] as const),
        ].map(([parameterId, side]) => ({
          parameterId,
          query: attach(side),
          direct: 'connector' in side || 'partConnector' in side || 'assemblyOrigin' in side,
        }));
        if (sides.some((side) => !side.direct)) use('widthPoints');
        prepared.push(
          ...adding(
            'mate',
            ref,
            'Width',
            () => {
              const f = startFeature('widthMates', 'assembly.GBTMWidthMate', 'widthMate');
              for (const side of sides.filter((s) => s.direct))
                parameter(f, side.parameterId).queries = [...((parameter(f, side.parameterId).queries as Msg[] | undefined) ?? []), side.query()];
              return { node: f, feature: f, connectors: sides.filter((s) => !s.direct) };
            },
            name,
          ),
        );
        if (ref) known.get(ref)!.feature = 'widthMate';
      } else if ('replace' in change) {
        use('instanceReplace');
        const id = instance(change.replace);
        replacing.add(change.all ? '*' : instanceKey(change.replace));
        const { offer, configuration, standardContentParametersId } = await insertable(change.with.from, change.with.part, change.with.configuration);
        let replaced = false;
        prepared.push({
          start: () => {
            const description = label(`Replace ${instanceName(id())}`);
            return {
              description,
              // As Replace instance's dialog does: an operation the Assembly opens, the replace, and
              // a commit that makes it one undo entry. The instance keeps its id and its mates.
              async send() {
                const element = assembly().element;
                const operation = call(element, 'createOperationMessage', 'Replace instance', replaceOperation) as Msg;
                try {
                  post(operation);
                  const message = make('ui.assembly.GBTUiAssemblyReplace', {
                    elementId,
                    toReplace: [make('assembly.GBTOccurrence', { path: [id()] })],
                    allOccurrences: change.all === true,
                    replaceInsertable: offer,
                    configuration,
                    ...(standardContentParametersId ? { standardContentParametersId } : {}),
                  });
                  message.editDescription = description;
                  try {
                    await send(message);
                    await send(make('ui.GBTUiCommit', { elementId, featureNodeId: operation.operationId, editDescription: description }));
                  } catch (error) {
                    // Onshape's reason is what the caller hears, even if the socket closed meanwhile.
                    try {
                      post(make('ui.GBTUiCancel', { elementId, featureNodeId: operation.operationId }));
                    } catch {}
                    throw error;
                  }
                } finally {
                  call(element, 'set', 'isOperationInProgress', false);
                }
                replaced = true;
              },
            };
          },
          // Onshape answers once the tree shows the replacement, which may be what was there.
          landed: () => replaced && isInstance(id()),
        });
      } else if ('mate' in change) {
        const { type, between, settings, name, ref } = change.mate as Extract<
          PlannedAssemblyChange,
          { mate: { between: [PlannedConnector, PlannedConnector] } }
        >['mate'];
        prepared.push(...mating(type, between, settings, name, ref));
      } else if ('suppress' in change) {
        use('assemblySuppression');
        const target = anything(change.suppress);
        const node = () => {
          const found = target.kind === 'feature' ? featureOf(target.id()) : call(assembly().element, 'getNodeModelFromNodeId', target.id());
          return (
            found ??
            (() => {
              throw gone(target.id());
            })()
          );
        };
        // As the Assembly's own node shows it; the tree's status says nothing of an instance's.
        const shown = () => (node() as { suppressed?: unknown }).suppressed === true;
        prepared.push({
          start() {
            if (shown() === change.suppressed) return null;
            // Onshape's own suppression, as its tree builds it.
            const message = call(assembly().element, 'createToggleSuppressionMessage', [node()], change.suppressed) as Msg;
            message.editDescription = label(String(message.editDescription));
            return sends(message);
          },
          landed: () => shown() === change.suppressed,
        });
      } else if ('group' in change || 'pattern' in change || 'mirror' in change || 'relation' in change || 'replicate' in change) {
        const piece = 'relation' in change ? 'mateRelations' : 'replicate' in change ? 'replicates' : 'assemblyFeatures';
        use(piece);
        const feature = (className: string, type: string) => startFeature(piece, className, type);
        const seedsOf = (ids: string[]) => ids.map(instance);
        const occurrences = (ids: (() => string)[]) => ids.map((id) => make('assembly.GBTMIndividualOccurrenceQuery', { path: [id()] }));
        const quantity = (text: string, kind: 'distance' | 'angle') => {
          const literal = /^\s*(\d+(?:\.\d+)?)\s*(mm|cm|m|in|ft|deg|rad)\s*$/.exec(text);
          const ok = literal && (kind === 'angle' ? ['deg', 'rad'] : ['mm', 'cm', 'm', 'in', 'ft']).includes(literal[2]!);
          if (!ok)
            throw new RangeError(
              `A ${'relation' in change ? 'relation' : 'pattern'}'s ${kind} takes a number with its unit, such as ${kind === 'angle' ? "'360 deg'" : "'25 mm'"}.`,
            );
          return { expression: text.trim(), value: Number(literal![1]), units: units[literal![2]!] };
        };
        let build: () => Built;
        let ref: string | undefined;
        let kind: Known['kind'];
        let what: string;
        if ('group' in change) {
          const members = seedsOf(change.group.holds);
          ({ ref } = change.group);
          kind = 'mate';
          what = 'Group';
          build = () => {
            const f = feature('assembly.GBTMMateGroup', 'mateGroup');
            parameter(f, 'occurrencesQuery').queries = occurrences(members);
            return { node: f, feature: f };
          };
        } else if ('pattern' in change) {
          const p = change.pattern;
          const seeds = seedsOf(p.seeds);
          const along = onInstance('direction' in p ? p.direction : p.axis);
          const amount = 'distance' in p ? quantity(p.distance, 'distance') : quantity(p.angle, 'angle');
          ({ ref } = p);
          kind = 'parametric';
          what = p.type === 'LINEAR' ? 'Linear pattern' : 'Circular pattern';
          build = () => {
            const f = feature('assembly.GBTMAssemblyPatternFeature', 'pattern');
            // Named by its kind, as Onshape's own pattern tools name it.
            f.name = what;
            parameter(f, 'patternType').value = p.type;
            parameter(f, 'seeds').queries = occurrences(seeds);
            parameter(f, p.type === 'LINEAR' ? 'direction' : 'axis').queries = [along()];
            Object.assign(parameter(f, p.type === 'LINEAR' ? 'distance' : 'angle'), amount);
            Object.assign(parameter(f, 'instanceCount'), { expression: String(p.count), value: p.count });
            return { node: make('assembly.GBTAssemblyPattern', { patternFeature: f }), feature: f };
          };
        } else if ('relation' in change) {
          const r = change.relation;
          const mates = r.mates.map(joint);
          const perTurn = r.perTurn === undefined ? undefined : quantity(r.perTurn, 'distance');
          ({ ref } = r);
          kind = 'mate';
          what = 'Relation';
          build = () => {
            const f = feature('assembly.GBTMMateRelation', 'mateRelation');
            parameter(f, 'relationType').value = r.type;
            parameter(f, 'matesQuery').queries = mates.map((id) =>
              make('assembly.GBTMFeatureQueryWithOccurrence', { featureId: id(), queryData: '', path: [] }),
            );
            if (r.ratio !== undefined) Object.assign(parameter(f, 'relationRatio'), { expression: String(r.ratio), value: r.ratio });
            if (perTurn) Object.assign(parameter(f, 'relationLength'), perTurn);
            if (r.reverse !== undefined) parameter(f, 'reverseDirection').value = r.reverse;
            return { node: f, feature: f };
          };
        } else if ('replicate' in change) {
          const r = change.replicate;
          const seeds = seedsOf(r.seeds);
          const targets = seedsOf(r.targets);
          const mate = joint(r.mate);
          ({ ref } = r);
          kind = 'parametric';
          what = 'Replicate';
          build = () => {
            const f = feature('assembly.GBTMAssemblyReplicateFeature', 'replicate');
            parameter(f, 'seedInstances').queries = occurrences(seeds);
            // Onshape's dialog fills the mate to match from the seeds; a message alone has to name it.
            parameter(f, 'seedMate').queries = [make('assembly.GBTMFeatureQueryWithOccurrence', { featureId: mate(), queryData: '', path: [] })];
            parameter(f, 'targetInstances').queries = occurrences(targets);
            return { node: make('assembly.GBTAssemblyReplicate', { replicateFeature: f }), feature: f };
          };
        } else {
          const seeds = seedsOf(change.mirror.seeds);
          const face = change.mirror.plane;
          const owner = ownerOf(face);
          ({ ref } = change.mirror);
          kind = 'parametric';
          what = 'Mirror';
          build = () => {
            const f = feature('assembly.mirror.GBTMAssemblyMirrorFeature', 'assemblyMirror');
            parameter(f, 'seedInstances').queries = occurrences(seeds);
            // The plane is a mate connector Onshape makes on the face, as its dialog does.
            const plane = () => make('assembly.GBTMInferenceQueryWithOccurrence', { path: owner(), deterministicIds: [face.id], inferenceType: 2 });
            return {
              node: make('assembly.mirror.GBTAssemblyMirror', { mirrorFeature: f }),
              feature: f,
              connectors: [{ parameterId: 'mirrorPlane', query: plane }],
            };
          };
        }
        const named = 'group' in change ? change.group.name : 'relation' in change ? change.relation.name : undefined;
        prepared.push(...adding(kind, ref, what, build, named));
      } else if ('drive' in change) {
        use('mateValues');
        const id = joint(change.drive);
        const asked = Object.entries(change.values).map(([dof, value]) => [Number(dof), value!] as const);
        const name = () => String(featureOf(id()).name_);
        // Only the degrees of freedom the kind of mate moves by, in the API's words for them.
        const check = (type: string) => {
          const allowed = freedomsOf[type] ?? [];
          if (asked.every(([dof]) => allowed.includes(dof))) return;
          const words = allowed.map((dof) => ['x', 'y', 'z', 'angle'][dof]!);
          const kind = type.toLowerCase().replace(/_(.)/g, (_, letter: string) => letter.toUpperCase());
          throw new RangeError(
            `${name()} is a ${kind} mate, which ${words.length > 0 ? `moves by ${words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0]} only` : type === 'FASTENED' ? 'does not move' : 'cadflow cannot drive'}.`,
          );
        };
        // A turn a whole turn more is the same turn.
        const holds = (values: Record<number, number>) =>
          asked.every(
            ([dof, value]) => Math.abs(dof === 3 ? Math.atan2(Math.sin(values[dof]! - value), Math.cos(values[dof]! - value)) : values[dof]! - value) < 1e-7,
          );
        // Checked now against the mate as it is, when it is already there and no earlier edit in
        // the step changes it; start checks it again as the step has left it. A suppressed mate has
        // no values, so its kind is read from the tree, and an earlier unsuppress, however it names
        // the mate, comes first.
        const edited = plan
          .slice(0, plan.indexOf(change))
          .some((earlier) => 'edit' in earlier && mateKey(earlier.edit) === idOf(change.drive, ['mate'], ['mate', 'mates']));
        if (!known.has(change.drive) && !edited) {
          if (featureNode(id())?.suppressed !== true) check((await mateValuesOf(elementId, id())).type);
          else {
            const type = assembly().tree.get(matePathOf(id()) ?? '')?.mateType;
            if (typeof type === 'string') check(type);
          }
        }
        prepared.push({
          async start() {
            const now = await mateValuesOf(elementId, id());
            check(now.type);
            if (holds(now.values)) return null;
            // As Onshape's mate value display sends it when a value is typed in the 3D view.
            const value = make('assembly.GBTAssemblyMateValue', {
              mateFeatureQuery: make('assembly.GBTMFeatureQueryWithOccurrence', { featureId: id(), queryData: '', path: [] }),
              dofValues: Object.fromEntries(asked),
            });
            const message = make('assembly.GBTUiAssemblySetMateValuesRequest', { elementId, editedMateValues: [value], editingNamedPositionId: '' });
            message.editDescription = label(message.constructEditMessage('Set mate value', name()));
            return sends(message);
          },
          landed: async () => holds((await mateValuesOf(elementId, id())).values),
        });
      } else if ('connector' in change) {
        const { on, name, ref, settings } = change.connector;
        use('mateConnectors');
        const origin = attach(on);
        const queries = settingQueries(settings);
        checkSettings('mateConnector', undefined, settings, 'A mate connector');
        // Built from its spec as Onshape's mate connector dialog builds one, so it can sit anywhere
        // a mate attaches. Onshape numbers the name it brings, so a name of the package's own is a rename.
        prepared.push(
          ...adding(
            'connector',
            ref,
            'Mate connector',
            () => {
              const f = startFeature('mateConnectors', 'assembly.GBTMMateConnector', 'mateConnector');
              parameter(f, 'originQuery').queries = [origin()];
              f.parameters = replaced(f.parameters as Msg[], applySettings('mateConnector', f.parameters as Msg[], settings, 'A mate connector', queries));
              return { node: f, feature: f };
            },
            name,
          ),
        );
        if (ref) known.get(ref)!.feature = 'mateConnector';
      } else if ('edit' in change) {
        const id = feature(change.edit);
        const settings = 'settings' in change ? change.settings : undefined;
        const queries = settings ? settingQueries(settings) : {};
        // Settings reach everything a mate or mate connector has, in plain words.
        const settingsOnly = (name: string, featureType: string) => {
          if (featureType === 'widthMate') throw unsettable(name);
          if (!settings && settingsKinds.includes(featureType))
            throw new RangeError(
              `${name} is ${featureWords[featureType]}: give its settings, such as ${settingExamples[featureType]}, not Onshape's parameters.`,
            );
        };
        const wantedOf = (node: Msg, parameters = node.parameters as Msg[]) => {
          if (settings) return applySettings(String(node.featureType), parameters, settings, String(featureOf(id()).name_), queries);
          settingsOnly(String(featureOf(id()).name_), String(node.featureType));
          return filled(node, (change as { parameters: Record<string, PlannedValue> }).parameters);
        };
        // Checked now against the feature as it is, when it is already there, as earlier edits in
        // the step leave it. One the step makes is checked against what it will be.
        const making = known.get(change.edit);
        if (making?.feature) {
          settingsOnly(change.edit, making.feature);
          if (settings) {
            const type = settings.type ?? making.type;
            checkSettings(making.feature, type, settings, change.edit);
            // A mate's settings are checked as the edit leaves them, on top of what it was made with.
            const now = making.settings ? settledWith(making.settings, settings) : settings;
            if (now.rotation?.axis === 'ABOUT_Z' && turnsAboutZ.includes(type!) && literal(now.rotation.angle, 'A rotation').value !== 0)
              throw turnedAboutZ(change.edit, type!);
            for (const axis of ['x', 'y', 'z', 'angle'] as const) {
              const { min, max } = now.limits?.[axis] ?? {};
              if (settings.limits?.[axis] && min && max && quantityOf(min) > quantityOf(max))
                throw new RangeError(
                  `${change.edit}'s ${axis === 'angle' ? 'turn' : axis} limit would run from ${min} to ${max}: its min is more than its max.`,
                );
            }
            Object.assign(making, { type, ...(making.settings ? { settings: now } : {}) });
          }
        } else if (!making) {
          const node = await definition(id());
          const before = leftWith.get(mateKey(change.edit)) ?? (node.parameters as Msg[]);
          leftWith.set(mateKey(change.edit), replaced(before, wantedOf(node, before)));
        }
        let wanted: Msg[] = [];
        // Before the write, a parameter is already as asked only if it holds exactly that, so a
        // formula is replaced by the number even when they agree. After it, a quantity reads back
        // by what the Assembly solves with, its value in its units, however Onshape writes its text.
        const matches = async (exactly: boolean) => {
          const now = (await definition(id())).parameters as Msg[];
          // Onshape's own text for a number with its unit is as good as the package's; a formula is not.
          const plain = (n: Msg | undefined) => /^\s*-?\d+(?:\.\d+)?\s*[a-z]+\s*$/.test(String(n?.expression ?? ''));
          const same = (w: Msg, n: Msg | undefined) => {
            // Onshape's answer leaves the face or edge out of a query, so a query is sent each time
            // and has landed once it names the same instances.
            if (Array.isArray(w.queries))
              return (
                !exactly &&
                JSON.stringify(((n?.queries as Msg[] | undefined) ?? []).map((q) => q.path)) === JSON.stringify((w.queries as Msg[]).map((q) => q.path))
              );
            if (w.getMessageName() === 'bsedit.GBTMParameterNullableQuantity')
              return n?.isNull === w.isNull && (w.isNull === true || ((!exactly || plain(n)) && n?.value === w.value && n?.units === w.units));
            return w.getMessageName() === 'bsedit.GBTMParameterQuantity' && (!exactly || plain(n))
              ? n?.value === w.value && n?.units === w.units
              : holds(w) === holds(n!);
          };
          return wanted.every((w) =>
            same(
              w,
              now.find((p) => p.parameterId === w.parameterId),
            ),
          );
        };
        prepared.push({
          async start() {
            wanted = wantedOf(await definition(id()));
            if (await matches(true)) return null;
            const message = make('ui.GBTUiQuickEditFeature', { elementId, featureChange: make('diff.GBTTreeEditList', { edits: [] }) });
            message.editDescription = label(message.constructEditMessage('Edit', String(featureOf(id()).name_)));
            return {
              description: String(message.editDescription),
              async send() {
                (message.featureChange as Msg).edits = wanted.map((w) => {
                  const edit = make('diff.GBTTreeEditChange', { newNode: w });
                  (edit.oldNode as Msg).nodeId = w.nodeId;
                  return edit;
                });
                await send(message);
              },
            };
          },
          landed: () => matches(false),
        });
      } else if ('rename' in change && (isFolderOfInstances(change.rename) || isMateListFolder(change.rename))) {
        const ofMates = isMateListFolder(change.rename);
        const id = ofMates ? mateFolder(change.rename) : treeFolder(change.rename);
        const named = () => assembly().tree.get((ofMates ? matePathOf(id()) : pathOf(id())) ?? '')?.displayName === change.name;
        prepared.push({
          start() {
            if (named()) return null;
            // As Onshape's assembly tree renames a folder, which says which list the folder is in.
            const folderType = ofMates ? (call(assembly().element, 'getNodeModelFromNodeId', id()) as { folderType?: unknown } | null)?.folderType : 0;
            const message = call(tree, 'createRenameMessage', {
              elementId,
              featureId: id(),
              nodeId: id(),
              newName: change.name,
              isDefaultFeature: false,
              folderType,
              isAuxiliaryDataFeature: false,
            }) as Msg;
            message.editDescription = label(String(message.editDescription));
            return sends(message);
          },
          landed: named,
        });
      } else if ('rename' in change) {
        if (anything(change.rename).kind === 'instance')
          throw new RangeError(`Onshape does not rename instances, and ${change.rename} is one. Rename mates, mate connectors and folders.`);
        prepared.push(renaming(feature(change.rename), change.name));
      } else if ('move' in change && !('to' in change) && mateListed(change.move)) {
        use('mateMoves');
        const id = mateListed(change.move)!;
        const into = 'into' in change;
        const target = into
          ? mateFolder(change.into)
          : (mateListed(change.after) ??
            (() => {
              throw new RangeError(`${change.after} is not a mate, mate connector, relation or folder of the mate list.`);
            })());
        const parent = () => (into ? target() : mateParentOf(target()));
        const position = (of: string) => Number(assembly().tree.get(matePathOf(of) ?? '')?.indexInParent);
        // Into a folder is last in it, as Onshape's mate list puts it; after another is right after it.
        const last = () => {
          const folder = `${matePathOf(target()) ?? ''}.`;
          const depth = folder.split('.').length;
          return Math.max(
            ...[...assembly().tree]
              .filter(([path]) => path.startsWith(folder) && path.split('.').length === depth)
              .map(([, node]) => Number(node.indexInParent)),
          );
        };
        const there = () => mateParentOf(id()) === parent() && position(id()) === (into ? last() : position(target()) + 1);
        prepared.push({
          start() {
            if (there()) return null;
            // As Onshape's mate list drags a mate into a folder, or after another mate.
            const reference = (featureId: string) =>
              make('assembly.GBTFeatureReference', { featureId, occurrence: make('assembly.GBTOccurrence', { path: [] }) });
            const message = make('ui.assembly.GBTUiAssemblyReorderMates', {
              elementId,
              sourceFeatures: [reference(id())],
              targetFeature: reference(target()),
              targetOption: into ? 2 : 0,
            });
            message.editDescription = label(message.constructEditMessage('Reorder', String(assembly().tree.get(matePathOf(id()) ?? '')?.displayName ?? id())));
            return sends(message);
          },
          landed: there,
        });
      } else if ('move' in change && !('to' in change)) {
        use('assemblyFolders');
        const id = instance(change.move);
        const into = 'into' in change;
        const target = into ? treeFolder(change.into) : instanceOrFolder(change.after);
        // Where it goes: into the folder, last, or right after the other instance, in its folder.
        const parent = () => (into ? target() : parentOf(target()));
        const position = (of: string) => Number(assembly().tree.get(pathOf(of) ?? '')?.indexInParent);
        // Into a folder is last in it; after another is right after it. Onshape numbers what is
        // beside each other in one count, instances and folders alike.
        const last = () => {
          const nodes = assembly().tree;
          const folder = pathOf(parent() ?? '');
          const depth = folder === undefined ? 1 : folder.split('.').length + 1;
          let most = -Infinity;
          for (const [path, node] of nodes) {
            const kind = kindIn(nodes, path);
            const beside = folder === undefined ? !onshapeLists.has(path) : path.startsWith(`${folder}.`);
            if (beside && path.split('.').length === depth && (kind === 'Instance' || kind === 'Folder')) most = Math.max(most, Number(node.indexInParent));
          }
          return most;
        };
        const there = () => parentOf(id()) === parent() && position(id()) === (into ? last() : position(target()) + 1);
        prepared.push({
          start() {
            if (there()) return null;
            const name = instanceName(id());
            const at = (path: string[]) => make('assembly.GBTOccurrence', { path });
            const message = make('ui.assembly.GBTUiAssemblyRestructure', {
              elementId,
              sourceOccurrences: [at([id()])],
              targetOccurrence: at([target()]),
              targetOption: into ? 2 : 0,
            });
            message.editDescription = label(message.constructEditMessage('Restructure', name));
            message.reorderEditDescription = label(message.constructEditMessage('Reorder', name));
            // Onshape's undo list says Restructure, within one folder too, as seen live.
            return sends(message);
          },
          landed: there,
        });
      } else if ('move' in change) {
        const id = instance(change.move);
        const to = change.to;
        const transform = () =>
          occurrence(id())?.transform ??
          (() => {
            throw gone(id());
          })();
        const there = () => near([transform().m03!, transform().m13!, transform().m23!], to);
        prepared.push({
          start() {
            if (there()) return null;
            const t = transform();
            // From the instance's own frame where it is to the same frame at `to`: a move that
            // keeps how it is turned.
            const [z, x] = [
              { x: t.m02, y: t.m12, z: t.m22 },
              { x: t.m00, y: t.m10, z: t.m20 },
            ];
            const message = make('assembly.GBTAlignAxisTransformOccurrences', {
              elementId,
              occurrences: [make('assembly.GBTOccurrence', { path: [id()] })],
              moveReferencePoint: true,
            });
            Object.assign(message.sourceOrigin as object, { x: t.m03, y: t.m13, z: t.m23 });
            Object.assign(message.targetOrigin as object, { x: to[0], y: to[1], z: to[2] });
            for (const side of ['source', 'target']) {
              Object.assign(message[`${side}Z`] as object, z);
              Object.assign(message[`${side}X`] as object, x);
            }
            message.editDescription = label(message.constructEditMessage('Move', instanceName(id())));
            return sends(message);
          },
          landed: there,
        });
      } else if ('hide' in change && !isInstanceHere(shown(change.hide))) {
        use('featureVisibility');
        const given = shown(change.hide);
        const ref = known.get(given);
        if (ref?.kind === 'folder' || (!ref && isTreeFolder(given))) throw new RangeError(`${change.hide} is a folder. Hide the instances in it.`);
        if (ref?.kind === 'mateFolder' || (!ref && isMateFolder(given))) throw new RangeError(`${change.hide} is a folder of mates. Hide the mates in it.`);
        if (ref?.kind === 'parametric' || (!ref && isParametric(given)))
          throw new RangeError(`${change.hide} is a pattern or mirror. Hide the instances it makes.`);
        const origin = !ref && given === 'origin';
        if (!origin && !ref && !featureNode(given))
          throw fail('not-found', `${change.hide} is not an instance, mate or mate connector in this Assembly, nor its origin.`);
        // Every kind of mate, and a mate connector, has an eye in the mate list.
        const withEye = ['mate', 'geometryMate', 'widthMate', 'mateConnector'];
        if (
          ref ? !(ref.kind === 'connector' || withEye.includes(String(ref.feature))) : !origin && !withEye.includes(String(featureNode(given)!.featureType))
        ) {
          throw new RangeError(`${change.hide} is a group, relation or replicate, which has no eye to hide it. Hide a mate, a mate connector or the origin.`);
        }
        // The origin's tree node is Onshape's own, by the feature id its eye sends.
        const id = origin ? () => 'Origin' : feature(given);
        const is = () => {
          const node = assembly().tree.get(origin ? 'Origin' : (matePathOf(id()) ?? ''));
          if (!node) throw gone(id());
          // A hidden row's tree node has the second of its common flags.
          return ((Number(node.commonFlags) & 2) === 2) === change.hidden;
        };
        prepared.push({
          start() {
            if (is()) return null;
            // As the row's eye sends it, for the origin, a mate or a mate connector alike.
            const features = [make('assembly.GBTFeatureReference', { featureId: id(), occurrence: make('assembly.GBTOccurrence', { path: [] }) })];
            const message = make('ui.assembly.GBTUiSetFeatureOccurrenceVisibility', {
              elementId,
              features,
              visibility: change.hidden ? 1 : 2,
              handleFeatureForGroup: true,
            });
            message.editDescription = label(message.constructEditMessage(change.hidden ? 'Hide' : 'Show', origin ? 'Origin' : String(featureOf(id()).name_)));
            return sends(message);
          },
          landed: is,
        });
      } else if ('fix' in change || 'hide' in change) {
        const fixing = 'fix' in change;
        const given = fixing ? change.fix : change.hide;
        const id = instance(given);
        // Onshape offers no fix for an instance of an Assembly: it takes the message and an undo
        // entry, and fixes nothing. One an earlier change replaces is checked as it is sent.
        const later = replacing.has(instanceKey(given)) || replacing.has('*');
        // An instance not made yet is of what its insert planned. One made, such as by an earlier part
        // of the step, is read as it is now, since a replace may have changed it.
        const planned = known.get(given);
        const ofAssembly = () =>
          planned && planned.id === undefined && !later ? planned.assembly === true : assembly().tree.get(pathOf(id()) ?? id())?.type === 1;
        const noFix = () => new RangeError(`${given} is an instance of an Assembly, and Onshape fixes and unfixes only instances of parts.`);
        if (fixing && !later && ofAssembly()) throw noFix();
        const wanted = fixing ? change.fixed : change.hidden;
        const is = () =>
          (
            occurrence(id()) ??
            (() => {
              throw gone(id());
            })()
          )[fixing ? 'isFixed' : 'isHidden'] === wanted;
        prepared.push({
          start() {
            if (fixing && later && ofAssembly()) throw noFix();
            if (is()) return null;
            const occurrences = [make('assembly.GBTOccurrence', { path: [id()] })];
            const message = fixing
              ? make('ui.assembly.GBTUiChangeOccurrenceFixedStatus', { elementId, occurrences, fixed: wanted })
              : make('ui.assembly.GBTUiChangeOccurrenceVisibility', { elementId, occurrences, hidden: wanted });
            message.editDescription = label(message.constructEditMessage(fixing ? (wanted ? 'Fix' : 'Unfix') : wanted ? 'Hide' : 'Show', instanceName(id())));
            return sends(message);
          },
          landed: is,
        });
      } else if ('configure' in change) {
        const id = instance(change.configure);
        const update = 'ui.assembly.GBTUiAssemblyUpdateInstanceConfiguration';
        if (!allClasses().has(update)) throw new Missing("Onshape's message that changes an instance's configuration was not found.");
        // The options asked for, with the rest as the instance has them, checked against its inputs.
        const configure = async (sent = false) => {
          const { specs, exact: values } = await configurationOf(elementId, id());
          if (!sent) await workOut(elementId, specs, change.values);
          const name = instanceName(id());
          const asked = configurationFor(name, specs, change.values, values);
          return { parameters: asked.parameters, already: asked.inputs.every((input) => input.same(asked.values[input.id], values[input.id])) };
        };
        // Checked now when the instance is already there; one this step inserts is checked as it is sent.
        if (!known.has(change.configure)) await configure();
        prepared.push({
          async start() {
            const { parameters, already } = await configure();
            if (already) return null;
            const message = make(update, { elementId, messageId: '', standardContentParametersId: '', instanceNodeIds: [id()] });
            message.configuration = parameters;
            message.editDescription = label(message.constructEditMessage('Change configuration', instanceName(id())));
            return sends(message);
          },
          landed: async () => (await configure(true)).already,
        });
      } else if ('update' in change) {
        use('instanceUpdates');
        const given = instance(change.update);
        // An instance this step inserts comes from this workspace, so only one already there can
        // come from a version.
        const id = known.has(change.update) ? null : given();
        type Node = {
          referenceData?: { documentId?: string; elementId?: string; versionId?: string };
          standardContent?: boolean;
          revisionData?: { isValidRevisionReference?: () => boolean };
        };
        const node = () =>
          (assembly().tree.get(pathOf(id!) ?? id!) as Node | undefined) ??
          (() => {
            throw gone(id!);
          })();
        const source = () => node().referenceData ?? {};
        if (id === null || !source().versionId)
          throw new RangeError(`${id === null ? change.update : instanceName(id)} follows its tab in this workspace, so it has no version to update.`);
        // Onshape offers no update of standard content, and keeps a revision apart from versions.
        if (node().standardContent === true) throw new RangeError(`${instanceName(id)} is standard content, which Onshape does not update.`);
        if (node().revisionData?.isValidRevisionReference?.() === true)
          throw new RangeError(`${instanceName(id)} comes from a revision, and cadflow updates only instances from versions.`);
        type Version = { isOutOfDate?: boolean; latestVersionId?: string | null; latestVersionName?: string };
        const versionOf = () => {
          const { versionId, elementId: tab } = source();
          const all = (
            (use('documentController') as Any).documentModel as {
              externalOutOfDateReferenceData?: { versionIdAndElementIdToVersionInfo?: Record<string, Version> } | null;
            }
          ).externalOutOfDateReferenceData;
          const found = all?.versionIdAndElementIdToVersionInfo?.[`${versionId}${tab ?? ''}`];
          if (!found) throw fail('busy', `Onshape has not yet checked whether ${instanceName(id)} has a newer version. Try again in a moment.`);
          return found;
        };
        // Checked now too, so a step Onshape has not checked at all sends nothing.
        versionOf();
        let to = '';
        prepared.push({
          start() {
            const latest = versionOf();
            if (!latest.isOutOfDate || !latest.latestVersionId) return null;
            const { documentId, versionId, elementId: tab } = source();
            to = latest.latestVersionId;
            // As the Reference manager's selective update sends it, for this instance alone.
            const item = make('ui.externalreference.GBTChangeReferenceItem', {
              nodeIds: [id],
              matchCriteria: make('ui.externalreference.GBTChangeReferenceMatchVersion', { documentId, versionId, elementId: tab ?? '' }),
              toState: make('ui.externalreference.GBTChangeReferenceToVersion', { versionId: to, allowRevisionToVersion: true }),
            });
            const message = make('ui.assembly.GBTUiUpdateExternalReferences', { elementId, changeItems: [item] });
            message.editDescription = label(message.constructEditMessage('Update version', `${instanceName(id)} to ${latest.latestVersionName || to}`));
            return sends(message);
          },
          landed: () => source().versionId === to,
        });
      } else if ('folder' in change && change.folder.holds.some((given) => mateListed(given))) {
        use('mateFolders');
        const { name, holds: held, ref } = change.folder;
        const members = held.map(
          (given) =>
            mateListed(given) ??
            (() => {
              throw new RangeError(
                `A folder holds things of one list, and ${given} is not in the mate list: make one folder of instances and another of mates.`,
              );
            })(),
        );
        const made = keep(ref, 'mateFolder');
        let before = new Set<string>();
        // Onshape answers with no id for the new folder: it is the folder of the mate list that was
        // not there before and holds what the step put in it.
        const find = () => {
          if (made.id === undefined) {
            const found = mateFolders().find((id) => !before.has(id) && members.every((member) => mateParentOf(member()) === id));
            if (found === undefined) return false;
            made.id = found;
            added.push(found);
          }
          return members.every((member) => mateParentOf(member()) === made.id);
        };
        prepared.push({
          start() {
            before = new Set(mateFolders());
            const message = make('ui.assembly.GBTUiCreateAssemblyFolder', {
              elementId,
              userDefinedName: name,
              includedNodeIds: members.map((member) => member()),
            });
            message.editDescription = message.constructEditMessage('Create folder', name);
            return sends(message, message.constructEditMessage('Insert folder', name));
          },
          landed: find,
        });
      } else if ('folder' in change) {
        use('assemblyFolders');
        const { name, holds: held, ref } = change.folder;
        const members = held.map(instanceOrFolder);
        const made = keep(ref, 'folder');
        let before = new Set<string>();
        // Onshape answers with no id for the new folder: it is the folder that was not there before
        // and holds what the step put in it.
        const find = () => {
          if (made.id === undefined) {
            const found = folders().find((id) => !before.has(id) && members.every((member) => parentOf(member()) === id));
            if (found === undefined) return false;
            made.id = found;
            added.push(found);
          }
          return members.every((member) => parentOf(member()) === made.id);
        };
        prepared.push({
          start() {
            before = new Set(folders());
            const message = make('ui.assembly.GBTUiCreateAssemblyFolder', {
              elementId,
              userDefinedName: name,
              includedNodeIds: members.map((member) => member()),
            });
            message.editDescription = message.constructEditMessage('Create folder', name);
            // Onshape's undo list names a new folder of instances in words of its own, without the
            // package's name, whatever the message says.
            return sends(message, message.constructEditMessage('Insert folder', name));
          },
          landed: find,
        });
      } else if ('unpack' in change) {
        const ofMates = isMateListFolder(change.unpack);
        use(ofMates ? 'mateUnpacks' : 'assemblyFolders');
        const id = ofMates ? mateFolder(change.unpack) : treeFolder(change.unpack);
        const isFolder = ofMates ? isMateFolder : isTreeFolder;
        prepared.push({
          start() {
            const node = call(assembly().element, 'getNodeModelFromNodeId', id());
            if (!node || !isFolder(id())) throw gone(id());
            // Onshape's own unpack, which keeps what the folder holds where it was. Its undo list
            // keeps the message's own words, without the package's name.
            const message = call(assembly().element, 'createDeleteFolderMessage', node, true) as Msg;
            return sends(message);
          },
          landed: () => !isFolder(id()),
        });
      } else {
        const target = anything(change.delete);
        const there = () =>
          target.kind === 'instance'
            ? isInstance(target.id())
            : target.kind === 'parametric'
              ? isParametric(target.id())
              : featureNode(target.id()) !== undefined;
        prepared.push({
          start() {
            const node = target.kind === 'feature' ? featureOf(target.id()) : call(assembly().element, 'getNodeModelFromNodeId', target.id());
            if (!node) throw gone(target.id());
            // Onshape's own delete, as its assembly tree builds it.
            const message = call(assembly().element, 'createDeleteNodesMessage', [node]) as Msg;
            message.editDescription = label(String(message.editDescription));
            return sends(message);
          },
          landed: () => !there(),
        });
      }
    }
    return prepared;
  }

  // A Variable Studio's changes, each one entry in the undo list, as its table's own edits send
  // them. Each counts only once the table shows it, so the next reads the table as it is. A change
  // is checked against the names as the changes before it in the step leave them, so a name that is
  // not there, or is there already, is refused before anything is sent.
  type Row = {
    Id: string;
    columnIdToCell?: Record<string, { parameter?: { expression?: unknown; value?: unknown }; clone?(): { parameter: Record<string, unknown> } }>;
    rowMetadata?: { lastWritingFeatureNodeId?: unknown };
  };
  type Table = VariableTableMsg & { nodeId?: unknown; tableRows?: Row[] };
  const localTable = (elementId: string) =>
    (pushedOn.get(use('connection') as object)?.tables.get(elementId) as Table[] | undefined)?.find((t) => t.tableId === 'localVariableTable');
  const rowsOf = (elementId: string) => localTable(elementId)?.tableRows ?? [];
  // How many tables the server has pushed for the tab, so far.
  const tablePushes = (elementId: string) => pushedOn.get(use('connection') as object)?.pushes.get(elementId) ?? 0;
  const cellText = (row: Row | undefined, column: string) => {
    const parameter = row?.columnIdToCell?.[column]?.parameter;
    return String(parameter?.expression ?? parameter?.value ?? '');
  };
  // The studio's Variable features, which Onshape builds a moment after it pushes the table.
  const studioFeatures = () => ((active().nodes ?? []) as Node[]).filter((n) => n.get('featureType') === 'assignVariable');
  const featureParameter = (n: Node, id: string) =>
    ((n.get('featureMsg') as { parameters?: { parameterId?: string; value?: unknown; expression?: unknown }[] } | undefined)?.parameters ?? []).find(
      (p) => p.parameterId === id,
    );
  // The Variable feature that sets `name`, once it is built as `type` with `text`: a length's
  // expression is in lengthValue, an angle's in angleValue, and so on.
  const builtWith = (name: string, text: string, type: string) =>
    studioFeatures().find(
      (n) =>
        featureParameter(n, 'name')?.value === name &&
        featureParameter(n, 'variableType')?.value === type &&
        featureParameter(n, `${type.toLowerCase()}Value`)?.expression === text,
    );
  const studioFailing = () =>
    new Set(
      studioFeatures()
        .filter((n) => n.get('hasRegenError') === 3)
        .map((n) => String(n.get('featureId'))),
    );
  const studioFeatureName = (id: string) => {
    const found = studioFeatures().find((n) => String(n.get('featureId')) === id);
    return [`#${String(found ? featureParameter(found, 'name')?.value : id)}`, String(found?.get('regenErrorMsg') ?? '')];
  };

  // A variable's row as its type and expression, or gone.
  const rowState = (elementId: string, name: string) => {
    const row = rowsOf(elementId).find((each) => each.Id === name);
    return row ? JSON.stringify([cellText(row, 'variableType'), cellText(row, 'value')]) : 'gone';
  };

  // `atStart` holds each variable as the step found it: a change taken back counts once its row is
  // that again, however many of the step's changes touched it.
  function prepareStudio(
    plan: PlannedStudioChange[],
    elementId: string,
    names: Set<string>,
    atStart: ReadonlyMap<string, string>,
    added: string[],
  ): Prepared[] {
    const studio = String(active().get('name'));
    const find = (name: string) => rowsOf(elementId).find((row) => row.Id === name);
    const restored = (name: string) => () => rowState(elementId, name) === (atStart.get(name) ?? 'gone');
    const listed = () => [...names].join(', ') || 'none';
    // An edit of one cell of a row, as typing in the table sends it: the row's own cell, cloned.
    const cellEdit = (name: string, column: string, field: 'expression' | 'value', text: string): Prepared => {
      const holds = () => cellText(find(name), column) === text;
      const edit: Prepared = {
        start() {
          const row = find(name);
          if (!row)
            throw fail(
              'not-found',
              `${studio} has no variable ${name}. Its variables are ${
                rowsOf(elementId)
                  .map((r) => r.Id)
                  .join(', ') || 'none'
              }.`,
            );
          const cell = row.columnIdToCell?.[column];
          if (!cell || typeof cell.clone !== 'function') throw shapeless();
          if (holds()) return null;
          const changed = cell.clone();
          changed.parameter[field] = text;
          const nodeId = localTable(elementId)?.nodeId;
          if (typeof nodeId !== 'string') throw shapeless();
          const message = make('partstudio.GBTUiVariableTableEditCells', {
            elementId,
            referenceId: 'localVariableTable',
            edit: null,
            editDescription: `Edit table: ${studio}`,
          });
          message.edits = [make('ui.GBTUiTableChangeCell', { tableNodeId: nodeId, rowId: name, columnId: column, cell: changed })];
          return { description: String(message.editDescription), send: () => sendToTable(message) };
        },
        landed: holds,
        strict: true,
        restored: restored(name),
      };
      if (column !== 'value') return edit;
      // An expression counts once its Variable feature is built with it, so the step's check of
      // what fails reads the build.
      return { ...edit, landed: () => holds() && builtWith(name, text, cellText(find(name), 'variableType')) !== undefined };
    };
    return plan.flatMap((change): Prepared[] => {
      if ('add' in change) {
        const { name, expression, type } = change.add;
        if (names.has(name)) throw new RangeError(`${studio} has a variable ${name} already: set it with { set: '${name}', expression }.`);
        names.add(name);
        added.push(name);
        // A new row, as typing a name in the table's last row makes: a length with no expression.
        const row: Prepared = {
          start() {
            // Onshape renames a new variable whose name is taken: cadflow refuses it instead.
            if (find(name)) throw new RangeError(`${studio} has a variable ${name} already.`);
            const message = make('partstudio.GBTUiVariableTableAddVariables', {
              elementId,
              referenceId: 'localVariableTable',
              names: [name],
              editDescription: `Create variable ${name} from variable table`,
            });
            return { description: String(message.editDescription), send: () => sendToTable(message) };
          },
          landed: () => find(name) !== undefined,
          strict: true,
          restored: restored(name),
        };
        return [row, ...(type === 'LENGTH' ? [] : [cellEdit(name, 'variableType', 'value', type)]), cellEdit(name, 'value', 'expression', expression)];
      }
      if ('set' in change) {
        if (!names.has(change.set)) throw fail('not-found', `${studio} has no variable ${change.set}. Its variables are ${listed()}.`);
        return [cellEdit(change.set, 'value', 'expression', change.expression)];
      }
      const name = change.delete;
      if (!names.has(name)) throw fail('not-found', `${studio} has no variable ${name}. Its variables are ${listed()}.`);
      names.delete(name);
      if (added.includes(name)) added.splice(added.indexOf(name), 1);
      // Onshape answers the same for a feature it does not have, so it counts once the row is gone
      // and its Variable feature with it: the build after it shows what used the variable failing.
      return [
        {
          start() {
            const feature = find(name)?.rowMetadata?.lastWritingFeatureNodeId;
            if (typeof feature !== 'string' || !feature) throw shapeless();
            const message = make('partstudio.GBTUiVariableTableDeleteVariable', {
              elementId,
              referenceId: 'localVariableTable',
              variableFeatureNodeId: feature,
              editDescription: `Delete variable ${name}`,
            });
            return { description: String(message.editDescription), send: () => sendToTable(message) };
          },
          landed: () => find(name) === undefined && !studioFeatures().some((n) => featureParameter(n, 'name')?.value === name),
          strict: true,
          restored: restored(name),
        },
      ];
    });
  }
  // The table's answer says whether Onshape took an edit. A new row it had to rename is still made,
  // so the step's take-back finds it in the undo list.
  async function sendToTable(message: Msg): Promise<void> {
    const answer = ((await send(message)) ?? {}) as { message?: unknown; allEditsFailed?: unknown };
    const said = typeof answer.message === 'string' ? answer.message : '';
    if (answer.allEditsFailed === true || said) throw fail('rejected', `Onshape refused it: ${said || 'nothing was changed'}`);
  }

  // Takes back what a failed step made, with Onshape's own undo: only the changes it knows it made,
  // only while their entries are the newest in the undo list, on top of the list as it was before,
  // and only when nothing else sent an edit from this tab during the step. Otherwise it leaves the
  // model as it is and says what is left, rather than guess whose an entry is.
  async function takeBack(made: string[], elementId: string, before: string[], by: string, foreign: () => boolean, sure: boolean, tab: string): Promise<void> {
    if (made.length === 0) return;
    const lists = use('undoList') as { undoStrings: string[] };
    const what = `${made.length} change${made.length === 1 ? '' : 's'}`;
    // A Variable Studio's changes are its table's own edits, which Onshape names itself.
    const where =
      tab === tabName.variableStudio
        ? "Onshape names each in its undo list as its variable table's own edits: Create variable, Edit table or Delete variable."
        : `Each ends with (${by}) in Onshape's undo list, but for a new or unpacked folder of instances, a configuration option added or deleted, a configuration input renamed or deleted, and an input passed through, which Onshape names in its own words.`;
    // Another edit is the reason to name first: an Assembly step stops on it.
    if (foreign())
      throw new Error(
        `Another edit was sent to Onshape from this tab during the step, so cadflow did not take back the ${what} it made, to keep from undoing it. ${where}`,
      );
    if (!sure)
      throw new Error(
        `Onshape did not show an earlier step in its undo list in time, so cadflow did not take back the ${what} this step made, to keep from undoing anything else. ${where}`,
      );
    const here = () => onTab(elementId);
    const ours = () => aligned(lists.undoStrings, made, before);
    // Onshape shows its undo list a moment after it answers.
    await until(() => !here() || ours(), 1500);
    if (!here()) throw new Error(`The tab on screen changed during the step, so cadflow did not take back the ${what} it made in that ${tab}. ${where}`);
    // Checked again here, right before the undo goes: an edit sent during the wait would otherwise be undone.
    if (foreign())
      throw new Error(
        `Another edit was sent to Onshape from this tab during the step, so cadflow did not take back the ${what} it made, to keep from undoing it. ${where}`,
      );
    if (!ours())
      throw new Error(`The undo list changed during the step, so cadflow did not take back the ${what} it made, to keep from undoing anything else. ${where}`);
    const undo = make('ui.GBTUiUndo', { undoSteps: made.length });
    undo.editDescription = undo.constructEditMessage('Undo', `${made.length} steps`);
    // Not another edit: the count stays true to what the person sent.
    sending.add(undo);
    sendToOnshape(use('documentController'), 'sendUndoRedo', undo, 'Undoing changes');
    if (!(await until(() => sameList(lists.undoStrings, before) && lists.undoStrings.length === before.length, 10_000))) {
      throw new Error(`cadflow could not take back the ${what} the step made. ${where}`);
    }
  }

  // Waits for an instant in which `settled` holds, looked at again on a task of its own, for at most
  // five seconds.
  async function quiet(settled: () => boolean): Promise<void> {
    const giveUp = Date.now() + 5000;
    for (;;) {
      if (!(await until(settled, Math.max(0, giveUp - Date.now())))) throw fail('busy', 'Onshape is still busy with an earlier change. Try again in a moment.');
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (settled()) return;
    }
  }

  function refuseOpenEdit(kind: Kind, el: Any & Node): void {
    if (kind === 'partStudio' && (call(use('featureListController'), 'getActiveFeatureController') || el.get('idEditingFeature'))) {
      throw fail('busy', 'A feature or sketch is open for editing in Onshape. Close it, then try again.');
    }
    if (kind === 'assembly' && (el.get('idEditingFeature') || el.get('isOperationInProgress'))) {
      throw fail('busy', 'A mate or other feature is open for editing in Onshape. Close it, then try again.');
    }
  }

  // Onshape's own undo or redo of one entry, the message its Ctrl+Z and Ctrl+Y send, so a step on
  // top is widened to the whole step just as theirs is. Answers the entries taken back or put back,
  // newest first, as the undo list shows them.
  async function undoOrRedo(which: 'undo' | 'redo', kind: Kind, target: string): Promise<{ entries: string[] }> {
    const where = tabName[kind];
    const done = which === 'undo' ? 'undone' : 'redone';
    if (!onTab(target)) throw fail('wrong-place', `The ${where} on screen changed before the ${which} was sent, so nothing was ${done}.`);
    if (documentModel().get('canEdit') !== true) throw fail('cannot-edit', `You can only view this document, so cadflow cannot ${which} in it.`);
    // As a step does: an undo sent while an edit is in flight would take back what the list does not
    // show yet, and in an Assembly the view must show the model first. Everything else is checked in
    // the instant it goes, since a dialog or an edit can come while it waits.
    // The same wait as a step's, which stops early when the tab changes.
    const ready = () => idle() && (kind !== 'assembly' || viewCurrent());
    await quiet(() => !onTab(target) || ready());
    if (!onTab(target)) throw fail('wrong-place', `The ${where} on screen changed before the ${which} was sent, so nothing was ${done}.`);
    refuseOpenEdit(kind, active());
    const lists = use('undoList') as { undoStrings: string[]; redoStrings: string[] };
    if ((which === 'undo' ? lists.undoStrings : lists.redoStrings).length === 0) throw fail('rejected', `There is nothing to ${which} in this ${where}.`);
    const [undoBefore, redoBefore] = [[...lists.undoStrings], [...lists.redoStrings]];
    const message = which === 'undo' ? make('ui.GBTUiUndo', { undoSteps: 1 }) : make('ui.GBTUiRedo', { redoSteps: 1 });
    message.editDescription = message.constructEditMessage(which === 'undo' ? 'Undo' : 'Redo', '1 step');
    sendToOnshape(use('documentController'), 'sendUndoRedo', message, which === 'undo' ? 'Undoing change' : 'Redoing change');
    // The widening, if any, ran inside the send.
    const steps = Number(which === 'undo' ? message.undoSteps : message.redoSteps);
    const entries = which === 'undo' ? undoBefore.slice(0, steps) : redoBefore.slice(0, steps).toReversed();
    const after = which === 'undo' ? undoBefore.slice(steps) : [...entries, ...undoBefore];
    // Onshape shows its undo list before it answers, and before the view shows the model it left.
    if (!(await until(() => sameList(lists.undoStrings, after) && lists.undoStrings.length === after.length && ready(), 10_000))) {
      throw fail('failed', `Onshape did not show the ${which} in its undo list in time. Look at the model before you try again.`);
    }
    return { entries };
  }

  async function runStep(
    kind: Kind,
    plan: PlannedChange[] | PlannedAssemblyChange[] | PlannedStudioChange[],
    target: string,
    by: string,
    progress: (done: number, of: number) => void,
    more?: StepMore,
  ): Promise<StepResult> {
    if (documentModel().get('canEdit') !== true) throw fail('cannot-edit', 'You can only view this document, so cadflow cannot change it.');
    const where = tabName[kind];
    // The step was asked for in the tab that was on screen then; a step that waited its turn may find another, or none.
    if (!onTab(target)) throw fail('wrong-place', `The ${where} on screen changed before the step was sent, so nothing was changed.`);
    const el = active();
    const elementId = String(el.get('elementId'));
    // A dialog open in Onshape would take the step's changes into its own edit.
    const editOpen = () => refuseOpenEdit(kind, el);
    editOpen();
    if (kind === 'partStudio') {
      // Onshape loads its feature specs a while after the Part Studio shows.
      const specs = use('featureSpecLookup');
      if (
        has(specs, 'getAreFeatureSpecsLoadedForCurrentElement') &&
        !(await until(() => call(specs, 'getAreFeatureSpecsLoadedForCurrentElement') === true, 15_000))
      ) {
        throw fail('busy', 'Onshape is still loading the Part Studio. Try again in a moment.');
      }
    }
    workedOut.clear();
    // What each id and ref of the step names. `kind` marks a configuration input or a folder.
    const known = new Map<string, { featureId: string; type: string; namespace?: string; kind?: 'input' | 'folder'; ref?: true }>();
    const knownInAssembly = new Map<string, Known>();
    const added: string[] = [];
    // Every change is checked and built before the first is sent.
    // An Assembly step reads what it needs from Onshape here; a Part Studio's is planned once no
    // call waits, below, from the feature list as every edit sent so far left it.
    const inAssembly = kind === 'assembly' ? insertables(elementId, 'assembly') : undefined;
    // One for the whole step, so each read it makes is made once, whatever part asks for it.
    const inPartStudio = kind === 'partStudio' ? insertables(elementId, 'partStudio') : undefined;
    let prepared = kind === 'assembly' ? await prepareAssembly(plan as PlannedAssemblyChange[], elementId, by, knownInAssembly, added, inAssembly) : [];
    // A Variable Studio's step reads its table afresh, and is planned from it once no call waits.
    if (kind === 'variableStudio') await variableTables(elementId, true);
    // A reference's configuration names the other Part Studio's inputs and options by id or name,
    // as an insert does: they are read before each part of the step and given to the edit by id. A
    // feature an earlier change in the same part adds is not there yet, so its reference takes ids.
    const named = (changes: PlannedChange[], insertable: ReturnType<typeof insertables>) =>
      Promise.all(
        changes.map(async (change) => {
          if (!('edit' in change)) return change;
          // The feature by its ref, its id, or the one name it shows, as preparing the edit finds it.
          const byName = known.has(change.edit) ? [] : features().filter((n) => shownName(n) === change.edit);
          const found = nodeOf(known.get(change.edit)?.featureId ?? change.edit) ?? (byName.length === 1 ? byName[0] : undefined);
          if (!found) return change;
          const held = (found.get('featureMsg') as Msg).parameters as Msg[];
          const parameters = { ...change.parameters };
          const asks: (() => Promise<void>)[] = [];
          for (const [id, value] of Object.entries(change.parameters)) {
            const reference = held.find((p) => p.parameterId === id);
            if (
              !('lookup' in value) ||
              !reference?.getMessageName().startsWith('bsedit.GBTMParameterReference') ||
              !Array.isArray(reference.configuration) ||
              !reference.namespace
            )
              continue;
            const owner = `${String(found.get('featureType'))}'s ${id}`;
            const unread = () => fail('invalid-args', `cadflow cannot read the inputs of the Part Studio ${owner} points at, so it cannot set them.`);
            const specs = await insertable.referencedInputs(String(reference.namespace)).catch((error: unknown) => {
              throw (error as { code?: unknown }).code === 'rejected' ? unread() : error;
            });
            if (!Array.isArray(specs)) throw unread();
            parameters[id] = { lookup: Object.fromEntries(valuesFor(owner, described(specs), value.lookup)) };
            asks.push(async () => {
              await workOut(elementId, specs, value.lookup);
              valuesFor(owner, described(specs), value.lookup);
            });
          }
          const edit = { ...change, parameters };
          if (asks.length > 0)
            checks.set(edit, async () => {
              for (const ask of asks) await ask();
            });
          return edit;
        }),
      );
    // What a Part Studio inserts is looked up here too; the rest of its step does not depend on it. One
    // in a configuration that can name a variable is looked up as it starts, once the variable is there.
    const insertsOf = async (changes: PlannedChange[], insertable: ReturnType<typeof insertables>) => {
      const inserts = new Map<PlannedChange, Insertable | (() => Promise<Insertable>)>();
      for (const change of changes) {
        if (!('insert' in change)) continue;
        const { from, part, configuration } = change.insert;
        const find = () => insertable(from, part, configuration);
        const names = Object.values(configuration ?? {}).some((value) => typeof value === 'string' && value.includes('#'));
        inserts.set(change, names ? find : await find());
      }
      return inserts;
    };
    let inserts: Awaited<ReturnType<typeof insertsOf>> = new Map();
    if (kind === 'partStudio') {
      const insertable = inPartStudio!;
      inserts = await insertsOf(plan as PlannedChange[], insertable);
      plan = await named(plan as PlannedChange[], insertable);
    }
    // Read once for the whole step, whatever number of parts it comes in.
    const libraries = reads('material libraries');
    const fromLibraries = kind === 'partStudio' ? await libraryMaterials(plan as PlannedChange[], libraries) : new Map<PlannedChange, LibraryMaterial>();
    // A mate or feature that fails to build, which did not before, makes the step refused.
    const failingNow = kind === 'partStudio' ? failing : kind === 'assembly' ? failingInAssembly : studioFailing;
    const nameOf = (id: string) => {
      if (kind === 'variableStudio') return studioFeatureName(id);
      if (kind === 'assembly') {
        const found = featureNode(id);
        if (found) return [String(found.name_ ?? id), String(found.regenErrorMsg ?? '')];
        // A pattern or mirror, by the tree's own name and message for it.
        const node = assembly().tree.get(id) as { displayName?: unknown; status?: { statusMsg?: unknown } } | undefined;
        return [String(node?.displayName ?? id), String(node?.status?.statusMsg ?? '')];
      }
      const found = nodeOf(id)!;
      return [shownName(found), String(found.get('regenErrorMsg') ?? '')];
    };
    const made: string[] = [];
    const madeBy: Prepared[] = [];
    // The strict changes the part list has shown, so a take-back knows the list caught up with each.
    const seen = new Set<Prepared>();
    // A Variable Studio's changes Onshape refused but listed, which may never show, each with the
    // count of tables pushed at its refusal: it counts as seen once the server pushes another.
    const refused = new Map<Prepared, number>();
    const lists = use('undoList') as { undoStrings: string[] };
    // An edit in flight shows in the undo list only once Onshape answers it, so the step takes the
    // list as it starts in the same instant it sees no call waiting.
    // An Assembly step reads the 3D view too, so it starts only in an instant the view also shows
    // the model as it is. Every edit and undo from this tab is a call, and Onshape sends the new
    // version and display data before it answers, so once none waits the view can catch up.
    await quiet(() => !onTab(elementId) || (idle() && (kind !== 'assembly' || viewCurrent())));
    // The changes are planned from the tab on screen, which must still be the step's.
    if (!onTab(elementId)) throw fail('wrong-place', `The ${where} on screen changed before the step was sent, so nothing was changed.`);
    // A dialog Onshape opened while the step waited, such as from its toolbar, shows by now.
    editOpen();
    const kept = { parts: new Map<string, string>(), variables: new Map<string, string>() };
    if (kind === 'partStudio') prepared = prepare(plan as PlannedChange[], elementId, by, known, inserts, fromLibraries, kept);
    // The studio's variables by name, as the step's changes leave them.
    const studioNames = new Set(kind === 'variableStudio' ? rowsOf(elementId).map((row) => row.Id) : []);
    const studioAtStart = new Map([...studioNames].map((name) => [name, rowState(elementId, name)]));
    if (kind === 'variableStudio') prepared = prepareStudio(plan as PlannedStudioChange[], elementId, studioNames, studioAtStart, added);
    const before = [...lists.undoStrings];
    const othersAtStart = others;
    const failingBefore = failingNow();
    const saidBefore = kind === 'partStudio' ? errorsSaid(elementId) : null;
    const sure = !unsure.has(elementId);
    const foreign = () => others !== othersAtStart;
    // Reading what a change needs can take a while: another edit sent meanwhile stops the step
    // before this one goes or is passed over, as what it read may already be gone.
    const still = (opened = false) => {
      if (!onTab(elementId)) throw fail('wrong-place', 'The tab on screen changed during the step.');
      if (kind !== 'assembly' || !foreign()) return;
      const canceled = 'cadflow canceled the change it had opened';
      if (made.length > 0) throw fail('failed', opened ? `${canceled} and sent nothing more.` : 'cadflow sent nothing more.');
      throw fail('failed', `Another edit was sent from this tab during the step, so ${opened ? `${canceled}.` : 'cadflow sent nothing.'}`);
    };
    // Whether the model shows a change; a look that fails is not yet a showing.
    const shown = async (pending: Prepared) => {
      try {
        return await pending.landed();
      } catch {
        return false;
      }
    };
    // What the step has added so far, by id and by ref.
    const result = (): StepResult => {
      // A variable is known by its name, which needs no ref.
      if (kind === 'variableStudio') return { added: [...added], refs: {} };
      if (kind === 'assembly')
        return {
          added: [...added],
          refs: Object.fromEntries([...knownInAssembly].filter(([, value]) => value.id !== undefined).map(([key, value]) => [key, value.id!])),
        };
      // Only added features are known by more than their id: by their ref, if they have one. An input's
      // ref may be its id, which Onshape makes from its name.
      const refs = Object.fromEntries([...known].filter(([key, value]) => key !== value.featureId || value.ref).map(([key, value]) => [key, value.featureId]));
      return { added: [...new Set([...known.values()].filter((value) => value.kind !== 'input').map((value) => value.featureId))], refs };
    };
    const stopped = (done: number, of: number) => fail('canceled', done === 0 ? 'Stopped before the first change.' : `Stopped after ${done} of ${of} changes.`);
    // A step in parts asks the package's function for its next part with what the last one added,
    // and waits for it no longer than a minute, or until the person stops the step. Once the
    // package has sent the part, the time the person takes to allow it is not the package's.
    const nextPart = async (part: StepResult, done: number): Promise<PlannedChange[] | PlannedAssemblyChange[] | PlannedStudioChange[] | null> => {
      if (stopAsked) throw stopped(done, done);
      let timer: ReturnType<typeof setTimeout> | undefined;
      let settled = false;
      // A part the person refused gives the package back only the rest of its minute.
      let left = 60_000;
      let since = 0;
      const answer = await new Promise<unknown>((resolve, reject) => {
        const wait = () => {
          since = performance.now();
          timer = setTimeout(() => resolve(late), left);
        };
        wait();
        wake = () => resolve(halted);
        const hold = () => {
          clearTimeout(timer);
          left = Math.max(0, left - (performance.now() - since));
          return () => void (settled || wait());
        };
        Promise.resolve()
          .then(() => more!(part, hold))
          .then(resolve, reject);
      })
        .catch((error: unknown) => {
          throw fail('failed', error instanceof Error ? error.message : String(error));
        })
        .finally(() => {
          settled = true;
          clearTimeout(timer);
          wake = undefined;
        });
      if (answer === halted || stopAsked) throw stopped(done, done);
      if (answer === late) throw fail('failed', 'The package sent no more changes, nor ended the step, within a minute.');
      if (answer === null) return null;
      const given = answer as { plan?: unknown; error?: { code?: unknown; message?: unknown } };
      if (given.error) throw fail(String(given.error.code), String(given.error.message));
      if (!Array.isArray(given.plan)) throw fail('failed', 'The package sent changes cadflow cannot read.');
      return given.plan as PlannedChange[] | PlannedAssemblyChange[] | PlannedStudioChange[];
    };
    // Every part's changes, for the check at the end.
    const all: Prepared[] = [];
    let offset = 0;
    // What earlier parts answered, so each part answers only what it added itself.
    let answered: StepResult = { added: [], refs: {} };
    progress(0, prepared.length);
    try {
      for (;;) {
        all.push(...prepared);
        const total = offset + prepared.length;
        for (const [at, pending] of prepared.entries()) {
          const index = offset + at;
          if (stopAsked) throw stopped(index, total);
          if (!onTab(elementId)) throw fail('wrong-place', 'The tab on screen changed during the step.');
          let started: Started | null = null;
          let versionBefore = '';
          let halted: unknown;
          try {
            try {
              started = await pending.start();
            } catch (error) {
              // What a change read may be gone because the tab on screen changed while it read.
              if (!onTab(elementId)) throw fail('wrong-place', 'The tab on screen changed during the step.');
              throw error;
            }
            // Reading what a change needs can wait on Onshape: the tab on screen may have changed, or the
            // person asked to stop, meanwhile.
            still();
            if (started && stopAsked) throw (halted = stopped(index, total));
            // A change the model already shows sends nothing, and is done all the same.
            if (!started) {
              progress(index + 1, total);
              continue;
            }
            versionBefore = modelVersion();
            await started.send(still);
          } catch (error) {
            if (error === halted) throw error;
            // Onshape can refuse a change and still put it in its undo list, as it does a mate value it
            // cannot apply, and sends the list before its answer: that entry is taken back with the step.
            if (started && sure && !foreign() && aligned(lists.undoStrings, [...made, started.description], before)) {
              made.push(started.description);
              madeBy.push(pending);
              if (kind === 'variableStudio' && error instanceof Failure && codeOf(error) === 'rejected') refused.set(pending, tablePushes(elementId));
            }
            throw error instanceof Failure ? fail(codeOf(error), `Change ${index + 1}: ${error.message}`) : error;
          }
          // Made when the model shows it, or when its entry is the newest in the undo list.
          const ahead = [...made, started.description];
          // The undo list is evidence only while nothing else was sent from this tab.
          // A look that fails is not yet a showing: the undo list can still show the change was made.
          const looks = () => shown(pending);
          const evidence = () => sure && !foreign() && aligned(lists.undoStrings, ahead, before);
          if (kind === 'assembly') {
            // An Assembly's tree and 3D view trail its undo list, and the next change and the step's
            // answer read them, so a change counts only once the model shows it. One the undo list
            // shows but the model never does is the step's to take back, and the step fails.
            // It counts once its own read-back holds and the 3D view shows a version of the model
            // this write made, as a mate moves instances the view shows only once it catches up.
            // Another edit from this tab moves the model's version too, so then which version shows
            // this change cannot be told, and the step stops.
            if (!(await until(async () => foreign() || ((await looks()) && viewShowsAfter(versionBefore)), 5000)) || foreign()) {
              const other = foreign();
              // Whether it was made, so what is left is told truly: with another edit about, only the
              // model can say.
              const showing = other ? await until(looks, 5000) : (await looks()) || evidence();
              if (!showing)
                throw fail(
                  other ? 'failed' : 'rejected',
                  `Change ${index + 1}: ${other ? 'another edit was sent from this tab during the step, and Onshape did not show this change, so cadflow cannot tell whether it was made.' : 'Onshape answered, but did not make the change.'}`,
                );
              made.push(started.description);
              madeBy.push(pending);
              // With another edit about, take-back says why it leaves the step's changes.
              throw fail(
                other ? 'failed' : 'rejected',
                other ? `Change ${index + 1} was made.` : `Change ${index + 1}: Onshape made the change, but did not show it in time.`,
              );
            }
          } else if (pending.strict) {
            // Counts once the model shows it, so the next change and the next step read it as it is. One
            // the undo list shows but the model never does is the step's to take back, and the step fails.
            // Whether the undo list showed it is kept as it is seen: another edit can change it later.
            let listed = false;
            const shows = await until(async () => {
              listed ||= evidence();
              return !onTab(elementId) || (await looks());
            }, 5000);
            if (!onTab(elementId)) {
              if (listed) {
                made.push(started.description);
                madeBy.push(pending);
              }
              throw fail(
                'failed',
                listed
                  ? 'The tab on screen changed during the step.'
                  : `The tab on screen changed during the step, after change ${index + 1} was sent, so cadflow cannot tell whether it was made. Look at that tab's undo list.`,
              );
            }
            if (shows) seen.add(pending);
            if (!shows) {
              // With another edit sent from this tab, the undo list cannot say whether it was made.
              if (!listed && foreign())
                throw fail(
                  'failed',
                  `Change ${index + 1}: another edit was sent from this tab during the step, and Onshape did not show this change, so cadflow cannot tell whether it was made.`,
                );
              // Onshape can show the undo list a moment after the wait above: a bounded look more.
              listed ||= await until(evidence, 1500);
              if (!listed) {
                throw foreign()
                  ? fail(
                      'failed',
                      `Change ${index + 1}: another edit was sent from this tab during the step, and Onshape did not show this change, so cadflow cannot tell whether it was made.`,
                    )
                  : fail('rejected', `Change ${index + 1}: Onshape answered, but did not make the change.`);
              }
              made.push(started.description);
              madeBy.push(pending);
              throw fail('rejected', `Change ${index + 1}: Onshape made the change, but did not show it in time.`);
            }
          } else if (pending.showsFirst) {
            // Counts once the configuration shows it, so the change after it reads it there. One the undo
            // list shows but the configuration never does is the step's to take back.
            if (!(await until(looks, 5000))) {
              // With another edit sent from this tab, the undo list cannot say whether it was made.
              if (foreign())
                throw fail(
                  'failed',
                  `Change ${index + 1}: another edit was sent from this tab during the step, and Onshape did not show this change, so cadflow cannot tell whether it was made.`,
                );
              if (!evidence()) throw fail('rejected', `Change ${index + 1}: Onshape answered, but did not make the change.`);
              made.push(started.description);
              madeBy.push(pending);
              throw fail('rejected', `Change ${index + 1}: Onshape made the change, but did not show it in time.`);
            }
          } else {
            // The undo list alone counts once the model's version has moved too, so a read right after
            // sees the change. One the undo list shows but the model never does is the step's to take
            // back. Whether the undo list showed it is kept as it is seen: another edit can change it later.
            let listed = false;
            const shows = await until(async () => {
              listed ||= evidence();
              return (await looks()) || (listed && modelVersion() !== versionBefore);
            }, 2000);
            if (!shows) {
              if (!listed && foreign())
                throw fail(
                  'failed',
                  `Change ${index + 1}: another edit was sent from this tab during the step, and Onshape did not show this change, so cadflow cannot tell whether it was made.`,
                );
              if (!listed) throw fail('rejected', `Change ${index + 1}: Onshape answered, but did not make the change.`);
              made.push(started.description);
              madeBy.push(pending);
              throw fail('rejected', `Change ${index + 1}: Onshape made the change, but did not show it in time.`);
            }
          }
          made.push(started.description);
          madeBy.push(pending);
          progress(index + 1, total);
        }
        offset = total;
        if (!more) break;
        const whole = result();
        const part = {
          added: whole.added.filter((id) => !answered.added.includes(id)),
          refs: Object.fromEntries(Object.entries(whole.refs).filter(([key]) => !Object.hasOwn(answered.refs, key))),
        };
        answered = whole;
        let next = await nextPart(part, offset);
        if (next === null) break;
        // A ref names one thing for the whole step, as it does within one part.
        for (const [at, change] of (next as object[]).entries()) {
          const ref = (Object.values(change)[0] as { ref?: unknown } | undefined)?.ref;
          if (typeof ref === 'string' && Object.hasOwn(whole.refs, ref))
            throw fail('invalid-args', `Change ${at + 1} of this part gives the ref ${ref}, which an earlier part gave already.`);
        }
        // The next part is planned as the first was, from the model as the step and the reads left it.
        world.need(`${kind}.change`, extrasFor(kind, next));
        if (!onTab(elementId)) throw fail('wrong-place', 'The tab on screen changed during the step.');
        if (kind === 'assembly') prepared = await prepareAssembly(next as PlannedAssemblyChange[], elementId, by, knownInAssembly, added, inAssembly);
        let nextInserts: typeof inserts = new Map();
        if (kind === 'partStudio') {
          const insertable = inPartStudio!;
          nextInserts = await insertsOf(next as PlannedChange[], insertable);
          next = await named(next as PlannedChange[], insertable);
        }
        const nextMaterials = kind === 'partStudio' ? await libraryMaterials(next as PlannedChange[], libraries) : new Map<PlannedChange, LibraryMaterial>();
        await quiet(() => !onTab(elementId) || (idle() && (kind !== 'assembly' || viewCurrent())));
        if (!onTab(elementId)) throw fail('wrong-place', 'The tab on screen changed during the step.');
        editOpen();
        if (kind === 'partStudio') prepared = prepare(next as PlannedChange[], elementId, by, known, nextInserts, nextMaterials, kept);
        if (kind === 'variableStudio') prepared = prepareStudio(next as PlannedStudioChange[], elementId, studioNames, studioAtStart, added);
        progress(offset, offset + prepared.length);
      }
      const failingAfter = [...failingNow()].filter((id) => !failingBefore.has(id)).map(nameOf);
      if (failingAfter.length > 0) {
        const why = failingAfter.map(([name, message]) => `${name}: ${message || 'it fails to build.'}`);
        const said = kind === 'partStudio' ? await scriptErrors(elementId, saidBefore) : [];
        throw fail('rejected', `Onshape could not build the result. ${[...why, ...said].join(' ')}`);
      }
    } catch (error) {
      // A strict change taken back must be seen in the part list before its undo is: the list can show
      // both while the undo is sent, so it is looked at from now until the step answers.
      const strict = madeBy.filter((pending) => pending.strict);
      const look = () => {
        if (!onTab(elementId)) return;
        for (const pending of strict) {
          try {
            if (!seen.has(pending) && (tablePushes(elementId) > (refused.get(pending) ?? Infinity) || pending.landed() === true)) seen.add(pending);
          } catch {
            // A part the list does not hold now is not seen yet.
          }
        }
      };
      const looking = strict.length > 0 ? setInterval(look, 20) : undefined;
      try {
        const beforeUndo = modelVersion();
        await takeBack(made, elementId, before, by, foreign, sure, where);
        // Onshape shows its undo list before the model it undid, so the step answers only once the
        // model shows the undo. In an Assembly that is once the undo's call is answered and the 3D
        // view shows the model's version, as Onshape sends both before it answers; if it never
        // does, the answer says so. In a Part Studio or a Variable Studio, once no change still shows
        // and every feature that built before the step builds again, or after a while: the list
        // shows what the undo put back before Onshape has built the model again. A Part Studio
        // waits first for the model's version to show the undo; one that never does, the answer
        // says so.
        if (made.length > 0 && kind === 'assembly' && !(await until(() => idle() && viewCurrent(), 5000))) {
          throw new Error(
            `cadflow sent Onshape's undo for the ${made.length} change${made.length === 1 ? '' : 's'} the step made, but Onshape has not shown it yet. Look at the model before you change it again.`,
          );
        }
        // A strict change taken back counts as undone once the part list, in this tab, has shown it and
        // then the part as it was: one it never showed would look undone before the undo arrives.
        const parts = strict.some((pending) => !pending.onFeatureList);
        const [list, what] = kind === 'variableStudio' ? ['variable table', 'variables'] : parts ? ['part list', 'parts'] : ['feature list', 'features'];
        const restored = () => {
          if (!onTab(elementId))
            throw new Error(`The tab on screen changed before Onshape's ${list} showed the undo. Look at the ${what} before you change them again.`);
          look();
          // A Variable Studio's table is as the step found it once no row is left that it did not have,
          // such as a new row Onshape renamed.
          const noneNew = kind !== 'variableStudio' || rowsOf(elementId).every((row) => studioAtStart.has(row.Id));
          return noneNew && strict.every((pending) => seen.has(pending) && (pending.restored?.() ?? true));
        };
        if (strict.length > 0 && !(await until(restored, 15_000))) {
          throw new Error(
            `cadflow sent Onshape's undo for the ${made.length} change${made.length === 1 ? '' : 's'} the step made, but Onshape's ${list} has not shown it yet. Look at the ${what} before you change them again.`,
          );
        }
        const loose = madeBy.filter((pending) => !pending.strict);
        // Another tab's features say nothing of this one.
        const builds = () => !onTab(elementId) || [...failingNow()].every((id) => failingBefore.has(id));
        if (made.length > 0 && kind !== 'assembly') {
          // In a Part Studio, Onshape sends the model before it answers the undo: once it has, a read sees the undo.
          if (kind === 'partStudio' && !(await until(() => !onTab(elementId) || (idle() && modelVersion() !== beforeUndo), 5000))) {
            throw new Error(
              `cadflow sent Onshape's undo for the ${made.length} change${made.length === 1 ? '' : 's'} the step made, but Onshape has not shown it yet. Look at the features before you change them again.`,
            );
          }
          await until(async () => (await Promise.all(loose.map(shown))).every((shown) => !shown) && builds(), 3000);
        }
      } catch (left) {
        // Part of the step stays: the call fails, with what went wrong first and what is left.
        throw fail('failed', `${error instanceof Error ? error.message : String(error)} ${(left as Error).message}`);
      } finally {
        clearInterval(looking);
      }
      if (error instanceof Failure && codeOf(error) === 'canceled')
        throw fail('canceled', `${error.message} ${made.length > 0 ? 'cadflow took them back.' : 'Nothing was changed.'}`);
      throw error;
    }
    await remember(elementId, made, before, othersAtStart);
    return result();
  }

  // An instance's configuration, read with the same message an Assembly step reads it with.
  async function readConfiguration(args: Record<string, unknown>): Promise<unknown> {
    try {
      allClasses();
    } catch {
      throw new Missing("Onshape's message classes were not found.");
    }
    const instanceId = args.instance;
    if (typeof instanceId !== 'string') throw new RangeError("Give assembly.configuration an instance's name or id, as assembly.tree gives them.");
    const id = inAssembly(instanceId, ['instance'], ['instance', 'instances']);
    if (!isInstance(id)) throw new RangeError(`${instanceId} is not an instance at the top of this Assembly or in one of its folders.`);
    const { inputs, values } = await configurationOf(String(active().get('elementId')), id);
    return { inputs, values };
  }

  // A mate's values, in millimeters and degrees, read as a step reads them once the 3D view shows the
  // model as it is.
  async function readMateValues(args: Record<string, unknown>): Promise<unknown> {
    const mate = args.mate;
    if (typeof mate !== 'string') throw new RangeError("Give assembly.mateValues a mate's name or id, as assembly.tree gives them.");
    const id = inAssembly(mate, ['mate'], ['mate', 'mates']);
    mateNamed(id);
    await quiet(() => idle() && viewCurrent());
    const { values } = await mateValuesOf(String(active().get('elementId')), id);
    const words = ['x', 'y', 'z', 'angle'];
    // Rounded to a nanometer and a billionth of a degree, so 90 degrees reads as 90.
    return Object.fromEntries(
      Object.entries(values).map(([dof, value]) => [
        words[Number(dof)]!,
        dof === '3' ? Number(((value * 180) / Math.PI).toFixed(9)) : Math.round(value * 1e6) / 1e3,
      ]),
    );
  }

  // A mate's or mate connector's definition, which the tab does not keep.
  async function definitionOf(elementId: string, featureId: string): Promise<Msg> {
    const node = featureNode(featureId);
    if (!node) throw fail('rejected', `${featureId} is no longer in the Assembly.`);
    const answer = (await send(make('ui.assembly.GBTUiAssemblyTreeItemDefinitionRequest', { elementId, nodeId: String(node.nodeId) }))) as {
      node?: Msg;
    } | null;
    if (!answer?.node || !Array.isArray(answer.node.parameters)) throw shapeless();
    return answer.node;
  }
  const inferenceWords: Record<number, string> = {
    1: 'point',
    2: 'centroid',
    3: 'center',
    4: 'midpoint',
    5: 'axisTop',
    6: 'axisMiddle',
    7: 'axisBottom',
    11: 'loopCenter',
    12: 'virtualSharp',
  };
  const reorientWords: Record<string, string> = { PLUS_X: '+x', PLUS_Y: '+y', MINUS_X: '-x', MINUS_Y: '-y' };
  const rounded = (value: number) => Number(value.toFixed(9));
  // Where a query attaches, in the API's words. Onshape's answer leaves out the face, edge or vertex
  // of a query, so an id is there only when Onshape gives it.
  function placeOf(query: Msg | undefined): unknown {
    if (!query) return null;
    const path = query.path as string[];
    const kind = query.getMessageName();
    const ids = (query.deterministicIds as string[] | undefined) ?? [];
    // A face, edge or vertex, or a point on one, is named by its path inside a sub-assembly.
    const owner = path.length > 1 ? { path } : { instance: path.at(-1) };
    if (kind === 'assembly.GBTMIndividualQueryWithOccurrence') return { ...owner, ...(ids[0] ? { id: ids[0] } : {}) };
    const at = kind === 'assembly.GBTMInferenceQueryWithOccurrence' ? inferenceWords[Number(query.inferenceType)] : undefined;
    if (at) return { ...owner, at, ...(ids[0] ? { id: ids[0] } : {}), ...(query.secondDeterministicId ? { second: query.secondDeterministicId } : {}) };
    // The rest has a name only at the top.
    if (path.length > 1) return null;
    if (kind === 'assembly.GBTMPartStudioMateConnectorQuery') return { ...owner, partConnector: query.featureId };
    if (kind === 'assembly.GBTMFeatureQueryWithOccurrence') {
      if (query.featureId === 'Origin') return { assemblyOrigin: String(query.queryData).replace('ORIGIN_', '').toLowerCase() };
      return { ...(path.length > 0 ? owner : {}), connector: query.featureId };
    }
    if (kind === 'assembly.GBTMInferenceQueryWithOccurrence' && query.inferenceType === 0 && ids.length === 0) return { origin: path.at(-1) };
    return null;
  }
  const queriesIn = (node: Msg, id: string) => ((node.parameters as Msg[]).find((p) => p.parameterId === id)?.queries as Msg[] | undefined) ?? [];
  const parameterIn = (node: Msg, id: string) => (node.parameters as Msg[]).find((p) => p.parameterId === id);
  // A mate's side: the hidden connector Onshape made for it, read back to where it sits, or a mate
  // connector of the Assembly by its id.
  const sideOf = (node: Msg, query: Msg | undefined) => {
    const hidden = ((node.mateConnectors as Msg[] | undefined) ?? []).find((c) => c.featureId === query?.featureId);
    return hidden ? placeOf(queriesIn(hidden, 'originQuery')[0]) : placeOf(query);
  };
  function mateDetails(node: Msg, id: string, name: string): unknown {
    const type = String(node.featureType);
    if (type === 'geometryMate') {
      return {
        id,
        name,
        type: 'tangent',
        between: [placeOf(queriesIn(node, 'firstEntityQuery')[0]), placeOf(queriesIn(node, 'secondEntityQuery')[0])],
        flip: parameterIn(node, 'flipAlignment')?.value === true,
        propagate: parameterIn(node, 'autoExtend')?.value === true,
      };
    }
    if (type === 'widthMate') {
      const pair = (parameterId: string) => [0, 1].map((i) => sideOf(node, queriesIn(node, parameterId)[i]));
      return { id, name, type: 'width', tab: pair('tabMateConnectorsQuery'), width: pair('widthMateConnectorsQuery') };
    }
    const mateType = String(parameterIn(node, 'mateType')?.value);
    if (!Object.hasOwn(mateNumbers, mateType)) throw shapeless();
    const moved = parameterIn(node, 'mateOffsetEnabled')?.value === true;
    const offset = (['X', 'Y', 'Z'] as const).map((axis) =>
      moved && offers[`offset${axis}`]!.includes(mateType) ? rounded(amountOf(parameterIn(node, `mateOffsetDistance${axis}`))) : 0,
    );
    const turned = moved && offers.rotation!.includes(mateType) && amountOf(parameterIn(node, 'rotation')) !== 0;
    const limit = (prefix: string) => {
      const end = (suffix: string) => {
        const p = parameterIn(node, `${prefix}${suffix}`);
        return !p || p.isNull === true ? null : rounded(amountOf(p));
      };
      return { min: end('Min'), max: end('Max') };
    };
    let limits: Record<string, unknown> | null = null;
    if (parameterIn(node, 'limitsEnabled')?.value === true) {
      limits = {};
      for (const axis of ['x', 'y', 'z', 'angle'] as const) if (offers[axis]!.includes(mateType)) limits[axis] = limit(limitIds[axis]);
      const cone = parameterIn(node, 'limitEulerConeAngleMax');
      if (mateType === 'BALL' && cone && cone.isNull !== true) limits.cone = rounded(amountOf(cone));
    }
    const [first, second] = queriesIn(node, 'mateConnectorsQuery');
    return {
      id,
      name,
      type: typeWord(mateType),
      between: [sideOf(node, first), sideOf(node, second)],
      flip: parameterIn(node, 'primaryAxisAlignment')?.value === true,
      reorient: reorientWords[String(parameterIn(node, 'secondaryAxisAlignment')?.value)] ?? '+x',
      offset,
      rotation: turned
        ? { axis: String(parameterIn(node, 'rotationType')?.value).slice(-1).toLowerCase(), angle: rounded(amountOf(parameterIn(node, 'rotation'))) }
        : null,
      limits,
    };
  }
  function connectorDetails(node: Msg, id: string, name: string): unknown {
    const moved = parameterIn(node, 'transform')?.value === true;
    const realigned = parameterIn(node, 'realign')?.value === true;
    const axis = (parameterId: string) => {
      const found = placeOf(queriesIn(node, parameterId)[0]);
      return found ? { [parameterId === 'primaryAxisQuery' ? 'primary' : 'secondary']: found } : {};
    };
    return {
      id,
      name,
      on: placeOf(queriesIn(node, 'originQuery')[0]),
      offset: (['X', 'Y', 'Z'] as const).map((a) => (moved ? rounded(amountOf(parameterIn(node, `translation${a}`))) : 0)),
      rotation:
        moved && amountOf(parameterIn(node, 'rotation')) !== 0
          ? { axis: String(parameterIn(node, 'rotationType')?.value).slice(-1).toLowerCase(), angle: rounded(amountOf(parameterIn(node, 'rotation'))) }
          : null,
      flip: parameterIn(node, 'flipPrimary')?.value === true,
      reorient: reorientWords[String(parameterIn(node, 'secondaryAxisType')?.value)] ?? '+x',
      align: realigned ? { ...axis('primaryAxisQuery'), ...axis('secondaryAxisQuery') } : null,
      between: parameterIn(node, 'originType')?.value === 'BETWEEN_ENTITIES' ? placeOf(queriesIn(node, 'originAdditionalQuery')[0]) : null,
    };
  }
  // A mate's or mate connector's sides and settings, in the shapes `assembly.change` takes them.
  async function readFeature(name: 'assembly.mate' | 'assembly.connector', args: Record<string, unknown>): Promise<unknown> {
    const mates = name === 'assembly.mate';
    const given = args[mates ? 'mate' : 'connector'];
    const what = mates ? 'mate' : 'mate connector';
    if (typeof given !== 'string') throw new RangeError(`Give ${name} a ${what}'s name or id, as assembly.tree gives them.`);
    const id = inAssembly(given, [mates ? 'mate' : 'connector'], [what, `${what}s`]);
    const node = featureNode(id);
    const types = mates ? ['mate', 'geometryMate', 'widthMate'] : ['mateConnector'];
    if (!node || !types.includes(String(node.featureType))) throw new RangeError(`${given} is not a ${what}.`);
    const definition = await definitionOf(String(active().get('elementId')), id);
    return mates ? mateDetails(definition, id, String(node.name_)) : connectorDetails(definition, id, String(node.name_));
  }

  // Steps never overlap: Onshape's edits must never interleave.
  let queue: Promise<unknown> = Promise.resolve();
  const needs: Record<Kind, string[]> = {
    partStudio: ['messageClasses', 'documentController', 'featureListController', 'connection', 'featureSpecLookup', 'undoList'],
    assembly: ['messageClasses', 'assemblyClasses', 'documentController', 'treeController', 'connection', 'featureSpecLookup', 'undoList', 'assemblyView'],
    variableStudio: ['messageClasses', 'documentController', 'connection', 'undoList', 'variableRows'],
  };
  // Pieces only some changes need: the self-test looks for them too, and a missing one turns off
  // only the changes that need it.
  const extras: Record<Kind, string[]> = {
    partStudio: [
      'partProperties',
      'materialBuilder',
      'materialLibraries',
      'featureFolders',
      'configurationChanges',
      'references',
      'passThrough',
      'variableStudios',
      'sketchShapes',
      'sketchSlots',
      'sketchText',
      'splineFit',
    ],
    assembly: [
      'assemblyFolders',
      'assemblyFeatures',
      'assemblySuppression',
      'featureVisibility',
      'standardContent',
      'mateRelations',
      'replicates',
      'mateValues',
      'instanceUpdates',
      'instanceReplace',
      'mateConnectors',
      'tangentMates',
      'widthMates',
      'widthPoints',
      'partConnectors',
      'mateFolders',
      'mateMoves',
      'mateUnpacks',
    ],
    variableStudio: [],
  };
  const extrasFor = (kind: Kind, plan: unknown): string[] => {
    if (kind === 'variableStudio') return [];
    const changes = Array.isArray(plan) ? (plan as Record<string, unknown>[]) : [];
    const folders = changes.some((c) => 'folder' in c || 'unpack' in c || 'into' in c);
    if (kind === 'assembly') {
      const features = changes.some((c) => ['group', 'pattern', 'mirror'].some((k) => k in c));
      const suppression = changes.some((c) => 'suppress' in c);
      const standard = changes.some((c) => {
        const from = ((c.insert ?? c.with) as { from?: unknown } | undefined)?.from;
        return typeof from === 'object' && from !== null && 'standard' in from;
      });
      const updates = changes.some((c) => 'update' in c);
      const each = (key: string, piece: string) => (changes.some((c) => key in c) ? [piece] : []);
      // Which list a folder change acts on, and whether a side is a part's own connector, is known
      // only once the step is prepared, which uses the piece it needs before anything is sent.
      return [
        ...(features ? ['assemblyFeatures'] : []),
        ...(suppression ? ['assemblySuppression'] : []),
        ...each('relation', 'mateRelations'),
        ...each('replicate', 'replicates'),
        ...each('drive', 'mateValues'),
        ...each('replace', 'instanceReplace'),
        ...(standard ? ['standardContent'] : []),
        ...(updates ? ['instanceUpdates'] : []),
        ...each('connector', 'mateConnectors'),
        ...(changes.some((c) => (c.mate as { type?: unknown } | undefined)?.type === 'TANGENT') ? ['tangentMates'] : []),
        ...(changes.some((c) => (c.mate as { type?: unknown } | undefined)?.type === 'WIDTH') ? ['widthMates'] : []),
      ];
    }
    const parts = changes.filter((c) => 'part' in c);
    const material = (kind: string) => parts.some((c) => typeof c.material === 'object' && c.material !== null && kind in c.material);
    const custom = material('custom');
    const library = material('library');
    const passes = changes.some((c) => 'passThrough' in c);
    const configured = passes || changes.some((c) => ['addInput', 'addOption', 'renameInput', 'deleteInput', 'configuration'].some((k) => k in c));
    const studios = changes.some((c) => 'useVariableStudio' in c);
    const drawn = changes.flatMap((c) => {
      const sketch = c.sketch as { entities?: unknown; tools?: unknown } | undefined;
      return [...(Array.isArray(sketch?.entities) ? sketch.entities : []), ...(Array.isArray(sketch?.tools) ? sketch.tools : [])] as Record<string, unknown>[];
    });
    const draws = (...keys: string[]) => drawn.some((e) => keys.some((k) => k in e));
    return [
      ...(parts.length > 0 ? ['partProperties'] : []),
      ...(custom ? ['materialBuilder'] : []),
      ...(library ? ['materialLibraries'] : []),
      ...(folders ? ['featureFolders'] : []),
      ...(configured ? ['configurationChanges'] : []),
      ...(passes ? ['passThrough'] : []),
      ...(studios ? ['variableStudios'] : []),
      ...(draws('point', 'ellipse') ? ['sketchShapes'] : []),
      ...(draws('slot') ? ['sketchSlots'] : []),
      ...(draws('text') ? ['sketchText'] : []),
      ...(draws('spline') ? ['splineFit'] : []),
    ];
  };
  // The id of the tab of one of these kinds that a caller names by its name or id.
  const tabIdOf = (tab: string, of: Kind[], nouns: [string, string]) =>
    oneNamed(
      tab,
      (call(documentModel(), 'getElements') as Node[])
        .filter((t) => of.some((kind) => t.get('elementType') === tabType[kind]))
        .map((t) => ({ id: String(t.get('elementId')), name: String(t.get('name')) })),
      nouns,
      'This document',
    );

  // An undo or redo waits its turn after any step, and is not one: a step on top is widened as Ctrl+Z's is.
  function undoCall(name: 'onshape.undo' | 'onshape.redo', args: Record<string, unknown>): Promise<unknown> {
    const kind = placeNow()!;
    const { tab, elementId, workspaceId } = args;
    if (tab !== undefined && typeof tab !== 'string') throw fail('invalid-args', `Give ${name} the name or id of a tab, or no tab for the one on screen.`);
    if (tab !== undefined && tabIdOf(tab, kinds, ['tab', 'tabs']) !== elementId)
      throw fail(
        'wrong-place',
        `${name} works only in the tab on screen, and ${tab} is not on screen, so nothing was ${name === 'onshape.undo' ? 'undone' : 'redone'}. Open it, then call it again.`,
      );
    if (typeof elementId !== 'string')
      throw fail('wrong-place', `${name} works only in a Part Studio, an Assembly or a Variable Studio, and none was on screen when it was asked for.`);
    // As a step: another workspace has its tabs by the same ids.
    if (typeof workspaceId !== 'string') throw fail('wrong-place', `${name} works only in an open workspace, and none was open when it was asked for.`);
    const run = queue.then(async () => {
      stepWorkspace = workspaceId;
      try {
        return await undoOrRedo(name === 'onshape.undo' ? 'undo' : 'redo', kind, elementId);
      } finally {
        stepWorkspace = undefined;
      }
    });
    queue = run.catch(() => {});
    return run;
  }

  // Where a step goes, looked at when it is asked for, before any package hears of it, and again as
  // it runs. A step changes only the tab on screen. A tab given by its name or id must be that one: a
  // step never shows another tab, and never lands in the one on screen in its place.
  function aim(
    kind: Kind,
    { tab, elementId, workspaceId }: { tab?: unknown; elementId?: unknown; workspaceId?: unknown },
  ): { elementId: string; workspaceId: string } {
    const name = `${kind}.change`;
    const where = kind === 'assembly' ? 'an Assembly' : `a ${tabName[kind]}`;
    if (tab !== undefined && typeof tab !== 'string')
      throw fail('invalid-args', `Give ${name} the name or id of ${where} as its tab, or no tab for the one on screen.`);
    if (typeof tab === 'string') {
      if (tabIdOf(tab, [kind], [tabName[kind], `${tabName[kind]}s`]) !== elementId)
        throw fail('wrong-place', `${name} changes only the tab on screen, and ${tab} is not on screen, so nothing was changed. Open it, then send the step.`);
    }
    if (placeNow() !== kind) {
      world.need(name, ['documentModel', 'activeElement']);
      throw fail('wrong-place', `${name} works only in ${where}, and the tab on screen is not one.`);
    }
    // The step belongs to the tab on screen when it was asked for; without it, it goes nowhere.
    if (typeof elementId !== 'string') throw fail('wrong-place', `${name} works only in ${where}, and none was on screen when it was asked for.`);
    // And to the workspace open then: another workspace has its tabs by the same ids.
    if (typeof workspaceId !== 'string') throw fail('wrong-place', `${name} works only in an open workspace, and none was open when it was asked for.`);
    return { elementId, workspaceId };
  }

  function change(kind: Kind): ToolkitFunction {
    return {
      document: true,
      needs: (args) => [...needs[kind], ...extrasFor(kind, args.plan)],
      run(args) {
        const { plan, by, progress, more } = args as {
          plan: PlannedChange[] | PlannedAssemblyChange[] | PlannedStudioChange[];
          by?: unknown;
          progress?: unknown;
          more?: unknown;
        };
        const { elementId, workspaceId } = aim(kind, args);
        const run = queue.then(async () => {
          running = true;
          stopAsked = false;
          stepWorkspace = workspaceId;
          // How far the step has got goes to whoever asked, and a fault there never stops the step.
          const report = (done: number, of: number) => {
            try {
              if (typeof progress === 'function') progress(done, of);
            } catch {
              // Only the report is lost.
            }
          };
          try {
            return await runStep(
              kind,
              plan,
              elementId,
              typeof by === 'string' ? by : 'cadflow',
              report,
              typeof more === 'function' ? (more as StepMore) : undefined,
            );
          } finally {
            running = false;
            stopAsked = false;
            stepWorkspace = undefined;
          }
        });
        queue = run.catch(() => {});
        return run;
      },
    };
  }

  const kinds: Kind[] = ['partStudio', 'assembly', 'variableStudio'];
  const inAssemblyOnly: Place[] = ['assembly'];
  // Only the pieces an undo uses, by the place on screen: a broken one elsewhere leaves it working.
  const undoNeeds = () => {
    const kind = placeNow();
    return [
      'messageClasses',
      'documentController',
      'connection',
      'undoList',
      ...(kind === 'partStudio' ? ['featureListController'] : kind === 'assembly' ? ['assemblyView'] : []),
    ];
  };
  world.add({
    pieces: Object.fromEntries(
      Object.entries(finds).map(([piece, find]) => [
        piece,
        { places: kinds.filter((kind) => needs[kind].includes(piece) || extras[kind].includes(piece)), find },
      ]),
    ),
    functions: {
      'partStudio.change': change('partStudio'),
      'assembly.change': change('assembly'),
      'variableStudio.change': change('variableStudio'),
      // The runtime's look at where a step goes, before the model.changing chain and any ask.
      'step.aim': {
        own: true,
        document: true,
        needs: [],
        run({ change, ...where }) {
          const kind = kinds.find((k) => `${k}.change` === change);
          if (!kind) throw fail('invalid-args', `step.aim takes ${kinds.map((k) => `${k}.change`).join(', ')}, not ${String(change)}.`);
          aim(kind, where);
          return null;
        },
      },
      'step.stop': {
        own: true,
        needs: [],
        run() {
          if (running) stopAsked = true;
          wake?.();
          return { stopped: running };
        },
      },
      'assembly.configuration': { places: inAssemblyOnly, needs: ['documentController', 'connection'], run: readConfiguration },
      'assembly.mateValues': { places: inAssemblyOnly, needs: ['documentController', 'connection', 'assemblyView', 'mateValues'], run: readMateValues },
      'assembly.mate': { places: inAssemblyOnly, needs: ['documentController', 'connection'], run: (args) => readFeature('assembly.mate', args) },
      'assembly.connector': { places: inAssemblyOnly, needs: ['documentController', 'connection'], run: (args) => readFeature('assembly.connector', args) },
      'onshape.undo': { bound: 'tab', inTurn: true, places: kinds, needs: undoNeeds, run: (args) => undoCall('onshape.undo', args) },
      'onshape.redo': { bound: 'tab', inTurn: true, places: kinds, needs: undoNeeds, run: (args) => undoCall('onshape.redo', args) },
    },
  });
}
