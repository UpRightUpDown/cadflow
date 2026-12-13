// The document's own settings: its name, its units and which of its workspaces is open, its Variable Studios,
// an Assembly's Bill of Materials, and what Onshape's server measures; and other documents, read as Onshape's Insert dialog reads them. The toolkit's code for them, so it names Onshape's internals. docs/internals/02_onshape.md says what it relies on.
//
// Like `onshapePage`, `onshapeDocument` runs in the page's own world, copied there as text: it must
// use nothing from outside its own body. It is a function of its own so that a piece only it needs
// turns off only these functions.

import type { OnshapePage, ToolkitAnswer, ToolkitCheck } from './onshape-page.ts';

export interface OnshapeDocument {
  /** Looks for every piece the document's settings need, as `OnshapePage.selfTest` does. */
  selfTest(commit?: boolean): ToolkitCheck[];
  /**
   * Runs `document.name`, `document.units`, `document.setUnits`, `document.workspaces`, `document.switchWorkspace`,
   * `document.addVariableStudio`, `document.featureStudios`, `variableStudio.variables`,
   * `variableStudio.setVariable`, `variableStudio.addVariable`, `variableStudio.deleteVariable`,
   * `assembly.billOfMaterials`, `assembly.setPartNumber`, `partStudio.measure`, `assembly.measure`,
   * `partStudio.massProperties`, `assembly.massProperties`, `documents.find`, `documents.versions`
   * or `documents.contents`. Any other name answers `unknown-function`.
   * Never throws.
   */
  call(name: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
}

export function onshapeDocument(options: { fail: string[] }, root: unknown = globalThis): OnshapeDocument {
  type Any = Record<string, unknown>;
  type Units = { getAsGBTModelSettings(): { defaultUnits: { units: Record<number, string> } }; getWorkspaceUnitsDisplayPrecision(): unknown };
  type Model = { get(key: string): unknown; getActiveElement(): unknown };
  const any = root as Any;
  class Missing extends Error {}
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
  const has = (value: unknown, ...names: string[]) =>
    (typeof value === 'object' || typeof value === 'function') && value !== null && names.every((name) => typeof (value as Record<string, unknown>)[name] === 'function');
  const shapeless = () => new Missing('Found, but not in the shape cadflow expects.');
  const btTs = () => any.btTs as Any | undefined;
  const call = (target: unknown, name: string, ...args: unknown[]) => (target as Record<string, (...a: unknown[]) => unknown>)[name]!(...args);
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  // How long Onshape may take to send the document back with its new units, and to open a workspace.
  const showsWithin = 10_000;
  // How long Onshape may take to answer one call.
  const answerWithin = 20_000;

  // Onshape's number for each kind of quantity its units dialog sets, and the units it offers.
  const kinds = { length: 3, angle: 4, mass: 5 } as const;
  const offered: Record<keyof typeof kinds, string[]> = {
    length: ['millimeter', 'centimeter', 'meter', 'inch', 'foot', 'yard'],
    angle: ['degree', 'radian'],
    mass: ['kilogram', 'gram', 'pound', 'ounce'],
  };

  type Require = ((id: string) => Record<string, unknown>) & { m: Record<string, unknown> };
  let webpackRequire: Require | undefined;
  function findRequire(): Require {
    if (webpackRequire) return webpackRequire;
    const chunks = any.webpackChunkNewton as { push?: unknown } | undefined;
    if (!has(chunks, 'push')) throw new Missing("Onshape's code was not found.");
    let require: Require | undefined;
    call(chunks, 'push', [[Symbol('cadflow')], {}, (r: Require) => (require = r)]);
    if (!require || typeof require.m !== 'object') throw shapeless();
    return (webpackRequire = require);
  }
  // The exports of the one module whose source holds `needle`, read before it is required.
  const moduleWith = (needle: string) => {
    const require = findRequire();
    const found = Object.keys(require.m).filter((key) => Function.prototype.toString.call(require.m[key]).includes(needle));
    if (found.length !== 1) throw new Missing('Not found.');
    return require(found[0]!);
  };

  let unitsGetter: (() => unknown) | undefined;
  // Onshape's message classes by name, from the module that holds them all.
  const messageClasses = new Map<string, new () => Any>();
  const messageClass = (name: string) => {
    const cached = messageClasses.get(name);
    if (cached) return cached;
    const found = Object.values(moduleWith('getMessageName(){return"ui.GBTUiAddFeatureCall"}')).find((value) => {
      const proto = (value as { prototype?: { getMessageName?: unknown } } | null)?.prototype;
      try {
        return typeof proto?.getMessageName === 'function' && (proto.getMessageName as () => string).call(Object.create(proto as object)) === name;
      } catch {
        return false;
      }
    });
    if (typeof found !== 'function') throw new Missing('Not found.');
    messageClasses.set(name, found as new () => Any);
    return found as new () => Any;
  };
  const bomMessages = [
    'ui.billofmaterials.GBTUiBillOfMaterialsTableSubscriptionCall',
    'ui.billofmaterials.GBTUiBillOfMaterialsTableData',
    'ui.billofmaterials.GBTUiBillOfMaterialsTableEdit',
    'ui.GBTUiTableChangeCell',
  ];
  const variableMessages = [
    'ui.GBTUiVariableTableSubscriptionCall',
    'ui.GBTUiVariableTableData',
    'partstudio.GBTUiVariableTableEditCells',
    'ui.GBTUiTableChangeCell',
    'partstudio.GBTUiVariableTableAddVariables',
    'partstudio.GBTUiVariableTableDeleteVariable',
  ];
  const measureMessages = ['ui.GBTUiMeasureCall', 'bsedit.GBTMIndividualQuery', 'assembly.GBTMIndividualQueryWithOccurrence'];
  const massMessages = ['ui.GBTUiMassPropCall', 'ui.assembly.GBTUiAssemblyMassPropCall', 'assembly.GBTOccurrence'];
  const pieces: Record<string, () => unknown> = {
    documentModel: () => {
      const found = (((btTs()?.ui as Any | undefined)?.model as Any | undefined)?.document as Any | undefined)?.Model;
      const model = has(found, 'getOpenDocumentModel') ? call(found, 'getOpenDocumentModel') : undefined;
      if (model == null) throw new Missing('Not found.');
      if (!has(model, 'get', 'getActiveElement')) throw shapeless();
      return model;
    },
    // The workspace's units, as Onshape's units dialog reads and shows them. Onshape keeps one for
    // the open document and updates it when the server sends the document's units.
    units: () => {
      // The module's getter of the units model, told from its other exports by what it answers.
      const answers = (value: unknown) => {
        try {
          return has((value as () => unknown)(), 'getAsGBTModelSettings', 'getWorkspaceUnitsDisplayPrecision');
        } catch {
          return false;
        }
      };
      unitsGetter ??= Object.values(moduleWith('getAsGBTModelSettings(){')).find((value) => typeof value === 'function' && answers(value)) as (() => unknown) | undefined;
      const model = unitsGetter?.();
      if (!has(model, 'getAsGBTModelSettings', 'getWorkspaceUnitsDisplayPrecision')) throw shapeless();
      return model;
    },
    // The message the units dialog sends, from the module that holds all of Onshape's messages.
    unitsMessage: () => messageClass('ui.document.GBTUiChangeUnits'),
    // An Assembly's Bill of Materials, as its pane gets and edits it: a subscription the server
    // answers by pushing the table, and an edit of a cell. Only an Assembly's tab has it.
    billOfMaterials: () => {
      for (const name of bomMessages) messageClass(name);
      return elementConnection();
    },
    // The document's own connection, which the units dialog sends on.
    connection: () => {
      const controller = documentController();
      if (!has(controller.connection, 'send')) throw shapeless();
      return controller.connection;
    },
    // A Variable Studio's table of variables, as its table gets and edits it, as the Bill of Materials is.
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
      if (!has(found, 'getInsertables', 'restResponseToWebsocketResponse') || !has(injector.ConfigurationEncodingService, 'encodeElementBTMConfiguration')) throw shapeless();
      messageClass('bsedit.GBTMParameterEnum');
      return { insertables: found, encoding: injector.ConfigurationEncodingService };
    },
    // Onshape's search across Feature Studios, which a Feature Studio's Find in all tabs sends on the
    // document's own connection. It reads every studio, open or not, and changes nothing.
    featureStudioSearch: () => {
      messageClass('ui.featurescript.GBTUiFSSearchRequest');
      const connection = documentController().connection;
      if (!has(connection, 'callAndPromise')) throw shapeless();
      return connection;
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
    // Onshape's own navigation, which its Versions and history panel uses to open a workspace.
    navigation: () => {
      const found = (btTs()?.injector as Any | undefined)?.StateService;
      if (found == null) throw new Missing('Not found.');
      if (!has(found, 'goToDocumentWorkspace')) throw shapeless();
      return found;
    },
  };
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
      if (error instanceof Missing) lastMissing = '3D view';
      throw error;
    }
  }
  const off = new Map<string, string>();
  // The piece a lookup last failed on, so an answer can name it.
  let lastMissing = '';
  function use(piece: string): unknown {
    try {
      if (off.has(piece)) throw new Missing(off.get(piece));
      if (options.fail.includes(piece)) throw new Missing('Not found (simulated by CADFLOW_TOOLKIT_FAIL).');
      return pieces[piece]!();
    } catch (error) {
      if (error instanceof Missing) lastMissing = piece;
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

  async function setUnits(args: Any): Promise<unknown> {
    const asked = args.units;
    if (typeof asked !== 'object' || asked === null || Array.isArray(asked)) throw new RangeError('Give setUnits the units to change, such as { length: "millimeter" }.');
    const entries = Object.entries(asked as Any);
    if (entries.length === 0) throw new RangeError('Give setUnits at least one of length, angle or mass.');
    for (const [kind, unit] of entries) {
      if (!Object.hasOwn(kinds, kind)) throw new RangeError(`setUnits sets length, angle and mass, not ${kind}.`);
      const choices = offered[kind as keyof typeof kinds];
      if (typeof unit !== 'string' || !choices.includes(unit)) throw new RangeError(`Onshape's ${kind} units are ${choices.join(', ')}.`);
    }
    const model = use('documentModel') as Model;
    // Asked for in one workspace, sent to no other, and read back only from it.
    const workspace = args.workspaceId;
    if (typeof workspace !== 'string') throw fail('wrong-place', 'No workspace was open when the units were asked for, so nothing was changed.');
    if (model.get('workspaceId') !== workspace) throw fail('wrong-place', 'Another workspace opened in this tab before the units were sent, so nothing was changed.');
    if (model.get('canEdit') !== true) throw fail('cannot-edit', 'You can only view this document, so cadflow cannot change its units.');
    const wanted = { ...unitsNow(), ...(asked as Record<string, string>) };
    // Read back only from the workspace they were sent to. A tab between workspaces has no model.
    const shows = () => {
      let now: unknown;
      try {
        now = (use('documentModel') as Model).get('workspaceId');
      } catch (error) {
        if (!(error instanceof Missing)) throw error;
      }
      if (now !== workspace) throw fail('failed', 'Another workspace opened in this tab before Onshape showed the new units, so cadflow cannot tell whether they changed. Read them in that workspace with document.units.');
      return JSON.stringify(unitsNow()) === JSON.stringify(wanted);
    };
    if (shows()) return wanted;
    const units = use('units') as Units;
    // The whole map, as the dialog sends it: Onshape takes every unit from the message, and works
    // out area and volume from the length itself.
    const message = new (use('unitsMessage') as new () => Any & { defaultUnits: { units: Record<number, string> }; constructEditMessage(what: string, detail: string): string })();
    message.editDescription = message.constructEditMessage('Change', 'Document units');
    message.defaultUnits.units = { ...units.getAsGBTModelSettings().defaultUnits.units };
    for (const [kind, unit] of entries) message.defaultUnits.units[kinds[kind as keyof typeof kinds]] = unit as string;
    const places = units.getWorkspaceUnitsDisplayPrecision();
    if (typeof places === 'object' && places !== null && Object.keys(places).length > 0) message.unitsDisplayDecimalPlaces = places;
    // Onshape answers nothing: the document comes back with the new units, and the model shows them.
    call(use('connection'), 'send', message);
    if (!(await until(shows, showsWithin))) throw fail('failed', 'Onshape did not show the new units in time. They may still change: read them again with document.units.');
    return wanted;
  }

  // Onshape answers every workspace at once, as a list; deleted ones it lists by another call.
  async function workspacesOf(documentId: unknown, name: string): Promise<{ id: string; name: string }[]> {
    const answer = await served(() => call(use('workspaceList'), 'query', { documentId, offset: 0 }), "this document's workspaces");
    const shaped = Array.isArray(answer) && answer.every((workspace: Any) => typeof workspace?.id === 'string' && typeof workspace.name === 'string');
    if (!shaped) throw fail('not-available', `${name} is off: Onshape's list of workspaces is not in the shape cadflow expects. Onshape itself is fine.`);
    return (answer as Any[]).map((workspace) => ({ id: workspace.id as string, name: workspace.name as string }));
  }

  async function switchWorkspace(args: Any): Promise<unknown> {
    if (typeof args.workspace !== 'string' || !args.workspace) throw new RangeError("Give switchWorkspace a workspace's name or id, as document.workspaces answers them.");
    const asked = use('documentModel') as Model;
    // The open workspace needs no list, when it is the one the switch was asked from.
    if (args.workspace === asked.get('workspaceId') && (args.from == null || args.from === args.workspace)) return { workspaceId: args.workspace };
    const workspaces = await workspacesOf(asked.get('documentId'), 'document.switchWorkspace');
    const before = use('documentModel') as Model;
    // `from` is the workspace open when the package asked, which may be before its turn came.
    const moved = (typeof args.from === 'string' && !workspaces.some((w) => w.id === args.from)) || before.get('documentId') !== asked.get('documentId');
    if (moved) throw fail('wrong-place', 'Another document opened in this tab, or the workspace it was asked from is gone, so nothing was opened.');
    const workspace = oneNamed(args.workspace, workspaces, ['workspace', 'workspaces'], 'This document');
    if (before.get('workspaceId') === workspace) return { workspaceId: workspace };
    const navigation = use('navigation');
    // What it answers is not waited on: the workspace it opens is checked below.
    Promise.resolve(call(navigation, 'goToDocumentWorkspace', before.get('documentId'), workspace)).catch(() => {});
    // Onshape makes a new document model for the workspace, then opens one of its tabs.
    const opened = () => {
      try {
        const model = use('documentModel') as Model;
        return model !== before && typeof model.get('workspaceId') === 'string' && model.getActiveElement() != null;
      } catch {
        return false;
      }
    };
    if (!(await until(opened, showsWithin))) throw fail('failed', `Onshape did not open the workspace ${args.workspace} in time.`);
    const landed = (use('documentModel') as Model).get('workspaceId');
    // A workspace Onshape cannot open opens the one the account last opened in it instead.
    if (landed !== workspace) {
      const name = workspaces.find((w) => w.id === landed)?.name;
      throw fail('failed', `Onshape opened the workspace ${name ? `${name} (${String(landed)})` : String(landed)}, not ${args.workspace}.`);
    }
    return { workspaceId: workspace };
  }

  // The Bill of Materials of an Assembly and the variables of a Variable Studio are tables the server
  // pushes after a subscription. Each read asks again, as the pane does when it opens, and waits for
  // the table pushed after that: the person closing the pane takes the subscription back, so a table
  // kept from before may be stale. cadflow never takes it back itself, which would stop a pane the
  // person has open.
  type Table = { nodeId: string; tableRows: Row[] };
  type Row = { Id: string; name?: string; metadataUpdateHref?: string; columnIdToCell?: Record<string, Any & { clone(): Any & { parameter: Any } }> };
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
  const bounded = (start: () => unknown, what: string): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(fail('failed', `Onshape did not answer in time. ${what}`)), answerWithin);
      let answer: Promise<unknown>;
      try {
        answer = Promise.resolve(start());
      } catch (error) {
        clearTimeout(timer);
        return reject(fail('rejected', `Onshape refused it: ${error instanceof Error ? error.message : String(error)}`));
      }
      answer.then(
        (value) => (clearTimeout(timer), resolve(value)),
        (error: unknown) => (clearTimeout(timer), reject(error instanceof Failure ? error : fail('rejected', `Onshape refused it: ${error instanceof Error ? error.message : String(error)}`))),
      );
    });
  const ask = (connection: unknown, message: unknown, what: string): Promise<unknown> => bounded(() => call(connection, 'callAndPromise', message), what);
  const assemblyId = () => {
    const tab = (use('documentModel') as Model).getActiveElement() as { get(key: string): unknown } | null;
    if (!tab || tab.get('elementType') !== 1) throw fail('wrong-place', 'This works only in an Assembly, and the tab on screen is not one.');
    return String(tab.get('elementId'));
  };
  async function pushed(kind: { piece: string; data: string; subscribe: string; fields: Any; take(message: Any): Table | undefined; what: string }, elementId: string): Promise<{ table: Table; kept: Kept }> {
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
  // The open workspace and its tabs' names by id, read together. The names are extra: without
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
    return { documentId: model.get('documentId'), workspaceId: model.get('workspaceId'), names };
  };
  // A row's part, from the address Onshape keeps its metadata at: its document, workspace or
  // version or point in its history, tab, id and configuration. Standard content's address has a
  // segment of its own before the part. An address of another shape still gives the tab and part.
  const rowOf = (row: Row, open = tabNames()) => {
    const href = String(row.metadataUpdateHref ?? '');
    const [, documentId = '', at = '', atId = '', history] = /\/d\/([^/]+)\/([wvm])\/([^/]+)\/(m\/[^/]+\/)?e\//.exec(href) ?? [];
    const [, elementId = '', partId = ''] = /\/e\/([^/]+)(?:\/c\/[^/]+)?\/p\/([^/?]+)/.exec(href) ?? [];
    const configuration = new URL(href, 'https://onshape').searchParams.get('configuration') ?? '';
    const cell = row.columnIdToCell?.[partNumber] as { parameter?: { value?: unknown } } | undefined;
    // A tab of the open workspace now, not at a point in its history.
    const here = documentId === open.documentId && at === 'w' && atId === open.workspaceId && !history;
    return {
      id: row.Id,
      name: String(row.name ?? ''),
      partNumber: typeof cell?.parameter?.value === 'string' ? cell.parameter.value : '',
      source: {
        documentId,
        versionId: at === 'v' ? atId : '',
        elementId,
        tab: here ? (open.names.get(elementId) ?? null) : null,
        partId: decodeURIComponent(partId),
        configuration: configuration === 'default' ? '' : configuration,
      },
    };
  };
  async function setPartNumber(args: Any): Promise<unknown> {
    const { row: rowId, partNumber: value, workspaceId, elementId: asked } = args;
    if (typeof rowId !== 'string' || !rowId) throw new RangeError("Give setPartNumber a row's id, as billOfMaterials gives it.");
    if (typeof value !== 'string' || value.length > 200) throw new RangeError('Give setPartNumber the part number as text of at most 200 characters.');
    const model = use('documentModel') as Model;
    if (typeof workspaceId !== 'string' || typeof asked !== 'string') throw fail('wrong-place', 'No Assembly was open when the part number was asked for, so nothing was changed.');
    if (model.get('workspaceId') !== workspaceId) throw fail('wrong-place', 'Another workspace opened in this tab before the part number was sent, so nothing was changed.');
    const elementId = assemblyId();
    if (elementId !== asked) throw fail('wrong-place', 'Another tab opened before the part number was sent, so nothing was changed.');
    if (model.get('canEdit') !== true) throw fail('cannot-edit', 'You can only view this document, so cadflow cannot change its part numbers.');
    const find = (t: Table) => t.tableRows.find((r) => r.Id === rowId);
    const read = await table(elementId);
    // The table as the server last pushed it on the connection read from.
    const latest = () => read.kept.tables.get(`${billOfMaterials.data} ${elementId}`)!;
    const row = find(read.table);
    if (!row) throw fail('not-found', `The Bill of Materials has no row ${rowId}. Read the rows with assembly.billOfMaterials().`);
    // Reading the table waited on Onshape: the edit goes only to the Assembly and workspace asked for.
    const here = () => {
      try {
        return (use('documentModel') as Model).get('workspaceId') === workspaceId && assemblyId() === elementId;
      } catch {
        return false;
      }
    };
    if (!here() || keptFor(use('billOfMaterials') as object) !== read.kept) throw fail('wrong-place', 'Another tab or workspace opened before the part number was sent, so nothing was changed.');
    if (rowOf(row).partNumber === value) return rowOf(row);
    const cell = row.columnIdToCell?.[partNumber];
    if (!cell || typeof cell.clone !== 'function') throw new RangeError(`${String(row.name)} has no part number Onshape lets you set here.`);
    // The row's own cell with the new value, as the table sends a typed cell.
    const changed = cell.clone();
    changed.parameter.value = value;
    const edit = Object.assign(new (messageClass('ui.billofmaterials.GBTUiBillOfMaterialsTableEdit'))(), { elementId });
    edit.edits = [Object.assign(new (messageClass('ui.GBTUiTableChangeCell'))(), { tableNodeId: latest().nodeId, rowId, columnId: partNumber, cell: changed })];
    edit.editDescription = (edit as unknown as { constructEditMessage(what: string, detail: string): string }).constructEditMessage('Edit table', '');
    const answer = ((await ask(use('billOfMaterials'), edit, 'The part number may still change: read it again with assembly.billOfMaterials.')) ?? {}) as { metadataUpdateStatus?: unknown };
    if (answer.metadataUpdateStatus !== 1) throw fail('rejected', 'Onshape did not set the part number.');
    // The server pushes the table again with the new number.
    const shows = () => {
      if (!here()) throw fail('failed', 'Another tab or workspace opened before Onshape showed the part number, so cadflow cannot tell whether it changed. Read it again with assembly.billOfMaterials.');
      const now = find(latest());
      return now !== undefined && rowOf(now).partNumber === value;
    };
    if (!(await until(shows, showsWithin))) throw fail('failed', 'Onshape set the part number but did not show it in time. Read it again with assembly.billOfMaterials.');
    return rowOf(find(latest())!);
  }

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
  const variableOf = (row: Row) => ({ name: row.Id, type: cellText(row, 'variableType').toLowerCase(), expression: cellText(row, 'value'), description: cellText(row, 'description') });
  // What every change to a Variable Studio starts from: the studio and workspace asked for, its
  // table read afresh, and whether they are still the ones on screen. Each wait on Onshape may end
  // with another tab or workspace open: every write goes only to the studio and workspace asked
  // for, on the connection read from.
  async function studioAsked(args: Any) {
    const { workspaceId, elementId: asked } = args;
    const model = use('documentModel') as Model;
    if (typeof workspaceId !== 'string' || typeof asked !== 'string') throw fail('wrong-place', 'No Variable Studio was open when the variable was asked for, so nothing was changed.');
    if (model.get('workspaceId') !== workspaceId) throw fail('wrong-place', 'Another workspace opened in this tab before the variable was sent, so nothing was changed.');
    // Any other tab on screen now, a Variable Studio or not, is the wrong place.
    const onScreen = model.getActiveElement() as { get(key: string): unknown } | null;
    if (!onScreen || String(onScreen.get('elementId')) !== asked) throw fail('wrong-place', 'Another tab opened before the variable was sent, so nothing was changed.');
    const { elementId, name: tabName } = studioId();
    if (model.get('canEdit') !== true) throw fail('cannot-edit', 'You can only view this document, so cadflow cannot change its variables.');
    const read = await pushed(variableTable, elementId);
    const latest = () => read.kept.tables.get(`${variableTable.data} ${elementId}`)!;
    const here = () => {
      try {
        return (use('documentModel') as Model).get('workspaceId') === workspaceId && studioId().elementId === elementId && keptFor(use('variableTable') as object) === read.kept;
      } catch {
        return false;
      }
    };
    const find = (name: string) => latest().tableRows.find((r) => r.Id === name);
    const names = () => latest().tableRows.map((r) => r.Id).join(', ') || 'none';
    // The answer of an edit the table sends, which says whether Onshape took it.
    const send = async (message: Any, what: string) => {
      const answer = ((await ask(use('variableTable'), message, what)) ?? {}) as { message?: unknown; allEditsFailed?: unknown };
      if (answer.allEditsFailed === true) throw fail('rejected', `Onshape refused it: ${String(answer.message || 'nothing was changed')}`);
      return typeof answer.message === 'string' ? answer.message : '';
    };
    // Waits for what the table shows, failing if another tab or workspace opened meanwhile.
    const showing = async (look: () => boolean, what: string) => {
      const shows = () => {
        if (!here()) throw fail('failed', `Another tab or workspace opened before Onshape showed ${what}, so cadflow cannot tell what it is. Read it again with variableStudio.variables.`);
        return look();
      };
      if (!(await until(shows, showsWithin))) throw fail('failed', `Onshape did not show ${what} in time. Read it again with variableStudio.variables.`);
    };
    const edit = (rowId: string, columnId: string, cell: Any) => {
      if (typeof latest().nodeId !== 'string') throw shapeless();
      const message = Object.assign(new (messageClass('partstudio.GBTUiVariableTableEditCells'))(), { elementId, referenceId: 'localVariableTable', edit: null });
      message.edits = [Object.assign(new (messageClass('ui.GBTUiTableChangeCell'))(), { tableNodeId: latest().nodeId, rowId, columnId, cell })];
      message.editDescription = `Edit table: ${tabName}`;
      return message;
    };
    return { elementId, tabName, here, find, names, send, showing, edit };
  }
  type Studio = Awaited<ReturnType<typeof studioAsked>>;
  // The Variable Feature that sets `name`, once it was built as `type` with `text`: Onshape pushes
  // the table before the feature rebuilds.
  const built = (name: string, text: string, type: string) =>
    (((use('documentModel') as Model).getActiveElement() as { nodes?: { get(key: string): unknown }[] } | null)?.nodes ?? []).find((n) => {
      const parameters = (n.get('featureMsg') as { parameters?: { parameterId?: string; value?: unknown; expression?: unknown }[] } | undefined)?.parameters ?? [];
      // A length variable holds its expression in lengthValue, an angle in angleValue, and so on.
      const typed = `${type.toLowerCase()}Value`;
      return (
        n.get('featureType') === 'assignVariable' &&
        parameters.some((p) => p.parameterId === 'name' && p.value === name) &&
        parameters.some((p) => p.parameterId === 'variableType' && p.value === type) &&
        parameters.some((p) => p.parameterId === typed && p.expression === text)
      );
    });
  const why = (feature: { get(key: string): unknown }) => String(feature.get('regenErrorMsg') || 'it fails to build').replace(/\.+$/, '');
  // The row's own value cell with an expression, as the table sends a typed cell. Answers the
  // feature it built, which may fail.
  async function sendExpression(studio: Studio, name: string, text: string, after: string, code: 'wrong-place' | 'failed') {
    if (!studio.here()) throw fail(code, `Another tab or workspace opened ${after}, so nothing more was changed.`);
    const cell = studio.find(name)?.columnIdToCell?.value;
    if (!cell || typeof cell.clone !== 'function') throw new RangeError(`#${name} is measured or read from a table, so it has no expression to set.`);
    const changed = cell.clone();
    changed.parameter.expression = text;
    const answer = await studio.send(studio.edit(name, 'value', changed), `#${name} may still change: read it again with variableStudio.variables.`);
    if (answer) throw fail('rejected', `Onshape refused it: ${answer}`);
    const type = () => cellText(studio.find(name) ?? ({} as Row), 'variableType');
    await studio.showing(() => {
      const now = studio.find(name);
      return now !== undefined && cellText(now, 'value') === text && built(name, text, type()) !== undefined;
    }, `#${name} as ${text}`);
    return built(name, text, type())!;
  }
  const isName = (name: unknown): name is string => typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(name);
  const isExpression = (expression: unknown): expression is string => typeof expression === 'string' && expression.trim() !== '' && expression.length <= 500;
  async function setVariable(args: Any): Promise<unknown> {
    const { name, expression } = args;
    if (typeof name !== 'string' || !name || name.startsWith('#')) throw new RangeError('Give setVariable the name of a variable without its #, such as width.');
    if (!isExpression(expression)) throw new RangeError("Give setVariable the variable's expression, such as '40 mm'.");
    const studio = await studioAsked(args);
    const row = studio.find(name);
    if (!row) throw fail('not-found', `${studio.tabName} has no variable ${name}. Its variables are ${studio.names()}.`);
    if (cellText(row, 'value') === expression.trim()) {
      // Already so: nothing is sent, but an expression Onshape cannot build is no success. The
      // feature may still be rebuilding with what the table shows.
      const rebuilt = () => {
        if (!studio.here()) throw fail('failed', `Another tab or workspace opened while #${name} was read, so cadflow cannot tell whether it builds.`);
        return built(name, expression.trim(), cellText(row, 'variableType')) !== undefined;
      };
      if (!(await until(rebuilt, showsWithin))) throw fail('failed', `Onshape did not build #${name} with ${expression.trim()} in time. Read it again with variableStudio.variables.`);
      const feature = built(name, expression.trim(), cellText(row, 'variableType'))!;
      if (feature.get('hasRegenError') === 3) throw fail('rejected', `#${name} is ${expression.trim()} already, and Onshape cannot build it: ${why(feature)}.`);
      return variableOf(row);
    }
    const was = cellText(row, 'value');
    // Onshape takes an expression it cannot read and leaves the variable's feature failing: that one
    // is set back to what it was and refused. The setting back is a second entry in the undo list.
    const feature = await sendExpression(studio, name, expression.trim(), 'before the variable was sent', 'wrong-place');
    if (feature.get('hasRegenError') === 3) {
      // Onshape's reason, read before the setting back rebuilds the feature.
      const reason = why(feature);
      const back = await sendExpression(studio, name, was, `before #${name} was set back to ${was}`, 'failed');
      const still = back.get('hasRegenError') === 3 ? ` It still fails: ${why(back)}.` : '';
      throw fail('rejected', `Onshape could not use ${expression.trim()} for #${name}: ${reason}. It is ${was} again.${still}`);
    }
    return variableOf(studio.find(name)!);
  }
  // Deletes the Variable feature that sets `name`, as the table's Delete does. Onshape answers the
  // same for a feature it does not have, so it counts as done only once the row is gone.
  async function sendDelete(studio: Studio, name: string, after: string, code: 'wrong-place' | 'failed') {
    const feature = (studio.find(name) as { rowMetadata?: { lastWritingFeatureNodeId?: unknown } } | undefined)?.rowMetadata?.lastWritingFeatureNodeId;
    if (typeof feature !== 'string' || !feature) throw shapeless();
    if (!studio.here()) throw fail(code, `Another tab or workspace opened ${after}, so nothing more was changed.`);
    const message = Object.assign(new (messageClass('partstudio.GBTUiVariableTableDeleteVariable'))(), { elementId: studio.elementId, referenceId: 'localVariableTable', variableFeatureNodeId: feature, editDescription: `Delete variable ${name}` });
    const answer = await studio.send(message, `#${name} may still be deleted: read the variables again with variableStudio.variables.`);
    if (answer) throw fail('rejected', `Onshape refused it: ${answer}`);
    await studio.showing(() => studio.find(name) === undefined, `#${name} gone`);
  }
  const typeNames: Record<string, string> = { length: 'LENGTH', angle: 'ANGLE', number: 'NUMBER', any: 'ANY' };
  async function addVariable(args: Any): Promise<unknown> {
    const { name, expression, type = 'length' } = args;
    if (!isName(name)) throw new RangeError('Give addVariable a name without its #, of letters, digits and _, not starting with a digit, such as width.');
    if (!isExpression(expression)) throw new RangeError("Give addVariable the variable's expression, such as '40 mm'.");
    if (typeof type !== 'string' || !Object.hasOwn(typeNames, type)) throw new RangeError(`Give addVariable a type of ${Object.keys(typeNames).join(', ')}, or none for a length.`);
    const studio = await studioAsked(args);
    // Onshape renames a new variable whose name is taken: cadflow refuses it instead.
    if (studio.find(name)) throw new RangeError(`${studio.tabName} has a variable ${name} already: set it with setVariable.`);
    if (!studio.here()) throw fail('wrong-place', 'Another tab or workspace opened before the variable was sent, so nothing was changed.');
    // A new row, as typing a name in the table's last row makes: a length with no expression.
    const add = Object.assign(new (messageClass('partstudio.GBTUiVariableTableAddVariables'))(), { elementId: studio.elementId, referenceId: 'localVariableTable', names: [name], editDescription: `Create variable ${name} from variable table` });
    const answer = await studio.send(add, `#${name} may still be added: read the variables with variableStudio.variables.`);
    if (answer) throw fail('failed', `Onshape answered: ${answer} Read the variables again with variableStudio.variables.`);
    await studio.showing(() => studio.find(name) !== undefined, `#${name}`);
    // From here a variable Onshape refuses its type or expression, or cannot build, is taken out
    // again, so a refused add leaves nothing behind.
    const takeOut = async (reason: string): Promise<never> => {
      await sendDelete(studio, name, `before #${name} was taken out again`, 'failed');
      throw fail('rejected', `${reason.replace(/\.?$/, '.')} #${name} was taken out again.`);
    };
    let feature: { get(key: string): unknown };
    try {
      if (type !== 'length') {
        const cell = studio.find(name)!.columnIdToCell?.variableType;
        if (!cell || typeof cell.clone !== 'function') throw shapeless();
        const changed = cell.clone();
        changed.parameter.value = typeNames[type];
        if (!studio.here()) throw fail('failed', `Another tab or workspace opened before #${name} was made ${type}, so nothing more was changed.`);
        const refused = await studio.send(studio.edit(name, 'variableType', changed), `#${name} may still change: read it again with variableStudio.variables.`);
        if (refused) throw fail('rejected', `Onshape refused it: ${refused}`);
        await studio.showing(() => cellText(studio.find(name) ?? ({} as Row), 'variableType') === typeNames[type], `#${name} as ${type}`);
      }
      feature = await sendExpression(studio, name, expression.trim(), `before #${name} was given ${expression.trim()}`, 'failed');
    } catch (error) {
      if (error instanceof Failure && (error as Failure & { code: string }).code === 'rejected') return takeOut(error.message);
      throw error;
    }
    if (feature.get('hasRegenError') === 3) return takeOut(`Onshape could not use ${expression.trim()} for #${name}: ${why(feature)}.`);
    return variableOf(studio.find(name)!);
  }
  async function deleteVariable(args: Any): Promise<unknown> {
    const { name } = args;
    if (typeof name !== 'string' || !name || name.startsWith('#')) throw new RangeError('Give deleteVariable the name of a variable without its #, such as width.');
    const studio = await studioAsked(args);
    if (!studio.find(name)) throw fail('not-found', `${studio.tabName} has no variable ${name}. Its variables are ${studio.names()}.`);
    await sendDelete(studio, name, 'before the variable was sent', 'wrong-place');
    return undefined;
  }
  async function addVariableStudio(args: Any): Promise<unknown> {
    const model = use('documentModel') as Model & { getElements(): { get(key: string): unknown }[] };
    if (typeof args.workspaceId !== 'string') throw fail('wrong-place', 'No workspace was open when the Variable Studio was asked for, so nothing was made.');
    if (model.get('workspaceId') !== args.workspaceId) throw fail('wrong-place', 'Another workspace opened in this tab before the Variable Studio was made, so nothing was made.');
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
  // Onshape's refusal by its status, the same for every service a read asks.
  const refusal = (error: unknown, what: string) => {
    const status = (error as { status?: unknown } | null)?.status;
    const said = (error as { error?: { message?: unknown } } | null)?.error?.message ?? (error instanceof Error ? error.message : undefined);
    if (status === 429) return fail('busy', 'Onshape says this account has asked too much for now. Try again in a while.');
    if (status === 403 || status === 404) return fail('not-allowed', `The person cannot open ${what}, or it does not exist.`);
    return fail('rejected', `Onshape refused to read ${what}: ${typeof said === 'string' ? said.replace(/\.$/, '') : `status ${String(status)}`}.`);
  };
  const served = (observable: () => unknown, what: string): Promise<unknown> =>
    bounded(
      () =>
        new Promise((resolve, reject) =>
          (observable() as { subscribe(o: { next(v: unknown): void; error(e: unknown): void }): unknown }).subscribe({ next: resolve, error: (error: unknown) => reject(refusal(error, what)) }),
        ),
      `It read nothing of ${what}.`,
    );
  async function findDocuments(args: Any): Promise<unknown> {
    if (args.search !== undefined && typeof args.search !== 'string') throw new RangeError('search is the text to look for, such as "bracket".');
    const limit = args.limit ?? 20;
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('limit is how many documents to answer, from 1 to 100.');
    const search = typeof args.search === 'string' ? args.search.trim() : '';
    // The Insert dialog's own query: the documents with something to insert, newest change first.
    const query: Any = { offset: 0, limit, filter: 0, includeParts: true, includeAssemblies: true, includeNonEmptyPartStudios: true, ...(search ? { q: search } : {}) };
    const services = use('documentServices') as Any;
    const answer = (await served(() => call(services, 'queryDocumentsForInsertables', query), 'the list of documents')) as { items?: Any[] };
    return (answer.items ?? [])
      .filter((item) => item.resourceType === 'document')
      .map((item) => {
        const latest = item.recentVersion as Any | null | undefined;
        return { id: String(item.id), name: String(item.name), modifiedAt: String(item.modifiedAt), latestVersion: latest ? { id: String(latest.id), name: String(latest.name) } : null };
      });
  }
  async function versionsOf(args: Any): Promise<unknown> {
    if (!isId(args.document)) throw new RangeError('document is a document id, 24 letters and digits as in its address after /documents/.');
    const services = use('documentServices') as Any;
    const answer = (await served(() => call(services.DocumentVersionResource, 'query', { documentId: args.document, offset: 0 }), 'that document')) as Any[] | { items?: Any[] };
    return (Array.isArray(answer) ? answer : (answer.items ?? [])).map((v) => ({ id: String(v.id), name: String(v.name), createdAt: String(v.createdAt), description: String(v.description ?? '') }));
  }
  async function contentsOf(args: Any): Promise<unknown> {
    if (!isId(args.document)) throw new RangeError('document is a document id, 24 letters and digits as in its address after /documents/.');
    if (!isId(args.version)) throw new RangeError('version is a version id of that document, 24 letters and digits, as documents.versions answers it.');
    const { insertables, encoding } = use('insertables') as { insertables: Any; encoding: Any };
    const filter = { includeParts: true, includeAssemblies: true, includePartStudios: true };
    const what = 'that version';
    type Offer = Any & { getMessageName(): string; element?: { elementId?: unknown; name?: unknown }; children?: Offer[] };
    const read = async (...more: unknown[]) =>
      ((call(insertables, 'restResponseToWebsocketResponse', await served(() => call(insertables, 'getInsertables', args.document, 'v', args.version, filter, ...more), what)) as { contents?: Offer[] }).contents ?? []);
    const partsIn = (offers: Offer[]): { id: string; name: string }[] =>
      offers.flatMap((o) => [...(o.getMessageName() === 'ui.document.GBTUiInsertablePart' ? [{ id: String(o.deterministicId), name: String(o.partName) }] : []), ...partsIn(o.children ?? [])]);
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
      const unitWords: Record<string, string> = { millimeter: 'mm', centimeter: 'cm', meter: 'm', inch: 'in', foot: 'ft', yard: 'yd', degree: 'deg', radian: 'rad' };
      const values = inputs.map((input) => {
        const kind = input.getMessageName().replace('bsedit.GBTMConfigurationParameter', '');
        const range = (input.rangeAndDefault ?? {}) as { units?: string; defaultValue?: number };
        // A quantity as a change sets one: by its expression and units, which Onshape works out.
        const parameterId = input.parameterId;
        if (kind === 'Enum') return make('bsedit.GBTMParameterEnum', { parameterId, enumName: input.enumName, value: input.defaultValue, namespace: '' });
        if (kind === 'Quantity') {
          if (!Number.isFinite(range.defaultValue)) throw fail('not-available', `Onshape gave ${String(input.parameterName)} in ${name} without its default, so cadflow cannot ask for its parts in the default configuration.`);
          const units = range.units ?? '';
          return make('bsedit.GBTMParameterQuantity', { parameterId, units, isInteger: input.quantityType === 1, expression: `${String(range.defaultValue)} ${unitWords[units] ?? units}`.trim() });
        }
        if (kind === 'Boolean' || kind === 'String') return make(`bsedit.GBTMParameter${kind}`, { parameterId, value: input.defaultValue });
        // A kind of input cadflow does not know could be encoded wrong.
        throw fail('not-available', `${String(input.parameterName)} in ${name} is a kind of input cadflow does not know (${kind}), so it cannot ask for its parts.`);
      });
      const encoded = () => Promise.resolve(call(encoding, 'encodeElementBTMConfiguration', args.document, elementId, values, true)).catch((error: unknown) => Promise.reject(refusal(error, what)));
      const configuration = await bounded(encoded, `It read nothing of ${what}.`);
      const own = (await read(elementId, configuration)).filter((o) => o.element?.elementId === elementId);
      tabs.push({ elementId, name, type: 'partStudio', parts: partsIn(own) });
    }
    return tabs;
  }

  // Every Feature Studio's text, from any tab: a search that matches the whole of each studio's text,
  // so its one match is the text. A studio with no text has no match.
  async function featureStudios(): Promise<unknown> {
    const model = use('documentModel') as Model & { getElements(): { get(key: string): unknown }[] };
    const connection = use('featureStudioSearch');
    // The studios there are as the search goes: one added while it waits was not searched.
    const studios = model.getElements().filter((tab) => tab.get('elementType') === 3);
    const search = Object.assign(new (messageClass('ui.featurescript.GBTUiFSSearchRequest'))(), { searchString: '[\\s\\S]+', regularExpression: true, caseSensitive: true });
    const answer = ((await ask(connection, search, 'Read the Feature Studios again.')) ?? {}) as { complete?: unknown; elementIdToMatches?: Record<string, { startIndex?: unknown; endIndex?: unknown; matchingLines?: unknown }[]> };
    if (answer.complete !== true) throw fail('failed', "Onshape's search did not reach every Feature Studio.");
    return studios.map((tab) => {
      const elementId = String(tab.get('elementId'));
      const name = String(tab.get('name'));
      const matches = answer.elementIdToMatches?.[elementId] ?? [];
      if (matches.length === 0) return { elementId, name, text: '' };
      const [match] = matches;
      const text = match?.matchingLines;
      // One match from the start, as long as the text it holds: anything else is part of the text.
      if (matches.length !== 1 || match?.startIndex !== 0 || typeof text !== 'string' || match.endIndex !== text.length) throw fail('failed', `Onshape's search answered only part of ${name}'s text.`);
      return { elementId, name, text };
    });
  }

  // The record is of the document Onshape loaded last, so it counts only once it is the one open.
  function documentName(): string {
    const current = call(use('documentProperties'), 'getCurrentDocument') as { id?: unknown; name?: unknown } | null;
    if (!current || current.id !== (use('documentModel') as Model).get('documentId')) throw fail('not-available', 'Onshape has not finished opening the document. Ask again in a moment.');
    if (typeof current.name !== 'string') throw fail('not-available', "document.name is off: Onshape's record of the document holds no name. Onshape itself is fine.");
    return current.name;
  }

  // Measurements and mass properties are worked out by Onshape's server, which its Measure and Mass
  // properties tools ask over the tab's connection. Onshape answers in metres, kilograms and
  // radians; the api speaks millimetres and degrees. Rounded to 12 figures, so 60 mm reads as 60.
  const round = (n: number) => Number(n.toPrecision(12));
  const mm = (metres: number) => round(metres * 1e3);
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
  // millimetres from one point to another, a length in millimetres, an angle in degrees or an area.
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
    const answer = ((await ask(connection, message, 'Measure again.')) ?? {}) as { error?: unknown; measurements?: (Any & { measurementType: number; value: number; startPoint?: Vector; endPoint?: Vector })[] };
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
    return measure(use('measure'), elementId, ids.map((id) => Object.assign(new (messageClass('bsedit.GBTMIndividualQuery'))(), { deterministicIds: [id] })), ids.join(', '));
  }
  // The instances at the top of the Assembly, as the 3D view draws them: each one's path starts with
  // it. An Assembly that just opened is drawn a while after its tab shows.
  async function topInstances(elementId: string): Promise<string[]> {
    const drawn = () => (modelView().assemblies as Record<string, { occurrences?: Record<string, unknown> }>)[elementId]?.occurrences;
    if (!(await until(() => drawn() != null, showsWithin))) throw fail('failed', 'Onshape did not show the Assembly in time.');
    return [...new Set(Object.keys(drawn()!).map((path) => path.split('.')[0]!))].filter(Boolean);
  }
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
    const ids = asked.map((given) => (names.some((item) => item.id === given) || !names.some((item) => item.name === given) ? given : oneNamed(given, names, ['instance', 'instances'], 'This Assembly')));
    const known = new Set(await topInstances(elementId));
    const missing = ids.find((id) => !known.has(id));
    if (missing) throw fail('not-found', `The Assembly shows no instance ${missing} at its top or in its folders. A suppressed instance is not shown and counts for nothing. Read the instances with assembly.tree().`);
    return ids;
  };
  async function measureAssembly(args: Any): Promise<unknown> {
    // Each by its instance's id at the top, { instance, id }, or its path from the top, { path, id },
    // as a picked Item has it.
    const named = (text: unknown) => typeof text === 'string' && text !== '';
    const entities = (Array.isArray(args.entities) ? (args.entities as Any[]) : []).map((e) => {
      const { instance, path, id } = (e ?? {}) as Any;
      if (named(id) && path === undefined && named(instance)) return { path: [instance as string], id: id as string };
      if (named(id) && instance === undefined && Array.isArray(path) && path.length > 0 && path.every(named)) return { path: path as string[], id: id as string };
      return null;
    });
    if (entities.length === 0 || entities.includes(null))
      throw new RangeError('Give assembly.measure a list of at least one face, edge or point of an instance, each as { instance, id }, { path, id } or an Item the selection gives.');
    const elementId = String(tabOf(1, 'an Assembly').get('elementId'));
    // Taken before the wait, so the message goes to this tab even if another shows by then.
    const connection = use('measure');
    const given = entities as { path: string[]; id: string }[];
    const tops = await knownInstances(elementId, given.map((e) => e.path[0]!));
    for (const [i, e] of given.entries()) e.path = [tops[i]!, ...e.path.slice(1)];
    const queries = given.map((e) => Object.assign(new (messageClass('assembly.GBTMIndividualQueryWithOccurrence'))(), { path: e.path, deterministicIds: [e.id] }));
    return measure(connection, elementId, queries, given.map((e) => `${e.id} of ${e.path.join(' > ')}`).join(', '));
  }

  // Onshape gives each quantity as its value then the least and most it may be, and the inertia as
  // nine values about the centroid then the least and most of each. With densities and a part with
  // no material, it has no mass and its centroid is nonsense, so the centroid is then asked for
  // again without densities, which gives the centre of volume.
  type MassAnswer = { error?: unknown; massProp: { volume: number[]; surfaceArea: number[]; centroid: number[]; inertia: number[]; mass: number[]; hasMass: boolean }; entitiesMissingMass?: string[] };
  const nothing = { mass: 0, volume: 0, area: 0, centroid: [0, 0, 0], inertia: [[0, 0, 0], [0, 0, 0], [0, 0, 0]], withoutMaterial: [] };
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
      inertia: hasMass ? [[i[0]!, i[1]!, i[2]!], [i[3]!, i[4]!, i[5]!], [i[6]!, i[7]!, i[8]!]].map((row) => row.map(inertia)) : null,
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
    const asked = args.parts === undefined ? parts.map((p) => p.id) : idsOf(args.parts, 'partStudio.massProperties the parts').map((given) => oneNamed(given, parts, ['part', 'parts'], 'This Part Studio'));
    if (asked.length === 0) return nothing;
    return massProperties(connection, (useDensities) => Object.assign(new (messageClass('ui.GBTUiMassPropCall'))(), { elementId, entityIds: asked, useDensities }));
  }
  async function assemblyMass(args: Any): Promise<unknown> {
    const elementId = String(tabOf(1, 'an Assembly').get('elementId'));
    // Taken before the wait, so the message goes to this tab even if another shows by then.
    const connection = use('massProperties');
    const asked = await knownInstances(elementId, args.instances === undefined ? await topInstances(elementId) : idsOf(args.instances, 'assembly.massProperties the instances'));
    if (asked.length === 0) return nothing;
    // Onshape leaves suppressed instances out by itself.
    const occurrences = () => asked.map((id) => Object.assign(new (messageClass('assembly.GBTOccurrence'))(), { path: [id] }));
    return massProperties(connection, (useDensities) => Object.assign(new (messageClass('ui.assembly.GBTUiAssemblyMassPropCall'))(), { elementId, occurrences: occurrences(), useDensities }));
  }

  const functions: Record<string, { needs: string[]; run: (args: Any) => unknown }> = {
    'documents.find': { needs: ['documentServices'], run: findDocuments },
    'documents.versions': { needs: ['documentServices'], run: versionsOf },
    'documents.contents': { needs: ['insertables'], run: contentsOf },
    'document.name': { needs: ['documentModel', 'documentProperties'], run: documentName },
    'partStudio.measure': { needs: ['documentModel', 'measure'], run: measurePartStudio },
    'assembly.measure': { needs: ['documentModel', 'measure'], run: measureAssembly },
    'partStudio.massProperties': { needs: ['documentModel', 'massProperties'], run: partStudioMass },
    'assembly.massProperties': { needs: ['documentModel', 'massProperties'], run: assemblyMass },
    'document.units': { needs: ['documentModel', 'units'], run: () => unitsNow() },
    'document.setUnits': { needs: ['documentModel', 'units', 'unitsMessage', 'connection'], run: setUnits },
    'document.workspaces': { needs: ['documentModel', 'workspaceList'], run: () => workspacesOf((use('documentModel') as Model).get('documentId'), 'document.workspaces') },
    'document.switchWorkspace': { needs: ['documentModel', 'workspaceList', 'navigation'], run: switchWorkspace },
    'assembly.billOfMaterials': { needs: ['documentModel', 'billOfMaterials'], run: async () => {
        const open = tabNames();
        return (await table(assemblyId())).table.tableRows.map((row) => rowOf(row, open));
      } },
    'assembly.setPartNumber': { needs: ['documentModel', 'billOfMaterials'], run: setPartNumber },
    'variableStudio.variables': { needs: ['documentModel', 'variableTable'], run: async () => (await pushed(variableTable, studioId().elementId)).table.tableRows.map(variableOf) },
    'variableStudio.setVariable': { needs: ['documentModel', 'variableTable'], run: setVariable },
    'variableStudio.addVariable': { needs: ['documentModel', 'variableTable'], run: addVariable },
    'variableStudio.deleteVariable': { needs: ['documentModel', 'variableTable'], run: deleteVariable },
    'document.addVariableStudio': { needs: ['documentModel', 'newTab'], run: addVariableStudio },
    'document.featureStudios': { needs: ['documentModel', 'featureStudioSearch'], run: featureStudios },
  };

  return {
    selfTest(commit = true) {
      return Object.keys(pieces).map((piece) => {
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
      const fn = Object.hasOwn(functions, name) ? functions[name]! : null;
      if (!fn) return { error: { code: 'unknown-function', message: `The toolkit has no function named ${name}.` } };
      const missing = fn.needs.find((piece) => off.has(piece) || options.fail.includes(piece));
      if (missing) return { error: { code: 'not-available', message: `${name} is off: Onshape's page has changed and cadflow could not find the ${missing}. Onshape itself is fine.` } };
      const failure = (error: unknown): ToolkitAnswer => {
        if (error instanceof Failure) return { error: { code: (error as Failure & { code: string }).code, message: error.message } };
        if (error instanceof RangeError) return { error: { code: 'invalid-args', message: error.message } };
        if (error instanceof Missing) return { error: { code: 'not-available', message: `${name} is off: cadflow could not find the ${lastMissing}. ${error.message} Onshape itself is fine.` } };
        return { error: { code: 'failed', message: `Onshape refused ${name}: ${error instanceof Error ? error.message : String(error)}` } };
      };
      try {
        const value = fn.run(typeof args === 'object' && args !== null ? (args as Any) : {});
        return value instanceof Promise ? value.then((settled: unknown) => ({ value: settled }), failure) : { value };
      } catch (error) {
        return failure(error);
      }
    },
  };
}

/** The toolkit as the page runtime uses it, with the document's own settings. */
export function withDocument(page: OnshapePage, document: OnshapeDocument): OnshapePage {
  return {
    ready: () => page.ready(),
    place: () => page.place(),
    element: () => page.element(),
    workspace: () => page.workspace(),
    watch: (kind, fn) => page.watch(kind, fn),
    selfTest: (commit) => [...page.selfTest(commit), ...document.selfTest(commit)],
    call: (name, args) =>
      ['document.name', 'document.units', 'document.setUnits', 'document.workspaces', 'document.switchWorkspace', 'document.addVariableStudio', 'document.featureStudios', 'variableStudio.variables', 'variableStudio.setVariable', 'variableStudio.addVariable', 'variableStudio.deleteVariable', 'assembly.billOfMaterials', 'assembly.setPartNumber', 'partStudio.measure', 'assembly.measure', 'partStudio.massProperties', 'assembly.massProperties', 'documents.find', 'documents.versions', 'documents.contents'].includes(name)
        ? document.call(name, args)
        : page.call(name, args),
  };
}
