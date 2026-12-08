import { afterEach, describe, expect, it, vi } from 'vitest';
import { onshapeCommands } from './onshape-commands.ts';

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
function parameter(id: string, kind: 'quantity' | 'enum' | 'boolean', log: string[]) {
  let value = '';
  let error: string | null = null;
  let validating = false;
  return {
    getParameterId: () => id,
    getIsAQuantity: () => kind === 'quantity',
    getIsValidatingExpression: () => validating,
    getParameterError: () => error,
    getDataString: () => value,
    setEditableValueUsingDataString(text: string) {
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

function page(options: { place?: number; editable?: boolean; opens?: 'feature' | 'operation' | 'nothing'; disabled?: string[] } = {}) {
  const log: string[] = [];
  const tools: Tool[] = [
    { namespace: 'CREATE_FEATURE', command: 'newSketch', commandDetails: null, name: 'server:::Sketch' },
    { namespace: 'CREATE_FEATURE', command: 'extrude', commandDetails: null, name: 'server:::Extrude' },
    { namespace: 'CREATE_FEATURE', command: 'fillet', commandDetails: null, name: 'server:::Fillet' },
    { namespace: 'CREATE_FEATURE', command: 'internalFeature', commandDetails: null, name: 'server:::Internal feature', hidden: true },
    { namespace: 'CREATE_FEATURE', command: 'htdBelt', commandDetails: 'd1::v2::e3::m4', name: 'server:::Belt' },
    { namespace: 'START_ASSEMBLY_TOOL', command: 'mate', commandDetails: 'FASTENED', name: 'server:::Fastened mate' },
    { namespace: 'START_ASSEMBLY_TOOL', command: 'mate', commandDetails: 'REVOLUTE', name: 'server:::Revolute mate' },
    { namespace: 'START_ASSEMBLY_TOOL', command: 'replaceAssemblyPart', commandDetails: null, name: 'server:::Replace instance' },
    { namespace: '', command: 'TOGGLE_ASSEMBLY_SNAP_MODE', commandDetails: null, name: 'server:::Snap mode' },
  ];
  let feature: { featureModel: { parameters: ReturnType<typeof parameter>[]; get: (key: string) => unknown; getParameter: (id: string) => unknown }; isSketchFeatureController: () => boolean } | null = null;
  let operation: { onDialogClosed: (result: number) => void } | null = null;
  const dialog = (type: string, sketch = false) => {
    const parameters = [parameter('endBound', 'enum', log), parameter('oppositeDirection', 'boolean', log), parameter('depth', 'quantity', log)];
    return {
      featureModel: { parameters, get: (key: string) => (key === 'featureType' ? type : undefined), getParameter: (id: string) => parameters.find((p) => p.getParameterId() === id) ?? null },
      isSketchFeatureController: () => sketch,
    };
  };
  const toolbar = {
    getSearchableTools: () => tools,
    shouldShowTool: (tool: Tool) => !tool.hidden,
    getDisabledCommands: () => Object.fromEntries((options.disabled ?? []).map((command) => [command, true])),
    $i18next: { t: (key: string) => key.replace('server:::', '') },
    executeCommand(namespace: string, command: string, details?: string) {
      log.push(`run ${namespace}/${command}${details ? `/${details}` : ''}`);
      const opens = options.opens ?? (namespace === '' ? 'nothing' : command === 'replaceAssemblyPart' ? 'operation' : 'feature');
      // Onshape asks its server for the feature's settings before its dialog shows.
      setTimeout(() => {
        if (opens === 'feature') feature = dialog(command === 'newSketch' ? 'newSketch' : command, command === 'newSketch');
        if (opens === 'operation') operation = { onDialogClosed: (result) => (log.push(`operation closed ${result}`), (operation = null)) };
      }, 20);
    },
  };
  const controller = { getActiveFeatureController: () => feature, getActiveOperationDialogController: () => operation };
  const element = { get: (key: string) => (key === 'elementType' ? (options.place ?? 0) : key === 'elementId' ? 'e1' : undefined) };
  const root = {
    btTs: {
      injector: { ElementToolbarService: toolbar },
      ui: {
        controller: { documentcontroller: { Controller: { getOpenDocumentController: () => controller } } },
        model: { document: { Model: { getOpenDocumentModel: () => ({ getActiveElement: () => element }), getIsInEditableWorkspace: () => options.editable ?? true } } },
      },
      getCommandDispatcher: () => ({
        trigger: (name: string, result: unknown) => {
          log.push(`${name} ${String(result)}`);
          if (name === 'command:closeAllDialogs') feature = null;
        },
      }),
    },
  };
  return { root, log, open: (type: string, sketch = false) => (feature = dialog(type, sketch)), shown: () => ({ feature, operation }) };
}

const run = (root: unknown, args: unknown, fail: string[] = []) => onshapeCommands({ fail }, root).call('onshape.run', args);

afterEach(() => {
  vi.useRealTimers();
});

describe('onshapeCommands', () => {
  it("lists the commands Onshape's own tool search offers here, each by an id that is its own", () => {
    const { root } = page();
    const answer = onshapeCommands({ fail: [] }, root).call('onshape.commands', {});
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
        { id: 'TOGGLE_ASSEMBLY_SNAP_MODE', label: 'Snap mode' },
      ],
    });
  });

  it('runs a command through the call its toolbar button makes, and answers once its dialog shows', async () => {
    const { root, log, shown } = page();
    await expect(run(root, { id: 'fillet' })).resolves.toEqual({ value: { dialog: true } });
    expect(log).toEqual(['run CREATE_FEATURE/fillet']);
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

  it("is busy while a dialog is open, so it never commits the person's work, but runs a tool inside an open sketch", async () => {
    const { root, log, open } = page();
    open('fillet');
    expect(await run(root, { id: 'extrude' })).toEqual({ error: { code: 'busy', message: expect.any(String) } });
    expect(log).toEqual([]);
    const sketching = page();
    sketching.open('newSketch', true);
    await expect(run(sketching.root, { id: 'extrude' })).resolves.toEqual({ value: { dialog: true } });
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
    expect(await run(refused.root, { id: 'extrude', values: { endBound: 'sideways' } })).toEqual({ error: { code: 'rejected', message: 'Onshape refused endBound: Incompatible data for list box type: sideways' } });
    expect(refused.shown().feature).toBeNull();
    expect(refused.log).toContain('command:closeAllDialogs 0');
    // An expression Onshape checks a moment later.
    const later = page();
    expect(await run(later.root, { id: 'extrude', values: { depth: 'deep' } })).toEqual({ error: { code: 'rejected', message: 'Onshape refused depth: Enter a valid expression.' } });
    expect(later.shown().feature).toBeNull();
  });

  it('closes the dialog and names the parameters it has when a value names none of them', async () => {
    const { root, shown } = page();
    expect(await run(root, { id: 'extrude', values: { height: '25 mm' } })).toEqual({
      error: { code: 'invalid-args', message: 'Extrude has no parameter height. Its parameters are endBound, oppositeDirection, depth.' },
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
    const { root, log, open, shown } = page({ place: 1 });
    const commands = onshapeCommands({ fail: [] }, root);
    expect(commands.call('onshape.closeDialog', {})).toEqual({ value: { closed: false } });
    open('fillet');
    expect(commands.call('onshape.closeDialog', {})).toEqual({ value: { closed: true } });
    expect(shown().feature).toBeNull();
    await run(root, { id: 'replaceAssemblyPart' });
    expect(commands.call('onshape.closeDialog', {})).toEqual({ value: { closed: true } });
    expect(shown().operation).toBeNull();
    expect(log).toEqual(['command:closeAllDialogs 0', 'run START_ASSEMBLY_TOOL/replaceAssemblyPart', 'operation closed 0']);
  });

  it('turns off only its own functions when a piece it needs is missing, and works only in a Part Studio or an Assembly', async () => {
    const { root } = page();
    const commands = onshapeCommands({ fail: ['toolbar'] }, root);
    expect(commands.selfTest()).toContainEqual({ piece: 'toolbar', ok: false, message: 'Not found (simulated by CADFLOW_TOOLKIT_FAIL).' });
    expect(commands.call('onshape.commands', {})).toEqual({ error: { code: 'not-available', message: expect.stringContaining('onshape.commands is off') } });
    const elsewhere = page({ place: 3 });
    expect(onshapeCommands({ fail: [] }, elsewhere.root).call('onshape.commands', {})).toEqual({ error: { code: 'wrong-place', message: expect.any(String) } });
    expect(onshapeCommands({ fail: [] }, root).call('onshape.nothing', {})).toEqual({ error: { code: 'unknown-function', message: expect.any(String) } });
    expect(onshapeCommands({ fail: [] }, {}).selfTest()).toEqual([]);
  });
});
