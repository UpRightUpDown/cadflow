import { describe, expect, it } from 'vitest';
import { fail, Failure, Missing, pageWorld, sendToOnshape, type CallFlags } from './onshape-base.ts';

// A page whose document shows a Part Studio, and nothing else of Onshape's.
const partStudio = () => {
  const element = { get: (key: string) => ({ elementId: 'e1', elementType: 0 })[key] };
  const model = { get: (key: string) => ({ workspaceId: 'w1' })[key], getActiveElement: () => element };
  return { btTs: { ui: { model: { document: { Model: { getOpenDocumentModel: () => model } } } } } };
};

describe('the shared base of the toolkit', () => {
  it('refuses a second piece or function of the same name', () => {
    const world = pageWorld({});
    world.add({ pieces: { lamp: { places: ['partStudio'], find: () => 1 } }, functions: { 'lamp.read': { needs: [], run: () => 1 } } });
    expect(() => world.add({ pieces: { lamp: { places: [], find: () => 2 } } })).toThrow('Two pieces of the toolkit are named lamp.');
    expect(() => world.add({ functions: { 'lamp.read': { needs: [], run: () => 2 } } })).toThrow('Two functions of the toolkit are named lamp.read.');
  });

  it('reads the place, the tab and the workspace from the document model', () => {
    const world = pageWorld(partStudio());
    expect([world.place(), world.element(), world.workspace(), world.ready()]).toEqual(['partStudio', 'e1', 'w1', true]);
    expect(pageWorld({}).place()).toBe('none');
  });

  // A Part Studio's feature list reads empty for a moment after its tab shows, until Onshape sets
  // its own flag. Another kind of tab has no such flag, and a Part Studio without it waits for nothing:
  // the featureList piece fails the self-test instead.
  it('counts a Part Studio ready only once Onshape has loaded its feature list', () => {
    const element: { get: (key: string) => unknown; featuresInitialized?: boolean } = {
      get: (key: string) => ({ elementId: 'e1', elementType: 0 })[key],
      featuresInitialized: false,
    };
    const model = { get: () => undefined, getActiveElement: () => element };
    const world = pageWorld({ btTs: { ui: { model: { document: { Model: { getOpenDocumentModel: () => model } } } } } });
    world.add({ functions: { 'lamp.on': { places: ['partStudio'], needs: [], run: () => 1 } } });
    expect([world.place(), world.ready()]).toEqual(['partStudio', false]);
    // A call sent anyway, as one in turn after a step, runs, and the function tells a tab still loading itself.
    expect(world.call('lamp.on', {})).toEqual({ value: 1 });
    element.featuresInitialized = true;
    expect(world.ready()).toBe(true);
    delete element.featuresInitialized;
    expect(world.ready()).toBe(true);
    element.get = (key: string) => ({ elementId: 'e2', elementType: 1 })[key];
    element.featuresInitialized = false;
    expect([world.place(), world.ready()]).toEqual(['assembly', true]);
  });

  it('counts a tab ready only once Onshape has connected it, which can be long after it shows the tab', () => {
    const element = { get: (key: string) => ({ elementId: 'e1', elementType: 1 })[key] };
    const controller: { elementConnection: object | null } = { elementConnection: null };
    const documentcontroller = { Controller: { getOpenDocumentController: () => controller } };
    const Model = { getOpenDocumentModel: () => ({ get: () => undefined, getActiveElement: () => element }) };
    const world = pageWorld({ btTs: { ui: { model: { document: { Model } }, controller: { documentcontroller } } } });
    expect([world.place(), world.ready()]).toEqual(['assembly', false]);
    controller.elementConnection = {};
    expect(world.ready()).toBe(true);
  });

  it('answers every failure one way, naming the piece that is missing', async () => {
    const world = pageWorld(partStudio());
    world.add({
      pieces: {
        lamp: {
          places: ['partStudio'],
          find: () => {
            throw new Missing('Not found.');
          },
        },
      },
      functions: {
        'lamp.on': { needs: [], run: () => world.use('lamp') },
        'lamp.refused': { needs: [], run: () => Promise.reject(new Error('No.')) },
        'lamp.code': {
          needs: [],
          run: () => {
            throw fail('busy', 'A dialog is open.');
          },
        },
        'lamp.args': {
          needs: [],
          run: () => {
            throw new RangeError('Give it a color.');
          },
        },
        'lamp.drawing': { places: ['drawing'], needs: [], run: () => 1 },
        'lamp.needs': { needs: ['lamp'], run: () => 1 },
      },
    });
    expect(world.call('nothing', {})).toMatchObject({ error: { code: 'unknown-function' } });
    expect(world.call('lamp.on', {})).toEqual({
      error: { code: 'not-available', message: 'lamp.on is off: cadflow could not find the lamp. Not found. Onshape itself is fine.' },
    });
    expect(await world.call('lamp.refused', {})).toEqual({ error: { code: 'failed', message: 'Onshape refused lamp.refused: No.' } });
    expect(world.call('lamp.code', {})).toEqual({ error: { code: 'busy', message: 'A dialog is open.' } });
    expect(world.call('lamp.args', {})).toEqual({ error: { code: 'invalid-args', message: 'Give it a color.' } });
    expect(world.call('lamp.drawing', {})).toEqual({
      error: { code: 'wrong-place', message: 'lamp.drawing works only in a Drawing, and the tab on screen is a Part Studio.' },
    });
    // The self-test turns the piece off, and with it only what needs it.
    expect(
      world
        .selfTest()
        .filter((check) => !check.ok)
        .map((check) => check.piece),
    ).toContain('lamp');
    expect(world.call('lamp.needs', {})).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('could not find the lamp') } });
    expect(world.call('lamp.code', {})).toMatchObject({ error: { code: 'busy' } });
  });

  // The page runtime holds a call of the document until Onshape opens it. One that reaches the toolkit
  // anyway says why it cannot run, rather than call the tab the wrong place, and once the tab is
  // there it runs. One that needs neither runs at once.
  it('refuses a call of the tab with not-available until Onshape has the tab of the document on screen', () => {
    let open = false;
    const element = { get: (key: string) => ({ elementId: 'e1', elementType: 0 })[key] };
    const model = { get: () => undefined, getActiveElement: () => (open ? element : null) };
    const world = pageWorld({ btTs: { ui: { model: { document: { Model: { getOpenDocumentModel: () => model } } } } } });
    world.add({
      functions: {
        'lamp.on': { places: ['partStudio'], needs: [], run: () => 1 },
        'lamp.document': { needs: ['documentModel'], run: () => 3 },
        'lamp.anywhere': { needs: [], run: () => 2 },
      },
    });
    for (const name of ['lamp.on', 'lamp.document']) {
      expect(world.call(name, {})).toEqual({
        error: {
          code: 'not-available',
          message: `${name} needs the document open with its tab on screen, and Onshape has none on screen. Onshape itself is fine.`,
        },
      });
    }
    expect(world.call('lamp.anywhere', {})).toEqual({ value: 2 });
    open = true;
    expect([world.call('lamp.on', {}), world.call('lamp.document', {})]).toEqual([{ value: 1 }, { value: 3 }]);
  });

  // Without the tab on screen the place reads as a document with no tab, which is no reason to call
  // a Part Studio the wrong place.
  it('names the piece the place is read through when it is off, rather than answer wrong-place', () => {
    const world = pageWorld(partStudio());
    world.off.set('activeElement', 'Not found.');
    world.add({ functions: { 'lamp.on': { places: ['partStudio'], needs: [], run: () => 1 } } });
    expect(world.call('lamp.on', {})).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('could not find the activeElement') } });
  });

  it('lists how each flagged function is sent, and takes no flag the runtime would pass over', () => {
    const world = pageWorld(partStudio());
    world.add({
      functions: {
        'a.shown': { owner: 'effect', needs: [], run: () => 1 },
        'a.write': { bound: 'tab', inTurn: true, needs: [], run: () => 1 },
        'a.read': { needs: [], run: () => 1 },
      },
    });
    expect(world.calls()).toMatchObject({ 'a.shown': { owner: 'effect' }, 'a.write': { bound: 'tab', inTurn: true } });
    expect(world.calls()['a.read']).toBeUndefined();
    // A function of the document, by its places, any piece it needs or its own word, waits for the document.
    world.add({
      functions: {
        'a.place': { places: ['partStudio'], needs: [], run: () => 1 },
        'a.model': { needs: ['documentModel'], run: () => 1 },
        'a.service': { needs: ['documentServices'], run: () => 1 },
        'a.said': { document: true, needs: () => [], run: () => 1 },
      },
    });
    expect([world.calls()['a.place'], world.calls()['a.model'], world.calls()['a.service'], world.calls()['a.said']]).toEqual([
      { document: true },
      { document: true },
      { document: true },
      { document: true },
    ]);
    // @ts-expect-error: an effect the caller shows does not wait its turn.
    const shown: CallFlags = { owner: 'effect', inTurn: true };
    // @ts-expect-error: only a call bound to what was open waits its turn.
    const unbound: CallFlags = { inTurn: true };
    expect([shown, unbound]).toHaveLength(2);
  });

  it("ends every kit's effects in one own call, for one caller or all, and answers once a queued end is done", async () => {
    const world = pageWorld({});
    const ended: string[] = [];
    let finish = () => {};
    world.endsEffects((owner) => void ended.push(`view ${owner}`));
    world.endsEffects((owner) => new Promise<void>((resolve) => (finish = () => (ended.push(`shapes ${owner}`), resolve()))));
    expect(world.calls()['view.endEffects']).toEqual({ own: true });
    const answer = world.call('view.endEffects', { owner: 'acme' });
    expect(ended).toEqual(['view acme']);
    finish();
    expect(await answer).toEqual({ value: {} });
    expect(ended).toEqual(['view acme', 'shapes acme']);
  });

  it("answers a kit's rejected end once every other kit's end is done", async () => {
    const world = pageWorld({});
    let finish = () => {};
    let done = false;
    world.endsEffects(() => Promise.reject(new RangeError('no such caller')));
    world.endsEffects(() => new Promise<void>((resolve) => (finish = () => ((done = true), resolve()))));
    const answer = world.call('view.endEffects', { owner: 'acme' });
    finish();
    expect(await answer).toMatchObject({ error: { code: 'invalid-args' } });
    expect(done).toBe(true);
  });

  it("ends every kit's effects though one kit's end throws, and answers that kit's error", async () => {
    const world = pageWorld({});
    const ended: string[] = [];
    world.endsEffects(() => {
      throw new RangeError('no such caller');
    });
    world.endsEffects((owner) => void ended.push(`shapes ${owner}`));
    expect(await world.call('view.endEffects', { owner: 'acme' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(ended).toEqual(['shapes acme']);
  });
});

describe('sending to Onshape', () => {
  // A message as Onshape's classes make them, with its name on the prototype.
  const message = (name: string, fields: Record<string, unknown> = {}) => Object.assign(Object.create({ getMessageName: () => name }) as object, fields);
  const connection = () => {
    const sent: unknown[][] = [];
    return { sent, callAndPromise: (...args: unknown[]) => (sent.push(args), Promise.resolve({})) };
  };

  it('hands an ordinary message to the connection', async () => {
    const to = connection();
    const commit = message('ui.GBTUiCommit', { elementId: 'e1' });
    await sendToOnshape(to, 'callAndPromise', commit);
    expect(to.sent).toEqual([[commit]]);
  });

  it('refuses the messages Onshape never answers, and sends nothing', () => {
    const to = connection();
    const refuses = (sent: object) => {
      try {
        sendToOnshape(to, 'callAndPromise', sent);
      } catch (error) {
        return error instanceof Failure ? error.message : `not a failure: ${String(error)}`;
      }
      return 'sent';
    };
    expect(refuses(message('assembly.GBTUniqueMatrixTransformOccurrences'))).toMatch(/never answers/);
    expect(refuses(message('ui.assembly.drag.GBTUiAssemblyTranslationStart', { measureDuringDragCall: null }))).toMatch(/never answers/);
    // As a fresh message leaves the field.
    expect(refuses(message('ui.assembly.drag.GBTUiAssemblyTranslationStart', { measureDuringDragCall: undefined }))).toMatch(/never answers/);
    expect(to.sent).toEqual([]);
    expect(refuses(message('ui.assembly.drag.GBTUiAssemblyTranslationStart', { measureDuringDragCall: message('ui.GBTUiMeasureCall') }))).toBe('sent');
    // Only a drag's start leaves its end unanswered.
    expect(refuses(message('ui.assembly.GBTUiAssemblyInsertOccurrence', { measureDuringDragCall: null }))).toBe('sent');
  });
});
