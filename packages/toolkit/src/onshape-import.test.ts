import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pageWorld } from './onshape-base.ts';
import { importKit } from './onshape-import.ts';

const onshapeImport = (root: unknown, off: string[] = []) => {
  const world = pageWorld(root);
  for (const piece of off) world.off.set(piece, 'Not found.');
  importKit(world);
  return world;
};

// A stand-in for the parts of Onshape's page its Import dialog uses: the upload service, the event
// bus that tells of each upload, and the notification that says the translation ended. It tests the
// toolkit's own rules. Whether Onshape's page has these shapes is checked live by the import scenario.

const doc = 'd1';
const ws = 'w1';
const base64 = (text: string) => btoa(text);

type Listener = (event: unknown) => void;
type Tab = { elementId: string; name: string; elementType: number };

// A tab's id, 24 hex digits as Onshape's are.
const tab = (n: number) => n.toString(16).padStart(24, '0');

function page(
  options: {
    canEdit?: boolean;
    translation?: 'done' | 'failed' | 'never';
    upload?: 'error';
    noUpload?: boolean;
    makes?: Tab[];
    takes?: number[];
    tabLost?: boolean;
    tabsLate?: boolean;
  } = {},
) {
  const uploads: { files: File[]; options: Record<string, unknown> }[] = [];
  const broadcasts: string[] = [];
  const listeners = new Map<string, Set<Listener>>();
  const tabs: Tab[] = [{ elementId: 'e1', name: 'Part Studio 1', elementType: 0 }];
  const uploadsById: Record<string, { _file: File }> = {};
  const emit = (name: string, event: unknown) => {
    for (const listener of listeners.get(name) ?? []) listener(event);
  };
  const model = {
    get: (key: string) => ({ documentId: doc, workspaceId: ws, canEdit: options.canEdit ?? true })[key],
    getElements: () => tabs.map((tab) => ({ get: (key: string) => tab[key as keyof Tab] })),
    // Onshape tells of each tab that reaches the page.
    getNewElementsObservable: () => ({
      subscribe: (listener: Listener) => {
        if (!listeners.has('newElements')) listeners.set('newElements', new Set());
        listeners.get('newElements')!.add(listener);
        return { unsubscribe: () => listeners.get('newElements')!.delete(listener) };
      },
    }),
    // The Part Studio is on screen, as when the person imports.
    getActiveElement: () => ({ get: (key: string) => tabs[0]![key as keyof Tab] }),
  };
  const mesh = (name: string) => /\.(stl|obj|3mf)$/i.test(name);
  const uploadService = {
    uploadsById,
    TranslationOptionsService: { someFilesCanSpecifyUnits: (files: { name: string }[]) => files.some((f) => mesh(f.name)) },
    getPrespecifiedUnit: (files: { name: string }[]) => (files.some((f) => f.name.endsWith('.obj')) ? 'Meter' : ''),
    uploadFilesWithImportOptions(files: File[], given: Record<string, unknown>) {
      uploads.push({ files, options: given });
      const file = files[0]!;
      // Each upload's own ids: the first's are u1, blob1, key1, and the Part Studio tab(2).
      const n = uploads.length;
      const [id, blob, key, made] = [`u${n}`, `blob${n}`, `key${n}`, tab(n + 1)];
      // Another tab's upload first, then this one, as Onshape's bus hands each round to every listener.
      setTimeout(() => emit('FILE_UPLOAD_START', { uploadId: 'u0', fileName: 'other.step' }), 1);
      setTimeout(() => {
        uploadsById[id] = { _file: file };
        emit('FILE_UPLOAD_START', { uploadId: id, fileName: file.name });
      }, 2);
      setTimeout(() => {
        if (options.upload === 'error') return emit('FILE_UPLOAD_ERROR', { uploadId: id, message: 'File is empty', status: 400 });
        tabs.push({ elementId: blob, name: file.name, elementType: 4 });
        const translates = !file.name.endsWith('.png');
        emit('FILE_UPLOAD_SUCCESS', {
          uploadId: id,
          documentId: doc,
          workspaceId: ws,
          elementId: blob,
          translationEventKey: translates ? key : '',
          response: { id: blob, name: file.name },
        });
        if (!translates || options.translation === 'never') return;
        setTimeout(
          () => {
            const failed = options.translation === 'failed';
            // The notification links to the first tab the import made.
            const linked = options.tabLost ? tab(0xfff) : (options.makes?.[0]?.elementId ?? made);
            // The new tabs reach the page with the notification, or a second after it.
            const add = () => {
              const added = options.makes ?? [{ elementId: made, name: file.name.replace(/\.[^.]+$/, ''), elementType: 0 }];
              tabs.push(...added);
              emit('newElements', added);
            };
            if (!failed && !options.tabLost) {
              if (options.tabsLate) setTimeout(add, 1000);
              else add();
            }
            const others = { btNotification: { eventKey: 'someone-else', upload: { state: 'documentImportSuccess' } } };
            const mine = failed
              ? {
                  btNotification: {
                    eventKey: key,
                    upload: { state: 'documentImportFailed' },
                    stageResultMap: { TRANSLATION: 'FAILURE' },
                    message: `${file.name} failed to translate.`,
                  },
                }
              : {
                  btNotification: {
                    eventKey: key,
                    upload: { state: 'documentImportSuccess' },
                    stageResultMap: { TRANSLATION: 'SUCCESS' },
                    message: `<a href='/documents/d1/w/w1/e/${linked}'>${file.name}</a> was translated successfully.`,
                    importedDocumentLink: `/documents/d1/w/w1/e/${linked}`,
                  },
                };
            emit('USER_NOTIFICATIONS_UPDATED', { notifications: [others, mine] });
          },
          options.takes?.[n - 1] ?? 10,
        );
      }, 5);
    },
  };
  const root = {
    btTs: {
      ui: { model: { document: { Model: { getOpenDocumentModel: () => model } } } },
      injector: {
        ...(options.noUpload ? {} : { UploadService: uploadService }),
        DocumentPropertyService: { getCurrentDocument: () => ({ name: 'Robot' }) },
        EventBusService: {
          on: (name: string) => ({
            subscribe: (listener: Listener) => {
              if (!listeners.has(name)) listeners.set(name, new Set());
              listeners.get(name)!.add(listener);
              return { unsubscribe: () => listeners.get(name)!.delete(listener) };
            },
          }),
          broadcast: (name: string) => broadcasts.push(name),
        },
      },
    },
  };
  const listening = () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0);
  return { root, uploads, broadcasts, listening };
}

// The stand-in page answers on timers, which the tests run on a fake clock to the end.
const answered = async <T>(answer: T) => {
  await vi.runAllTimersAsync();
  return answer;
};
// The page runtime adds the workspace open when the package asked.
const run = (p: ReturnType<typeof page>, args: Record<string, unknown>) =>
  answered(onshapeImport(p.root).call('document.import', { workspaceId: ws, ...args }));

describe('onshapeImport', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('imports a file into the open workspace as Onshape’s Import dialog does, and answers the tabs it made', async () => {
    const p = page();
    const answer = await run(p, { file: { name: 'bracket.step', data: base64('ISO-10303-21;') } });
    expect(answer).toEqual({
      value: { file: { elementId: 'blob1', name: 'bracket.step' }, tabs: [{ elementId: tab(2), name: 'bracket', type: 'partStudio' }] },
    });
    expect(p.uploads).toHaveLength(1);
    const [{ files, options }] = p.uploads as [{ files: File[]; options: Record<string, unknown> }];
    expect(files[0]!.name).toBe('bracket.step');
    expect(await files[0]!.text()).toBe('ISO-10303-21;');
    expect(options).toMatchObject({ documentId: doc, workspaceId: ws, documentName: 'Robot', insideDocument: true, uploadType: 1 });
    // The dialog's answers at its defaults, inside a document.
    expect(options.processingOptions).toMatchObject({
      flattenAssemblies: false,
      splitAssemblies: false,
      onePartPerDoc: false,
      importAppearances: true,
      importMaterialDensity: false,
      yAxisIsUp: false,
      createComposite: false,
      joinAdjacentSurfaces: false,
      useIGESImportPostProcessing: false,
      allowFaultyParts: true,
      unit: '',
      documentId: doc,
      importWithinDocument: true,
    });
    expect(p.broadcasts).toContain('TRANSLATE_REQUESTED');
    expect(p.listening()).toBe(0);
  });

  it('imports one file at a time, so each answers only the tabs its own file made', async () => {
    const p = page();
    const kit = onshapeImport(p.root);
    const [first, second] = await answered(
      Promise.all([
        kit.call('document.import', { workspaceId: ws, file: { name: 'a.step', data: base64('x') } }),
        kit.call('document.import', { workspaceId: ws, file: { name: 'b.step', data: base64('x') } }),
      ]),
    );
    expect(first).toEqual({ value: { file: { elementId: 'blob1', name: 'a.step' }, tabs: [{ elementId: tab(2), name: 'a', type: 'partStudio' }] } });
    expect(second).toEqual({ value: { file: { elementId: 'blob2', name: 'b.step' }, tabs: [{ elementId: tab(3), name: 'b', type: 'partStudio' }] } });
  });

  it('answers every Part Studio and Assembly an assembly’s file made', async () => {
    const p = page({
      makes: [
        { elementId: tab(2), name: 'Gearbox parts', elementType: 0 },
        { elementId: tab(0xa2), name: 'Gearbox', elementType: 1 },
      ],
    });
    expect(await run(p, { file: { name: 'Gearbox.step', data: base64('x') } })).toMatchObject({
      value: {
        tabs: [
          { elementId: tab(2), name: 'Gearbox parts', type: 'partStudio' },
          { elementId: tab(0xa2), name: 'Gearbox', type: 'assembly' },
        ],
      },
    });
  });

  it('sends the dialog’s other choices', async () => {
    const p = page();
    await run(p, {
      file: { name: 'a.igs', data: base64('x') },
      singlePartStudio: true,
      yAxisUp: true,
      appearances: false,
      materialDensity: true,
      igesPostprocessing: true,
    });
    expect(p.uploads[0]!.options.processingOptions).toMatchObject({
      flattenAssemblies: true,
      yAxisIsUp: true,
      importAppearances: false,
      importMaterialDensity: true,
      useIGESImportPostProcessing: true,
    });
    const q = page();
    await run(q, { file: { name: 'a.step', data: base64('x') }, composite: true, joinSurfaces: true });
    expect(q.uploads[0]!.options.processingOptions).toMatchObject({ createComposite: true, joinAdjacentSurfaces: true });
  });

  it('gives a mesh file units, as the dialog asks for them', async () => {
    const p = page();
    await run(p, { file: { name: 'cube.stl', data: base64('x') }, units: 'inch' });
    expect(p.uploads[0]!.options.processingOptions).toMatchObject({ unit: 'Inch' });
    // The dialog's own first choice when none is given: millimeters, or meters for OBJ as Onshape has it.
    const q = page();
    await run(q, { file: { name: 'cube.stl', data: base64('x') } });
    expect(q.uploads[0]!.options.processingOptions).toMatchObject({ unit: 'Millimeter' });
    const r = page();
    await run(r, { file: { name: 'cube.obj', data: base64('x') } });
    expect(r.uploads[0]!.options.processingOptions).toMatchObject({ unit: 'Meter' });
  });

  it('answers only the file’s tab for a file Onshape does not translate, such as an image', async () => {
    const p = page();
    expect(await run(p, { file: { name: 'logo.png', data: base64('png') } })).toEqual({ value: { file: { elementId: 'blob1', name: 'logo.png' }, tabs: [] } });
    expect(p.listening()).toBe(0);
  });

  it('says why Onshape could not import the file', async () => {
    const p = page({ translation: 'failed' });
    expect(await run(p, { file: { name: 'broken.step', data: base64('nope') } })).toEqual({
      error: {
        code: 'rejected',
        message: 'Onshape could not import the file: broken.step failed to translate. Its file tab stays in the document, as Onshape leaves it.',
      },
    });
    expect(await run(page({ upload: 'error' }), { file: { name: 'a.step', data: base64('x') } })).toEqual({
      error: { code: 'rejected', message: 'Onshape refused the file: File is empty' },
    });
    expect(p.listening()).toBe(0);
  });

  it('stops waiting on a translation that never finishes', async () => {
    const p = page({ translation: 'never' });
    const answer = run(p, { file: { name: 'big.step', data: base64('x') } });
    await vi.runAllTimersAsync();
    expect(await answer).toMatchObject({ error: { code: 'failed' } });
    expect(p.listening()).toBe(0);
  });

  it('holds the next import until one that timed out ends, so the next does not answer its tabs', async () => {
    // The first finishes a minute after cadflow stops waiting, its tab a second later; the second takes two minutes.
    const p = page({ takes: [11 * 60_000, 2 * 60_000], tabsLate: true });
    const kit = onshapeImport(p.root);
    const first = kit.call('document.import', { workspaceId: ws, file: { name: 'a.step', data: base64('x') } });
    const second = kit.call('document.import', { workspaceId: ws, file: { name: 'b.step', data: base64('x') } });
    await vi.runAllTimersAsync();
    expect(await first).toMatchObject({ error: { code: 'failed' } });
    expect(await second).toEqual({ value: { file: { elementId: 'blob2', name: 'b.step' }, tabs: [{ elementId: tab(3), name: 'b', type: 'partStudio' }] } });
    expect(p.listening()).toBe(0);
  });

  it('fails when the tab Onshape links to never reaches the page', async () => {
    const p = page({ tabLost: true });
    const answer = run(p, { file: { name: 'a.step', data: base64('x') } });
    await vi.runAllTimersAsync();
    expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('did not reach this page') } });
    expect(p.listening()).toBe(0);
  });

  it('takes a file and choices it can send, in a document the person can change', async () => {
    const p = page();
    expect(await run(p, { file: { name: 'a.step', data: base64('x') }, workspaceId: 'w2' })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await run(page({ canEdit: false }), { file: { name: 'a.step', data: base64('x') } })).toMatchObject({ error: { code: 'cannot-edit' } });
    expect(await run(p, {})).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await run(p, { file: { name: '', data: base64('x') } })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await run(p, { file: { name: 'a.step', data: '' } })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await run(p, { file: { name: 'a.step', data: 'not base64!' } })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await run(p, { file: { name: 'a.step', data: base64('x') }, units: 'inch' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await run(p, { file: { name: 'a.stl', data: base64('x') }, units: 'furlong' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await run(p, { file: { name: 'a.step', data: base64('x') }, yAxisUp: 'yes' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await run(p, { file: { name: 'a.step', data: base64('x') }, singlePartStudio: true, composite: true })).toMatchObject({
      error: { code: 'invalid-args' },
    });
    expect(await run(p, { file: { name: 'a.step', data: btoa('x'.repeat(10)) }, color: 'red' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(p.uploads).toEqual([]);
  });

  it('refuses a file larger than 50 MB', async () => {
    const big = btoa(String.fromCharCode(...new Uint8Array(3))).repeat(Math.ceil((50 * 1024 * 1024 + 1) / 3));
    expect(await run(page(), { file: { name: 'a.step', data: big } })).toMatchObject({ error: { code: 'too-large' } });
  });

  it('is off when Onshape’s upload service is missing', async () => {
    expect(await run(page({ noUpload: true }), { file: { name: 'a.step', data: base64('x') } })).toMatchObject({ error: { code: 'not-available' } });
    expect(
      await onshapeImport(page().root, ['uploadService']).call('document.import', { workspaceId: ws, file: { name: 'a.step', data: base64('x') } }),
    ).toMatchObject({ error: { code: 'not-available' } });
    expect(onshapeImport(page({ noUpload: true }).root).selfTest(false)).toContainEqual(expect.objectContaining({ piece: 'uploadService', ok: false }));
  });
});
