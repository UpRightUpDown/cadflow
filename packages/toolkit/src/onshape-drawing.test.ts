import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { onshapeDrawing, withDrawing, type DrawingRequest } from './onshape-drawing.ts';
import type { OnshapePage } from './onshape-page.ts';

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
  const root = { location: { origin, search: '?documentId=d1&elementId=e1' }, getXeApplication: () => app, getXeActiveDocument: () => doc };
  return { root, ran, selected, start: () => ((started = true), counter++) };
}

const ask = (root: unknown, name: string, args: Record<string, unknown> = {}, fail: string[] = []) => onshapeDrawing({ name, args, fail, off: {}, element: 'e1' } satisfies DrawingRequest, root);

describe('onshapeDrawing', () => {
  it('answers nothing in a frame that is not a Drawing editor', async () => {
    expect(await ask(editor('https://example.com').root, 'drawing.selection')).toBeNull();
    expect(await ask(editor('https://cad.onshape.com').root, 'drawing.selection')).toBeNull();
    expect(await ask({}, 'drawing.selection')).toBeNull();
  });

  it("answers only in the editor of the Drawing on screen, not one the tab showed before", async () => {
    const before = editor();
    before.root.location.search = '?documentId=d1&elementId=e0';
    expect(await ask(before.root, 'drawing.selection')).toBeNull();
    expect(await ask(editor().root, 'drawing.selection')).toEqual({ value: ['100000EA'] });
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
    expect(answer).toMatchObject({ error: { code: 'command-not-found' } });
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
    place: () => place,
    element: shown,
    workspace: () => 'w1',
    call: (name) => ({ value: `page ${name}` }),
    watch: () => null,
  };
}

// A frame of its own, whose globals are the editor's, as the Drawing's frame is.
const inFrame = (root: object) => async (code: string) => runInNewContext(code, { ...root, setTimeout, URLSearchParams });

describe('withDrawing', () => {
  it("runs the frame toolkit's own text in the Drawing's frame", async () => {
    const kit = withDrawing(pageKit('drawing'), inFrame(editor().root), []);
    expect(await kit.call('drawing.selection', {})).toEqual({ value: ['100000EA'] });
  });

  it('leaves every other function to the page', () => {
    const kit = withDrawing(pageKit('drawing'), async () => null, []);
    expect(kit.call('document.info', {})).toEqual({ value: 'page document.info' });
  });

  it("gives a Drawing's own commands to onshape.commands, run and closeDialog, and Onshape's elsewhere", async () => {
    const kit = withDrawing(pageKit('drawing'), inFrame(editor().root), []);
    expect(await kit.call('onshape.commands', {})).toMatchObject({ value: [{ id: 'OSCREATEHATCH', label: 'OSCREATEHATCH' }, {}, {}] });
    // The page asks for a pin before a run or close; a Drawing has no dialog of Onshape's to pin.
    expect(kit.call('onshape.pin', {})).toEqual({ value: undefined });
    expect(await kit.call('onshape.undo', {})).toMatchObject({ error: { code: 'wrong-place' } });
    expect(withDrawing(pageKit('partStudio'), inFrame(editor().root), []).call('onshape.commands', {})).toEqual({ value: 'page onshape.commands' });
  });

  it('works only in a Drawing, and sends nothing elsewhere', async () => {
    let sent = 0;
    const kit = withDrawing(pageKit('partStudio'), async () => (sent++, { value: [] }), []);
    expect(await kit.call('drawing.selection', {})).toMatchObject({ error: { code: 'wrong-place' } });
    expect(sent).toBe(0);
  });

  it("says when the Drawing's editor is not there, or answers in a shape it should not", async () => {
    expect(await withDrawing(pageKit('drawing'), async () => null, []).call('drawing.selection', {})).toMatchObject({ error: { code: 'not-available' } });
    expect(await withDrawing(pageKit('drawing'), undefined, []).call('drawing.selection', {})).toMatchObject({ error: { code: 'not-available' } });
    const odd = withDrawing(pageKit('drawing'), async () => ({ value: [{ not: 'a handle' }] }), []);
    expect(await odd.call('drawing.selection', {})).toMatchObject({ error: { code: 'failed' } });
  });

  it("keeps off what the frame's self-test could not find, until the page loads again", async () => {
    const kit = withDrawing(pageKit('drawing'), inFrame(editor().root), ['drawingEntities']);
    const checks = await kit.drawingTest(true);
    expect(checks.filter((c) => !c.ok).map((c) => c.piece)).toEqual(['drawingEntities']);
    expect(await kit.call('drawing.entities', {})).toMatchObject({ error: { code: 'not-available' } });
    expect(await kit.call('drawing.selection', {})).toEqual({ value: ['100000EA'] });
  });

  it("reports every piece missing when no frame holds the Drawing's editor", async () => {
    const checks = await withDrawing(pageKit('drawing'), async () => null, []).drawingTest(false);
    expect(checks.length).toBeGreaterThan(3);
    expect(checks.every((c) => !c.ok)).toBe(true);
  });

  it('runs one command at a time, so a second run at once is refused rather than cancel the first', async () => {
    const open = editor();
    const kit = withDrawing(pageKit('drawing'), inFrame(open.root), []);
    const [first, second] = await Promise.all([kit.call('onshape.run', { id: 'OSCREATEHATCH' }), kit.call('onshape.run', { id: 'OSNOTE' })]);
    expect(first).toEqual({ value: { dialog: true } });
    expect(second).toMatchObject({ error: { code: 'busy' } });
    expect(open.ran).toEqual(['^C^C_OSCREATEHATCH']);
  });

  it('acts on the Drawing a waiting call was made in, after another Drawing is shown', async () => {
    const a = editor();
    const b = editor();
    b.root.location.search = '?documentId=d1&elementId=e2';
    let shown = 'e1';
    // As the tab does: each Drawing's editor stays in a frame of its own, and the first answer wins.
    const frames = [inFrame(a.root), inFrame(b.root)];
    const kit = withDrawing(pageKit('drawing', () => shown), async (code) => {
      for (const frame of frames) {
        const found = await frame(code);
        if (found != null) return found;
      }
      return null;
    }, []);
    const run = kit.call('onshape.run', { id: 'OSCREATEHATCH' });
    const cancel = kit.call('onshape.closeDialog', {});
    shown = 'e2';
    expect(await run).toEqual({ value: { dialog: true } });
    expect(await cancel).toEqual({ value: { closed: true } });
    expect(a.ran).toEqual(['^C^C_OSCREATEHATCH', '^C^C']);
    expect(b.ran).toEqual([]);
  });

  it('turns nothing off while the editor has not loaded, and works once it has', async () => {
    let loaded = false;
    const frame = inFrame(editor().root);
    const kit = withDrawing(pageKit('drawing'), async (code) => (loaded ? frame(code) : null), []);
    expect((await kit.drawingTest(true)).every((c) => !c.ok)).toBe(true);
    loaded = true;
    expect(await kit.call('drawing.selection', {})).toEqual({ value: ['100000EA'] });
  });
});
