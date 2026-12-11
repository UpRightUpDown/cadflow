import { describe, expect, it, vi } from 'vitest';
import { onshapeDocument } from './onshape-document.ts';

// A stand-in for the parts of Onshape's page that the document's own settings use: its units model,
// its units message, its connection and its way to open a workspace. It tests the toolkit's own
// rules. Whether Onshape's page has these shapes is checked by the document scenario.

const workspaces = ['4775484f57937ba8942e9b6f', 'e92963ac762de8cd0e8c40cf'];

function page(options: { canEdit?: boolean; unitsShowIn?: number; landsIn?: string; noUnits?: boolean } = {}) {
  const sent: Record<string, unknown>[] = [];
  const visits: string[] = [];
  // Onshape's units, by its number for each kind of quantity.
  let units: Record<number, string> = { 3: 'inch', 4: 'degree', 5: 'pound', 6: 'second', 17: 'squareInch', 18: 'cubicInch' };
  const settings = {
    getAsGBTModelSettings: () => ({ defaultUnits: { units: { ...units } } }),
    getLengthUnits: () => units[3],
    getAngleUnits: () => units[4],
    getMassUnits: () => units[5],
    getWorkspaceUnitsDisplayPrecision: () => ({ inch: 3 }),
  };
  class ChangeUnits {
    editDescription = '';
    defaultUnits = { units: {} as Record<number, string> };
    unitsDisplayDecimalPlaces = {};
    getMessageName() {
      return 'ui.document.GBTUiChangeUnits';
    }
    constructEditMessage(what: string, detail: string) {
      return `${what} : ${detail}`;
    }
  }
  class AddFeature {
    getMessageName() {
      return 'ui.GBTUiAddFeatureCall';
    }
  }
  // Each module's source holds what the toolkit looks for: Onshape's messages, and its units model.
  const modules: Record<string, unknown> = {
    m1: new Function('return class { getMessageName(){return"ui.GBTUiAddFeatureCall"} }'),
    m2: new Function('return class { getAsGBTModelSettings(){} }'),
  };
  const exports: Record<string, Record<string, unknown>> = { m1: { a: AddFeature, b: ChangeUnits }, m2: { Z: () => settings } };
  const require = Object.assign((id: string) => exports[id]!, { m: options.noUnits ? { m1: modules.m1 } : modules });
  const model = (workspaceId: string, tab: boolean) => ({
    get: (key: string) => ({ workspaceId, documentId: 'd1', canEdit: options.canEdit ?? true })[key],
    getActiveElement: () => (tab ? { get: (key: string) => (key === 'elementId' ? 'e1' : 0) } : null),
  });
  let open = model(workspaces[0]!, true);
  const root = {
    webpackChunkNewton: { push: ([, , run]: [unknown, unknown, (r: typeof require) => void]) => run(require) },
    btTs: {
      ui: {
        model: { document: { Model: { getOpenDocumentModel: () => open } } },
        controller: {
          documentcontroller: {
            Controller: {
              getOpenDocumentController: () => ({
                connection: {
                  send(message: ChangeUnits) {
                    sent.push({ name: message.getMessageName(), editDescription: message.editDescription, units: message.defaultUnits.units, places: message.unitsDisplayDecimalPlaces });
                    // Onshape sends the new units back with the document a moment later.
                    if (options.unitsShowIn !== Infinity) setTimeout(() => (units = { ...message.defaultUnits.units }), options.unitsShowIn ?? 20);
                  },
                },
              }),
            },
          },
        },
      },
      injector: {
        StateService: {
          goToDocumentWorkspace(documentId: string, workspaceId: string) {
            visits.push(`${documentId}/${workspaceId}`);
            // Onshape makes a new document model, then opens a tab in it. An id it does not know
            // opens the workspace the account last opened in it.
            const landed = options.landsIn ?? workspaceId;
            setTimeout(() => (open = model(landed, false)), 10);
            setTimeout(() => (open = model(landed, true)), 30);
            return Promise.resolve();
          },
        },
      },
    },
  };
  // Another workspace opening in the tab, as by the person or another package.
  const openWorkspace = (workspaceId: string | null) => (open = workspaceId === null ? (null as unknown as typeof open) : model(workspaceId, true));
  return { root, sent, visits, units: () => units, open: openWorkspace };
}

// Units are asked for in the workspace open then, as the page runtime asks for them.
const call = (root: unknown, name: string, args: Record<string, unknown> = {}) => onshapeDocument({ fail: [] }, root).call(name, name === 'document.setUnits' ? { workspaceId: workspaces[0], ...args } : args);

describe('document.units', () => {
  it("reads the workspace's length, angle and mass units", async () => {
    const { root } = page();
    expect(await call(root, 'document.units')).toEqual({ value: { length: 'inch', angle: 'degree', mass: 'pound' } });
  });
});

describe('document.setUnits', () => {
  it('sends the whole map with what is asked changed, as the units dialog does, and answers once the page shows it', async () => {
    const { root, sent } = page();
    expect(await call(root, 'document.setUnits', { units: { length: 'millimeter' } })).toEqual({ value: { length: 'millimeter', angle: 'degree', mass: 'pound' } });
    expect(sent).toEqual([
      {
        name: 'ui.document.GBTUiChangeUnits',
        editDescription: 'Change : Document units',
        units: { 3: 'millimeter', 4: 'degree', 5: 'pound', 6: 'second', 17: 'squareInch', 18: 'cubicInch' },
        places: { inch: 3 },
      },
    ]);
  });

  it('sends nothing when the units already are as asked', async () => {
    const { root, sent } = page();
    expect(await call(root, 'document.setUnits', { units: { length: 'inch' } })).toEqual({ value: { length: 'inch', angle: 'degree', mass: 'pound' } });
    expect(sent).toEqual([]);
  });

  it('refuses a unit Onshape does not offer, and an empty change, before sending', async () => {
    const { root, sent } = page();
    expect(await call(root, 'document.setUnits', { units: { length: 'furlong' } })).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('millimeter') } });
    expect(await call(root, 'document.setUnits', { units: { area: 'squareMeter' } })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await call(root, 'document.setUnits', { units: {} })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(sent).toEqual([]);
  });

  it('sends nothing when no workspace was open as the units were asked for', async () => {
    const { root, sent } = page();
    expect(await call(root, 'document.setUnits', { units: { length: 'millimeter' }, workspaceId: undefined })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(sent).toEqual([]);
  });

  it('fails rather than read the units of another workspace that opened before Onshape showed them', async () => {
    const { root, open } = page({ unitsShowIn: Infinity });
    const answer = call(root, 'document.setUnits', { units: { length: 'millimeter' } });
    open(workspaces[1]!);
    expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('cannot tell') } });
  });

  it('fails rather than say it is off when the tab has no document for a moment after the units were sent', async () => {
    const { root, open } = page({ unitsShowIn: Infinity });
    const answer = call(root, 'document.setUnits', { units: { length: 'millimeter' } });
    open(null);
    expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('cannot tell') } });
  });

  it('sends nothing when another workspace opened after the units were asked for', async () => {
    const { root, sent } = page();
    expect(await call(root, 'document.setUnits', { units: { length: 'millimeter' }, workspaceId: workspaces[1] })).toMatchObject({ error: { code: 'wrong-place', message: expect.stringContaining('Another workspace') } });
    expect(sent).toEqual([]);
  });

  it('refuses in a document the person can only view', async () => {
    const { root, sent } = page({ canEdit: false });
    expect(await call(root, 'document.setUnits', { units: { length: 'millimeter' } })).toMatchObject({ error: { code: 'cannot-edit' } });
    expect(sent).toEqual([]);
  });

  it('fails when Onshape never shows the new units', async () => {
    vi.useFakeTimers();
    try {
      const { root } = page({ unitsShowIn: Infinity });
      const answer = call(root, 'document.setUnits', { units: { mass: 'kilogram' } });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await answer).toMatchObject({ error: { code: 'failed' } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('is off when the units model cannot be found, and reading still names it', async () => {
    const { root } = page({ noUnits: true });
    const kit = onshapeDocument({ fail: [] }, root);
    expect(kit.selfTest().find((check) => check.piece === 'units')).toMatchObject({ ok: false });
    expect(await kit.call('document.units', {})).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('units') } });
  });
});

describe('document.switchWorkspace', () => {
  it("opens the workspace with Onshape's own navigation and answers once it shows a tab", async () => {
    const { root, visits } = page();
    expect(await call(root, 'document.switchWorkspace', { workspace: workspaces[1] })).toEqual({ value: { workspaceId: workspaces[1] } });
    expect(visits).toEqual([`d1/${workspaces[1]}`]);
  });

  it('does nothing for the workspace already open', async () => {
    const { root, visits } = page();
    expect(await call(root, 'document.switchWorkspace', { workspace: workspaces[0] })).toEqual({ value: { workspaceId: workspaces[0] } });
    expect(visits).toEqual([]);
  });

  it('refuses what is not a workspace id before going anywhere', async () => {
    const { root, visits } = page();
    expect(await call(root, 'document.switchWorkspace', { workspace: 'Main' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(visits).toEqual([]);
  });

  it('fails, naming where it went, when Onshape opens another workspace instead', async () => {
    const { root } = page({ landsIn: workspaces[0] });
    expect(await call(root, 'document.switchWorkspace', { workspace: 'aaaaaaaaaaaaaaaaaaaaaaaa' })).toMatchObject({
      error: { code: 'failed', message: expect.stringContaining(workspaces[0]!) },
    });
  });
});

// An Assembly's Bill of Materials, as its pane gets it: a subscription the server answers by pushing
// the table, and an edit of a cell, which the server applies and pushes the table again for.
function bomPage(options: { setTo?: (value: string) => string; status?: number; elementType?: number; silent?: boolean; switchesOnRead?: boolean } = {}) {
  let workspace = 'w1';
  const sent: { name: string; fields: Record<string, unknown> }[] = [];
  const message = (name: string) =>
    class {
      [key: string]: unknown;
      getMessageName() {
        return name;
      }
      constructEditMessage(what: string, detail: string) {
        return `${what}: ${detail}`;
      }
    };
  const [Subscribe, Data, Edit, Change, AddFeature] = ['ui.billofmaterials.GBTUiBillOfMaterialsTableSubscriptionCall', 'ui.billofmaterials.GBTUiBillOfMaterialsTableData', 'ui.billofmaterials.GBTUiBillOfMaterialsTableEdit', 'ui.GBTUiTableChangeCell', 'ui.GBTUiAddFeatureCall'].map(message);
  const numbers: Record<string, string> = { r1: 'CF-001', r2: '' };
  const cell = (row: string) => ({ parameter: { value: numbers[row] }, clone: () => ({ parameter: { value: numbers[row] } }) });
  const href = (configuration: string) => `https://cad.onshape.com/api/metadata/d/d1/w/w1/e/p1/p/JHD?configuration=${configuration}&linkDocumentId=d1`;
  const table = () => ({
    nodeId: 'bomTable',
    tableRows: [
      { Id: 'r1', name: 'Part 1', metadataUpdateHref: href('default'), columnIdToCell: { '57f3fb8efa3416c06701d60f': cell('r1') } },
      { Id: 'r2', name: 'Part 1', metadataUpdateHref: href('List_size%3DLarge'), columnIdToCell: { '57f3fb8efa3416c06701d60f': cell('r2') } },
    ],
  });
  // Each workspace the tab opens has its own connection, with its own listeners.
  const connect = () => {
    const listeners: ((m: unknown) => void)[] = [];
    const push = (elementId = 'a1') => setTimeout(() => listeners.forEach((fn) => fn(Object.assign(new Data!(), { elementId, billOfMaterialsTable: table() }))), 10);
    const connection = {
      push,
      quiet: false,
      getObservableForMessageType: (type: unknown) => ({ subscribe: (fn: (m: unknown) => void) => (type === Data ? listeners.push(fn) : 0) }),
      callAndPromise: async (m: Record<string, unknown> & { getMessageName(): string }) => {
        sent.push({ name: m.getMessageName(), fields: { ...m } });
        // An Onshape that never answers.
        if (options.silent) return new Promise(() => {});
        // Another workspace, whose Assembly has the same id, opens while the table is read.
        if (m instanceof Subscribe! && options.switchesOnRead) workspace = 'w2';
        if (m instanceof Subscribe! && !connection.quiet) push();
        if (m instanceof Edit!) {
          const [change] = m.edits as { rowId: string; cell: { parameter: { value: string } } }[];
          numbers[change!.rowId] = options.setTo ? options.setTo(change!.cell.parameter.value) : change!.cell.parameter.value;
          push();
          return { metadataUpdateStatus: options.status ?? 1 };
        }
        return {};
      },
    };
    return connection;
  };
  let elementConnection = connect();
  const exports = { a: AddFeature, b: Subscribe, c: Data, d: Edit, e: Change };
  const require = Object.assign(() => exports, { m: { m1: new Function('return class { getMessageName(){return"ui.GBTUiAddFeatureCall"} }') } });
  const model = { get: (key: string) => ({ workspaceId: workspace, documentId: 'd1', canEdit: true })[key], getActiveElement: () => ({ get: (key: string) => ({ elementId: 'a1', elementType: options.elementType ?? 1 })[key] }) };
  const root = {
    webpackChunkNewton: { push: ([, , run]: [unknown, unknown, (r: typeof require) => void]) => run(require) },
    btTs: { ui: { model: { document: { Model: { getOpenDocumentModel: () => model } } }, controller: { documentcontroller: { Controller: { getOpenDocumentController: () => ({ connection: { send() {} }, elementConnection }) } } } } },
  };
  // Another workspace opens: the tab gets a new connection, and the old one may still push late.
  const reopen = () => {
    const old = elementConnection;
    workspace = 'w2';
    elementConnection = connect();
    return { old, now: elementConnection };
  };
  // The person types a number in the pane, then closes it, which takes the subscription back.
  const personSets = (row: string, value: string) => (numbers[row] = value);
  return { root, sent, personSets, reopen };
}

describe("an Assembly's Bill of Materials", () => {
  it('reads each part in each configuration with its part number, asking for the table each time as the pane does when it opens', async () => {
    const { root, sent } = bomPage();
    const kit = onshapeDocument({ fail: [] }, root);
    const rows = [
      { id: 'r1', name: 'Part 1', partNumber: 'CF-001', source: { elementId: 'p1', partId: 'JHD', configuration: '' } },
      { id: 'r2', name: 'Part 1', partNumber: '', source: { elementId: 'p1', partId: 'JHD', configuration: 'List_size=Large' } },
    ];
    expect(await kit.call('assembly.billOfMaterials', {})).toEqual({ value: rows });
    expect(await kit.call('assembly.billOfMaterials', {})).toEqual({ value: rows });
    expect(sent.map((s) => [s.name, s.fields.subscribe])).toEqual([
      ['ui.billofmaterials.GBTUiBillOfMaterialsTableSubscriptionCall', true],
      ['ui.billofmaterials.GBTUiBillOfMaterialsTableSubscriptionCall', true],
    ]);
  });

  it('reads a number the person set since, though no table was pushed for it', async () => {
    const { root, personSets } = bomPage();
    const kit = onshapeDocument({ fail: [] }, root);
    await kit.call('assembly.billOfMaterials', {});
    personSets('r1', 'CF-009');
    expect(await kit.call('assembly.billOfMaterials', {})).toMatchObject({ value: [{ id: 'r1', partNumber: 'CF-009' }, { id: 'r2' }] });
  });

  it('sends no edit when another workspace opened while the table was read', async () => {
    const { root, sent } = bomPage({ switchesOnRead: true });
    expect(await onshapeDocument({ fail: [] }, root).call('assembly.setPartNumber', { row: 'r1', partNumber: 'X', workspaceId: 'w1', elementId: 'a1' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(sent.filter((s) => s.name.endsWith('TableEdit'))).toEqual([]);
  });

  it('sends no edit when another Assembly opened after the part number was asked for', async () => {
    const { root, sent } = bomPage();
    expect(await onshapeDocument({ fail: [] }, root).call('assembly.setPartNumber', { row: 'r1', partNumber: 'X', workspaceId: 'w1', elementId: 'a0' })).toMatchObject({ error: { code: 'wrong-place', message: expect.stringContaining('Another tab') } });
    expect(sent).toEqual([]);
  });

  it('reads only a table the open workspace pushed, not a late one from the workspace before', async () => {
    vi.useFakeTimers();
    try {
      const { root, reopen } = bomPage();
      const kit = onshapeDocument({ fail: [] }, root);
      const first = kit.call('assembly.billOfMaterials', {});
      await vi.advanceTimersByTimeAsync(100);
      expect(await first).toHaveProperty('value');
      const { old, now } = reopen();
      now.quiet = true;
      const read = kit.call('assembly.billOfMaterials', {});
      await vi.advanceTimersByTimeAsync(5);
      old.push();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await read).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('did not send the Bill of Materials') } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes no table pushed for another Assembly on the same connection", async () => {
    vi.useFakeTimers();
    try {
      const { root, reopen } = bomPage();
      const { now } = reopen();
      now.quiet = true;
      const read = onshapeDocument({ fail: [] }, root).call('assembly.billOfMaterials', {});
      await vi.advanceTimersByTimeAsync(5);
      now.push('a2');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await read).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('did not send the Bill of Materials') } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails in time when Onshape never answers, rather than hold the tab', async () => {
    vi.useFakeTimers();
    try {
      const answer = onshapeDocument({ fail: [] }, bomPage({ silent: true }).root).call('assembly.setPartNumber', { row: 'r1', partNumber: 'X', workspaceId: 'w1', elementId: 'a1' });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('did not answer in time') } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("sets one row's part number with the table's own cell edit and answers once the table shows it", async () => {
    const { root, sent } = bomPage();
    const kit = onshapeDocument({ fail: [] }, root);
    expect(await kit.call('assembly.setPartNumber', { row: 'r2', partNumber: 'CF-0001', workspaceId: 'w1', elementId: 'a1' })).toMatchObject({ value: { id: 'r2', partNumber: 'CF-0001' } });
    const edit = sent.find((s) => s.name === 'ui.billofmaterials.GBTUiBillOfMaterialsTableEdit')!;
    expect((edit.fields.edits as Record<string, unknown>[]).map((e) => [e.tableNodeId, e.rowId, e.columnId, (e.cell as { parameter: { value: string } }).parameter.value])).toEqual([['bomTable', 'r2', '57f3fb8efa3416c06701d60f', 'CF-0001']]);
    // Already so: nothing more is sent.
    expect(await kit.call('assembly.setPartNumber', { row: 'r2', partNumber: 'CF-0001', workspaceId: 'w1', elementId: 'a1' })).toHaveProperty('value');
    expect(sent.filter((s) => s.name.endsWith('TableEdit'))).toHaveLength(1);
  });

  it('refuses a row that is not there, another workspace, and a tab that is not an Assembly, and fails when Onshape does not set it', async () => {
    const kit = (options = {}) => onshapeDocument({ fail: [] }, bomPage(options).root);
    expect(await kit().call('assembly.setPartNumber', { row: 'r9', partNumber: 'X', workspaceId: 'w1', elementId: 'a1' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await kit().call('assembly.setPartNumber', { row: 'r1', partNumber: 'X', workspaceId: 'w2', elementId: 'a1' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await kit().call('assembly.setPartNumber', { row: 'r1', partNumber: 'X' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await kit().call('assembly.setPartNumber', { row: 'r1', partNumber: 'X', workspaceId: 'w1' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await kit({ elementType: 0 }).call('assembly.billOfMaterials', {})).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('Assembly') } });
    expect(await kit({ status: 0 }).call('assembly.setPartNumber', { row: 'r1', partNumber: 'X', workspaceId: 'w1', elementId: 'a1' })).toMatchObject({ error: { code: 'rejected' } });
  });
});

// A Variable Studio's table of variables, as its table gets it: a subscription the server answers by
// pushing the tables, and an edit of a cell, which the server applies and pushes the tables again for.
function studioPage(options: { elementType?: number; failsOn?: string; silent?: boolean; switchesOnRead?: boolean; featureLag?: number; width?: string; builtWidth?: string; stray?: boolean; canEdit?: boolean; newStudio?: () => Promise<unknown>; addsNothing?: boolean; keepsDeleted?: boolean; refuses?: 'variableType' | 'value' | 'delete'; typeLag?: number } = {}) {
  let workspace = 'w1';
  const sent: { name: string; fields: Record<string, unknown> }[] = [];
  const message = (name: string) =>
    class {
      [key: string]: unknown;
      getMessageName() {
        return name;
      }
    };
  const [Subscribe, Data, Edit, Change, AddFeature, AddVariables, DeleteVariable] = [
    'ui.GBTUiVariableTableSubscriptionCall',
    'ui.GBTUiVariableTableData',
    'partstudio.GBTUiVariableTableEditCells',
    'ui.GBTUiTableChangeCell',
    'ui.GBTUiAddFeatureCall',
    'partstudio.GBTUiVariableTableAddVariables',
    'partstudio.GBTUiVariableTableDeleteVariable',
  ].map(message);
  const expressions: Record<string, string> = { width: options.width ?? '40 mm' };
  const types: Record<string, string> = { width: 'LENGTH' };
  // The type each Variable feature was last built as, which may lag the table.
  const builtTypes: Record<string, string> = { ...types };
  // What each Variable feature was last built with.
  const built: Record<string, string> = { ...expressions, ...(options.builtWidth ? { width: options.builtWidth } : {}) };
  // A feature still being rebuilt with what the table shows.
  if (options.builtWidth) setTimeout(() => (built.width = expressions.width!), 200);
  const cell = (text: string) => ({ parameter: { expression: text }, clone: () => ({ parameter: { expression: text } }) });
  const typeCell = (type: string) => ({ parameter: { value: type }, clone: () => ({ parameter: { value: type } }) });
  // Each row names the Variable feature that sets it, as Onshape's row metadata does.
  const local = () => ({
    tableId: 'localVariableTable',
    nodeId: 'variableTable',
    tableRows: Object.entries(expressions).map(([Id, text]) => ({ Id, rowMetadata: { lastWritingFeatureNodeId: `F${Id}` }, columnIdToCell: { value: cell(text), variableType: typeCell(types[Id] ?? 'LENGTH') } })),
  });
  const listeners: ((m: unknown) => void)[] = [];
  const push = () => {
    // Another studio's table, and one naming no tab, arrive first when asked.
    if (options.stray) for (const elementId of ['v2', undefined]) setTimeout(() => listeners.forEach((fn) => fn(Object.assign(new Data!(), { elementId, tables: [{ ...local(), tableRows: [] }] }))), 2);
    setTimeout(() => listeners.forEach((fn) => fn(Object.assign(new Data!(), { elementId: 'v1', tables: [local()] }))), options.stray ? 300 : 10);
  };
  const elementConnection = {
    getObservableForMessageType: (type: unknown) => ({ subscribe: (fn: (m: unknown) => void) => (type === Data ? listeners.push(fn) : 0) }),
    callAndPromise: async (m: Record<string, unknown> & { getMessageName(): string }) => {
      sent.push({ name: m.getMessageName(), fields: { ...m } });
      // An Onshape that never answers.
      if (options.silent) return new Promise(() => {});
      // Another workspace, whose studio has the same id, opens while the table is read.
      if (m instanceof Subscribe! && options.switchesOnRead) workspace = 'w2';
      if (m instanceof Subscribe!) push();
      // A new variable is a length with no expression; a name taken is renamed, as Onshape does.
      if (m instanceof AddVariables!) {
        if (options.addsNothing) return { message: '', allEditsFailed: false };
        const [asked] = m.names as string[];
        const name = asked! in expressions ? `${asked}_0` : asked!;
        expressions[name] = '';
        types[name] = 'LENGTH';
        builtTypes[name] = 'LENGTH';
        built[name] = '';
        push();
        return { message: name === asked ? '' : 'Renamed some new variables to avoid name conflicts.', allEditsFailed: false };
      }
      // A feature id Onshape does not know is answered the same, and nothing is deleted.
      if (m instanceof DeleteVariable!) {
        if (options.refuses === 'delete') return { message: 'Cannot delete it.', allEditsFailed: true };
        const name = Object.keys(expressions).find((n) => `F${n}` === m.variableFeatureNodeId);
        if (name && !options.keepsDeleted) {
          delete expressions[name];
          delete built[name];
        }
        push();
        return { message: '', allEditsFailed: false };
      }
      if (m instanceof Edit! && (m.edits as { columnId: string }[])[0]!.columnId === 'variableType') {
        if (options.refuses === 'variableType') return { message: 'Cannot change the type.', allEditsFailed: true };
        const [change] = m.edits as { rowId: string; cell: { parameter: { value: string } } }[];
        types[change!.rowId] = change!.cell.parameter.value;
        if (options.typeLag) setTimeout(() => (builtTypes[change!.rowId] = change!.cell.parameter.value), options.typeLag);
        else builtTypes[change!.rowId] = change!.cell.parameter.value;
        push();
        return { message: '', allEditsFailed: false };
      }
      if (m instanceof Edit!) {
        if (options.refuses === 'value') return { message: 'Cannot set the value.', allEditsFailed: true };
        const [change] = m.edits as { rowId: string; cell: { parameter: { expression: string } } }[];
        expressions[change!.rowId] = change!.cell.parameter.expression;
        // The Variable feature rebuilds after the table is pushed, when it lags.
        setTimeout(() => (built[change!.rowId] = change!.cell.parameter.expression), options.featureLag ?? 0);
        push();
        return { message: '', allEditsFailed: false };
      }
      return {};
    },
  };
  const exports = { a: AddFeature, b: Subscribe, c: Data, d: Edit, e: Change, f: AddVariables, g: DeleteVariable };
  const require = Object.assign(() => exports, { m: { m1: new Function('return class { getMessageName(){return"ui.GBTUiAddFeatureCall"} }') } });
  // A Variable feature fails on an expression Onshape cannot read.
  const nodes = () => Object.entries(built).map(([n, text]) => ({ get: (key: string) => ({ featureType: 'assignVariable', hasRegenError: text === options.failsOn ? 3 : 0, regenErrorMsg: 'Error regenerating.', featureMsg: { parameters: [{ parameterId: 'variableType', value: builtTypes[n] ?? 'LENGTH' }, { parameterId: 'name', value: n }, { parameterId: 'anyValue', expression: '0' }, { parameterId: `${(builtTypes[n] ?? 'LENGTH').toLowerCase()}Value`, expression: text }] } })[key] }));
  const tab = { get: (key: string) => ({ elementId: 'v1', elementType: options.elementType ?? 8, name: 'Variable Studio 1' })[key], get nodes() { return nodes(); } };
  const made = { get: (key: string) => ({ elementId: 'v9', elementType: 8, name: 'Variable Studio 2' })[key] };
  let madeOne = false;
  const model = { get: (key: string) => ({ workspaceId: workspace, documentId: 'd1', canEdit: options.canEdit ?? true })[key], getActiveElement: () => tab, getElements: () => (madeOne ? [tab, made] : [tab]) };
  // Onshape's own new Variable Studio, as its variable table makes one.
  const insertNewVariableStudio = options.newStudio ?? (async () => ((madeOne = true), 'v9'));
  const root = {
    webpackChunkNewton: { push: ([, , run]: [unknown, unknown, (r: typeof require) => void]) => run(require) },
    btTs: { ui: { model: { document: { Model: { getOpenDocumentModel: () => model } } }, controller: { documentcontroller: { Controller: { getOpenDocumentController: () => ({ connection: { send() {} }, elementConnection, insertNewVariableStudio }) } } } } },
  };
  return { root, sent, expressions, types, builtTypes };
}

describe("a Variable Studio's variables", () => {
  it("reads its variables and sets one with the table's own cell edit, answering once the table shows it", async () => {
    const { root, sent } = studioPage();
    const kit = onshapeDocument({ fail: [] }, root);
    expect(await kit.call('variableStudio.variables', {})).toEqual({ value: [{ name: 'width', type: 'length', expression: '40 mm', description: '' }] });
    expect(await kit.call('variableStudio.setVariable', { name: 'width', expression: '60 mm', workspaceId: 'w1', elementId: 'v1' })).toEqual({ value: { name: 'width', type: 'length', expression: '60 mm', description: '' } });
    const edit = sent.find((s) => s.name === 'partstudio.GBTUiVariableTableEditCells')!;
    expect([edit.fields.referenceId, edit.fields.edit, edit.fields.editDescription]).toEqual(['localVariableTable', null, 'Edit table: Variable Studio 1']);
    expect((edit.fields.edits as Record<string, unknown>[]).map((e) => [e.tableNodeId, e.rowId, e.columnId])).toEqual([['variableTable', 'width', 'value']]);
  });

  it('sets an expression Onshape cannot use back to what it was, and refuses it', async () => {
    const { root, expressions } = studioPage({ failsOn: '60 mm +' });
    const kit = onshapeDocument({ fail: [] }, root);
    expect(await kit.call('variableStudio.setVariable', { name: 'width', expression: '60 mm +', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({
      error: { code: 'rejected', message: 'Onshape could not use 60 mm + for #width: Error regenerating. It is 40 mm again.' },
    });
    expect(expressions.width).toBe('40 mm');
  });

  it('asks for the table afresh on every read', async () => {
    const { root, sent } = studioPage();
    const kit = onshapeDocument({ fail: [] }, root);
    await kit.call('variableStudio.variables', {});
    await kit.call('variableStudio.variables', {});
    expect(sent.map((m) => m.name)).toEqual(['ui.GBTUiVariableTableSubscriptionCall', 'ui.GBTUiVariableTableSubscriptionCall']);
  });

  it('waits for the Variable feature to build with the new expression before answering, and sets back one that fails', async () => {
    const { root, expressions } = studioPage({ failsOn: '60 mm +', featureLag: 300 });
    const kit = onshapeDocument({ fail: [] }, root);
    expect(await kit.call('variableStudio.setVariable', { name: 'width', expression: '60 mm +', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ error: { code: 'rejected' } });
    expect(expressions.width).toBe('40 mm');
  });

  it('sends no edit when another workspace or tab opened, and fails in time when Onshape never answers', async () => {
    const edits = (page: ReturnType<typeof studioPage>) => page.sent.filter((m) => m.name.endsWith('EditCells'));
    const switched = studioPage({ switchesOnRead: true });
    expect(await onshapeDocument({ fail: [] }, switched.root).call('variableStudio.setVariable', { name: 'width', expression: '88 mm', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(edits(switched)).toEqual([]);
    const other = studioPage();
    expect(await onshapeDocument({ fail: [] }, other.root).call('variableStudio.setVariable', { name: 'width', expression: '88 mm', workspaceId: 'w1', elementId: 'v0' })).toMatchObject({ error: { code: 'wrong-place', message: expect.stringContaining('Another tab') } });
    expect(other.sent).toEqual([]);
    expect(await onshapeDocument({ fail: [] }, studioPage().root).call('variableStudio.setVariable', { name: 'width', expression: '88 mm', workspaceId: 'w1' })).toMatchObject({ error: { code: 'wrong-place' } });
    vi.useFakeTimers();
    try {
      const answer = onshapeDocument({ fail: [] }, studioPage({ silent: true }).root).call('variableStudio.setVariable', { name: 'width', expression: '88 mm', workspaceId: 'w1', elementId: 'v1' });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('did not answer in time') } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for the Variable feature to build an expression the variable holds already before answering', async () => {
    const { root } = studioPage({ width: '40 mm +', builtWidth: '30 mm', failsOn: '40 mm +' });
    const page = onshapeDocument({ fail: [] }, root);
    // The feature is rebuilt with what the table shows a little after the read.
    const answer = page.call('variableStudio.setVariable', { name: 'width', expression: '40 mm +', workspaceId: 'w1', elementId: 'v1' });
    expect(await answer).toMatchObject({ error: { code: 'rejected', message: expect.stringContaining('cannot build') } });
  });

  it('fails when another workspace opens while it waits for a variable it holds already to build', async () => {
    const { root } = studioPage({ width: '40 mm', builtWidth: '30 mm', switchesOnRead: true });
    expect(await onshapeDocument({ fail: [] }, root).call('variableStudio.setVariable', { name: 'width', expression: '40 mm', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('cannot tell whether it builds') } });
  });

  it('reads only the table pushed for its own studio', async () => {
    const { root } = studioPage({ stray: true });
    expect(await onshapeDocument({ fail: [] }, root).call('variableStudio.variables', {})).toMatchObject({ value: [{ name: 'width', expression: '40 mm' }] });
  });

  it('refuses an expression the variable holds already when Onshape cannot build it', async () => {
    const { root, sent } = studioPage({ width: '40 mm +', failsOn: '40 mm +' });
    expect(await onshapeDocument({ fail: [] }, root).call('variableStudio.setVariable', { name: 'width', expression: '40 mm +', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ error: { code: 'rejected', message: expect.stringContaining('cannot build') } });
    expect(sent.filter((m) => m.name.endsWith('EditCells'))).toEqual([]);
  });

  it('adds a Variable Studio, answering once its tab shows, and refuses where it cannot', async () => {
    const add = (options = {}, args: Record<string, unknown> = { workspaceId: 'w1' }) => onshapeDocument({ fail: [] }, studioPage(options).root).call('document.addVariableStudio', args);
    expect(await add()).toEqual({ value: { elementId: 'v9', name: 'Variable Studio 2' } });
    expect(await add({}, {})).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await add({}, { workspaceId: 'w2' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await add({ canEdit: false })).toMatchObject({ error: { code: 'cannot-edit' } });
    expect(await add({ newStudio: async () => undefined })).toMatchObject({ error: { code: 'rejected' } });
    vi.useFakeTimers();
    try {
      const answer = add({ newStudio: () => new Promise(() => {}) });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('did not answer in time') } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a variable it has not, and a tab that is not a Variable Studio', async () => {
    const kit = (options = {}) => onshapeDocument({ fail: [] }, studioPage(options).root);
    expect(await kit().call('variableStudio.setVariable', { name: 'depth', expression: '1 mm', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('Its variables are width') } });
    expect(await kit({ elementType: 0 }).call('variableStudio.variables', {})).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('Variable Studio') } });
  });
  it("adds a variable as the table's own row, gives it its type and expression, and answers it", async () => {
    const { root, sent, expressions, types } = studioPage();
    const kit = onshapeDocument({ fail: [] }, root);
    expect(await kit.call('variableStudio.addVariable', { name: 'tilt', expression: '15 deg', type: 'angle', workspaceId: 'w1', elementId: 'v1' })).toEqual({ value: { name: 'tilt', type: 'angle', expression: '15 deg', description: '' } });
    const add = sent.find((s) => s.name === 'partstudio.GBTUiVariableTableAddVariables')!;
    expect([add.fields.names, add.fields.referenceId, add.fields.editDescription]).toEqual([['tilt'], 'localVariableTable', 'Create variable tilt from variable table']);
    expect(sent.filter((s) => s.name.endsWith('EditCells')).map((s) => (s.fields.edits as { columnId: string }[])[0]!.columnId)).toEqual(['variableType', 'value']);
    expect([expressions.tilt, types.tilt]).toEqual(['15 deg', 'ANGLE']);
    // A length, as the table makes one, needs no edit of its type.
    const length = studioPage();
    expect(await onshapeDocument({ fail: [] }, length.root).call('variableStudio.addVariable', { name: 'depth', expression: '12 mm', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ value: { name: 'depth', type: 'length', expression: '12 mm' } });
    expect(length.sent.filter((s) => s.name.endsWith('EditCells')).map((s) => (s.fields.edits as { columnId: string }[])[0]!.columnId)).toEqual(['value']);
  });

  it('refuses a name taken or not a name, and a type it does not know, sending nothing', async () => {
    for (const [name, type] of [['width', undefined], ['1 bad', undefined], ['#depth', undefined], ['depth', 'colour']]) {
      const { root, sent } = studioPage();
      expect(await onshapeDocument({ fail: [] }, root).call('variableStudio.addVariable', { name, expression: '1 mm', type, workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ error: { code: 'invalid-args' } });
      expect(sent.filter((s) => s.name !== 'ui.GBTUiVariableTableSubscriptionCall')).toEqual([]);
    }
  });

  it('takes out a new variable whose expression Onshape cannot build, and refuses it', async () => {
    const { root, expressions } = studioPage({ failsOn: '12 mm +' });
    expect(await onshapeDocument({ fail: [] }, root).call('variableStudio.addVariable', { name: 'depth', expression: '12 mm +', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({
      error: { code: 'rejected', message: 'Onshape could not use 12 mm + for #depth: Error regenerating. #depth was taken out again.' },
    });
    expect(Object.keys(expressions)).toEqual(['width']);
  });

  it('fails when Onshape adds no row by that name', async () => {
    vi.useFakeTimers();
    try {
      const answer = onshapeDocument({ fail: [] }, studioPage({ addsNothing: true }).root).call('variableStudio.addVariable', { name: 'depth', expression: '1 mm', workspaceId: 'w1', elementId: 'v1' });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('#depth') } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("deletes a variable by its Variable feature, as the table's Delete does, answering once its row is gone", async () => {
    const { root, sent, expressions } = studioPage();
    const kit = onshapeDocument({ fail: [] }, root);
    expect(await kit.call('variableStudio.deleteVariable', { name: 'width', workspaceId: 'w1', elementId: 'v1' })).toEqual({ value: undefined });
    const del = sent.find((s) => s.name === 'partstudio.GBTUiVariableTableDeleteVariable')!;
    expect([del.fields.variableFeatureNodeId, del.fields.referenceId, del.fields.editDescription]).toEqual(['Fwidth', 'localVariableTable', 'Delete variable width']);
    expect(expressions).toEqual({});
    expect(await kit.call('variableStudio.deleteVariable', { name: 'width', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('has no variable width') } });
  });

  it('deletes nothing in another workspace or tab, and fails when the row stays', async () => {
    const switched = studioPage({ switchesOnRead: true });
    expect(await onshapeDocument({ fail: [] }, switched.root).call('variableStudio.deleteVariable', { name: 'width', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(switched.sent.filter((s) => s.name.endsWith('DeleteVariable'))).toEqual([]);
    expect(await onshapeDocument({ fail: [] }, studioPage().root).call('variableStudio.deleteVariable', { name: 'width', workspaceId: 'w1', elementId: 'v0' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await onshapeDocument({ fail: [] }, studioPage({ canEdit: false }).root).call('variableStudio.deleteVariable', { name: 'width', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ error: { code: 'cannot-edit' } });
    vi.useFakeTimers();
    try {
      const answer = onshapeDocument({ fail: [] }, studioPage({ keepsDeleted: true }).root).call('variableStudio.deleteVariable', { name: 'width', workspaceId: 'w1', elementId: 'v1' });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('#width') } });
    } finally {
      vi.useRealTimers();
    }
  });
  it('answers a new variable only once its Variable feature is built as its type', async () => {
    const { root, builtTypes } = studioPage({ typeLag: 300 });
    expect(await onshapeDocument({ fail: [] }, root).call('variableStudio.addVariable', { name: 'tilt', expression: '15 deg', type: 'angle', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ value: { type: 'angle' } });
    expect(builtTypes.tilt).toBe('ANGLE');
  });

  it('takes out a new variable whose type or expression Onshape refuses, and a delete Onshape refuses is refused', async () => {
    for (const [refuses, type] of [['variableType', 'angle'], ['value', 'length']] as const) {
      const { root, expressions } = studioPage({ refuses });
      expect(await onshapeDocument({ fail: [] }, root).call('variableStudio.addVariable', { name: 'tilt', expression: '15 deg', type, workspaceId: 'w1', elementId: 'v1' })).toMatchObject({
        error: { code: 'rejected', message: expect.stringContaining('#tilt was taken out again') },
      });
      expect(Object.keys(expressions)).toEqual(['width']);
    }
    expect(await onshapeDocument({ fail: [] }, studioPage({ refuses: 'delete' }).root).call('variableStudio.deleteVariable', { name: 'width', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ error: { code: 'rejected', message: 'Onshape refused it: Cannot delete it.' } });
  });

  it('is in the wrong place when the tab on screen is no longer the Variable Studio asked for, of any kind', async () => {
    const { root, sent } = studioPage({ elementType: 0 });
    expect(await onshapeDocument({ fail: [] }, root).call('variableStudio.addVariable', { name: 'depth', expression: '1 mm', workspaceId: 'w1', elementId: 'v0' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(sent).toEqual([]);
  });
});
