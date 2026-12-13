import { describe, expect, it } from 'vitest';
import { fail, Missing, pageWorld, type CallFlags } from './onshape-base.ts';

// A page whose document shows a Part Studio, and nothing else of Onshape's.
const partStudio = () => {
  const element = { get: (key: string) => ({ elementId: 'e1', elementType: 0 })[key] };
  const model = { get: (key: string) => ({ workspaceId: 'w1' })[key], getActiveElement: () => element };
  return { btTs: { ui: { model: { document: { Model: { getOpenDocumentModel: () => model } } } } } };
};

describe('the shared base of the toolkit', () => {
  it('refuses a second piece or function of the same name', () => {
    const world = pageWorld({ fail: [] }, {});
    world.add({ pieces: { lamp: { places: ['partStudio'], find: () => 1 } }, functions: { 'lamp.read': { needs: [], run: () => 1 } } });
    expect(() => world.add({ pieces: { lamp: { places: [], find: () => 2 } } })).toThrow('Two pieces of the toolkit are named lamp.');
    expect(() => world.add({ functions: { 'lamp.read': { needs: [], run: () => 2 } } })).toThrow('Two functions of the toolkit are named lamp.read.');
  });

  it('reads the place, the tab and the workspace from the document model', () => {
    const world = pageWorld({ fail: [] }, partStudio());
    expect([world.place(), world.element(), world.workspace(), world.ready()]).toEqual(['partStudio', 'e1', 'w1', true]);
    expect(pageWorld({ fail: [] }, {}).place()).toBe('none');
  });

  it('answers every failure one way, naming the piece that is missing', async () => {
    const world = pageWorld({ fail: [] }, partStudio());
    world.add({
      pieces: { lamp: { places: ['partStudio'], find: () => { throw new Missing('Not found.'); } } },
      functions: {
        'lamp.on': { needs: [], run: () => world.use('lamp') },
        'lamp.refused': { needs: [], run: () => Promise.reject(new Error('No.')) },
        'lamp.code': { needs: [], run: () => { throw fail('busy', 'A dialog is open.'); } },
        'lamp.args': { needs: [], run: () => { throw new RangeError('Give it a colour.'); } },
        'lamp.drawing': { places: ['drawing'], needs: [], run: () => 1 },
        'lamp.needs': { needs: ['lamp'], run: () => 1 },
      },
    });
    expect(world.call('nothing', {})).toMatchObject({ error: { code: 'unknown-function' } });
    expect(world.call('lamp.on', {})).toEqual({ error: { code: 'not-available', message: 'lamp.on is off: cadflow could not find the lamp. Not found. Onshape itself is fine.' } });
    expect(await world.call('lamp.refused', {})).toEqual({ error: { code: 'failed', message: 'Onshape refused lamp.refused: No.' } });
    expect(world.call('lamp.code', {})).toEqual({ error: { code: 'busy', message: 'A dialog is open.' } });
    expect(world.call('lamp.args', {})).toEqual({ error: { code: 'invalid-args', message: 'Give it a colour.' } });
    expect(world.call('lamp.drawing', {})).toEqual({ error: { code: 'wrong-place', message: 'lamp.drawing works only in a Drawing, and the tab on screen is a Part Studio.' } });
    // The self-test turns the piece off, and with it only what needs it.
    expect(world.selfTest().filter((check) => !check.ok).map((check) => check.piece)).toContain('lamp');
    expect(world.call('lamp.needs', {})).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('could not find the lamp') } });
    expect(world.call('lamp.code', {})).toMatchObject({ error: { code: 'busy' } });
  });

  // Without the tab on screen the place reads as a document with no tab, which is no reason to call
  // a Part Studio the wrong place.
  it('names the piece the place is read through when it is off, rather than answer wrong-place', () => {
    const world = pageWorld({ fail: ['activeElement'] }, partStudio());
    world.add({ functions: { 'lamp.on': { places: ['partStudio'], needs: [], run: () => 1 } } });
    expect(world.call('lamp.on', {})).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('could not find the activeElement') } });
  });

  it('lists how each flagged function is sent, and takes no flag the runtime would pass over', () => {
    const world = pageWorld({ fail: [] }, partStudio());
    world.add({ functions: { 'a.held': { owner: 'held', needs: [], run: () => 1 }, 'a.write': { bound: 'tab', inTurn: true, needs: [], run: () => 1 }, 'a.read': { needs: [], run: () => 1 } } });
    expect(world.calls()).toMatchObject({ 'a.held': { owner: 'held' }, 'a.write': { bound: 'tab', inTurn: true } });
    expect(world.calls()['a.read']).toBeUndefined();
    // @ts-expect-error: a call the caller holds does not wait its turn.
    const held: CallFlags = { owner: 'held', inTurn: true };
    // @ts-expect-error: only a call bound to what was open waits its turn.
    const unbound: CallFlags = { inTurn: true };
    expect([held, unbound]).toHaveLength(2);
  });
});
