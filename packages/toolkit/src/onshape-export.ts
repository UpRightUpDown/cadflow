// Exports a Part Studio's parts or an Assembly to a file, as Onshape's Export dialog does. The
// toolkit's code for it, so it names Onshape's internals. docs/internals/02_onshape.md says what it relies on.
//
// Like `onshapePage`, `onshapeExport` runs in the page's own world, copied there as text: it must
// use nothing from outside its own body. It is a function of its own so that a piece only it needs
// turns off only export.

import type { OnshapePage, ToolkitAnswer, ToolkitCheck } from './onshape-page.ts';

export interface OnshapeExport {
  /** Looks for every piece export needs, as `OnshapePage.selfTest` does. */
  selfTest(commit?: boolean): ToolkitCheck[];
  /** Runs `partStudio.export` or `assembly.export`. Any other name answers `unknown-function`. Never throws. */
  call(name: string, args: unknown): ToolkitAnswer | Promise<ToolkitAnswer>;
}

export function onshapeExport(options: { fail: string[] }, root: unknown = globalThis): OnshapeExport {
  type Any = Record<string, unknown>;
  type Observable = { subscribe(observer: unknown): { unsubscribe(): void } | unknown };
  type Response = { data: Blob; headers(name: string): string | null };
  const any = root as Any;
  class Missing extends Error {}
  class Failure extends Error {}
  const fail = (code: string, message: string) => Object.assign(new Failure(message), { code });
  const has = (value: unknown, ...names: string[]) =>
    (typeof value === 'object' || typeof value === 'function') && value !== null && names.every((name) => typeof (value as Record<string, unknown>)[name] === 'function');
  const shapeless = () => new Missing('Found, but not in the shape cadflow expects.');
  const injector = () => ((any.btTs as Any | undefined)?.injector as Any | undefined) ?? {};
  const call = (target: unknown, name: string, ...args: unknown[]) => (target as Record<string, (...a: unknown[]) => unknown>)[name]!(...args);
  // How long Onshape may take to accept a translation, and to make a file: a large Assembly takes minutes.
  const acceptWithin = 60_000;
  const makeWithin = 10 * 60_000;
  // Onshape's page polls its notifications fast for a while after an export is asked for; asking
  // again keeps it polling fast while a translation runs.
  const pollAgainEvery = 2 * 60_000;
  const largest = 50 * 1024 * 1024;
  // Callers stop waiting at 60 s, counted from before the call reached the page, so a little less here.
  // A file ready later may have no one to take it, so its notification stays in Onshape's for the person.
  // Page code that waits longer still gets the file; the notification left over is accepted.
  const callersWait = 55_000;

  // Onshape's names for the formats, and the extension it gives each translated file.
  const formats: Record<string, string> = { stl: 'STL', step: 'STEP', parasolid: 'PARASOLID', iges: 'IGES' };
  const extensions: Record<string, string> = { STEP: 'step', PARASOLID: 'x_t', IGES: 'iges' };
  const stlUnits = ['millimeter', 'centimeter', 'meter', 'inch', 'foot'];
  // What the dialog sends for each STL resolution: Onshape's export tolerances in radians and
  // metres, and its dialog's facet widths, which it keeps in inches.
  const inch = 0.0254;
  const tolerances: Record<string, { angleTolerance: number; chordTolerance: number; minFacetWidth: number }> = {
    coarse: { angleTolerance: 0.2181661564992912, chordTolerance: 24e-5, minFacetWidth: 0.025 * inch },
    medium: { angleTolerance: 0.1090830782496456, chordTolerance: 12e-5, minFacetWidth: 0.01 * inch },
    fine: { angleTolerance: 0.04363323129985824, chordTolerance: 6e-5, minFacetWidth: 0.001 * inch },
  };

  const pieces: Record<string, () => unknown> = {
    documentModel: () => {
      const found = ((((any.btTs as Any | undefined)?.ui as Any | undefined)?.model as Any | undefined)?.document as Any | undefined)?.Model;
      const model = has(found, 'getOpenDocumentModel') ? call(found, 'getOpenDocumentModel') : undefined;
      if (model == null) throw new Missing('Not found.');
      if (!has(model, 'get', 'getActiveElement')) throw shapeless();
      return model;
    },
    // The dialog's own service: it makes the export's address, sends the request for a file made at
    // once, and saves what comes back.
    exportService: () => {
      const found = injector().ExportService as Any | undefined;
      if (found == null) throw new Missing('Not found.');
      if (!has(found, 'makePostExportUrl', 'makeDownloadForeignUrl') || !has(found.$http, 'post', 'get') || !has(found.DownloadService, 'downloadFile', 'downloadURL') || !has(found.CapabilitiesService, 'checkUseDocumentExportSecureEndpointCurrentlyEnabled')) throw shapeless();
      return found;
    },
    // A translation, as the dialog asks for one, the page's event bus, which hands round each poll
    // of notifications, and the notifications' own service, which deletes one the page has used.
    translation: () => {
      const resource = (injector().DocumentPropertyService as Any | undefined)?.DocumentWorkspaceResource;
      const bus = injector().EventBusService;
      const notifications = ((injector().ElementService as Any | undefined)?.UserNotificationsService as Any | undefined)?.UserNotificationsResource;
      if (resource == null || bus == null || notifications == null) throw new Missing('Not found.');
      if (!has(resource, 'translateFormatNew') || !has(bus, 'on', 'broadcast') || !has(notifications, 'delete')) throw shapeless();
      return { resource, bus, notifications };
    },
    // The configuration the tab shows, as the dialog sends it.
    configurations: () => {
      const found = injector().ConfigurationEncodingService;
      if (found == null) throw new Missing('Not found.');
      if (!has(found, 'getCurrentConfigurationEncoding')) throw shapeless();
      return found;
    },
  };
  const off = new Map<string, string>();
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

  // One call to Onshape, bounded: a file Onshape never makes must not hold the package forever.
  const bounded = <T>(start: () => Promise<T>, within: number, what: string): Promise<T> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(fail('failed', `Onshape did not answer in time. ${what}`)), within);
      start().then(
        (value) => (clearTimeout(timer), resolve(value)),
        (error: unknown) => (clearTimeout(timer), reject(error)),
      );
    });
  const once = (observable: unknown): Promise<unknown> =>
    new Promise((resolve, reject) => (observable as Observable).subscribe({ next: resolve, error: reject }));
  // Onshape's reason from a refused request: its JSON, which a request for a file answers as a Blob.
  async function refusal(error: unknown): Promise<Failure> {
    if (error instanceof Failure) return error;
    const e = error as { error?: { message?: unknown }; data?: unknown; status?: unknown; message?: unknown } | null;
    let why = e?.error?.message ?? (e?.data as { message?: unknown } | undefined)?.message;
    if (why === undefined && e?.data instanceof Blob) {
      try {
        why = (JSON.parse(await e.data.text()) as { message?: unknown }).message;
      } catch {
        // Not Onshape's JSON.
      }
    }
    return fail('rejected', `Onshape refused the export: ${String(why ?? e?.status ?? e?.message ?? error)}`);
  }
  // The name Onshape gave the file it sent.
  const nameOf = (response: Response, fallback: string) => {
    const named = /filename\*=UTF-8''([^;]+)/.exec(response.headers('Content-Disposition') ?? '');
    return named ? decodeURIComponent(named[1]!) : fallback;
  };
  async function file(response: Response, fallback: string): Promise<{ name: string; data: string }> {
    if (response.data.size > largest) throw fail('too-large', 'The file is larger than 50 MB.');
    const bytes = new Uint8Array(await response.data.arrayBuffer());
    let binary = '';
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return { name: nameOf(response, fallback), data: btoa(binary) };
  }
  const plain = (html: unknown) => String(html ?? '').replace(/<[^>]*>/g, '').trim();

  async function exportFile(place: 'partStudio' | 'assembly', args: Any): Promise<unknown> {
    const model = use('documentModel') as { get(key: string): unknown; getActiveElement(): { get(key: string): unknown } | null };
    const tab = model.getActiveElement();
    if (!tab || tab.get('elementType') !== (place === 'partStudio' ? 0 : 1)) throw fail('wrong-place', `${place}.export works only in ${place === 'partStudio' ? 'a Part Studio' : 'an Assembly'}, and the tab on screen is not one.`);
    const format = typeof args.format === 'string' ? formats[args.format] : undefined;
    if (!format) throw new RangeError(`Give export a format: ${Object.keys(formats).join(', ')}.`);
    const parts = args.parts;
    if (parts !== undefined) {
      if (place === 'assembly') throw new RangeError('An Assembly is exported whole: give it no parts.');
      if (!Array.isArray(parts) || parts.length === 0 || !parts.every((id) => typeof id === 'string' && /^[A-Za-z0-9]{1,40}$/.test(id))) throw new RangeError("Give parts as a list of part ids, as partStudio.parts gives them, or leave it out for every part.");
    }
    const { units = 'millimeter', resolution = 'medium' } = args;
    if (format !== 'STL' && (args.units !== undefined || args.resolution !== undefined)) throw new RangeError('Only an STL file takes units and a resolution.');
    if (typeof units !== 'string' || !stlUnits.includes(units)) throw new RangeError(`An STL file's units are ${stlUnits.join(', ')}.`);
    if (typeof resolution !== 'string' || !Object.hasOwn(tolerances, resolution)) throw new RangeError(`An STL file's resolution is ${Object.keys(tolerances).join(', ')}.`);
    if (args.save !== undefined && typeof args.save !== 'boolean') throw new RangeError('Give save as true or false.');
    const service = use('exportService') as Any & { $http: Any; DownloadService: Any };
    const encoding = String(call(use('configurations'), 'getCurrentConfigurationEncoding', tab.get('elementId')) ?? '');
    const documentId = String(model.get('documentId'));
    const workspaceId = String(model.get('workspaceId'));
    const elementId = String(tab.get('elementId'));
    const name = String(tab.get('name'));
    const partIds = parts === undefined ? '' : (parts as string[]).join(',');
    // Hidden instances stay out of an Assembly's file, as the dialog leaves them out unless asked.
    const excludeHidden = place === 'assembly';
    const started = Date.now();
    const where = [any.location as Any].map((l) => [String(l.protocol), String(l.hostname), String(l.port)])[0]!;
    const save = args.save === true;

    if (format === 'STL') {
      // The dialog's STL is made at once: its address and request, as its own service makes and sends
      // them. Only the address that answers the file itself is known to cadflow.
      if (call(service.CapabilitiesService, 'checkUseDocumentExportSecureEndpointCurrentlyEnabled') !== true) throw fail('not-available', 'STL export is off: Onshape makes STL files another way, which cadflow does not know. Onshape itself is fine.');
      const address = String(call(service, 'makePostExportUrl', ...where, documentId, elementId, workspaceId, format, String(model.get('microversionId'))));
      const [base, query = ''] = address.split('?', 2);
      const asked = Object.fromEntries(new URLSearchParams(query));
      const t = tolerances[resolution]!;
      const body = {
        ...asked,
        destinationName: name,
        mode: 'binary',
        scale: '1.0',
        resolution,
        units,
        grouping: 'true',
        useYAxisAsUp: 'false',
        angleTolerance: String(t.angleTolerance),
        chordTolerance: String(t.chordTolerance),
        minFacetWidth: String(t.minFacetWidth),
        triggerAutoDownload: 'true',
        storeInDocument: 'false',
        linkDocumentId: documentId,
        linkDocumentWorkspaceId: workspaceId,
        configuration: encoding,
        ...(partIds ? { partIds } : {}),
        excludeHiddenEntities: String(excludeHidden),
      };
      let response: Response;
      try {
        response = await bounded(() => call(service.$http, 'post', base, body, { responseType: 'blob' }) as Promise<Response>, makeWithin, 'The file may still download.');
      } catch (error) {
        throw await refusal(error);
      }
      if (!save) return file(response, `${name}.stl`);
      call(service.DownloadService, 'downloadFile', response, () => undefined);
      return { name: nameOf(response, `${name}.stl`) };
    }

    // Every other format is a translation: Onshape makes the file, then tells the page it is ready
    // with a notification for the connection that asked. A connection of its own keeps the page
    // from downloading it, and keeps another export's file from being taken for it.
    const { resource, bus, notifications } = use('translation') as { resource: Any; bus: Any; notifications: Any };
    const connectionId = `cadflow${Math.random().toString(36).slice(2, 12)}`;
    let translationKey = '';
    let settle: (value: { foreignId: string; documentId: string; id: string } | Failure) => void = () => undefined;
    const ready = new Promise<{ foreignId: string; documentId: string; id: string } | Failure>((resolve) => (settle = resolve));
    const subscription = call(call(bus, 'on', 'USER_NOTIFICATIONS_UPDATED'), 'subscribe', (event: unknown) => {
      // Runs inside Onshape's own handling of its notifications: never throws.
      try {
        for (const n of ((event as { notifications?: unknown[] } | null)?.notifications ?? []) as Any[]) {
          const raw = (n.btNotification ?? {}) as Any;
          if (raw.eventKey === `Download:${connectionId}` && typeof n.foreignId === 'string') settle({ foreignId: n.foreignId, documentId: String(n.documentId ?? documentId), id: String(n.id) });
          const stage = (raw.stageResultMap as Any | undefined)?.TRANSLATION;
          if (translationKey && raw.eventKey === translationKey && typeof stage === 'string' && /FAIL/.test(stage)) settle(fail('rejected', `${plain(raw.messageTitle) || 'Export failed'}: ${plain(raw.message)}`));
        }
      } catch {
        // Not a notification cadflow reads.
      }
    }) as { unsubscribe(): void };
    const poll = setInterval(() => call(bus, 'broadcast', 'TRANSLATE_REQUESTED'), pollAgainEvery);
    try {
      // Everything the dialog sends, at the dialog's defaults.
      const body = {
        elementId,
        elementIds: null,
        formatName: format,
        flattenAssemblies: false,
        yAxisIsUp: false,
        triggerAutoDownload: true,
        storeInDocument: false,
        linkDocumentId: documentId,
        linkDocumentWorkspaceId: workspaceId,
        connectionId,
        stepVersionString: format === 'STEP' ? 'AP242' : '',
        stepParasolidPreprocessingOption: 0,
        urdfMeshFormat: 0,
        mergeFastenedComponents: false,
        urdfStlEncoding: 1,
        versionString: '',
        partIds,
        includeExportIds: false,
        exportCompositeConstituentsWithOriginalBodyIds: false,
        grouping: true,
        ignoreExportRulesForContents: true,
        destinationName: name,
        configuration: encoding,
        cloudStorageAccountId: null,
        emailLink: false,
        emailTo: null,
        emailSubject: null,
        emailMessage: null,
        sendCopyToMe: null,
        passwordRequired: null,
        password: null,
        validForDays: null,
        fromUserId: null,
        useIgesCompatibilityMode: false,
        useGltfCompression: false,
        useGlbCompression: false,
        unit: '',
        partsExportFilter: { _serializedByteLength: 0, skipAllMesh: false, skipPartialMesh: false, skipCurves: false },
        excludeHiddenEntities: excludeHidden,
        rhinoVersion: null,
        annotationsFontHeightInMillimeters: null,
        includeDerivedTolerances: false,
        includeJsonData: false,
      };
      let accepted: unknown;
      try {
        accepted = await bounded(() => once(call(resource, 'translateFormatNew', { documentId, wv: 'w', wvId: workspaceId }, body)), acceptWithin, 'Onshape may still make the file.');
      } catch (error) {
        throw await refusal(error);
      }
      translationKey = String((accepted as Any | null)?.translationEventKey ?? '');
      call(bus, 'broadcast', 'TRANSLATE_REQUESTED');
      const done = await bounded(() => ready, makeWithin, 'Onshape may still make the file: it will be in Onshape’s notifications.');
      if (done instanceof Failure) throw done;
      const address = String(call(service, 'makeDownloadForeignUrl', ...where, done.documentId, done.foreignId));
      let answer: { name: string; data?: string };
      if (save) {
        call(service.DownloadService, 'downloadURL', address, () => undefined);
        answer = { name: `${name}.${extensions[format]}` };
      } else {
        let response: Response;
        try {
          response = await bounded(() => call(service.$http, 'get', address, { responseType: 'blob' }) as Promise<Response>, makeWithin, 'Export again.');
        } catch (error) {
          throw await refusal(error);
        }
        answer = await file(response, `${name}.${extensions[format]}`);
      }
      // The page deletes a download notification it used; so does cadflow once the file is in hand,
      // unless the caller may have stopped waiting and the notification is the only way left to it.
      if (Date.now() - started < callersWait) {
        try {
          call(call(notifications, 'delete', { notificationId: done.id }), 'subscribe', { next: () => undefined, error: () => undefined });
        } catch {
          // Left in Onshape's notifications, which is all.
        }
      }
      return answer;
    } finally {
      clearInterval(poll);
      subscription.unsubscribe();
    }
  }

  const functions: Record<string, { needs: string[]; run: (args: Any) => unknown }> = {
    'partStudio.export': { needs: ['documentModel', 'exportService', 'configurations'], run: (args) => exportFile('partStudio', args) },
    'assembly.export': { needs: ['documentModel', 'exportService', 'configurations'], run: (args) => exportFile('assembly', args) },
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
      try {
        return Promise.resolve(fn.run(typeof args === 'object' && args !== null ? (args as Any) : {})).then((value: unknown) => ({ value }), failure);
      } catch (error) {
        return failure(error);
      }
    },
  };
}

/** The toolkit as the page runtime uses it, with export. */
export function withExport(page: OnshapePage, exporter: OnshapeExport): OnshapePage {
  return {
    ready: () => page.ready(),
    place: () => page.place(),
    element: () => page.element(),
    workspace: () => page.workspace(),
    watch: (kind, fn) => page.watch(kind, fn),
    selfTest: (commit) => [...page.selfTest(commit), ...exporter.selfTest(commit)],
    call: (name, args) => (name === 'partStudio.export' || name === 'assembly.export' ? exporter.call(name, args) : page.call(name, args)),
  };
}
