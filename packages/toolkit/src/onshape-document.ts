// The document's own settings: its units and which of its workspaces is open, and an Assembly's
// Bill of Materials. The toolkit's code for them, so it names Onshape's internals. docs/internals/02_onshape.md says what it relies on.
//
// Like `onshapePage`, `onshapeDocument` runs in the page's own world, copied there as text: it must
// use nothing from outside its own body. It is a function of its own so that a piece only it needs
// turns off only these functions.

import type { OnshapePage, ToolkitAnswer, ToolkitCheck } from './onshape-page.ts';

export interface OnshapeDocument {
  /** Looks for every piece the document's settings need, as `OnshapePage.selfTest` does. */
  selfTest(commit?: boolean): ToolkitCheck[];
  /**
   * Runs `document.units`, `document.setUnits`, `document.switchWorkspace`,
   * `assembly.billOfMaterials` or `assembly.setPartNumber`. Any other name answers `unknown-function`.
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
      const found = (((btTs()?.ui as Any | undefined)?.controller as Any | undefined)?.documentcontroller as Any | undefined)?.Controller;
      const controller = has(found, 'getOpenDocumentController') ? (call(found, 'getOpenDocumentController') as Any | null) : null;
      if (controller == null) throw new Missing('Not found.');
      if (!has(controller.elementConnection, 'callAndPromise', 'getObservableForMessageType')) throw shapeless();
      return controller.elementConnection;
    },
    // The document's own connection, which the units dialog sends on.
    connection: () => {
      const found = (((btTs()?.ui as Any | undefined)?.controller as Any | undefined)?.documentcontroller as Any | undefined)?.Controller;
      const controller = has(found, 'getOpenDocumentController') ? (call(found, 'getOpenDocumentController') as Any | null) : null;
      if (controller == null) throw new Missing('Not found.');
      if (!has(controller.connection, 'send')) throw shapeless();
      return controller.connection;
    },
    // Onshape's own navigation, which its Versions and history panel uses to open a workspace.
    navigation: () => {
      const found = (btTs()?.injector as Any | undefined)?.StateService;
      if (found == null) throw new Missing('Not found.');
      if (!has(found, 'goToDocumentWorkspace')) throw shapeless();
      return found;
    },
  };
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
    if (model.get('workspaceId') !== workspace) throw fail('failed', 'Another workspace opened in this tab before the units were sent, so nothing was changed.');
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

  async function switchWorkspace(args: Any): Promise<unknown> {
    const workspace = args.workspace;
    if (typeof workspace !== 'string' || !/^[0-9a-f]{24}$/.test(workspace)) throw new RangeError("Give switchWorkspace a workspace's id, 24 letters and digits as in the address after /w/.");
    const before = use('documentModel') as Model;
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
    if (!(await until(opened, showsWithin))) throw fail('failed', 'Onshape did not open the workspace in time.');
    const landed = (use('documentModel') as Model).get('workspaceId');
    // An id the document does not have opens the document's default workspace instead.
    if (landed !== workspace) throw fail('failed', `This document has no workspace ${workspace} you can open, so Onshape opened ${String(landed)}.`);
    return { workspaceId: workspace };
  }

  // The Bill of Materials of the Assembly on screen. Each read asks for it again, as the pane does
  // when it opens, and waits for the table the server pushes for that: the person closing the pane
  // takes the subscription back, so a table kept from before may be stale. cadflow never takes it
  // back itself, which would stop a pane the person has open.
  type Table = { nodeId: string; tableRows: Row[] };
  type Row = { Id: string; name?: string; metadataUpdateHref?: string; columnIdToCell?: Record<string, Any & { clone(): Any & { parameter: Any } }> };
  const partNumber = '57f3fb8efa3416c06701d60f';
  // Kept per connection: each workspace the tab opens has its own, and a table the one before
  // pushes late must not answer a read in this one. `pushes` counts the tables each Assembly has
  // been pushed, so a read waits for one after it asked.
  type Kept = { tables: Map<string, Table>; pushes: Map<string, number>; subscribed: Set<string> };
  const kept = new WeakMap<object, Kept>();
  const keptFor = (connection: object): Kept => {
    const found = kept.get(connection) ?? { tables: new Map(), pushes: new Map(), subscribed: new Set() };
    kept.set(connection, found);
    return found;
  };
  // One call to Onshape, bounded: an unanswered call would hold every later step in the tab.
  const ask = (connection: unknown, message: unknown, what: string): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(fail('failed', `Onshape did not answer in time. ${what}`)), answerWithin);
      let answer: Promise<unknown>;
      try {
        answer = Promise.resolve(call(connection, 'callAndPromise', message));
      } catch (error) {
        clearTimeout(timer);
        return reject(fail('rejected', `Onshape refused it: ${error instanceof Error ? error.message : String(error)}`));
      }
      answer.then(
        (value) => (clearTimeout(timer), resolve(value)),
        (error: unknown) => (clearTimeout(timer), reject(fail('rejected', `Onshape refused it: ${error instanceof Error ? error.message : String(error)}`))),
      );
    });
  const assemblyId = () => {
    const tab = (use('documentModel') as Model).getActiveElement() as { get(key: string): unknown } | null;
    if (!tab || tab.get('elementType') !== 1) throw new RangeError('This works only in an Assembly, and the tab on screen is not one.');
    return String(tab.get('elementId'));
  };
  async function table(elementId: string): Promise<{ table: Table; kept: Kept }> {
    const connection = use('billOfMaterials') as Any;
    const { tables, pushes, subscribed } = keptFor(connection);
    if (!subscribed.has(elementId)) {
      const observable = call(connection, 'getObservableForMessageType', messageClass('ui.billofmaterials.GBTUiBillOfMaterialsTableData'));
      call(observable, 'subscribe', (message: { elementId?: unknown; billOfMaterialsTable?: Table }) => {
        // Runs inside Onshape's message handling: never throws.
        try {
          if (message?.billOfMaterialsTable && (message.elementId === undefined || message.elementId === elementId)) {
            tables.set(elementId, message.billOfMaterialsTable);
            pushes.set(elementId, (pushes.get(elementId) ?? 0) + 1);
          }
        } catch {
          // Not a table this tab asked for.
        }
      });
      subscribed.add(elementId);
    }
    const before = pushes.get(elementId) ?? 0;
    await ask(connection, Object.assign(new (messageClass('ui.billofmaterials.GBTUiBillOfMaterialsTableSubscriptionCall'))(), { elementId, subscribe: true }), 'Read the Bill of Materials again.');
    if (!(await until(() => (pushes.get(elementId) ?? 0) > before, showsWithin))) throw fail('failed', 'Onshape did not send the Bill of Materials in time.');
    return { table: tables.get(elementId)!, kept: keptFor(connection) };
  }
  // A row's part, from the address Onshape keeps its metadata at: its tab, its id and its configuration.
  const rowOf = (row: Row) => {
    const href = String(row.metadataUpdateHref ?? '');
    const [, elementId = '', partId = ''] = /\/e\/([^/]+)\/p\/([^/?]+)/.exec(href) ?? [];
    const configuration = new URL(href, 'https://onshape').searchParams.get('configuration') ?? '';
    const cell = row.columnIdToCell?.[partNumber] as { parameter?: { value?: unknown } } | undefined;
    return {
      id: row.Id,
      name: String(row.name ?? ''),
      partNumber: typeof cell?.parameter?.value === 'string' ? cell.parameter.value : '',
      source: { elementId, partId: decodeURIComponent(partId), configuration: configuration === 'default' ? '' : configuration },
    };
  };
  async function setPartNumber(args: Any): Promise<unknown> {
    const { row: rowId, partNumber: value, workspaceId, elementId: asked } = args;
    if (typeof rowId !== 'string' || !rowId) throw new RangeError("Give setPartNumber a row's id, as billOfMaterials gives it.");
    if (typeof value !== 'string' || value.length > 200) throw new RangeError('Give setPartNumber the part number as text of at most 200 characters.');
    const model = use('documentModel') as Model;
    if (typeof workspaceId !== 'string' || typeof asked !== 'string') throw fail('wrong-place', 'No Assembly was open when the part number was asked for, so nothing was changed.');
    if (model.get('workspaceId') !== workspaceId) throw fail('failed', 'Another workspace opened in this tab before the part number was sent, so nothing was changed.');
    if (model.get('canEdit') !== true) throw fail('cannot-edit', 'You can only view this document, so cadflow cannot change its part numbers.');
    const elementId = assemblyId();
    if (elementId !== asked) throw fail('failed', 'Another tab opened before the part number was sent, so nothing was changed.');
    const find = (t: Table) => t.tableRows.find((r) => r.Id === rowId);
    const read = await table(elementId);
    const { tables } = read.kept;
    const row = find(read.table);
    if (!row) throw new RangeError(`The Bill of Materials has no row ${rowId}. Read the rows with assembly.billOfMaterials().`);
    // Reading the table waited on Onshape: the edit goes only to the Assembly and workspace asked for.
    const here = () => {
      try {
        return (use('documentModel') as Model).get('workspaceId') === workspaceId && assemblyId() === elementId;
      } catch {
        return false;
      }
    };
    if (!here() || keptFor(use('billOfMaterials') as object) !== read.kept) throw fail('failed', 'Another tab or workspace opened before the part number was sent, so nothing was changed.');
    if (rowOf(row).partNumber === value) return rowOf(row);
    const cell = row.columnIdToCell?.[partNumber];
    if (!cell || typeof cell.clone !== 'function') throw new RangeError(`${String(row.name)} has no part number Onshape lets you set here.`);
    // The row's own cell with the new value, as the table sends a typed cell.
    const changed = cell.clone();
    changed.parameter.value = value;
    const edit = Object.assign(new (messageClass('ui.billofmaterials.GBTUiBillOfMaterialsTableEdit'))(), { elementId });
    edit.edits = [Object.assign(new (messageClass('ui.GBTUiTableChangeCell'))(), { tableNodeId: tables.get(elementId)!.nodeId, rowId, columnId: partNumber, cell: changed })];
    edit.editDescription = (edit as unknown as { constructEditMessage(what: string, detail: string): string }).constructEditMessage('Edit table', '');
    const answer = ((await ask(use('billOfMaterials'), edit, 'The part number may still change: read it again with assembly.billOfMaterials.')) ?? {}) as { metadataUpdateStatus?: unknown };
    if (answer.metadataUpdateStatus !== 1) throw fail('rejected', 'Onshape did not set the part number.');
    // The server pushes the table again with the new number.
    const shows = () => {
      if (!here()) throw fail('failed', 'Another tab or workspace opened before Onshape showed the part number, so cadflow cannot tell whether it changed. Read it again with assembly.billOfMaterials.');
      const now = tables.get(elementId) && find(tables.get(elementId)!);
      return now !== undefined && rowOf(now).partNumber === value;
    };
    if (!(await until(shows, showsWithin))) throw fail('failed', 'Onshape set the part number but did not show it in time. Read it again with assembly.billOfMaterials.');
    return rowOf(find(tables.get(elementId)!)!);
  }

  const functions: Record<string, { needs: string[]; run: (args: Any) => unknown }> = {
    'document.units': { needs: ['documentModel', 'units'], run: () => unitsNow() },
    'document.setUnits': { needs: ['documentModel', 'units', 'unitsMessage', 'connection'], run: setUnits },
    'document.switchWorkspace': { needs: ['documentModel', 'navigation'], run: switchWorkspace },
    'assembly.billOfMaterials': { needs: ['documentModel', 'billOfMaterials'], run: async () => (await table(assemblyId())).table.tableRows.map(rowOf) },
    'assembly.setPartNumber': { needs: ['documentModel', 'billOfMaterials'], run: setPartNumber },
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
    call: (name, args) => (['document.units', 'document.setUnits', 'document.switchWorkspace', 'assembly.billOfMaterials', 'assembly.setPartNumber'].includes(name) ? document.call(name, args) : page.call(name, args)),
  };
}
