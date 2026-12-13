// Imports a file into the open document, as Onshape's Import dialog does. The toolkit's code for
// it, so it names Onshape's internals. docs/internals/02_onshape.md says what it relies on.
//
// Like `onshapePage`, `onshapeImport` runs in the page's own world, copied there as text: it must
// use nothing from outside its own body. It is a function of its own so that a piece only it needs
// turns off only import.

import type { OnshapePage, ToolkitAnswer, ToolkitCheck } from './onshape-page.ts';

export interface OnshapeImport {
  /** Looks for every piece import needs, as `OnshapePage.selfTest` does. */
  selfTest(commit?: boolean): ToolkitCheck[];
  /** Runs `document.import`. Any other name answers `unknown-function`. Never throws. */
  call(name: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
}

export function onshapeImport(options: { fail: string[] }, root: unknown = globalThis): OnshapeImport {
  type Any = Record<string, unknown>;
  type Subscription = { unsubscribe(): void };
  type Tab = { get(key: string): unknown };
  const any = root as Any;
  class Missing extends Error {}
  class Failure extends Error {}
  const fail = (code: string, message: string) => Object.assign(new Failure(message), { code });
  const has = (value: unknown, ...names: string[]) =>
    (typeof value === 'object' || typeof value === 'function') && value !== null && names.every((name) => typeof (value as Record<string, unknown>)[name] === 'function');
  const shapeless = () => new Missing('Found, but not in the shape cadflow expects.');
  const injector = () => ((any.btTs as Any | undefined)?.injector as Any | undefined) ?? {};
  const call = (target: unknown, name: string, ...args: unknown[]) => (target as Record<string, (...a: unknown[]) => unknown>)[name]!(...args);
  // How long Onshape may take to start the upload, and to upload and translate the file: a large
  // Assembly takes minutes. Callers stop waiting at 60 s; page code that waits longer gets the tabs.
  const startWithin = 60_000;
  const importWithin = 10 * 60_000;
  // Onshape's page polls its notifications fast for a while after an import starts; asking again
  // keeps it polling fast while a translation runs.
  const pollAgainEvery = 2 * 60_000;
  // The translation's tabs reach the page a moment after its notification.
  const tabsWithin = 10_000;
  const largest = 50 * 1024 * 1024;
  // Onshape's upload type for a file imported into a document's workspace.
  const intoDocument = 1;
  // The units the dialog offers a mesh file, by the names it sends.
  const units: Record<string, string> = { millimeter: 'Millimeter', centimeter: 'Centimeter', meter: 'Meter', inch: 'Inch', foot: 'Foot', yard: 'Yard' };
  const choices = ['singlePartStudio', 'units', 'yAxisUp', 'appearances', 'materialDensity', 'composite', 'joinSurfaces', 'igesPostprocessing'];
  const kinds: Record<number, string> = { 0: 'partStudio', 1: 'assembly' };

  const pieces: Record<string, () => unknown> = {
    documentModel: () => {
      const found = ((((any.btTs as Any | undefined)?.ui as Any | undefined)?.model as Any | undefined)?.document as Any | undefined)?.Model;
      const model = has(found, 'getOpenDocumentModel') ? call(found, 'getOpenDocumentModel') : undefined;
      if (model == null) throw new Missing('Not found.');
      if (!has(model, 'get', 'getElements')) throw shapeless();
      return model;
    },
    // The dialog's own service: it uploads the file with the dialog's answers, and its uploads by id.
    uploadService: () => {
      const found = injector().UploadService as Any | undefined;
      if (found == null) throw new Missing('Not found.');
      if (!has(found, 'uploadFilesWithImportOptions', 'getPrespecifiedUnit') || !has(found.TranslationOptionsService, 'someFilesCanSpecifyUnits') || typeof found.uploadsById !== 'object' || found.uploadsById === null) throw shapeless();
      return found;
    },
    // The page's event bus, which tells of each upload and hands round each poll of notifications.
    eventBus: () => {
      const found = injector().EventBusService;
      if (found == null) throw new Missing('Not found.');
      if (!has(found, 'on', 'broadcast')) throw shapeless();
      return found;
    },
  };
  const off = new Map<string, string>();
  let lastMissing = '';
  // One import at a time: an import knows its tabs as the ones that were not there before it, so
  // two at once would each count the other's. An import that timed out may still finish in Onshape
  // and add its tabs, so the next one also waits for it to end, up to the same time again.
  let queue: Promise<unknown> = Promise.resolve();
  let lingering: Promise<unknown> = Promise.resolve();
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

  const plain = (html: unknown) => String(html ?? '').replace(/<[^>]*>/g, '').trim();
  const tabsOf = (model: { getElements(): Tab[] }) => model.getElements().map((tab) => ({ elementId: String(tab.get('elementId')), name: String(tab.get('name')), type: Number(tab.get('elementType')) }));

  function bytesOf(data: unknown): Uint8Array<ArrayBuffer> {
    if (typeof data !== 'string' || data.length === 0) throw new RangeError("Give the file's contents in base64 as file.data.");
    // Three bytes for every four characters, so a file over the limit is refused before decoding.
    if ((data.length / 4) * 3 > largest + 3) throw fail('too-large', 'The file is larger than 50 MB.');
    let binary: string;
    try {
      binary = atob(data);
    } catch {
      throw new RangeError('file.data is not base64.');
    }
    if (binary.length > largest) throw fail('too-large', 'The file is larger than 50 MB.');
    const bytes = new Uint8Array(binary.length);
    for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
    return bytes;
  }

  async function importFile(args: Any): Promise<unknown> {
    const given = args.file as Any | undefined;
    if (typeof given !== 'object' || given === null || typeof given.name !== 'string' || given.name.trim() === '' || given.name.length > 255) throw new RangeError("Give the file as { name, data }: its name, such as 'bracket.step', and its contents in base64.");
    const name = given.name;
    const unknown = Object.keys(args).find((key) => key !== 'file' && key !== 'workspaceId' && !choices.includes(key));
    if (unknown) throw new RangeError(`Import takes no ${unknown}. It takes ${choices.join(', ')}.`);
    for (const key of choices) if (key !== 'units' && args[key] !== undefined && typeof args[key] !== 'boolean') throw new RangeError(`Give ${key} as true or false.`);
    if (args.singlePartStudio === true && (args.composite === true || args.joinSurfaces === true)) throw new RangeError('A file combined into a single Part Studio takes neither composite nor joinSurfaces, as in the dialog.');
    const bytes = bytesOf(given.data);
    const model = use('documentModel') as { get(key: string): unknown; getElements(): Tab[] };
    // The page runtime gives the workspace open when the import was asked for.
    if (typeof args.workspaceId !== 'string') throw fail('wrong-place', 'No workspace was open when the import was asked for, so nothing was imported.');
    if (model.get('workspaceId') !== args.workspaceId) throw fail('wrong-place', 'Another workspace opened in this tab before the file was sent, so nothing was imported.');
    if (model.get('canEdit') !== true) throw fail('cannot-edit', 'You can only view this document, so cadflow cannot import into it.');
    const service = use('uploadService') as Any & { uploadsById: Record<string, { _file?: unknown } | undefined> };
    const bus = use('eventBus');
    const file = new File([bytes], name);
    // Only a mesh file, which carries no units, has the dialog ask for them; the dialog's first
    // choice is Onshape's for the file's kind, or millimetres.
    const mesh = call(service.TranslationOptionsService, 'someFilesCanSpecifyUnits', [file]) === true;
    if (args.units !== undefined && !mesh) throw new RangeError('Only a mesh file, such as STL or OBJ, takes units: any other file says its own.');
    if (args.units !== undefined && (typeof args.units !== 'string' || !Object.hasOwn(units, args.units))) throw new RangeError(`A mesh file's units are ${Object.keys(units).join(', ')}.`);
    const unit = mesh ? (args.units === undefined ? String(call(service, 'getPrespecifiedUnit', [file]) || 'Millimeter') : units[args.units as string]!) : '';
    const documentId = String(model.get('documentId'));
    const workspaceId = String(model.get('workspaceId'));
    const before = new Set(tabsOf(model).map((tab) => tab.elementId));
    let documentName = '';
    try {
      documentName = String((call(injector().DocumentPropertyService, 'getCurrentDocument') as Any | null)?.name ?? '');
    } catch {
      // Only the name Onshape's notification shows.
    }

    // What the dialog answers for a file imported into a document, with the choices it shows set.
    const processingOptions = {
      flattenAssemblies: args.singlePartStudio === true,
      splitAssemblies: false,
      splitAssembliesIntoElements: false,
      onePartPerDoc: false,
      importAppearances: args.appearances !== false,
      importMaterialDensity: args.materialDensity === true,
      yAxisIsUp: args.yAxisUp === true,
      createComposite: args.composite === true,
      joinAdjacentSurfaces: args.joinSurfaces === true,
      useIGESImportPostProcessing: args.igesPostprocessing === true,
      upgradeFeatureScriptVersion: false,
      preserveSourceIds: false,
      createEmptyStartVersion: false,
      targetWorkspace: 'DEFAULT',
      targetWorkspaceName: '',
      targetWorkspaceDescription: '',
      documentId,
      documentVersions: [],
      unit,
      allowFaultyParts: true,
      importWithinDocument: true,
    };

    // The upload is told of on the bus by an id the service makes, so it is known by its file.
    let uploadId = '';
    let translationKey = '';
    let fileTab = { elementId: '', name };
    let settle: (value: Failure | { link: string } | null) => void = () => undefined;
    const done = new Promise<Failure | { link: string } | null>((resolve) => (settle = resolve));
    let started: () => void = () => undefined;
    const start = new Promise<void>((resolve) => (started = resolve));
    const listen = (event: string, fn: (value: Any) => void) =>
      call(call(bus, 'on', event), 'subscribe', (value: unknown) => {
        // Runs inside Onshape's own handling of its events: never throws.
        try {
          fn((value ?? {}) as Any);
        } catch {
          // Not an event cadflow reads.
        }
      }) as Subscription;
    const subscriptions = [
      listen('FILE_UPLOAD_START', (event) => {
        if (!uploadId && service.uploadsById[String(event.uploadId)]?._file === file) {
          uploadId = String(event.uploadId);
          started();
        }
      }),
      listen('FILE_UPLOAD_ERROR', (event) => {
        if (uploadId && String(event.uploadId) === uploadId) settle(fail('rejected', `Onshape refused the file: ${plain(event.message) || String(event.status ?? 'no reason given')}`));
      }),
      listen('FILE_UPLOAD_SUCCESS', (event) => {
        if (!uploadId || String(event.uploadId) !== uploadId) return;
        fileTab = { elementId: String(event.elementId), name: String((event.response as Any | undefined)?.name ?? name) };
        translationKey = String(event.translationEventKey ?? '');
        // A file Onshape does not translate, such as an image, is done once it is uploaded.
        if (!translationKey) return settle(null);
        call(bus, 'broadcast', 'TRANSLATE_REQUESTED');
      }),
      listen('USER_NOTIFICATIONS_UPDATED', (event) => {
        if (!translationKey) return;
        for (const n of (event.notifications ?? []) as Any[]) {
          const raw = (n?.btNotification ?? n ?? {}) as Any;
          if (raw.eventKey !== translationKey) continue;
          const state = String((raw.upload as Any | undefined)?.state ?? '');
          const stages = Object.values((raw.stageResultMap as Any | undefined) ?? {}).map(String);
          if (/failed/i.test(state) || stages.some((stage) => /FAIL/.test(stage))) settle(fail('rejected', `Onshape could not import the file: ${plain(raw.message) || 'its translation failed.'} Its file tab stays in the document, as Onshape leaves it.`));
          else if (state === 'documentImportSuccess') settle({ link: String(raw.importedDocumentLink ?? '') });
        }
      }),
    ];
    let lingers = false;
    const cleanUp = () => {
      clearInterval(poll);
      for (const timer of timers) clearTimeout(timer);
      for (const subscription of subscriptions) subscription.unsubscribe();
    };
    // An import that ends without its tabs holds the next one until they come, or for the same time again.
    const hold = (until: Promise<unknown>) => {
      lingers = true;
      lingering = until.catch(() => undefined).finally(cleanUp).catch(() => undefined);
    };
    // The tab the notification links to reaches the page a moment later; the rest come with it.
    const arrives = async (link: string | undefined) => {
      const linked = /\/e\/([0-9a-f]{24})/.exec(link ?? '')?.[1];
      const arrived = () => !linked || tabsOf(model).some((tab) => tab.elementId === linked);
      const end = Date.now() + tabsWithin;
      while (!arrived() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 200));
      return arrived();
    };
    const poll = setInterval(() => call(bus, 'broadcast', 'TRANSLATE_REQUESTED'), pollAgainEvery);
    const timers: ReturnType<typeof setTimeout>[] = [];
    const within = <T>(promise: Promise<T>, ms: number, message: string) =>
      Promise.race([promise, new Promise<never>((_, reject) => timers.push(setTimeout(() => reject(fail('failed', message)), ms)))]);
    try {
      call(service, 'uploadFilesWithImportOptions', [file], { documentId, workspaceId, documentName, insideDocument: true, uploadType: intoDocument, processingOptions });
      await within(start, startWithin, 'Onshape did not start the upload in time. Nothing was imported.');
      const ended = await within(done, importWithin, 'Onshape did not finish importing in time. It may still: its notifications say when, and the new tabs appear in the document.').catch((error: unknown) => {
        hold(within(done, importWithin, '').then((late) => (late && !(late instanceof Failure) ? arrives(late.link) : undefined)));
        throw error;
      });
      if (ended instanceof Failure) throw ended;
      if (!(await arrives(ended?.link))) {
        hold(arrives(ended?.link));
        throw fail('failed', 'Onshape finished importing, but its new tabs did not reach this page in time. They may still appear in the document.');
      }
      const made = tabsOf(model).filter((tab) => !before.has(tab.elementId) && tab.elementId !== fileTab.elementId && Object.hasOwn(kinds, tab.type));
      return { file: fileTab, tabs: made.map((tab) => ({ elementId: tab.elementId, name: tab.name, type: kinds[tab.type] })) };
    } finally {
      if (!lingers) cleanUp();
    }
  }

  const functions: Record<string, { needs: string[]; run: (args: Any) => unknown }> = {
    'document.import': { needs: ['documentModel', 'uploadService', 'eventBus'], run: importFile },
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
        return { error: { code: 'failed', message: `${name} failed: ${error instanceof Error ? error.message : String(error)}` } };
      };
      const turn = queue.then(() => fn.run(typeof args === 'object' && args !== null ? (args as Any) : {}));
      queue = turn.catch(() => undefined).then(() => lingering);
      return turn.then((value: unknown) => ({ value }), failure);
    },
  };
}

/** The toolkit as the page runtime uses it, with import. */
export function withImport(page: OnshapePage, importer: OnshapeImport): OnshapePage {
  return {
    ready: () => page.ready(),
    place: () => page.place(),
    element: () => page.element(),
    workspace: () => page.workspace(),
    watch: (kind, fn) => page.watch(kind, fn),
    selfTest: (commit) => [...page.selfTest(commit), ...importer.selfTest(commit)],
    call: (name, args) => (name === 'document.import' ? importer.call(name, args) : page.call(name, args)),
  };
}
