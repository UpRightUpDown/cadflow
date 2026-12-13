import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onshapeDrawing, withDrawing, type DrawingRequest } from './onshape-drawing.ts';
import type { OnshapePage } from './onshape-toolkit.ts';

// Plain objects with the shapes the toolkit looks for in a Drawing's editor. These test the
// toolkit's own rules; whether the editor has these shapes is checked live by the drawing scenario.
function editor(origin = 'https://production-drawing-usw2a-1.onshape.com') {
  let started = false;
  let counter = 20;
  const ran: string[] = [];
  const selected = ['100000EA'];
  const layers = { '10': { m_Name: '0' }, '60': { m_Name: 'TITLE_BLOCK' }, '10000022': { m_Name: 'Viewports' } } as Record<string, { m_Name: string }>;
  const entity = (handle: string, type: string, layer: string, hidden = false) => ({
    getHandle: () => handle,
    getClass: () => type,
    getLayerObject: () => layers[layer],
    IsHidden: () => hidden,
  });
  const entities: Record<string, unknown> = {
    m_ClassName: 'XeEntities',
    m_EntitiesLeft: 0,
    m_EA: entity('EA', 'AcDbLine', '60'),
    m_100000EA: entity('100000EA', 'OnshapeViewObject', '10000022'),
    m_100000ED: entity('100000ED', 'AcDbMText', '10', true),
  };
  entities.getByHandle = (handle: string) => entities[`m_${handle}`];
  const commands = ['OSCREATEHATCH', 'OSNOTE', 'ZOOM'];
  const doc = {
    RunCmd: (macro: string) => {
      ran.push(macro);
      // The editor starts a command, or cancels one, a moment after it is asked.
      setTimeout(() => {
        if (macro === '^C^C') {
          if (started) counter++;
          started = false;
        } else if (commands.includes(macro.replace('^C^C_', ''))) {
          counter++;
          started = true;
        }
      }, 10);
      return Promise.resolve();
    },
    getXeMainSelectionSet: () => ({ getHandles: () => selected }),
    getXeDatabase: () => ({ getXeEntities: () => entities }),
    getXeCommandProcessor: () => ({ getCommandStarted: () => started, getCommandCounter: () => counter }),
  };
  const app = { RequestCommandList: () => Promise.resolve(commands), IsEntitiesLoaded: () => true, getXeActiveDocument: () => doc };
  const root = { location: { origin, search: '?documentId=d1&workspaceId=w1&elementId=e1' }, getXeApplication: () => app, getXeActiveDocument: () => doc };
  return { root, ran, selected, start: () => ((started = true), counter++), end: () => ((started = false), counter++) };
}

// The editor and the toolkit wait on timers, which the tests run on a fake clock.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
const settled = async <T>(answer: T | Promise<T>): Promise<T> => {
  const result = Promise.resolve(answer);
  await vi.runAllTimersAsync();
  return result;
};

const ask = (root: unknown, name: string, args: Record<string, unknown> = {}, fail: string[] = []) => settled(onshapeDrawing({ name, args, fail, off: {}, element: 'e1', workspace: 'w1', sendBy: Date.now() + 15_000 } satisfies DrawingRequest, root));

describe('onshapeDrawing', () => {
  it('answers nothing in a frame that is not a Drawing editor', async () => {
    expect(await ask(editor('https://example.com').root, 'drawing.selection')).toBeNull();
    expect(await ask(editor('https://cad.onshape.com').root, 'drawing.selection')).toBeNull();
    expect(await ask({}, 'drawing.selection')).toBeNull();
  });

  it("answers only in the editor of the Drawing on screen, not one the tab showed before", async () => {
    const before = editor();
    before.root.location.search = '?documentId=d1&workspaceId=w1&elementId=e0';
    expect(await ask(before.root, 'drawing.selection')).toBeNull();
    expect(await ask(editor().root, 'drawing.selection')).toEqual({ value: ['100000EA'] });
  });

  it('refuses a selection in a shape it does not expect, rather than answer part of it', async () => {
    const { root, selected } = editor();
    selected.push(17 as unknown as string);
    expect(await ask(root, 'drawing.selection')).toMatchObject({ error: { code: 'failed' } });
  });

  it('reads the selection as the handles the editor keeps', async () => {
    expect(await ask(editor().root, 'drawing.selection')).toEqual({ value: ['100000EA'] });
  });

  it('lists the entities with their kind and layer, a view as OnshapeViewObject', async () => {
    expect(await ask(editor().root, 'drawing.entities')).toEqual({
      value: [
        { handle: 'EA', type: 'AcDbLine', layer: 'TITLE_BLOCK', hidden: false },
        { handle: '100000EA', type: 'OnshapeViewObject', layer: 'Viewports', hidden: false },
        { handle: '100000ED', type: 'AcDbMText', layer: '0', hidden: true },
      ],
    });
  });

  it("lists the editor's own commands", async () => {
    expect(await ask(editor().root, 'onshape.commands')).toEqual({ value: ['OSCREATEHATCH', 'OSNOTE', 'ZOOM'].map((id) => ({ id, label: id })) });
  });

  it('runs a command as its button does, and answers once the editor starts it', async () => {
    const { root, ran } = editor();
    expect(await ask(root, 'onshape.run', { id: 'OSCREATEHATCH' })).toEqual({ value: { dialog: true } });
    expect(ran).toEqual(['^C^C_OSCREATEHATCH']);
  });

  it('refuses a command the editor does not offer, and sends nothing', async () => {
    const { root, ran } = editor();
    const answer = await ask(root, 'onshape.run', { id: 'NOSUCHTHING' });
    expect(answer).toMatchObject({ error: { code: 'not-found' } });
    expect(ran).toEqual([]);
    expect(await ask(root, 'onshape.run', { id: 'OSNOTE;ERASE' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await ask(root, 'onshape.run', { id: 'OSNOTE', values: { text: 'A' } })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(ran).toEqual([]);
  });

  it("leaves the person's open command alone", async () => {
    const { root, ran, start } = editor();
    start();
    expect(await ask(root, 'onshape.run', { id: 'OSNOTE' })).toMatchObject({ error: { code: 'busy' } });
    expect(ran).toEqual([]);
  });

  it('cancels the open command, and says when there was none', async () => {
    const { root, ran, start } = editor();
    expect(await ask(root, 'onshape.closeDialog')).toEqual({ value: { closed: false } });
    start();
    expect(await ask(root, 'onshape.closeDialog')).toEqual({ value: { closed: true } });
    expect(ran).toEqual(['^C^C']);
  });

  it('sends a run or a cancel in the first part of the call, before any other task can run', () => {
    const { root, ran, start } = editor();
    const request = { fail: [], off: {}, element: 'e1', workspace: 'w1', sendBy: Date.now() + 15_000 };
    void onshapeDrawing({ ...request, name: 'onshape.run', args: { id: 'OSNOTE', listed: true } }, root);
    expect(ran).toEqual(['^C^C_OSNOTE']);
    start();
    void onshapeDrawing({ ...request, name: 'onshape.closeDialog', args: { asked: { open: true, counter: 21 } } }, root);
    expect(ran).toEqual(['^C^C_OSNOTE', '^C^C']);
  });

  it('turns off only what needs a missing piece', async () => {
    const { root } = editor();
    expect(await ask(root, 'onshape.commands', {}, ['drawingCommands'])).toMatchObject({ error: { code: 'not-available' } });
    expect(await ask(root, 'drawing.selection', {}, ['drawingCommands'])).toEqual({ value: ['100000EA'] });
  });

  it('self-tests every piece and says what it could not find', async () => {
    const { root } = editor();
    const checks = (await ask(root, 'drawing.selfTest', {}, ['drawingEntities'])) as { value: { piece: string; ok: boolean }[] };
    expect(checks.value.filter((c) => !c.ok).map((c) => c.piece)).toEqual(['drawingEntities']);
    expect(checks.value.length).toBeGreaterThan(3);
  });
});

// The page's toolkit, as far as withDrawing uses it: the place on screen, and its own functions.
function pageKit(place: ReturnType<OnshapePage['place']>, shown = () => 'e1'): OnshapePage {
  return {
    ready: () => true,
    selfTest: () => [{ piece: 'documentModel', ok: true }],
    calls: {},
    place: () => place,
    element: shown,
    workspace: () => 'w1',
    lost: () => {},
    call: (name) => ({ value: `page ${name}` }),
    watch: () => null,
  };
}

// A frame of its own, whose globals are the editor's, as the Drawing's frame is.
const inFrame = (root: object) => async (code: string) => runInNewContext(code, { ...root, setTimeout, URLSearchParams });

// withDrawing, with each answer waited for on the fake clock.
function drawingKit(...args: Parameters<typeof withDrawing>) {
  const kit = withDrawing(...args);
  return { call: (name: string, given: unknown) => settled(kit.call(name, given)), drawingTest: (commit?: boolean) => settled(kit.drawingTest(commit)), raw: kit };
}

describe('withDrawing', () => {
  it("runs the frame toolkit's own text in the Drawing's frame", async () => {
    const kit = drawingKit(pageKit('drawing'), inFrame(editor().root), []);
    expect(await kit.call('drawing.selection', {})).toEqual({ value: ['100000EA'] });
  });

  it('leaves every other function to the page', () => {
    const kit = drawingKit(pageKit('drawing'), async () => null, []);
    expect(kit.raw.call('document.info', {})).toEqual({ value: 'page document.info' });
  });

  it("gives a Drawing's own commands to onshape.commands, run and closeDialog, and Onshape's elsewhere", async () => {
    const kit = drawingKit(pageKit('drawing'), inFrame(editor().root), []);
    expect(await kit.call('onshape.commands', {})).toMatchObject({ value: [{ id: 'OSCREATEHATCH', label: 'OSCREATEHATCH' }, {}, {}] });
    // The page pins a run or close when it is asked for: in a Drawing, the pin names the Drawing.
    expect(kit.raw.call('onshape.pin', {})).toEqual({ value: { drawing: 'e1', workspace: 'w1', asked: expect.any(Promise) } });
    expect(await kit.call('onshape.undo', {})).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await drawingKit(pageKit('partStudio'), inFrame(editor().root), []).call('onshape.commands', {})).toEqual({ value: 'page onshape.commands' });
  });

  it('works only in a Drawing, and sends nothing elsewhere', async () => {
    let sent = 0;
    const kit = drawingKit(pageKit('partStudio'), async () => (sent++, { value: [] }), []);
    expect(await kit.call('drawing.selection', {})).toMatchObject({ error: { code: 'wrong-place' } });
    expect(sent).toBe(0);
  });

  it("says when the Drawing's editor is not there, or answers in a shape it should not", async () => {
    expect(await drawingKit(pageKit('drawing'), async () => null, []).call('drawing.selection', {})).toMatchObject({ error: { code: 'not-available' } });
    expect(await drawingKit(pageKit('drawing'), undefined, []).call('drawing.selection', {})).toMatchObject({ error: { code: 'not-available' } });
    const odd = drawingKit(pageKit('drawing'), async () => ({ value: [{ not: 'a handle' }] }), []);
    expect(await odd.call('drawing.selection', {})).toMatchObject({ error: { code: 'failed' } });
  });

  it("keeps off what the frame's self-test could not find, until the page loads again", async () => {
    const { root } = editor();
    // The editor lacks its entities while the self-test looks, and has them again after.
    let lacking = true;
    const frame = (code: string) => inFrame({ ...root, getXeActiveDocument: () => (lacking ? { ...root.getXeActiveDocument(), getXeDatabase: undefined } : root.getXeActiveDocument()) })(code);
    const kit = drawingKit(pageKit('drawing'), frame, []);
    const checks = await kit.drawingTest(true);
    expect(checks!.filter((c) => !c.ok).map((c) => c.piece)).toEqual(['drawingEntities']);
    lacking = false;
    expect(await kit.call('drawing.entities', {})).toMatchObject({ error: { code: 'not-available' } });
    expect(await kit.call('drawing.selection', {})).toEqual({ value: ['100000EA'] });
    expect(await drawingKit(pageKit('drawing'), frame, []).call('drawing.entities', {})).toMatchObject({ value: [{}, {}, {}] });
  });

  it('reads the entities the editor holds once the sheet has loaded, not those it held before', async () => {
    const { root } = editor();
    const doc = root.getXeActiveDocument();
    const app = root.getXeApplication();
    // Until the sheet loads, the editor holds an empty set; then a new one with the sheet's entities.
    const empty = { getByHandle: () => undefined };
    let loaded = false;
    setTimeout(() => (loaded = true), 200);
    const loading = {
      ...root,
      getXeApplication: () => ({ ...app, IsEntitiesLoaded: () => loaded }),
      getXeActiveDocument: () => ({ ...doc, getXeDatabase: () => (loaded ? doc.getXeDatabase() : { getXeEntities: () => empty }) }),
    };
    expect(await ask(loading, 'drawing.entities')).toMatchObject({ value: [{}, {}, {}] });
  });

  it("reads no sheet when the editor cannot say whether it has loaded, rather than answer it empty", async () => {
    const { root } = editor();
    const app = root.getXeApplication();
    const frame = (code: string) => inFrame({ ...root, getXeApplication: () => ({ ...app, IsEntitiesLoaded: undefined }) })(code);
    expect(await drawingKit(pageKit('drawing'), frame, []).call('drawing.entities', {})).toMatchObject({ error: { code: 'not-available' } });
  });

  it('learns nothing from a self-test answered in a shape it does not expect, and turns nothing off', async () => {
    let odd = true;
    const frame = inFrame(editor().root);
    const kit = drawingKit(pageKit('drawing'), async (code) => (odd ? { value: 'not checks' } : frame(code)), []);
    expect(await kit.drawingTest(true)).toBeNull();
    odd = false;
    expect((await kit.drawingTest(true))!.every((c) => c.ok)).toBe(true);
  });

  it('turns off only the commands when the command line is missing, and still reads the sheet', async () => {
    const { root } = editor();
    const frame = (code: string) => inFrame({ ...root, getXeActiveDocument: () => ({ ...root.getXeActiveDocument(), RunCmd: undefined }) })(code);
    const kit = drawingKit(pageKit('drawing'), frame, []);
    expect((await kit.drawingTest(true))!.filter((c) => !c.ok).map((c) => c.piece)).toEqual(['drawingCommandLine']);
    expect(await kit.call('drawing.selection', {})).toEqual({ value: ['100000EA'] });
    expect(await kit.call('onshape.commands', {})).toMatchObject({ value: [{}, {}, {}] });
    expect(await kit.call('drawing.entities', {})).toMatchObject({ value: [{}, {}, {}] });
    expect(await kit.call('onshape.run', { id: 'OSNOTE' })).toMatchObject({ error: { code: 'not-available' } });
  });

  it('answers only in the editor of the workspace on screen', async () => {
    const other = editor();
    other.root.location.search = '?documentId=d1&workspaceId=w2&elementId=e1';
    const kit = drawingKit(pageKit('drawing'), inFrame(other.root), []);
    expect(await kit.call('drawing.selection', {})).toMatchObject({ error: { code: 'not-available' } });
  });

  it('refuses a queued run or close once the workspace on screen changed', async () => {
    const a = editor();
    let workspace = 'w1';
    const kit = drawingKit({ ...pageKit('drawing'), workspace: () => workspace }, inFrame(a.root), []);
    const pin = pinned(kit);
    workspace = 'w2';
    expect(await kit.call('onshape.run', { id: 'OSNOTE', pin })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(a.ran).toEqual([]);
  });

  it('checks the tab again after listing the commands, just before the run is sent', async () => {
    const a = editor();
    let shown = 'e1';
    const frame = inFrame(a.root);
    // The person opens another tab while the Drawing lists its commands.
    const kit = drawingKit(pageKit('drawing', () => shown), async (code) => {
      const found = await frame(code);
      if (code.includes('"onshape.commands"')) shown = 'e2';
      return found;
    }, []);
    expect(await kit.call('onshape.run', { id: 'OSNOTE', pin: pinned(kit) })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(a.ran).toEqual([]);
  });

  it('sends nothing once it is too late, and stops waiting on a frame that never answers', async () => {
    const a = editor();
    expect(await settled(onshapeDrawing({ name: 'onshape.run', args: { id: 'OSNOTE' }, fail: [], off: {}, element: 'e1', workspace: 'w1', sendBy: Date.now() - 1 }, a.root))).toMatchObject({ error: { code: 'failed' } });
    expect(a.ran).toEqual([]);
    const stuck = drawingKit(pageKit('drawing'), () => new Promise(() => {}), []);
    expect(await stuck.call('onshape.run', { id: 'OSNOTE' })).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('in time') } });
    // The turn is free again: a later call is not held behind it.
    expect(await stuck.call('onshape.closeDialog', {})).toMatchObject({ error: { code: 'failed' } });
  });

  it("answers no self-test while no frame holds the Drawing's editor", async () => {
    expect(await drawingKit(pageKit('drawing'), async () => null, []).drawingTest(false)).toBeNull();
  });

  it('runs one command at a time, so a second run at once is refused rather than cancel the first', async () => {
    const open = editor();
    const kit = drawingKit(pageKit('drawing'), inFrame(open.root), []);
    const [first, second] = await Promise.all([kit.call('onshape.run', { id: 'OSCREATEHATCH' }), kit.call('onshape.run', { id: 'OSNOTE' })]);
    expect(first).toEqual({ value: { dialog: true } });
    expect(second).toMatchObject({ error: { code: 'busy' } });
    expect(open.ran).toEqual(['^C^C_OSCREATEHATCH']);
  });

  // As the page does: it pins a run or close when asked, and calls with the pin once it is its turn.
  const pinned = (kit: ReturnType<typeof drawingKit>) => (kit.raw.call('onshape.pin', {}) as { value: unknown }).value;

  it('acts only on the Drawing a waiting call was asked for in, and refuses once another tab shows', async () => {
    const a = editor();
    const b = editor();
    b.root.location.search = '?documentId=d1&workspaceId=w1&elementId=e2';
    let shown = 'e1';
    let place: ReturnType<OnshapePage['place']> = 'drawing';
    // As the tab does: each Drawing's editor stays in a frame of its own, and the first answer wins.
    const frames = [inFrame(a.root), inFrame(b.root)];
    const page = { ...pageKit('drawing', () => shown), place: () => place };
    const kit = drawingKit(page, async (code) => {
      for (const frame of frames) {
        const found = await frame(code);
        if (found != null) return found;
      }
      return null;
    }, []);
    expect(await kit.call('onshape.run', { id: 'OSCREATEHATCH', pin: pinned(kit) })).toEqual({ value: { dialog: true } });
    const close = pinned(kit);
    shown = 'e2';
    expect(await kit.call('onshape.closeDialog', { pin: close })).toMatchObject({ error: { code: 'wrong-place' } });
    const run = pinned(kit);
    place = 'partStudio';
    // Not to Onshape's page either: the pin is a Drawing's.
    expect(await kit.call('onshape.run', { id: 'OSNOTE', pin: run })).toMatchObject({ error: { code: 'wrong-place' } });
    // Nor a Part Studio's pin to a Drawing shown since.
    place = 'drawing';
    expect(await kit.call('onshape.closeDialog', { pin: { tab: 'p1', dialog: null } })).toMatchObject({ error: { code: 'wrong-place' } });
    expect(a.ran).toEqual(['^C^C_OSCREATEHATCH']);
    expect(b.ran).toEqual([]);
  });

  it('closes only the command open when the close was asked for', async () => {
    const open = editor();
    const kit = drawingKit(pageKit('drawing'), inFrame(open.root), []);
    // Asked with nothing open: a command opened since is left alone.
    const none = pinned(kit);
    await settled(null);
    open.start();
    expect(await kit.call('onshape.closeDialog', { pin: none })).toEqual({ value: { closed: false } });
    // Asked while one was open, which ended and another opened before the close's turn.
    const first = pinned(kit);
    await settled(null);
    open.end();
    open.start();
    expect(await kit.call('onshape.closeDialog', { pin: first })).toMatchObject({ error: { code: 'busy' } });
    expect(open.ran).toEqual([]);
    // Asked while it is still the same command: closed.
    expect(await kit.call('onshape.closeDialog', { pin: pinned(kit) })).toEqual({ value: { closed: true } });
    expect(open.ran).toEqual(['^C^C']);
  });

  it('refuses a close whose tab changed while it read what is open', async () => {
    const a = editor();
    a.start();
    let shown = 'e1';
    const frame = inFrame(a.root);
    // The frame reads what is open as the close is asked for, and its answer comes a while after.
    const kit = drawingKit(pageKit('drawing', () => shown), (code) => {
      const found = frame(code);
      return code.includes('"drawing.command"') ? new Promise((resolve) => setTimeout(() => resolve(found), 100)) : found;
    }, []);
    const close = kit.raw.call('onshape.closeDialog', { pin: pinned(kit) });
    await vi.advanceTimersByTimeAsync(10);
    shown = 'e2';
    expect(await settled(close)).toMatchObject({ error: { code: 'wrong-place' } });
    expect(a.ran).toEqual([]);
  });

  // A frame that runs the code a while after it is asked to, if `now` still allows it then.
  const late = (frame: (code: string) => Promise<unknown>, slow: (code: string) => boolean) => (code: string, now: () => boolean = () => true) =>
    slow(code) ? new Promise((resolve) => setTimeout(() => resolve(now() ? frame(code) : null), 100)) : frame(code);

  it('sends no run from a frame that would run it late, once another Drawing may show', async () => {
    const a = editor();
    const b = editor();
    b.root.location.search = '?documentId=d1&workspaceId=w1&elementId=e2';
    let shown = 'e1';
    const both = async (code: string) => (await inFrame(a.root)(code)) ?? inFrame(b.root)(code);
    // The person shows Drawing e2 just as the run leaves for the frame of e1, which still matches its own address.
    const frame = late(both, (code) => code.includes('"onshape.run"') && ((shown = 'e2'), true));
    const kit = drawingKit(pageKit('drawing', () => shown), frame, []);
    expect(await kit.call('onshape.run', { id: 'OSNOTE', pin: pinned(kit) })).toMatchObject({ error: {} });
    expect(a.ran).toEqual([]);
    expect(b.ran).toEqual([]);
  });

  it('leaves alone a command the person opens before a frame that reads late would have read what was open', async () => {
    const open = editor();
    const kit = drawingKit(pageKit('drawing'), late(inFrame(open.root), (code) => code.includes('"drawing.command"')), []);
    // Asked with nothing open; the person opens a command before the read would land.
    const close = kit.raw.call('onshape.closeDialog', { pin: pinned(kit) });
    await vi.advanceTimersByTimeAsync(10);
    open.start();
    expect(await settled(close)).toMatchObject({ error: {} });
    expect(open.ran).toEqual([]);
  });

  it('learns nothing from a self-test the editor is too slow to answer, and tests again once it answers', async () => {
    const frame = inFrame(editor().root);
    let stuck = true;
    const kit = drawingKit(pageKit('drawing'), (code) => (stuck ? new Promise(() => {}) : frame(code)), []);
    expect(await kit.drawingTest(true)).toBeNull();
    stuck = false;
    expect((await kit.drawingTest(true))!.every((c) => c.ok)).toBe(true);
  });

  it('answers nothing from an editor still opening its document, so nothing is turned off', async () => {
    const { root } = editor();
    const loaded = root.getXeActiveDocument;
    let opened = false;
    const kit = drawingKit(pageKit('drawing'), (code) => inFrame({ ...root, getXeActiveDocument: () => (opened ? loaded() : null) })(code), []);
    expect(await kit.drawingTest(true)).toBeNull();
    expect(await kit.call('drawing.selection', {})).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('has not loaded') } });
    // Once it has, it works: nothing was turned off meanwhile.
    opened = true;
    expect(await kit.call('drawing.selection', {})).toEqual({ value: ['100000EA'] });
  });

  it('turns nothing off while the editor has not loaded, and works once it has', async () => {
    let loaded = false;
    const frame = inFrame(editor().root);
    const kit = drawingKit(pageKit('drawing'), async (code) => (loaded ? frame(code) : null), []);
    expect(await kit.drawingTest(true)).toBeNull();
    loaded = true;
    expect(await kit.call('drawing.selection', {})).toEqual({ value: ['100000EA'] });
  });
});
