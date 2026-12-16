import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageWorld } from './onshape-base.ts';
import { exportKit } from './onshape-export.ts';

const onshapeExport = (root: unknown, off: string[] = []) => {
  const world = pageWorld(root);
  for (const piece of off) world.off.set(piece, 'Not found.');
  exportKit(world);
  return world;
};

// A stand-in for the parts of Onshape's page its Export dialog uses: the export service and its
// request, the translation it asks for, and the notification that says the file is ready. It tests
// the toolkit's own rules. Whether Onshape's page has these shapes is checked live by the export scenario.

const doc = 'd1';
const ws = 'w1';
const stl = new Uint8Array([0x73, 0x6f, 0x6c, 0x69, 0x64]); // "solid"
const step = new TextEncoder().encode('ISO-10303-21;');
const disposition = (name: string) => `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;

type Listener = (event: unknown) => void;

function page(options: { elementType?: number; secure?: boolean; refuse?: string; limited?: boolean; translation?: 'done' | 'failed' | 'never'; size?: number; noExport?: boolean; fetchAfter?: number } = {}) {
  const posted: { url: string; body: Record<string, unknown>; config: unknown }[] = [];
  const fetched: string[] = [];
  const translated: Record<string, unknown>[] = [];
  const saved: unknown[] = [];
  const downloads: string[] = [];
  const deleted: string[] = [];
  const broadcasts: string[] = [];
  const listeners = new Set<Listener>();
  const answer = (bytes: Uint8Array, name: string) => ({
    status: 200,
    data: new Blob([options.size ? new Uint8Array(options.size) : bytes]),
    headers: (key: string) => (key === 'Content-Disposition' ? disposition(name) : null),
  });
  // Onshape's notifications, as its page hands them round after each poll: another tab's first.
  const notify = (connectionId: string, translationEventKey: string) => {
    const others = { btNotification: { eventKey: 'Download:someone-else' }, connectionId: 'someone-else', foreignId: 'f0', documentId: doc, id: 'n0' };
    const mine =
      options.translation === 'failed'
        ? { btNotification: { eventKey: translationEventKey, stageResultMap: { TRANSLATION: 'FAILURE' }, messageTitle: 'Export failed', message: '<a>Part Studio 1</a> could not be exported.' }, id: 'n2' }
        : { btNotification: { eventKey: `Download:${connectionId}` }, connectionId, foreignId: 'f1', documentId: doc, id: 'n1' };
    for (const listener of listeners) listener({ notifications: [others, mine], response: {} });
  };
  const exportService = {
    $http: {
      post: (url: string, body: Record<string, unknown>, config: unknown) => {
        posted.push({ url, body, config });
        // $http gives a response's headers as a function of the name.
        if (options.limited) return Promise.reject({ status: 429, data: new Blob([]), headers: (key: string) => (key === 'Retry-After' ? '30' : null) });
        return options.refuse ? Promise.reject({ status: 400, data: new Blob([JSON.stringify({ message: options.refuse })]) }) : Promise.resolve(answer(stl, 'Part Studio 1.stl'));
      },
      get: (url: string) => {
        fetched.push(url);
        return new Promise((resolve) => setTimeout(() => resolve(answer(step, 'Part Studio 1.step')), options.fetchAfter ?? 0));
      },
    },
    CapabilitiesService: { checkUseDocumentExportSecureEndpointCurrentlyEnabled: () => options.secure ?? true },
    DownloadService: { downloadFile: (response: unknown) => saved.push(response), downloadURL: (url: string) => downloads.push(url) },
    makePostExportUrl: (protocol: string, host: string, port: string, d: string, e: string, w: string, format: string, microversion: string) =>
      `${protocol}//${host}:${port}/api/documents/d/${d}/w/${w}/e/${e}/exportinternal?format=${format}&microversion=${microversion}`,
    makeDownloadForeignUrl: (protocol: string, host: string, port: string, d: string, foreign: string) => `${protocol}//${host}:${port}/api/documents/d/${d}/foreigndata/${foreign}`,
  };
  const element = { get: (key: string) => ({ elementId: 'e1', elementType: options.elementType ?? 0, name: 'Part Studio 1' })[key] };
  const root = {
    location: { protocol: 'https:', hostname: 'cad.onshape.com', port: '' },
    btTs: {
      ui: { model: { document: { Model: { getOpenDocumentModel: () => ({ get: (key: string) => ({ documentId: doc, workspaceId: ws, microversionId: 'mv1' })[key], getActiveElement: () => element, getElements: () => [element] }) } } } },
      injector: {
        ...(options.noExport ? {} : { ExportService: exportService }),
        ConfigurationEncodingService: { getCurrentConfigurationEncoding: (id: string) => (id === 'e1' ? 'List_1=Default' : '') },
        DocumentPropertyService: {
          DocumentWorkspaceResource: {
            translateFormatNew: (where: Record<string, string>, body: Record<string, unknown>) => ({
              subscribe: ({ next, error }: { next: (v: unknown) => void; error: (e: unknown) => void }) => {
                translated.push({ ...where, ...body });
                if (options.refuse) return setTimeout(() => error({ status: 400, error: { message: options.refuse } }), 5);
                setTimeout(() => next({ translationId: 't1', translationEventKey: 'key1' }), 5);
                if (options.translation !== 'never') setTimeout(() => notify(String(body.connectionId), 'key1'), 20);
              },
            }),
          },
        },
        EventBusService: {
          on: (name: string) => ({
            subscribe: (listener: Listener) => {
              if (name === 'USER_NOTIFICATIONS_UPDATED') listeners.add(listener);
              return { unsubscribe: () => listeners.delete(listener) };
            },
          }),
          broadcast: (name: string) => broadcasts.push(name),
        },
        ElementService: {
          UserNotificationsService: {
            UserNotificationsResource: { delete: ({ notificationId }: { notificationId: string }) => ({ subscribe: ({ next }: { next: (v: unknown) => void }) => (deleted.push(notificationId), next(null)) }) },
          },
        },
      },
    },
  };
  return { root, posted, fetched, translated, saved, downloads, deleted, broadcasts, listeners };
}

const text = (base64: string) => new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));

describe('onshapeExport', () => {
  afterEach(() => vi.useRealTimers());

  it('exports parts to STL with the request Onshape’s dialog sends, and answers the file', async () => {
    const p = page();
    const answer = await onshapeExport(p.root).call('partStudio.export', { format: 'stl', parts: ['JHD', 'JHH'], units: 'inch', resolution: 'fine' });
    expect(answer).toEqual({ value: { name: 'Part Studio 1.stl', data: expect.any(String) } });
    expect(text((answer as { value: { data: string } }).value.data)).toBe('solid');
    expect(p.posted).toHaveLength(1);
    expect(p.posted[0]!.url).toBe('https://cad.onshape.com:/api/documents/d/d1/w/w1/e/e1/exportinternal');
    expect(p.posted[0]!.config).toEqual({ responseType: 'blob' });
    expect(p.posted[0]!.body).toMatchObject({ format: 'STL', microversion: 'mv1', mode: 'binary', units: 'inch', resolution: 'fine', partIds: 'JHD,JHH', configuration: 'List_1=Default', linkDocumentId: doc, linkDocumentWorkspaceId: ws });
    expect(p.saved).toEqual([]);
  });

  it('saves an STL through Onshape’s own download when asked', async () => {
    const p = page();
    expect(await onshapeExport(p.root).call('partStudio.export', { format: 'stl', save: true })).toEqual({ value: { name: 'Part Studio 1.stl' } });
    expect(p.saved).toHaveLength(1);
    // A whole Part Studio names no parts.
    expect(p.posted[0]!.body).not.toHaveProperty('partIds');
    expect(p.posted[0]!.body).toMatchObject({ excludeHiddenEntities: 'false' });
  });

  it('exports an Assembly to STL, leaving hidden instances out as the dialog does', async () => {
    const p = page({ elementType: 1 });
    expect(await onshapeExport(p.root).call('assembly.export', { format: 'stl' })).toMatchObject({ value: { name: 'Part Studio 1.stl' } });
    expect(p.posted[0]!.body).toMatchObject({ excludeHiddenEntities: 'true' });
  });

  it('leaves the notification of a file ready after the caller stopped waiting', async () => {
    vi.useFakeTimers();
    const p = page({ translation: 'never' });
    const answer = onshapeExport(p.root).call('partStudio.export', { format: 'step' });
    await vi.advanceTimersByTimeAsync(61_000);
    const [listener] = p.listeners;
    listener!({ notifications: [{ btNotification: { eventKey: `Download:${String(p.translated[0]!.connectionId)}` }, connectionId: p.translated[0]!.connectionId, foreignId: 'f1', documentId: 'd1', id: 'n1' }] });
    await vi.runAllTimersAsync();
    expect(await answer).toHaveProperty('value');
    expect(p.deleted).toEqual([]);
  });

  it('leaves the notification when the file arrived only after the caller stopped waiting', async () => {
    vi.useFakeTimers();
    const p = page({ translation: 'never', fetchAfter: 20_000 });
    const answer = onshapeExport(p.root).call('partStudio.export', { format: 'step' });
    await vi.advanceTimersByTimeAsync(50_000);
    const [listener] = p.listeners;
    listener!({ notifications: [{ btNotification: { eventKey: `Download:${String(p.translated[0]!.connectionId)}` }, connectionId: p.translated[0]!.connectionId, foreignId: 'f1', documentId: 'd1', id: 'n1' }] });
    await vi.runAllTimersAsync();
    expect(await answer).toHaveProperty('value');
    expect(p.deleted).toEqual([]);
  });

  it('exports to STEP by Onshape’s translation, and answers the file once its own notification comes', async () => {
    const p = page();
    const answer = await onshapeExport(p.root).call('partStudio.export', { format: 'step', parts: ['JHD'] });
    expect(answer).toEqual({ value: { name: 'Part Studio 1.step', data: expect.any(String) } });
    expect(text((answer as { value: { data: string } }).value.data)).toBe('ISO-10303-21;');
    expect(p.translated[0]).toMatchObject({ documentId: doc, wv: 'w', wvId: ws, elementId: 'e1', formatName: 'STEP', partIds: 'JHD', configuration: 'List_1=Default', triggerAutoDownload: true, storeInDocument: false });
    expect(p.broadcasts).toContain('TRANSLATE_REQUESTED');
    // Only its own file: another tab's download is left alone.
    expect(p.fetched).toEqual(['https://cad.onshape.com:/api/documents/d/d1/foreigndata/f1']);
    expect(p.deleted).toEqual(['n1']);
    expect(p.listeners.size).toBe(0);
  });

  it('saves a STEP file through Onshape’s own download when asked', async () => {
    const p = page({ elementType: 1 });
    expect(await onshapeExport(p.root).call('assembly.export', { format: 'parasolid', save: true })).toEqual({ value: { name: 'Part Studio 1.x_t' } });
    // An Assembly's hidden instances stay out, as in the dialog.
    expect(p.translated[0]).toMatchObject({ formatName: 'PARASOLID', partIds: '', excludeHiddenEntities: true });
    expect(p.downloads).toEqual(['https://cad.onshape.com:/api/documents/d/d1/foreigndata/f1']);
    expect(p.fetched).toEqual([]);
  });

  it('passes on Onshape’s refusal', async () => {
    expect(await onshapeExport(page({ refuse: 'No visible parts to export' }).root).call('partStudio.export', { format: 'step', parts: ['ZZZ'] })).toEqual({
      error: { code: 'rejected', message: 'Onshape refused the export: No visible parts to export' },
    });
    expect(await onshapeExport(page({ refuse: 'No visible parts to export' }).root).call('partStudio.export', { format: 'stl', parts: ['ZZZ'] })).toEqual({
      error: { code: 'rejected', message: 'Onshape refused the export: No visible parts to export' },
    });
  });

  it('answers busy with Onshape’s wait when it limits the account', async () => {
    expect(await onshapeExport(page({ limited: true }).root).call('partStudio.export', { format: 'stl' })).toEqual({
      error: { code: 'busy', message: 'Onshape is limiting how often this account exports. Try again in 30 seconds, as Onshape asks.' },
    });
  });

  it('says when Onshape’s translation failed', async () => {
    expect(await onshapeExport(page({ translation: 'failed' }).root).call('partStudio.export', { format: 'step' })).toEqual({
      error: { code: 'rejected', message: 'Export failed: Part Studio 1 could not be exported.' },
    });
  });

  it('stops waiting on a translation that never finishes', async () => {
    vi.useFakeTimers();
    const p = page({ translation: 'never' });
    const answer = onshapeExport(p.root).call('partStudio.export', { format: 'step' });
    await vi.runAllTimersAsync();
    expect(await answer).toMatchObject({ error: { code: 'failed' } });
    expect(p.listeners.size).toBe(0);
  });

  it('refuses a file larger than 50 MB', async () => {
    expect(await onshapeExport(page({ size: 50 * 1024 * 1024 + 1 }).root).call('partStudio.export', { format: 'stl' })).toMatchObject({ error: { code: 'too-large' } });
  });

  it('works only in its own kind of tab, with what it takes', async () => {
    const kit = onshapeExport(page().root);
    expect(await kit.call('assembly.export', { format: 'stl' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await onshapeExport(page({ elementType: 1 }).root).call('assembly.export', { format: 'stl', parts: ['JHD'] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await kit.call('partStudio.export', { format: 'dwg' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await kit.call('partStudio.export', { format: 'step', units: 'inch' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await kit.call('partStudio.export', { format: 'stl', parts: [] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await kit.call('partStudio.export', { format: 'stl', resolution: 'ultra' })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it('is off when Onshape’s export service is missing or works another way', async () => {
    expect(await onshapeExport(page({ noExport: true }).root).call('partStudio.export', { format: 'stl' })).toMatchObject({ error: { code: 'not-available' } });
    // Onshape making STL another way turns off only STL.
    expect(await onshapeExport(page({ secure: false }).root).call('partStudio.export', { format: 'stl' })).toEqual({ error: { code: 'not-available', message: 'STL export is off: Onshape makes STL files another way, which cadflow does not know. Onshape itself is fine.' } });
    expect(await onshapeExport(page({ secure: false }).root).call('partStudio.export', { format: 'step' })).toHaveProperty('value');
    expect(await onshapeExport(page().root, ['translation']).call('partStudio.export', { format: 'step' })).toMatchObject({ error: { code: 'not-available' } });
    expect(onshapeExport(page({ noExport: true }).root).selfTest(false)).toContainEqual(expect.objectContaining({ piece: 'exportService', ok: false }));
  });
});
