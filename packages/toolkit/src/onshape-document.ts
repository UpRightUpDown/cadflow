// The document's own settings: its name, its units, its workspaces and which is open, its Variable Studios,
// an Assembly's Bill of Materials, and what Onshape's server measures; and other documents, read as Onshape's Insert dialog reads them. The toolkit's code for them, so it names Onshape's internals. apps/docs/src/content/docs/contribute/internals/onshape/documents-and-tabs.mdoc says what it relies on.
//
// It runs in the page's own world, as onshape-base.ts says.

import type { EdgeRef, Observation } from '@cadflow/contracts/geometry';
import {
  call,
  fail,
  Failure,
  has,
  inDocument,
  Missing,
  oneNamed,
  opening,
  piecesIn,
  sendToOnshape,
  shapeless,
  tryAgain,
  wait,
  type Any,
  type PageWorld,
  type ToolkitFunction,
} from './onshape-base.ts';

/** What the document kit lends the kits built on it: the open document's controller and bounded calls to Onshape. */
export type DocumentReach = ReturnType<typeof documentKit>;

export function documentKit(world: PageWorld) {
  type Units = { getAsGBTModelSettings(): { defaultUnits: { units: Record<number, string> } } };
  type Model = { get(key: string): unknown; getActiveElement(): unknown };
  const { use, btTs, messageClass } = world;
  // How long Onshape may take to show what it was asked for, such as a workspace it opens.
  const showsWithin = 10_000;
  // How long Onshape may take to answer one call.
  const answerWithin = 20_000;

  // Onshape's number for each kind of quantity its units dialog shows.
  const kinds = { length: 3, angle: 4, mass: 5 } as const;

  // The exports of the one module whose source holds `needle`, read before it is required.
  const moduleWith = (needle: string) => {
    const found = world.modulesWith(needle);
    if (found.length !== 1) throw new Missing('Not found.');
    return world.findRequire()(found[0]!);
  };

  const bomMessages = ['ui.billofmaterials.GBTUiBillOfMaterialsTableSubscriptionCall', 'ui.billofmaterials.GBTUiBillOfMaterialsTableData'];
  const variableMessages = ['ui.GBTUiVariableTableSubscriptionCall', 'ui.GBTUiVariableTableData'];
  const measureMessages = ['ui.GBTUiMeasureCall', 'bsedit.GBTMIndividualQuery', 'assembly.GBTMIndividualQueryWithOccurrence'];
  const massMessages = ['ui.GBTUiMassPropCall', 'ui.assembly.GBTUiAssemblyMassPropCall', 'assembly.GBTOccurrence'];
  const pieces = piecesIn(inDocument, {
    // The workspace's units, as Onshape's units dialog reads and shows them. Onshape keeps one for
    // the open document and updates it when the server sends the document's units.
    units: () => {
      // The module that holds the units model exports one thing, its getter, whose own source is
      // only minified names. Any other shape is Onshape's page changing.
      const exported = Object.values(moduleWith('getAsGBTModelSettings(){'));
      if (exported.length !== 1 || typeof exported[0] !== 'function') throw shapeless();
      const model = (exported[0] as () => unknown)();
      if (!has(model, 'getAsGBTModelSettings')) throw shapeless();
      return model;
    },
    // An Assembly's Bill of Materials, as its pane gets it: a subscription the server answers by
    // pushing the table. Only an Assembly's tab has it.
    billOfMaterials: () => {
      for (const name of bomMessages) messageClass(name);
      return elementConnection();
    },
    // A Variable Studio's table of variables, as its table gets it, as the Bill of Materials is.
    variableTable: () => {
      for (const name of variableMessages) messageClass(name);
      return elementConnection();
    },
    // What Onshape's Measure and Mass properties tools ask the server for, over the tab's connection.
    measure: () => {
      for (const name of measureMessages) messageClass(name);
      return elementConnection();
    },
    massProperties: () => {
      for (const name of massMessages) messageClass(name);
      return elementConnection();
    },
    // Onshape's own new tab, which its tab bar's Variable Studio button makes.
    newTab: () => {
      const controller = documentController();
      if (!has(controller, 'insertNewVariableStudio')) throw shapeless();
      return controller;
    },
    // The services Onshape's Insert dialog lists documents and their versions with.
    documentServices: () => {
      const found = (btTs()?.injector as Any | undefined)?.DocumentService as Any | undefined;
      if (found == null) throw new Missing('Not found.');
      if (!has(found, 'queryDocumentsForInsertables') || !has(found.DocumentVersionResource, 'query')) throw shapeless();
      return found;
    },
    // The services the Insert dialog reads what a version offers with, in the shapes Onshape's
    // socket answers in, and its encoding of a Part Studio's configuration.
    insertables: () => {
      const injector = btTs()?.injector as Any | undefined;
      const found = injector?.DocumentInsertableService;
      if (found == null || injector?.ConfigurationEncodingService == null) throw new Missing('Not found.');
      if (!has(found, 'getInsertables', 'restResponseToWebsocketResponse') || !has(injector.ConfigurationEncodingService, 'encodeElementBTMConfiguration'))
        throw shapeless();
      messageClass('bsedit.GBTMParameterEnum');
      return { insertables: found, encoding: injector.ConfigurationEncodingService };
    },
    // Onshape's own record of the open document, kept from its load and renamed with it; its top
    // bar and the window's title show the name from here.
    documentProperties: () => {
      const found = (btTs()?.injector as Any | undefined)?.DocumentPropertyService;
      if (found == null) throw new Missing('Not found.');
      if (!has(found, 'getCurrentDocument')) throw shapeless();
      return found;
    },
    // The service Onshape's Versions and history panel lists the document's workspaces with, the
    // one export asks for translations: Onshape's services share one instance of it.
    workspaceList: () => {
      const found = ((btTs()?.injector as Any | undefined)?.DocumentPropertyService as Any | undefined)?.DocumentWorkspaceResource as Any | undefined;
      if (found == null) throw new Missing('Not found.');
      if (!has(found, 'query')) throw shapeless();
      return found;
    },
    // The same service, as the panel makes a branch from a version and deletes a workspace with it.
    branching: () => {
      const found = ((btTs()?.injector as Any | undefined)?.DocumentPropertyService as Any | undefined)?.DocumentWorkspaceResource as Any | undefined;
      if (found == null) throw new Missing('Not found.');
      if (!has(found, 'create', 'delete')) throw shapeless();
      return found;
    },
    // Onshape's own navigation, which its Versions and history panel uses to open a workspace.
    navigation: () => {
      const found = (btTs()?.injector as Any | undefined)?.StateService;
      if (found == null) throw new Missing('Not found.');
      if (!has(found, 'goToDocumentWorkspace')) throw shapeless();
      return found;
    },
  });
  // Onshape's controller of the open document, which its connections and new tabs hang off.
  function documentController(): Any {
    const found = (((btTs()?.ui as Any | undefined)?.controller as Any | undefined)?.documentcontroller as Any | undefined)?.Controller;
    const controller = has(found, 'getOpenDocumentController') ? (call(found, 'getOpenDocumentController') as Any | null) : null;
    if (controller == null) throw new Missing('Not found.');
    return controller;
  }
  // The connection of the tab on screen, which its tables subscribe and edit on.
  function elementConnection(): unknown {
    const controller = documentController();
    if (controller.elementConnection == null) throw opening();
    if (!has(controller.elementConnection, 'callAndPromise', 'getObservableForMessageType')) throw shapeless();
    return controller.elementConnection;
  }
  // The 3D view's models, which hold the tab's parts and an Assembly's instances as they are drawn.
  // Not a piece: a tab with no 3D view must not turn it off for the rest.
  function modelView(): Any {
    try {
      const viewer = has(documentController(), 'getViewer') ? (call(documentController(), 'getViewer') as Any | null) : null;
      const managers = has(viewer, 'getModelViewManagers') ? call(viewer, 'getModelViewManagers') : null;
      const manager = has(managers, 'getManager') ? (call(managers, 'getManager') as Any | null) : null;
      if (typeof manager?.assemblies !== 'object' || manager.assemblies === null) throw new Missing('Not found.');
      return manager;
    } catch (error) {
      if (error instanceof Missing) error.piece = '3D view';
      throw error;
    }
  }

  const unitsNow = () => {
    const units = (use('units') as Units).getAsGBTModelSettings().defaultUnits.units;
    return { length: units[kinds.length], angle: units[kinds.angle], mass: units[kinds.mass] };
  };
  // Looks every so often until `done` holds, for at most `within`.
  async function until(done: () => boolean, within: number): Promise<boolean> {
    const end = Date.now() + within;
    for (;;) {
      if (done()) return true;
      if (Date.now() >= end) return false;
      await wait(50);
    }
  }

  // Onshape answers every workspace at once, as a list; deleted ones it lists by another call.
  // Each says whether Onshape lets it be deleted: Main never is.
  async function workspacesOf(documentId: unknown, name: string): Promise<{ id: string; name: string; canDelete: boolean | null }[]> {
    const answer = await served(() => call(use('workspaceList'), 'query', { documentId, offset: 0 }), "this document's workspaces");
    const shaped = Array.isArray(answer) && answer.every((workspace: Any) => typeof workspace?.id === 'string' && typeof workspace.name === 'string');
    if (!shaped) throw fail('not-available', `${name} is off: Onshape's list of workspaces is not in the shape cadflow expects. Onshape itself is fine.`);
    return (answer as Any[]).map((workspace) => ({
      id: workspace.id as string,
      name: workspace.name as string,
      canDelete: typeof workspace.canDelete === 'boolean' ? (workspace.canDelete as boolean) : null,
    }));
  }

  // The document's workspaces, when the one `from` asked in is still among them: `from` is the
  // workspace open when the package asked, which may be before its turn came.
  async function workspacesFrom(args: Any, name: string): Promise<{ model: Model; workspaces: { id: string; name: string }[] }> {
    const asked = use('documentModel') as Model;
    const workspaces = await workspacesOf(asked.get('documentId'), name);
    const model = use('documentModel') as Model;
    const moved = (typeof args.from === 'string' && !workspaces.some((w) => w.id === args.from)) || model.get('documentId') !== asked.get('documentId');
    if (moved) throw fail('wrong-place', 'Another document opened in this tab, or the workspace it was asked from is gone, so nothing was done.');
    return { model, workspaces };
  }

  // Opens `workspace` with Onshape's own navigation and waits until one of its tabs shows.
  async function openWorkspace(before: Model, workspace: string, workspaces: { id: string; name: string }[], asked: string): Promise<{ workspaceId: string }> {
    // What it answers is not waited on: the workspace it opens is checked below.
    Promise.resolve(call(use('navigation'), 'goToDocumentWorkspace', before.get('documentId'), workspace)).catch(() => {});
    // Onshape makes a new document model for the workspace, then opens one of its tabs.
    const opened = () => {
      try {
        const model = use('documentModel') as Model;
        return model !== before && typeof model.get('workspaceId') === 'string' && model.getActiveElement() != null;
      } catch {
        return false;
      }
    };
    if (!(await until(opened, showsWithin))) throw fail('failed', `Onshape did not open the workspace ${asked} in time.`);
    const landed = (use('documentModel') as Model).get('workspaceId');
    // A workspace Onshape cannot open opens the one the account last opened in it instead.
    if (landed !== workspace) {
      const name = workspaces.find((w) => w.id === landed)?.name;
      throw fail('failed', `Onshape opened the workspace ${name ? `${name} (${String(landed)})` : String(landed)}, not ${asked}.`);
    }
    return { workspaceId: workspace };
  }

  async function switchWorkspace(args: Any): Promise<unknown> {
    if (typeof args.workspace !== 'string' || !args.workspace)
      throw new RangeError("Give switchWorkspace a workspace's name or id, as document.workspaces answers them.");
    const asked = use('documentModel') as Model;
    // The open workspace needs no list, when it is the one the switch was asked from.
    if (args.workspace === asked.get('workspaceId') && (args.from == null || args.from === args.workspace)) return { workspaceId: args.workspace };
    const { model, workspaces } = await workspacesFrom(args, 'document.switchWorkspace');
    const workspace = oneNamed(args.workspace, workspaces, ['workspace', 'workspaces'], 'This document');
    if (model.get('workspaceId') === workspace) return { workspaceId: workspace };
    return openWorkspace(model, workspace, workspaces, args.workspace);
  }

  // A branch, as the Versions and history panel makes one: a workspace from a version, opened.
  async function makeBranch(args: Any): Promise<unknown> {
    if (typeof args.version !== 'string' || !args.version) throw new RangeError("Give branch a version's name or id, as documents.versions answers them.");
    if (typeof args.name !== 'string' || !args.name.trim()) throw new RangeError('Give branch a name for the new workspace.');
    const { model, workspaces } = await workspacesFrom(args, 'document.branch');
    const workspaceId = model.get('workspaceId');
    // A branch opens in the tab it was asked from, so a tab that has moved since gets none.
    const movedAway = 'Another workspace opened in this tab after the branch was asked for, so no branch was made.';
    if (typeof args.from === 'string' && workspaceId !== args.from) throw fail('wrong-place', movedAway);
    if (model.get('canEdit') !== true) throw fail('cannot-edit', 'You can only view this document, so cadflow cannot make a branch of it.');
    const documentId = model.get('documentId');
    // The model open now, or null while Onshape moves the tab between workspaces.
    const stayed = (): Model | null => {
      try {
        const now = use('documentModel') as Model;
        return now.get('documentId') === documentId && now.get('workspaceId') === workspaceId ? now : null;
      } catch {
        return null;
      }
    };
    const services = use('documentServices') as Any;
    const listed = (await served(() => call(services.DocumentVersionResource, 'query', { documentId, offset: 0 }), "this document's versions")) as unknown;
    const items = Array.isArray(listed) ? listed : (listed as Any)?.items;
    const shaped = Array.isArray(items) && items.every((v: Any) => typeof v?.id === 'string' && typeof v.name === 'string');
    if (!shaped) throw fail('not-available', "document.branch is off: Onshape's list of versions is not in the shape cadflow expects. Onshape itself is fine.");
    const versionId = oneNamed(args.version, items as { id: string; name: string }[], ['version', 'versions'], 'This document');
    if (!stayed()) throw fail('wrong-place', movedAway);
    const body = { documentId, versionId, name: args.name.trim(), description: '' };
    const made = (await served(() => call(use('branching'), 'create', {}, body), 'the branch', {
      verb: 'make',
      late: 'A branch may still be made: look at the workspaces.',
    })) as Any | null;
    if (!isId(made?.id)) throw fail('rejected', 'Onshape made no workspace.');
    const id = made!.id as string;
    // From here the branch exists, so every failure names it for the caller to open or delete.
    const madeIt = `The branch ${body.name} (${id}) was made.`;
    try {
      const now = stayed();
      if (!now) throw fail('wrong-place', 'Another workspace opened in this tab while Onshape made the branch, so cadflow did not open it.');
      return await openWorkspace(now, id, [...workspaces, { id, name: body.name }], body.name);
    } catch (error) {
      throw error instanceof Failure
        ? fail(error.code, `${error.message} ${madeIt}`)
        : fail('failed', `cadflow could not open the branch: ${error instanceof Error ? error.message : String(error)}. ${madeIt}`);
    }
  }

  // The workspace a delete would delete, or the failure that says why none would be. The page runtime
  // asks it, as document.deletable, before it asks the person, so nobody is asked about a delete
  // that would be refused, and the delete asks it again.
  async function deletable(args: Any): Promise<{ documentId: unknown; id: string; name: string }> {
    if (typeof args.workspace !== 'string' || !args.workspace)
      throw new RangeError("Give deleteWorkspace a workspace's name or id, as document.workspaces answers them.");
    const asked = use('documentModel') as Model;
    // A tab between workspaces has no model, and counts as moved.
    const moved = () => {
      try {
        return typeof args.workspaceId !== 'string' || (use('documentModel') as Model).get('workspaceId') !== args.workspaceId;
      } catch {
        return true;
      }
    };
    const movedAway = 'Another workspace opened in this tab after the delete was asked for, so nothing was deleted.';
    if (moved()) throw fail('wrong-place', movedAway);
    if (asked.get('canEdit') !== true) throw fail('cannot-edit', 'You can only view this document, so cadflow cannot delete its workspaces.');
    const documentId = asked.get('documentId');
    const workspaces = await workspacesOf(documentId, 'document.deleteWorkspace');
    // Read again after the list: the workspace open now is the one that must not be deleted.
    if (moved()) throw fail('wrong-place', movedAway);
    const workspace = oneNamed(args.workspace, workspaces, ['workspace', 'workspaces'], 'This document');
    if (workspace === asked.get('workspaceId'))
      throw fail('wrong-place', `${args.workspace} is the workspace open in this tab: open another before you delete it.`);
    // Onshape's list says which workspaces it lets be deleted, as its panel offers Delete: never Main.
    // One it does not mark as deletable is left alone.
    const target = workspaces.find((w) => w.id === workspace)!;
    if (target.canDelete === null)
      throw fail('not-available', "document.deleteWorkspace is off: Onshape's list of workspaces does not say which may be deleted. Onshape itself is fine.");
    if (!target.canDelete) throw fail('not-allowed', `Onshape does not let you delete ${target.name}. It never lets Main be deleted.`);
    // The runtime reads the workspaces cadflow's tabs have open, now, right before the delete.
    const kept = typeof args.keep === 'function' ? ((await (args.keep as () => Promise<unknown>)()) as unknown) : null;
    if (!Array.isArray(kept)) throw fail('not-available', 'cadflow could not tell which workspaces its other tabs have open, so it deletes none.');
    if (kept.includes(workspace)) throw fail('wrong-place', `${target.name} is open in another cadflow tab: close it there before you delete it.`);
    if (moved()) throw fail('wrong-place', movedAway);
    return { documentId, id: workspace, name: target.name };
  }

  async function deleteWorkspace(args: Any): Promise<unknown> {
    const { documentId, id } = await deletable(args);
    await served(() => call(use('branching'), 'delete', { documentId, workspaceId: id }), 'the workspace', {
      verb: 'delete',
      late: 'The workspace may still be deleted: look at the workspaces.',
    });
    return undefined;
  }

  // The Bill of Materials of an Assembly and the variables of a Variable Studio are tables the server
  // pushes after a subscription. Each read asks again, as the pane does when it opens, and waits for
  // the table pushed after that: the person closing the pane takes the subscription back, so a table
  // kept from before may be stale. cadflow never takes it back itself, which would stop a pane the
  // person has open.
  type Table = { nodeId: string; tableRows: Row[] };
  // A Bill of Materials row's item: its part and configuration, and the tab it comes from, as
  // Onshape's own pane reads them to open that tab.
  type Source = { fullElementId?: { elementId?: unknown }; getSourceDocumentId(): unknown; getDocumentVersionId(): unknown };
  type Item = { partId?: unknown; apiConfiguration?: unknown; itemDefinitionId?: unknown; sourceElement?: Source };
  type Row = { Id: string; name?: string; uniqueItemId?: Item; columnIdToCell?: Record<string, Any> };
  // The id of the Bill of Materials' part number column.
  const partNumber = '57f3fb8efa3416c06701d60f';
  // Kept per connection: each workspace the tab opens has its own, and a table the one before
  // pushes late must not answer a read in this one. `pushes` counts the tables each tab has been
  // pushed, by kind of table and tab, so a read waits for one after it asked.
  type Kept = { tables: Map<string, Table>; pushes: Map<string, number>; subscribed: Set<string> };
  const kept = new WeakMap<object, Kept>();
  const keptFor = (connection: object): Kept => {
    const found = kept.get(connection) ?? { tables: new Map(), pushes: new Map(), subscribed: new Set() };
    kept.set(connection, found);
    return found;
  };
  // One call to Onshape, bounded: an unanswered call would hold every later step in the tab.
  const bounded = (start: () => unknown, what: string, within = answerWithin): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(fail('failed', `Onshape did not answer in time. ${what}`)), within);
      let answer: Promise<unknown>;
      try {
        answer = Promise.resolve(start());
      } catch (error) {
        clearTimeout(timer);
        return reject(error instanceof Failure ? error : fail('rejected', `Onshape refused it: ${error instanceof Error ? error.message : String(error)}`));
      }
      answer.then(
        (value) => (clearTimeout(timer), resolve(value)),
        (error: unknown) => (
          clearTimeout(timer),
          reject(error instanceof Failure ? error : fail('rejected', `Onshape refused it: ${error instanceof Error ? error.message : String(error)}`))
        ),
      );
    });
  const ask = (connection: unknown, message: object, what: string, within?: number): Promise<unknown> =>
    bounded(() => sendToOnshape(connection, 'callAndPromise', message), what, within);
  const assemblyId = () => {
    const tab = (use('documentModel') as Model).getActiveElement() as { get(key: string): unknown } | null;
    if (!tab || tab.get('elementType') !== 1) throw fail('wrong-place', 'This works only in an Assembly, and the tab on screen is not one.');
    return String(tab.get('elementId'));
  };
  async function pushed(
    kind: { piece: string; data: string; subscribe: string; fields: Any; take(message: Any): Table | undefined; what: string },
    elementId: string,
  ): Promise<{ table: Table; kept: Kept }> {
    const connection = use(kind.piece) as Any;
    const found = keptFor(connection);
    const key = `${kind.data} ${elementId}`;
    if (!found.subscribed.has(key)) {
      const observable = call(connection, 'getObservableForMessageType', messageClass(kind.data));
      call(observable, 'subscribe', (message: Any) => {
        // Runs inside Onshape's message handling: never throws.
        try {
          // Every push names its tab.
          const table = message?.elementId === elementId ? kind.take(message) : undefined;
          if (table) {
            found.tables.set(key, table);
            found.pushes.set(key, (found.pushes.get(key) ?? 0) + 1);
          }
        } catch {
          // Not a table this tab asked for.
        }
      });
      found.subscribed.add(key);
    }
    const before = found.pushes.get(key) ?? 0;
    await ask(connection, Object.assign(new (messageClass(kind.subscribe))(), { elementId, ...kind.fields }), `Read ${kind.what} again.`);
    if (!(await until(() => (found.pushes.get(key) ?? 0) > before, showsWithin))) throw fail('failed', `Onshape did not send ${kind.what} in time.`);
    return { table: found.tables.get(key)!, kept: found };
  }
  const billOfMaterials = {
    piece: 'billOfMaterials',
    data: 'ui.billofmaterials.GBTUiBillOfMaterialsTableData',
    subscribe: 'ui.billofmaterials.GBTUiBillOfMaterialsTableSubscriptionCall',
    fields: { subscribe: true },
    take: (message: Any) => message.billOfMaterialsTable as Table | undefined,
    what: 'the Bill of Materials',
  };
  const table = (elementId: string) => pushed(billOfMaterials, elementId);
  // The open document and its tabs' names by id, read together. The names are extra: without
  // them a source has its ids.
  const tabNames = () => {
    const model = use('documentModel') as Model & { getElements?: () => { get(key: string): unknown }[] };
    const names = new Map<string, string>();
    try {
      for (const tab of model.getElements?.() ?? []) {
        const [id, name] = [tab.get('elementId'), tab.get('name')];
        if (typeof id === 'string' && typeof name === 'string') names.set(id, name);
      }
    } catch {}
    return { documentId: model.get('documentId'), names };
  };
  // A row's part, from its item. A tab of this workspace names no document or version, and is
  // named by the tab bar, as an instance's is; one of a version, of another document or of standard
  // content names both. An Onshape item, such as glue, is defined by the item list, not a tab.
  const rowOf = (row: Row, open = tabNames()) => {
    const item = row.uniqueItemId;
    const from = item?.sourceElement;
    if (!item || !from || !has(from, 'getSourceDocumentId', 'getDocumentVersionId')) throw shapeless();
    const [named, versionId, elementId] = [from.getSourceDocumentId(), from.getDocumentVersionId(), from.fullElementId?.elementId];
    const { partId, apiConfiguration: configuration, itemDefinitionId = '' } = item;
    const strings = [named, versionId, elementId, partId, configuration, itemDefinitionId];
    if (!strings.every((value) => typeof value === 'string')) throw shapeless();
    const [given, version, tabId, part, chosen] = strings as [string, string, string, string, string, string];
    const isItem = itemDefinitionId !== '';
    if (!isItem && tabId === '') throw shapeless();
    // An item's ids are Onshape's own, empty: only a part of this workspace takes the open document.
    const documentId = isItem ? given : given || String(open.documentId);
    const cell = row.columnIdToCell?.[partNumber] as { parameter?: { value?: unknown } } | undefined;
    return {
      id: row.Id,
      name: String(row.name ?? ''),
      partNumber: typeof cell?.parameter?.value === 'string' ? cell.parameter.value : '',
      source: {
        documentId,
        versionId: version,
        elementId: tabId,
        tab: !isItem && documentId === open.documentId && version === '' ? (open.names.get(tabId) ?? null) : null,
        partId: part,
        configuration: chosen === 'default' ? '' : chosen,
      },
    };
  };
  // A Variable Studio's own table of its variables: its local table among those pushed. Each row is
  // a variable by its name.
  const variableTable = {
    piece: 'variableTable',
    data: 'ui.GBTUiVariableTableData',
    subscribe: 'ui.GBTUiVariableTableSubscriptionCall',
    fields: { unsubscribe: false },
    take: (message: Any) => (message.tables as (Table & { tableId?: string })[] | undefined)?.find((t) => t.tableId === 'localVariableTable'),
    what: "the Variable Studio's variables",
  };
  const studioId = () => {
    const tab = (use('documentModel') as Model).getActiveElement() as { get(key: string): unknown } | null;
    if (!tab || tab.get('elementType') !== 8) throw fail('wrong-place', 'This works only in a Variable Studio, and the tab on screen is not one.');
    return { elementId: String(tab.get('elementId')), name: String(tab.get('name')) };
  };
  const cellText = (row: Row, column: string) => {
    const parameter = (row.columnIdToCell?.[column] as { parameter?: { expression?: unknown; value?: unknown } } | undefined)?.parameter;
    return String(parameter?.expression ?? parameter?.value ?? '');
  };
  const variableOf = (row: Row) => ({
    name: row.Id,
    type: cellText(row, 'variableType').toLowerCase(),
    expression: cellText(row, 'value'),
    description: cellText(row, 'description'),
  });
  async function addVariableStudio(args: Any): Promise<unknown> {
    const model = use('documentModel') as Model & { getElements(): { get(key: string): unknown }[] };
    if (typeof args.workspaceId !== 'string') throw fail('wrong-place', 'No workspace was open when the Variable Studio was asked for, so nothing was made.');
    if (model.get('workspaceId') !== args.workspaceId)
      throw fail('wrong-place', 'Another workspace opened in this tab before the Variable Studio was made, so nothing was made.');
    if (model.get('canEdit') !== true) throw fail('cannot-edit', 'You can only view this document, so cadflow cannot add a tab to it.');
    // Onshape's own new Variable Studio, keeping the tab on screen, as its Part Studio's variable table makes one.
    const elementId = await bounded(() => call(use('newTab'), 'insertNewVariableStudio', true), 'A Variable Studio may still be added: look at the tabs.');
    if (typeof elementId !== 'string') throw fail('rejected', 'Onshape made no Variable Studio.');
    const made = () => model.getElements().find((tab) => tab.get('elementId') === elementId);
    if (!(await until(() => made() !== undefined, showsWithin))) throw fail('failed', 'Onshape made a Variable Studio but did not show its tab in time.');
    return { elementId, name: String(made()!.get('name')) };
  }

  // Other documents, read through the services Onshape's Insert dialog uses, which ask Onshape's
  // server for the person, as their session. Every account's calls share one allowance, so each read
  // is asked once and never tried again.
  const isId = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{24}$/.test(value);
  // Onshape's refusal by its status, the same for every service a read or a change asks.
  const refusal = (error: unknown, what: string, verb = 'read') => {
    const status = (error as { status?: unknown } | null)?.status;
    const said = (error as { error?: { message?: unknown } } | null)?.error?.message ?? (error instanceof Error ? error.message : undefined);
    if (status === 429) return fail('busy', `Onshape says this account has asked too much for now. Try again ${tryAgain(error)}.`);
    if (status === 403 || status === 404)
      return fail('not-allowed', verb === 'read' ? `The person cannot open ${what}, or it does not exist.` : `The person cannot ${verb} ${what}.`);
    return fail('rejected', `Onshape refused to ${verb} ${what}: ${typeof said === 'string' ? said.replace(/\.$/, '') : `status ${String(status)}`}.`);
  };
  // A read, or a change with what to say when Onshape answers it too late to tell whether it was made.
  const served = (observable: () => unknown, what: string, change?: { verb: string; late: string }): Promise<unknown> =>
    bounded(
      () =>
        new Promise((resolve, reject) =>
          (observable() as { subscribe(o: { next(v: unknown): void; error(e: unknown): void }): unknown }).subscribe({
            next: resolve,
            error: (error: unknown) => reject(refusal(error, what, change?.verb)),
          }),
        ),
      change?.late ?? `It read nothing of ${what}.`,
    );
  async function findDocuments(args: Any): Promise<unknown> {
    if (args.search !== undefined && typeof args.search !== 'string') throw new RangeError('search is the text to look for, such as "bracket".');
    const limit = args.limit ?? 20;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new RangeError('limit is how many documents to answer, from 1 to 100.');
    const search = typeof args.search === 'string' ? args.search.trim() : '';
    // The Insert dialog's own query: the documents with something to insert, newest change first.
    const query: Any = {
      offset: 0,
      limit,
      filter: 0,
      includeParts: true,
      includeAssemblies: true,
      includeNonEmptyPartStudios: true,
      ...(search ? { q: search } : {}),
    };
    const services = use('documentServices') as Any;
    const answer = (await served(() => call(services, 'queryDocumentsForInsertables', query), 'the list of documents')) as { items?: Any[] };
    return (answer.items ?? [])
      .filter((item) => item.resourceType === 'document')
      .map((item) => {
        const latest = item.recentVersion as Any | null | undefined;
        return {
          id: String(item.id),
          name: String(item.name),
          modifiedAt: String(item.modifiedAt),
          latestVersion: latest ? { id: String(latest.id), name: String(latest.name) } : null,
        };
      });
  }
  async function versionsOf(args: Any): Promise<unknown> {
    if (!isId(args.document)) throw new RangeError('document is a document id, 24 letters and digits as in its address after /documents/.');
    const services = use('documentServices') as Any;
    const answer = (await served(() => call(services.DocumentVersionResource, 'query', { documentId: args.document, offset: 0 }), 'that document')) as
      | Any[]
      | { items?: Any[] };
    return (Array.isArray(answer) ? answer : (answer.items ?? [])).map((v) => ({
      id: String(v.id),
      name: String(v.name),
      createdAt: String(v.createdAt),
      description: String(v.description ?? ''),
    }));
  }
  async function contentsOf(args: Any): Promise<unknown> {
    if (!isId(args.document)) throw new RangeError('document is a document id, 24 letters and digits as in its address after /documents/.');
    if (!isId(args.version)) throw new RangeError('version is a version id of that document, 24 letters and digits, as documents.versions answers it.');
    const { insertables, encoding } = use('insertables') as { insertables: Any; encoding: Any };
    const filter = { includeParts: true, includeCompositeParts: true, includeAssemblies: true, includePartStudios: true };
    const what = 'that version';
    type Offer = Any & { getMessageName(): string; element?: { elementId?: unknown; name?: unknown }; children?: Offer[] };
    const read = async (...more: unknown[]) =>
      (
        call(
          insertables,
          'restResponseToWebsocketResponse',
          await served(() => call(insertables, 'getInsertables', args.document, 'v', args.version, filter, ...more), what),
        ) as { contents?: Offer[] }
      ).contents ?? [];
    const partsIn = (offers: Offer[]): { id: string; name: string }[] =>
      offers.flatMap((o) => [
        ...(o.getMessageName() === 'ui.document.GBTUiInsertablePart' ? [{ id: String(o.deterministicId), name: String(o.partName) }] : []),
        ...partsIn(o.children ?? []),
      ]);
    const tabs = [];
    for (const offer of await read()) {
      const elementId = String(offer.element?.elementId);
      const name = String(offer.element?.name);
      const kind = offer.getMessageName();
      if (kind === 'ui.document.GBTUiInsertableAssembly') tabs.push({ elementId, name, type: 'assembly' });
      if (kind !== 'ui.document.GBTUiInsertablePartStudio') continue;
      const inputs = Array.isArray(offer.configurationParameters) ? (offer.configurationParameters as Offer[]) : [];
      if (inputs.length === 0) {
        tabs.push({ elementId, name, type: 'partStudio', parts: partsIn(offer.children ?? []) });
        continue;
      }
      // A configured Part Studio offers its parts only for a configuration, so they are asked for in
      // its default one, built as the Insert dialog builds it.
      const make = (name: string, fields: Record<string, unknown>) => Object.assign(new (messageClass(name))(), fields);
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
      const values = inputs.map((input) => {
        const kind = input.getMessageName().replace('bsedit.GBTMConfigurationParameter', '');
        const range = (input.rangeAndDefault ?? {}) as { units?: string; defaultValue?: number };
        // A quantity as a change sets one: by its expression and units, which Onshape works out.
        const parameterId = input.parameterId;
        if (kind === 'Enum') return make('bsedit.GBTMParameterEnum', { parameterId, enumName: input.enumName, value: input.defaultValue, namespace: '' });
        if (kind === 'Quantity') {
          if (!Number.isFinite(range.defaultValue))
            throw fail(
              'not-available',
              `Onshape gave ${String(input.parameterName)} in ${name} without its default, so cadflow cannot ask for its parts in the default configuration.`,
            );
          const units = range.units ?? '';
          return make('bsedit.GBTMParameterQuantity', {
            parameterId,
            units,
            isInteger: input.quantityType === 1,
            expression: `${String(range.defaultValue)} ${unitWords[units] ?? units}`.trim(),
          });
        }
        if (kind === 'Boolean' || kind === 'String') return make(`bsedit.GBTMParameter${kind}`, { parameterId, value: input.defaultValue });
        // A kind of input cadflow does not know could be encoded wrong.
        throw fail(
          'not-available',
          `${String(input.parameterName)} in ${name} is a kind of input cadflow does not know (${kind}), so it cannot ask for its parts.`,
        );
      });
      const encoded = () =>
        Promise.resolve(call(encoding, 'encodeElementBTMConfiguration', args.document, elementId, values, true)).catch((error: unknown) =>
          Promise.reject(refusal(error, what)),
        );
      const configuration = await bounded(encoded, `It read nothing of ${what}.`);
      const own = (await read(elementId, configuration)).filter((o) => o.element?.elementId === elementId);
      tabs.push({ elementId, name, type: 'partStudio', parts: partsIn(own) });
    }
    return tabs;
  }

  // The record is of the document Onshape loaded last, so it counts only once it is the one open.
  function documentName(): string {
    const current = call(use('documentProperties'), 'getCurrentDocument') as { id?: unknown; name?: unknown } | null;
    if (!current || current.id !== (use('documentModel') as Model).get('documentId'))
      throw fail('not-available', 'Onshape has not finished opening the document. Ask again in a moment.');
    if (typeof current.name !== 'string')
      throw fail('not-available', "document.name is off: Onshape's record of the document holds no name. Onshape itself is fine.");
    return current.name;
  }

  // Measurements and mass properties are worked out by Onshape's server, which its Measure and Mass
  // properties tools ask over the tab's connection. Onshape answers in meters, kilograms and
  // radians; the api speaks millimeters and degrees. Rounded to 12 figures, so 60 mm reads as 60.
  const round = (n: number) => Number(n.toPrecision(12));
  const mm = (meters: number) => round(meters * 1e3);
  const tabOf = (type: number, name: string) => {
    const tab = (use('documentModel') as Model).getActiveElement() as ({ get(key: string): unknown } & Any) | null;
    if (!tab || tab.get('elementType') !== type) throw fail('wrong-place', `This works only in ${name}, and the tab on screen is not one.`);
    return tab;
  };
  const idsOf = (value: unknown, what: string): string[] => {
    if (!Array.isArray(value) || value.some((v) => typeof v !== 'string' || !v)) throw new RangeError(`Give ${what} as a list of ids.`);
    return value as string[];
  };
  // Onshape's kinds of measurement, by its number for each, and how each is told: a distance in
  // millimeters from one point to another, a length in millimeters, an angle in degrees or an area.
  // Positions and the curvature deviation are left out.
  const measurementKinds: Record<number, [string, 'distance' | 'length' | 'angle' | 'area']> = {
    2: ['centerDistance', 'distance'],
    3: ['maxDistance', 'distance'],
    4: ['minDistance', 'distance'],
    5: ['perpendicularDistance', 'distance'],
    6: ['axisPerpendicularDistance', 'distance'],
    7: ['parallelAxisDistance', 'distance'],
    8: ['parallelDistance', 'distance'],
    9: ['centerAxisDistance', 'distance'],
    10: ['length', 'length'],
    11: ['diameter', 'length'],
    12: ['radius', 'length'],
    13: ['maxRadius', 'length'],
    14: ['minRadius', 'length'],
    15: ['angle', 'angle'],
    16: ['perpendicularPlaneAngle', 'angle'],
    17: ['perpendicularAxisAngle', 'angle'],
    18: ['perpendicularLineAngle', 'angle'],
    19: ['area', 'area'],
    21: ['tangentAngle', 'angle'],
    22: ['intersectionAngle', 'angle'],
  };
  type Vector = { x: number; y: number; z: number };
  const point = (v: Vector) => [mm(v.x), mm(v.y), mm(v.z)];
  // The tab's own queries for what is measured, as its Measure tool builds them from the selection.
  async function measure(connection: unknown, elementId: string, queries: Any[], asked: string): Promise<unknown> {
    const message = Object.assign(new (messageClass('ui.GBTUiMeasureCall'))(), { elementId, viewerId: '', entityQueries: queries });
    // Left as a fresh message makes them, every point reads 0,0,0.
    message.measurementReference = null;
    message.customOriginCoordinateSystem = null;
    const answer = ((await ask(connection, message, 'Measure again.')) ?? {}) as {
      error?: unknown;
      measurements?: (Any & { measurementType: number; value: number; startPoint?: Vector; endPoint?: Vector })[];
    };
    if (answer.error !== 0) throw fail('rejected', `Onshape cannot measure ${asked}. It measures faces, edges and points, not whole parts.`);
    const measured = (answer.measurements ?? []).flatMap((m) => {
      const kind = measurementKinds[m.measurementType];
      if (!kind) return [];
      const [type, how] = kind;
      const value = how === 'angle' ? round((m.value * 180) / Math.PI) : how === 'area' ? round(m.value * 1e6) : mm(m.value);
      return [how === 'distance' && m.startPoint && m.endPoint ? { type, value, from: point(m.startPoint), to: point(m.endPoint) } : { type, value }];
    });
    // Onshape answers nothing for an id it cannot find.
    if (measured.length === 0) throw fail('rejected', `Onshape measured nothing of ${asked}. Check the ids are of faces, edges or points on screen.`);
    return measured;
  }
  function measurePartStudio(args: Any): Promise<unknown> {
    const ids = idsOf(args.ids, 'partStudio.measure the faces, edges and points to measure');
    if (ids.length === 0) throw new RangeError('Give partStudio.measure at least one id.');
    const elementId = String(tabOf(0, 'a Part Studio').get('elementId'));
    return measure(
      use('measure'),
      elementId,
      ids.map((id) => Object.assign(new (messageClass('bsedit.GBTMIndividualQuery'))(), { deterministicIds: [id] })),
      ids.join(', '),
    );
  }
  // The path of every instance of the Assembly, down through its sub-assemblies, as the 3D view draws
  // them. An Assembly that just opened is drawn a while after its tab shows.
  async function drawnPaths(elementId: string): Promise<string[]> {
    const drawn = () => (modelView().assemblies as Record<string, { occurrences?: Record<string, unknown> }>)[elementId]?.occurrences;
    if (!(await until(() => drawn() != null, showsWithin))) throw fail('failed', 'Onshape did not show the Assembly in time.');
    return Object.keys(drawn()!);
  }
  const topInstances = async (elementId: string) => [...new Set((await drawnPaths(elementId)).map((path) => path.split('.')[0]!))].filter(Boolean);
  // Instances at the top by their ids or the names the Assembly's tree shows, answered by id.
  const knownInstances = async (elementId: string, asked: string[]) => {
    // The instances at the top and in its folders, by the names the tree shows; without the tree, ids alone.
    const found = (tabOf(1, 'an Assembly').definition as { assemblyTree?: { pathToNodes?: unknown } } | undefined)?.assemblyTree?.pathToNodes;
    const tree = found instanceof Map ? (found as Map<string, { getMessageName?(): string; displayName?: unknown }>) : new Map<string, never>();
    const kind = (path: string) => String(tree.get(path)?.getMessageName?.() ?? '').replace('assembly.tree.GBTAssemblyTree', '');
    const lists = new Set(['', 'Origin', 'itemList', 'loadList', 'mateList']);
    const names = [...tree]
      .filter(([path]) => {
        const steps = path.split('.');
        return !lists.has(steps[0]!) && kind(path) === 'Instance' && steps.slice(0, -1).every((_, i) => kind(steps.slice(0, i + 1).join('.')) === 'Folder');
      })
      .map(([path, node]) => ({ id: path.split('.').at(-1)!, name: String(node.displayName ?? '') }));
    const ids = asked.map((given) =>
      names.some((item) => item.id === given) || !names.some((item) => item.name === given)
        ? given
        : oneNamed(given, names, ['instance', 'instances'], 'This Assembly'),
    );
    const known = new Set(await topInstances(elementId));
    const missing = ids.find((id) => !known.has(id));
    if (missing)
      throw fail(
        'not-found',
        `The Assembly shows no instance ${missing} at its top or in its folders. A suppressed instance is not shown and counts for nothing. Read the instances with assembly.tree().`,
      );
    return ids;
  };
  async function measureAssembly(args: Any): Promise<unknown> {
    // Each by its instance's id at the top, { instance, id }, or its path from the top, { path, id },
    // as a picked Item has it.
    const named = (text: unknown) => typeof text === 'string' && text !== '';
    const entities = (Array.isArray(args.entities) ? (args.entities as Any[]) : []).map((e) => {
      const { instance, path, id } = (e ?? {}) as Any;
      if (named(id) && path === undefined && named(instance)) return { path: [instance as string], id: id as string };
      if (named(id) && instance === undefined && Array.isArray(path) && path.length > 0 && path.every(named))
        return { path: path as string[], id: id as string };
      return null;
    });
    if (entities.length === 0 || entities.includes(null))
      throw new RangeError(
        'Give assembly.measure a list of at least one face, edge or point of an instance, each as { instance, id }, { path, id } or an Item the selection gives.',
      );
    const elementId = String(tabOf(1, 'an Assembly').get('elementId'));
    // Taken before the wait, so the message goes to this tab even if another shows by then.
    const connection = use('measure');
    const given = entities as { path: string[]; id: string }[];
    const tops = await knownInstances(
      elementId,
      given.map((e) => e.path[0]!),
    );
    for (const [i, e] of given.entries()) e.path = [tops[i]!, ...e.path.slice(1)];
    const queries = given.map((e) =>
      Object.assign(new (messageClass('assembly.GBTMIndividualQueryWithOccurrence'))(), { path: e.path, deterministicIds: [e.id] }),
    );
    return measure(connection, elementId, queries, given.map((e) => `${e.id} of ${e.path.join(' > ')}`).join(', '));
  }

  // The model on screen as a read is made against it: its tab, workspace and configuration, and the
  // document's microversion. Every change in the workspace moves that one, in any tab and by anyone;
  // the tab's own does not move when a tab it uses changes, as an Assembly's Part Studio. An undo
  // gives it either its old id back or a new one; the same id is the same model either way. A
  // configuration switch shows other geometry and moves neither, so it is observed.
  async function observe(): Promise<Observation> {
    const tab = tabOnScreen();
    return { ...tab, configuration: await configurationOf(tab) };
  }
  // The tab is read apart from its configuration, so a read against another tab is wrong-target
  // even where that tab's configuration cannot be read.
  function tabOnScreen(): Omit<Observation, 'configuration'> {
    const model = use('documentModel') as Model;
    const element = use('activeElement') as { get(key: string): unknown };
    const type = element.get('elementType');
    if (type !== 0 && type !== 1)
      throw fail('wrong-place', 'A read of the model works only in a Part Studio or an Assembly, and the tab on screen is neither.');
    const [documentId, workspaceId, elementId] = [model.get('documentId'), model.get('workspaceId'), element.get('elementId')];
    if (typeof workspaceId !== 'string' || workspaceId === '')
      throw fail('wrong-place', 'A read of the model works only in a workspace, and the tab shows a version.');
    const version = model.get('microversionId');
    const microversion = typeof version === 'string' ? version : (version as { theId?: unknown } | undefined)?.theId;
    if (typeof documentId !== 'string' || typeof elementId !== 'string' || typeof microversion !== 'string') throw shapeless();
    return { documentId, workspaceId, elementId, place: type === 0 ? 'partStudio' : 'assembly', microversion };
  }
  const configurationOf = (tab: Omit<Observation, 'configuration'>): Promise<string> | string =>
    tab.place === 'partStudio' ? partStudioConfiguration() : assemblyConfiguration(tab.elementId);
  // Every input's value, defaults filled in, as partStudio.configuration reads them: Onshape's own
  // record of the values may leave out one at its default, which would make one configuration two.
  async function partStudioConfiguration(): Promise<string> {
    const read = await world.call('partStudio.configuration', {});
    if ('error' in read) throw fail(read.error.code, read.error.message);
    const { values } = read.value as { values: Record<string, unknown> };
    const sorted = Object.entries(values).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return sorted.length === 0 ? '' : JSON.stringify(Object.fromEntries(sorted));
  }
  // An Assembly's own inputs are not read yet, so a configured Assembly is never observed.
  function assemblyConfiguration(elementId: string): string {
    const service = use('configurations') as { getElementConfiguration(id: string): { configurationParameters?: unknown } | undefined };
    const inputs = service.getElementConfiguration(elementId)?.configurationParameters ?? [];
    if (!Array.isArray(inputs)) throw shapeless();
    if (inputs.length > 0) throw fail('not-available', 'cadflow cannot yet tell which configuration an Assembly shows, so it reads no configured Assembly.');
    return '';
  }
  /** Refuses a read whose observation the tab on screen no longer shows: another tab is `wrong-target`, another model or configuration `stale`. */
  async function stillObserved(asked: Observation): Promise<void> {
    let now: Omit<Observation, 'configuration'>;
    try {
      now = tabOnScreen();
    } catch (error) {
      // A tab that is not a Part Studio or an Assembly in a workspace is another tab; anything else
      // that fails is cadflow's, and says so.
      if (error instanceof Failure && error.code === 'wrong-place')
        throw fail(
          'wrong-target',
          'The tab on screen is no longer the Part Studio or Assembly this read was made against, so cadflow reads nothing else in its place.',
        );
      throw error;
    }
    if (now.documentId !== asked.documentId || now.workspaceId !== asked.workspaceId || now.elementId !== asked.elementId || now.place !== asked.place)
      throw fail('wrong-target', 'The tab on screen is not the one this read was made against, so cadflow reads nothing else in its place.');
    if (now.microversion !== asked.microversion) throw fail('stale', 'The model changed since this read was made against it. Read it again.');
    if ((await configurationOf(now)) !== asked.configuration)
      throw fail('stale', 'Another configuration shows since this read was made against it. Read it again.');
  }
  // These hold to the contract's schemas by hand: Zod in Onshape's world would leave its globals
  // on the page's window. A test checks them against the schemas.
  const isRefId = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 200;
  const observationOf = (value: unknown): Observation => {
    const o = value as Partial<Record<keyof Observation, unknown>> | null;
    const fields = ['documentId', 'workspaceId', 'elementId', 'place', 'configuration', 'microversion'];
    if (
      typeof o !== 'object' ||
      o === null ||
      Array.isArray(o) ||
      Object.keys(o).some((key) => !fields.includes(key)) ||
      !isRefId(o.documentId) ||
      !isRefId(o.workspaceId) ||
      !isRefId(o.elementId) ||
      typeof o.configuration !== 'string' ||
      !isRefId(o.microversion) ||
      (o.place !== 'partStudio' && o.place !== 'assembly')
    )
      throw new RangeError('Give the observation as model.observation answers it.');
    return {
      documentId: o.documentId,
      workspaceId: o.workspaceId,
      elementId: o.elementId,
      place: o.place,
      configuration: o.configuration,
      microversion: o.microversion,
    };
  };

  // A read measures at most this many edges, within this long; the rest answer `limit`, so a big
  // selection never holds the tab's connection for minutes, and never passes for complete.
  const mostEdges = 100;
  const edgesWithin = 30_000;
  type EdgeLength =
    | { edge: EdgeRef; length: { value: number; unit: 'mm' } }
    | { edge: EdgeRef; error: { code: 'not-an-edge' | 'not-found' | 'limit' | 'failed'; message: string } };
  const refsOf = (value: unknown): EdgeRef[] => {
    if (!Array.isArray(value)) throw new RangeError('Give the edges as a list, each as { id } or, in an Assembly, { path, id }.');
    // Edges past what one read measures each still answer `limit`, so the list itself is bounded too.
    if (value.length > 10_000) throw new RangeError('Give at most 10,000 edges; one read measures the first 100.');
    return value.map((given) => {
      const { id: edgeId, path } = (typeof given === 'object' && given !== null && !Array.isArray(given) ? given : {}) as { id?: unknown; path?: unknown };
      if (!isRefId(edgeId) || (path !== undefined && (!Array.isArray(path) || path.length === 0 || path.length > 50 || !path.every(isRefId))))
        throw new RangeError('Give each edge as { id } or, in an Assembly, { path, id }, as the selection gives it.');
      return path === undefined ? { id: edgeId } : { id: edgeId, path: path as string[] };
    });
  };
  // Each edge is measured on its own, as Measure lists one edge's length; with more selected it
  // lists distances between them instead. Onshape answers nothing for an id it cannot find.
  async function edgeLengths(edges: EdgeRef[], observation: Observation): Promise<{ observation: Observation; edges: EdgeLength[]; complete: boolean }> {
    // The tab is checked before anything else, so a read of another tab is always `wrong-target`,
    // even where Measure is not to be had, as in a Drawing or a tab still loading.
    await stillObserved(observation);
    world.need('model.edgeLengths', ['measure']);
    const connection = use('measure');
    const deadline = Date.now() + edgesWithin;
    const answers: EdgeLength[] = [];
    for (const [i, edge] of edges.entries()) {
      const left = deadline - Date.now();
      if (i >= mostEdges || left <= 0) {
        answers.push({
          edge,
          error: { code: 'limit', message: i >= mostEdges ? `A read measures at most ${mostEdges} edges.` : 'The read ran out of time before this edge.' },
        });
        continue;
      }
      const assembly = observation.place === 'assembly';
      if (assembly !== (edge.path !== undefined)) {
        answers.push({
          edge,
          error: {
            code: 'not-found',
            message: assembly
              ? 'In an Assembly, name the edge with the path of its instance.'
              : 'A Part Studio has no instances: name the edge by its id alone.',
          },
        });
        continue;
      }
      const query = assembly
        ? Object.assign(new (messageClass('assembly.GBTMIndividualQueryWithOccurrence'))(), { path: edge.path, deterministicIds: [edge.id] })
        : Object.assign(new (messageClass('bsedit.GBTMIndividualQuery'))(), { deterministicIds: [edge.id] });
      const message = Object.assign(new (messageClass('ui.GBTUiMeasureCall'))(), { elementId: observation.elementId, viewerId: '', entityQueries: [query] });
      message.measurementReference = null;
      message.customOriginCoordinateSystem = null;
      let answer: { error?: unknown; measurements?: { measurementType: number; value: number }[] };
      try {
        answer = ((await ask(connection, message, 'Read the edges again.', Math.min(answerWithin, left))) ?? {}) as typeof answer;
      } catch (error) {
        await stillObserved(observation);
        answers.push({ edge, error: { code: 'failed', message: error instanceof Error ? error.message : String(error) } });
        continue;
      }
      // An answer that came after the model changed may be of the new model, so the read stops.
      await stillObserved(observation);
      const measured = answer.measurements ?? [];
      const found = measured.find((m) => m.measurementType === 10 && Number.isFinite(m.value));
      if (found) answers.push({ edge, length: { value: mm(found.value), unit: 'mm' } });
      else if (answer.error == null && measured.length === 0)
        answers.push({ edge, error: { code: 'failed', message: `Onshape gave no answer for ${edge.id}.` } });
      else if (answer.error !== 0 || measured.length > 0)
        answers.push({ edge, error: { code: 'not-an-edge', message: `${edge.id} is not an edge: Onshape measures no length of it.` } });
      else answers.push({ edge, error: { code: 'not-found', message: `Onshape has no edge ${edge.id}${assembly ? ` on ${edge.path!.join(' > ')}` : ''}.` } });
    }
    return { observation, edges: answers, complete: answers.every((a) => 'length' in a) };
  }
  // The edges among what is selected, measured against the model as it was when asked; what else
  // is selected is listed, never dropped unsaid.
  async function selectedEdgeLengths(): Promise<unknown> {
    const observation = await observe();
    // The selection is read right after the model is observed; only its description waits.
    const read = await world.call('selection.items', {});
    if ('error' in read) throw fail(read.error.code, read.error.message);
    const items = read.value as { kind: string; id: string; path?: string[] }[];
    const edges = items.filter((item) => item.kind === 'edge').map(({ id, path }) => (path ? { id, path } : { id }));
    const skipped = items.filter((item) => item.kind !== 'edge').map(({ id, kind }) => ({ id, kind }));
    return { ...(await edgeLengths(edges, observation)), skipped };
  }

  // Onshape gives each quantity as its value then the least and most it may be, and the inertia as
  // nine values about the centroid then the least and most of each. With densities and a part with
  // no material, it has no mass and its centroid is nonsense, so the centroid is then asked for
  // again without densities, which gives the center of volume.
  type MassAnswer = {
    error?: unknown;
    massProp: { volume: number[]; surfaceArea: number[]; centroid: number[]; inertia: number[]; mass: number[]; hasMass: boolean };
    entitiesMissingMass?: string[];
  };
  const nothing = {
    mass: 0,
    volume: 0,
    area: 0,
    centroid: [0, 0, 0],
    inertia: [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ],
    withoutMaterial: [],
  };
  // Both questions go to the tab's own connection, even if another tab shows by then.
  async function massProperties(connection: unknown, make: (useDensities: boolean) => Any): Promise<unknown> {
    const get = async (useDensities: boolean) => {
      const answer = (await ask(connection, make(useDensities), 'Ask for the mass properties again.')) as MassAnswer | undefined;
      if (!answer || answer.error !== 0 || !answer.massProp) throw fail('rejected', 'Onshape could not work out the mass properties.');
      return answer;
    };
    const first = await get(true);
    const withoutMaterial = first.entitiesMissingMass ?? [];
    const hasMass = first.massProp.hasMass && withoutMaterial.length === 0;
    const { massProp } = hasMass ? first : await get(false);
    const i = massProp.inertia;
    // kg·m² to kg·mm².
    const inertia = (n: number) => round(n * 1e6);
    return {
      mass: hasMass ? round(first.massProp.mass[0]!) : null,
      volume: round(first.massProp.volume[0]! * 1e9),
      area: round(first.massProp.surfaceArea[0]! * 1e6),
      centroid: massProp.centroid.slice(0, 3).map(mm),
      inertia: hasMass
        ? [
            [i[0]!, i[1]!, i[2]!],
            [i[3]!, i[4]!, i[5]!],
            [i[6]!, i[7]!, i[8]!],
          ].map((row) => row.map(inertia))
        : null,
      withoutMaterial,
    };
  }
  async function partStudioMass(args: Any): Promise<unknown> {
    const tab = tabOf(0, 'a Part Studio');
    if (!has(tab, 'getVisibleBodiesParts')) throw shapeless();
    const elementId = String(tab.get('elementId'));
    const connection = use('massProperties');
    // A Part Studio that just opened has no parts until the 3D view shows it.
    const shown = () => (modelView() as { displayedPartStudio?: { id?: unknown } }).displayedPartStudio?.id === elementId;
    if (!(await until(shown, showsWithin))) throw fail('failed', 'Onshape did not show the Part Studio in time.');
    const parts = (call(tab, 'getVisibleBodiesParts') as { id: string; name?: unknown }[]).map((p) => ({ id: p.id, name: String(p.name ?? p.id) }));
    // Each part by its id or name.
    const asked =
      args.parts === undefined
        ? parts.map((p) => p.id)
        : idsOf(args.parts, 'partStudio.massProperties the parts').map((given) => oneNamed(given, parts, ['part', 'parts'], 'This Part Studio'));
    if (asked.length === 0) return nothing;
    return massProperties(connection, (useDensities) =>
      Object.assign(new (messageClass('ui.GBTUiMassPropCall'))(), { elementId, entityIds: asked, useDensities }),
    );
  }
  async function assemblyMass(args: Any): Promise<unknown> {
    const elementId = String(tabOf(1, 'an Assembly').get('elementId'));
    // Taken before the wait, so the message goes to this tab even if another shows by then.
    const connection = use('massProperties');
    const given = args.instances === undefined ? await topInstances(elementId) : args.instances;
    const named = (text: unknown) => typeof text === 'string' && text !== '';
    const pathOf = (each: unknown): string[] | null => {
      const path = named(each) ? [each] : (each as { path?: unknown } | null)?.path;
      return Array.isArray(path) && path.length > 0 && path.every(named) ? (path as string[]) : null;
    };
    const paths = Array.isArray(given) ? given.map(pathOf) : [null];
    if (!paths.every((path) => path !== null))
      throw new RangeError(
        'Give assembly.massProperties the instances as a list, each by its name or id, or as { path } with the ids from the top down to it.',
      );
    const tops = await knownInstances(
      elementId,
      paths.map((path) => path[0]!),
    );
    const asked = paths.map((path, i) => [tops[i]!, ...path.slice(1)]);
    const drawn = await drawnPaths(elementId);
    const missing = asked.map((path) => path.join('.')).find((path) => !drawn.some((each) => each === path || each.startsWith(`${path}.`)));
    if (missing !== undefined)
      throw fail('not-found', `The Assembly shows no instance at the path ${missing.replaceAll('.', ' > ')}. Read the instances with assembly.tree().`);
    if (asked.length === 0) return nothing;
    // Onshape leaves suppressed instances out by itself.
    const occurrences = () => asked.map((path) => Object.assign(new (messageClass('assembly.GBTOccurrence'))(), { path }));
    return massProperties(connection, (useDensities) =>
      Object.assign(new (messageClass('ui.assembly.GBTUiAssemblyMassPropCall'))(), { elementId, occurrences: occurrences(), useDensities }),
    );
  }

  const functions: Record<string, ToolkitFunction> = {
    'documents.find': { anyTab: true, needs: ['documentServices'], run: findDocuments },
    'documents.versions': { anyTab: true, needs: ['documentServices'], run: versionsOf },
    'documents.contents': { anyTab: true, needs: ['insertables'], run: contentsOf },
    'document.name': { anyTab: true, needs: ['documentModel', 'documentProperties'], run: documentName },
    'partStudio.measure': { needs: ['documentModel', 'measure'], run: measurePartStudio },
    'assembly.measure': { needs: ['documentModel', 'measure'], run: measureAssembly },
    'model.observation': { places: ['partStudio', 'assembly'], needs: ['documentModel', 'activeElement', 'configurations'], run: observe },
    // No places: the observation it is given says which tab, and another tab is wrong-target.
    'model.edgeLengths': {
      needs: ['documentModel', 'activeElement'],
      run: async (args) => {
        const edges = refsOf(args.edges);
        return edgeLengths(edges, args.observation === undefined ? await observe() : observationOf(args.observation));
      },
    },
    'selection.edgeLengths': {
      places: ['partStudio', 'assembly'],
      needs: ['documentModel', 'activeElement', 'configurations', 'measure', 'selected'],
      run: selectedEdgeLengths,
    },
    'partStudio.massProperties': { needs: ['documentModel', 'massProperties'], run: partStudioMass },
    'assembly.massProperties': { needs: ['documentModel', 'massProperties'], run: assemblyMass },
    'document.units': { anyTab: true, needs: ['documentModel', 'units'], run: () => unitsNow() },
    'document.workspaces': {
      anyTab: true,
      needs: ['documentModel', 'workspaceList'],
      run: async () => (await workspacesOf((use('documentModel') as Model).get('documentId'), 'document.workspaces')).map(({ id, name }) => ({ id, name })),
    },
    'document.switchWorkspace': { bound: 'from', inTurn: true, needs: ['documentModel', 'workspaceList', 'navigation'], run: switchWorkspace },
    'document.branch': {
      bound: 'from',
      inTurn: true,
      needs: ['documentModel', 'workspaceList', 'documentServices', 'branching', 'navigation'],
      run: makeBranch,
    },
    'document.deletable': {
      own: true,
      // What the delete needs, so a delete that would be off is refused before anyone is asked.
      needs: ['documentModel', 'workspaceList', 'branching'],
      run: async (args) => {
        const { id, name } = await deletable(args);
        return { id, name };
      },
    },
    'document.deleteWorkspace': { bound: 'workspace', inTurn: true, needs: ['documentModel', 'workspaceList', 'branching'], run: deleteWorkspace },
    'assembly.billOfMaterials': {
      needs: ['documentModel', 'billOfMaterials'],
      run: async () => {
        const open = tabNames();
        return (await table(assemblyId())).table.tableRows.map((row) => rowOf(row, open));
      },
    },
    'variableStudio.variables': {
      needs: ['documentModel', 'variableTable'],
      run: async () => (await pushed(variableTable, studioId().elementId)).table.tableRows.map(variableOf),
    },
    'document.addVariableStudio': { bound: 'workspace', inTurn: true, needs: ['documentModel', 'newTab'], run: addVariableStudio },
  };

  world.add({ pieces, functions });
  return { documentController, elementConnection, until, bounded, ask };
}
