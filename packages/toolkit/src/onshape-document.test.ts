import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pageWorld } from './onshape-base.ts';
import { documentKit } from './onshape-document.ts';

const onshapeDocument = (options: { fail: string[] }, root: unknown) => {
  const world = pageWorld(options, root);
  documentKit(world);
  return world;
};

// A stand-in for the parts of Onshape's page that the document's own settings use: its units model,
// its units message, its connection and its way to open a workspace. It tests the toolkit's own
// rules. Whether Onshape's page has these shapes is checked by the document scenario.

const workspaces = ['4775484f57937ba8942e9b6f', 'e92963ac762de8cd0e8c40cf'];

function page(options: { canEdit?: boolean; unitsShowIn?: number; landsIn?: string; noUnits?: boolean; document?: { id: string; name: string } | null; listed?: unknown } = {}) {
  const sent: Record<string, unknown>[] = [];
  const visits: string[] = [];
  const lists: string[] = [];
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
        // Onshape's own record of the open document, which it keeps from the document's load, and
        // the service its Versions and history panel lists the workspaces with, all at once.
        DocumentPropertyService: {
          getCurrentDocument: () => (options.document === undefined ? { id: 'd1', name: 'Gearbox' } : options.document),
          DocumentWorkspaceResource: {
            query: (params: { documentId: string; offset: number }) => (lists.push(params.documentId), {
              subscribe: ({ next }: { next(value: unknown): void }) =>
                next(params.documentId === 'd1' ? (options.listed ?? [{ id: workspaces[0], name: 'Main' }, { id: workspaces[1], name: 'Design' }]) : []),
            }),
          },
        },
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
  return { root, sent, visits, lists, units: () => units, open: openWorkspace };
}

// Units are asked for in the workspace open then, as the page runtime asks for them.
const call = (root: unknown, name: string, args: Record<string, unknown> = {}) => onshapeDocument({ fail: [] }, root).call(name, name === 'document.setUnits' ? { workspaceId: workspaces[0], ...args } : args);

// The page's lags and the toolkit's waits pass on a fake clock, which jumps to the next timer
// whenever nothing else is left to run.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setTimerTickMode('nextTimerAsync');
});
afterEach(() => vi.useRealTimers());

describe('document.units', () => {
  it("reads the workspace's length, angle and mass units", async () => {
    const { root } = page();
    expect(await call(root, 'document.units')).toEqual({ value: { length: 'inch', angle: 'degree', mass: 'pound' } });
  });
});

describe('document.name', () => {
  it("answers the open document's name", async () => {
    const { root } = page();
    expect(await call(root, 'document.name')).toEqual({ value: 'Gearbox' });
  });

  it('is not available while Onshape still holds the document before it', async () => {
    const { root } = page({ document: { id: 'd0', name: 'Old' } });
    expect(await call(root, 'document.name')).toEqual({ error: { code: 'not-available', message: 'Onshape has not finished opening the document. Ask again in a moment.' } });
  });

  it("is off when Onshape's record of the document cannot be found, and units still read", async () => {
    const { root } = page();
    delete (root.btTs.injector as Record<string, unknown>).DocumentPropertyService;
    const kit = onshapeDocument({ fail: [] }, root);
    expect(kit.selfTest().find((check) => check.piece === 'documentProperties')).toMatchObject({ ok: false });
    expect(await kit.call('document.name', {})).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('documentProperties') } });
    expect(await kit.call('document.units', {})).toMatchObject({ value: { length: 'inch' } });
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

describe('document.workspaces', () => {
  it('lists the workspaces by id and name, as the Versions and history panel does', async () => {
    const { root } = page();
    expect(await call(root, 'document.workspaces')).toEqual({ value: [{ id: workspaces[0], name: 'Main' }, { id: workspaces[1], name: 'Design' }] });
  });
});

describe('document.switchWorkspace', () => {
  it("opens the workspace by its id or its name with Onshape's own navigation, and answers once it shows a tab", async () => {
    const { root, visits } = page();
    expect(await call(root, 'document.switchWorkspace', { workspace: workspaces[1] })).toEqual({ value: { workspaceId: workspaces[1] } });
    expect(await call(root, 'document.switchWorkspace', { workspace: 'Main' })).toEqual({ value: { workspaceId: workspaces[0] } });
    expect(visits).toEqual([`d1/${workspaces[1]}`, `d1/${workspaces[0]}`]);
  });

  it('does nothing, and lists nothing, for the workspace already open', async () => {
    const { root, visits, lists } = page();
    expect(await call(root, 'document.switchWorkspace', { workspace: workspaces[0] })).toEqual({ value: { workspaceId: workspaces[0] } });
    expect(visits).toEqual([]);
    expect(lists).toEqual([]);
  });

  // A name of the first document, and one it does not have, are both refused for the move.
  it.each(['Design', 'Nowhere'])('opens nothing when another document opened while the workspaces were read (%s)', async (name) => {
    const { root, visits } = page();
    const models = root.btTs.ui.model.document.Model as { getOpenDocumentModel(): unknown };
    const injector = root.btTs.injector as { DocumentPropertyService: { DocumentWorkspaceResource: { query(params: unknown): unknown } } };
    const query = injector.DocumentPropertyService.DocumentWorkspaceResource.query;
    // Onshape makes a new document model for the other document while the list is on its way.
    injector.DocumentPropertyService.DocumentWorkspaceResource.query = (params) => {
      models.getOpenDocumentModel = () => ({ get: (key: string) => ({ workspaceId: 'w9', documentId: 'd2', canEdit: true })[key], getActiveElement: () => null });
      return query(params);
    };
    expect(await call(root, 'document.switchWorkspace', { workspace: name })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(visits).toEqual([]);
  });

  it('refuses a switch asked for in another document, though this one has a workspace by that name', async () => {
    const { root, visits } = page();
    expect(await call(root, 'document.switchWorkspace', { workspace: 'Design', from: 'w-of-another-document' })).toMatchObject({ error: { code: 'wrong-place' } });
    // Even when the document now open is at the workspace asked for.
    expect(await call(root, 'document.switchWorkspace', { workspace: workspaces[0], from: 'w-of-another-document' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await call(root, 'document.switchWorkspace', { workspace: 'Design', from: workspaces[0] })).toEqual({ value: { workspaceId: workspaces[1] } });
    expect(visits).toEqual([`d1/${workspaces[1]}`]);
  });

  it.each([{ items: [] }, [{ name: 'Design' }]])("is not available when Onshape's list of workspaces is not in its shape (%j)", async (listed) => {
    const { root, visits } = page({ listed });
    const off = (name: string) => ({ error: { code: 'not-available', message: `${name} is off: Onshape's list of workspaces is not in the shape cadflow expects. Onshape itself is fine.` } });
    expect(await call(root, 'document.workspaces')).toEqual(off('document.workspaces'));
    expect(await call(root, 'document.switchWorkspace', { workspace: 'Design' })).toEqual(off('document.switchWorkspace'));
    expect(visits).toEqual([]);
  });

  it('refuses a workspace the document does not have, or a name two share, before going anywhere', async () => {
    const { root, visits } = page({ listed: [{ id: workspaces[0]!, name: 'Main' }, { id: workspaces[1]!, name: 'Main' }] });
    expect(await call(root, 'document.switchWorkspace', { workspace: 7 })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await call(root, 'document.switchWorkspace', { workspace: 'aaaaaaaaaaaaaaaaaaaaaaaa' })).toEqual({
      error: { code: 'not-found', message: 'This document has no workspace named aaaaaaaaaaaaaaaaaaaaaaaa. Its workspaces are Main, Main.' },
    });
    expect(await call(root, 'document.switchWorkspace', { workspace: 'Main' })).toMatchObject({ error: { code: 'not-found', message: expect.stringContaining(`give its id, one of ${workspaces[0]}, ${workspaces[1]}`) } });
    expect(visits).toEqual([]);
  });

  it('fails, naming where it went, when Onshape opens another workspace instead', async () => {
    const { root } = page({ landsIn: workspaces[0] });
    expect(await call(root, 'document.switchWorkspace', { workspace: 'Design' })).toEqual({
      error: { code: 'failed', message: `Onshape opened the workspace Main (${workspaces[0]}), not Design.` },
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
  const numbers: Record<string, string> = { r1: 'CF-001', r2: '', r3: '', r4: '', r5: '', r6: '', r7: '' };
  const cell = (row: string) => ({ parameter: { value: numbers[row] }, clone: () => ({ parameter: { value: numbers[row] } }) });
  // A part of this workspace, the same part in a version, and standard content, whose address has a
  // segment of its own before the part.
  const href = (configuration: string) => `https://cad.onshape.com/api/metadata/d/d1/w/w1/e/p1/p/JHD?configuration=${configuration}&linkDocumentId=d1`;
  const versionHref = 'https://cad.onshape.com/api/metadata/d/d1/v/v1/e/p1/p/JHD?configuration=List_size%3DLarge&linkDocumentId=d1';
  const standardHref = 'https://cad.onshape.com/api/metadata/standardcontent/d/d9/v/v9/e/e9/c/c9/p/JHD?configuration=ZW5jb2RlZA&linkDocumentId=d1';
  // At a point in the workspace's history, and an address of a shape not seen yet.
  const historyHref = 'https://cad.onshape.com/api/metadata/d/d1/w/w1/m/m7/e/p1/p/JKD?configuration=default';
  const strangeHref = 'https://cad.onshape.com/api/metadata/elsewhere/e/p1/p/JLD';
  const microversionHref = 'https://cad.onshape.com/api/metadata/d/d1/m/m7/e/p1/p/JMD';
  const otherWorkspaceHref = 'https://cad.onshape.com/api/metadata/d/d1/w/w2/e/p1/p/JND';
  const table = () => ({
    nodeId: 'bomTable',
    tableRows: [
      { Id: 'r1', name: 'Part 1', metadataUpdateHref: href('default'), columnIdToCell: { '57f3fb8efa3416c06701d60f': cell('r1') } },
      { Id: 'r2', name: 'Part 1', metadataUpdateHref: versionHref, columnIdToCell: { '57f3fb8efa3416c06701d60f': cell('r2') } },
      { Id: 'r3', name: 'Hex socket head cap screw M5x0.80 x 12', metadataUpdateHref: standardHref, columnIdToCell: { '57f3fb8efa3416c06701d60f': cell('r3') } },
      { Id: 'r4', name: 'Part 2', metadataUpdateHref: historyHref, columnIdToCell: { '57f3fb8efa3416c06701d60f': cell('r4') } },
      { Id: 'r5', name: 'Part 3', metadataUpdateHref: strangeHref, columnIdToCell: { '57f3fb8efa3416c06701d60f': cell('r5') } },
      { Id: 'r6', name: 'Part 4', metadataUpdateHref: microversionHref, columnIdToCell: { '57f3fb8efa3416c06701d60f': cell('r6') } },
      { Id: 'r7', name: 'Part 5', metadataUpdateHref: otherWorkspaceHref, columnIdToCell: { '57f3fb8efa3416c06701d60f': cell('r7') } },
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
  const tab = (elementId: string, name: string, elementType: number) => ({ get: (key: string) => ({ elementId, name, elementType })[key] });
  const model = {
    get: (key: string) => ({ workspaceId: workspace, documentId: 'd1', canEdit: true })[key],
    getActiveElement: () => tab('a1', 'Assembly 1', options.elementType ?? 1),
    getElements: () => [tab('p1', 'Part Studio 1', 0), tab('a1', 'Assembly 1', options.elementType ?? 1)],
  };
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
  it('reads each part in each configuration with its part number and where it comes from, asking for the table each time as the pane does when it opens', async () => {
    const { root, sent } = bomPage();
    const kit = onshapeDocument({ fail: [] }, root);
    const rows = [
      { id: 'r1', name: 'Part 1', partNumber: 'CF-001', source: { documentId: 'd1', versionId: '', elementId: 'p1', tab: 'Part Studio 1', partId: 'JHD', configuration: '' } },
      // The same part in a version: its tab is named by documents.contents, not the tab bar.
      { id: 'r2', name: 'Part 1', partNumber: '', source: { documentId: 'd1', versionId: 'v1', elementId: 'p1', tab: null, partId: 'JHD', configuration: 'List_size=Large' } },
      { id: 'r3', name: 'Hex socket head cap screw M5x0.80 x 12', partNumber: '', source: { documentId: 'd9', versionId: 'v9', elementId: 'e9', tab: null, partId: 'JHD', configuration: 'ZW5jb2RlZA' } },
      { id: 'r4', name: 'Part 2', partNumber: '', source: { documentId: 'd1', versionId: '', elementId: 'p1', tab: null, partId: 'JKD', configuration: '' } },
      { id: 'r5', name: 'Part 3', partNumber: '', source: { documentId: '', versionId: '', elementId: 'p1', tab: null, partId: 'JLD', configuration: '' } },
      { id: 'r6', name: 'Part 4', partNumber: '', source: { documentId: 'd1', versionId: '', elementId: 'p1', tab: null, partId: 'JMD', configuration: '' } },
      { id: 'r7', name: 'Part 5', partNumber: '', source: { documentId: 'd1', versionId: '', elementId: 'p1', tab: null, partId: 'JND', configuration: '' } },
    ];
    expect(await kit.call('assembly.billOfMaterials', {})).toEqual({ value: rows });
    expect(await kit.call('assembly.billOfMaterials', {})).toEqual({ value: rows });
    expect(sent.map((s) => [s.name, s.fields.subscribe])).toEqual([
      ['ui.billofmaterials.GBTUiBillOfMaterialsTableSubscriptionCall', true],
      ['ui.billofmaterials.GBTUiBillOfMaterialsTableSubscriptionCall', true],
    ]);
  });

  it.each([
    ['is not there', undefined],
    ['throws', () => { throw new Error('gone'); }],
    ['holds a tab without get', () => [{}]],
  ])("still reads the sources' ids when Onshape's tab list %s", async (_, getElements) => {
    const { root } = bomPage();
    const model = root.btTs.ui.model.document.Model.getOpenDocumentModel() as { getElements?: unknown };
    if (getElements) model.getElements = getElements;
    else delete model.getElements;
    expect(await onshapeDocument({ fail: [] }, root).call('assembly.billOfMaterials', {})).toMatchObject({ value: [{ source: { elementId: 'p1', tab: null, partId: 'JHD' } }, {}, {}, {}, {}, {}, {}] });
  });

  it('reads a number the person set since, though no table was pushed for it', async () => {
    const { root, personSets } = bomPage();
    const kit = onshapeDocument({ fail: [] }, root);
    await kit.call('assembly.billOfMaterials', {});
    personSets('r1', 'CF-009');
    expect(await kit.call('assembly.billOfMaterials', {})).toMatchObject({ value: [{ id: 'r1', partNumber: 'CF-009' }, { id: 'r2' }, { id: 'r3' }, { id: 'r4' }, { id: 'r5' }, { id: 'r6' }, { id: 'r7' }] });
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
    expect(await kit().call('assembly.setPartNumber', { row: 'r9', partNumber: 'X', workspaceId: 'w1', elementId: 'a1' })).toMatchObject({ error: { code: 'not-found' } });
    expect(await kit().call('assembly.setPartNumber', { row: 'r1', partNumber: 'X', workspaceId: 'w2', elementId: 'a1' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await kit().call('assembly.setPartNumber', { row: 'r1', partNumber: 'X' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await kit().call('assembly.setPartNumber', { row: 'r1', partNumber: 'X', workspaceId: 'w1' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await kit({ elementType: 0 }).call('assembly.billOfMaterials', {})).toMatchObject({ error: { code: 'wrong-place', message: expect.stringContaining('Assembly') } });
    expect(await kit({ elementType: 0 }).call('assembly.setPartNumber', { row: 'r1', partNumber: 'X', workspaceId: 'w1', elementId: 'a1' })).toMatchObject({ error: { code: 'wrong-place' } });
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
    expect(await kit().call('variableStudio.setVariable', { name: 'depth', expression: '1 mm', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ error: { code: 'not-found', message: expect.stringContaining('Its variables are width') } });
    for (const name of ['variableStudio.variables', 'variableStudio.setVariable', 'variableStudio.addVariable', 'variableStudio.deleteVariable']) {
      const args = { name: 'width', expression: '1 mm', workspaceId: 'w1', elementId: 'v1' };
      expect(await kit({ elementType: 0 }).call(name, args)).toMatchObject({ error: { code: 'wrong-place', message: expect.stringContaining('Variable Studio') } });
      // The wrong tab comes before whether the person can edit.
      expect(await kit({ elementType: 0, canEdit: false }).call(name, args)).toMatchObject({ error: { code: 'wrong-place' } });
    }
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
    expect(await kit.call('variableStudio.deleteVariable', { name: 'width', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ error: { code: 'not-found', message: expect.stringContaining('has no variable width') } });
  });

  it('deletes nothing in another workspace or tab, and fails when the row stays', async () => {
    const switched = studioPage({ switchesOnRead: true });
    expect(await onshapeDocument({ fail: [] }, switched.root).call('variableStudio.deleteVariable', { name: 'width', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(switched.sent.filter((s) => s.name.endsWith('DeleteVariable'))).toEqual([]);
    expect(await onshapeDocument({ fail: [] }, studioPage().root).call('variableStudio.deleteVariable', { name: 'width', workspaceId: 'w1', elementId: 'v0' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await onshapeDocument({ fail: [] }, studioPage({ canEdit: false }).root).call('variableStudio.deleteVariable', { name: 'width', workspaceId: 'w1', elementId: 'v1' })).toMatchObject({ error: { code: 'cannot-edit' } });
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

// A stand-in for the services Onshape's Insert dialog finds other documents with: the document list,
// a document's versions, what a version offers to insert, and its encoding of a configuration. Their
// answers have the shapes Onshape's own services give, as the documents scenario checks.
function otherDocuments(options: { refuse?: number; never?: boolean; encodeRefuses?: number | Error; colour?: boolean; noDefault?: boolean } = {}) {
  const asked: { name: string; args: unknown[] }[] = [];
  const answer = (name: string, args: unknown[], value: unknown) => {
    asked.push({ name, args });
    return {
      subscribe({ next, error }: { next: (v: unknown) => void; error: (e: unknown) => void }) {
        if (options.never) return;
        if (options.refuse) setTimeout(() => error({ status: options.refuse, error: { message: 'Not found.' } }), 0);
        else setTimeout(() => next(value), 0);
      },
    };
  };
  class ParameterEnum {
    parameterId = '';
    enumName = '';
    value = '';
    namespace = '';
    getMessageName() {
      return 'bsedit.GBTMParameterEnum';
    }
  }
  class AddFeature {
    getMessageName() {
      return 'ui.GBTUiAddFeatureCall';
    }
  }
  const message = (name: string, fields: Record<string, unknown>) => ({ getMessageName: () => name, ...fields });
  class ParameterQuantity {
    getMessageName() {
      return 'bsedit.GBTMParameterQuantity';
    }
  }
  class ParameterBoolean {
    getMessageName() {
      return 'bsedit.GBTMParameterBoolean';
    }
  }
  class ParameterString {
    getMessageName() {
      return 'bsedit.GBTMParameterString';
    }
  }
  const element = (elementId: string, name: string) => ({ elementId, name });
  const part = (studio: string, id: string, name: string) => message('ui.document.GBTUiInsertablePart', { element: element(studio, 'Bracket'), deterministicId: id, partName: name, children: [] });
  const size = { parameterId: 'List_size', parameterName: 'Size', enumName: 'List_size_conf', defaultValue: 'Small', getMessageName: () => 'bsedit.GBTMConfigurationParameterEnum' };
  // A version's own answer lists its tabs; a Part Studio without a configuration holds its parts.
  const version = [
    message('ui.document.GBTUiInsertableAssembly', { element: element('a1', 'Frame'), children: [] }),
    message('ui.document.GBTUiInsertablePartStudio', { element: element('p1', 'Bracket'), configurationParameters: [], children: [part('p1', 'JHD', 'Plate')] }),
    message('ui.document.GBTUiInsertablePartStudio', { element: element('p2', 'Bolts'), configurationParameters: [size], children: [] }),
    message('ui.document.GBTUiInsertablePartStudio', {
      element: element('p3', 'Spring'),
      configurationParameters: [
        { parameterId: 'Length', parameterName: 'Length', rangeAndDefault: { units: 'millimeter', ...(options.noDefault ? {} : { defaultValue: 50 }) }, getMessageName: () => 'bsedit.GBTMConfigurationParameterQuantity' },
        { parameterId: 'Closed', parameterName: 'Closed', defaultValue: true, getMessageName: () => 'bsedit.GBTMConfigurationParameterBoolean' },
        ...(options.colour ? [{ parameterId: 'Tint', parameterName: 'Tint', getMessageName: () => 'bsedit.GBTMConfigurationParameterColor' }] : []),
      ],
      children: [],
    }),
    message('ui.document.GBTUiInsertableVariableStudio', { element: element('v1', 'Sizes'), children: [] }),
  ];
  const require = Object.assign((id: string) => ({ m1: { a: AddFeature, b: ParameterEnum, c: ParameterQuantity, d: ParameterBoolean, e: ParameterString } })[id]!, {
    m: { m1: new Function('return class { getMessageName(){return"ui.GBTUiAddFeatureCall"} }') },
  });
  const root = {
    webpackChunkNewton: { push: ([, , run]: [unknown, unknown, (r: typeof require) => void]) => run(require) },
    btTs: {
      injector: {
        DocumentService: {
          queryDocumentsForInsertables: (params: Record<string, unknown>) =>
            answer('queryDocumentsForInsertables', [params], {
              items: [
                { resourceType: 'document', id: 'd2', name: 'Fasteners', modifiedAt: '2026-12-01T10:00:00.000+00:00', recentVersion: { id: 'v2', name: 'Release', href: null } },
                { resourceType: 'document', id: 'd3', name: 'Sketches', modifiedAt: '2026-11-01T10:00:00.000+00:00', recentVersion: null },
              ],
            }),
          DocumentVersionResource: {
            query: (params: Record<string, unknown>) =>
              answer('DocumentVersionResource.query', [params], [
                { id: 'v1', name: 'Start', createdAt: '2026-10-01T10:00:00.000+00:00', description: '' },
                { id: 'v2', name: 'Release', createdAt: '2026-12-01T10:00:00.000+00:00', description: 'For the frame' },
              ]),
          },
        },
        DocumentInsertableService: {
          getInsertables: (...args: unknown[]) => answer('getInsertables', args, { items: [args[4] === 'p2' || args[4] === 'p3' ? args[4] : 'version'] }),
          // The configured read also answers a part of another tab, which is not the studio's.
          restResponseToWebsocketResponse: (raw: { items: string[] }) => ({
            contents: raw.items[0] === 'p2' ? [part('p2', 'JKD', 'M3 bolt'), part('p2', 'JLD', 'M3 nut'), part('p1', 'JHD', 'Plate')] : raw.items[0] === 'p3' ? [part('p3', 'JSD', 'Spring')] : version,
          }),
        },
        ConfigurationEncodingService: {
          encodeElementBTMConfiguration: (...args: unknown[]) => {
            asked.push({ name: 'encode', args });
            if (options.encodeRefuses instanceof Error) return Promise.reject(options.encodeRefuses);
            if (options.encodeRefuses) return Promise.reject({ status: options.encodeRefuses, error: { message: 'Too many requests.' } });
            return Promise.resolve((args[2] as { parameterId: string; value: unknown; expression?: string }[]).map((p) => `${p.parameterId}=${p.expression ?? String(p.value)}`).join(';'));
          },
        },
      },
    },
  };
  return { root, asked };
}

const otherCall = (root: unknown, name: string, args: Record<string, unknown> = {}) => onshapeDocument({ fail: [] }, root).call(name, args);
const d = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const v = 'bbbbbbbbbbbbbbbbbbbbbbbb';

describe('documents.find', () => {
  it('lists documents as the Insert dialog does, with the version each one offers first', async () => {
    const { root, asked } = otherDocuments();
    expect(await otherCall(root, 'documents.find')).toEqual({
      value: [
        { id: 'd2', name: 'Fasteners', modifiedAt: '2026-12-01T10:00:00.000+00:00', latestVersion: { id: 'v2', name: 'Release' } },
        { id: 'd3', name: 'Sketches', modifiedAt: '2026-11-01T10:00:00.000+00:00', latestVersion: null },
      ],
    });
    expect(asked[0]!.args[0]).toMatchObject({ offset: 0, limit: 20 });
    expect(asked[0]!.args[0]).not.toHaveProperty('q');
  });

  it('searches by the text given, and asks for no more than it may', async () => {
    const { root, asked } = otherDocuments();
    await otherCall(root, 'documents.find', { search: 'bolt', limit: 5 });
    expect(asked[0]!.args[0]).toMatchObject({ q: 'bolt', limit: 5 });
    expect(await otherCall(root, 'documents.find', { limit: 500 })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await otherCall(root, 'documents.find', { search: 3 })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(asked).toHaveLength(1);
  });
});

describe('documents.versions', () => {
  it("lists a document's versions, oldest first, as Onshape keeps them", async () => {
    const { root, asked } = otherDocuments();
    expect(await otherCall(root, 'documents.versions', { document: d })).toEqual({
      value: [
        { id: 'v1', name: 'Start', createdAt: '2026-10-01T10:00:00.000+00:00', description: '' },
        { id: 'v2', name: 'Release', createdAt: '2026-12-01T10:00:00.000+00:00', description: 'For the frame' },
      ],
    });
    expect(asked[0]!.args[0]).toEqual({ documentId: d, offset: 0 });
  });

  it('refuses what is not a document id before asking Onshape', async () => {
    const { root, asked } = otherDocuments();
    expect(await otherCall(root, 'documents.versions', { document: 'Fasteners' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(asked).toEqual([]);
  });
});

describe('documents.contents', () => {
  it("lists a version's Part Studios and Assemblies, with each Part Studio's parts", async () => {
    const { root } = otherDocuments();
    expect(await otherCall(root, 'documents.contents', { document: d, version: v })).toEqual({
      value: [
        { elementId: 'a1', name: 'Frame', type: 'assembly' },
        { elementId: 'p1', name: 'Bracket', type: 'partStudio', parts: [{ id: 'JHD', name: 'Plate' }] },
        { elementId: 'p2', name: 'Bolts', type: 'partStudio', parts: [{ id: 'JKD', name: 'M3 bolt' }, { id: 'JLD', name: 'M3 nut' }] },
        { elementId: 'p3', name: 'Spring', type: 'partStudio', parts: [{ id: 'JSD', name: 'Spring' }] },
      ],
    });
  });

  it("asks for a configured Part Studio's parts in its default configuration, as the Insert dialog does", async () => {
    const { root, asked } = otherDocuments();
    await otherCall(root, 'documents.contents', { document: d, version: v });
    expect(asked.map((a) => a.name)).toEqual(['getInsertables', 'encode', 'getInsertables', 'encode', 'getInsertables']);
    expect(asked[0]!.args.slice(0, 3)).toEqual([d, 'v', v]);
    expect(asked[1]!.args.slice(0, 2)).toEqual([d, 'p2']);
    expect(asked[2]!.args.slice(0, 6)).toEqual([d, 'v', v, expect.anything(), 'p2', 'List_size=Small']);
    // A length at its default, with its units, and a checkbox.
    expect(asked[4]!.args.slice(0, 6)).toEqual([d, 'v', v, expect.anything(), 'p3', 'Length=50 mm;Closed=true']);
  });

  it('reads nothing rather than encode a kind of input it does not know, or a number without its default', async () => {
    const { root, asked } = otherDocuments({ colour: true });
    expect(await otherCall(root, 'documents.contents', { document: d, version: v })).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('Tint in') } });
    expect(asked.filter((a) => a.name === 'encode').map((a) => a.args[1])).not.toContain('p3');
    const noDefault = otherDocuments({ noDefault: true });
    expect(await otherCall(noDefault.root, 'documents.contents', { document: d, version: v })).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('Onshape gave Length in') } });
  });

  it('refuses ids that are not ids before asking Onshape', async () => {
    const { root, asked } = otherDocuments();
    expect(await otherCall(root, 'documents.contents', { document: d })).toMatchObject({ error: { code: 'invalid-args', message: expect.stringContaining('version') } });
    expect(await otherCall(root, 'documents.contents', { document: 'x', version: v })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(asked).toEqual([]);
  });
});

describe('other documents, when Onshape refuses', () => {
  it('says the person cannot open what Onshape does not find', async () => {
    const { root } = otherDocuments({ refuse: 404 });
    expect(await otherCall(root, 'documents.versions', { document: d })).toMatchObject({ error: { code: 'not-allowed' } });
    expect(await otherCall(root, 'documents.contents', { document: d, version: v })).toMatchObject({ error: { code: 'not-allowed' } });
  });

  it('is busy, and asks once only, when Onshape says the account has made too many requests', async () => {
    const { root, asked } = otherDocuments({ refuse: 429 });
    expect(await otherCall(root, 'documents.find')).toMatchObject({ error: { code: 'busy' } });
    expect(asked).toHaveLength(1);
  });

  it('gives the same codes when Onshape refuses to encode a configuration', async () => {
    expect(await otherCall(otherDocuments({ encodeRefuses: 429 }).root, 'documents.contents', { document: d, version: v })).toMatchObject({ error: { code: 'busy' } });
    expect(await otherCall(otherDocuments({ encodeRefuses: 403 }).root, 'documents.contents', { document: d, version: v })).toMatchObject({ error: { code: 'not-allowed' } });
    expect(await otherCall(otherDocuments({ encodeRefuses: new Error('Server broke.') }).root, 'documents.contents', { document: d, version: v })).toMatchObject({
      error: { code: 'rejected', message: 'Onshape refused to read that version: Server broke.' },
    });
  });

  it('fails when Onshape never answers', async () => {
    try {
      const answer = otherCall(otherDocuments({ never: true }).root, 'documents.find');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('did not answer in time') } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("is off when Onshape's document services cannot be found, and names them", async () => {
    const kit = onshapeDocument({ fail: [] }, { btTs: { injector: {} } });
    expect(kit.selfTest().find((check) => check.piece === 'documentServices')).toMatchObject({ ok: false });
    expect(await kit.call('documents.find', {})).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('documentServices') } });
  });
});

// A document with two Feature Studios, read from a Part Studio, as Onshape's search across Feature
// Studios answers: each studio's whole text as one match, and no entry for a studio with no text.
function studiosPage(options: { answer?: (message: Record<string, unknown>) => unknown; noSearch?: boolean; addsStudio?: boolean } = {}) {
  const sent: Record<string, unknown>[] = [];
  const texts: Record<string, string> = { f1: 'FeatureScript 3132;\nimport(path : "onshape/std/common.fs", version : "3132.0");\n', f2: '' };
  class Search {
    searchString = '';
    regularExpression = false;
    caseSensitive = false;
    featureStudioNameGlobFilter = '';
    elementNameGlobFilter = '';
    getMessageName() {
      return 'ui.featurescript.GBTUiFSSearchRequest';
    }
  }
  class AddFeature {
    getMessageName() {
      return 'ui.GBTUiAddFeatureCall';
    }
  }
  const require = Object.assign((id: string) => ({ m1: options.noSearch ? { a: AddFeature } : { a: AddFeature, s: Search } })[id]!, { m: { m1: new Function('return class { getMessageName(){return"ui.GBTUiAddFeatureCall"} }') } });
  const tab = (elementId: string, elementType: number, name: string) => ({ get: (key: string) => ({ elementId, elementType, name })[key] });
  const tabs = [tab('p1', 0, 'Part Studio 1'), tab('f1', 3, 'Feature Studio 1'), tab('f2', 3, 'Shapes'), tab('a1', 1, 'Assembly 1')];
  const model = { get: (key: string) => ({ workspaceId: 'w1', documentId: 'd1', canEdit: true })[key], getActiveElement: () => tabs[0], getElements: () => tabs };
  const search = () => ({
    complete: true,
    elementIdToMatches: Object.fromEntries(
      Object.entries(texts)
        .filter(([, text]) => text)
        .map(([id, text]) => [id, [{ startIndex: 0, endIndex: text.length, matchingLines: text }]]),
    ),
  });
  const connection = {
    callAndPromise(message: Record<string, unknown> & { getMessageName(): string }) {
      sent.push({ name: message.getMessageName(), ...message });
      // The person adds a studio while Onshape searches the ones there were.
      const answer = (options.answer ?? search)(message);
      if (options.addsStudio) tabs.push(tab('f3', 3, 'Feature Studio 3'));
      return Promise.resolve(answer);
    },
  };
  const root = {
    webpackChunkNewton: { push: ([, , run]: [unknown, unknown, (r: typeof require) => void]) => run(require) },
    btTs: { ui: { model: { document: { Model: { getOpenDocumentModel: () => model } } }, controller: { documentcontroller: { Controller: { getOpenDocumentController: () => ({ connection }) } } } } },
  };
  return { root, sent, texts };
}

describe("the document's Feature Studios", () => {
  it("answers every Feature Studio's whole text from another tab, through Onshape's search across Feature Studios", async () => {
    const { root, sent, texts } = studiosPage();
    expect(await onshapeDocument({ fail: [] }, root).call('document.featureStudios', {})).toEqual({
      value: [
        { elementId: 'f1', name: 'Feature Studio 1', text: texts.f1 },
        { elementId: 'f2', name: 'Shapes', text: '' },
      ],
    });
    expect(sent).toEqual([expect.objectContaining({ name: 'ui.featurescript.GBTUiFSSearchRequest', searchString: '[\\s\\S]+', regularExpression: true, caseSensitive: true })]);
  });

  it('answers only the studios it searched, not one added while Onshape searched', async () => {
    const { root } = studiosPage({ addsStudio: true });
    const answer = (await onshapeDocument({ fail: [] }, root).call('document.featureStudios', {})) as { value: { elementId: string }[] };
    expect(answer.value.map((studio) => studio.elementId)).toEqual(['f1', 'f2']);
  });

  it('fails rather than answer part of a text, or leave a studio out', async () => {
    const part = studiosPage({ answer: () => ({ complete: true, elementIdToMatches: { f1: [{ startIndex: 0, endIndex: 900, matchingLines: 'FeatureScript 3132;' }] } }) });
    expect(await onshapeDocument({ fail: [] }, part.root).call('document.featureStudios', {})).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('Feature Studio 1') } });
    const short = studiosPage({ answer: () => ({ complete: false, elementIdToMatches: {} }) });
    expect(await onshapeDocument({ fail: [] }, short.root).call('document.featureStudios', {})).toMatchObject({ error: { code: 'failed' } });
  });

  it('fails in time when Onshape never answers, and is off when the search cannot be found', async () => {
    try {
      const answer = onshapeDocument({ fail: [] }, studiosPage({ answer: () => new Promise(() => {}) }).root).call('document.featureStudios', {});
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('did not answer in time') } });
    } finally {
      vi.useRealTimers();
    }
    // Asked before the self-test has looked, it names what it could not find.
    expect(await onshapeDocument({ fail: [] }, studiosPage({ noSearch: true }).root).call('document.featureStudios', {})).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('featureStudioSearch') } });
    const kit = onshapeDocument({ fail: [] }, studiosPage({ noSearch: true }).root);
    expect(kit.selfTest().find((check) => check.piece === 'featureStudioSearch')).toMatchObject({ ok: false });
    expect(await kit.call('document.featureStudios', {})).toMatchObject({ error: { code: 'not-available' } });
  });
});
