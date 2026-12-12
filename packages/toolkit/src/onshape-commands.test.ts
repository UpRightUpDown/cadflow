import { afterEach, describe, expect, it, vi } from 'vitest';
import { onshapeCommands, withCommands } from './onshape-commands.ts';
import type { OnshapePage } from './onshape-page.ts';

// A stand-in for the parts of Onshape's page that running its own commands uses: its tool search,
// the toolbar's own call, the dialog that a command opens, and its event to close all dialogs. It
// tests the toolkit's own rules. Whether Onshape's page has these shapes is checked by the scenarios.

interface Tool {
  namespace: string;
  command: string;
  commandDetails: string | null;
  name: string;
  hidden?: boolean;
}

// A parameter of an open dialog, as Onshape's own paste of a value treats it.
function parameter(id: string, kind: 'quantity' | 'enum' | 'boolean', log: string[], throws = false, afterSet?: () => void, readsThrow?: () => boolean) {
  let value = '';
  let error: string | null = null;
  let validating = false;
  let set = false;
  return {
    getParameterId: () => id,
    getIsAQuantity: () => kind === 'quantity',
    getIsValidatingExpression: () => {
      if (set && readsThrow?.()) throw new Error('This parameter belongs to a closed dialog');
      return validating;
    },
    getParameterError: () => error,
    getDataString: () => value,
    setEditableValueUsingDataString(text: string) {
      if (throws) throw new Error('Paste refused');
      set = true;
      afterSet?.();
      log.push(`${id}=${text}`);
      if (kind === 'enum' && !/^[A-Z_]+$/.test(text)) return `Incompatible data for list box type: ${text}`;
      if (kind === 'boolean' && text !== 'true' && text !== 'false') return `Incompatible data for boolean type: ${text}`;
      value = text;
      if (kind === 'quantity') {
        // Onshape checks an expression with the server, so its verdict comes a moment later.
        validating = true;
        setTimeout(() => {
          validating = false;
          error = /^\d/.test(text) ? null : 'Enter a valid expression.';
        }, 30);
      }
      return null;
    },
  };
}

function page(options: { place?: number; editable?: boolean; opens?: 'feature' | 'operation' | 'nothing'; opensIn?: number; disabled?: string[]; specsLoadIn?: number; throwsOn?: string; keepsFeature?: boolean; replacedOnSet?: boolean; readsThrowAfterSet?: boolean; noLookup?: boolean } = {}) {
  const log: string[] = [];
  // Onshape loads its feature specs a while after the tab shows. Until then its tool search shows
  // only some commands, and a feature's dialog does not open.
  let specsLoaded = options.specsLoadIn === undefined;
  if (options.specsLoadIn !== undefined && Number.isFinite(options.specsLoadIn)) setTimeout(() => (specsLoaded = true), options.specsLoadIn);
  const tools: Tool[] = [
    { namespace: 'CREATE_FEATURE', command: 'newSketch', commandDetails: null, name: 'server:::Sketch' },
    { namespace: 'CREATE_FEATURE', command: 'extrude', commandDetails: null, name: 'server:::Extrude' },
    { namespace: 'CREATE_FEATURE', command: 'fillet', commandDetails: null, name: 'server:::Fillet' },
    { namespace: 'CREATE_FEATURE', command: 'internalFeature', commandDetails: null, name: 'server:::Internal feature', hidden: true },
    { namespace: 'CREATE_FEATURE', command: 'htdBelt', commandDetails: 'd1::v2::e3::m4', name: 'server:::Belt' },
    { namespace: 'START_ASSEMBLY_TOOL', command: 'mate', commandDetails: 'FASTENED', name: 'server:::Fastened mate' },
    { namespace: 'START_ASSEMBLY_TOOL', command: 'mate', commandDetails: 'REVOLUTE', name: 'server:::Revolute mate' },
    { namespace: 'START_ASSEMBLY_TOOL', command: 'replaceAssemblyPart', commandDetails: null, name: 'server:::Replace instance' },
    { namespace: 'START_ASSEMBLY_TOOL', command: 'mateConnector', commandDetails: null, name: 'server:::Mate connector' },
    { namespace: 'START_ASSEMBLY_TOOL', command: 'assemblyLinearPattern', commandDetails: 'LINEAR', name: 'server:::Assembly linear pattern' },
    { namespace: '', command: 'TOGGLE_ASSEMBLY_SNAP_MODE', commandDetails: null, name: 'server:::Snap mode' },
    { namespace: 'START_SKETCH_TOOL', command: 'LINESEGMENT', commandDetails: null, name: 'server:::Line' },
  ];
  let feature: ReturnType<typeof dialog> | null = null;
  // The features in the model. A new feature's dialog adds one at once; Onshape takes it out again
  // a moment after its dialog closes without it, once its server answers.
  const inModel = new Set<string>(['F1']);
  // The calls waiting on Onshape's server. A dialog's own calls are still on their way for a while
  // after it shows, and closing one sends more.
  // Each tab has its own connection, as each tab of a document has its own element's.
  const connections: Record<string, Record<string, unknown>> = { e1: {}, e2: {} };
  let shownTab = 'e1';
  let calls = 0;
  const callFor = (ms: number, tab = shownTab) => {
    const id = String(++calls);
    connections[tab]![id] = {};
    setTimeout(() => delete connections[tab]![id], ms);
  };
  let operation: { getDialogOpenCommandKey(): string; onDialogClosed: (result: number) => void } | null = null;
  // `variant` is the value of the dialog's choice of its kind, such as a mate's FASTENED.
  // A Part Studio feature's `namespace` is its Feature Studio's, empty for Onshape's own.
  function dialog(type: string, sketch = false, editing?: string, variant?: string, namespace?: string) {
    // With replacedOnSet, the person opens Fillet for an edit as the depth goes in.
    const replace = options.replacedOnSet ? () => setTimeout(() => (feature = dialog('fillet', false, 'F1')), 5) : undefined;
    // With readsThrowAfterSet, reading a parameter throws once its dialog is no longer the open one.
    const closedNow = options.readsThrowAfterSet ? () => feature?.featureModel.parameters !== parameters : undefined;
    const parameters: ReturnType<typeof parameter>[] = [parameter('endBound', 'enum', log), parameter('oppositeDirection', 'boolean', log), parameter('depth', 'quantity', log, options.throwsOn === 'depth', replace, closedNow)];
    // As seen live, the choice that holds an Assembly tool's variant is named after its kind.
    if (variant) parameters.push({ ...parameter(type === 'pattern' ? 'patternType' : 'mateType', 'enum', log), gbtParameter: { value: variant } } as never);
    const featureId = editing ?? `F-${type}`;
    inModel.add(featureId);
    return {
      featureModel: { parameters, get: (key: string) => (key === 'featureType' ? type : key === 'featureId' ? featureId : key === 'namespace' ? (namespace ?? '') : undefined), getParameter: (id: string) => parameters.find((p) => p.getParameterId() === id) ?? null },
      isSketchFeatureController: () => sketch,
      getIsNewFeature: () => editing === undefined,
    };
  }
  // An operation's dialog names the command that opened it.
  const operationFor = (command: string) => ({ getDialogOpenCommandKey: () => command, onDialogClosed: (result: number) => (log.push(`operation closed ${result}`), (operation = null)) });
  const toolbar = {
    getSearchableTools: () => tools,
    shouldShowTool: (tool: Tool) => !tool.hidden && (specsLoaded || tool.command === 'newSketch'),
    getDisabledCommands: () => Object.fromEntries((options.disabled ?? []).map((command) => [command, true])),
    $i18next: { t: (key: string) => key.replace('server:::', '') },
    executeCommand(namespace: string, command: string, details?: string) {
      log.push(`run ${namespace}/${command}${details ? `/${details}` : ''}`);
      if (Object.keys(connections[shownTab]!).length > 0) log.push('ran while a call waited');
      const opens = options.opens ?? (namespace === '' || namespace === 'START_SKETCH_TOOL' ? 'nothing' : command === 'replaceAssemblyPart' ? 'operation' : 'feature');
      // Onshape asks its server for the feature's settings before its dialog shows.
      setTimeout(() => {
        if (opens === 'feature') {
          // As seen live: an Assembly's patterns open a dialog of the kind pattern.
          feature = namespace === 'CREATE_FEATURE' ? dialog(command, command === 'newSketch', undefined, undefined, details) : dialog(command === 'assemblyLinearPattern' ? 'pattern' : command, false, undefined, details);
          callFor(50);
        }
        if (opens === 'operation') operation = operationFor(command);
      }, options.opensIn ?? 20);
    },
  };
  const controller = {
    getActiveFeatureController: () => feature,
    getActiveOperationDialogController: () => operation,
    get elementConnection() {
      return { connection: { waitingPromises: connections[shownTab] } };
    },
  };
  let elementId = 'e1';
  // Another tab, whose feature list holds none of the first tab's features.
  const other = { get: (key: string) => (key === 'elementType' ? (options.place ?? 0) : key === 'elementId' ? elementId : undefined), getNodeModelFromFeatureId: () => null };
  const element = {
    get: (key: string) => (key === 'elementType' ? (options.place ?? 0) : key === 'elementId' ? elementId : undefined),
    ...(options.noLookup ? {} : { getNodeModelFromFeatureId: (id: string) => (inModel.has(id) ? { id } : null) }),
  };
  const root = {
    btTs: {
      injector: { ElementToolbarService: toolbar },
      elements: { featureSpecs: { FeatureSpecManager: { instance: { getAreFeatureSpecsLoadedForCurrentElement: () => specsLoaded } } } },
      ui: {
        controller: { documentcontroller: { Controller: { getOpenDocumentController: () => controller } } },
        // Onshape's Model is a class, with these as its static methods.
        model: { document: { Model: Object.assign(class Model {}, { getOpenDocumentModel: () => ({ getActiveElement: () => (elementId === 'e1' ? element : other) }), getIsInEditableWorkspace: () => options.editable ?? true }) } },
      },
      getCommandDispatcher: () => ({
        trigger: (name: string, result: unknown) => {
          log.push(`${name} ${String(result)}`);
          if (Object.keys(connections[shownTab]!).length > 0) log.push('cancelled while a call waited');
          if (name !== 'command:closeAllDialogs' || !feature) return;
          const closed = feature;
          feature = null;
          callFor(30);
          if (closed.getIsNewFeature() && !options.keepsFeature) setTimeout(() => inModel.delete(String(closed.featureModel.get('featureId'))), 40);
        },
      }),
    },
  };
  return { root, log, inModel, operateAs: (command: string) => (operation = operationFor(command)), waiting: () => Object.keys(connections[shownTab]!).length, pending: callFor, switchTab: (id: string) => ((elementId = id), (shownTab = id)), open: (type: string, sketch = false, editing?: string, variant?: string, namespace?: string) => (feature = dialog(type, sketch, editing, variant, namespace)), shown: () => ({ feature, operation }) };
}

const run = (root: unknown, args: unknown, fail: string[] = []) => onshapeCommands({ fail }, root).call('onshape.run', args);

afterEach(() => {
  vi.useRealTimers();
});

describe('onshapeCommands', () => {
  // The place is read through btTs, Onshape's own namespace, which a release may drop. Without it the
  // tab cannot be told apart from one that is no Part Studio, so the self-test looks for everything.
  it('turns off what it finds through btTs when Onshape drops it, rather than call the tab the wrong place', async () => {
    const { root } = page();
    delete (root as { btTs?: unknown }).btTs;
    const commands = onshapeCommands({ fail: [] }, root);
    expect(commands.selfTest().filter((check) => !check.ok).map((check) => check.piece)).toEqual(['toolbar', 'dialogs', 'connection', 'commandBus', 'featureSpecs', 'workspace']);
    for (const name of ['onshape.commands', 'onshape.run', 'onshape.closeDialog', 'onshape.pin']) {
      expect(await commands.call(name, { id: 'extrude' })).toMatchObject({ error: { code: 'not-available' } });
    }
  });

  it('turns nothing off on a tab that is no Part Studio or Assembly', () => {
    expect(onshapeCommands({ fail: [] }, page({ place: 2 }).root).selfTest()).toEqual([]);
  });

  it('passes a function of the toolkit under it, such as onshape.undo, on to it', async () => {
    const calls: string[] = [];
    const under = { call: (name: string) => (calls.push(name), { value: { entries: [] } }) } as unknown as OnshapePage;
    const page = withCommands(under, onshapeCommands({ fail: [] }, {}));
    expect(await page.call('onshape.undo', { elementId: 'e1' })).toEqual({ value: { entries: [] } });
    expect(await page.call('onshape.redo', { elementId: 'e1' })).toEqual({ value: { entries: [] } });
    expect(calls).toEqual(['onshape.undo', 'onshape.redo']);
  });

  it("lists the commands Onshape's own tool search offers here, each by an id that is its own", async () => {
    const { root } = page();
    const answer = await onshapeCommands({ fail: [] }, root).call('onshape.commands', {});
    expect(answer).toEqual({
      value: [
        { id: 'newSketch', label: 'Sketch', feature: 'newSketch' },
        { id: 'extrude', label: 'Extrude', feature: 'extrude' },
        { id: 'fillet', label: 'Fillet', feature: 'fillet' },
        // A custom feature, and an Assembly tool that shares its command with others, are named by their details too.
        { id: 'htdBelt:d1::v2::e3::m4', label: 'Belt' },
        { id: 'mate:FASTENED', label: 'Fastened mate' },
        { id: 'mate:REVOLUTE', label: 'Revolute mate' },
        { id: 'replaceAssemblyPart', label: 'Replace instance' },
        { id: 'mateConnector', label: 'Mate connector' },
        { id: 'assemblyLinearPattern:LINEAR', label: 'Assembly linear pattern' },
        { id: 'TOGGLE_ASSEMBLY_SNAP_MODE', label: 'Snap mode' },
        { id: 'LINESEGMENT', label: 'Line' },
      ],
    });
  });

  it('waits for Onshape to load its feature specs, before which it lists only some commands', async () => {
    const { root } = page({ specsLoadIn: 60 });
    const answer = (await onshapeCommands({ fail: [] }, root).call('onshape.commands', {})) as { value: { id: string }[] };
    expect(answer.value.map((c) => c.id)).toContain('fillet');
    const loaded = page({ specsLoadIn: 60 });
    await expect(run(loaded.root, { id: 'fillet' })).resolves.toEqual({ value: { dialog: true } });
    vi.useFakeTimers();
    const never = page({ specsLoadIn: Infinity });
    const listed = onshapeCommands({ fail: [] }, never.root).call('onshape.commands', {});
    const ran = run(never.root, { id: 'fillet' });
    await vi.runAllTimersAsync();
    await expect(listed).resolves.toEqual({ error: { code: 'busy', message: 'Onshape is still loading the tab. Try again in a moment.' } });
    await expect(ran).resolves.toEqual({ error: { code: 'busy', message: 'Onshape is still loading the tab. Try again in a moment.' } });
    expect(never.log).toEqual([]);
  });

  it('runs a command through the call its toolbar button makes, and answers once its dialog shows', async () => {
    const { root, log, shown, waiting } = page();
    await expect(run(root, { id: 'fillet' })).resolves.toEqual({ value: { dialog: true } });
    expect(log).toEqual(['run CREATE_FEATURE/fillet']);
    // Only once Onshape has answered the calls that open it, so closing it at once is safe.
    expect(waiting()).toBe(0);
    expect(shown().feature?.featureModel.get('featureType')).toBe('fillet');
    const assembly = page({ place: 1 });
    await expect(run(assembly.root, { id: 'mate:FASTENED' })).resolves.toEqual({ value: { dialog: true } });
    expect(assembly.log).toEqual(['run START_ASSEMBLY_TOOL/mate/FASTENED']);
  });

  it('answers that no dialog opened for a command that opens none, such as a mode', async () => {
    vi.useFakeTimers();
    const { root, log } = page({ place: 1 });
    const answer = run(root, { id: 'TOGGLE_ASSEMBLY_SNAP_MODE' });
    await vi.runAllTimersAsync();
    await expect(answer).resolves.toEqual({ value: { dialog: false } });
    expect(log).toEqual(['run /TOGGLE_ASSEMBLY_SNAP_MODE']);
  });

  it('refuses an id Onshape does not offer here, or one its search hides, and runs nothing', async () => {
    const { root, log } = page();
    for (const id of ['nope', 'internalFeature', 'mate']) {
      const answer = await run(root, { id });
      expect(answer).toEqual({ error: { code: 'command-not-found', message: expect.stringContaining(`Onshape offers no command ${id} here`) } });
    }
    expect(log).toEqual([]);
  });

  it('refuses a command Onshape has turned off, as it greys out its button', async () => {
    const { root, log } = page({ disabled: ['fillet'] });
    expect(await run(root, { id: 'fillet' })).toEqual({ error: { code: 'rejected', message: expect.stringContaining('Onshape has turned off Fillet here') } });
    expect(log).toEqual([]);
  });

  it('refuses a feature command where the person cannot edit, as Onshape would ignore it', async () => {
    const { root, log } = page({ editable: false, place: 1 });
    expect(await run(root, { id: 'fillet' })).toEqual({ error: { code: 'cannot-edit', message: expect.any(String) } });
    expect(log).toEqual([]);
  });

  it("is busy while a dialog is open, so it never commits the person's work, and inside a sketch runs only the sketch's own tools", async () => {
    const { root, log, open } = page();
    open('fillet');
    expect(await run(root, { id: 'extrude' })).toEqual({ error: { code: 'busy', message: expect.any(String) } });
    expect(log).toEqual([]);
    const sketching = page();
    sketching.open('newSketch', true);
    // Onshape's tool search offers Extrude inside a sketch, and starting it would finish the sketch.
    expect(await run(sketching.root, { id: 'extrude' })).toEqual({ error: { code: 'busy', message: expect.any(String) } });
    vi.useFakeTimers();
    const line = run(sketching.root, { id: 'LINESEGMENT' });
    await vi.runAllTimersAsync();
    await expect(line).resolves.toEqual({ value: { dialog: false } });
    expect(sketching.log).toEqual(['run START_SKETCH_TOOL/LINESEGMENT']);
  });

  it('runs nothing when the tab on screen changes while Onshape loads', async () => {
    const { root, log, switchTab } = page({ specsLoadIn: 60 });
    setTimeout(() => switchTab('e2'), 20);
    expect(await run(root, { id: 'fillet' })).toEqual({ error: { code: 'wrong-place', message: expect.stringContaining('changed') } });
    expect(log).toEqual([]);
  });

  it('waits as long as a step does for a feature dialog that is slow to show', async () => {
    vi.useFakeTimers();
    const { root } = page({ opensIn: 2500 });
    const answer = run(root, { id: 'fillet' });
    await vi.runAllTimersAsync();
    await expect(answer).resolves.toEqual({ value: { dialog: true } });
  });

  it('closes the dialog, and keeps the error, when putting a value in throws', async () => {
    const { root, shown, inModel } = page({ throwsOn: 'depth' });
    expect(await run(root, { id: 'extrude', values: { depth: '25 mm' } })).toEqual({ error: { code: 'failed', message: expect.stringContaining('Paste refused') } });
    expect(shown().feature).toBeNull();
    expect([...inModel]).toEqual(['F1']);
  });

  it("waits for the calls that open a dialog before it closes it, so Onshape's late answer cannot put the feature back", async () => {
    const { root, log, open, pending, inModel } = page();
    open('fillet');
    pending(50);
    expect(await onshapeCommands({ fail: [] }, root).call('onshape.closeDialog', {})).toEqual({ value: { closed: true } });
    expect(log).toEqual(['command:closeAllDialogs 0']);
    expect([...inModel]).toEqual(['F1']);
  });

  it('touches nothing when the tab on screen changes while a dialog opens or before a close', async () => {
    const opening = page({ opensIn: 60 });
    setTimeout(() => opening.switchTab('e2'), 30);
    expect(await run(opening.root, { id: 'extrude', values: { depth: '25 mm' } })).toEqual({ error: { code: 'wrong-place', message: expect.stringContaining('changed') } });
    expect(opening.log).toEqual(['run CREATE_FEATURE/extrude']);
    const closing = page();
    closing.open('fillet');
    closing.pending(60);
    setTimeout(() => closing.switchTab('e2'), 30);
    expect(await onshapeCommands({ fail: [] }, closing.root).call('onshape.closeDialog', {})).toEqual({ error: { code: 'wrong-place', message: expect.stringContaining('changed') } });
    expect(closing.log).toEqual([]);
  });

  it('cancels nothing, and answers busy, while a call Onshape has not answered still waits', async () => {
    vi.useFakeTimers();
    const { root, log, open, pending } = page();
    open('fillet');
    pending(60_000);
    const answer = onshapeCommands({ fail: [] }, root).call('onshape.closeDialog', {});
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(answer).resolves.toEqual({ error: { code: 'busy', message: expect.any(String) } });
    expect(log).toEqual([]);
  });

  it('starts a command only once no call waits, and gives a dialog that is to take values as long as a step', async () => {
    const waited = page();
    waited.pending(50);
    await expect(run(waited.root, { id: 'fillet' })).resolves.toEqual({ value: { dialog: true } });
    expect(waited.log).toEqual(['run CREATE_FEATURE/fillet']);
    vi.useFakeTimers();
    const mate = page({ place: 1, opensIn: 2500 });
    const answer = run(mate.root, { id: 'mate:FASTENED', values: { oppositeDirection: true } });
    await vi.runAllTimersAsync();
    await expect(answer).resolves.toEqual({ value: { dialog: true } });
  });

  it('refuses values for a sketch tool before running it, since it opens no dialog', async () => {
    const { root, log, open } = page();
    open('newSketch', true);
    expect(await run(root, { id: 'LINESEGMENT', values: { length: '5 mm' } })).toEqual({ error: { code: 'invalid-args', message: expect.stringContaining('Line opens no dialog') } });
    expect(log).toEqual([]);
  });

  it('stops as soon as the tab on screen changes while it waits for a dialog', async () => {
    vi.useFakeTimers();
    const { root, switchTab } = page({ opens: 'nothing' });
    const answer = run(root, { id: 'fillet' });
    await vi.advanceTimersByTimeAsync(100);
    switchTab('e2');
    await vi.advanceTimersByTimeAsync(100);
    await expect(answer).resolves.toEqual({ error: { code: 'wrong-place', message: expect.stringContaining('changed') } });
  });

  it("fills and closes only the dialog it opened, never one that took its place", async () => {
    const swapped = page();
    // The run's Extrude opens, then, while its calls still wait, the person opens Fillet for an edit.
    setTimeout(() => {
      swapped.pending(60);
      setTimeout(() => swapped.open('fillet', false, 'F1'), 10);
    }, 25);
    expect(await run(swapped.root, { id: 'extrude', values: { height: '5 mm' } })).toEqual({ error: { code: 'busy', message: expect.stringContaining('changed') } });
    expect(swapped.shown().feature?.featureModel.get('featureType')).toBe('fillet');
    expect(swapped.log).not.toContain('command:closeAllDialogs 0');
    const closing = page();
    closing.open('fillet');
    closing.pending(60);
    setTimeout(() => closing.open('extrude', false, 'F1'), 20);
    expect(await onshapeCommands({ fail: [] }, closing.root).call('onshape.closeDialog', {})).toEqual({ error: { code: 'busy', message: expect.stringContaining('changed') } });
    expect(closing.log).toEqual([]);
  });

  it('says so when it could not close the dialog it opened', async () => {
    vi.useFakeTimers();
    const { root, pending, shown } = page();
    setTimeout(() => pending(100_000), 21);
    const answer = run(root, { id: 'extrude' });
    await vi.advanceTimersByTimeAsync(40_000);
    await expect(answer).resolves.toEqual({ error: { code: 'failed', message: expect.stringContaining('close it in Onshape') } });
    expect(shown().feature).not.toBeNull();
  });

  it('checks the command is still on and editable in the instant it runs it', async () => {
    const disabled: string[] = [];
    const { root, log, pending } = page({ disabled });
    pending(50);
    setTimeout(() => disabled.push('fillet'), 20);
    expect(await run(root, { id: 'fillet' })).toEqual({ error: { code: 'rejected', message: expect.stringContaining('turned off Fillet') } });
    expect(log).toEqual([]);
  });

  it('acts in the tab and on the dialog that were on screen when it was asked, as the page runtime pins them', async () => {
    // One toolkit per tab, as the page has: it numbers the dialogs it sees.
    const made = new Map<unknown, ReturnType<typeof onshapeCommands>>();
    const commands = (root: unknown) => made.get(root) ?? made.set(root, onshapeCommands({ fail: [] }, root)).get(root)!;
    const moved = page();
    const pin = commands(moved.root).call('onshape.pin', {}) as { value: { tab: string; dialog: number | null } };
    expect(pin.value).toEqual({ tab: 'e1', dialog: null });
    moved.switchTab('e2');
    expect(await commands(moved.root).call('onshape.run', { id: 'fillet', pin: pin.value })).toEqual({ error: { code: 'wrong-place', message: expect.stringContaining('changed') } });
    expect(await commands(moved.root).call('onshape.closeDialog', { pin: pin.value })).toEqual({ error: { code: 'wrong-place', message: expect.stringContaining('changed') } });
    // Nothing was open when the close was asked, so a dialog opened since is left alone.
    const later = page();
    const nothing = (commands(later.root).call('onshape.pin', {}) as { value: unknown }).value;
    later.open('fillet', false, 'F1');
    expect(await commands(later.root).call('onshape.closeDialog', { pin: nothing })).toEqual({ value: { closed: false } });
    expect(later.log).toEqual([]);
    // The dialog asked about was replaced by another.
    const replaced = page();
    replaced.open('fillet');
    const fillet = (commands(replaced.root).call('onshape.pin', {}) as { value: unknown }).value;
    replaced.open('extrude', false, 'F1');
    expect(await commands(replaced.root).call('onshape.closeDialog', { pin: fillet })).toEqual({ error: { code: 'busy', message: expect.stringContaining('changed') } });
    expect(replaced.log).toEqual([]);
  });

  it('runs nothing when the dialog open now is not the one open when the run was asked for, such as another sketch', async () => {
    const { root, log, open } = page();
    const commands = onshapeCommands({ fail: [] }, root);
    open('newSketch', true, 'S1');
    const pin = (commands.call('onshape.pin', {}) as { value: unknown }).value;
    open('newSketch', true, 'S2');
    expect(await commands.call('onshape.run', { id: 'LINESEGMENT', pin })).toEqual({ error: { code: 'busy', message: expect.stringContaining('changed') } });
    expect(log).toEqual([]);
  });

  it("takes as its own only a new feature's dialog of its command, never an edit or another kind of dialog", async () => {
    vi.useFakeTimers();
    const edit = page({ opens: 'nothing' });
    const answer = run(edit.root, { id: 'extrude', values: { depth: '25 mm' } });
    setTimeout(() => edit.open('extrude', false, 'F1'), 30);
    await vi.runAllTimersAsync();
    await expect(answer).resolves.toEqual({ error: { code: 'rejected', message: expect.stringContaining('did not open Extrude') } });
    expect(edit.log).toEqual(['run CREATE_FEATURE/extrude']);
    const operation = page({ opens: 'nothing' });
    const ran = run(operation.root, { id: 'fillet' });
    setTimeout(() => operation.operateAs('replaceAssemblyPart'), 30);
    await vi.runAllTimersAsync();
    await expect(ran).resolves.toEqual({ error: { code: 'rejected', message: expect.stringContaining('did not open Fillet') } });
    expect(operation.log).toEqual(['run CREATE_FEATURE/fillet']);
  });

  it("says Onshape closed the dialog but kept its feature, when that is what happened", async () => {
    vi.useFakeTimers();
    const { root } = page({ keepsFeature: true });
    const answer = run(root, { id: 'extrude', values: { endBound: 'sideways' } });
    await vi.runAllTimersAsync();
    await expect(answer).resolves.toEqual({ error: { code: 'rejected', message: expect.stringContaining('has not yet taken out the feature') } });
  });

  it("takes in an Assembly only its own tool's dialog: its kind, or the operation that names it", async () => {
    vi.useFakeTimers();
    const other = page({ place: 1, opens: 'nothing' });
    const answer = run(other.root, { id: 'mate:FASTENED', values: { oppositeDirection: true } });
    setTimeout(() => other.open('mateConnector'), 30);
    await vi.runAllTimersAsync();
    await expect(answer).resolves.toEqual({ error: { code: 'invalid-args', message: expect.stringContaining('opens no dialog') } });
    expect(other.log).toEqual(['run START_ASSEMBLY_TOOL/mate/FASTENED']);
    const operation = page({ place: 1, opens: 'nothing' });
    const replacing = run(operation.root, { id: 'replaceAssemblyPart' });
    setTimeout(() => operation.operateAs('somethingElse'), 30);
    await vi.runAllTimersAsync();
    await expect(replacing).resolves.toEqual({ value: { dialog: false } });
    expect(operation.log).toEqual(['run START_ASSEMBLY_TOOL/replaceAssemblyPart']);
    const pattern = page({ place: 1 });
    const patterned = run(pattern.root, { id: 'assemblyLinearPattern:LINEAR', values: { oppositeDirection: true } });
    await vi.runAllTimersAsync();
    await expect(patterned).resolves.toEqual({ value: { dialog: true } });
  });

  it('answers busy, not success, when another dialog takes the place of its own as the values go in', async () => {
    const { root, shown } = page({ replacedOnSet: true });
    expect(await run(root, { id: 'extrude', values: { depth: '25 mm' } })).toEqual({ error: { code: 'busy', message: expect.stringContaining('changed') } });
    expect(shown().feature?.featureModel.get('featureType')).toBe('fillet');
  });

  it("tells apart commands that open the same kind of dialog by the choice it holds, and leaves another's alone", async () => {
    vi.useFakeTimers();
    const own = page({ place: 1 });
    const fastened = run(own.root, { id: 'mate:FASTENED', values: { oppositeDirection: true } });
    await vi.runAllTimersAsync();
    await expect(fastened).resolves.toEqual({ value: { dialog: true } });
    const revolute = page({ place: 1, opens: 'nothing' });
    const answer = run(revolute.root, { id: 'mate:FASTENED', values: { height: '1 mm' } });
    setTimeout(() => revolute.open('mate', false, undefined, 'REVOLUTE'), 30);
    await vi.runAllTimersAsync();
    await expect(answer).resolves.toEqual({ error: { code: 'invalid-args', message: expect.stringContaining('opens no dialog') } });
    expect(revolute.log).toEqual(['run START_ASSEMBLY_TOOL/mate/FASTENED']);
  });

  it("checks its dialog is still its own before it reads Onshape's verdict on the values or closes anything", async () => {
    const { root, shown, log } = page({ replacedOnSet: true });
    expect(await run(root, { id: 'extrude', values: { depth: 'deep' } })).toEqual({ error: { code: 'busy', message: expect.stringContaining('changed') } });
    expect(shown().feature?.featureModel.get('featureType')).toBe('fillet');
    expect(log).not.toContain('command:closeAllDialogs 0');
  });

  it('confirms a closed feature is gone from the tab it was closed in, not the tab on screen after', async () => {
    vi.useFakeTimers();
    const { root, open, switchTab } = page({ keepsFeature: true });
    open('fillet');
    const answer = onshapeCommands({ fail: [] }, root).call('onshape.closeDialog', {});
    setTimeout(() => switchTab('e2'), 1);
    await vi.runAllTimersAsync();
    await expect(answer).resolves.toEqual({ error: { code: 'failed', message: expect.stringContaining('not yet taken out') } });
  });

  it("matches a shared kind by the choice that holds the tool's variant, and a custom feature by its Feature Studio", async () => {
    vi.useFakeTimers();
    const revolute = page({ place: 1, opens: 'nothing' });
    const answer = run(revolute.root, { id: 'mate:FASTENED', values: { height: '1 mm' } });
    setTimeout(() => {
      revolute.open('mate', false, undefined, 'REVOLUTE');
      // Another of its parameters happens to hold FASTENED.
      (revolute.shown().feature!.featureModel.parameters as unknown[]).push({ ...parameter('other', 'enum', []), gbtParameter: { value: 'FASTENED' } });
    }, 30);
    await vi.runAllTimersAsync();
    await expect(answer).resolves.toEqual({ error: { code: 'invalid-args', message: expect.stringContaining('opens no dialog') } });
    const custom = page();
    const belt = run(custom.root, { id: 'htdBelt:d1::v2::e3::m4' });
    await vi.runAllTimersAsync();
    await expect(belt).resolves.toEqual({ value: { dialog: true } });
    const another = page({ opens: 'nothing' });
    const ran = run(another.root, { id: 'htdBelt:d1::v2::e3::m4', values: { depth: '1 mm' } });
    setTimeout(() => another.open('htdBelt', false, undefined, undefined, 'd9::v9::e9::m9'), 30);
    await vi.runAllTimersAsync();
    await expect(ran).resolves.toEqual({ error: { code: 'rejected', message: expect.stringContaining('did not open Belt') } });
    expect(another.log).toEqual(['run CREATE_FEATURE/htdBelt/d1::v2::e3::m4']);
  });

  it('stops reading Onshape\'s checks of the values as soon as its dialog is no longer its own', async () => {
    const { root, shown } = page({ replacedOnSet: true, readsThrowAfterSet: true });
    expect(await run(root, { id: 'extrude', values: { depth: '25 mm' } })).toEqual({ error: { code: 'busy', message: expect.stringContaining('changed') } });
    expect(shown().feature?.featureModel.get('featureType')).toBe('fillet');
  });

  it("waits on the closed tab's own connection, and says it cannot confirm when the tab cannot be read", async () => {
    vi.useFakeTimers();
    const waits = page();
    waits.open('fillet');
    const closing = onshapeCommands({ fail: [] }, waits.root).call('onshape.closeDialog', {});
    // The cancel's answer is on its way on the first tab's connection as the person moves on.
    waits.pending(100, 'e1');
    setTimeout(() => waits.switchTab('e2'), 1);
    let done = false;
    void Promise.resolve(closing).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(80);
    expect(done).toBe(false);
    await vi.runAllTimersAsync();
    await expect(closing).resolves.toEqual({ value: { closed: true } });
    const blind = page({ noLookup: true });
    blind.open('fillet');
    const unconfirmed = onshapeCommands({ fail: [] }, blind.root).call('onshape.closeDialog', {});
    await vi.runAllTimersAsync();
    await expect(unconfirmed).resolves.toEqual({ error: { code: 'failed', message: expect.stringContaining('could not confirm') } });
  });

  it('answers failed, never closed, when Onshape has not answered the cancel or the feature cannot be looked for', async () => {
    vi.useFakeTimers();
    const edit = page();
    edit.open('extrude', false, 'F1');
    const closing = onshapeCommands({ fail: [] }, edit.root).call('onshape.closeDialog', {});
    // The cancel's answer is still on its way after the close has waited its time.
    setTimeout(() => edit.pending(60_000), 1);
    await vi.runAllTimersAsync();
    await expect(closing).resolves.toEqual({ error: { code: 'failed', message: expect.stringContaining('not answered') } });
    const unnamed = page();
    unnamed.open('fillet');
    const model = unnamed.shown().feature!.featureModel;
    const get = model.get;
    model.get = (key: string) => (key === 'featureId' ? undefined : get(key));
    const blind = onshapeCommands({ fail: [] }, unnamed.root).call('onshape.closeDialog', {});
    await vi.runAllTimersAsync();
    await expect(blind).resolves.toEqual({ error: { code: 'failed', message: expect.stringContaining('could not confirm') } });
  });

  it('refuses values for a mode before running it, since a mode opens no dialog', async () => {
    const { root, log } = page({ place: 1 });
    expect(await run(root, { id: 'TOGGLE_ASSEMBLY_SNAP_MODE', values: { on: true } })).toEqual({ error: { code: 'invalid-args', message: expect.stringContaining('Snap mode opens no dialog') } });
    expect(log).toEqual([]);
  });

  it('fills the values into the dialog through Onshape\'s own paste of a value, choices and check boxes first', async () => {
    const { root, log, shown } = page();
    const answer = await run(root, { id: 'extrude', values: { depth: '25 mm', oppositeDirection: true, endBound: 'BLIND' } });
    expect(answer).toEqual({ value: { dialog: true } });
    expect(log).toEqual(['run CREATE_FEATURE/extrude', 'oppositeDirection=true', 'endBound=BLIND', 'depth=25 mm']);
    expect(shown().feature).not.toBeNull();
  });

  it("closes the dialog and answers Onshape's own message when it refuses a value", async () => {
    const refused = page();
    expect(await run(refused.root, { id: 'extrude', values: { endBound: 'sideways' } })).toEqual({ error: { code: 'rejected', message: 'Onshape refused endBound: Incompatible data for list box type: sideways. cadflow closed it.' } });
    expect(refused.shown().feature).toBeNull();
    expect(refused.log).toContain('command:closeAllDialogs 0');
    expect([...refused.inModel]).toEqual(['F1']);
    // An expression Onshape checks a moment later.
    const later = page();
    expect(await run(later.root, { id: 'extrude', values: { depth: 'deep' } })).toEqual({ error: { code: 'rejected', message: 'Onshape refused depth: Enter a valid expression. cadflow closed it.' } });
    expect(later.shown().feature).toBeNull();
  });

  it('closes the dialog and names the parameters it has when a value names none of them', async () => {
    const { root, shown } = page();
    expect(await run(root, { id: 'extrude', values: { height: '25 mm' } })).toEqual({
      error: { code: 'invalid-args', message: 'Extrude has no parameter height. Its parameters are endBound, oppositeDirection, depth. cadflow closed it.' },
    });
    expect(shown().feature).toBeNull();
  });

  it('refuses geometry and values of other kinds before running anything', async () => {
    const { root, log } = page();
    expect(await run(root, { id: 'extrude', values: { entities: [{ id: 'JHK' }] } })).toEqual({ error: { code: 'invalid-args', message: expect.stringContaining('entities') } });
    expect(await run(root, { id: 'extrude', values: { depth: 25 } })).toEqual({ error: { code: 'invalid-args', message: expect.stringContaining('depth') } });
    expect(await run(root, { id: 7 })).toEqual({ error: { code: 'invalid-args', message: expect.any(String) } });
    expect(log).toEqual([]);
  });

  it('closes a dialog it cannot fill, and says so, when values go to a command whose dialog takes none', async () => {
    const { root, shown, log } = page({ place: 1 });
    expect(await run(root, { id: 'replaceAssemblyPart', values: { depth: '1 mm' } })).toEqual({ error: { code: 'invalid-args', message: expect.stringContaining('Replace instance opens no dialog cadflow can fill in') } });
    expect(shown().operation).toBeNull();
    expect(log).toContain('operation closed 0');
  });

  it('refuses a feature command whose dialog never shows', async () => {
    vi.useFakeTimers();
    const { root } = page({ opens: 'nothing' });
    const answer = run(root, { id: 'fillet' });
    await vi.runAllTimersAsync();
    await expect(answer).resolves.toEqual({ error: { code: 'rejected', message: expect.stringContaining('Onshape did not open Fillet') } });
  });

  it("closes a feature or operation dialog without committing it, as its own cancel does", async () => {
    const { root, log, open, shown, inModel, waiting } = page({ place: 1 });
    const commands = onshapeCommands({ fail: [] }, root);
    expect(await commands.call('onshape.closeDialog', {})).toEqual({ value: { closed: false } });
    open('fillet');
    // It answers once the new feature its dialog added is out of the model again, and no call waits.
    expect(await commands.call('onshape.closeDialog', {})).toEqual({ value: { closed: true } });
    expect(shown().feature).toBeNull();
    expect([...inModel]).toEqual(['F1']);
    expect(waiting()).toBe(0);
    // Closing the dialog of a feature being edited keeps the feature.
    open('extrude', false, 'F1');
    expect(await commands.call('onshape.closeDialog', {})).toEqual({ value: { closed: true } });
    expect([...inModel]).toEqual(['F1']);
    await run(root, { id: 'replaceAssemblyPart' });
    expect(await commands.call('onshape.closeDialog', {})).toEqual({ value: { closed: true } });
    expect(shown().operation).toBeNull();
    expect(log).toEqual(['command:closeAllDialogs 0', 'command:closeAllDialogs 0', 'run START_ASSEMBLY_TOOL/replaceAssemblyPart', 'operation closed 0']);
  });

  it('turns off only its own functions when a piece it needs is missing, and works only in a Part Studio or an Assembly', async () => {
    const { root } = page();
    const commands = onshapeCommands({ fail: ['toolbar'] }, root);
    expect(commands.selfTest()).toContainEqual({ piece: 'toolbar', ok: false, message: 'Not found (simulated by CADFLOW_TOOLKIT_FAIL).' });
    expect(commands.call('onshape.commands', {})).toEqual({ error: { code: 'not-available', message: expect.stringContaining('onshape.commands is off') } });
    const elsewhere = page({ place: 3 });
    expect(onshapeCommands({ fail: [] }, elsewhere.root).call('onshape.commands', {})).toEqual({ error: { code: 'wrong-place', message: expect.any(String) } });
    expect(onshapeCommands({ fail: [] }, root).call('onshape.nothing', {})).toEqual({ error: { code: 'unknown-function', message: expect.any(String) } });
  });
});
