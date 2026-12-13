// The toolkit inside an Onshape tab: the only code that names anything in Onshape's page.
// docs/internals/02_onshape.md says what it relies on and why.
//
// `onshapePage` runs in the page's own world, where Onshape's objects are. Electron copies the
// function there as text, so it must use nothing from outside its own body: no imports, no helpers
// from this file. Everything it gives back is plain data.

type ToolkitPlace = 'none' | 'onshape' | 'partStudio' | 'assembly' | 'variableStudio' | 'drawing';
export interface ToolkitCheck {
  piece: string;
  ok: boolean;
  message?: string;
}
export type ToolkitAnswer = { value: unknown } | { error: { code: string; message: string } };
/** What can be watched in Onshape's page: the selection, what is under the pointer, the model's version, and a feature's dialog opening. */
export type Watch = 'selection' | 'pointer' | 'model' | 'dialog';

export interface OnshapePage {
  /** Whether a document is open with its tab on screen, so the self-test can run. */
  ready(): boolean;
  /**
   * Looks for every piece the place on screen uses. With `commit`, a piece not found stays
   * off until the page loads again; without it, the test only looks, as while Onshape still loads.
   */
  selfTest(commit?: boolean): ToolkitCheck[];
  place(): ToolkitPlace;
  /** The id of the tab of the document on screen, or null before one is open. */
  element(): string | null;
  /** The id of the workspace open in the tab, or null before a document is open. */
  workspace(): string | null;
  /** Runs a toolkit function by name. Never throws. */
  call(name: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
  /**
   * Calls `fn` each time the watched thing changes, until the answer is called. Answers null, and
   * watches nothing, when the piece it needs is off. Never throws, and `fn` never runs inside
   * Onshape's own code: it is called on a task of its own.
   */
  watch(kind: Watch, fn: (data: unknown) => void): (() => void) | null;
}

export function onshapePage(options: { fail: string[] }, root: unknown = globalThis): OnshapePage {
  type Any = Record<string, unknown> & ((...args: unknown[]) => unknown);
  const any = root as Any;
  class Missing extends Error {}
  const isFunction = (value: unknown, ...names: string[]) =>
    typeof value === 'object' && value !== null && names.every((name) => typeof (value as Record<string, unknown>)[name] === 'function');
  const get = (model: unknown, key: string) => (model as { get: (key: string) => unknown }).get(key);

  // Each piece is one thing found in Onshape's page, with the shape it must have. A piece that is
  // not there, or not in that shape, is never guessed at.
  const pieces: Record<string, { places: ToolkitPlace[]; find: () => unknown }> = {
    documentModel: {
      places: ['onshape', 'partStudio', 'assembly', 'variableStudio', 'drawing'],
      find: () => {
        const model = (any.btTs as Any | undefined)?.ui as Any | undefined;
        const found = ((model?.model as Any)?.document as Any)?.Model as Any | undefined;
        const document = typeof found?.getOpenDocumentModel === 'function' ? (found.getOpenDocumentModel as () => unknown)() : undefined;
        if (document == null) throw new Missing('Not found.');
        if (!isFunction(document, 'get', 'getActiveElement')) throw new Missing('Found, but not in the shape cadflow expects.');
        return document;
      },
    },
    activeElement: {
      places: ['onshape', 'partStudio', 'assembly', 'variableStudio', 'drawing'],
      find: () => {
        const element = (use('documentModel') as { getActiveElement: () => unknown }).getActiveElement();
        if (element == null) throw new Missing('Not found.');
        if (!isFunction(element, 'get') || typeof get(element, 'elementId') !== 'string' || typeof get(element, 'elementType') !== 'number') {
          throw new Missing('Found, but not in the shape cadflow expects.');
        }
        return element;
      },
    },
    featureList: {
      places: ['partStudio'],
      find: () => {
        const nodes = (use('activeElement') as { nodes?: unknown }).nodes;
        const fits = (node: unknown) =>
          isFunction(node, 'get') && typeof get(node, 'featureId') === 'string' && typeof get(node, 'name') === 'string' && typeof get(node, 'hasRegenError') === 'number';
        if (!Array.isArray(nodes)) throw new Missing('Not found.');
        if (!nodes.every(fits)) throw new Missing('Found, but not in the shape cadflow expects.');
        return nodes;
      },
    },
    // The Part Studio's parts, as its part list holds them, hidden ones too.
    parts: {
      places: ['partStudio'],
      find: () => {
        const found = ((((any.btTs as Any | undefined)?.ui as Any | undefined)?.controller as Any | undefined)?.documentcontroller as Any | undefined)?.Controller as Any | undefined;
        const controller = typeof found?.getOpenDocumentController === 'function' ? (found.getOpenDocumentController as () => unknown)() : undefined;
        const list = isFunction(controller, 'getActivePartListController') ? (controller as { getActivePartListController: () => { partListModel?: unknown } | null }).getActivePartListController()?.partListModel : undefined;
        if (list == null) throw new Missing('Not found.');
        if (!isFunction(list, 'getPartsArray')) throw new Missing('Found, but not in the shape cadflow expects.');
        return list;
      },
    },
    // The canvas says which standard view it shows, once a turn has finished.
    shownView: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const canvas = (any.document as { querySelector?: (selector: string) => unknown } | undefined)?.querySelector?.('canvas#canvas');
        if (canvas == null) throw new Missing('Not found.');
        if (!isFunction(canvas, 'getAttribute')) throw new Missing('Found, but not in the shape cadflow expects.');
        return canvas;
      },
    },
    viewer: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const viewers = ((any.btTs as Any | undefined)?.graphics as Any | undefined)?.viewer as Any | undefined;
        const viewer = typeof viewers?.getActiveViewer === 'function' ? (viewers.getActiveViewer as () => unknown)() : undefined;
        if (viewer == null || typeof viewer !== 'object') throw new Missing('Not found.');
        return viewer;
      },
    },
    // Onshape's lists of what is selected and what is under the pointer (its preselection), each
    // with a stream of its changes. Onshape replaces a list on a reset, so each is looked up anew.
    selection: {
      places: ['partStudio', 'assembly'],
      find: () => list('getSelectionList'),
    },
    pointer: {
      places: ['partStudio', 'assembly'],
      find: () => list('getPreselectionList'),
    },
    // The tab of the document's version, which changes with every edit, by anyone, and every undo.
    modelVersion: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const element = use('activeElement');
        if (!isFunction(element, 'on', 'off') || get(element, 'microversionId') == null) throw new Missing('Found, but not in the shape cadflow expects.');
        return element;
      },
    },
    // The Assembly's tree, by path: an instance at the top by its id, a mate or mate connector by
    // `mateList.`, the folders of the mate list it is in and its feature id, and a mate's own
    // connectors under it.
    assemblyTree: {
      places: ['assembly'],
      find: () => {
        const tree = (use('activeElement') as { definition?: { assemblyTree?: { pathToNodes?: unknown } } }).definition?.assemblyTree?.pathToNodes;
        if (!(tree instanceof Map)) throw new Missing('Not found.');
        return tree;
      },
    },
    // Where each instance is, and whether it is fixed or hidden, as the 3D view shows it.
    occurrences: {
      places: ['assembly'],
      find: () => {
        const viewer = use('viewer');
        const managers = isFunction(viewer, 'getModelViewManagers') ? (viewer as { getModelViewManagers: () => unknown }).getModelViewManagers() : null;
        const manager = isFunction(managers, 'getManager') ? (managers as { getManager: () => { assemblies?: Record<string, { occurrences?: unknown }> } | null }).getManager() : null;
        if (manager?.assemblies == null) throw new Missing('Not found.');
        const found = manager.assemblies[String(get(use('activeElement'), 'elementId'))]?.occurrences;
        if (typeof found !== 'object' || found === null) throw new Missing('Found, but not in the shape cadflow expects.');
        return found;
      },
    },
    // What a Part Studio offers to add, as its feature list's specs describe each kind of feature.
    featureSpecs: {
      places: ['partStudio'],
      find: () => {
        const manager = (((any.btTs as Any | undefined)?.elements as Any | undefined)?.featureSpecs as Any | undefined)?.FeatureSpecManager as Any | undefined;
        const found = manager?.instance as { partStudioElementIdToFeatureSpecSet?: unknown } | undefined;
        if (found == null) throw new Missing('Not found.');
        if (typeof found.partStudioElementIdToFeatureSpecSet !== 'object' || found.partStudioElementIdToFeatureSpecSet === null) throw new Missing('Found, but not in the shape cadflow expects.');
        return found;
      },
    },
    // The configurations of the document's tabs, as Onshape's AngularJS service keeps them.
    configurations: {
      places: ['partStudio'],
      find: () => {
        const angular = any.angular as { element?: (at: unknown) => { injector?: () => { get: (name: string) => unknown } | undefined } } | undefined;
        const injector = typeof angular?.element === 'function' ? angular.element((any.document as { body?: unknown } | undefined)?.body).injector?.() : undefined;
        if (!injector) throw new Missing('Not found.');
        let service: unknown;
        try {
          service = injector.get('ConfigurationsService');
        } catch {
          throw new Missing('Not found.');
        }
        if (!isFunction(service, 'getElementConfiguration', 'getElementConfigurationPlainObject')) throw new Missing('Found, but not in the shape cadflow expects.');
        return service;
      },
    },
    // What the 3D view keeps of the Part Studio it last drew, which it has only once drawn: so the
    // piece is the manager, and a read waits for the Part Studio.
    partGeometry: {
      places: ['partStudio'],
      find: () => {
        const viewer = use('viewer');
        const managers = isFunction(viewer, 'getModelViewManagers', 'hasPendingBodiesToLoad') ? (viewer as { getModelViewManagers: () => unknown }).getModelViewManagers() : null;
        const manager = isFunction(managers, 'getManager') ? (managers as { getManager: () => unknown }).getManager() : null;
        if (manager == null || typeof manager !== 'object') throw new Missing('Not found.');
        if (!('displayedPartStudio' in manager)) throw new Missing('Found, but not in the shape cadflow expects.');
        return { viewer, manager };
      },
    },
    // What the 3D view keeps of an Assembly: where it placed each instance, and the Part Studio it
    // drew each instance's part from.
    assemblyGeometry: {
      places: ['assembly'],
      find: () => {
        const viewer = use('viewer');
        const managers = isFunction(viewer, 'getModelViewManagers', 'hasPendingBodiesToLoad') ? (viewer as { getModelViewManagers: () => unknown }).getModelViewManagers() : null;
        const manager = isFunction(managers, 'getManager') ? (managers as { getManager: () => unknown }).getManager() : null;
        if (manager == null || typeof manager !== 'object') throw new Missing('Not found.');
        if (!isFunction(manager, 'getPartStudioDataFromOccurrence') || typeof (manager as { assemblies?: unknown }).assemblies !== 'object' || (manager as { assemblies?: unknown }).assemblies === null) throw new Missing('Found, but not in the shape cadflow expects.');
        return { viewer, manager };
      },
    },
    // Where the 3D view draws each sketch's entities, once Onshape has solved them: the sketch's
    // own message keeps them where they were drawn. The Part Studio the view shows is looked up at
    // each read, so one not drawn yet when the self-test runs does not turn the read off.
    sketchGeometry: {
      places: ['partStudio'],
      find: () => {
        const viewer = use('viewer');
        const managers = isFunction(viewer, 'getModelViewManagers') ? (viewer as { getModelViewManagers: () => unknown }).getModelViewManagers() : null;
        if (!isFunction(managers, 'getManager')) throw new Missing('Not found.');
        return managers;
      },
    },
    // The viewer's own ways to turn and fit the view, each found apart, so losing one leaves the other.
    standardViews: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const viewer = use('viewer');
        if (!isFunction(viewer, 'animateToStandardView')) throw new Missing('Not found on the viewer.');
        return viewer;
      },
    },
    zoomFit: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const viewer = use('viewer');
        if (!isFunction(viewer, 'zoomFit')) throw new Missing('Not found on the viewer.');
        return viewer;
      },
    },
    // What says which feature the open dialog edits. The dialog itself is in the page only while
    // open, so the self-test cannot look for it. onshape-commands.ts looks up the same controller
    // as its `dialogs`: each toolkit function is copied into the page whole, so they cannot share.
    featureDialogs: {
      places: ['partStudio', 'assembly'],
      find: () => {
        const found = ((((any.btTs as Any | undefined)?.ui as Any | undefined)?.controller as Any | undefined)?.documentcontroller as Any | undefined)?.Controller as Any | undefined;
        const controller = typeof found?.getOpenDocumentController === 'function' ? (found.getOpenDocumentController as () => unknown)() : undefined;
        if (controller == null) throw new Missing('Not found.');
        if (!isFunction(controller, 'getActiveFeatureController')) throw new Missing('Found, but not in the shape cadflow expects.');
        return controller;
      },
    },
  };

  // Pieces the self-test could not find stay off until the page loads again.
  const off = new Map<string, string>();

  function list(getter: string): { models: unknown[]; eventObservable: { subscribe: (fn: () => void) => { unsubscribe: () => void } } } {
    const manager = (any.btTs as Any | undefined)?.selectionMgr as Any | undefined;
    const found = typeof manager?.[getter] === 'function' ? (manager[getter] as () => unknown)() : undefined;
    if (found == null) throw new Missing('Not found.');
    const shaped = found as { models?: unknown; eventObservable?: { subscribe?: unknown } };
    if (!Array.isArray(shaped.models) || typeof shaped.eventObservable?.subscribe !== 'function') throw new Missing('Found, but not in the shape cadflow expects.');
    return found as ReturnType<typeof list>;
  }
  // An entry's id, as Onshape keeps it. An instance's is its path from the top of the Assembly.
  const idOf = (entry: unknown) => {
    const id = (entry as { selectionId?: unknown } | null)?.selectionId;
    const path = (id as { path?: unknown } | null)?.path;
    const last = Array.isArray(path) ? path.at(-1) : id;
    return typeof last === 'string' ? last : null;
  };

  function use(piece: string): unknown {
    if (off.has(piece)) throw new Missing(off.get(piece));
    if (options.fail.includes(piece)) throw new Missing('Not found (simulated by CADFLOW_TOOLKIT_FAIL).');
    return pieces[piece]!.find();
  }

  function place(): ToolkitPlace {
    try {
      const element = use('activeElement');
      const type = get(element, 'elementType');
      // Every app tab is type 5; a Drawing is the one whose data is Onshape's drawing app's.
      if (type === 5 && get(element, 'dataType') === 'onshape-app/drawing') return 'drawing';
      return type === 0 ? 'partStudio' : type === 1 ? 'assembly' : type === 8 ? 'variableStudio' : 'onshape';
    } catch {
      try {
        use('documentModel');
        return 'onshape';
      } catch {
        return 'none';
      }
    }
  }

  // The document's tabs in the order of the tab bar. Every app's tab, a Drawing's too, is of one
  // type, so a Drawing is told by its data.
  const tabKinds: Record<number, string> = { 0: 'partStudio', 1: 'assembly', 3: 'featureStudio', 8: 'variableStudio' };
  const tabsOf = (document: unknown) => {
    if (!isFunction(document, 'getElements')) throw new Missing("Found the document, but not its tabs.");
    const tabs = (document as { getElements(): unknown[] }).getElements();
    if (!tabs.every((tab) => typeof get(tab, 'elementId') === 'string' && typeof get(tab, 'name') === 'string')) throw new Missing("Found the document's tabs, but not in the shape cadflow expects.");
    return tabs
      .toSorted((a, b) => Number(get(a, 'index') ?? 0) - Number(get(b, 'index') ?? 0))
      .map((tab) => ({
        elementId: get(tab, 'elementId') as string,
        name: get(tab, 'name') as string,
        type: get(tab, 'dataType') === 'onshape-app/drawing' ? 'drawing' : (tabKinds[Number(get(tab, 'elementType'))] ?? 'other'),
      }));
  };
  const placeNames: Record<ToolkitPlace, string> = { none: 'not an Onshape document', onshape: 'an Onshape document', partStudio: 'a Part Studio', assembly: 'an Assembly', variableStudio: 'a Variable Studio', drawing: 'a Drawing' };
  // Onshape's own names for the standard views, by the names a person uses.
  const views: Record<string, string> = { isometric: 'Isometric', dimetric: 'Dimetric', trimetric: 'Trimetric', top: 'XY', front: 'XZ', right: 'YZ' };
  const states = ['ok', 'info', 'warning', 'error'];
  class Refused extends Error {}
  // A failure with the code the caller gets.
  class Failure extends Error {}
  const fail = (code: string, message: string) => Object.assign(new Failure(message), { code });
  // One item a package names: Onshape's id, or else the one item whose name Onshape shows is the one
  // given. A ref of the step's own is the caller's to look up first. None or several is `not-found`,
  // and the message says what is there. Each toolkit function that takes names holds this same
  // copy, as it runs on its own in the page, and onshape-names.test.ts holds them alike.
  const oneNamed = (given: string, items: { id: string; name: string }[], [what, plural]: [string, string], where: string): string => {
    if (items.some((item) => item.id === given)) return given;
    const named = items.filter((item) => item.name === given);
    if (named.length === 1) return named[0]!.id;
    if (named.length > 1) throw fail('not-found', `${where} has ${named.length} ${plural} named ${given}: give its id, one of ${named.map((item) => item.id).join(', ')}, or rename one.`);
    const names = items.map((item) => item.name);
    const listed = names.length > 40 ? `${names.slice(0, 40).join(', ')} and ${names.length - 40} more` : names.join(', ') || 'none';
    throw fail('not-found', `${where} has no ${what} named ${given}. Its ${plural} are ${listed}.`);
  };

  // Answers once `done` holds, looking every so often; a change Onshape never makes is an error,
  // because a write that might not have happened must not look like it did.
  function settle<T>(done: () => boolean, value: T, refused: string, within = 3000): Promise<T> {
    const until = Date.now() + within;
    return new Promise((resolve, reject) => {
      const look = () => {
        try {
          if (done()) return resolve(value);
        } catch (error) {
          // Onshape took away what was being watched, such as the canvas.
          return reject(error);
        }
        if (Date.now() >= until) return reject(new Refused(refused));
        setTimeout(look, 50);
      };
      look();
    });
  }

  // A feature of the feature list as partStudio.features lists it.
  const listed = (node: unknown) => ({
    id: get(node, 'featureId') as string,
    // The name the feature list shows: a Variable feature's own name is a template.
    name: String(get(node, 'displayName') || get(node, 'name')),
    type: String(get(node, 'featureType') ?? ''),
    state: get(node, 'suppressed') === true ? 'suppressed' : (states[get(node, 'hasRegenError') as number] ?? 'error'),
  });
  // A feature by its id or the name the feature list shows.
  const featureNode = (given: unknown) => {
    if (typeof given !== 'string') throw new RangeError('Give the name or id of a feature, as partStudio.features gives them.');
    const nodes = (use('featureList') as unknown[]).filter((n) => !get(n, 'isDefaultFeature') && !get(n, 'isRollbackBar') && !get(n, 'isFolder'));
    const id = oneNamed(given, nodes.map(listed), ['feature', 'features'], 'This Part Studio');
    return nodes.find((n) => get(n, 'featureId') === id)!;
  };
  type Msg = { getMessageName(): string } & Record<string, unknown>;
  const classOf = (message: Msg) => message.getMessageName().replace(/^.*\.GBTM?/, '');
  // Geometry as a change names it: Onshape's ids, or every region of a sketch. Undefined for a
  // query a change cannot make, and for one whose ids this copy lacks, as an array item's query
  // does: read as nothing, it would clear the selection when set back.
  const queried = (queries: Msg[]) => {
    const named = queries.map((q) => {
      const ids = ((q.deterministicIds ?? []) as string[]).map((id) => ({ id }));
      if (classOf(q) === 'IndividualSketchRegionQuery') return ids.length > 0 ? ids : typeof q.featureId === 'string' && q.featureId !== '' ? [{ sketchRegions: q.featureId }] : undefined;
      return classOf(q) === 'IndividualQuery' && ids.length > 0 ? ids : undefined;
    });
    return named.every((n) => n !== undefined) ? named.flat() : undefined;
  };
  // A parameter's value in the shape partStudio.change sets it with, or undefined for a kind it cannot set.
  const valueOf = (p: Msg): unknown => {
    switch (classOf(p)) {
      case 'ParameterBoolean':
        return p.value === true;
      case 'ParameterEnum':
      case 'ParameterString':
        return String(p.value ?? '');
      // Onshape's own number trails the expression after some edits; the expression is what was set.
      case 'ParameterQuantity':
        return String(p.expression ?? '');
      case 'ParameterQueryList':
        return queried((p.queries ?? []) as Msg[]);
      case 'ParameterFeatureList':
        return ((p.featureIds ?? []) as string[]).map((feature) => ({ feature }));
      case 'ParameterLookupTablePath':
        return { ...(p.value as Record<string, string> | null) };
      // A change builds each item afresh from Onshape's defaults, so an item read in part would
      // lose the rest when set back: the array reads only when every item reads whole.
      case 'ParameterArray': {
        const items = ((p.items ?? []) as Msg[]).map((item) => (item.parameters ?? []) as Msg[]);
        return items.every((item) => item.every((inner) => classOf(inner) !== 'ParameterArray' && valueOf(inner) !== undefined)) ? items.map((item) => valuesOf(item)) : undefined;
      }
      default:
        return undefined;
    }
  };
  const valuesOf = (parameters: Msg[]) =>
    Object.fromEntries(
      parameters
        .map((p) => [String(p.parameterId), valueOf(p)] as const)
        .filter(([, v]) => v !== undefined),
    );
  // Onshape's kinds of sketch constraint, by the number its messages carry.
  const constraintNames = ['none', 'coincident', 'parallel', 'vertical', 'horizontal', 'perpendicular', 'concentric', 'mirror', 'midpoint', 'tangent', 'equal', 'length', 'distance', 'angle', 'radius', 'normal', 'fix', 'projected', 'offset', 'circularPattern', 'pierce', 'linearPattern', 'majorDiameter', 'minorDiameter', 'quadrant', 'diameter', 'silhouetted', 'centerlineDimension', 'intersected', 'rho', 'equalCurvature', 'bezierDegree', 'freeze', 'equalCurvatureG3'];

  // Onshape's name for where a custom feature is from, as its toolbar's "Feature from" says: the
  // document, version and Feature Studio of one from another document, and in this document the
  // Feature Studio's own name. Its namespace stays inside the toolkit; onshape-changes.ts finds it
  // again from this name.
  // A Part Studio's spec set, by the Part Studio a call started on, so a wait never reads another tab's.
  const specSet = (elementId: string) =>
    (use('featureSpecs') as { partStudioElementIdToFeatureSpecSet: Record<string, { specs?: { gbtSpec?: { namespace?: unknown; linkedLocationName?: unknown } }[] } | undefined> }).partStudioElementIdToFeatureSpecSet[elementId]?.specs;
  const studioName = (namespace: string, elementId: string, linked?: unknown) => {
    if (linked === undefined) {
      // Without Onshape's spec manager, a Feature Studio of this document is still named by its tab.
      let set: unknown;
      try {
        set = specSet(elementId);
      } catch {}
      linked = (Array.isArray(set) ? (set as { gbtSpec?: { namespace?: unknown; linkedLocationName?: unknown } }[]) : []).find((s) => s.gbtSpec?.namespace === namespace)?.gbtSpec?.linkedLocationName;
    }
    if (typeof linked === 'string' && linked.trim()) return linked.trim();
    const studio = /(?:^|::)e(\w+)::/.exec(namespace)?.[1];
    const document = use('documentModel') as { getElements?: () => unknown[] };
    const tab = (typeof document.getElements === 'function' ? document.getElements() : []).find((e) => get(e, 'elementId') === studio);
    return tab ? String(get(tab, 'name')) : namespace;
  };

  // Geometry, from what the 3D view keeps of each part it drew: nothing is asked of Onshape's server.
  // Onshape keeps metres in the part's own frame; the api speaks millimetres in the tab's frame.
  type Vec = number[];
  type Mesh = { points?: ArrayLike<number>; indices?: ArrayLike<number>; primitiveType?: number };
  type Meta = { bodyId?: unknown; featureIds?: unknown[]; geometries?: Record<string, unknown>[]; meshIncrement?: Mesh };
  type Body = { isTessellationLoaded?: unknown; isSketchBody?: unknown; isComposite?: unknown; isFlattenedSheetMetalBody?: unknown; isBendCenterLineBody?: unknown; constituentBodyIds_?: unknown; bounds?: { min?: Vec; max?: Vec } };
  type Studio = { id?: unknown; microversionIdAndConfiguration?: { microversion?: { theId?: unknown } }; bodyComponent?: { idToMetaData?: Record<string, Meta | undefined>; bodyMetaData?: Record<string, Body | undefined> } };
  type Occurrence = { partIds?: unknown; occurrenceData?: { occurrence?: unknown; transform?: Record<string, number> } };
  // Where a part's own frame sits in the tab's: an instance's transform, row by row, or none.
  // `mirrored` when the frame turns a part inside out, so that a loop's way round reverses.
  type Frame = { at: (p: Vec) => Vec; turn: (d: Vec) => Vec; mirrored: boolean };
  const frameOf = (t: Record<string, number> | undefined): Frame => {
    if (!t) return { at: (p) => p, turn: (d) => d, mirrored: false };
    const turn = (d: Vec) => [0, 1, 2].map((i) => t[`m${i}0`]! * d[0]! + t[`m${i}1`]! * d[1]! + t[`m${i}2`]! * d[2]!);
    return { at: (p) => turn(p).map((n, i) => n + t[`m${i}3`]!), turn, mirrored: dot(turn([1, 0, 0]), cross(turn([0, 1, 0]), turn([0, 0, 1]))) < 0 };
  };
  // To a tenth of a micrometre and a millionth of a unit vector: past what Onshape draws from.
  const roundTo = (n: number, scale: number) => Math.round(n * scale) / scale + 0;
  const finite = (v: Vec) => v.length === 3 && v.every(Number.isFinite);
  const inMm = (v: Vec) => v.map((n) => roundTo(n * 1000, 1e4));
  const unitOf = (v: Vec) => {
    const size = Math.hypot(...v);
    return v.map((n) => roundTo(n / size, 1e6));
  };
  const sub = (a: Vec, b: Vec) => a.map((n, i) => n - b[i]!);
  const dot = (a: Vec, b: Vec) => a.reduce((sum, n, i) => sum + n * b[i]!, 0);
  const cross = (a: Vec, b: Vec) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
  const stepAlong = (a: Vec, t: number, v: Vec) => a.map((n, i) => n + t * v[i]!);
  const pointsOf = (meta: Meta) => {
    const flat = Array.from(meta.meshIncrement?.points ?? [], Number);
    return Array.from({ length: Math.floor(flat.length / 3) }, (_, i) => flat.slice(i * 3, i * 3 + 3));
  };
  const furthest = (points: Vec[], from: (p: Vec) => number) => points.reduce((best, p) => (from(p) > from(best) ? p : best), points[0]!);
  // What a face, edge or vertex of a part is, where `frame` puts it, with the part it is on and the
  // feature that made it. Selection and pick answer their items from this too, so they read the same.
  const itemOf = (id: string, meta: Meta | undefined, frame: Frame): Record<string, unknown> | null => {
    const shape = shapeOf(id, meta, frame);
    const feature = meta?.featureIds?.[0];
    return shape && { ...shape, part: String(meta!.bodyId), ...(typeof feature === 'string' ? { feature } : {}) };
  };
  const shapeOf = (id: string, meta: Meta | undefined, frame: Frame): Record<string, unknown> | null => {
    const geometry = meta?.geometries?.[0];
    // Only the faces, edges and vertices of parts: planes and sketches have no body.
    if (!meta || !geometry || meta.bodyId == null) return null;
    if (typeof geometry.surfaceType === 'number') {
      const surface = (['plane', 'cylinder', 'cone', 'sphere', 'torus'] as const)[geometry.surfaceType] ?? 'other';
      if (surface === 'other') return { kind: 'face', id, surface };
      const values = Array.isArray(geometry.surfaceParameters) || ArrayBuffer.isView(geometry.surfaceParameters) ? Array.from(geometry.surfaceParameters as ArrayLike<number>, Number) : [];
      const origin = frame.at(values.slice(0, 3));
      const direction = frame.turn(values.slice(3, 6));
      const radius = values[9]!;
      // A part Onshape does not give is left out.
      const at = finite(origin) ? { origin: inMm(origin) } : {};
      const facing = finite(direction) && Math.hypot(...direction) > 0;
      // Onshape's surface faces one way, and the face the other when this is set: on a
      // plane its normal turns over, and on a cylinder the material is outside it, a hole.
      const flipped = geometry.flipComputedNormals === true;
      if (surface === 'plane') return { kind: 'face', id, surface, ...at, ...(facing ? { normal: unitOf(direction.map((n) => (flipped ? -n : n))) } : {}) };
      const shape = { kind: 'face', id, surface, ...at, ...(facing ? { axis: unitOf(direction) } : {}), ...(Number.isFinite(radius) && radius > 0 ? { radius: roundTo(radius * 1000, 1e4) } : {}) };
      if (surface !== 'cylinder') return shape;
      if (!finite(origin) || !facing) return { ...shape, hole: flipped };
      // Where the face starts and stops along its axis, from the points it is drawn with.
      const axis = unitOf(direction);
      let [low, high] = [Infinity, -Infinity];
      for (const p of pointsOf(meta).map(frame.at)) {
        const span = dot(sub(p, origin), axis);
        [low, high] = [Math.min(low, span), Math.max(high, span)];
      }
      if (!Number.isFinite(low) || !Number.isFinite(high)) return { ...shape, hole: flipped };
      return { ...shape, hole: flipped, ends: [inMm(stepAlong(origin, low, axis)), inMm(stepAlong(origin, high, axis))] };
    }
    if (typeof geometry.edgeType === 'number') {
      const curve = geometry.edgeType === 1 ? 'line' : geometry.edgeType === 3 ? 'circle' : 'other';
      // An edge is kept only as the points it is drawn with, in an order that changes once drawn.
      const points = pointsOf(meta).map(frame.at);
      if (curve === 'other' || points.length < 2) return { kind: 'edge', id, curve };
      const start = points[0]!;
      const far = furthest(points, (p) => Math.hypot(...sub(p, start)));
      if (curve === 'line') {
        // The two ends are the points furthest apart along it.
        const from = furthest(points, (p) => Math.hypot(...sub(p, far)));
        return { kind: 'edge', id, curve, from: inMm(from), to: inMm(far), length: roundTo(Math.hypot(...sub(far, from)) * 1000, 1e4) };
      }
      // A circle is exact as the circle through three of its points far apart.
      const line = unitOf(sub(far, start));
      const third = furthest(points, (p) => Math.hypot(...cross(sub(p, start), line)));
      const [ab, ac] = [sub(far, start), sub(third, start)];
      const normal = cross(ab, ac);
      const across = dot(normal, normal);
      if (across === 0) return { kind: 'edge', id, curve };
      const center = stepAlong(start, 1, cross(normal, ab).map((n, i) => (n * dot(ac, ac) + cross(ac, normal)[i]! * dot(ab, ab)) / (2 * across)));
      // Onshape keeps no direction for the circle: its axis points along the positive side of its largest part.
      const axis = unitOf(normal);
      const biggest = axis.reduce((best, n, i) => (Math.abs(n) > Math.abs(axis[best]!) ? i : best), 0);
      return { kind: 'edge', id, curve, center: inMm(center), axis: axis[biggest]! < 0 ? axis.map((n) => -n + 0) : axis, radius: roundTo(Math.hypot(...sub(start, center)) * 1000, 1e4) };
    }
    const point = pointsOf(meta)[0];
    return point ? { kind: 'vertex', id, point: inMm(frame.at(point)) } : null;
  };
  // The Part Studio on screen as the 3D view drew it, once the view shows the model as it is now.
  // The view draws another tab, or a change, a moment after the feature list shows it, and ids are
  // only unique within a tab, so the read is of the tab on screen as it was asked. `now` reads what
  // the view draws at once, as the selection and the pointer are on it: with a feature's dialog open,
  // the view shows its preview, which never is the model as it is. It never waits: while the view
  // still shows another tab, whose ids may be the same, it refuses.
  const notShown = () => new Refused('The 3D view does not show the tab on screen yet.');
  const drawnStudio = (now = false): Promise<{ studio: Studio; meta: Record<string, Meta | undefined>; bodies: Record<string, Body | undefined> }> => {
    const elementId = get(use('activeElement'), 'elementId');
    const found = () => use('partGeometry') as { viewer: { hasPendingBodiesToLoad: () => boolean }; manager: { displayedPartStudio?: Studio | null } };
    const current = () => {
      const element = use('activeElement');
      if (get(element, 'elementId') !== elementId) throw new Refused('The tab on screen changed while cadflow read its geometry.');
      const { viewer, manager } = found();
      const studio = manager.displayedPartStudio;
      const version = (get(element, 'microversionId') as { theId?: unknown } | undefined)?.theId;
      if (studio == null || studio.id !== elementId) return false;
      // The tab's own Part Studio in another shape is Onshape's page changing, not the view catching up.
      if (typeof studio.bodyComponent?.idToMetaData !== 'object' || studio.bodyComponent.idToMetaData === null || typeof studio.microversionIdAndConfiguration?.microversion?.theId !== 'string') {
        throw new Missing("Found the 3D view's geometry, but not in the shape cadflow expects.");
      }
      return now || (studio.microversionIdAndConfiguration.microversion.theId === version && !viewer.hasPendingBodiesToLoad());
    };
    const read = () => {
      const studio = found().manager.displayedPartStudio!;
      return { studio, meta: studio.bodyComponent!.idToMetaData!, bodies: studio.bodyComponent!.bodyMetaData ?? {} };
    };
    if (now) return current() ? Promise.resolve(read()) : Promise.reject(notShown());
    return settle(current, null, 'The 3D view did not show the model as it is now in time. Try again in a moment.', 10_000).then(read);
  };
  // The Assembly on screen as the 3D view placed it, once it shows the model as it is now.
  type Drawn = { manager: { getPartStudioDataFromOccurrence: (occurrence: unknown) => Studio | null }; occurrences: Record<string, Occurrence | undefined> };
  const drawnAssembly = (now = false): Promise<Drawn> => {
    const elementId = String(get(use('activeElement'), 'elementId'));
    const found = () => use('assemblyGeometry') as { viewer: { hasPendingBodiesToLoad: () => boolean }; manager: Drawn['manager'] & { assemblies: Record<string, { occurrences?: Drawn['occurrences']; microversionIdAndConfiguration?: { microversion?: { theId?: unknown } } } | undefined> } };
    const current = () => {
      const element = use('activeElement');
      if (get(element, 'elementId') !== elementId) throw new Refused('The tab on screen changed while cadflow read its geometry.');
      const { viewer, manager } = found();
      const version = (get(element, 'microversionId') as { theId?: unknown } | undefined)?.theId;
      const shown = manager.assemblies[elementId];
      return (now && shown != null) || (shown?.microversionIdAndConfiguration?.microversion?.theId === version && !viewer.hasPendingBodiesToLoad());
    };
    const read = () => ({ manager: found().manager, occurrences: use('occurrences') as Drawn['occurrences'] });
    if (now) return current() ? Promise.resolve(read()) : Promise.reject(notShown());
    return settle(current, null, 'The 3D view did not show the model as it is now in time. Try again in a moment.', 10_000).then(read);
  };
  // An instance at the top of the Assembly or in its folders, by its id or the name its tree shows.
  // An id needs no tree, so a read by id works without it.
  const instanceId = (given: string) => {
    let tree: Map<string, { getMessageName(): string; displayName?: unknown }>;
    try {
      tree = use('assemblyTree') as typeof tree;
    } catch {
      return given;
    }
    const kind = (path: string) => tree.get(path)?.getMessageName().replace('assembly.tree.GBTAssemblyTree', '');
    const lists = new Set(['', 'Origin', 'itemList', 'loadList', 'mateList']);
    const instances = [...tree.entries()]
      .filter(([path]) => {
        const steps = path.split('.');
        return !lists.has(steps[0]!) && kind(path) === 'Instance' && steps.slice(0, -1).every((_, i) => kind(steps.slice(0, i + 1).join('.')) === 'Folder');
      })
      .map(([path, node]) => ({ id: path.split('.').at(-1)!, name: String(node.displayName ?? '') }));
    return instances.some((item) => item.id === given) || !instances.some((item) => item.name === given) ? given : oneNamed(given, instances, ['instance', 'instances'], 'This Assembly');
  };
  // An instance at the top by its id or name, or any instance by its path from the top, as a picked Item has it.
  const pathOf = (given: unknown): string[] => {
    const { instance, path } = (given ?? {}) as { instance?: unknown; path?: unknown };
    if (path === undefined && typeof instance === 'string' && instance !== '') return [instanceId(instance)];
    if (instance === undefined && Array.isArray(path) && path.length > 0 && path.every((step) => typeof step === 'string' && step !== '')) return path as string[];
    throw new RangeError('Name each instance by its id at the top of the Assembly, as { instance }, or by its path from the top, as { path }, as assembly.tree and the selection give them, but not both.');
  };
  // The bodies that make parts: each part's own, and a composite part's with it.
  const madeOf = (parts: string[], bodies: Body[]) =>
    new Set([...parts, ...bodies.flatMap((body) => (Array.isArray(body.constituentBodyIds_) ? (body.constituentBodyIds_ as unknown[]).map(String) : []))]);
  // The part an instance holds as the 3D view drew it: its Part Studio's entities and the bodies
  // that make the part, a composite part's with it. Null when Onshape has not drawn it.
  const drawnPart = (drawn: Drawn, path: string[]) => {
    const occurrence = drawn.occurrences[path.join('.')];
    const where = path.join(' > ');
    if (!occurrence) throw fail('not-found', `The Assembly on screen shows no instance at ${where}: it is not there, or it is suppressed.`);
    const parts = Array.isArray(occurrence.partIds) ? (occurrence.partIds as unknown[]).map(String) : [];
    if (parts.length === 0) throw new RangeError(`${where} is an instance of an Assembly: name an instance of a part inside it, by its path.`);
    const studio = drawn.manager.getPartStudioDataFromOccurrence(occurrence.occurrenceData?.occurrence);
    const meta = studio?.bodyComponent?.idToMetaData;
    const bodies = studio?.bodyComponent?.bodyMetaData;
    const loaded = parts.map((part) => bodies?.[part]);
    if (!meta || loaded.some((body) => !body || body.isTessellationLoaded === false)) return { where, part: null };
    return { where, part: { meta, bodies: madeOf(parts, loaded as Body[]), frame: frameOf(occurrence.occurrenceData?.transform) } };
  };
  const kindOf = (meta: Meta | undefined) => {
    const geometry = meta?.geometries?.[0];
    return !geometry ? undefined : typeof geometry.surfaceType === 'number' ? 'face' : typeof geometry.edgeType === 'number' ? 'edge' : 'vertex';
  };
  // A point to a micrometre in the part's own frame. Onshape draws an edge with points that are
  // also the points of both faces it bounds, and a vertex as one of its edges' points.
  const keyOf = (p: Vec) => p.map((n) => Math.round(n * 1e6)).join(' ');
  const centreOf = (points: Vec[]) => [0, 1, 2].map((i) => points.reduce((sum, p) => sum + p[i]!, 0) / points.length);
  // Every face, edge and vertex of the bodies named, where `frame` puts them, with how they meet.
  const partOf = (meta: Record<string, Meta | undefined>, bodies: Set<string>, frame: Frame) => {
    const ids = { face: [] as string[], edge: [] as string[], vertex: [] as string[] };
    for (const [id, entity] of Object.entries(meta)) {
      const kind = kindOf(entity);
      if (kind && entity!.bodyId != null && bodies.has(String(entity!.bodyId))) ids[kind].push(id);
    }
    const drawn = (id: string) => pointsOf(meta[id]!);
    // Within one body: the bodies of a composite part can touch, and share points but not edges.
    const keysOf = (id: string) => drawn(id).map((p) => `${String(meta[id]!.bodyId)} ${keyOf(p)}`);
    const faceKeys = new Map(ids.face.map((face) => [face, new Set(keysOf(face))]));
    const facesAt = new Map<string, string[]>();
    const add = (map: Map<string, string[]>, key: string, id: string) => (map.get(key) ?? map.set(key, []).get(key)!).push(id);
    for (const [face, keys] of faceKeys) for (const key of keys) add(facesAt, key, face);
    const verticesAt = new Map<string, string[]>();
    for (const vertex of ids.vertex) for (const key of new Set(keysOf(vertex))) add(verticesAt, key, vertex);
    // An edge's vertices in the order it is drawn, so a line's run from its start to its end.
    const meets = new Map(
      ids.edge.map((edge) => {
        const keys = [...new Set(keysOf(edge))];
        const faces = keys.length === 0 ? [] : (facesAt.get(keys[0]!) ?? []).filter((face) => keys.every((key) => faceKeys.get(face)!.has(key)));
        return [edge, { faces, vertices: [...new Set(keys.flatMap((key) => verticesAt.get(key) ?? []))] }];
      }),
    );
    const edgesOf = new Map<string, string[]>();
    for (const [edge, { faces }] of meets) for (const face of faces) add(edgesOf, face, edge);
    // A face's loops: its edges joined end to end at shared vertices. An edge that closes on
    // itself, such as a whole circle, is a loop alone.
    const loopsOf = (face: string, normal: Vec | null) => {
      const mine = edgesOf.get(face) ?? [];
      const unused = new Set(mine);
      const loops: { edges: string[]; vertices: string[] }[] = [];
      for (const first of mine) {
        if (!unused.delete(first)) continue;
        const ends = meets.get(first)!.vertices;
        const loop = { edges: [first], vertices: ends.slice(0, 1) };
        if (ends.length === 2) {
          let at = ends[1]!;
          while (at !== ends[0]) {
            const next = mine.find((edge) => unused.has(edge) && meets.get(edge)!.vertices.includes(at));
            if (!next) break;
            unused.delete(next);
            loop.edges.push(next);
            loop.vertices.push(at);
            const [a, b] = meets.get(next)!.vertices;
            at = a === at ? b! : a!;
          }
        }
        loops.push(loop);
      }
      // The largest loop first: on a flat face, its outline.
      const size = (loop: (typeof loops)[number]) => {
        const points = loop.edges.flatMap(drawn);
        return Math.hypot(...[0, 1, 2].map((i) => Math.max(...points.map((p) => p[i]!)) - Math.min(...points.map((p) => p[i]!))));
      };
      const sized = loops.map((loop) => ({ loop, size: size(loop) })).sort((a, b) => b.size - a.size).map(({ loop }) => loop);
      if (!normal) return sized;
      // On a flat face, the outline runs anticlockwise seen from the side the face faces, and the
      // loops inside it clockwise. A loop is a polygon of its vertices and its edges' middles.
      return sized.map((loop, i) => {
        if (loop.edges.length < 2 || loop.vertices.length !== loop.edges.length) return loop;
        const polygon = loop.edges.flatMap((edge, n) => [drawn(loop.vertices[n]!)[0]!, centreOf(drawn(edge))]);
        const turn = polygon.reduce((sum, p, n) => stepAlong(sum, 1, cross(sub(p, polygon[0]!), sub(polygon[(n + 1) % polygon.length]!, polygon[0]!))), [0, 0, 0]);
        const anticlockwise = dot(turn, normal) > 0 !== frame.mirrored;
        if (anticlockwise === (i === 0)) return loop;
        return { edges: [...loop.edges].reverse(), vertices: [loop.vertices[0]!, ...loop.vertices.slice(1).reverse()] };
      });
    };
    const normalOf = (face: string) => {
      const geometry = meta[face]!.geometries![0]!;
      if (geometry.surfaceType !== 0 || !Array.isArray(geometry.surfaceParameters) && !ArrayBuffer.isView(geometry.surfaceParameters)) return null;
      const normal = Array.from(geometry.surfaceParameters as ArrayLike<number>, Number).slice(3, 6);
      return finite(normal) ? normal.map((n) => (geometry.flipComputedNormals === true ? -n : n)) : null;
    };
    const item = (id: string) => itemOf(id, meta[id], frame)!;
    return {
      faces: ids.face.map((face) => ({ ...item(face), loops: loopsOf(face, normalOf(face)) })),
      edges: ids.edge.map((edge) => ({ ...item(edge), ...meets.get(edge)! })),
      vertices: ids.vertex.map(item).filter(Boolean),
    };
  };
  // A line through the model, and a rod of `radius` around it, in metres in the tab's frame.
  type Line = { through: Vec; direction: Vec; radius: number };
  const lineOf = (given: unknown): Line => {
    const { through, direction, radius = 0 } = (given ?? {}) as { through?: unknown; direction?: unknown; radius?: unknown };
    const point = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
    if (!point(through) || !point(direction) || Math.hypot(...(direction as Vec)) === 0 || typeof radius !== 'number' || !(radius >= 0) || !Number.isFinite(radius)) {
      throw new RangeError('line must be { through, direction, radius }: a point in millimetres, a direction that is not zero, and a radius of 0 or more in millimetres, or none.');
    }
    // Scaled first, so that a direction as long as a number can be still has a length.
    const scaled = (direction as Vec).map((n) => n / Math.max(...(direction as Vec).map(Math.abs)));
    const size = Math.hypot(...scaled);
    return { through: (through as Vec).map((n) => n / 1000), direction: scaled.map((n) => n / size), radius: radius / 1000 };
  };
  // The line in a part's own frame, from the tab's: a part moves without stretching, so distances
  // along the line and from it are the same in both.
  const lineIn = (t: Record<string, number> | undefined, line: Line): Line => {
    if (!t) return line;
    const back = (d: Vec) => [0, 1, 2].map((j) => t[`m0${j}`]! * d[0]! + t[`m1${j}`]! * d[1]! + t[`m2${j}`]! * d[2]!);
    return { ...line, through: back(sub(line.through, [0, 1, 2].map((i) => t[`m${i}3`]!))), direction: back(line.direction) };
  };
  // Whether the rod around a line passes through a part's box, or within the tenth of a
  // micrometre runsAlong allows.
  const meetsBox = (line: Line, box: Body['bounds']) => {
    if (!box || !Array.isArray(box.min) || !Array.isArray(box.max)) return true;
    let [low, high] = [-Infinity, Infinity];
    const pad = line.radius + 1e-7;
    for (let i = 0; i < 3; i++) {
      const [min, max, o, d] = [box.min[i]! - pad, box.max[i]! + pad, line.through[i]!, line.direction[i]!];
      if (Math.abs(d) < 1e-12) {
        if (o < min || o > max) return false;
        continue;
      }
      const [a, b] = [(min - o) / d, (max - o) / d];
      [low, high] = [Math.max(low, Math.min(a, b)), Math.min(high, Math.max(a, b))];
    }
    return low <= high;
  };
  // Where along a line the rod around it meets each face drawn, as runs from and to, in metres
  // from the line's point. A face is drawn as triangles: the points of one within the rod are
  // either its corners, where its sides cross the rod, or where its plane reaches furthest along
  // the rod. With no radius, where the line passes through each triangle.
  const runsAlong = (line: Line, faces: string[], meta: Record<string, Meta | undefined>) => {
    const d = line.direction;
    const u = unitOf(cross(d, Math.abs(d[0]!) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const v = cross(d, u);
    const r = line.radius;
    // A triangle seen edge-on down the line: thinner than a tenth of a micrometre.
    const edgeOn = (a: Vec, b: Vec, c: Vec) => {
      const area = (b[0]! - a[0]!) * (c[1]! - a[1]!) - (c[0]! - a[0]!) * (b[1]! - a[1]!);
      const longest = Math.max(...[[a, b], [b, c], [c, a]].map(([p, q]) => Math.hypot(q![0]! - p![0]!, q![1]! - p![1]!)));
      return Math.abs(area) <= 1e-7 * longest;
    };
    // Whether (x, y) is in the triangle a, b, c seen down the line, and its point there.
    const inside = (a: Vec, b: Vec, c: Vec, x: number, y: number) => {
      const area = (b[0]! - a[0]!) * (c[1]! - a[1]!) - (c[0]! - a[0]!) * (b[1]! - a[1]!);
      if (edgeOn(a, b, c)) return null;
      const s = ((x - a[0]!) * (c[1]! - a[1]!) - (c[0]! - a[0]!) * (y - a[1]!)) / area;
      const t = ((b[0]! - a[0]!) * (y - a[1]!) - (x - a[0]!) * (b[1]! - a[1]!)) / area;
      const slack = -1e-9;
      return s >= slack && t >= slack && s + t <= 1 - slack ? a[2]! + s * (b[2]! - a[2]!) + t * (c[2]! - a[2]!) : null;
    };
    const along = (a: Vec, b: Vec, c: Vec): number[] => {
      if (r === 0 && !edgeOn(a, b, c)) {
        const z = inside(a, b, c, 0, 0);
        return z === null ? [] : [z];
      }
      // A line in the triangle's plane runs across it: from where it enters to where it leaves.
      if (r === 0) {
        const [p, q] = [[a, b], [b, c], [c, a]].reduce((best, pair) => (Math.hypot(pair[1]![0]! - pair[0]![0]!, pair[1]![1]! - pair[0]![1]!) > Math.hypot(best[1]![0]! - best[0]![0]!, best[1]![1]! - best[0]![1]!) ? pair : best));
        const size = Math.hypot(q![0]! - p![0]!, q![1]! - p![1]!);
        if (size < 1e-7) return Math.hypot(a[0]!, a[1]!) < 1e-7 ? [a[2]!, b[2]!, c[2]!] : [];
        const [wx, wy] = [(q![0]! - p![0]!) / size, (q![1]! - p![1]!) / size];
        if (Math.abs(p![0]! * wy - p![1]! * wx) > 1e-7) return [];
        const found: number[] = [];
        for (const [m, n] of [[a, b], [b, c], [c, a]] as const) {
          const [sm, sn] = [m[0]! * wx + m[1]! * wy, n[0]! * wx + n[1]! * wy];
          if (sm === sn) {
            if (Math.abs(sm) < 1e-7) found.push(m[2]!, n[2]!);
          } else if (Math.min(sm, sn) <= 1e-7 && Math.max(sm, sn) >= -1e-7) {
            found.push(m[2]! + (Math.min(Math.max(-sm / (sn - sm), 0), 1)) * (n[2]! - m[2]!));
          }
        }
        return found;
      }
      const found: number[] = [];
      for (const p of [a, b, c]) if (p[0]! ** 2 + p[1]! ** 2 <= r * r) found.push(p[2]!);
      for (const [p, q] of [[a, b], [b, c], [c, a]] as const) {
        const [dx, dy] = [q[0]! - p[0]!, q[1]! - p[1]!];
        const [A, B, C] = [dx * dx + dy * dy, 2 * (p[0]! * dx + p[1]! * dy), p[0]! ** 2 + p[1]! ** 2 - r * r];
        if (A < 1e-18 || B * B - 4 * A * C < 0) continue;
        for (const sign of [-1, 1]) {
          const s = (-B + sign * Math.sqrt(B * B - 4 * A * C)) / (2 * A);
          if (s >= 0 && s <= 1) found.push(p[2]! + s * (q[2]! - p[2]!));
        }
      }
      const normal = cross(sub(b, a), sub(c, a));
      const flat = Math.hypot(normal[0]!, normal[1]!);
      const reach = flat < 1e-18 ? [[0, 0]] : [[0, 0], [(r * normal[0]!) / flat, (r * normal[1]!) / flat], [(-r * normal[0]!) / flat, (-r * normal[1]!) / flat]];
      for (const [x, y] of reach) {
        const z = inside(a, b, c, x!, y!);
        if (z !== null) found.push(z);
      }
      return found;
    };
    const runs: { face: string; from: number; to: number }[] = [];
    for (const face of faces) {
      const mesh = meta[face]?.meshIncrement;
      const points = pointsOf(meta[face]!).map((p) => {
        const off = sub(p, line.through);
        return [dot(off, u), dot(off, v), dot(off, d)];
      });
      const order = mesh?.indices ? Array.from(mesh.indices, Number) : points.map((_, i) => i);
      // A list of triangles, or a strip in which each point makes a triangle with the two before it.
      const corners = mesh?.primitiveType === 3 ? Array.from({ length: Math.floor(order.length / 3) }, (_, i) => order.slice(i * 3, i * 3 + 3)) : order.slice(2).map((_, i) => order.slice(i, i + 3));
      const spans: number[][] = [];
      for (const [i, j, k] of corners) {
        if (i === j || j === k || i === k || !points[i!] || !points[j!] || !points[k!]) continue;
        const found = along(points[i!]!, points[j!]!, points[k!]!);
        if (found.length > 0) spans.push([Math.min(...found), Math.max(...found)]);
      }
      // Triangles that meet or overlap make one run, to a micrometre.
      spans.sort((a, b) => a[0]! - b[0]!);
      for (const [from, to] of spans) {
        const last = runs.at(-1);
        if (last && last.face === face && from! <= last.to + 1e-6) last.to = Math.max(last.to, to!);
        else runs.push({ face, from: from!, to: to! });
      }
    }
    return runs;
  };
  // The faces of the bodies of a Part Studio's parts a line can cross, by body: not a sketch's or
  // what Onshape draws of sheet metal flat, and only once Onshape has drawn the part.
  const facesByBody = (meta: Record<string, Meta | undefined>) => {
    const faces = new Map<string, string[]>();
    for (const [id, entity] of Object.entries(meta)) {
      if (entity?.bodyId != null && kindOf(entity) === 'face') (faces.get(String(entity.bodyId)) ?? faces.set(String(entity.bodyId), []).get(String(entity.bodyId))!).push(id);
    }
    return faces;
  };
  const crossable = (body: Body | undefined) => body && body.isSketchBody !== true && body.isFlattenedSheetMetalBody !== true && body.isBendCenterLineBody !== true;
  const runsOrder = (a: { from: number; to: number }, b: { from: number; to: number }) => a.from - b.from || a.to - b.to;
  const inMmAlong = <T extends { from: number; to: number }>(run: T) => ({ ...run, from: roundTo(run.from * 1000, 1e4), to: roundTo(run.to * 1000, 1e4) });
  const notDrawn = (where: string[]) =>
    new Refused(`Onshape has not drawn ${where.join(', ')} yet, so cadflow cannot read ${where.length === 1 ? 'its' : 'their'} geometry. Try again once the 3D view has loaded ${where.length === 1 ? 'it' : 'them'}.`);

  const functions: Record<string, { places: ToolkitPlace[]; needs: string[]; run: (args: Record<string, unknown>) => unknown }> = {
    'document.info': {
      places: ['onshape', 'partStudio', 'assembly', 'variableStudio', 'drawing'],
      needs: ['documentModel', 'activeElement'],
      run: () => {
        const document = use('documentModel');
        const element = use('activeElement');
        const [documentId, workspaceId] = [get(document, 'documentId'), get(document, 'workspaceId')];
        if (typeof documentId !== 'string' || typeof workspaceId !== 'string') throw new Missing("The document's ids were not found.");
        return {
          documentId,
          workspaceId,
          elementId: String(get(element, 'elementId')),
          elementName: String(get(element, 'name') ?? ''),
          place: place(),
          canEdit: get(document, 'canEdit') === true,
        };
      },
    },
    'document.tabs': {
      places: ['onshape', 'partStudio', 'assembly', 'variableStudio', 'drawing'],
      needs: ['documentModel'],
      run: () => tabsOf(use('documentModel')),
    },
    'partStudio.features': {
      places: ['partStudio'],
      needs: ['activeElement', 'featureList'],
      run: () =>
        (use('featureList') as unknown[]).filter((node) => !get(node, 'isDefaultFeature') && !get(node, 'isRollbackBar') && !get(node, 'isFolder')).map(listed),
    },
    'partStudio.feature': {
      places: ['partStudio'],
      needs: ['activeElement', 'featureList'],
      run: (args) => {
        const node = featureNode(args.id);
        const elementId = String(get(use('activeElement'), 'elementId'));
        const namespace = String(get(node, 'namespace') ?? '');
        // Read when it answers, so an edit made while it waited shows.
        const read = () => {
          const message = get(node, 'featureMsg') as { parameters?: unknown } | undefined;
          if (!Array.isArray(message?.parameters)) throw new Missing("Found the feature, but not in the shape cadflow expects.");
          return { ...listed(node), from: namespace ? studioName(namespace, elementId) : null, parameters: valuesOf(message.parameters as Msg[]) };
        };
        if (!namespace) return read();
        // A custom feature's Feature Studio is named by the specs Onshape loads a while after the
        // Part Studio shows. Without its spec manager there is nothing to wait for.
        const loaded = () => {
          try {
            return Array.isArray(specSet(elementId));
          } catch {
            return true;
          }
        };
        return settle(loaded, null, 'Onshape did not load what this Part Studio offers in time. Try again in a moment.', 15_000).then(read);
      },
    },
    // A sketch's message keeps its entities where they were drawn, before Onshape solved them, so
    // where each one is comes from the 3D view, in the model's metres, taken into the sketch's plane.
    'partStudio.sketch': {
      places: ['partStudio'],
      needs: ['activeElement', 'featureList', 'sketchGeometry'],
      run: (args) => {
        const node = featureNode(args.id);
        const id = String(get(node, 'featureId'));
        if (get(node, 'isSketch') !== true) throw new RangeError(`${String(args.id)} is not a sketch. Give the name or id of a sketch, as partStudio.features gives them.`);
        const sketch = get(node, 'featureMsg') as { entities?: Msg[]; constraints?: Msg[] } | undefined;
        const m = (get(node, 'computedDataMsg') as { planeMatrix?: Record<string, number> } | undefined)?.planeMatrix;
        if (!Array.isArray(sketch?.entities) || !Array.isArray(sketch.constraints)) throw new Missing('Found the sketch, but not in the shape cadflow expects.');
        const unbuilt = `Onshape has not built sketch ${id}, so cadflow cannot say where its entities are. Onshape builds no sketch that is suppressed or below the rollback bar.`;
        if (!m) throw new Refused(unbuilt);
        // The plane's columns are its x, its y and its normal, then its origin.
        const origin = [m.m03!, m.m13!, m.m23!];
        const [x, y] = [[m.m00!, m.m10!, m.m20!], [m.m01!, m.m11!, m.m21!]];
        if (![...origin, ...x, ...y].every(Number.isFinite)) throw new Missing('Found the sketch, but not in the shape cadflow expects.');
        // The view draws in single precision, so a ten-thousandth of a millimetre is as close as it goes.
        const round = (mm: number) => Math.round(mm * 1e4) / 1e4 + 0;
        const managers = use('sketchGeometry') as { getManager: () => { displayedPartStudio?: { sketchComponent?: unknown } } | null };
        const view = managers.getManager()?.displayedPartStudio?.sketchComponent as { retrieveSketchEntityDeterministicId(feature: string, entity: string): string | null; idToMetaData: Record<string, { meshIncrement?: { points?: ArrayLike<number> } } | undefined> } | undefined;
        if (!isFunction(view, 'retrieveSketchEntityDeterministicId') || typeof view?.idToMetaData !== 'object' || view.idToMetaData === null) throw new Missing('Found the 3D view, but not where it draws sketches.');
        const drawn = (entity: string): [number, number] => {
          const found = view.retrieveSketchEntityDeterministicId(id, entity);
          const points = found ? view.idToMetaData[found]?.meshIncrement?.points : undefined;
          if (!points || points.length < 3) throw new Refused(unbuilt);
          const d = [points[0]! - origin[0]!, points[1]! - origin[1]!, points[2]! - origin[2]!];
          const along = (axis: number[]) => (d[0]! * axis[0]! + d[1]! * axis[1]! + d[2]! * axis[2]!) * 1000;
          return [round(along(x)), round(along(y))];
        };
        const apart = (a: [number, number], b: [number, number]) => round(Math.hypot(a[0] - b[0], a[1] - b[1]));
        const entities = sketch.entities.map((e) => {
          const [entity, construction] = [String(e.entityId), e.isConstruction === true];
          const geometry = (e.geometry as Msg | undefined)?.getMessageName().replace('bsedit.GBTCurveGeometry', '') ?? '';
          if (classOf(e) === 'SketchPoint') return { point: entity, at: drawn(entity) };
          if (classOf(e) === 'SketchCurveSegment' && geometry === 'Line') return { line: entity, from: drawn(String(e.startPointId)), to: drawn(String(e.endPointId)), construction };
          if (geometry === 'Circle') {
            const center = drawn(String(e.centerId));
            if (classOf(e) === 'SketchCurve') return { circle: entity, center, radius: apart(center, drawn(entity)), construction };
            const [from, to] = [drawn(String(e.startPointId)), drawn(String(e.endPointId))];
            return { arc: entity, center, radius: apart(center, from), from, to, clockwise: (e.geometry as Msg).clockwise === true, construction };
          }
          const other = /Text/.test(classOf(e)) ? 'text' : /Image/.test(classOf(e)) ? 'image' : /Spline/.test(geometry) ? 'spline' : geometry === 'Ellipse' ? 'ellipse' : geometry === 'Conic' ? 'conic' : 'curve';
          return { other: entity, kind: other, construction };
        });
        const constraints = sketch.constraints.map((c) => {
          const parameters = (c.parameters ?? []) as Msg[];
          const holds = parameters.filter((p) => classOf(p) === 'ParameterString' && String(p.parameterId).startsWith('local') && p.value).map((p) => String(p.value));
          const external = parameters.filter((p) => classOf(p) === 'ParameterQueryList').flatMap((p) => ((p.queries ?? []) as Msg[]).flatMap((q) => (q.deterministicIds ?? []) as string[]));
          // Onshape's dimension tool also keeps where the label sits, in quantities whose ids start with label.
          const value = parameters.find((p) => classOf(p) === 'ParameterQuantity' && !String(p.parameterId).startsWith('label'))?.expression;
          const direction = parameters.find((p) => classOf(p) === 'ParameterEnum' && p.parameterId === 'direction')?.value;
          return {
            id: String(c.entityId),
            type: constraintNames[c.constraintType as number] ?? 'other',
            holds,
            ...(external.length > 0 ? { external } : {}),
            ...(value === undefined ? {} : { value: String(value) }),
            ...(direction === undefined ? {} : { direction: String(direction).toLowerCase() }),
          };
        });
        const mm = (v: number[]) => v.map((n) => round(n * 1000));
        return { id, name: listed(node).name, plane: { origin: mm(origin), x: x.map((n) => n + 0), y: y.map((n) => n + 0) }, entities, constraints };
      },
    },
    // A Variable feature keeps its expression in the parameter its type picks, such as lengthValue.
    // One that measures or reads a table has no expression of its own, so it is left out.
    'partStudio.variables': {
      places: ['partStudio'],
      needs: ['activeElement', 'featureList'],
      run: () =>
        (use('featureList') as unknown[])
          // A custom feature can share the type, but only Onshape's own has no namespace.
          .filter((node) => get(node, 'featureType') === 'assignVariable' && !get(node, 'namespace'))
          .map((node) => {
            const parameters = ((get(node, 'featureMsg') as { parameters?: unknown } | undefined)?.parameters ?? []) as { parameterId: string; value?: unknown; expression?: unknown }[];
            const holding = (id: string) => parameters.find((p) => p.parameterId === id);
            const type = String(holding('variableType')?.value ?? '').toLowerCase();
            return { mode: holding('mode')?.value, name: String(holding('name')?.value ?? ''), type, expression: String(holding(`${type}Value`)?.expression ?? ''), description: String(holding('description')?.value ?? ''), feature: get(node, 'featureId') as string };
          })
          .filter(({ mode }) => mode === 'ASSIGNED')
          .map(({ mode: _mode, ...variable }) => variable),
    },
    // Each input as Onshape's configuration panel lists it, and the value the Part Studio shows it
    // in: a list's option id, a checkbox's true or false, a quantity's expression and a text's text.
    'partStudio.configuration': {
      places: ['partStudio'],
      needs: ['activeElement', 'configurations'],
      run: () => {
        const service = use('configurations') as { getElementConfiguration(id: string): { configurationParameters?: unknown } | undefined; getElementConfigurationPlainObject(id: string): Record<string, unknown> | null };
        const elementId = String(get(use('activeElement'), 'elementId'));
        const found = service.getElementConfiguration(elementId)?.configurationParameters ?? [];
        if (!Array.isArray(found)) throw new Missing('Found the configuration, but not in the shape cadflow expects.');
        type Input = { getMessageName(): string; parameterId: string; parameterName: string; defaultValue?: unknown; quantityType?: number; options?: { option: string; optionName: string }[]; rangeAndDefault?: { units?: string; minValue?: number; maxValue?: number; defaultValue?: number } };
        const types: Record<string, string> = { Enum: 'list', Boolean: 'checkbox', Quantity: 'quantity', String: 'text' };
        // Onshape's units, as an expression writes them.
        const unitWords: Record<string, string> = { millimeter: 'mm', centimeter: 'cm', meter: 'm', inch: 'in', foot: 'ft', yard: 'yd', degree: 'deg', radian: 'rad' };
        const inputs = found.map((wrapper) => {
          const input = (wrapper as { gbtConfigurationParameter: Input }).gbtConfigurationParameter;
          const kind = input.getMessageName().replace('bsedit.GBTMConfigurationParameter', '');
          const type = types[kind];
          const range = input.rangeAndDefault ?? {};
          const units = String(range.units ?? '');
          // A kind cadflow does not know, or a number without its range, would be read wrong.
          if (!type || (type === 'quantity' && ![range.minValue, range.maxValue, range.defaultValue].every(Number.isFinite))) throw new Missing('Found the configuration, but not in the shape cadflow expects.');
          const about =
            type === 'list'
              ? { options: (input.options ?? []).map((o) => ({ id: o.option, name: o.optionName })), default: String(input.defaultValue) }
              : type === 'quantity'
                ? { units, min: Number(range.minValue), max: Number(range.maxValue), default: units ? `${Number(range.defaultValue)} ${unitWords[units] ?? units}` : String(Number(range.defaultValue)) }
                : type === 'checkbox'
                  ? { default: input.defaultValue === true }
                  : { default: String(input.defaultValue ?? '') };
          // A number input by its kind, in the words a new input takes.
          const shownType = type === 'quantity' ? ({ 1: 'integer', 2: 'real', 3: 'length', 4: 'angle' } as Record<number, string>)[input.quantityType ?? 0] ?? (units === '' ? 'real' : units === 'degree' || units === 'radian' ? 'angle' : 'length') : type;
          return { id: input.parameterId, name: input.parameterName, type: shownType, ...about };
        });
        // The plain configuration gives each value as text, a checkbox's as 'true' or 'false', and
        // leaves out an input at its default. A value in another form would be read wrong.
        const set = service.getElementConfigurationPlainObject(elementId) ?? {};
        const values = Object.fromEntries(
          inputs.map((i) => {
            const shown = Object.hasOwn(set, i.id) ? set[i.id] : undefined;
            if (shown === undefined) return [i.id, i.default];
            if (typeof shown !== 'string' || (i.type === 'checkbox' && shown !== 'true' && shown !== 'false')) throw new Missing('Found the configuration, but not in the shape cadflow expects.');
            return [i.id, i.type === 'checkbox' ? shown === 'true' : shown];
          }),
        );
        return { inputs, values };
      },
    },
    // The kinds of feature the Part Studio offers, Onshape's own and custom ones, with the parameters a
    // change sets and the kind of value each takes.
    'partStudio.featureTypes': {
      places: ['partStudio'],
      needs: ['activeElement', 'featureSpecs'],
      run: () => {
        type Spec = { getMessageName(): string; parameterId: string; parameterName?: string; options?: string[]; optionNames?: string[]; parameters?: Spec[] };
        const kinds: Record<string, string> = { Boolean: 'boolean', Enum: 'choice', Quantity: 'quantity', String: 'text', Query: 'geometry', FeatureList: 'features', LookupTablePath: 'lookup', Array: 'list', ReferencePartStudio: 'partStudio' };
        const parameter = (p: Spec): Record<string, unknown> => {
          const kind = kinds[p.getMessageName().replace('bsedit.GBTParameterSpec', '')] ?? 'other';
          return {
            id: p.parameterId,
            name: String(p.parameterName ?? p.parameterId),
            kind,
            ...(kind === 'choice' ? { options: (p.options ?? []).map((id, i) => ({ id, name: String(p.optionNames?.[i] ?? id) })) } : {}),
            ...(kind === 'list' ? { items: (p.parameters ?? []).map(parameter) } : {}),
          };
        };
        type Specs = { gbtSpec?: { featureType: string; featureTypeName: string; namespace: string; linkedLocationName?: string; parameters: Spec[] } }[];
        const elementId = String(get(use('activeElement'), 'elementId'));
        const specs = () => specSet(elementId) as Specs | undefined;
        // Onshape loads the specs a while after the Part Studio shows.
        return settle(() => Array.isArray(specs()), null, 'Onshape did not load what this Part Studio offers in time. Try again in a moment.', 15_000).then(() =>
          specs()!
            .map((s) => s.gbtSpec!)
            .filter(Boolean)
            .map((g) => ({ type: g.featureType, name: g.featureTypeName, from: g.namespace ? studioName(g.namespace, elementId, g.linkedLocationName ?? '') : null, parameters: g.parameters.map(parameter) }))
            // Onshape's own first, so the first of a type is the one a change adds when given no from,
            // as long as no other Feature Studio has that type without one of Onshape's.
            .toSorted((a, b) => Number(a.from !== null) - Number(b.from !== null)),
        );
      },
    },
    'partStudio.parts': {
      places: ['partStudio'],
      needs: ['activeElement', 'parts'],
      run: () => {
        type Part = {
          id: string;
          name: string;
          isHidden?: boolean;
          isFlattenedSheetMetalBody?: boolean;
          isBendCenterLineBody?: boolean;
          material?: { id?: string; name?: string; libraryName?: string; properties?: Record<string, { value?: string; units?: string }> };
          appearance?: { color?: Uint8Array; opacity?: number };
        };
        const hex = (color: Uint8Array) => `#${Array.from(color, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
        // The list draws a sheet metal part's flat and bend lines under the part, not as parts.
        const listed = (use('parts') as { getPartsArray: () => Part[] }).getPartsArray().filter((part) => !part.isFlattenedSheetMetalBody && !part.isBendCenterLineBody);
        return listed.map((part) => {
          const m = part.material;
          const density = m?.properties?.DENS;
          // A colour of the part's own; without one Onshape draws it in a colour of its choosing.
          const own = part.appearance?.color?.length === 3 ? part.appearance : null;
          return {
            id: part.id,
            name: part.name,
            material: m?.id ? { name: String(m.name ?? ''), library: m.libraryName || null, density: density?.units === 'kg/m^3' ? Number(density.value) : null } : null,
            color: own ? hex(own.color!) : null,
            opacity: own ? Math.round(((own.opacity ?? 255) / 255) * 100) / 100 : 1,
            hidden: part.isHidden === true,
          };
        });
      },
    },
    'partStudio.geometry': {
      places: ['partStudio'],
      needs: ['activeElement', 'viewer', 'partGeometry'],
      run: (args) => {
        const ids = args.ids;
        if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) throw new RangeError('ids must be a list of ids, such as selection.changed gives.');
        const none = frameOf(undefined);
        // `drawn`: as the view draws it now, for the selection and the pointer (see drawnStudio).
        return drawnStudio(args.drawn === true).then(({ meta }) => (ids as string[]).map((id) => itemOf(id, Object.hasOwn(meta, id) ? meta[id] : undefined, none)));
      },
    },
    // An instance's part is its Part Studio's, drawn where the instance's transform puts it.
    'assembly.geometry': {
      places: ['assembly'],
      needs: ['activeElement', 'viewer', 'occurrences', 'assemblyGeometry'],
      run: (args) => {
        if (!Array.isArray(args.items)) throw new RangeError('items must be a list of { instance, id } or { path, id }, such as an Item or assembly.tree gives.');
        const items = (args.items as unknown[]).map((item) => {
          const id = (item as { id?: unknown } | null)?.id;
          if (typeof id !== 'string') throw new RangeError("Give each item Onshape's id of a face, edge or vertex, as { instance, id } or { path, id }.");
          return { path: pathOf(item), id };
        });
        return drawnAssembly(args.drawn === true).then((drawn) => {
          const unread = new Set<string>();
          const answer = items.map(({ path, id }) => {
            const { where, part } = drawnPart(drawn, path);
            if (!part) return void unread.add(where);
            const meta = Object.hasOwn(part.meta, id) ? part.meta[id] : undefined;
            if (!meta || !part.bodies.has(String(meta.bodyId))) return null;
            const item = itemOf(id, meta, part.frame);
            return item && { ...item, path };
          });
          if (unread.size > 0) throw notDrawn([...unread]);
          return answer;
        });
      },
    },
    'partStudio.partGeometry': {
      places: ['partStudio'],
      needs: ['activeElement', 'viewer', 'partGeometry'],
      run: (args) => {
        if (typeof args.part !== 'string' || args.part === '') throw new RangeError("part must be a part's name or id, such as partStudio.parts gives.");
        const given = args.part;
        return drawnStudio().then(({ meta, bodies }) => {
          // A part the view draws by its id, or one the part list names.
          const part = Object.hasOwn(bodies, given) ? given : oneNamed(given, (use('parts') as { getPartsArray(): { id: unknown; name: unknown }[] }).getPartsArray().map((p) => ({ id: String(p.id), name: String(p.name) })), ['part', 'parts'], 'This Part Studio');
          const body = Object.hasOwn(bodies, part) ? bodies[part] : undefined;
          if (!body) throw fail('not-found', `The Part Studio on screen does not draw ${given} now.`);
          if (body.isTessellationLoaded === false) throw notDrawn([part]);
          return partOf(meta, madeOf([part], [body]), frameOf(undefined));
        });
      },
    },
    // Each item carries the instance's path, as assembly.geometry's do.
    'assembly.partGeometry': {
      places: ['assembly'],
      needs: ['activeElement', 'viewer', 'occurrences', 'assemblyGeometry'],
      run: (args) => {
        const path = pathOf(args);
        return drawnAssembly().then((drawn) => {
          const { where, part } = drawnPart(drawn, path);
          if (!part) throw notDrawn([where]);
          const { faces, edges, vertices } = partOf(part.meta, part.bodies, part.frame);
          const placed = (item: Record<string, unknown>) => ({ ...item, path });
          return { faces: faces.map(placed), edges: edges.map(placed), vertices: vertices.map(placed) };
        });
      },
    },
    'partStudio.alongLine': {
      places: ['partStudio'],
      needs: ['activeElement', 'viewer', 'partGeometry'],
      run: (args) => {
        const line = lineOf(args.line);
        return drawnStudio().then(({ meta, bodies }) => {
          const hits: { face: string; part: string; from: number; to: number }[] = [];
          const unread: string[] = [];
          const faces = facesByBody(meta);
          const seen = new Set<string>();
          for (const [id, body] of Object.entries(bodies)) {
            if (!crossable(body)) continue;
            if (body!.isTessellationLoaded === false) {
              unread.push(id);
              continue;
            }
            // A composite part's faces are on the bodies it is made of.
            for (const part of madeOf([id], [body!])) {
              if (seen.has(part)) continue;
              seen.add(part);
              if (meetsBox(line, (bodies[part] ?? body)!.bounds)) hits.push(...runsAlong(line, faces.get(part) ?? [], meta).map((run) => ({ ...run, part })));
            }
          }
          return { hits: hits.sort(runsOrder).map(inMmAlong), unread };
        });
      },
    },
    // Every instance of a part the Assembly shows, each where its transform puts it. Instances of
    // the same part share its Part Studio, so its faces are sorted by body once.
    'assembly.alongLine': {
      places: ['assembly'],
      needs: ['activeElement', 'viewer', 'occurrences', 'assemblyGeometry'],
      run: (args) => {
        const line = lineOf(args.line);
        return drawnAssembly().then((drawn) => {
          const hits: { face: string; part: string; path: string[]; from: number; to: number }[] = [];
          const unread: string[][] = [];
          const sorted = new Map<unknown, Map<string, string[]>>();
          for (const occurrence of Object.values(drawn.occurrences)) {
            const parts = Array.isArray(occurrence?.partIds) ? (occurrence.partIds as unknown[]).map(String) : [];
            const path = (occurrence?.occurrenceData?.occurrence as { path?: unknown } | undefined)?.path;
            if (parts.length === 0 || !Array.isArray(path)) continue;
            const studio = drawn.manager.getPartStudioDataFromOccurrence(occurrence!.occurrenceData!.occurrence);
            const meta = studio?.bodyComponent?.idToMetaData;
            const bodies = studio?.bodyComponent?.bodyMetaData ?? {};
            if (!meta || parts.some((part) => !bodies[part] || bodies[part].isTessellationLoaded === false)) {
              unread.push(path.map(String));
              continue;
            }
            if (!sorted.has(meta)) sorted.set(meta, facesByBody(meta));
            const there = lineIn(occurrence!.occurrenceData!.transform, line);
            for (const part of madeOf(parts, parts.map((id) => bodies[id]!))) {
              const body = bodies[part] ?? bodies[parts[0]!];
              if (!crossable(body) || !meetsBox(there, body!.bounds)) continue;
              hits.push(...runsAlong(there, sorted.get(meta)!.get(part) ?? [], meta).map((run) => ({ face: run.face, part, path: path.map(String), from: run.from, to: run.to })));
            }
          }
          return { hits: hits.sort(runsOrder).map(inMmAlong), unread };
        });
      },
    },
    // A folder in the feature list is a start node and an end node around what it holds, known by
    // its start node's id.
    'partStudio.folders': {
      places: ['partStudio'],
      needs: ['activeElement', 'featureList'],
      run: () => {
        const folders: { id: string; name: string; folder: string | null; holds: string[] }[] = [];
        const open: (typeof folders)[number][] = [];
        for (const node of use('featureList') as unknown[]) {
          if (get(node, 'isDefaultFeature') || get(node, 'isRollbackBar')) continue;
          const id = String(get(node, 'isFolder') ? get(node, 'nodeId') : get(node, 'featureId'));
          if (get(node, 'isFolder') && !(node as { getNodeMsg: () => { isStartFolder?: boolean } }).getNodeMsg().isStartFolder) {
            open.pop();
            continue;
          }
          open.at(-1)?.holds.push(id);
          if (get(node, 'isFolder')) {
            const folder = { id, name: String(get(node, 'name')), folder: open.at(-1)?.id ?? null, holds: [] };
            folders.push(folder);
            open.push(folder);
          }
        }
        return folders;
      },
    },
    'assembly.tree': {
      places: ['assembly'],
      needs: ['documentModel', 'activeElement', 'assemblyTree', 'occurrences'],
      run: () => {
        type TreeNode = {
          getMessageName(): string;
          displayName?: string;
          status?: { statusType?: number; statusMsg?: string; suppressed?: boolean };
          commonFlags?: number;
          partOrFeatureId?: string;
          referenceData?: { documentId?: string; elementId?: string; versionId?: string };
          standardContent?: boolean;
          revisionData?: { isValidRevisionReference?: () => boolean };
          indexInParent?: number;
          // 1 for an instance of an Assembly, 0 for one of a part.
          type?: number;
          mateType?: string;
          mateConnectors?: string[];
          occurrences?: string[];
          relationType?: string;
          mates?: string[];
        };
        const tree = use('assemblyTree') as Map<string, TreeNode>;
        const occurrences = use('occurrences') as Record<string, { occurrenceData?: { transform: Record<string, number>; isFixed: boolean; isHidden: boolean } }>;
        const documentId = String(get(use('documentModel'), 'documentId'));
        // The tabs' names are extra: without them a source still has its ids.
        // Tab names are extra: a tab list cadflow cannot read leaves a source its ids.
        const tabNames = new Map<string, string>();
        try {
          for (const tab of tabsOf(use('documentModel'))) tabNames.set(tab.elementId, tab.name);
        } catch {}
        // Onshape's own word on each version an instance comes from, by the version's id and the
        // tab's, as its instance list marks it. Onshape fills it a moment after the Assembly opens,
        // and never marks standard content or an instance from a revision this way.
        const versions = (use('documentModel') as { externalOutOfDateReferenceData?: { versionIdAndElementIdToVersionInfo?: Record<string, { isOutOfDate?: boolean } | undefined> } | null }).externalOutOfDateReferenceData?.versionIdAndElementIdToVersionInfo ?? {};
        const outOfDate = (node: TreeNode) => {
          const from = node.referenceData;
          return node.standardContent !== true && node.revisionData?.isValidRevisionReference?.() !== true && !!from?.versionId && versions[`${from.versionId}${from.elementId ?? ''}`]?.isOutOfDate === true;
        };
        // Onshape's tree keeps only ids; a tab of this workspace is named by the tab bar.
        const sourceOf = (from: string, versionId: string, elementId: string, partId: string) => ({
          documentId: from,
          versionId,
          elementId,
          tab: from === documentId && !versionId ? (tabNames.get(elementId) ?? null) : null,
          partId,
        });
        const kind = (node: TreeNode | undefined) => node?.getMessageName().replace('assembly.tree.GBTAssemblyTree', '');
        // An instance or folder at the top sits by its own id; one in a folder by the folder's path,
        // a dot and its id. Onshape's own lists sit at the top too.
        const lists = new Set(['', 'Origin', 'itemList', 'loadList', 'mateList']);
        const inFolders = (path: string) => {
          const steps = path.split('.');
          return !lists.has(steps[0]!) && steps.slice(0, -1).every((_, i) => kind(tree.get(steps.slice(0, i + 1).join('.'))) === 'Folder');
        };
        const parent = (path: string) => path.split('.').at(-2) ?? null;
        // An instance's or pattern's suppression is the first of the tree node's common flags; its
        // status.suppressed stays false.
        const flagged = (node: TreeNode) => node.status?.suppressed === true || ((node.commonFlags ?? 0) & 1) === 1;
        // A row hidden with its eye has the second.
        const hidden = (node: TreeNode | undefined) => ((node?.commonFlags ?? 0) & 2) === 2;
        const state = (node: TreeNode, suppressed = node.status?.suppressed === true) => {
          const message = node.status?.statusMsg;
          return { state: suppressed ? 'suppressed' : (states[node.status?.statusType ?? 0] ?? 'error'), ...(message ? { message } : {}) };
        };
        const top = [...tree.entries()];
        // Onshape keeps metres; the api speaks millimetres. Rounded to a nanometre, so 60 mm reads as 60.
        const mm = (metres: number | undefined) => Math.round((metres ?? 0) * 1e6) / 1e3;
        const unit = (n: number | undefined) => Math.round((n ?? 0) * 1e9) / 1e9 + 0;
        type Instance = Record<string, unknown>;
        // An instance by its tree path, which holds the folders it is in. The 3D view keeps every
        // instance, those inside sub-assemblies too, by the ids of the instances alone, and places
        // each in this Assembly's frame, row by row.
        const instanceAt = (path: string, node: TreeNode, ids: string[]): Instance => {
          const shown = occurrences[ids.join('.')]?.occurrenceData;
          const t = shown?.transform ?? { m00: 1, m11: 1, m22: 1 };
          const inside = node.type === 1 ? { instances: within(path, ids) } : {};
          return {
            id: ids.at(-1)!,
            path: ids,
            name: String(node.displayName ?? ''),
            source: sourceOf(node.referenceData?.documentId || documentId, String(node.referenceData?.versionId ?? ''), String(node.referenceData?.elementId ?? ''), String(node.partOrFeatureId ?? '')),
            outOfDate: outOfDate(node),
            position: [mm(t.m03), mm(t.m13), mm(t.m23)],
            axes: { x: [unit(t.m00), unit(t.m10), unit(t.m20)], y: [unit(t.m01), unit(t.m11), unit(t.m21)], z: [unit(t.m02), unit(t.m12), unit(t.m22)] },
            fixed: shown?.isFixed === true,
            hidden: shown?.isHidden === true,
            suppressed: flagged(node),
            folder: kind(tree.get(path.split('.').slice(0, -1).join('.'))) === 'Folder' ? parent(path) : null,
            ...inside,
          };
        };
        // The instances of a sub-assembly sit under its tree path, in its own folders, beside its own
        // lists of items and mates.
        const within = (at: string, ids: string[]): Instance[] =>
          top
            .filter(([path, node]) => {
              if (!path.startsWith(`${at}.`) || kind(node) !== 'Instance') return false;
              const steps = path.slice(at.length + 1).split('.');
              return steps.slice(0, -1).every((_, i) => kind(tree.get(`${at}.${steps.slice(0, i + 1).join('.')}`)) === 'Folder') && !lists.has(steps[0]!);
            })
            .map(([path, node]) => instanceAt(path, node, [...ids, path.split('.').at(-1)!]));
        const instances = top.filter(([path, node]) => inFolders(path) && kind(node) === 'Instance').map(([path, node]) => instanceAt(path, node, [path.split('.').at(-1)!]));
        const folders = top
          .filter(([path, node]) => inFolders(path) && kind(node) === 'Folder')
          .map(([path, node]) => ({
            id: path.split('.').at(-1)!,
            name: String(node.displayName ?? ''),
            folder: parent(path),
            // In the order of the instance list, which Onshape numbers within each folder.
            holds: top
              .filter(([inner]) => inFolders(inner) && inner.startsWith(`${path}.`) && inner.split('.').length === path.split('.').length + 1)
              .toSorted(([, x], [, y]) => (x.indexInParent ?? 0) - (y.indexInParent ?? 0))
              .map(([inner]) => inner.split('.').at(-1)!),
          }));
        // What the mate list holds sits under `mateList.`, in its own folders.
        const inMateFolders = (path: string) => {
          const steps = path.split('.');
          return steps[0] === 'mateList' && steps.length > 1 && steps.slice(1, -1).every((_, i) => kind(tree.get(steps.slice(0, i + 2).join('.'))) === 'Folder');
        };
        const mateParent = (path: string) => (path.split('.').length > 2 ? path.split('.').at(-2)! : null);
        // In the order of the mate list: each folder where it sits, its contents after it, each level
        // in the order Onshape numbers it, then as the tree holds it.
        const held = new Map(top.map(([path], i) => [path, i]));
        const place = (path: string) =>
          path
            .split('.')
            .slice(1)
            .flatMap((_, i, steps) => {
              const at = `mateList.${steps.slice(0, i + 1).join('.')}`;
              return [tree.get(at)?.indexInParent ?? 0, held.get(at) ?? 0];
            });
        const before = (x: number[], y: number[]): number => (x.length === 0 || y.length === 0 ? x.length - y.length : x[0]! - y[0]! || before(x.slice(1), y.slice(1)));
        const features = top
          .filter(([path]) => inMateFolders(path))
          .map(([path, node]) => [path.split('.').at(-1)!, node, path] as const)
          .toSorted(([, , x], [, , y]) => before(place(x), place(y)));
        const pathOf = new Map(features.map(([id, , path]) => [id, path]));
        // Each of a mate's connectors is its own, under it; one made in the Assembly; or a part's own,
        // as the instance's id, a dot and the connector's feature id.
        const owner = (mate: string, connector: string) => {
          const at = pathOf.get(connector);
          const found = tree.get(`${pathOf.get(mate)}.${connector}`) ?? (at === undefined ? undefined : tree.get(at));
          if (found) return found.occurrences?.[0] ?? null;
          return connector.includes('.') ? connector.split('.')[0]! : null;
        };
        // Onshape's names for kinds, such as PIN_SLOT, in the api's words, such as pinSlot.
        const camel = (type: string | undefined) =>
          String(type ?? '')
            .toLowerCase()
            .replace(/_(.)/g, (_, letter: string) => letter.toUpperCase());
        // A tangent mate holds faces, not connectors, and its tree node names its instances. A kind
        // the api does not name, such as one Onshape adds later, reads as other.
        const mateTypes: Record<string, string> = { geometryMate: 'tangent', widthMate: 'width' };
        const known = ['fastened', 'revolute', 'slider', 'cylindrical', 'pinSlot', 'planar', 'ball', 'parallel'];
        const kindOf = (type: string | undefined) => mateTypes[String(type)] ?? (known.includes(camel(type)) ? camel(type) : 'other');
        const mates = features
          .filter(([, node]) => kind(node) === 'Mate')
          .map(([id, node, path]) => ({
            id,
            name: String(node.displayName ?? ''),
            type: kindOf(node.mateType),
            ...state(node),
            instances: node.mateType === 'geometryMate' ? [...(node.occurrences ?? [])] : (node.mateConnectors ?? []).map((connector) => owner(id, connector)),
            folder: mateParent(path),
            hidden: hidden(node),
          }));
        const connectors = features
          .filter(([, node]) => kind(node) === 'MateConnector')
          .map(([id, node, path]) => ({ id, name: String(node.displayName ?? ''), instance: node.occurrences?.[0] ?? null, ...state(node), folder: mateParent(path), hidden: hidden(node) }));
        const relations = features
          .filter(([, node]) => kind(node) === 'MateRelation')
          .map(([id, node, path]) => ({ id, name: String(node.displayName ?? ''), type: camel(node.relationType), mates: [...(node.mates ?? [])], ...state(node), folder: mateParent(path) }));
        const mateFolders = features
          .filter(([, node]) => kind(node) === 'Folder')
          .map(([id, node, path]) => ({
            id,
            name: String(node.displayName ?? ''),
            folder: mateParent(path),
            holds: features.filter(([, , inner]) => inner.startsWith(`${path}.`) && inner.split('.').length === path.split('.').length + 1).map(([inner]) => inner),
          }));
        // Patterns, mirrors and replicates sit at the top by their own ids, with what they make under them.
        const patterns = top
          .filter(([path, node]) => !path.includes('.') && kind(node) === 'ParametricInstance')
          .map(([path, node]) => ({ id: path, name: String(node.displayName ?? ''), ...state(node, flagged(node)) }));
        return { origin: { hidden: hidden(tree.get('Origin')) }, instances, mates, connectors, relations, folders, mateFolders, patterns };
      },
    },
    'view.turnTo': {
      places: ['partStudio', 'assembly'],
      needs: ['viewer', 'standardViews', 'shownView'],
      run: (args) => {
        const view = args.view;
        if (typeof view !== 'string' || !(view in views)) throw new RangeError(`view must be one of ${Object.keys(views).join(', ')}.`);
        (use('standardViews') as { animateToStandardView: (name: string) => void }).animateToStandardView(views[view]!);
        const shown = () => (use('shownView') as { getAttribute: (name: string) => unknown }).getAttribute('data-view-shown') === views[view];
        return settle(shown, undefined, `Onshape did not turn the view to ${view}. It may still be loading the model: try again.`);
      },
    },
    'view.fit': {
      places: ['partStudio', 'assembly'],
      needs: ['viewer', 'zoomFit'],
      run: () => {
        (use('zoomFit') as { zoomFit: () => void }).zoomFit();
      },
    },
  };

  return {
    ready() {
      try {
        return pieces.activeElement!.find() !== undefined;
      } catch {
        return false;
      }
    },
    selfTest(commit = true) {
      const here = place();
      return Object.entries(pieces)
        .filter(([, piece]) => piece.places.includes(here) || here === 'none')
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
    place,
    element() {
      try {
        const id = get(use('activeElement'), 'elementId');
        return typeof id === 'string' ? id : null;
      } catch {
        return null;
      }
    },
    workspace() {
      try {
        const id = get(use('documentModel'), 'workspaceId');
        return typeof id === 'string' ? id : null;
      } catch {
        return null;
      }
    },
    watch(kind, fn) {
      // Onshape's own code is mid-change when it tells a watcher: what cadflow does about it waits
      // for a task of its own, so a slow or failing package never holds Onshape up.
      // A stopped watch tells nothing more, even what it queued; nor does a told dialog that has gone.
      let last: string | undefined;
      let watching = true;
      const tell = (data: unknown, still = () => true) => {
        const key = JSON.stringify(data);
        if (key === last) return;
        last = key;
        setTimeout(() => {
          if (!watching || !still()) return;
          try {
            fn(data);
          } catch {
            // The watcher's failure is its own.
          }
        }, 0);
      };
      try {
        if (kind === 'model') {
          const element = use('modelVersion') as { on: (name: string, fn: () => void) => void; off: (name: string, fn: () => void) => void };
          const elementId = String(get(element, 'elementId'));
          const changed = () => {
            last = undefined;
            tell({ elementId });
          };
          element.on('change:microversionId', changed);
          return () => {
            watching = false;
            element.off('change:microversionId', changed);
          };
        }
        if (kind === 'dialog') {
          type Feature = { getFeatureType: () => unknown; getFeatureId: () => unknown; getIsNewFeature: () => unknown };
          type Controller = { getActiveFeatureController: () => { featureModel?: Feature } | null };
          type Dialog = { querySelectorAll: (selector: string) => Iterable<{ getAttribute: (name: string) => string | null }> };
          use('featureDialogs');
          const doc = any.document as unknown as { querySelector: (selector: string) => Dialog | null; documentElement: unknown };
          const rowsOf = (dialog: Dialog) => [...dialog.querySelectorAll('.os-parameter-list-item[data-parameter-id]')].map((row) => row.getAttribute('data-parameter-id')).filter((id) => typeof id === 'string');
          // Onshape makes the dialog anew each time one opens, shows it empty, draws all its rows a
          // moment later, and takes it out as it closes. It redraws the rows as the person works,
          // which is the same dialog. A dialog is told once, when its rows first show.
          // shortcut: a dialog with no parameters is never told; none has been met.
          const open = doc.querySelector('#feature-dialog');
          let told = open && rowsOf(open).length > 0 ? open : null;
          const observer = new (any.MutationObserver as unknown as new (fn: () => void) => { observe: (target: unknown, options: object) => void; disconnect: () => void })(() => {
            const now = doc.querySelector('#feature-dialog');
            if (!now || now === told) return;
            const parameters = rowsOf(now);
            if (parameters.length === 0) return;
            try {
              // Looked up each time: Onshape makes a new document controller when the workspace changes.
              const feature = (use('featureDialogs') as Controller).getActiveFeatureController()?.featureModel;
              const type = feature?.getFeatureType();
              const featureId = feature?.getFeatureId();
              if (typeof type !== 'string' || typeof featureId !== 'string') return;
              told = now;
              last = undefined;
              tell({ feature: type, featureId, isNew: feature!.getIsNewFeature() === true, parameters }, () => doc.querySelector('#feature-dialog') === now);
            } catch {
              // Onshape is still making the dialog's feature, or changed: the next change looks again.
            }
          });
          observer.observe(doc.documentElement, { childList: true, subtree: true });
          return () => {
            watching = false;
            observer.disconnect();
          };
        }
        const piece = kind === 'selection' ? 'selection' : 'pointer';
        const read = () => {
          const models = (use(piece) as { models: unknown[] }).models;
          return kind === 'selection' ? { ids: models.map(idOf).filter((id) => id !== null) } : { over: idOf(models[0]) };
        };
        last = JSON.stringify(read());
        const subscription = (use(piece) as ReturnType<typeof list>).eventObservable.subscribe(() => {
          try {
            tell(read());
          } catch {
            // The list went while Onshape changed it; the next change reads the new one.
          }
        });
        return () => {
          watching = false;
          subscription.unsubscribe();
        };
      } catch {
        return null;
      }
    },
    call(name, args) {
      const fn = Object.hasOwn(functions, name) ? functions[name] : undefined;
      if (!fn) return { error: { code: 'unknown-function', message: `The toolkit has no function named ${name}.` } };
      const missing = fn.needs.find((piece) => off.has(piece) || options.fail.includes(piece));
      if (missing) {
        return { error: { code: 'not-available', message: `${name} is off: Onshape's page has changed and cadflow could not find the ${missing}. Onshape itself is fine.` } };
      }
      const here = place();
      if (!fn.places.includes(here)) {
        const where = fn.places.map((p) => placeNames[p]).join(' or ');
        return { error: { code: 'wrong-place', message: `${name} works only in ${where}, and the tab on screen is ${placeNames[here]}.` } };
      }
      const failure = (error: unknown): ToolkitAnswer => {
        if (error instanceof Failure) return { error: { code: (error as Failure & { code: string }).code, message: error.message } };
        if (error instanceof RangeError) return { error: { code: 'invalid-args', message: error.message } };
        if (error instanceof Missing) return { error: { code: 'not-available', message: `${name} is off: ${error.message} Onshape itself is fine.` } };
        if (error instanceof Refused) return { error: { code: 'failed', message: error.message } };
        return { error: { code: 'failed', message: `Onshape refused ${name}: ${error instanceof Error ? error.message : String(error)}` } };
      };
      try {
        const value = fn.run(typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : {});
        return value instanceof Promise ? value.then((settled: unknown) => ({ value: settled }), failure) : { value };
      } catch (error) {
        return failure(error);
      }
    },
  };
}
