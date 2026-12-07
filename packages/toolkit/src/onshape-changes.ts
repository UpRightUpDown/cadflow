// Changing the Part Studio on screen (PRD T18, T19, T26 to T28): the toolkit's code that sends
// changes, so it names Onshape's internals. docs/internals/02_onshape.md says what it relies on.
//
// Like `onshapePage`, `onshapeChanges` runs in the page's own world, copied there as text: it must
// use nothing from outside its own body. It takes a plan from part-studio-changes.ts, which was
// checked before it got here.

import type { OnshapePage, ToolkitAnswer, ToolkitCheck } from './onshape-page.ts';
import type { PlannedChange } from './part-studio-changes.ts';

export interface OnshapeChanges {
  /** Looks for every piece changing a Part Studio needs, as `OnshapePage.selfTest` does. */
  selfTest(commit?: boolean): ToolkitCheck[];
  /**
   * Runs `partStudio.change` with `{ plan, elementId, by }`: the step goes only to the Part Studio
   * with that id, the one on screen when it was asked for, and its undo entries name `by`. Any other name answers `unknown-function`. Never throws.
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
  let classes: Map<string, new () => Msg> | undefined;
  function findClasses(): Map<string, new () => Msg> {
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
    if (!needed.every((name) => found.has(name))) throw shapeless();
    return (classes = found);
  }
  const make = (name: string, fields: Record<string, unknown> = {}) => Object.assign(new (findClasses().get(name)!)(), fields);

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
    connection: () => {
      const connection = (call(use('documentController'), 'getActiveElementController') as Any | null)?.elementConnection;
      if (connection == null) throw new Missing('Not found.');
      const raw = (connection as Any).connection as Any | undefined;
      if (!has(connection, 'callAndPromise') || !has(raw, 'getMessagesToServerObservable') || typeof raw?.waitingPromises !== 'object') throw shapeless();
      watch(raw!);
      return connection;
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
  const element = () => {
    const found = call(documentModel(), 'getActiveElement') as Any | null;
    if (found == null || !has(found, 'get', 'getRollbackBarNodeId', 'locationBeforeNode', 'getNodeModelFromFeatureId') || !Array.isArray(found.nodes)) throw new Missing('The Part Studio was not found.');
    return found as Any & Node & { nodes: Node[] };
  };
  const inPartStudio = () => {
    try {
      return element().get('elementType') === 0;
    } catch {
      return false;
    }
  };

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
          (value) => settle(() => resolve(value)),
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
  function until(done: () => boolean, within = 3000): Promise<boolean> {
    const end = Date.now() + within;
    return new Promise((resolve, reject) => {
      const look = () => {
        try {
          if (done()) return resolve(true);
        } catch (error) {
          return reject(error);
        }
        if (Date.now() >= end) return resolve(false);
        setTimeout(look, 50);
      };
      look();
    });
  }

  const nodeOf = (featureId: string) => (call(element(), 'getNodeModelFromFeatureId', featureId) as Node | null | undefined) ?? undefined;
  const features = () => element().nodes.filter((n) => !n.get('isDefaultFeature') && !n.get('isRollbackBar') && n.get('isFeature') !== false);
  const failing = () => new Set(features().filter((n) => n.get('hasRegenError') === 3 && n.get('suppressed') !== true).map((n) => n.get('featureId') as string));
  const sameList = (list: unknown[], start: unknown[]) => start.length <= list.length && start.every((item, i) => list[i] === item);
  // Whether the undo list is `made`'s entries, newest first, on top of the whole list as it was
  // before. Were Onshape to keep only so many entries, this would not hold, and a step would leave
  // the model as it is rather than guess.
  const aligned = (list: string[], made: string[], before: string[]) =>
    list.length === before.length + made.length && sameList(list, made.toReversed()) && list.slice(made.length).every((entry, i) => before[i] === entry);

  // Ctrl+Z and Ctrl+Y take back and put back a whole step (PRD T26): Onshape keeps one entry per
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
  interface Prepared {
    start(): { description: string; send(): Promise<void> } | null;
    landed(): boolean;
  }
  type Value = { boolean: boolean } | { text: string } | { geometry: unknown };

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
    const nameOf = (featureId: string) => String(node(featureId).get('name'));
    const geometry = (given: unknown): Msg[] =>
      (given as ({ ids: string[] } | { sketchRegions: string })[]).map((g) =>
        'ids' in g ? make('bsedit.GBTMIndividualQuery', { deterministicIds: g.ids }) : make('bsedit.GBTMIndividualSketchRegionQuery', { featureId: target(g.sketchRegions).featureId }),
      );
    const optionsOf = (spec: Any, id: string) => {
      const found = ((call(spec, 'getBTFeatureSpec') as { parameters?: { parameterId: string; options?: string[] }[] }).parameters ?? []).find((p) => p.parameterId === id);
      return Array.isArray(found?.options) ? found.options : [];
    };
    // Sets a parameter to a value, by the kind of parameter Onshape's spec gives it.
    const fill = (parameter: Msg, type: string, spec: Any, value: Value) => {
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
      } else if (kind === 'bsedit.GBTMParameterQueryList') {
        if (!('geometry' in value)) throw wrong('a list of geometry, such as [{ plane: "top" }]');
        parameter.queries = geometry(value.geometry);
      } else {
        throw new RangeError(`cadflow cannot set ${type}'s ${id} yet: it is a ${kind.replace(/^.*GBTMParameter/, '').toLowerCase()} parameter.`);
      }
    };
    const fillAll = (parameters: Msg[], type: string, spec: Any, values: Record<string, Value>) => {
      for (const [id, value] of Object.entries(values)) {
        const parameter = parameters.find((p) => p.parameterId === id);
        if (!parameter) throw new RangeError(`${type} has no parameter ${id}. Its parameters are ${parameters.map((p) => p.parameterId).join(', ')}.`);
        fill(parameter, type, spec, value);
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
        };
        // Onshape numbers the name a new feature brings, so a name of the package's own is a rename.
        return name ? [adding, renaming(featureId, name)] : [adding];
      }
      if ('edit' in change) {
        const { featureId, type } = target(change.edit);
        const spec = specFor(type);
        // Checked now against a default feature of the type; sent against the feature as it is.
        fillAll((call(flc, 'createBelScriptFeature', spec) as Msg).parameters as Msg[], type, spec, change.parameters);
        const current = () => (node(featureId).get('featureMsg') as Msg).parameters as Msg[];
        let wanted: Msg[] = [];
        const matches = () => wanted.every((w) => holds(w) === holds(current().find((p) => p.parameterId === w.parameterId)!));
        return {
          start() {
            wanted = current()
              .filter((p) => Object.hasOwn(change.parameters, String(p.parameterId)))
              .map((p) => {
                const copy = p.clone();
                copy.nodeId = p.nodeId;
                fill(copy, type, spec, change.parameters[String(p.parameterId)]!);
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
        };
      }
      const { featureId } = target(change.delete);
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

  // Takes back what a failed step made, with Onshape's own undo: only the changes it knows it made,
  // only while their entries are the newest in the undo list, on top of the list as it was before,
  // and only when nothing else sent an edit from this tab during the step. Otherwise it leaves the
  // model as it is and says what is left, rather than guess whose an entry is.
  async function takeBack(made: string[], elementId: string, before: string[], by: string, foreign: () => boolean, sure: boolean): Promise<void> {
    if (made.length === 0) return;
    const lists = use('undoList') as { undoStrings: string[] };
    const what = `${made.length} change${made.length === 1 ? '' : 's'}`;
    const where = `Each ends with (${by}) in Onshape's undo list.`;
    if (!sure) throw new Error(`Onshape did not show an earlier step in its undo list in time, so cadflow did not take back the ${what} this step made, to keep from undoing anything else. ${where}`);
    const here = () => element().get('elementId') === elementId;
    const ours = () => aligned(lists.undoStrings, made, before);
    // Onshape shows its undo list a moment after it answers.
    await until(() => !here() || ours(), 1500);
    if (!here()) throw new Error(`The tab on screen changed during the step, so cadflow did not take back the ${what} it made in that Part Studio. ${where}`);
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

  async function runStep(plan: PlannedChange[], target: string, by: string): Promise<{ added: string[]; refs: Record<string, string> }> {
    if (documentModel().get('canEdit') !== true) throw fail('cannot-edit', 'You can only view this document, so cadflow cannot change it.');
    const el = element();
    // The step was asked for in the Part Studio that was on screen then.
    if (el.get('elementId') !== target) throw fail('failed', 'The Part Studio on screen changed before the step was sent, so nothing was changed.');
    if (call(use('featureListController'), 'getActiveFeatureController') || el.get('idEditingFeature')) {
      throw fail('busy', 'A feature or sketch is open for editing in Onshape. Close it, then try again.');
    }
    const elementId = String(el.get('elementId'));
    // Onshape loads its feature specs a while after the Part Studio shows.
    const specs = use('featureSpecs');
    if (has(specs, 'getAreFeatureSpecsLoadedForCurrentElement') && !(await until(() => call(specs, 'getAreFeatureSpecsLoadedForCurrentElement') === true, 15_000))) {
      throw fail('busy', 'Onshape is still loading the Part Studio. Try again in a moment.');
    }
    const known = new Map<string, { featureId: string; type: string }>();
    // Every change is checked and built before the first is sent.
    const prepared = prepare(plan, elementId, by, known);
    const made: string[] = [];
    const lists = use('undoList') as { undoStrings: string[] };
    // An edit in flight shows in the undo list only once Onshape answers it, so the step takes the
    // list as it starts in the same instant it sees no call waiting.
    const giveUp = Date.now() + 5000;
    for (;;) {
      if (!(await until(idle, Math.max(0, giveUp - Date.now())))) throw fail('busy', 'Onshape is still busy with an earlier change. Try again in a moment.');
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (idle()) break;
    }
    const before = [...lists.undoStrings];
    const othersAtStart = others;
    const failingBefore = failing();
    const sure = !unsure;
    const foreign = () => others !== othersAtStart;
    try {
      for (const [index, pending] of prepared.entries()) {
        if (element().get('elementId') !== elementId) throw fail('failed', 'The tab on screen changed during the step.');
        const started = pending.start();
        if (!started) continue;
        try {
          await started.send();
        } catch (error) {
          throw error instanceof Failure ? fail(codeOf(error), `Change ${index + 1}: ${error.message}`) : error;
        }
        // Made when the feature list shows it, or when its entry is the newest in the undo list.
        const ahead = [...made, started.description];
        // The undo list is evidence only while nothing else was sent from this tab.
        if (!(await until(() => pending.landed() || (sure && !foreign() && aligned(lists.undoStrings, ahead, before)), 2000))) throw fail('rejected', `Change ${index + 1}: Onshape answered, but did not make the change.`);
        made.push(started.description);
      }
      const broken = [...failing()].filter((id) => !failingBefore.has(id)).map((id) => nodeOf(id)!);
      if (broken.length > 0) {
        const why = broken.map((n) => `${String(n.get('name'))}: ${String(n.get('regenErrorMsg') || 'it fails to build.')}`).join(' ');
        throw fail('rejected', `Onshape could not build the result. ${why}`);
      }
    } catch (error) {
      try {
        await takeBack(made, elementId, before, by, foreign, sure);
      } catch (left) {
        // Part of the step stays: the call fails, with what went wrong first and what is left.
        throw fail('failed', `${error instanceof Error ? error.message : String(error)} ${(left as Error).message}`);
      }
      throw error;
    }
    await remember(elementId, made, before, othersAtStart);
    // Only added features are known by more than their id: by their ref, if they have one.
    const refs = Object.fromEntries([...known].filter(([key, value]) => key !== value.featureId).map(([key, value]) => [key, value.featureId]));
    return { added: [...new Set([...known.values()].map((value) => value.featureId))], refs };
  }

  // Steps never overlap: Onshape's edits must never interleave.
  let queue: Promise<unknown> = Promise.resolve();
  const needs = ['messageClasses', 'documentController', 'featureListController', 'connection', 'featureSpecs', 'undoList'];

  return {
    selfTest(commit = true) {
      if (!inPartStudio()) return [];
      return needs.map((piece) => {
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
      if (name !== 'partStudio.change') return { error: { code: 'unknown-function', message: `The toolkit has no function named ${name}.` } };
      const missing = needs.find((piece) => off.has(piece) || options.fail.includes(piece));
      if (missing) return { error: { code: 'not-available', message: `${name} is off: Onshape's page has changed and cadflow could not find the ${missing}. Onshape itself is fine.` } };
      if (!inPartStudio()) return { error: { code: 'wrong-place', message: `${name} works only in a Part Studio, and the tab on screen is not one.` } };
      const { plan, elementId, by } = args as { plan: PlannedChange[]; elementId?: unknown; by?: unknown };
      // The step belongs to the Part Studio on screen when it was asked for; without it, it goes nowhere.
      if (typeof elementId !== 'string') return { error: { code: 'wrong-place', message: `${name} works only in a Part Studio, and none was on screen when it was asked for.` } };
      const run = queue.then(async () => {
        running = true;
        try {
          return await runStep(plan, elementId, typeof by === 'string' ? by : 'cadflow');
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

/** The toolkit as the page runtime uses it: reading and the view, and changing a Part Studio. */
export function withChanges(page: OnshapePage, changes: OnshapeChanges): OnshapePage {
  return {
    ready: () => page.ready(),
    place: () => page.place(),
    element: () => page.element(),
    watch: (kind, fn) => page.watch(kind, fn),
    selfTest: (commit) => [...page.selfTest(commit), ...changes.selfTest(commit)],
    call: (name, args) => (name === 'partStudio.change' ? changes.call(name, args) : page.call(name, args)),
  };
}
