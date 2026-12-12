import { describe, expect, it } from 'vitest';
import { onshapeDrawing, type DrawingRequest } from './onshape-drawing.ts';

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
  const root = { location: { origin }, getXeApplication: () => app, getXeActiveDocument: () => doc };
  return { root, ran, selected, start: () => ((started = true), counter++) };
}

const ask = (root: unknown, name: string, args: Record<string, unknown> = {}, fail: string[] = []) => onshapeDrawing({ name, args, fail, off: {} } satisfies DrawingRequest, root);

describe('onshapeDrawing', () => {
  it('answers nothing in a frame that is not a Drawing editor', async () => {
    expect(await ask(editor('https://example.com').root, 'drawing.selection')).toBeNull();
    expect(await ask(editor('https://cad.onshape.com').root, 'drawing.selection')).toBeNull();
    expect(await ask({}, 'drawing.selection')).toBeNull();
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
    expect(await ask(editor().root, 'drawing.commands')).toEqual({ value: ['OSCREATEHATCH', 'OSNOTE', 'ZOOM'] });
  });

  it('runs a command as its button does, and answers once the editor starts it', async () => {
    const { root, ran } = editor();
    expect(await ask(root, 'drawing.run', { id: 'OSCREATEHATCH' })).toEqual({ value: { id: 'OSCREATEHATCH' } });
    expect(ran).toEqual(['^C^C_OSCREATEHATCH']);
  });

  it('refuses a command the editor does not offer, and sends nothing', async () => {
    const { root, ran } = editor();
    const answer = await ask(root, 'drawing.run', { id: 'NOSUCHTHING' });
    expect(answer).toMatchObject({ error: { code: 'command-not-found' } });
    expect(ran).toEqual([]);
    expect(await ask(root, 'drawing.run', { id: 'OSNOTE;ERASE' })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it("leaves the person's open command alone", async () => {
    const { root, ran, start } = editor();
    start();
    expect(await ask(root, 'drawing.run', { id: 'OSNOTE' })).toMatchObject({ error: { code: 'busy' } });
    expect(ran).toEqual([]);
  });

  it('cancels the open command, and says when there was none', async () => {
    const { root, ran, start } = editor();
    expect(await ask(root, 'drawing.cancel')).toEqual({ value: { cancelled: false } });
    start();
    expect(await ask(root, 'drawing.cancel')).toEqual({ value: { cancelled: true } });
    expect(ran).toEqual(['^C^C']);
  });

  it('turns off only what needs a missing piece', async () => {
    const { root } = editor();
    expect(await ask(root, 'drawing.commands', {}, ['commandList'])).toMatchObject({ error: { code: 'not-available' } });
    expect(await ask(root, 'drawing.selection', {}, ['commandList'])).toEqual({ value: ['100000EA'] });
  });

  it('self-tests every piece and says what it could not find', async () => {
    const { root } = editor();
    const checks = (await ask(root, 'drawing.selfTest', {}, ['entities'])) as { value: { piece: string; ok: boolean }[] };
    expect(checks.value.filter((c) => !c.ok).map((c) => c.piece)).toEqual(['entities']);
    expect(checks.value.length).toBeGreaterThan(3);
  });
});
