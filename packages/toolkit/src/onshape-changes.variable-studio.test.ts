/* oxlint-disable cadflow/no-wait-in-tests -- the fake Onshape page pushes its table and builds its
   Variable features after lags each test sets, and these waits sit those lags out. */
import { describe, expect, it } from 'vitest';
import { pageWorld } from './onshape-base.ts';
import { changesKit } from './onshape-changes.ts';
import { planVariableStudioChanges, type PlannedStudioChange } from './variable-studio-changes.ts';

// A stand-in for the parts of Onshape's page that changing a Variable Studio uses. Its server keeps
// the studio's table and an undo list the way Onshape's does, so these test the toolkit's own rules:
// what it sends, what it reads back and what it takes back. Whether Onshape's page has these shapes
// and answers this way is checked against the real page by the api-examples scenario.
type Fields = Record<string, unknown>;
type Message = Fields & { getMessageName(): string };
type Variable = { name: string; type: string; expression: string; id: string };

// Every message class the changes kit looks for, and the table's own, in the one module Onshape
// keeps them in.
const names = [
  'ui.GBTUiAddFeatureCall',
  'ui.GBTUiCommit',
  'ui.GBTUiCancel',
  'ui.GBTUiQuickEditFeature',
  'ui.GBTUiFeatureSuppressionStatus',
  'ui.GBTUiReorderFeatures',
  'ui.GBTUiDeleteFeature',
  'ui.GBTUiUndo',
  'ui.GBTUiRedo',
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
  'ui.GBTUiVariableTableSubscriptionCall',
  'ui.GBTUiVariableTableData',
  'partstudio.GBTUiVariableTableEditCells',
  'ui.GBTUiTableChangeCell',
  'partstudio.GBTUiVariableTableAddVariables',
  'partstudio.GBTUiVariableTableDeleteVariable',
];
const classes = new Map(
  names.map((name) => {
    const made = class {};
    Object.assign(made.prototype, { getMessageName: () => name, constructEditMessage: (what: string, detail: string) => `${what} : ${detail}` });
    return [name, made];
  }),
);

// `listsRefused` puts a refused edit in the undo list all the same, with the table as it was, as
// Onshape does with an edit it cannot apply. `renames` makes a new row under another name, as Onshape
// does when the name is taken by the time the row arrives. `pushLag` is how long the table takes to
// come after a change.
function studio(
  options: {
    lag?: number;
    buildLag?: number;
    pushLag?: number;
    refuses?: 'value' | 'variableType' | 'delete';
    listsRefused?: boolean;
    renames?: boolean;
    canEdit?: boolean;
    beforeSend?: (name: string) => void;
    also?: Variable[];
  } = {},
) {
  const sent: string[] = [];
  const base: Variable[] = [{ name: 'width', type: 'LENGTH', expression: '40 mm', id: 'Fwidth' }, ...(options.also ?? [])];
  // Onshape's undo list: each entry with the table after it.
  const entries: { description: string; variables: Variable[] }[] = [];
  let at = 0;
  const now = () => (at === 0 ? base : entries[at - 1]!.variables);
  // What the Variable features were last built with, which can trail the table by `buildLag`.
  let built = now();
  const lists = { undoStrings: [] as string[], redoStrings: [] as string[] };
  const tableListeners: ((m: unknown) => void)[] = [];
  // The server pushes the table after a subscription and after each change, a moment after.
  const cell = (field: string, text: string) => ({ parameter: { [field]: text }, clone: () => ({ parameter: { [field]: text } }) });
  // The pushes on their way to the tab.
  let pushing = 0;
  const push = () => {
    pushing += 1;
    const rows = now().map((v) => ({
      Id: v.name,
      rowMetadata: { lastWritingFeatureNodeId: v.id },
      columnIdToCell: { value: cell('expression', v.expression), variableType: cell('value', v.type) },
    }));
    const table = Object.assign(new (classes.get('ui.GBTUiVariableTableData')!)(), {
      elementId: 'v1',
      tables: [{ tableId: 'localVariableTable', nodeId: 'NT', tableRows: rows }],
    });
    setTimeout(() => {
      pushing -= 1;
      tableListeners.forEach((fn) => fn(table));
    }, options.pushLag ?? 5);
  };
  const show = () => {
    const to = now();
    if (options.buildLag) setTimeout(() => (built = to), options.buildLag);
    else built = to;
    const apply = () =>
      Object.assign(lists, {
        undoStrings: entries
          .slice(0, at)
          .map((e) => e.description)
          .toReversed(),
        redoStrings: entries.slice(at).map((e) => e.description),
      });
    if (options.lag) setTimeout(apply, options.lag);
    else apply();
    push();
  };
  const record = (description: string, variables: Variable[]) => {
    entries.splice(at, entries.length - at, { description, variables });
    at = entries.length;
    show();
  };
  const ok = { message: '', allEditsFailed: false };
  const server = (message: Message): unknown => {
    const name = message.getMessageName();
    sent.push(name);
    options.beforeSend?.(name);
    const list = now().map((v) => ({ ...v }));
    switch (name) {
      case 'ui.GBTUiVariableTableSubscriptionCall':
        push();
        return {};
      // A new row is a length with no expression; a name taken is renamed, as Onshape does.
      case 'partstudio.GBTUiVariableTableAddVariables': {
        const [asked] = message.names as string[];
        const added = options.renames || list.some((v) => v.name === asked) ? `${asked!}_0` : asked!;
        record(String(message.editDescription), [...list, { name: added, type: 'LENGTH', expression: '', id: `F${added}` }]);
        return added === asked ? ok : { message: 'Renamed some new variables to avoid name conflicts.', allEditsFailed: false };
      }
      case 'partstudio.GBTUiVariableTableEditCells': {
        const [edit] = message.edits as { rowId: string; columnId: string; cell: { parameter: { expression?: string; value?: string } } }[];
        if (options.refuses === edit!.columnId) {
          if (options.listsRefused) record(String(message.editDescription), list);
          return { message: 'Cannot change it.', allEditsFailed: true };
        }
        const variable = list.find((v) => v.name === edit!.rowId)!;
        if (edit!.columnId === 'value') variable.expression = edit!.cell.parameter.expression!;
        else variable.type = edit!.cell.parameter.value!;
        record(String(message.editDescription), list);
        return ok;
      }
      case 'partstudio.GBTUiVariableTableDeleteVariable':
        if (options.refuses === 'delete') return { message: 'Cannot delete it.', allEditsFailed: true };
        record(
          String(message.editDescription),
          list.filter((v) => v.id !== message.variableFeatureNodeId),
        );
        return ok;
      case 'ui.GBTUiUndo':
        at -= Number(message.undoSteps);
        return show();
      case 'ui.GBTUiRedo':
        at += Number(message.redoSteps);
        return show();
    }
    return {};
  };
  // Every message the tab sends, as Onshape's connection wraps a call.
  const outgoing = new Set<{ next: (message: unknown) => void }>();
  const tell = (message: unknown) => outgoing.forEach((watcher) => watcher.next({ callId: 1, call: message }));
  const listeners = new Map<string, ((message: unknown) => void)[]>();
  // A Variable feature fails on an expression Onshape cannot read, here one ending in +, or one
  // that uses a variable the build does not have.
  const node = (v: Variable) => {
    const uses = [...v.expression.matchAll(/#(\w+)/g)].map((m) => m[1]);
    const attributes: Fields = {
      featureId: v.id,
      featureType: 'assignVariable',
      hasRegenError: v.expression.endsWith('+') || uses.some((name) => !built.some((b) => b.name === name)) ? 3 : 0,
      regenErrorMsg: 'Error regenerating.',
      featureMsg: {
        parameters: [
          { parameterId: 'name', value: v.name },
          { parameterId: 'variableType', value: v.type },
          { parameterId: `${v.type.toLowerCase()}Value`, expression: v.expression },
        ],
      },
    };
    return { get: (key: string) => attributes[key] };
  };
  let tab = 'v1';
  const element = {
    get: (key: string) => ({ elementId: tab, elementType: 8, name: tab === 'v1' ? 'Sizes' : 'Other sizes' })[key],
    get nodes() {
      return built.map(node);
    },
    getNodeModelFromFeatureId: () => undefined,
  };
  const documentModel = {
    getElements: () => [element, { get: (key: string) => ({ elementId: 'v2', elementType: 8, name: 'Other sizes' })[key] }],
    get: (key: string) => ({ canEdit: options.canEdit ?? true, workspaceId: 'w1', documentId: 'd1' })[key],
    getActiveElement: () => element,
    on: (name: string, fn: (message: unknown) => void) => listeners.set(name, [...(listeners.get(name) ?? []), fn]),
  };
  const controller = {
    documentModel,
    commandToolbarController: { commandToolbarModel: lists },
    getActiveElementController: () => ({}),
    getActiveFeatureListController: () => null,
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
        waitingPromises: {},
        getMessagesToServerObservable: () => ({
          subscribe: (watcher: { next: (m: unknown) => void }) => (outgoing.add(watcher), { unsubscribe: () => outgoing.delete(watcher) }),
        }),
      },
      getObservableForMessageType: (type: unknown) => ({
        subscribe: (fn: (m: unknown) => void) => (type === classes.get('ui.GBTUiVariableTableData') ? tableListeners.push(fn) : 0),
      }),
    },
    // As Onshape's own undo and redo: its document model hears of the message before it goes.
    sendUndoRedo: (message: Message) => {
      message.elementId = tab;
      for (const fn of listeners.get('beforeSendUndoRedoMessage') ?? []) fn(message);
      tell(message);
      void Promise.resolve().then(() => server(message));
    },
  };
  const exported = Object.fromEntries([...classes].map(([, c], i) => [`x${i}`, c]));
  const require = Object.assign((id: string) => (id === '7' ? exported : {}), {
    m: { '7': new Function('return class { getMessageName(){return"ui.GBTUiAddFeatureCall"} }') },
  });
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
        model: { document: { Model: { getOpenDocumentModel: () => documentModel } } },
      },
    },
  };
  const variables = () => now().map((v) => `#${v.name} = ${v.expression}${v.type === 'LENGTH' ? '' : ` (${v.type.toLowerCase()})`}`);
  // Ctrl+Z and Ctrl+Y, as Onshape sends them.
  const undo = () => controller.sendUndoRedo(Object.assign(new (classes.get('ui.GBTUiUndo')!)() as Message, { undoSteps: 1 }));
  const redo = () => controller.sendUndoRedo(Object.assign(new (classes.get('ui.GBTUiRedo')!)() as Message, { redoSteps: 1 }));
  // An edit the person makes in Onshape from this tab, as cadflow's step runs.
  const personEdits = (description: string) => {
    tell({ editDescription: description });
    record(description, now());
  };
  return { root, sent, lists, variables, pushing: () => pushing, undo, redo, personEdits, switchTab: (to: string) => (tab = to) };
}

const plan = (changes: unknown): PlannedStudioChange[] => {
  const planned = planVariableStudioChanges(changes);
  if ('error' in planned) throw new Error(planned.error.message);
  return planned.plan;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 120));
const kit = (root: unknown) => {
  const world = pageWorld(root);
  changesKit(world);
  return world;
};
const step = (world: ReturnType<typeof kit>, changes: unknown, extra: Fields = {}) =>
  world.call('variableStudio.change', { elementId: 'v1', workspaceId: 'w1', by: 'Acme', plan: plan(changes), ...extra });
const edits = (sent: string[]) => sent.filter((name) => name !== 'ui.GBTUiVariableTableSubscriptionCall');

describe('variableStudio.change', () => {
  it('adds, sets and deletes variables as one step, which one undo takes back and one redo puts back', async () => {
    const page = studio();
    const changes = kit(page.root);
    expect(await step(changes, [{ add: { name: 'tilt', expression: '15 deg', type: 'angle' } }, { set: 'width', expression: '60 mm' }])).toEqual({
      value: { added: ['tilt'], refs: {} },
    });
    expect(page.variables()).toEqual(['#width = 60 mm', '#tilt = 15 deg (angle)']);
    // The table's own edits, each one entry: the new row, its type and its expression, then the set.
    expect(edits(page.sent)).toEqual([
      'partstudio.GBTUiVariableTableAddVariables',
      'partstudio.GBTUiVariableTableEditCells',
      'partstudio.GBTUiVariableTableEditCells',
      'partstudio.GBTUiVariableTableEditCells',
    ]);
    expect(page.lists.undoStrings).toEqual(['Edit table: Sizes', 'Edit table: Sizes', 'Edit table: Sizes', 'Create variable tilt from variable table']);
    page.undo();
    await settle();
    expect(page.variables()).toEqual(['#width = 40 mm']);
    page.redo();
    await settle();
    expect(page.variables()).toEqual(['#width = 60 mm', '#tilt = 15 deg (angle)']);
    expect(await step(changes, [{ delete: 'tilt' }])).toEqual({ value: { added: [], refs: {} } });
    expect(page.variables()).toEqual(['#width = 60 mm']);
  });

  it('goes through undo with onshape.undo, as Ctrl+Z does', async () => {
    const page = studio();
    const changes = kit(page.root);
    await step(changes, [{ add: { name: 'depth', expression: '12 mm' } }, { set: 'width', expression: '50 mm' }]);
    expect(await changes.call('onshape.undo', { elementId: 'v1', workspaceId: 'w1' })).toEqual({
      value: { entries: ['Edit table: Sizes', 'Edit table: Sizes', 'Create variable depth from variable table'] },
    });
    expect(page.variables()).toEqual(['#width = 40 mm']);
  });

  it('refuses a name not there, or there already, as the changes before it leave them, sending nothing', async () => {
    const page = studio();
    const changes = kit(page.root);
    expect(await step(changes, [{ set: 'depth', expression: '1 mm' }])).toEqual({
      error: { code: 'not-found', message: 'Sizes has no variable depth. Its variables are width.' },
    });
    expect(await step(changes, [{ add: { name: 'width', expression: '1 mm' } }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('Sizes has a variable width already') },
    });
    expect(await step(changes, [{ delete: 'width' }, { set: 'width', expression: '1 mm' }])).toMatchObject({ error: { code: 'not-found' } });
    expect(await step(changes, [{ add: { name: 'depth', expression: '1 mm' } }, { add: { name: 'depth', expression: '2 mm' } }])).toMatchObject({
      error: { code: 'invalid-args' },
    });
    expect(edits(page.sent)).toEqual([]);
    // Added earlier in the step, a variable can be set and deleted in it.
    expect(await step(changes, [{ add: { name: 'depth', expression: '1 mm' } }, { set: 'depth', expression: '2 mm' }])).toHaveProperty('value');
    expect(page.variables()).toEqual(['#width = 40 mm', '#depth = 2 mm']);
  });

  it('takes back the whole step when an expression leaves its variable failing, though Onshape took it', async () => {
    // Touching one variable twice in a step, as a delete and add does to change its type, still
    // counts as taken back once the variable is as the step found it.
    const steps = [
      [{ add: { name: 'depth', expression: '12 mm' } }, { set: 'width', expression: '60 mm +' }],
      [
        { set: 'width', expression: '50 mm' },
        { set: 'width', expression: '60 mm +' },
      ],
      [{ delete: 'width' }, { add: { name: 'width', expression: '5 deg +', type: 'angle' } }],
    ];
    for (const [buildLag, changes] of [[0, steps[0]!], ...steps.map((each) => [300, each] as const)] as const) {
      const page = studio({ buildLag });
      const kitNow = kit(page.root);
      expect(await step(kitNow, changes)).toEqual({ error: { code: 'rejected', message: 'Onshape could not build the result. #width: Error regenerating.' } });
      expect(page.variables()).toEqual(['#width = 40 mm']);
      expect(page.lists.undoStrings).toEqual([]);
      // The step answers once the studio builds again, so the next one does not count the failure as old.
      expect(await step(kitNow, [{ set: 'width', expression: '70 mm +' }])).toMatchObject({ error: { code: 'rejected' } });
    }
  }, 20_000);

  it('takes back a delete that leaves a variable using it failing, once Onshape has built the studio', async () => {
    const page = studio({ buildLag: 300, also: [{ name: 'depth', type: 'LENGTH', expression: '#width / 2', id: 'Fdepth' }] });
    expect(await step(kit(page.root), [{ delete: 'width' }])).toEqual({
      error: { code: 'rejected', message: 'Onshape could not build the result. #depth: Error regenerating.' },
    });
    expect(page.variables()).toEqual(['#width = 40 mm', '#depth = #width / 2']);
  });

  it('answers only the variables the step added and left there', async () => {
    const page = studio();
    expect(
      await step(kit(page.root), [{ add: { name: 'spare', expression: '1 mm' } }, { add: { name: 'depth', expression: '2 mm' } }, { delete: 'spare' }]),
    ).toEqual({ value: { added: ['depth'], refs: {} } });
  });

  it('takes back what the step made when Onshape refuses a type, an expression or a delete', async () => {
    for (const [refuses, changes] of [
      ['variableType', [{ add: { name: 'tilt', expression: '15 deg', type: 'angle' } }]],
      ['value', [{ add: { name: 'tilt', expression: '15 mm' } }]],
      ['delete', [{ set: 'width', expression: '45 mm' }, { delete: 'width' }]],
    ] as const) {
      const page = studio({ refuses });
      expect(await step(kit(page.root), changes)).toMatchObject({
        error: { code: 'rejected', message: expect.stringContaining('Onshape refused it: Cannot') },
      });
      expect(page.variables()).toEqual(['#width = 40 mm']);
    }
  });

  it('answers rejected, at once, for a refused edit Onshape still puts in its undo list, and takes it back', async () => {
    const page = studio({ refuses: 'value', listsRefused: true });
    const started = Date.now();
    expect(await step(kit(page.root), [{ add: { name: 'tilt', expression: '15 mm' } }])).toMatchObject({
      error: { code: 'rejected', message: expect.stringContaining('Onshape refused it: Cannot change it.') },
    });
    expect(Date.now() - started).toBeLessThan(3000);
    expect(page.variables()).toEqual(['#width = 40 mm']);
    expect(page.lists.undoStrings).toEqual([]);
  });

  it('answers a new variable Onshape renamed once the table shows it taken back', async () => {
    const page = studio({ renames: true, pushLag: 200 });
    expect(await step(kit(page.root), [{ add: { name: 'tilt', expression: '15 mm' } }])).toMatchObject({
      error: { code: 'rejected', message: expect.stringContaining('Renamed some new variables') },
    });
    // The tab has the table as the undo left it: no push is still on its way.
    expect(page.pushing()).toBe(0);
    expect(page.variables()).toEqual(['#width = 40 mm']);
    expect(page.lists.undoStrings).toEqual([]);
  });

  it('answers wrong-place when the tab on screen changes while the step starts, before any change is planned', async () => {
    let switched = false;
    // The person opens another Variable Studio as the step reads its table.
    const page = studio({ beforeSend: (name) => name === 'ui.GBTUiVariableTableSubscriptionCall' && !switched && ((switched = true), page.switchTab('v2')) });
    expect(await step(kit(page.root), [{ add: { name: 'width', expression: '1 mm' } }])).toMatchObject({
      error: { code: 'wrong-place', message: 'The Variable Studio on screen changed before the step was sent, so nothing was changed.' },
    });
    expect(edits(page.sent)).toEqual([]);
  });

  it('sends nothing for a variable set to the expression it holds', async () => {
    const page = studio();
    expect(await step(kit(page.root), [{ set: 'width', expression: '40 mm' }])).toEqual({ value: { added: [], refs: {} } });
    expect(edits(page.sent)).toEqual([]);
  });

  it('takes back nothing when the person edited from this tab during the step, and says so', async () => {
    let edited = false;
    // The person edits the table as the step sends its first expression.
    const page = studio({
      beforeSend: (name) => name === 'partstudio.GBTUiVariableTableEditCells' && !edited && ((edited = true), page.personEdits('Edit table: Sizes')),
    });
    const answer = await step(kit(page.root), [{ add: { name: 'depth', expression: '12 mm' } }, { set: 'width', expression: '60 mm +' }]);
    expect(answer).toMatchObject({
      error: { code: 'failed', message: expect.stringContaining('Another edit was sent to Onshape from this tab during the step') },
    });
    expect(answer).toMatchObject({ error: { message: expect.stringContaining('Create variable, Edit table or Delete variable') } });
  });

  it('changes only the Variable Studio on screen, by the tab given, and refuses one the person can only view', async () => {
    const page = studio();
    const changes = kit(page.root);
    expect(await step(changes, [{ set: 'width', expression: '1 mm' }], { tab: 'Other sizes' })).toMatchObject({
      error: { code: 'wrong-place', message: expect.stringContaining('Other sizes is not on screen') },
    });
    expect(await step(changes, [{ set: 'width', expression: '1 mm' }], { workspaceId: 'w2' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await step(kit(studio({ canEdit: false }).root), [{ set: 'width', expression: '1 mm' }])).toMatchObject({ error: { code: 'cannot-edit' } });
    expect(edits(page.sent)).toEqual([]);
    expect(await step(changes, [{ set: 'width', expression: '1 mm' }], { tab: 'Sizes' })).toHaveProperty('value');
  });

  it('refuses a step in the wrong shape before it reaches the page', () => {
    expect(planVariableStudioChanges([{ add: { name: '#width', expression: '1 mm' } }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('Change 1, add.name') },
    });
    expect(planVariableStudioChanges([{ set: 'width', expression: ' ' }])).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('Change 1, expression') },
    });
    expect(planVariableStudioChanges([{ edit: 'width' }])).toMatchObject({
      error: { code: 'invalid-args', message: 'Change 1 must have one of add, set or delete.' },
    });
    expect(planVariableStudioChanges([{ add: { name: 'tilt', expression: ' 5 deg ', type: 'angle' } }])).toEqual({
      plan: [{ add: { name: 'tilt', expression: '5 deg', type: 'ANGLE' } }],
    });
  });
});
