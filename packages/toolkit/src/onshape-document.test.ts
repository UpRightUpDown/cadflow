import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pageWorld } from './onshape-base.ts';
import { documentKit } from './onshape-document.ts';

const onshapeDocument = (root: unknown) => {
  const world = pageWorld(root);
  documentKit(world);
  return world;
};

// A stand-in for the parts of Onshape's page that the document's own settings use: its units model
// and its way to open a workspace. It tests the toolkit's own
// rules. Whether Onshape's page has these shapes is checked by the document scenario.

const workspaces = ['4775484f57937ba8942e9b6f', 'e92963ac762de8cd0e8c40cf'];
// The document's versions, and the workspace Onshape makes for a branch.
const versions = [
  { id: '5e9b1c2d3e4f5a6b7c8d9e0f', name: 'Start', createdAt: '2026-10-01T10:00:00.000+00:00' },
  { id: '6f0a1b2c3d4e5f6a7b8c9d0e', name: 'Release', createdAt: '2026-12-01T10:00:00.000+00:00' },
];
const branch = '7a8b9c0d1e2f3a4b5c6d7e8f';

function page(
  options: {
    canEdit?: boolean;
    landsIn?: string;
    noUnits?: boolean;
    unitsModule?: Record<string, unknown>;
    document?: { id: string; name: string } | null;
    listed?: unknown;
    refuses?: unknown;
    during?: (service: 'workspaces' | 'versions' | 'create') => void;
  } = {},
) {
  const visits: string[] = [];
  const lists: string[] = [];
  // What the Versions and history panel's service was asked to make and delete.
  const made: unknown[] = [];
  const deleted: unknown[] = [];
  const answer = (value: unknown) => ({
    subscribe: ({ next, error }: { next(value: unknown): void; error(e: unknown): void }) =>
      options.refuses === undefined ? next(value) : error(options.refuses),
  });
  // Onshape's units, by its number for each kind of quantity.
  const units: Record<number, string> = { 3: 'inch', 4: 'degree', 5: 'pound', 6: 'second', 17: 'squareInch', 18: 'cubicInch' };
  const settings = {
    getAsGBTModelSettings: () => ({ defaultUnits: { units: { ...units } } }),
    getLengthUnits: () => units[3],
    getAngleUnits: () => units[4],
    getMassUnits: () => units[5],
  };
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
  const exports: Record<string, Record<string, unknown>> = { m1: { a: AddFeature }, m2: options.unitsModule ?? { Z: () => settings } };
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
      },
      injector: {
        // Onshape's own record of the open document, which it keeps from the document's load, and
        // the service its Versions and history panel lists the workspaces with, all at once.
        DocumentPropertyService: {
          getCurrentDocument: () => (options.document === undefined ? { id: 'd1', name: 'Gearbox' } : options.document),
          DocumentWorkspaceResource: {
            query: (params: { documentId: string; offset: number }) => (
              lists.push(params.documentId),
              options.during?.('workspaces'),
              {
                subscribe: ({ next }: { next(value: unknown): void }) =>
                  next(
                    params.documentId === 'd1'
                      ? (options.listed ?? [
                          { id: workspaces[0], name: 'Main', canDelete: false },
                          { id: workspaces[1], name: 'Design', canDelete: true },
                        ])
                      : [],
                  ),
              }
            ),
            create: (params: unknown, body: unknown) => (
              made.push([params, body]),
              options.during?.('create'),
              answer({ id: branch, name: (body as { name: string }).name })
            ),
            delete: (params: unknown) => (deleted.push(params), answer(null)),
          },
        },
        // The service the panel lists the document's versions with.
        DocumentService: {
          queryDocumentsForInsertables: () => answer({ items: [] }),
          DocumentVersionResource: {
            query: (params: { documentId: string }) => (
              options.during?.('versions'),
              {
                subscribe: ({ next }: { next(value: unknown): void }) => next(params.documentId === 'd1' ? versions : []),
              }
            ),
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
  return { root, visits, lists, made, deleted, open: openWorkspace };
}

// A delete keeps what other tabs have open, as the page runtime gives them.
const given: Record<string, Record<string, unknown>> = { 'document.deleteWorkspace': { keep: async () => [] }, 'document.deletable': { keep: async () => [] } };
const call = (root: unknown, name: string, args: Record<string, unknown> = {}) => onshapeDocument(root).call(name, { ...given[name], ...args });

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

  it("is off when the units model's module exports more than its getter, and calls none of them", async () => {
    const called: string[] = [];
    const { root } = page({ unitsModule: { Z: () => called.push('Z'), Y: () => called.push('Y') } });
    expect(await call(root, 'document.units')).toMatchObject({ error: { code: 'not-available' } });
    expect(called).toEqual([]);
  });

  it('is off when the units model cannot be found, and reading still names it', async () => {
    const { root } = page({ noUnits: true });
    const kit = onshapeDocument(root);
    expect(kit.selfTest().find((check) => check.piece === 'units')).toMatchObject({ ok: false });
    expect(await kit.call('document.units', {})).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('units') } });
  });
});

describe('document.name', () => {
  it("answers the open document's name", async () => {
    const { root } = page();
    expect(await call(root, 'document.name')).toEqual({ value: 'Gearbox' });
  });

  it('is not available while Onshape still holds the document before it', async () => {
    const { root } = page({ document: { id: 'd0', name: 'Old' } });
    expect(await call(root, 'document.name')).toEqual({
      error: { code: 'not-available', message: 'Onshape has not finished opening the document. Ask again in a moment.' },
    });
  });

  it("is off when Onshape's record of the document cannot be found, and units still read", async () => {
    const { root } = page();
    delete (root.btTs.injector as Record<string, unknown>).DocumentPropertyService;
    const kit = onshapeDocument(root);
    expect(kit.selfTest().find((check) => check.piece === 'documentProperties')).toMatchObject({ ok: false });
    expect(await kit.call('document.name', {})).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('documentProperties') } });
    expect(await kit.call('document.units', {})).toMatchObject({ value: { length: 'inch' } });
  });
});

describe('document.workspaces', () => {
  it('lists the workspaces by id and name, as the Versions and history panel does', async () => {
    const { root } = page();
    expect(await call(root, 'document.workspaces')).toEqual({
      value: [
        { id: workspaces[0], name: 'Main' },
        { id: workspaces[1], name: 'Design' },
      ],
    });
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
      models.getOpenDocumentModel = () => ({
        get: (key: string) => ({ workspaceId: 'w9', documentId: 'd2', canEdit: true })[key],
        getActiveElement: () => null,
      });
      return query(params);
    };
    expect(await call(root, 'document.switchWorkspace', { workspace: name })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(visits).toEqual([]);
  });

  it('refuses a switch asked for in another document, though this one has a workspace by that name', async () => {
    const { root, visits } = page();
    expect(await call(root, 'document.switchWorkspace', { workspace: 'Design', from: 'w-of-another-document' })).toMatchObject({
      error: { code: 'wrong-place' },
    });
    // Even when the document now open is at the workspace asked for.
    expect(await call(root, 'document.switchWorkspace', { workspace: workspaces[0], from: 'w-of-another-document' })).toMatchObject({
      error: { code: 'wrong-place' },
    });
    expect(await call(root, 'document.switchWorkspace', { workspace: 'Design', from: workspaces[0] })).toEqual({ value: { workspaceId: workspaces[1] } });
    expect(visits).toEqual([`d1/${workspaces[1]}`]);
  });

  it.each([{ items: [] }, [{ name: 'Design' }]])("is not available when Onshape's list of workspaces is not in its shape (%j)", async (listed) => {
    const { root, visits } = page({ listed });
    const off = (name: string) => ({
      error: { code: 'not-available', message: `${name} is off: Onshape's list of workspaces is not in the shape cadflow expects. Onshape itself is fine.` },
    });
    expect(await call(root, 'document.workspaces')).toEqual(off('document.workspaces'));
    expect(await call(root, 'document.switchWorkspace', { workspace: 'Design' })).toEqual(off('document.switchWorkspace'));
    expect(visits).toEqual([]);
  });

  it('refuses a workspace the document does not have, or a name two share, before going anywhere', async () => {
    const { root, visits } = page({
      listed: [
        { id: workspaces[0]!, name: 'Main' },
        { id: workspaces[1]!, name: 'Main' },
      ],
    });
    expect(await call(root, 'document.switchWorkspace', { workspace: 7 })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await call(root, 'document.switchWorkspace', { workspace: 'aaaaaaaaaaaaaaaaaaaaaaaa' })).toEqual({
      error: { code: 'not-found', message: 'This document has no workspace named aaaaaaaaaaaaaaaaaaaaaaaa. Its workspaces are Main, Main.' },
    });
    expect(await call(root, 'document.switchWorkspace', { workspace: 'Main' })).toMatchObject({
      error: { code: 'not-found', message: expect.stringContaining(`give its id, one of ${workspaces[0]}, ${workspaces[1]}`) },
    });
    expect(visits).toEqual([]);
  });

  it('fails, naming where it went, when Onshape opens another workspace instead', async () => {
    const { root } = page({ landsIn: workspaces[0] });
    expect(await call(root, 'document.switchWorkspace', { workspace: 'Design' })).toEqual({
      error: { code: 'failed', message: `Onshape opened the workspace Main (${workspaces[0]}), not Design.` },
    });
  });
});

describe('document.branch', () => {
  it("makes a workspace from a version, by its name or id, with the Versions and history panel's service, and opens it", async () => {
    const { root, made, visits } = page();
    expect(await call(root, 'document.branch', { version: 'Release', name: 'Try a lid' })).toEqual({ value: { workspaceId: branch } });
    expect(await call(root, 'document.branch', { version: versions[0]!.id, name: 'Try a base' })).toEqual({ value: { workspaceId: branch } });
    expect(made).toEqual([
      [{}, { documentId: 'd1', versionId: versions[1]!.id, name: 'Try a lid', description: '' }],
      [{}, { documentId: 'd1', versionId: versions[0]!.id, name: 'Try a base', description: '' }],
    ]);
    expect(visits).toEqual([`d1/${branch}`, `d1/${branch}`]);
  });

  it('makes nothing for a version the document does not have, or without a name', async () => {
    const { root, made } = page();
    expect(await call(root, 'document.branch', { version: 'Final', name: 'Try' })).toEqual({
      error: { code: 'not-found', message: 'This document has no version named Final. Its versions are Start, Release.' },
    });
    expect(await call(root, 'document.branch', { version: 'Start', name: ' ' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await call(root, 'document.branch', { version: 3, name: 'Try' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(made).toEqual([]);
  });

  it('makes nothing when the person can only view the document, or another document opened after it was asked for', async () => {
    const viewer = page({ canEdit: false });
    expect(await call(viewer.root, 'document.branch', { version: 'Start', name: 'Try' })).toMatchObject({ error: { code: 'cannot-edit' } });
    const moved = page();
    expect(await call(moved.root, 'document.branch', { version: 'Start', name: 'Try', from: 'w-of-another-document' })).toMatchObject({
      error: { code: 'wrong-place' },
    });
    expect([...viewer.made, ...moved.made]).toEqual([]);
  });

  it("gives Onshape's refusal, and opens nothing", async () => {
    const { root, visits } = page({ refuses: { status: 400, error: { message: 'Name is too long.' } } });
    expect(await call(root, 'document.branch', { version: 'Start', name: 'Try' })).toEqual({
      error: { code: 'rejected', message: 'Onshape refused to make the branch: Name is too long.' },
    });
    expect(visits).toEqual([]);
  });

  it('makes nothing when another workspace opened after it was asked for, or opens while the versions are read', async () => {
    const before = page();
    before.open(workspaces[1]!);
    expect(await call(before.root, 'document.branch', { version: 'Start', name: 'Try', from: workspaces[0] })).toMatchObject({
      error: { code: 'wrong-place' },
    });
    const moved = page({ during: (service) => service === 'versions' && moved.open(workspaces[1]!) });
    expect(await call(moved.root, 'document.branch', { version: 'Start', name: 'Try' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect([...before.made, ...moved.made]).toEqual([]);
  });

  it('names the branch it made when it cannot open it', async () => {
    const moved = page({ during: (service) => service === 'create' && moved.open(workspaces[1]!) });
    expect(await call(moved.root, 'document.branch', { version: 'Start', name: 'Try' })).toEqual({
      error: {
        code: 'wrong-place',
        message: `Another workspace opened in this tab while Onshape made the branch, so cadflow did not open it. The branch Try (${branch}) was made.`,
      },
    });
    expect(moved.visits).toEqual([]);
    const between = page({ during: (service) => service === 'create' && between.open(null) });
    expect(await call(between.root, 'document.branch', { version: 'Start', name: 'Try' })).toMatchObject({
      error: { code: 'wrong-place', message: expect.stringContaining(`The branch Try (${branch}) was made.`) },
    });
    const elsewhere = page({ landsIn: workspaces[1] });
    expect(await call(elsewhere.root, 'document.branch', { version: 'Start', name: 'Try' })).toEqual({
      error: { code: 'failed', message: `Onshape opened the workspace Design (${workspaces[1]}), not Try. The branch Try (${branch}) was made.` },
    });
  });
});

describe('document.deleteWorkspace', () => {
  it("deletes another workspace, by its name or id, with the Versions and history panel's service", async () => {
    const { root, deleted, visits } = page();
    expect(await call(root, 'document.deleteWorkspace', { workspace: 'Design', workspaceId: workspaces[0] })).toEqual({ value: undefined });
    expect(await call(root, 'document.deleteWorkspace', { workspace: workspaces[1], workspaceId: workspaces[0] })).toEqual({ value: undefined });
    expect(deleted).toEqual([
      { documentId: 'd1', workspaceId: workspaces[1] },
      { documentId: 'd1', workspaceId: workspaces[1] },
    ]);
    expect(visits).toEqual([]);
  });

  it('deletes nothing it cannot name, or the workspace open in the tab', async () => {
    const { root, deleted } = page();
    expect(await call(root, 'document.deleteWorkspace', { workspace: 'Nowhere', workspaceId: workspaces[0] })).toMatchObject({ error: { code: 'not-found' } });
    expect(await call(root, 'document.deleteWorkspace', { workspace: 'Main', workspaceId: workspaces[0] })).toEqual({
      error: { code: 'wrong-place', message: 'Main is the workspace open in this tab: open another before you delete it.' },
    });
    expect(await call(root, 'document.deleteWorkspace', { workspace: '', workspaceId: workspaces[0] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(deleted).toEqual([]);
  });

  it('deletes nothing when another workspace opened after it was asked for, or the person can only view the document', async () => {
    const moved = page();
    moved.open(workspaces[1]!);
    expect(await call(moved.root, 'document.deleteWorkspace', { workspace: 'Main', workspaceId: workspaces[0] })).toMatchObject({
      error: { code: 'wrong-place' },
    });
    const viewer = page({ canEdit: false });
    expect(await call(viewer.root, 'document.deleteWorkspace', { workspace: 'Design', workspaceId: workspaces[0] })).toMatchObject({
      error: { code: 'cannot-edit' },
    });
    expect([...moved.deleted, ...viewer.deleted]).toEqual([]);
  });

  it('deletes nothing when another workspace opens while the workspaces are listed', async () => {
    const moved = page({ during: (service) => service === 'workspaces' && moved.open(workspaces[1]!) });
    expect(await call(moved.root, 'document.deleteWorkspace', { workspace: 'Design', workspaceId: workspaces[0] })).toMatchObject({
      error: { code: 'wrong-place' },
    });
    expect(moved.deleted).toEqual([]);
  });

  it('never deletes Main, or a workspace open in another cadflow tab, and says so before anything is asked', async () => {
    const third = '0123456789abcdef01234567';
    const listed = [
      { id: workspaces[0], name: 'Main', canDelete: false },
      { id: workspaces[1], name: 'Design', canDelete: true },
      { id: third, name: 'Try', canDelete: true },
    ];
    const away = page({ listed });
    away.open(workspaces[1]!);
    expect(await call(away.root, 'document.deleteWorkspace', { workspace: 'Main', workspaceId: workspaces[1] })).toEqual({
      error: { code: 'not-allowed', message: 'Onshape does not let you delete Main. It never lets Main be deleted.' },
    });
    expect(await call(away.root, 'document.deleteWorkspace', { workspace: 'Try', workspaceId: workspaces[1], keep: async () => [third] })).toEqual({
      error: { code: 'wrong-place', message: 'Try is open in another cadflow tab: close it there before you delete it.' },
    });
    // The page runtime asks the same before it asks the person, and deletes nothing by asking.
    expect(await call(away.root, 'document.deletable', { workspace: 'Main', workspaceId: workspaces[1] })).toMatchObject({ error: { code: 'not-allowed' } });
    expect(await call(away.root, 'document.deletable', { workspace: 'Try', workspaceId: workspaces[1], keep: async () => [third] })).toMatchObject({
      error: { code: 'wrong-place' },
    });
    expect(await call(away.root, 'document.deletable', { workspace: 'Try', workspaceId: workspaces[1] })).toEqual({ value: { id: third, name: 'Try' } });
    expect(away.deleted).toEqual([]);
    expect(await call(away.root, 'document.deleteWorkspace', { workspace: 'Try', workspaceId: workspaces[1], keep: async () => [workspaces[0]] })).toEqual({
      value: undefined,
    });
    expect(away.deleted).toEqual([{ documentId: 'd1', workspaceId: third }]);
  });

  it('deletes nothing Onshape does not mark as deletable, or when it cannot tell what the other tabs keep', async () => {
    const unnamed = page({
      listed: [
        { id: workspaces[0], name: 'Main', canDelete: false },
        { id: workspaces[1], name: 'Design' },
      ],
    });
    expect(await call(unnamed.root, 'document.deleteWorkspace', { workspace: 'Design', workspaceId: workspaces[0] })).toMatchObject({
      error: { code: 'not-available' },
    });
    const kept = page({
      listed: [
        { id: workspaces[0], name: 'Main', canDelete: false },
        { id: workspaces[1], name: 'Design', canDelete: false },
      ],
    });
    expect(await call(kept.root, 'document.deleteWorkspace', { workspace: 'Design', workspaceId: workspaces[0] })).toMatchObject({
      error: { code: 'not-allowed' },
    });
    const unkept = page();
    expect(await call(unkept.root, 'document.deleteWorkspace', { workspace: 'Design', workspaceId: workspaces[0], keep: undefined })).toMatchObject({
      error: { code: 'not-available' },
    });
    expect(await call(unkept.root, 'document.deleteWorkspace', { workspace: 'Design', workspaceId: workspaces[0], keep: async () => null })).toMatchObject({
      error: { code: 'not-available' },
    });
    expect([...unnamed.deleted, ...kept.deleted, ...unkept.deleted]).toEqual([]);
  });

  it("gives Onshape's refusal", async () => {
    const { root } = page({ refuses: { status: 403 } });
    expect(await call(root, 'document.deleteWorkspace', { workspace: workspaces[1], workspaceId: workspaces[0] })).toMatchObject({
      error: { code: 'not-allowed' },
    });
  });
});

// An Assembly's Bill of Materials, as its pane gets it: a subscription the server answers by pushing
// the table.
function bomPage(options: { elementType?: number; silent?: boolean } = {}) {
  let workspace = 'w1';
  const sent: { name: string; fields: Record<string, unknown> }[] = [];
  const message = (name: string) =>
    class {
      [key: string]: unknown;
      getMessageName() {
        return name;
      }
    };
  const [Subscribe, Data, AddFeature] = [
    'ui.billofmaterials.GBTUiBillOfMaterialsTableSubscriptionCall',
    'ui.billofmaterials.GBTUiBillOfMaterialsTableData',
    'ui.GBTUiAddFeatureCall',
  ].map(message);
  const numbers: Record<string, string> = { r1: 'CF-001', r2: '', r3: '', r4: '', r5: '', r6: '' };
  const cell = (row: string) => ({ parameter: { value: numbers[row] } });
  // Each row's item as Onshape's pane reads it: a tab of this workspace names no document or
  // version; one of a version, of another document or of standard content names both.
  const item = (partId: string, apiConfiguration: string, elementId: string, documentId = '', versionId = '', itemDefinitionId = '') => ({
    partId,
    apiConfiguration,
    itemDefinitionId,
    sourceElement: { fullElementId: { elementId }, getSourceDocumentId: () => documentId, getDocumentVersionId: () => versionId },
  });
  const rows: { Id: string; name: string; uniqueItemId?: unknown }[] = [
    { Id: 'r1', name: 'Part 1', uniqueItemId: item('JHD', 'default', 'p1') },
    { Id: 'r2', name: 'Part 1', uniqueItemId: item('JHD', 'List_size=Large', 'p1', 'd1', 'v1') },
    { Id: 'r3', name: 'Hex socket head cap screw M5x0.80 x 12', uniqueItemId: item('JHD', 'ZW5jb2RlZA', 'e9', 'd9', 'v9') },
    { Id: 'r4', name: 'Bracket', uniqueItemId: item('JKD', 'default', 'e5', 'd5', 'v5') },
    // An Onshape item, defined by the item list: its source is Onshape's empty one.
    { Id: 'r5', name: 'Glue', uniqueItemId: item('', '', '', '', '', 'i1') },
    // A tab of this workspace whose reference names its document, as the tree would name it.
    { Id: 'r6', name: 'Part 1', uniqueItemId: item('JHD', 'default', 'p1', 'd1') },
  ];
  const table = () => ({ nodeId: 'bomTable', tableRows: rows.map((row) => ({ ...row, columnIdToCell: { '57f3fb8efa3416c06701d60f': cell(row.Id) } })) });
  // Each workspace the tab opens has its own connection, with its own listeners.
  const connect = () => {
    const listeners: ((m: unknown) => void)[] = [];
    const push = (elementId = 'a1') =>
      setTimeout(() => listeners.forEach((fn) => fn(Object.assign(new Data!(), { elementId, billOfMaterialsTable: table() }))), 10);
    const connection = {
      push,
      quiet: false,
      getObservableForMessageType: (type: unknown) => ({ subscribe: (fn: (m: unknown) => void) => (type === Data ? listeners.push(fn) : 0) }),
      callAndPromise: async (m: Record<string, unknown> & { getMessageName(): string }) => {
        sent.push({ name: m.getMessageName(), fields: { ...m } });
        // An Onshape that never answers.
        if (options.silent) return new Promise(() => {});
        if (m instanceof Subscribe! && !connection.quiet) push();
        return {};
      },
    };
    return connection;
  };
  let elementConnection = connect();
  const exports = { a: AddFeature, b: Subscribe, c: Data };
  const require = Object.assign(() => exports, { m: { m1: new Function('return class { getMessageName(){return"ui.GBTUiAddFeatureCall"} }') } });
  const tab = (elementId: string, name: string, elementType: number) => ({ get: (key: string) => ({ elementId, name, elementType })[key] });
  const model = {
    get: (key: string) => ({ workspaceId: workspace, documentId: 'd1', canEdit: true })[key],
    getActiveElement: () => tab('a1', 'Assembly 1', options.elementType ?? 1),
    getElements: () => [tab('p1', 'Part Studio 1', 0), tab('a1', 'Assembly 1', options.elementType ?? 1)],
  };
  const root = {
    webpackChunkNewton: { push: ([, , run]: [unknown, unknown, (r: typeof require) => void]) => run(require) },
    btTs: {
      ui: {
        model: { document: { Model: { getOpenDocumentModel: () => model } } },
        controller: { documentcontroller: { Controller: { getOpenDocumentController: () => ({ connection: { send() {} }, elementConnection }) } } },
      },
    },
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
  return { root, sent, personSets, reopen, rows };
}

describe("an Assembly's Bill of Materials", () => {
  it('reads each part in each configuration with its part number and where it comes from, asking for the table each time as the pane does when it opens', async () => {
    const { root, sent } = bomPage();
    const kit = onshapeDocument(root);
    const rows = [
      {
        id: 'r1',
        name: 'Part 1',
        partNumber: 'CF-001',
        source: { documentId: 'd1', versionId: '', elementId: 'p1', tab: 'Part Studio 1', partId: 'JHD', configuration: '' },
      },
      // The same part in a version: its tab is named by documents.contents, not the tab bar.
      {
        id: 'r2',
        name: 'Part 1',
        partNumber: '',
        source: { documentId: 'd1', versionId: 'v1', elementId: 'p1', tab: null, partId: 'JHD', configuration: 'List_size=Large' },
      },
      {
        id: 'r3',
        name: 'Hex socket head cap screw M5x0.80 x 12',
        partNumber: '',
        source: { documentId: 'd9', versionId: 'v9', elementId: 'e9', tab: null, partId: 'JHD', configuration: 'ZW5jb2RlZA' },
      },
      {
        id: 'r4',
        name: 'Bracket',
        partNumber: '',
        source: { documentId: 'd5', versionId: 'v5', elementId: 'e5', tab: null, partId: 'JKD', configuration: '' },
      },
      { id: 'r5', name: 'Glue', partNumber: '', source: { documentId: '', versionId: '', elementId: '', tab: null, partId: '', configuration: '' } },
      {
        id: 'r6',
        name: 'Part 1',
        partNumber: '',
        source: { documentId: 'd1', versionId: '', elementId: 'p1', tab: 'Part Studio 1', partId: 'JHD', configuration: '' },
      },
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
    [
      'throws',
      () => {
        throw new Error('gone');
      },
    ],
    ['holds a tab without get', () => [{}]],
  ])("still reads the sources' ids when Onshape's tab list %s", async (_, getElements) => {
    const { root } = bomPage();
    const model = root.btTs.ui.model.document.Model.getOpenDocumentModel() as { getElements?: unknown };
    if (getElements) model.getElements = getElements;
    else delete model.getElements;
    expect(await onshapeDocument(root).call('assembly.billOfMaterials', {})).toMatchObject({
      value: [{ source: { documentId: 'd1', elementId: 'p1', tab: null, partId: 'JHD' } }, {}, {}, {}, {}, {}],
    });
  });

  it.each([
    ['has no source methods', { partId: 'JHD', apiConfiguration: 'default', sourceElement: { fullElementId: { elementId: 'p1' } } }],
    [
      'has no configuration',
      { partId: 'JHD', sourceElement: { fullElementId: { elementId: 'p1' }, getSourceDocumentId: (): unknown => '', getDocumentVersionId: (): unknown => '' } },
    ],
    [
      'names no tab, and is no item',
      {
        partId: 'JHD',
        apiConfiguration: 'default',
        sourceElement: { fullElementId: { elementId: '' }, getSourceDocumentId: (): unknown => '', getDocumentVersionId: (): unknown => '' },
      },
    ],
    [
      'answers a document that is not text',
      {
        partId: 'JHD',
        apiConfiguration: 'default',
        sourceElement: { fullElementId: { elementId: 'p1' }, getSourceDocumentId: (): unknown => undefined, getDocumentVersionId: (): unknown => '' },
      },
    ],
  ])("is not-available when a row's item %s, as Onshape's pane reads it", async (_, uniqueItemId) => {
    const page = bomPage();
    page.rows[1]!.uniqueItemId = uniqueItemId;
    expect(await onshapeDocument(page.root).call('assembly.billOfMaterials', {})).toMatchObject({ error: { code: 'not-available' } });
  });

  it('reads a number the person set since, though no table was pushed for it', async () => {
    const { root, personSets } = bomPage();
    const kit = onshapeDocument(root);
    await kit.call('assembly.billOfMaterials', {});
    personSets('r1', 'CF-009');
    expect(await kit.call('assembly.billOfMaterials', {})).toMatchObject({
      value: [{ id: 'r1', partNumber: 'CF-009' }, { id: 'r2' }, { id: 'r3' }, { id: 'r4' }, { id: 'r5' }, { id: 'r6' }],
    });
  });

  it('reads only a table the open workspace pushed, not a late one from the workspace before', async () => {
    try {
      const { root, reopen } = bomPage();
      const kit = onshapeDocument(root);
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

  it('takes no table pushed for another Assembly on the same connection', async () => {
    try {
      const { root, reopen } = bomPage();
      const { now } = reopen();
      now.quiet = true;
      const read = onshapeDocument(root).call('assembly.billOfMaterials', {});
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
      const answer = onshapeDocument(bomPage({ silent: true }).root).call('assembly.billOfMaterials', {});
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('did not answer in time') } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a tab that is not an Assembly', async () => {
    expect(await onshapeDocument(bomPage({ elementType: 0 }).root).call('assembly.billOfMaterials', {})).toMatchObject({
      error: { code: 'wrong-place', message: expect.stringContaining('Assembly') },
    });
  });
});

// A Variable Studio's table of variables, as its table gets it: a subscription the server answers by
// pushing the tables, and an edit of a cell, which the server applies and pushes the tables again for.
function studioPage(options: { elementType?: number; stray?: boolean; canEdit?: boolean; newStudio?: () => Promise<unknown> } = {}) {
  const sent: { name: string; fields: Record<string, unknown> }[] = [];
  const message = (name: string) =>
    class {
      [key: string]: unknown;
      getMessageName() {
        return name;
      }
    };
  const [Subscribe, Data, AddFeature] = ['ui.GBTUiVariableTableSubscriptionCall', 'ui.GBTUiVariableTableData', 'ui.GBTUiAddFeatureCall'].map(message);
  const cell = (text: string) => ({ parameter: { expression: text } });
  const typeCell = (type: string) => ({ parameter: { value: type } });
  const local = () => ({
    tableId: 'localVariableTable',
    nodeId: 'variableTable',
    tableRows: [{ Id: 'width', columnIdToCell: { value: cell('40 mm'), variableType: typeCell('LENGTH') } }],
  });
  const listeners: ((m: unknown) => void)[] = [];
  const push = () => {
    // Another studio's table, and one naming no tab, arrive first when asked.
    if (options.stray)
      for (const elementId of ['v2', undefined])
        setTimeout(() => listeners.forEach((fn) => fn(Object.assign(new Data!(), { elementId, tables: [{ ...local(), tableRows: [] }] }))), 2);
    setTimeout(() => listeners.forEach((fn) => fn(Object.assign(new Data!(), { elementId: 'v1', tables: [local()] }))), options.stray ? 300 : 10);
  };
  const elementConnection = {
    getObservableForMessageType: (type: unknown) => ({ subscribe: (fn: (m: unknown) => void) => (type === Data ? listeners.push(fn) : 0) }),
    callAndPromise: async (m: Record<string, unknown> & { getMessageName(): string }) => {
      sent.push({ name: m.getMessageName(), fields: { ...m } });
      if (m instanceof Subscribe!) push();
      return {};
    },
  };
  const exports = { a: AddFeature, b: Subscribe, c: Data };
  const require = Object.assign(() => exports, { m: { m1: new Function('return class { getMessageName(){return"ui.GBTUiAddFeatureCall"} }') } });
  const tab = { get: (key: string) => ({ elementId: 'v1', elementType: options.elementType ?? 8, name: 'Variable Studio 1' })[key] };
  const made = { get: (key: string) => ({ elementId: 'v9', elementType: 8, name: 'Variable Studio 2' })[key] };
  let madeOne = false;
  const model = {
    get: (key: string) => ({ workspaceId: 'w1', documentId: 'd1', canEdit: options.canEdit ?? true })[key],
    getActiveElement: () => tab,
    getElements: () => (madeOne ? [tab, made] : [tab]),
  };
  // Onshape's own new Variable Studio, as its variable table makes one.
  const insertNewVariableStudio = options.newStudio ?? (async () => ((madeOne = true), 'v9'));
  const root = {
    webpackChunkNewton: { push: ([, , run]: [unknown, unknown, (r: typeof require) => void]) => run(require) },
    btTs: {
      ui: {
        model: { document: { Model: { getOpenDocumentModel: () => model } } },
        controller: { documentcontroller: { Controller: { getOpenDocumentController: () => ({ elementConnection, insertNewVariableStudio }) } } },
      },
    },
  };
  return { root, sent };
}

// Its variables are changed by variableStudio.change, a step, in onshape-changes.ts.
describe("a Variable Studio's variables", () => {
  it('reads its variables from its own table, asked for afresh on every read', async () => {
    const { root, sent } = studioPage();
    const kit = onshapeDocument(root);
    expect(await kit.call('variableStudio.variables', {})).toEqual({ value: [{ name: 'width', type: 'length', expression: '40 mm', description: '' }] });
    await kit.call('variableStudio.variables', {});
    expect(sent.map((m) => m.name)).toEqual(['ui.GBTUiVariableTableSubscriptionCall', 'ui.GBTUiVariableTableSubscriptionCall']);
  });

  it('reads only the table pushed for its own studio', async () => {
    const { root } = studioPage({ stray: true });
    expect(await onshapeDocument(root).call('variableStudio.variables', {})).toMatchObject({ value: [{ name: 'width', expression: '40 mm' }] });
  });

  it('refuses a tab that is not a Variable Studio', async () => {
    expect(await onshapeDocument(studioPage({ elementType: 0 }).root).call('variableStudio.variables', {})).toMatchObject({
      error: { code: 'wrong-place', message: expect.stringContaining('Variable Studio') },
    });
  });

  it('adds a Variable Studio, answering once its tab shows, and refuses where it cannot', async () => {
    const add = (options = {}, args: Record<string, unknown> = { workspaceId: 'w1' }) =>
      onshapeDocument(studioPage(options).root).call('document.addVariableStudio', args);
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
});

// A stand-in for the services Onshape's Insert dialog finds other documents with: the document list,
// a document's versions, what a version offers to insert, and its encoding of a configuration. Their
// answers have the shapes Onshape's own services give, as the documents scenario checks.
function otherDocuments(
  options: { refuse?: number; retryAfter?: string; never?: boolean; encodeRefuses?: number | Error; color?: boolean; noDefault?: boolean } = {},
) {
  const asked: { name: string; args: unknown[] }[] = [];
  const answer = (name: string, args: unknown[], value: unknown) => {
    asked.push({ name, args });
    return {
      subscribe({ next, error }: { next: (v: unknown) => void; error: (e: unknown) => void }) {
        if (options.never) return;
        if (options.refuse)
          setTimeout(
            () =>
              error({
                status: options.refuse,
                error: { message: 'Not found.' },
                headers: { get: (name: string) => (name === 'Retry-After' ? (options.retryAfter ?? null) : null) },
              }),
            0,
          );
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
  const part = (studio: string, id: string, name: string) =>
    message('ui.document.GBTUiInsertablePart', { element: element(studio, 'Bracket'), deterministicId: id, partName: name, children: [] });
  const size = {
    parameterId: 'List_size',
    parameterName: 'Size',
    enumName: 'List_size_conf',
    defaultValue: 'Small',
    getMessageName: () => 'bsedit.GBTMConfigurationParameterEnum',
  };
  // A version's own answer lists its tabs; a Part Studio without a configuration holds its parts.
  const version = [
    message('ui.document.GBTUiInsertableAssembly', { element: element('a1', 'Frame'), children: [] }),
    message('ui.document.GBTUiInsertablePartStudio', {
      element: element('p1', 'Bracket'),
      configurationParameters: [],
      children: [part('p1', 'JHD', 'Plate')],
    }),
    message('ui.document.GBTUiInsertablePartStudio', { element: element('p2', 'Bolts'), configurationParameters: [size], children: [] }),
    message('ui.document.GBTUiInsertablePartStudio', {
      element: element('p3', 'Spring'),
      configurationParameters: [
        {
          parameterId: 'Length',
          parameterName: 'Length',
          rangeAndDefault: { units: 'millimeter', ...(options.noDefault ? {} : { defaultValue: 50 }) },
          getMessageName: () => 'bsedit.GBTMConfigurationParameterQuantity',
        },
        { parameterId: 'Closed', parameterName: 'Closed', defaultValue: true, getMessageName: () => 'bsedit.GBTMConfigurationParameterBoolean' },
        ...(options.color ? [{ parameterId: 'Tint', parameterName: 'Tint', getMessageName: () => 'bsedit.GBTMConfigurationParameterColor' }] : []),
      ],
      children: [],
    }),
    message('ui.document.GBTUiInsertableVariableStudio', { element: element('v1', 'Sizes'), children: [] }),
  ];
  const require = Object.assign(
    (id: string) => ({ m1: { a: AddFeature, b: ParameterEnum, c: ParameterQuantity, d: ParameterBoolean, e: ParameterString } })[id]!,
    {
      m: { m1: new Function('return class { getMessageName(){return"ui.GBTUiAddFeatureCall"} }') },
    },
  );
  const root = {
    webpackChunkNewton: { push: ([, , run]: [unknown, unknown, (r: typeof require) => void]) => run(require) },
    btTs: {
      injector: {
        DocumentService: {
          queryDocumentsForInsertables: (params: Record<string, unknown>) =>
            answer('queryDocumentsForInsertables', [params], {
              items: [
                {
                  resourceType: 'document',
                  id: 'd2',
                  name: 'Fasteners',
                  modifiedAt: '2026-12-01T10:00:00.000+00:00',
                  recentVersion: { id: 'v2', name: 'Release', href: null },
                },
                { resourceType: 'document', id: 'd3', name: 'Sketches', modifiedAt: '2026-11-01T10:00:00.000+00:00', recentVersion: null },
              ],
            }),
          DocumentVersionResource: {
            query: (params: Record<string, unknown>) =>
              answer(
                'DocumentVersionResource.query',
                [params],
                [
                  { id: 'v1', name: 'Start', createdAt: '2026-10-01T10:00:00.000+00:00', description: '' },
                  { id: 'v2', name: 'Release', createdAt: '2026-12-01T10:00:00.000+00:00', description: 'For the frame' },
                ],
              ),
          },
        },
        DocumentInsertableService: {
          getInsertables: (...args: unknown[]) => answer('getInsertables', args, { items: [args[4] === 'p2' || args[4] === 'p3' ? args[4] : 'version'] }),
          // The configured read also answers a part of another tab, which is not the studio's.
          restResponseToWebsocketResponse: (raw: { items: string[] }) => ({
            contents:
              raw.items[0] === 'p2'
                ? [part('p2', 'JKD', 'M3 bolt'), part('p2', 'JLD', 'M3 nut'), part('p1', 'JHD', 'Plate')]
                : raw.items[0] === 'p3'
                  ? [part('p3', 'JSD', 'Spring')]
                  : version,
          }),
        },
        ConfigurationEncodingService: {
          encodeElementBTMConfiguration: (...args: unknown[]) => {
            asked.push({ name: 'encode', args });
            if (options.encodeRefuses instanceof Error) return Promise.reject(options.encodeRefuses);
            if (options.encodeRefuses) return Promise.reject({ status: options.encodeRefuses, error: { message: 'Too many requests.' } });
            return Promise.resolve(
              (args[2] as { parameterId: string; value: unknown; expression?: string }[])
                .map((p) => `${p.parameterId}=${p.expression ?? String(p.value)}`)
                .join(';'),
            );
          },
        },
      },
    },
  };
  return { root, asked };
}

const otherCall = (root: unknown, name: string, args: Record<string, unknown> = {}) => onshapeDocument(root).call(name, args);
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
        {
          elementId: 'p2',
          name: 'Bolts',
          type: 'partStudio',
          parts: [
            { id: 'JKD', name: 'M3 bolt' },
            { id: 'JLD', name: 'M3 nut' },
          ],
        },
        { elementId: 'p3', name: 'Spring', type: 'partStudio', parts: [{ id: 'JSD', name: 'Spring' }] },
      ],
    });
  });

  it("asks for a configured Part Studio's parts in its default configuration, as the Insert dialog does", async () => {
    const { root, asked } = otherDocuments();
    await otherCall(root, 'documents.contents', { document: d, version: v });
    expect(asked.map((a) => a.name)).toEqual(['getInsertables', 'encode', 'getInsertables', 'encode', 'getInsertables']);
    expect(asked[0]!.args.slice(0, 4)).toEqual([d, 'v', v, expect.objectContaining({ includeCompositeParts: true })]);
    expect(asked[1]!.args.slice(0, 2)).toEqual([d, 'p2']);
    expect(asked[2]!.args.slice(0, 6)).toEqual([d, 'v', v, expect.anything(), 'p2', 'List_size=Small']);
    // A length at its default, with its units, and a checkbox.
    expect(asked[4]!.args.slice(0, 6)).toEqual([d, 'v', v, expect.anything(), 'p3', 'Length=50 mm;Closed=true']);
  });

  it('reads nothing rather than encode a kind of input it does not know, or a number without its default', async () => {
    const { root, asked } = otherDocuments({ color: true });
    expect(await otherCall(root, 'documents.contents', { document: d, version: v })).toMatchObject({
      error: { code: 'not-available', message: expect.stringContaining('Tint in') },
    });
    expect(asked.filter((a) => a.name === 'encode').map((a) => a.args[1])).not.toContain('p3');
    const noDefault = otherDocuments({ noDefault: true });
    expect(await otherCall(noDefault.root, 'documents.contents', { document: d, version: v })).toMatchObject({
      error: { code: 'not-available', message: expect.stringContaining('Onshape gave Length in') },
    });
  });

  it('refuses ids that are not ids before asking Onshape', async () => {
    const { root, asked } = otherDocuments();
    expect(await otherCall(root, 'documents.contents', { document: d })).toMatchObject({
      error: { code: 'invalid-args', message: expect.stringContaining('version') },
    });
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

  it('is busy with the wait Onshape names, and asks once only, when Onshape says the account has made too many requests', async () => {
    const { root, asked } = otherDocuments({ refuse: 429, retryAfter: '30' });
    expect(await otherCall(root, 'documents.find')).toEqual({
      error: { code: 'busy', message: 'Onshape says this account has asked too much for now. Try again in 30 seconds, as Onshape asks.' },
    });
    expect(asked).toHaveLength(1);
    expect(await otherCall(otherDocuments({ refuse: 429 }).root, 'documents.find')).toEqual({
      error: { code: 'busy', message: 'Onshape says this account has asked too much for now. Try again in a while.' },
    });
  });

  it('gives the same codes when Onshape refuses to encode a configuration', async () => {
    expect(await otherCall(otherDocuments({ encodeRefuses: 429 }).root, 'documents.contents', { document: d, version: v })).toMatchObject({
      error: { code: 'busy' },
    });
    expect(await otherCall(otherDocuments({ encodeRefuses: 403 }).root, 'documents.contents', { document: d, version: v })).toMatchObject({
      error: { code: 'not-allowed' },
    });
    expect(
      await otherCall(otherDocuments({ encodeRefuses: new Error('Server broke.') }).root, 'documents.contents', { document: d, version: v }),
    ).toMatchObject({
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
    const kit = onshapeDocument({ btTs: { injector: {} } });
    expect(await kit.call('documents.find', {})).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('documentServices') } });
  });
});
