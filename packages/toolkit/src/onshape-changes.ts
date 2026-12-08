// Changing the Part Studio or Assembly on screen: the toolkit's code that sends changes, so it
// names Onshape's internals. docs/internals/02_onshape.md says what it relies on.
//
// Like `onshapePage`, `onshapeChanges` runs in the page's own world, copied there as text: it must
// use nothing from outside its own body, which is why both places' changes share this one function
// and its one way of sending a step. It takes a plan from part-studio-changes.ts or
// assembly-changes.ts, which was checked before it got here.

import type { PlannedAssemblyChange, PlannedConnector } from './assembly-changes.ts';
import type { OnshapePage, ToolkitAnswer, ToolkitCheck } from './onshape-page.ts';
import type { PlannedChange } from './part-studio-changes.ts';

export interface OnshapeChanges {
  /** Looks for every piece changing the place on screen needs, as `OnshapePage.selfTest` does. */
  selfTest(commit?: boolean): ToolkitCheck[];
  /**
   * Runs `partStudio.change` or `assembly.change` with `{ plan, elementId, by }`: the step goes
   * only to the tab with that id, the one on screen when it was asked for, and its undo entries
   * name `by`. Any other name answers `unknown-function`. Never throws.
   */
  call(name: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
}

export function onshapeChanges(options: { fail: string[] }, root: unknown = globalThis): OnshapeChanges {
  type Any = Record<string, unknown> & ((...args: unknown[]) => unknown);
  type Msg = Record<string, unknown> & { getMessageName(): string; constructEditMessage(what: string, detail: string): string; clone(): Msg };
  type Node = { get(key: string): unknown };
  const any = root as Any;
  class Missing extends Error {}
  // A failure with the code the caller gets. No class fields: a bundler may move their set-up out
  // of this function's body.
  class Failure extends Error {}
  const fail = (code: string, message: string) => Object.assign(new Failure(message), { code });
  const codeOf = (failure: Failure) => (failure as Failure & { code: string }).code;
  const has = (value: unknown, ...names: string[]) =>
    typeof value === 'object' && value !== null && names.every((name) => typeof (value as Record<string, unknown>)[name] === 'function');
  const shapeless = () => new Missing('Found, but not in the shape cadflow expects.');
  const btTs = () => any.btTs as Any | undefined;
  const call = (target: unknown, name: string, ...args: unknown[]) => (target as Record<string, (...a: unknown[]) => unknown>)[name]!(...args);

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
  // Every message class in that module, found once; findClasses also checks the ones changing needs.
  let classes: Map<string, new () => Msg> | undefined;
  function allClasses(): Map<string, new () => Msg> {
    if (classes) return classes;
    const chunks = any.webpackChunkNewton as unknown[] | undefined;
    if (!Array.isArray(chunks)) throw new Missing('Not found.');
    let require: (((id: string) => Record<string, unknown>) & { m: Record<string, unknown> }) | undefined;
    chunks.push([[Symbol('cadflow')], {}, (r: typeof require) => (require = r)]);
    if (!require || typeof require.m !== 'object') throw shapeless();
    const needle = 'getMessageName(){return"ui.GBTUiAddFeatureCall"}';
    const id = Object.keys(require.m).find((key) => Function.prototype.toString.call(require!.m[key]).includes(needle));
    if (id === undefined) throw new Missing('Not found.');
    const found = new Map<string, new () => Msg>();
    for (const value of Object.values(require(id))) {
      const proto = (value as { prototype?: { getMessageName?: unknown } } | null)?.prototype;
      if (typeof value !== 'function' || typeof proto?.getMessageName !== 'function') continue;
      try {
        found.set((proto.getMessageName as () => string).call(Object.create(proto as object)), value as new () => Msg);
      } catch {
        // Not a message class.
      }
    }
    return (classes = found);
  }
  function findClasses(): Map<string, new () => Msg> {
    const found = allClasses();
    if (!needed.every((name) => found.has(name))) throw shapeless();
    return found;
  }
  // The classes only changing an Assembly needs, in the same module, so a missing one turns off
  // only assembly.change.
  const assemblyNeeded = [
    'ui.document.GBTUiQueryInsertablesForConfiguration',
    'ui.assembly.GBTUiAssemblyInsertOccurrence',
    'ui.assembly.GBTUiCreateInferencedMate',
    'ui.assembly.GBTUiCreateMateConnectorAtInstanceOrigin',
    'ui.assembly.GBTUiAssemblyAddNode',
    'ui.assembly.GBTUiAssemblyTreeItemDefinitionRequest',
    'ui.assembly.GBTUiChangeOccurrenceFixedStatus',
    'ui.assembly.GBTUiChangeOccurrenceVisibility',
    'assembly.GBTAlignAxisTransformOccurrences',
    'assembly.GBTOccurrence',
    'assembly.GBTMInferenceQueryWithOccurrence',
    'assembly.GBTMFeatureQueryWithOccurrence',
  ];
  const make = (name: string, fields: Record<string, unknown> = {}) => {
    const found = allClasses().get(name);
    if (!found) throw new Missing(`Onshape's message ${name} was not found.`);
    return Object.assign(new found(), fields);
  };

  const pieces: Record<string, () => unknown> = {
    messageClasses: findClasses,
    documentController: () => {
      const found = ((((btTs()?.ui as Any | undefined)?.controller as Any | undefined)?.documentcontroller as Any | undefined)?.Controller as Any | undefined)?.getOpenDocumentController;
      const controller = typeof found === 'function' ? (found as () => unknown)() : undefined;
      if (controller == null) throw new Missing('Not found.');
      if (!has(controller, 'getActiveElementController', 'getActiveFeatureListController', 'sendUndoRedo') || !has((controller as Any).documentModel, 'on', 'get')) throw shapeless();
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
      if (connection == null) throw new Missing('Not found.');
      const raw = (connection as Any).connection as Any | undefined;
      if (!has(connection, 'callAndPromise', 'send') || !has(raw, 'getMessagesToServerObservable') || typeof raw?.waitingPromises !== 'object') throw shapeless();
      watch(raw!);
      return connection;
    },
    assemblyClasses: () => {
      const found = findClasses();
      if (!assemblyNeeded.every((name) => found.has(name))) throw shapeless();
      return found;
    },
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
    featureSpecs: () => {
      const specs = (((btTs()?.elements as Any | undefined)?.featureSpecs as Any | undefined)?.FeatureSpecManager as Any | undefined)?.instance;
      if (specs == null) throw new Missing('Not found.');
      if (!has(specs, 'getFeatureSpec')) throw shapeless();
      return specs;
    },
    undoList: () => {
      const list = ((use('documentController') as Any).commandToolbarController as Any | undefined)?.commandToolbarModel as Any | undefined;
      if (list == null) throw new Missing('Not found.');
      if (!Array.isArray(list.undoStrings) || !Array.isArray(list.redoStrings)) throw shapeless();
      return list;
    },
  };
  const off = new Map<string, string>();
  function use(piece: string): unknown {
    if (off.has(piece)) throw new Missing(off.get(piece));
    if (options.fail.includes(piece)) throw new Missing('Not found (simulated by CADFLOW_TOOLKIT_FAIL).');
    return pieces[piece]!();
  }
  const documentModel = () => (use('documentController') as { documentModel: Any & Node }).documentModel;
  // The tab on screen, whichever kind it is.
  const active = () => {
    const found = call(documentModel(), 'getActiveElement') as Any | null;
    if (found == null || !has(found, 'get', 'getNodeModelFromFeatureId')) throw new Missing('The tab on screen was not found.');
    return found as Any & Node;
  };
  const element = () => {
    const found = active();
    if (!has(found, 'getRollbackBarNodeId', 'locationBeforeNode') || !Array.isArray(found.nodes)) throw new Missing('The Part Studio was not found.');
    return found as Any & Node & { nodes: Node[] };
  };
  type Kind = 'partStudio' | 'assembly';
  const placeNow = (): Kind | null => {
    try {
      const type = active().get('elementType');
      return type === 0 ? 'partStudio' : type === 1 ? 'assembly' : null;
    } catch {
      return null;
    }
  };
  const tabName: Record<Kind, string> = { partStudio: 'Part Studio', assembly: 'Assembly' };

  // Onshape's numbers for the kinds of sketch constraint, as its messages carry them.
  const constraintNumbers: Record<string, number> = { COINCIDENT: 1, PARALLEL: 2, VERTICAL: 3, HORIZONTAL: 4, PERPENDICULAR: 5, CONCENTRIC: 6, TANGENT: 9, EQUAL: 10, LENGTH: 11, DISTANCE: 12, RADIUS: 14, FIX: 16, DIAMETER: 25 };
  const answerWithin = 20_000;

  // Sends one message through the connection Onshape's own dialogs use, and waits for its answer.
  // Onshape's promise has no time limit of its own.
  // The messages steps sent, so an edit anything else sends while a step runs is told apart.
  const sending = new WeakSet<object>();
  function send(message: Msg): Promise<unknown> {
    sending.add(message);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(fail('failed', 'Onshape did not answer in time. The change may still be made: look at the feature list.')), answerWithin);
      const settle = (fn: () => void) => {
        clearTimeout(timer);
        // Onshape's own handlers of what the answer brought run first.
        setTimeout(fn, 0);
      };
      try {
        (call(use('connection'), 'callAndPromise', message) as PromiseLike<unknown>).then(
          (value) => {
            // Some answers come back as answers but carry Onshape's refusal, such as a move that
            // mates hold in place.
            const refused = (value as { error?: unknown } | null)?.error;
            settle(() => (typeof refused === 'string' && refused ? reject(fail('rejected', `Onshape refused it: ${refused}`)) : resolve(value)));
          },
          (error: unknown) => {
            const text = (error as { message?: unknown; data?: { message?: unknown } } | null)?.message ?? (error as { data?: { message?: unknown } } | null)?.data?.message;
            settle(() => reject(fail('rejected', `Onshape refused it: ${typeof text === 'string' ? text : String(error)}`)));
          },
        );
      } catch (error) {
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  // Sends a message Onshape's own dialogs send with no answer, such as the start of an edit.
  function post(message: Msg): void {
    sending.add(message);
    call(use('connection'), 'send', message);
  }

  // Every edit this tab sends that no step sent, such as the person's own or their Ctrl+Z, counted
  // from the first look at the connection. While the count stays the same, Onshape's undo list holds
  // nothing from this tab but the steps' changes. A reconnect brings a new connection, watched anew.
  let others = 0;
  const watched = new WeakSet<object>();
  // No call waits on Onshape: every edit sent so far is answered, and Onshape sends its undo list
  // before it answers, so the undo list holds them all.
  const idle = () => Object.keys(((use('connection') as Any).connection as { waitingPromises: object }).waitingPromises).length === 0;
  // A step is being sent: its changes are in the undo list or on their way.
  let running = false;
  function watch(raw: Any): void {
    if (watched.has(raw)) return;
    const observable = call(raw, 'getMessagesToServerObservable');
    if (!has(observable, 'subscribe')) throw shapeless();
    watched.add(raw);
    let subscribing = true;
    call(observable, 'subscribe', (message: unknown) => {
      try {
        // Runs inside Onshape's sending: never throws. A message from before the watch is not one.
        const sent = ((message as { call?: unknown } | null)?.call ?? message) as { editDescription?: unknown } | null;
        if (!subscribing && sent && typeof sent.editDescription === 'string' && sent.editDescription && !sending.has(sent)) others++;
      } catch {
        // Whatever it was, no step sent it.
      }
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
  const features = () => element().nodes.filter((n) => !n.get('isDefaultFeature') && !n.get('isRollbackBar') && n.get('isFeature') !== false);
  const failing = () => new Set(features().filter((n) => n.get('hasRegenError') === 3 && n.get('suppressed') !== true).map((n) => n.get('featureId') as string));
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
  interface Step {
    elementId: string;
    descriptions: string[];
    after: string[];
  }
  const done: Step[] = [];
  const undone: Step[] = [];
  const hooked = new WeakSet<object>();
  function widen(message: Msg): void {
    try {
      const lists = use('undoList') as { undoStrings: string[]; redoStrings: string[] };
      const name = message.getMessageName();
      if (name === 'ui.GBTUiUndo' && message.undoSteps === 1) {
        const step = done.at(-1);
        if (!step || step.elementId !== message.elementId || running || unsure || !idle() || !sameList(lists.undoStrings, step.after) || lists.undoStrings.length !== step.after.length) return;
        sending.add(message);
        message.undoSteps = step.descriptions.length;
        message.editDescription = message.constructEditMessage('Undo', `${step.descriptions.length} steps`);
        undone.push(done.pop()!);
      } else if (name === 'ui.GBTUiRedo' && message.redoSteps === 1) {
        const step = undone.at(-1);
        if (!step || step.elementId !== message.elementId || running || unsure || !idle()) return;
        const under = step.after.slice(step.descriptions.length);
        if (!sameList(lists.undoStrings, under) || lists.undoStrings.length !== under.length || !sameList(lists.redoStrings, step.descriptions)) return;
        sending.add(message);
        message.redoSteps = step.descriptions.length;
        message.editDescription = message.constructEditMessage('Redo', `${step.descriptions.length} steps`);
        done.push(undone.pop()!);
      }
    } catch {
      // Runs inside Onshape's own undo: whatever happens here, its undo goes ahead unchanged.
    }
  }
  // Waits until Onshape shows a step's entries, so the next step starts from the undo list as it
  // is, and keeps the step for Ctrl+Z and Ctrl+Y.
  // Whether Onshape once failed to show a step's entries in time, though nothing else was sent: then
  // the undo list cannot be relied on in this tab, and no later step takes anything back.
  let unsure = false;
  async function remember(elementId: string, descriptions: string[], before: string[], othersAtStart: number): Promise<void> {
    if (descriptions.length === 0) return;
    const lists = use('undoList') as { undoStrings: string[] };
    // Another edit sent during the step is in the list too, so the list cannot show the step alone.
    const shown = (await until(() => others !== othersAtStart || aligned(lists.undoStrings, descriptions, before), 1500)) && others === othersAtStart;
    if (!shown && others === othersAtStart) unsure = true;
    // A step of one change is kept too, so its Ctrl+Z is a step's and not another edit.
    if (!shown) return;
    const model = documentModel();
    if (!hooked.has(model)) {
      call(model, 'on', 'beforeSendUndoRedoMessage', widen);
      hooked.add(model);
    }
    done.push({ elementId, descriptions, after: [...lists.undoStrings] });
    if (done.length > 50) done.shift();
    undone.length = 0;
  }

  // What a parameter holds, for comparing a change with what Onshape read back.
  function holds(parameter: Msg): string {
    const queries = Array.isArray(parameter.queries) ? (parameter.queries as Msg[]).map((q) => [q.deterministicIds, q.featureId]) : undefined;
    return JSON.stringify([parameter.value, parameter.expression, queries]);
  }

  /**
   * One change, ready to send: `start` looks at the model as the changes before it left it, and
   * answers null when the model already is as the change would make it, so nothing is sent.
   */
  interface Started {
    description: string;
    send(this: Started): Promise<void>;
  }
  interface Prepared {
    start(): Started | null | Promise<Started | null>;
    landed(): boolean | Promise<boolean>;
    /** A feature the change leaves that must build, even if it failed before the step. */
    mustBuild?(): string | undefined;
    /**
     * Whether the feature list shows the change. A change that has it counts as made only once it
     * does, never on the undo list's word, as the next change or step plans from the feature list.
     */
    mustShow?(): boolean;
  }
  type Value = { boolean: boolean } | { text: string } | { geometry: unknown };

  const optionsOf = (spec: Any, id: string) => {
    const found = ((call(spec, 'getBTFeatureSpec') as { parameters?: { parameterId: string; options?: string[] }[] }).parameters ?? []).find((p) => p.parameterId === id);
    return Array.isArray(found?.options) ? found.options : [];
  };
  // Sets a parameter to a value, by the kind of parameter Onshape's spec gives it. Geometry is a
  // Part Studio's: an Assembly's references are made by its own changes, never set by value.
  const fill = (parameter: Msg, type: string, spec: Any, value: Value, geometry?: (given: unknown) => Msg[]) => {
    const id = String(parameter.parameterId);
    const kind = parameter.getMessageName();
    const wrong = (what: string) => new RangeError(`${type}'s ${id} takes ${what}.`);
    if (kind === 'bsedit.GBTMParameterBoolean') {
      if (!('boolean' in value)) throw wrong('true or false');
      parameter.value = value.boolean;
    } else if (kind === 'bsedit.GBTMParameterEnum') {
      const choices = optionsOf(spec, id);
      if (!('text' in value) || !choices.includes(value.text)) throw wrong(`one of ${choices.join(', ')}`);
      parameter.value = value.text;
    } else if (kind === 'bsedit.GBTMParameterQuantity') {
      if (!('text' in value)) throw wrong("an expression with its unit, such as '25 mm'");
      parameter.expression = value.text;
    } else if (kind === 'bsedit.GBTMParameterString') {
      if (!('text' in value)) throw wrong('text');
      parameter.value = value.text;
    } else if (kind === 'bsedit.GBTMParameterQueryList' && geometry) {
      if (!('geometry' in value)) throw wrong('a list of geometry, such as [{ plane: "top" }]');
      parameter.queries = geometry(value.geometry);
    } else {
      throw new RangeError(`cadflow cannot set ${type}'s ${id} yet: it is a ${kind.replace(/^.*GBTMParameter/, '').toLowerCase()} parameter.`);
    }
  };

  function prepare(plan: PlannedChange[], elementId: string, by: string, known: Map<string, { featureId: string; type: string }>): Prepared[] {
    // Each change's entry in Onshape's undo list names the package, so the person sees who made it
    // and an edit of their own never reads as the step's.
    const label = (text: string) => `${text} (${by})`;
    const flc = use('featureListController');
    const specs = use('featureSpecs');
    const specFor = (type: string) => {
      const spec = call(specs, 'getFeatureSpec', type, '') as Any | null;
      if (!spec || !has(spec, 'getBTFeatureSpec')) throw new RangeError(`This Part Studio has no feature of type ${type}. Use a type from Onshape's feature list, such as extrude or fillet.`);
      return spec;
    };
    const target = (given: string) => {
      const ref = known.get(given);
      if (ref) return ref;
      const node = nodeOf(given);
      if (!node || node.get('isDefaultFeature')) throw new RangeError(`${given} is not a feature in this Part Studio, nor a ref an earlier change in this step gave.`);
      return { featureId: given, type: String(node.get('featureType')) };
    };
    const node = (featureId: string) => {
      const found = nodeOf(featureId);
      if (!found) throw fail('rejected', `${featureId} is no longer in the feature list.`);
      return found;
    };
    const nameOf = (featureId: string) => shownName(node(featureId));
    const geometry = (given: unknown): Msg[] =>
      (given as ({ ids: string[] } | { sketchRegions: string })[]).map((g) =>
        'ids' in g ? make('bsedit.GBTMIndividualQuery', { deterministicIds: g.ids }) : make('bsedit.GBTMIndividualSketchRegionQuery', { featureId: target(g.sketchRegions).featureId }),
      );
    const fillAll = (parameters: Msg[], type: string, spec: Any, values: Record<string, Value>) => {
      for (const [id, value] of Object.entries(values)) {
        const parameter = parameters.find((p) => p.parameterId === id);
        if (!parameter) throw new RangeError(`${type} has no parameter ${id}. Its parameters are ${parameters.map((p) => p.parameterId).join(', ')}.`);
        fill(parameter, type, spec, value, geometry);
      }
    };

    // Onshape's own rename, which its feature list builds.
    const renaming = (featureId: string, name: string): Prepared => {
      const named = () => node(featureId).get('name') === name;
      return {
        start() {
          if (named()) return null;
          const message = call(flc, 'createRenameMessage', { elementId, featureId, nodeId: node(featureId).get('nodeId'), newName: name, isDefaultFeature: false }) as Msg;
          message.editDescription = label(String(message.editDescription));
          return { description: String(message.editDescription), send: () => send(message).then(() => {}) };
        },
        landed: named,
      };
    };

    // Onshape's own quick edit of a feature's parameters.
    const editing = (featureId: string, type: string, parameters: Record<string, Value>): Prepared => {
      const spec = specFor(type);
      // Checked now against a default feature of the type; sent against the feature as it is.
      fillAll((call(flc, 'createBelScriptFeature', spec) as Msg).parameters as Msg[], type, spec, parameters);
      const current = () => (node(featureId).get('featureMsg') as Msg).parameters as Msg[];
      let wanted: Msg[] = [];
      const matches = () => wanted.every((w) => holds(w) === holds(current().find((p) => p.parameterId === w.parameterId)!));
      return {
        start() {
          wanted = current()
            .filter((p) => Object.hasOwn(parameters, String(p.parameterId)))
            .map((p) => {
              const copy = p.clone();
              copy.nodeId = p.nodeId;
              fill(copy, type, spec, parameters[String(p.parameterId)]!, geometry);
              return copy;
            });
          if (matches()) return null;
          return {
            description: label(`Edit : ${nameOf(featureId)}`),
            async send() {
              const edits = wanted.map((w) => {
                const edit = make('diff.GBTTreeEditChange', { newNode: w });
                (edit.oldNode as Msg).nodeId = w.nodeId;
                return edit;
              });
              await send(make('ui.GBTUiQuickEditFeature', { elementId, featureChange: make('diff.GBTTreeEditList', { edits }), editDescription: this.description }));
            },
          };
        },
        landed: matches,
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
            await send(make('ui.GBTUiDeleteFeature', { elementId, featureDeletion: make('diff.GBTTreeEditList', { edits: [deletion] }), editDescription: this.description }));
          },
        }),
        landed: () => nodeOf(featureId) === undefined,
      };
    };

    // The Variable features as the step leaves them change by change, by feature id: those in the
    // feature list when the step is planned, as the step's own changes add, edit and delete them.
    // A change that names a variable finds it here, before anything is sent, so what it finds never
    // waits on Onshape showing the changes before it.
    const holding = (parameters: Msg[], id: string) => parameters.find((p) => p.parameterId === id)?.value;
    const variables = new Map<string, { name: unknown; type: unknown; mode: unknown; parameters: Msg[] }>();
    const keep = (featureId: string, parameters: Msg[]) =>
      variables.set(featureId, { name: holding(parameters, 'name'), type: holding(parameters, 'variableType'), mode: holding(parameters, 'mode'), parameters });
    for (const n of features()) if (n.get('featureType') === 'assignVariable') keep(String(n.get('featureId')), (n.get('featureMsg') as Msg).parameters as Msg[]);
    const variableNamed = (variable: string) => {
      const setting = [...variables].filter(([, v]) => v.name === variable);
      if (setting.length === 0) throw new RangeError(`No Variable feature in this Part Studio sets #${variable}.`);
      if (setting.length > 1) throw new RangeError(`${setting.length} Variable features set #${variable}: ${setting.map(([featureId]) => featureId).join(', ')}. Set the one you mean with edit and its id.`);
      const [featureId, found] = setting[0]!;
      return { featureId, ...found };
    };

    return plan.flatMap((change): Prepared | Prepared[] => {
      if ('add' in change || 'sketch' in change) {
        const { type, name, ref } = 'add' in change ? change.add : { type: 'newSketch', name: change.sketch.name, ref: change.sketch.ref };
        const spec = specFor(type);
        // Onshape's own default feature of that type, with its own new id, as its toolbar makes one.
        const feature = call(flc, 'createBelScriptFeature', spec) as Msg;
        if ('add' in change) fillAll(feature.parameters as Msg[], type, spec, change.add.parameters);
        else sketch(feature, change.sketch, geometry);
        const featureId = String(feature.featureId);
        known.set(featureId, { featureId, type });
        if (type === 'assignVariable') keep(featureId, feature.parameters as Msg[]);
        if (ref) known.set(ref, { featureId, type });
        const adding: Prepared = {
          start: () => ({
            description: label(`Insert feature : ${String(feature.name)}`),
            async send() {
              const insertion = make('diff.GBTTreeEditInsertion');
              call(element(), 'locationBeforeNode', insertion.location, call(element(), 'getRollbackBarNodeId'));
              insertion.newNode = feature;
              const add = make('ui.GBTUiAddFeatureCall', { elementId, rollbackState: 1, newFeature: make('diff.GBTTreeEditList', { edits: [insertion] }) });
              add.editDescription = add.constructEditMessage('Insert feature', '');
              await send(add);
              try {
                await send(make('ui.GBTUiCommit', { elementId, featureNodeId: feature.nodeId, editDescription: this.description }));
              } catch (error) {
                // Without its commit the feature's edit stays open on the server: close it.
                await send(make('ui.GBTUiCancel', { elementId, featureNodeId: feature.nodeId })).catch(() => {});
                throw error;
              }
            },
          }),
          landed: () => nodeOf(featureId) !== undefined,
          // A new variable's own failure is checked once the feature list shows it.
          ...(type === 'assignVariable' ? { mustShow: () => nodeOf(featureId) !== undefined } : {}),
        };
        // Onshape numbers the name a new feature brings, so a name of the package's own is a rename.
        return name ? [adding, renaming(featureId, name)] : [adding];
      }
      if ('edit' in change) {
        const { featureId, type } = target(change.edit);
        // An edit can rename or retype a Variable feature, which a later change in the step names.
        const variable = variables.get(featureId);
        if (!variable) return editing(featureId, type, change.parameters);
        const text = (id: string) => (change.parameters[id] && 'text' in change.parameters[id] ? change.parameters[id].text : undefined);
        variables.set(featureId, { ...variable, name: text('name') ?? variable.name, type: text('variableType') ?? variable.type, mode: text('mode') ?? variable.mode });
        const edited = editing(featureId, type, change.parameters);
        // Shown once it holds what was asked, or once every parameter it sets has changed, however
        // Onshape writes them.
        const asked = () => JSON.stringify(((node(featureId).get('featureMsg') as Msg).parameters as Msg[]).filter((p) => Object.hasOwn(change.parameters, String(p.parameterId))).map(holds));
        let was = '';
        return {
          ...edited,
          start() {
            was = asked();
            return edited.start();
          },
          mustShow: () => (edited.landed() as boolean) || asked() !== was,
        };
      }
      if ('variable' in change) {
        const { featureId, type, mode, parameters } = variableNamed(change.variable);
        if (mode !== 'ASSIGNED') throw new RangeError(`#${change.variable} is measured or read from a table, so it has no expression to set.`);
        const value = `${String(type).toLowerCase()}Value`;
        if (!parameters.some((p) => p.parameterId === value)) throw shapeless();
        // Onshape takes an expression it cannot read and leaves the Variable feature failing, so one
        // that fails after the step was refused, even if it failed before. The feature list shows
        // the set once the expression differs from what it was, however Onshape writes it.
        const edited = editing(featureId, 'assignVariable', { [value]: { text: change.expression } });
        const expression = () => ((node(featureId).get('featureMsg') as Msg).parameters as Msg[]).find((p) => p.parameterId === value)?.expression;
        let was: unknown;
        return {
          ...edited,
          start() {
            was = expression();
            return edited.start();
          },
          mustBuild: () => featureId,
          mustShow: () => expression() !== was,
        };
      }
      if ('rename' in change) return [renaming(target(change.rename).featureId, change.name)];
      if ('move' in change) {
        const { featureId } = target(change.move);
        const after = change.after === null ? null : target(change.after).featureId;
        if (after === featureId) throw new RangeError(`${change.move} cannot move after itself.`);
        const moved = () => {
          const ids = features().map((n) => n.get('featureId'));
          const [at, anchor] = [ids.indexOf(featureId), after === null ? -1 : ids.indexOf(after)];
          // A feature or anchor an earlier change took out cannot be moved, or moved after.
          if (at === -1 || (after !== null && anchor === -1)) throw fail('rejected', `${at === -1 ? featureId : after} is no longer in the feature list.`);
          return at === anchor + 1;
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
                    if (after === null) call(move.destination, 'beforeNode', features()[0]!.get('nodeId'));
                    else call(move.destination, 'afterNode', node(after).get('nodeId'));
                    await send(make('ui.GBTUiReorderFeatures', { elementId, featureReorder: move, editDescription: this.description }));
                  },
                },
          landed: moved,
          ...(variables.has(featureId) ? { mustShow: moved } : {}),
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
                    await send(make('ui.GBTUiFeatureSuppressionStatus', { elementId, nodeIds: [node(featureId).get('nodeId')], suppress: change.suppressed, editDescription: this.description }));
                  },
                },
          landed: is,
          ...(variables.has(featureId) ? { mustShow: is } : {}),
        };
      }
      const featureId = 'deleteVariable' in change ? variableNamed(change.deleteVariable).featureId : target(change.delete).featureId;
      const deleted = deleting(featureId);
      return variables.delete(featureId) ? { ...deleted, mustShow: () => nodeOf(featureId) === undefined } : deleted;
    });
  }

  // Fills a new sketch: its plane, its lines and circles, and its constraints and dimensions.
  function sketch(feature: Msg, planned: Extract<PlannedChange, { sketch: unknown }>['sketch'], geometry: (given: unknown) => Msg[]): void {
    const plane = (feature.parameters as Msg[]).find((p) => p.parameterId === 'sketchPlane');
    if (!plane) throw shapeless();
    plane.queries = geometry([planned.plane]);
    feature.entities = planned.entities.map((e) =>
      'line' in e
        ? make('bsedit.GBTMSketchCurveSegment', {
            entityId: e.line,
            startPointId: `${e.line}.start`,
            endPointId: `${e.line}.end`,
            startParam: 0,
            endParam: e.length,
            isConstruction: e.construction,
            geometry: make('bsedit.GBTCurveGeometryLine', { pntX: e.x, pntY: e.y, dirX: e.dx, dirY: e.dy }),
          })
        : make('bsedit.GBTMSketchCurve', {
            entityId: e.circle,
            centerId: `${e.circle}.center`,
            isConstruction: e.construction,
            geometry: make('bsedit.GBTCurveGeometryCircle', { radius: e.radius, xCenter: e.x, yCenter: e.y, xDir: 1, yDir: 0, clockwise: false }),
          }),
    );
    const text = (parameterId: string, value: string) => make('bsedit.GBTMParameterString', { parameterId, value });
    feature.constraints = planned.constraints.map((c) =>
      make('bsedit.GBTMSketchConstraint', {
        entityId: c.id,
        constraintType: constraintNumbers[c.type],
        parameters: [
          text('localFirst', c.first),
          ...(c.second === undefined ? [] : [text('localSecond', c.second)]),
          ...(c.direction === undefined ? [] : [make('bsedit.GBTMParameterEnum', { parameterId: 'direction', enumName: 'DimensionDirection', value: c.direction })]),
          ...(c.value === undefined ? [] : [make('bsedit.GBTMParameterQuantity', { parameterId: 'length', expression: c.value })]),
        ],
      }),
    );
  }

  // The Assembly on screen: its tree, by path, and Onshape's own ways to name and delete what is in it.
  type TreeNode = { [key: string]: unknown; name_?: unknown; nodeId?: unknown; hasRegenError?: unknown; regenErrorMsg?: unknown; suppressed?: unknown; featureType?: unknown };
  const assembly = () => {
    const found = active();
    const tree = (found.definition as { assemblyTree?: { pathToNodes?: unknown } } | undefined)?.assemblyTree?.pathToNodes;
    if (!has(found, 'getNodeModelFromNodeId', 'createDeleteNodesMessage') || !(tree instanceof Map)) throw new Missing('The Assembly was not found.');
    return { element: found, tree: tree as Map<string, Msg> };
  };
  // An instance at the top of the Assembly sits in its tree by its own id; a mate or mate
  // connector by `mateList.` and its feature id.
  const isInstance = (id: string) => assembly().tree.get(id)?.getMessageName() === 'assembly.tree.GBTAssemblyTreeInstance';
  const featureNode = (featureId: string) =>
    assembly().tree.has(`mateList.${featureId}`) ? ((call(assembly().element, 'getNodeModelFromFeatureId', featureId) as TreeNode | null) ?? undefined) : undefined;
  const occurrence = (id: string) => (use('assemblyView') as { occurrences: Record<string, { occurrenceData?: { transform: Record<string, number>; isFixed: boolean; isHidden: boolean } }> }).occurrences[id]?.occurrenceData;
  const failingInAssembly = () =>
    new Set(
      [...assembly().tree.keys()]
        .filter((path) => /^mateList\.[^.]+$/.test(path))
        .map((path) => path.slice('mateList.'.length))
        .filter((featureId) => {
          const found = featureNode(featureId);
          return found?.hasRegenError === 3 && found.suppressed !== true;
        }),
    );
  // Onshape's numbers and names for the kinds of mate.
  const mateNumbers: Record<string, number> = { SLIDER: 0, CYLINDRICAL: 1, REVOLUTE: 2, PLANAR: 4, FASTENED: 6, PARALLEL: 7 };
  // Onshape's names for the units a quantity in an Assembly can take.
  const units: Record<string, string> = { mm: 'millimeter', cm: 'centimeter', m: 'meter', in: 'inch', ft: 'foot', deg: 'degree', rad: 'radian' };
  const mm = (metres: number) => `${Number((metres * 1000).toFixed(6))} mm`;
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
      const shown = (use('assemblyView') as { microversionIdAndConfiguration?: { microversion?: { theId?: unknown } } }).microversionIdAndConfiguration?.microversion?.theId;
      const model = modelVersion();
      return model !== '' && model !== before && shown === model;
    } catch {
      return false;
    }
  };
  // Whether the 3D view shows the model as it is now, as after an undo or another's edit.
  const viewCurrent = () => viewShowsAfter('');

  // Configuration inputs, as Onshape's specs of them describe each: a list with its options, a
  // checkbox, a quantity or text.
  type Spec = Msg & { parameterId: string; parameterName: string; enumName?: string; defaultValue?: unknown; options?: { option: string; optionName: string }[] };
  const inputTypes: Record<string, string> = { Enum: 'list', Boolean: 'checkbox', Quantity: 'quantity', String: 'text' };
  const described = (specs: unknown) =>
    (Array.isArray(specs) ? (specs as Spec[]) : []).map((spec) => {
      const kind = spec.getMessageName().replace('bsedit.GBTMConfigurationParameter', '');
      const type = inputTypes[kind] ?? kind.toLowerCase();
      const options = (spec.options ?? []).map((o) => ({ id: o.option, name: o.optionName }));
      return { id: spec.parameterId, name: spec.parameterName, type, ...(type === 'list' ? { options, default: String(spec.defaultValue) } : {}), spec };
    });
  // The inputs cadflow sets, each with the parameter that sets it to an option. cadflow sets only
  // lists, so a configuration with any other input is refused whole rather than sent in part.
  const lists = (owner: string, specs: unknown, doing = 'sets only lists yet') =>
    described(specs).map((input) => {
      if (input.type !== 'list') throw new RangeError(`${owner} has a configuration input that is not a list (${input.name}), and cadflow ${doing}.`);
      const choose = (value: string) => make('bsedit.GBTMParameterEnum', { parameterId: input.id, enumName: input.spec.enumName, value, namespace: '' });
      return { id: input.id, name: input.name, options: input.options!, default: input.default!, choose };
    });
  // An instance's configuration, as its definition carries it: its source's inputs, and the options
  // its configuration sets that are not the defaults.
  async function configurationOf(elementId: string, instanceId: string) {
    type Answer = { computedData?: { configurationParameters?: unknown; elementReference?: { fullElementId?: { microversionIdAndConfiguration?: { configurationParameterIdToValue?: Record<string, { value?: unknown }> } } } } };
    const answer = (await send(make('ui.assembly.GBTUiAssemblyTreeItemDefinitionRequest', { elementId, nodeId: instanceId }))) as Answer | null;
    const set = answer?.computedData?.elementReference?.fullElementId?.microversionIdAndConfiguration?.configurationParameterIdToValue ?? {};
    const inputs = described(answer?.computedData?.configurationParameters);
    const values = Object.fromEntries(inputs.filter((i) => i.type === 'list').map((i) => [i.id, typeof set[i.id]?.value === 'string' ? String(set[i.id]!.value) : i.default!]));
    return { specs: answer?.computedData?.configurationParameters, inputs: inputs.map(({ spec: _spec, ...input }) => input), values };
  }

  type Known = { kind: 'instance' | 'mate' | 'connector'; id?: string; assembly?: true };
  async function prepareAssembly(plan: PlannedAssemblyChange[], elementId: string, by: string, known: Map<string, Known>, added: string[]): Promise<Prepared[]> {
    const label = (text: string) => `${text} (${by})`;
    const tree = use('treeController');
    const specs = use('featureSpecs');
    // What a change names, found now and read when it is sent, since an instance or mate this
    // step makes gets its id only once Onshape makes it.
    const instance = (given: string): (() => string) => {
      const ref = known.get(given);
      if (ref && ref.kind !== 'instance') throw new RangeError(`${given} is a mate or mate connector, not an instance.`);
      if (ref) return () => ref.id!;
      if (!isInstance(given)) throw new RangeError(`${given} is not an instance at the top of this Assembly, nor a ref an earlier change in this step gave.`);
      return () => given;
    };
    const feature = (given: string, connectorOnly = false): (() => string) => {
      const ref = known.get(given);
      if (ref?.kind === 'instance') throw new RangeError(`${given} is an instance, not a mate or mate connector.`);
      if (ref?.kind === 'mate' && connectorOnly) throw new RangeError(`${given} is a mate, not a mate connector.`);
      if (ref) return () => ref.id!;
      const found = featureNode(given);
      if (!found || (connectorOnly && found.featureType !== 'mateConnector')) throw new RangeError(`${given} is not a ${connectorOnly ? 'mate connector' : 'mate or mate connector'} in this Assembly, nor a ref an earlier change in this step gave.`);
      return () => given;
    };
    const anything = (given: string) => {
      const ref = known.get(given);
      if (ref?.kind === 'instance' || (!ref && isInstance(given))) return { kind: 'instance' as const, id: instance(given) };
      if (ref || featureNode(given)) return { kind: 'feature' as const, id: feature(given) };
      throw new RangeError(`${given} is not an instance, mate or mate connector in this Assembly, nor a ref an earlier change in this step gave.`);
    };
    const gone = (what: string) => fail('rejected', `${what} is no longer in the Assembly.`);
    const instanceName = (id: string) => {
      const node = assembly().tree.get(id);
      if (!node) throw gone(id);
      return String(node.displayName);
    };
    const featureOf = (featureId: string) => featureNode(featureId) ?? (() => { throw gone(featureId); })();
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
      const id = feature(given.connector, true);
      return () => make('assembly.GBTMFeatureQueryWithOccurrence', { featureId: id(), queryData: '', path: [] });
    };
    // A mate or connector's definition, which the tab does not keep.
    const definition = async (featureId: string) => {
      const answer = (await send(make('ui.assembly.GBTUiAssemblyTreeItemDefinitionRequest', { elementId, nodeId: String(featureOf(featureId).nodeId) }))) as { node?: Msg } | null;
      if (!answer?.node || !Array.isArray(answer.node.parameters)) throw shapeless();
      return answer.node;
    };
    const specFor = (type: string) => {
      const spec = call(specs, 'getFeatureSpec', type, '') as Any | null;
      if (!spec || !has(spec, 'getBTFeatureSpec')) throw shapeless();
      return spec;
    };
    // The parameters of a definition with the package's values put in, checked by kind.
    const filled = (node: Msg, values: Record<string, Value>) => {
      const type = String(node.featureType);
      const spec = specFor(type);
      const parameters = node.parameters as Msg[];
      return Object.entries(values).map(([id, value]) => {
        const current = parameters.find((p) => p.parameterId === id);
        if (!current) throw new RangeError(`A ${type} has no parameter ${id}. Its parameters are ${parameters.map((p) => p.parameterId).join(', ')}.`);
        const copy = current.clone();
        copy.nodeId = current.nodeId;
        fill(copy, type, spec, value);
        // An Assembly solves with a quantity's value in its units, not its expression, so a quantity
        // here is a number with its unit, set in all three.
        if (copy.getMessageName() === 'bsedit.GBTMParameterQuantity') {
          const literal = /^\s*(-?\d+(?:\.\d+)?)\s*(mm|cm|m|in|ft|deg|rad)\s*$/.exec(String(copy.expression));
          if (!literal) throw new RangeError(`A ${type}'s ${id} takes a number with its unit, such as '10 mm' or '30 deg'.`);
          Object.assign(copy, { value: Number(literal[1]), units: units[literal[2]!] });
        }
        return copy;
      });
    };
    // What the Part Studios and Assemblies of this document offer to insert, asked once per tab,
    // with the configuration they are offered in: a configured Part Studio offers its parts only for
    // a configuration, so its parts are asked for in its default one.
    const offers = new Map<string, { offered: Msg[]; configuration: Msg[] }>();
    const insertable = async (from: string, part: string | undefined) => {
      const tabs = (call(documentModel(), 'getElements') as Node[]).filter((tab) => [0, 1].includes(tab.get('elementType') as number));
      const named = tabs.filter((tab) => tab.get('elementId') === from || tab.get('name') === from);
      if (named.length !== 1) throw new RangeError(named.length === 0 ? `This document has no Part Studio or Assembly named ${from}.` : `This document has ${named.length} tabs named ${from}: give its id.`);
      const tab = named[0]!;
      const tabId = String(tab.get('elementId'));
      if (tabId === elementId) throw new RangeError('An Assembly cannot be inserted into itself.');
      const isStudio = tab.get('elementType') === 0;
      if (isStudio && part === undefined) throw new RangeError(`Name the part to insert from ${String(tab.get('name'))}, such as part: "Part 1".`);
      if (!isStudio && part !== undefined) throw new RangeError(`${String(tab.get('name'))} is an Assembly: it is inserted whole, with no part.`);
      if (!offers.has(tabId)) {
        const ask = async (configuration: Msg[]) => {
          const query = make('ui.document.GBTUiQueryInsertablesForConfiguration', { elementId, sourceElementId: tabId, configuration });
          Object.assign(query.filter as object, { includeParts: true, includeAssemblies: true, includePartStudios: isStudio });
          const answer = (await send(query)) as { contents?: Msg[] } | null;
          return Array.isArray(answer?.contents) ? answer.contents : [];
        };
        let offered = await ask([]);
        const studio = offered.find((o) => o.getMessageName() === 'ui.document.GBTUiInsertablePartStudio');
        const configuration = lists(String(tab.get('name')), studio?.configurationParameters, 'inserts only from Part Studios whose inputs are all lists').map((input) => input.choose(input.default));
        if (configuration.length > 0) offered = await ask(configuration);
        offers.set(tabId, { offered, configuration });
      }
      const { offered, configuration } = offers.get(tabId)!;
      if (!isStudio) {
        const whole = offered.find((o) => o.getMessageName() === 'ui.document.GBTUiInsertableAssembly');
        if (!whole) throw new RangeError(`Onshape does not offer ${String(tab.get('name'))} to insert.`);
        return { offer: whole, configuration };
      }
      const parts = offered.filter((o) => o.getMessageName() === 'ui.document.GBTUiInsertablePart');
      const matching = parts.filter((o) => o.deterministicId === part).length > 0 ? parts.filter((o) => o.deterministicId === part) : parts.filter((o) => o.partName === part);
      if (matching.length !== 1) {
        throw new RangeError(
          matching.length === 0
            ? `${String(tab.get('name'))} has no part named ${part}. Its parts are ${parts.map((o) => String(o.partName)).join(', ') || 'none'}.`
            : `${String(tab.get('name'))} has ${matching.length} parts named ${part}: give its id.`,
        );
      }
      return { offer: matching[0]!, configuration };
    };

    // Onshape's own rename, which its assembly tree builds.
    const renaming = (id: () => string, name: string): Prepared => {
      const named = () => featureOf(id()).name_ === name;
      return {
        start() {
          if (named()) return null;
          const message = call(tree, 'createRenameMessage', { elementId, featureId: id(), nodeId: featureOf(id()).nodeId, newName: name, isDefaultFeature: false }) as Msg;
          message.editDescription = label(String(message.editDescription));
          return { description: String(message.editDescription), send: () => send(message).then(() => {}) };
        },
        landed: named,
      };
    };
    const mating = (type: string, between: [PlannedConnector | { made: Known }, PlannedConnector], name: string | undefined, ref: string | undefined): Prepared[] => {
      const sides = between.map(attach);
      const made = keep(ref, 'mate');
      const id = () => made.id!;
      const creating: Prepared = {
        start: () => {
          const message = make('ui.assembly.GBTUiCreateInferencedMate', { elementId, flipPrimary: false, secondAxisAlignment: 0, mateType: mateNumbers[type], addToModel: true });
          message.editDescription = label(message.constructEditMessage('Insert feature', `${type[0]}${type.slice(1).toLowerCase()}`));
          return {
            description: String(message.editDescription),
            async send() {
              message.queries = sides.map((side) => side());
              const answer = (await send(message)) as { newMate?: { featureId?: unknown } } | null;
              if (typeof answer?.newMate?.featureId !== 'string') throw fail('rejected', 'Onshape answered, but made no mate.');
              made.id = answer.newMate.featureId;
              added.push(made.id);
            },
          };
        },
        landed: () => made.id !== undefined && featureNode(made.id) !== undefined,
      };
      return name ? [creating, renaming(id, name)] : [creating];
    };

    // Every change is checked, and what it inserts looked up, before the first is sent.
    const prepared: Prepared[] = [];
    for (const change of plan) {
      if ('insert' in change) {
        const { from, part, ref, at, onto } = change.insert;
        const { offer, configuration } = await insertable(from, part);
        const made = keep(ref, 'instance');
        // Only an Assembly is inserted with no part.
        if (part === undefined) made.assembly = true;
        prepared.push({
          start: () => {
            const message = make('ui.assembly.GBTUiAssemblyInsertOccurrence', { elementId, startDrag: false, applyFilters: true, filterState: [0], insertables: [offer], configuration });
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
          prepared.push(...mating('FASTENED', [{ made }, onto], undefined, undefined));
        }
      } else if ('mate' in change) {
        prepared.push(...mating(change.mate.type, change.mate.between, change.mate.name, change.mate.ref));
      } else if ('connector' in change) {
        const { on, offset, name, ref } = change.connector;
        const owner = instance(on);
        const made = keep(ref, 'connector');
        prepared.push({
          async start() {
            // Onshape's own new connector at the instance's origin, which changes nothing yet.
            const asked = make('ui.assembly.GBTUiCreateMateConnectorAtInstanceOrigin', { elementId, occurrence: make('assembly.GBTOccurrence', { path: [owner()] }), editDescription: 'Create mate connector at part/subassembly origin' });
            const node = ((await send(asked)) as { newMateConnector?: Msg } | null)?.newMateConnector;
            if (!node || !Array.isArray(node.parameters)) throw shapeless();
            if (offset) {
              const parameter = (id: string) => (node.parameters as Msg[]).find((p) => p.parameterId === id) ?? (() => { throw shapeless(); })();
              parameter('transform').value = true;
              ['translationX', 'translationY', 'translationZ'].forEach((id, i) => (parameter(id).expression = mm(offset[i]!)));
            }
            const commit = make('ui.GBTUiCommit', { elementId, featureNodeId: node.nodeId });
            commit.editDescription = label(commit.constructEditMessage('Insert feature', String(node.name)));
            return {
              description: String(commit.editDescription),
              async send() {
                // As Onshape's own dialog does: the new connector opens an edit, which its commit closes.
                const add = make('ui.assembly.GBTUiAssemblyAddNode', { elementId, node });
                add.editDescription = add.constructEditMessage('Insert mate connector', String(node.name));
                post(add);
                try {
                  await send(commit);
                } catch (error) {
                  await send(make('ui.GBTUiCancel', { elementId, featureNodeId: node.nodeId })).catch(() => {});
                  throw error;
                }
                made.id = String(node.featureId);
                added.push(made.id);
              },
            };
          },
          landed: () => made.id !== undefined && featureNode(made.id) !== undefined,
        });
        // Onshape numbers the name a new connector brings, so a name of the package's own is a rename.
        if (name) prepared.push(renaming(() => made.id!, name));
      } else if ('edit' in change) {
        const id = feature(change.edit);
        // Checked now against the feature as it is, when it is already there.
        if (!known.has(change.edit)) filled(await definition(id()), change.parameters);
        let wanted: Msg[] = [];
        // Before the write, a parameter is already as asked only if it holds exactly that, so a
        // formula is replaced by the number even when they agree. After it, a quantity reads back
        // by what the Assembly solves with, its value in its units, however Onshape writes its text.
        const matches = async (exactly: boolean) => {
          const now = (await definition(id())).parameters as Msg[];
          // Onshape's own text for a number with its unit is as good as the package's; a formula is not.
          const plain = (n: Msg | undefined) => /^\s*-?\d+(?:\.\d+)?\s*[a-z]+\s*$/.test(String(n?.expression ?? ''));
          const same = (w: Msg, n: Msg | undefined) =>
            w.getMessageName() === 'bsedit.GBTMParameterQuantity' && (!exactly || plain(n)) ? n?.value === w.value && n?.units === w.units : holds(w) === holds(n!);
          return wanted.every((w) => same(w, now.find((p) => p.parameterId === w.parameterId)));
        };
        prepared.push({
          async start() {
            wanted = filled(await definition(id()), change.parameters);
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
      } else if ('rename' in change) {
        if (anything(change.rename).kind === 'instance') throw new RangeError(`cadflow cannot rename an instance yet: ${change.rename} is one. Rename mates and mate connectors.`);
        prepared.push(renaming(feature(change.rename), change.name));
      } else if ('move' in change) {
        const id = instance(change.move);
        const to = change.to;
        const transform = () => occurrence(id())?.transform ?? (() => { throw gone(id()); })();
        const there = () => near([transform().m03!, transform().m13!, transform().m23!], to);
        prepared.push({
          start() {
            if (there()) return null;
            const t = transform();
            // From the instance's own frame where it is to the same frame at `to`: a move that
            // keeps how it is turned.
            const [z, x] = [{ x: t.m02, y: t.m12, z: t.m22 }, { x: t.m00, y: t.m10, z: t.m20 }];
            const message = make('assembly.GBTAlignAxisTransformOccurrences', { elementId, occurrences: [make('assembly.GBTOccurrence', { path: [id()] })], moveReferencePoint: true });
            Object.assign(message.sourceOrigin as object, { x: t.m03, y: t.m13, z: t.m23 });
            Object.assign(message.targetOrigin as object, { x: to[0], y: to[1], z: to[2] });
            for (const side of ['source', 'target']) {
              Object.assign(message[`${side}Z`] as object, z);
              Object.assign(message[`${side}X`] as object, x);
            }
            message.editDescription = label(message.constructEditMessage('Move', instanceName(id())));
            return { description: String(message.editDescription), send: () => send(message).then(() => {}) };
          },
          landed: there,
        });
      } else if ('fix' in change || 'hide' in change) {
        const fixing = 'fix' in change;
        const given = fixing ? change.fix : change.hide;
        const id = instance(given);
        // Onshape offers no fix for an instance of an Assembly: it takes the message and an undo
        // entry, and fixes nothing.
        if (fixing && (known.has(given) ? known.get(given)!.assembly : assembly().tree.get(given)?.type === 1)) {
          throw new RangeError(`${given} is an instance of an Assembly, and Onshape fixes and unfixes only instances of parts.`);
        }
        const wanted = fixing ? change.fixed : change.hidden;
        const is = () => (occurrence(id()) ?? (() => { throw gone(id()); })())[fixing ? 'isFixed' : 'isHidden'] === wanted;
        prepared.push({
          start() {
            if (is()) return null;
            const occurrences = [make('assembly.GBTOccurrence', { path: [id()] })];
            const message = fixing
              ? make('ui.assembly.GBTUiChangeOccurrenceFixedStatus', { elementId, occurrences, fixed: wanted })
              : make('ui.assembly.GBTUiChangeOccurrenceVisibility', { elementId, occurrences, hidden: wanted });
            message.editDescription = label(message.constructEditMessage(fixing ? (wanted ? 'Fix' : 'Unfix') : wanted ? 'Hide' : 'Show', instanceName(id())));
            return { description: String(message.editDescription), send: () => send(message).then(() => {}) };
          },
          landed: is,
        });
      } else if ('configure' in change) {
        const id = instance(change.configure);
        const update = 'ui.assembly.GBTUiAssemblyUpdateInstanceConfiguration';
        if (!allClasses().has(update)) throw new Missing("Onshape's message that changes an instance's configuration was not found.");
        // The options asked for, with the rest as the instance has them, checked against its inputs.
        const configure = async () => {
          const { specs, values } = await configurationOf(elementId, id());
          const name = instanceName(id());
          const inputs = lists(name, specs);
          for (const [input, option] of Object.entries(change.values)) {
            const found = inputs.find((i) => i.id === input);
            if (!found) throw new RangeError(`${name} has no configuration input ${input}. Its inputs are ${inputs.map((i) => i.id).join(', ') || 'none'}.`);
            if (!found.options.some((o) => o.id === option)) throw new RangeError(`${found.name} has no option ${option}. Its options are ${found.options.map((o) => o.id).join(', ')}.`);
          }
          return { inputs, values, already: Object.entries(change.values).every(([input, option]) => values[input] === option) };
        };
        // Checked now when the instance is already there; one this step inserts is checked as it is sent.
        if (!known.has(change.configure)) await configure();
        prepared.push({
          async start() {
            const { inputs, values, already } = await configure();
            if (already) return null;
            const message = make(update, { elementId, messageId: '', standardContentParametersId: '', instanceNodeIds: [id()] });
            message.configuration = inputs.map((input) => input.choose(change.values[input.id] ?? values[input.id]!));
            message.editDescription = label(message.constructEditMessage('Change configuration', instanceName(id())));
            return { description: String(message.editDescription), send: () => send(message).then(() => {}) };
          },
          landed: async () => (await configure()).already,
        });
      } else {
        const target = anything(change.delete);
        const there = () => (target.kind === 'instance' ? isInstance(target.id()) : featureNode(target.id()) !== undefined);
        prepared.push({
          start() {
            const node = target.kind === 'instance' ? call(assembly().element, 'getNodeModelFromNodeId', target.id()) : featureOf(target.id());
            if (!node) throw gone(target.id());
            // Onshape's own delete, as its assembly tree builds it.
            const message = call(assembly().element, 'createDeleteNodesMessage', [node]) as Msg;
            message.editDescription = label(String(message.editDescription));
            return { description: String(message.editDescription), send: () => send(message).then(() => {}) };
          },
          landed: () => !there(),
        });
      }
    }
    return prepared;
  }

  // Takes back what a failed step made, with Onshape's own undo: only the changes it knows it made,
  // only while their entries are the newest in the undo list, on top of the list as it was before,
  // and only when nothing else sent an edit from this tab during the step. Otherwise it leaves the
  // model as it is and says what is left, rather than guess whose an entry is.
  async function takeBack(made: string[], elementId: string, before: string[], by: string, foreign: () => boolean, sure: boolean, tab: string): Promise<void> {
    if (made.length === 0) return;
    const lists = use('undoList') as { undoStrings: string[] };
    const what = `${made.length} change${made.length === 1 ? '' : 's'}`;
    const where = `Each ends with (${by}) in Onshape's undo list.`;
    // Another edit is the reason to name first: an Assembly step stops on it.
    if (foreign()) throw new Error(`Another edit was sent to Onshape from this tab during the step, so cadflow did not take back the ${what} it made, to keep from undoing it. ${where}`);
    if (!sure) throw new Error(`Onshape did not show an earlier step in its undo list in time, so cadflow did not take back the ${what} this step made, to keep from undoing anything else. ${where}`);
    const here = () => active().get('elementId') === elementId;
    const ours = () => aligned(lists.undoStrings, made, before);
    // Onshape shows its undo list a moment after it answers.
    await until(() => !here() || ours(), 1500);
    if (!here()) throw new Error(`The tab on screen changed during the step, so cadflow did not take back the ${what} it made in that ${tab}. ${where}`);
    // Checked again here, right before the undo goes: an edit sent during the wait would otherwise be undone.
    if (foreign()) throw new Error(`Another edit was sent to Onshape from this tab during the step, so cadflow did not take back the ${what} it made, to keep from undoing it. ${where}`);
    if (!ours()) throw new Error(`The undo list changed during the step, so cadflow did not take back the ${what} it made, to keep from undoing anything else. ${where}`);
    const undo = make('ui.GBTUiUndo', { undoSteps: made.length });
    undo.editDescription = undo.constructEditMessage('Undo', `${made.length} steps`);
    // Not another edit: the count stays true to what the person sent.
    sending.add(undo);
    call(use('documentController'), 'sendUndoRedo', undo, 'Undoing changes');
    if (!(await until(() => sameList(lists.undoStrings, before) && lists.undoStrings.length === before.length, 10_000))) {
      throw new Error(`cadflow could not take back the ${what} the step made. ${where}`);
    }
  }

  async function runStep(kind: Kind, plan: PlannedChange[] | PlannedAssemblyChange[], target: string, by: string): Promise<{ added: string[]; refs: Record<string, string> }> {
    if (documentModel().get('canEdit') !== true) throw fail('cannot-edit', 'You can only view this document, so cadflow cannot change it.');
    const el = active();
    const where = tabName[kind];
    // The step was asked for in the tab that was on screen then.
    if (el.get('elementId') !== target) throw fail('failed', `The ${where} on screen changed before the step was sent, so nothing was changed.`);
    const elementId = String(el.get('elementId'));
    if (kind === 'partStudio') {
      if (call(use('featureListController'), 'getActiveFeatureController') || el.get('idEditingFeature')) {
        throw fail('busy', 'A feature or sketch is open for editing in Onshape. Close it, then try again.');
      }
      // Onshape loads its feature specs a while after the Part Studio shows.
      const specs = use('featureSpecs');
      if (has(specs, 'getAreFeatureSpecsLoadedForCurrentElement') && !(await until(() => call(specs, 'getAreFeatureSpecsLoadedForCurrentElement') === true, 15_000))) {
        throw fail('busy', 'Onshape is still loading the Part Studio. Try again in a moment.');
      }
    } else if (el.get('idEditingFeature') || el.get('isOperationInProgress')) {
      throw fail('busy', 'A mate or other feature is open for editing in Onshape. Close it, then try again.');
    }
    const known = new Map<string, { featureId: string; type: string }>();
    const knownInAssembly = new Map<string, Known>();
    const added: string[] = [];
    // Every change is checked and built before the first is sent.
    // An Assembly step reads what it needs from Onshape here; a Part Studio's is planned once no
    // call waits, below, from the feature list as every edit sent so far left it.
    // A Part Studio step is checked now too, so a mistake is answered at once, not after a wait.
    let prepared = kind === 'assembly' ? await prepareAssembly(plan as PlannedAssemblyChange[], elementId, by, knownInAssembly, added) : prepare(plan as PlannedChange[], elementId, by, new Map());
    // A mate or feature that fails to build, which did not before, makes the step refused.
    const failingNow = kind === 'partStudio' ? failing : failingInAssembly;
    const nameOf = (id: string) => {
      if (kind === 'assembly') {
        const found = featureNode(id);
        return [String(found?.name_ ?? id), String(found?.regenErrorMsg ?? '')];
      }
      const found = nodeOf(id)!;
      return [shownName(found), String(found.get('regenErrorMsg') ?? '')];
    };
    const made: string[] = [];
    const madeBy: Prepared[] = [];
    const lists = use('undoList') as { undoStrings: string[] };
    // An edit in flight shows in the undo list only once Onshape answers it, so the step takes the
    // list as it starts in the same instant it sees no call waiting.
    // An Assembly step reads the 3D view too, so it starts only in an instant the view also shows
    // the model as it is. Every edit and undo from this tab is a call, and Onshape sends the new
    // version and display data before it answers, so once none waits the view can catch up.
    const ready = () => idle() && (kind !== 'assembly' || viewCurrent());
    const giveUp = Date.now() + 5000;
    for (;;) {
      if (!(await until(ready, Math.max(0, giveUp - Date.now())))) throw fail('busy', 'Onshape is still busy with an earlier change. Try again in a moment.');
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (ready()) break;
    }
    if (kind === 'partStudio') prepared = prepare(plan as PlannedChange[], elementId, by, known);
    const before = [...lists.undoStrings];
    const othersAtStart = others;
    const failingBefore = failingNow();
    const sure = !unsure;
    const foreign = () => others !== othersAtStart;
    // Whether the model shows a change; a look that fails is not yet a showing.
    const shown = async (pending: Prepared) => {
      try {
        return await pending.landed();
      } catch {
        return false;
      }
    };
    try {
      for (const [index, pending] of prepared.entries()) {
        if (active().get('elementId') !== elementId) throw fail('failed', 'The tab on screen changed during the step.');
        let started: Started | null;
        let versionBefore = '';
        try {
          started = await pending.start();
          // Reading what a change needs can take a while: another edit sent meanwhile stops the step
          // before this one goes or is passed over, as what it read may already be gone.
          if (kind === 'assembly' && foreign()) throw fail('failed', made.length > 0 ? 'cadflow sent nothing more.' : 'Another edit was sent from this tab during the step, so cadflow sent nothing.');
          if (!started) continue;
          versionBefore = modelVersion();
          await started.send();
        } catch (error) {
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
            if (!showing) throw fail(other ? 'failed' : 'rejected', `Change ${index + 1}: ${other ? 'another edit was sent from this tab during the step, and Onshape did not show this change, so cadflow cannot tell whether it was made.' : 'Onshape answered, but did not make the change.'}`);
            made.push(started.description);
            madeBy.push(pending);
            // With another edit about, take-back says why it leaves the step's changes.
            throw fail(other ? 'failed' : 'rejected', other ? `Change ${index + 1} was made.` : `Change ${index + 1}: Onshape made the change, but did not show it in time.`);
          }
        } else if (pending.mustShow) {
          const showing = pending.mustShow.bind(pending);
          if (!(await until(() => { try { return showing(); } catch { return false; } }, 5000))) {
            if (!(await until(evidence, 1500))) throw fail('rejected', `Change ${index + 1}: Onshape answered, but did not make the change.`);
            made.push(started.description);
            madeBy.push(pending);
            throw fail('rejected', `Change ${index + 1}: Onshape made the change, but did not show it in time.`);
          }
        } else if (!(await until(async () => (await looks()) || evidence(), 2000))) {
          throw fail('rejected', `Change ${index + 1}: Onshape answered, but did not make the change.`);
        }
        made.push(started.description);
        madeBy.push(pending);
      }
      // A variable set to what it already held sends nothing, and must build all the same.
      const mustBuild = new Set(prepared.map((pending) => pending.mustBuild?.()).filter((id) => id !== undefined));
      const broken = [...failingNow()].filter((id) => !failingBefore.has(id) || mustBuild.has(id)).map(nameOf);
      if (broken.length > 0) {
        const why = broken.map(([name, message]) => `${name}: ${message || 'it fails to build.'}`).join(' ');
        throw fail('rejected', `Onshape could not build the result. ${why}`);
      }
    } catch (error) {
      try {
        await takeBack(made, elementId, before, by, foreign, sure, where);
        // Onshape shows its undo list before the model it undid, so the step answers only once the
        // model shows the undo. In an Assembly that is once the undo's call is answered and the 3D
        // view shows the model's version, as Onshape sends both before it answers; if it never
        // does, the answer says so. In a Part Studio, once no change still shows, or after a while.
        if (made.length > 0 && kind === 'assembly' && !(await until(() => idle() && viewCurrent(), 5000))) {
          throw new Error(`cadflow sent Onshape's undo for the ${made.length} change${made.length === 1 ? '' : 's'} the step made, but Onshape has not shown it yet. Look at the model before you change it again.`);
        }
        if (made.length > 0 && kind === 'partStudio') await until(async () => (await Promise.all(madeBy.map(shown))).every((showing) => !showing), 3000);
      } catch (left) {
        // Part of the step stays: the call fails, with what went wrong first and what is left.
        throw fail('failed', `${error instanceof Error ? error.message : String(error)} ${(left as Error).message}`);
      }
      throw error;
    }
    await remember(elementId, made, before, othersAtStart);
    if (kind === 'assembly') {
      return { added, refs: Object.fromEntries([...knownInAssembly].filter(([, value]) => value.id !== undefined).map(([key, value]) => [key, value.id!])) };
    }
    // Only added features are known by more than their id: by their ref, if they have one.
    const refs = Object.fromEntries([...known].filter(([key, value]) => key !== value.featureId).map(([key, value]) => [key, value.featureId]));
    return { added: [...new Set([...known.values()].map((value) => value.featureId))], refs };
  }

  // An instance's configuration, read with the same message an Assembly step reads it with.
  async function readConfiguration(args: unknown): Promise<ToolkitAnswer> {
    const name = 'assembly.configuration';
    const missing = ['documentController', 'connection'].find((piece) => off.has(piece) || options.fail.includes(piece));
    if (missing) return { error: { code: 'not-available', message: `${name} is off: Onshape's page has changed and cadflow could not find the ${missing}. Onshape itself is fine.` } };
    if (placeNow() !== 'assembly') return { error: { code: 'wrong-place', message: `${name} works only in an Assembly, and the tab on screen is not one.` } };
    const instanceId = (args as { instance?: unknown } | null)?.instance;
    try {
      try {
        allClasses();
      } catch {
        throw new Missing("Onshape's message classes were not found.");
      }
      if (typeof instanceId !== 'string' || !isInstance(instanceId)) throw new RangeError(`${String(instanceId)} is not an instance at the top of this Assembly.`);
      const { inputs, values } = await configurationOf(String(active().get('elementId')), instanceId);
      return { value: { inputs, values } };
    } catch (error) {
      if (error instanceof RangeError) return { error: { code: 'invalid-args', message: error.message } };
      if (error instanceof Missing) return { error: { code: 'not-available', message: `${name} is off: ${error.message} Onshape itself is fine.` } };
      // A refusal from send() already says Onshape refused it.
      if (error instanceof Failure) return { error: { code: 'failed', message: error.message } };
      return { error: { code: 'failed', message: `Onshape refused ${name}: ${error instanceof Error ? error.message : String(error)}` } };
    }
  }

  // Steps never overlap: Onshape's edits must never interleave.
  let queue: Promise<unknown> = Promise.resolve();
  const needs: Record<Kind, string[]> = {
    partStudio: ['messageClasses', 'documentController', 'featureListController', 'connection', 'featureSpecs', 'undoList'],
    assembly: ['messageClasses', 'assemblyClasses', 'documentController', 'treeController', 'connection', 'featureSpecs', 'undoList', 'assemblyView'],
  };
  const functions: Record<string, Kind> = { 'partStudio.change': 'partStudio', 'assembly.change': 'assembly' };

  return {
    selfTest(commit = true) {
      const here = placeNow();
      if (!here) return [];
      return needs[here].map((piece) => {
        try {
          use(piece);
          return { piece, ok: true };
        } catch (error) {
          const message = error instanceof Missing ? error.message : 'Looking for it failed.';
          if (commit) off.set(piece, message);
          return { piece, ok: false, message };
        }
      });
    },
    call(name, args) {
      if (name === 'assembly.configuration') return readConfiguration(args);
      const kind = Object.hasOwn(functions, name) ? functions[name]! : null;
      if (!kind) return { error: { code: 'unknown-function', message: `The toolkit has no function named ${name}.` } };
      const missing = needs[kind].find((piece) => off.has(piece) || options.fail.includes(piece));
      if (missing) return { error: { code: 'not-available', message: `${name} is off: Onshape's page has changed and cadflow could not find the ${missing}. Onshape itself is fine.` } };
      const where = kind === 'partStudio' ? 'a Part Studio' : 'an Assembly';
      if (placeNow() !== kind) return { error: { code: 'wrong-place', message: `${name} works only in ${where}, and the tab on screen is not one.` } };
      const { plan, elementId, by } = args as { plan: PlannedChange[] | PlannedAssemblyChange[]; elementId?: unknown; by?: unknown };
      // The step belongs to the tab on screen when it was asked for; without it, it goes nowhere.
      if (typeof elementId !== 'string') return { error: { code: 'wrong-place', message: `${name} works only in ${where}, and none was on screen when it was asked for.` } };
      const run = queue.then(async () => {
        running = true;
        try {
          return await runStep(kind, plan, elementId, typeof by === 'string' ? by : 'cadflow');
        } finally {
          running = false;
        }
      });
      queue = run.catch(() => {});
      return run.then(
        (value) => ({ value }),
        (error: unknown): ToolkitAnswer => {
          if (error instanceof Failure) return { error: { code: codeOf(error), message: error.message } };
          if (error instanceof RangeError) return { error: { code: 'invalid-args', message: error.message } };
          if (error instanceof Missing) return { error: { code: 'not-available', message: `${name} is off: ${error.message} Onshape itself is fine.` } };
          return { error: { code: 'failed', message: `Onshape refused ${name}: ${error instanceof Error ? error.message : String(error)}` } };
        },
      );
    },
  };
}

/** The toolkit as the page runtime uses it: reading and the view, and changing a Part Studio or an Assembly. */
export function withChanges(page: OnshapePage, changes: OnshapeChanges): OnshapePage {
  return {
    ready: () => page.ready(),
    place: () => page.place(),
    element: () => page.element(),
    watch: (kind, fn) => page.watch(kind, fn),
    selfTest: (commit) => [...page.selfTest(commit), ...changes.selfTest(commit)],
    call: (name, args) => (['partStudio.change', 'assembly.change', 'assembly.configuration'].includes(name) ? changes.call(name, args) : page.call(name, args)),
  };
}
