import { edgeRef, observation } from '@cadflow/contracts/geometry';
import { describe, expect, it, vi } from 'vitest';
import { pageWorld } from './onshape-base.ts';
import { documentKit } from './onshape-document.ts';

// A stand-in for Onshape's page as reads of edges use it: the tab on screen, the document's
// microversion, the tab's configuration as partStudio.configuration reads it, and Measure's call over the tab's connection, answering one edge at a time
// as Onshape answers one edge: its length, a face's area, or nothing for an id it cannot find. It
// tests the toolkit's own rules. Whether Onshape answers so is checked by the edge-lengths scenario.

type Answer = { error: number; measurements: { measurementType: number; value: number }[] };
const edge = (meters: number): Answer => ({ error: 0, measurements: [{ measurementType: 10, value: meters }] });
type State = {
  microversion: string;
  element: string;
  elementType: number;
  configuration: Record<string, string>;
  broken: boolean;
  sent: { ids: unknown; path: unknown; elementId: unknown }[];
};

function edgePage(
  options: {
    elementType?: number;
    answers?: Record<string, Answer>;
    configured?: boolean | 'odd';
    workspaceId?: string | null;
    during?: (page: State) => void;
    silent?: boolean;
    fail?: string[];
  } = {},
) {
  const state: State = {
    microversion: 'mv1',
    element: options.elementType === 1 ? 'a1' : 'p1',
    elementType: options.elementType ?? 0,
    configuration: {},
    broken: false,
    sent: [],
  };
  const answers: Record<string, Answer> = options.answers ?? {
    E1: edge(0.00031),
    E2: edge(0.0005),
    F1: { error: 0, measurements: [{ measurementType: 19, value: 1e-6 }] },
    P1: { error: 17, measurements: [] },
  };
  const message = (name: string) =>
    class {
      [key: string]: unknown;
      getMessageName() {
        return name;
      }
    };
  const names = ['ui.GBTUiAddFeatureCall', 'ui.GBTUiMeasureCall', 'bsedit.GBTMIndividualQuery', 'assembly.GBTMIndividualQueryWithOccurrence'];
  const exports = names.map(message);
  const require = Object.assign(() => exports, { m: { m1: new Function('return class { getMessageName(){return"ui.GBTUiAddFeatureCall"} }') } });
  const connection = {
    getObservableForMessageType: () => ({ subscribe: () => {} }),
    callAndPromise: async (m: { elementId: unknown; entityQueries: { deterministicIds: string[]; path?: string[] }[] }) => {
      const [query] = m.entityQueries;
      state.sent.push({ ids: query!.deterministicIds, path: query!.path, elementId: m.elementId });
      if (options.silent) return new Promise(() => {});
      await Promise.resolve();
      options.during?.(state);
      return answers[query!.deterministicIds[0]!] ?? { error: 0, measurements: [] };
    },
  };
  // The tab's own microversion never moves here: a read goes by the document's.
  const tab = { get: (key: string) => ({ elementId: state.element, elementType: state.elementType, microversionId: { theId: 'tab' } })[key] };
  const model = {
    get: (key: string) =>
      ({
        workspaceId: options.workspaceId === undefined ? 'w1' : options.workspaceId,
        documentId: state.broken ? undefined : 'd1',
        microversionId: { theId: state.microversion },
      })[key],
    getActiveElement: () => tab,
  };
  const root = {
    webpackChunkNewton: { push: ([, , run]: [unknown, unknown, (r: typeof require) => void]) => run(require) },
    btTs: {
      injector: {
        ConfigurationsService: {
          getElementConfiguration: () => ({ configurationParameters: options.configured === 'odd' ? {} : options.configured ? [{}] : [] }),
          getElementConfigurationPlainObject: () => ({ ...state.configuration }),
        },
      },
      ui: {
        model: { document: { Model: { getOpenDocumentModel: () => model } } },
        controller: { documentcontroller: { Controller: { getOpenDocumentController: () => ({ elementConnection: connection }) } } },
      },
    },
  };
  const world = pageWorld(root);
  for (const piece of options.fail ?? []) world.off.set(piece, 'Not found.');
  documentKit(world);
  world.add({
    functions: { 'partStudio.configuration': { places: ['partStudio'], needs: [], run: () => ({ inputs: [], values: { ...state.configuration } }) } },
  });
  return { world, state };
}

const seen = { documentId: 'd1', workspaceId: 'w1', elementId: 'p1', place: 'partStudio', configuration: '', microversion: 'mv1' };

describe('model.observation', () => {
  it("answers the tab, workspace, configuration and the document's microversion on screen", async () => {
    const { world, state } = edgePage();
    expect(await world.call('model.observation', {})).toEqual({ value: seen });
    state.configuration = { size: 'Huge', angle: '30 deg' };
    expect(await world.call('model.observation', {})).toEqual({ value: { ...seen, configuration: '{"angle":"30 deg","size":"Huge"}' } });
  });

  it('observes an Assembly with no configuration, and refuses a configured one it cannot tell apart', async () => {
    expect(await edgePage({ elementType: 1 }).world.call('model.observation', {})).toEqual({ value: { ...seen, elementId: 'a1', place: 'assembly' } });
    expect(await edgePage({ elementType: 1, configured: true }).world.call('model.observation', {})).toMatchObject({ error: { code: 'not-available' } });
    expect(await edgePage({ elementType: 1, configured: 'odd' }).world.call('model.observation', {})).toMatchObject({
      error: { code: 'not-available', message: expect.stringContaining('shape') },
    });
  });

  it('looks for the configurations it reads in an Assembly as in a Part Studio', () => {
    expect(
      edgePage({ elementType: 1 })
        .world.selfTest(false)
        .map((check) => check.piece),
    ).toContain('configurations');
  });

  it('refuses a version, which has no workspace, and a place that is no Part Studio or Assembly', async () => {
    expect(await edgePage({ workspaceId: null }).world.call('model.observation', {})).toMatchObject({ error: { code: 'wrong-place' } });
    expect(await edgePage({ elementType: 8 }).world.call('model.observation', {})).toMatchObject({ error: { code: 'wrong-place' } });
  });
});

describe('model.edgeLengths', () => {
  it('measures each edge on its own and answers every one, in order, in millimeters', async () => {
    const { world, state } = edgePage();
    const read = await world.call('model.edgeLengths', { edges: [{ id: 'E1' }, { id: 'F1' }, { id: 'GONE' }, { id: 'P1' }, { id: 'E2' }] });
    expect(read).toEqual({
      value: {
        observation: seen,
        edges: [
          { edge: { id: 'E1' }, length: { value: 0.31, unit: 'mm' } },
          { edge: { id: 'F1' }, error: { code: 'not-an-edge', message: expect.any(String) } },
          { edge: { id: 'GONE' }, error: { code: 'not-found', message: expect.any(String) } },
          { edge: { id: 'P1' }, error: { code: 'not-an-edge', message: expect.any(String) } },
          { edge: { id: 'E2' }, length: { value: 0.5, unit: 'mm' } },
        ],
        complete: false,
      },
    });
    expect(state.sent.map((s) => s.ids)).toEqual([['E1'], ['F1'], ['GONE'], ['P1'], ['E2']]);
  });

  it('answers no edges as a complete read', async () => {
    expect(await edgePage().world.call('model.edgeLengths', { edges: [] })).toEqual({ value: { observation: seen, edges: [], complete: true } });
  });

  it('reads only the id and path of what it is given, so a length a caller makes up is never answered', async () => {
    const { world } = edgePage();
    const read = (await world.call('model.edgeLengths', { edges: [{ id: 'E1', kind: 'edge', length: 99 }] })) as { value: { edges: unknown[] } };
    expect(read.value.edges).toEqual([{ edge: { id: 'E1' }, length: { value: 0.31, unit: 'mm' } }]);
  });

  it('measures past the first 100 edges as limit, and is then not complete', async () => {
    const answers = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`E${i}`, edge(0.001)]));
    const { world, state } = edgePage({ answers });
    const read = (await world.call('model.edgeLengths', { edges: Object.keys(answers).map((id) => ({ id })) })) as {
      value: { edges: { error?: { code: string } }[]; complete: boolean };
    };
    expect(read.value.edges.filter((e) => e.error?.code === 'limit')).toHaveLength(1);
    expect(read.value.edges.at(-1)?.error?.code).toBe('limit');
    expect(read.value.complete).toBe(false);
    expect(state.sent).toHaveLength(100);
  });

  it('names an Assembly edge by its instance path, and refuses one without a path there', async () => {
    const { world, state } = edgePage({ elementType: 1 });
    const read = (await world.call('model.edgeLengths', { edges: [{ id: 'E1', path: ['I1', 'I2'] }, { id: 'E2' }] })) as { value: { edges: unknown[] } };
    expect(read.value.edges).toEqual([
      { edge: { id: 'E1', path: ['I1', 'I2'] }, length: { value: 0.31, unit: 'mm' } },
      { edge: { id: 'E2' }, error: { code: 'not-found', message: expect.any(String) } },
    ]);
    expect(state.sent).toEqual([{ ids: ['E1'], path: ['I1', 'I2'], elementId: 'a1' }]);
  });

  it('reads the observation it is given, and refuses a changed model or configuration as stale', async () => {
    const { world, state } = edgePage();
    expect(await world.call('model.edgeLengths', { edges: [{ id: 'E1' }], observation: seen })).toMatchObject({ value: { complete: true } });
    state.microversion = 'mv2';
    expect(await world.call('model.edgeLengths', { edges: [{ id: 'E1' }], observation: seen })).toMatchObject({ error: { code: 'stale' } });
    state.microversion = 'mv1';
    state.configuration = { size: 'Huge' };
    expect(await world.call('model.edgeLengths', { edges: [{ id: 'E1' }], observation: seen })).toMatchObject({ error: { code: 'stale' } });
    expect(state.sent).toHaveLength(1);
  });

  it('refuses an observation of another tab or document as wrong-target, and reads nothing in its place', async () => {
    const { world, state } = edgePage();
    expect(await world.call('model.edgeLengths', { edges: [{ id: 'E1' }], observation: { ...seen, elementId: 'p2' } })).toMatchObject({
      error: { code: 'wrong-target' },
    });
    expect(await world.call('model.edgeLengths', { edges: [{ id: 'E1' }], observation: { ...seen, documentId: 'd2' } })).toMatchObject({
      error: { code: 'wrong-target' },
    });
    expect(await world.call('model.edgeLengths', { edges: [{ id: 'E1', path: ['I1'] }], observation: { ...seen, place: 'assembly' } })).toMatchObject({
      error: { code: 'wrong-target' },
    });
    expect(state.sent).toHaveLength(0);
    // Another tab is wrong-target even where its own configuration cannot be read.
    const configured = edgePage({ elementType: 1, configured: true });
    expect(await configured.world.call('model.edgeLengths', { edges: [{ id: 'E1' }], observation: seen })).toMatchObject({ error: { code: 'wrong-target' } });
  });

  it('fails as stale when the model changes while it reads, and as wrong-target when another tab shows', async () => {
    let edits = edgePage({ during: (page) => (page.microversion = 'mv2') });
    expect(await edits.world.call('model.edgeLengths', { edges: [{ id: 'E1' }, { id: 'E2' }] })).toMatchObject({ error: { code: 'stale' } });
    expect(edits.state.sent).toHaveLength(1);
    edits = edgePage({ during: (page) => ((page.element = 'p2'), (page.microversion = 'other')) });
    expect(await edits.world.call('model.edgeLengths', { edges: [{ id: 'E1' }, { id: 'E2' }] })).toMatchObject({ error: { code: 'wrong-target' } });
    edits = edgePage({ during: (page) => (page.elementType = 5) });
    expect(await edits.world.call('model.edgeLengths', { edges: [{ id: 'E1' }] })).toMatchObject({ error: { code: 'wrong-target' } });
  });

  it('checks the tab before Measure, so an observation is wrong-target in a Drawing or where Measure is missing', async () => {
    const drawing = edgePage({ elementType: 2 });
    expect(await drawing.world.call('model.edgeLengths', { edges: [{ id: 'E1' }], observation: seen })).toMatchObject({ error: { code: 'wrong-target' } });
    const loading = edgePage({ elementType: 1, fail: ['measure'] });
    expect(await loading.world.call('model.edgeLengths', { edges: [{ id: 'E1' }], observation: seen })).toMatchObject({ error: { code: 'wrong-target' } });
    expect(await loading.world.call('model.edgeLengths', { edges: [{ id: 'E1', path: ['I1'] }] })).toMatchObject({ error: { code: 'not-available' } });
  });

  it('tells a page it can no longer read apart from another tab', async () => {
    const { world } = edgePage({ during: (page) => (page.broken = true) });
    expect(await world.call('model.edgeLengths', { edges: [{ id: 'E1' }, { id: 'E2' }] })).toMatchObject({ error: { code: 'not-available' } });
  });

  it('ends within its time, a slow edge failed and the rest limit, never past it', async () => {
    vi.useFakeTimers();
    try {
      const { world, state } = edgePage({ silent: true });
      const reading = world.call('model.edgeLengths', { edges: [{ id: 'E1' }, { id: 'E2' }, { id: 'E3' }] }) as Promise<{
        value: { edges: { error?: { code: string } }[] };
      }>;
      await vi.advanceTimersByTimeAsync(30_000);
      const read = await reading;
      expect(read.value.edges.map((e) => e.error?.code)).toEqual(['failed', 'failed', 'limit']);
      expect(state.sent).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses edges that are not a list of refs, and an observation not as model.observation answers it', async () => {
    const { world } = edgePage();
    expect(await world.call('model.edgeLengths', { edges: 'E1' })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await world.call('model.edgeLengths', { edges: [{ id: '' }] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await world.call('model.edgeLengths', { edges: [{ id: 'E1', path: [] }] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await world.call('model.edgeLengths', { edges: [{ id: 'E'.repeat(201) }] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await world.call('model.edgeLengths', { edges: [{ id: 'E1', path: Array.from({ length: 51 }, () => 'I1') }] })).toMatchObject({
      error: { code: 'invalid-args' },
    });
    expect(await world.call('model.edgeLengths', { edges: [], observation: { ...seen, place: 'drawing' } })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await world.call('model.edgeLengths', { edges: [], observation: { ...seen, microversion: 'm'.repeat(201) } })).toMatchObject({
      error: { code: 'invalid-args' },
    });
    expect(await world.call('model.edgeLengths', { edges: Array.from({ length: 10_001 }, () => ({ id: 'E1' })) })).toMatchObject({
      error: { code: 'invalid-args' },
    });
  });

  it("refuses just what the contract's schemas refuse, though it checks by hand", async () => {
    const { world } = edgePage();
    const refused = async (args: unknown) => ((await world.call('model.edgeLengths', args)) as { error?: { code: string } }).error?.code === 'invalid-args';
    const long = 'x'.repeat(201);
    const refs: unknown[] = [
      { id: 'E1' },
      { id: 'E1', path: ['I1'] },
      { id: 'E1', kind: 'edge' },
      { id: '' },
      { id: long },
      { id: 'x'.repeat(200) },
      { id: 7 },
      { id: 'E1', path: [] },
      { id: 'E1', path: ['I1', ''] },
      { id: 'E1', path: [long] },
      { id: 'E1', path: Array.from({ length: 50 }, () => 'I1') },
      { id: 'E1', path: Array.from({ length: 51 }, () => 'I1') },
      { id: 'E1', path: 'I1' },
      null,
      'E1',
    ];
    for (const ref of refs) expect([ref, await refused({ edges: [ref] })]).toEqual([ref, !edgeRef.safeParse(ref).success]);
    const observations: unknown[] = [
      seen,
      { ...seen, place: 'drawing' },
      { ...seen, configuration: 3 },
      { ...seen, configuration: '' },
      { ...seen, microversion: long },
      { ...seen, documentId: '' },
      { ...seen, note: 'mine' },
      { documentId: 'd1' },
      [],
      null,
    ];
    for (const given of observations) expect([given, await refused({ edges: [], observation: given })]).toEqual([given, !observation.safeParse(given).success]);
  });

  it('refuses an observation with anything added to it, as the contract does', async () => {
    const { world } = edgePage();
    expect(await world.call('model.edgeLengths', { edges: [], observation: { ...seen, note: 'mine' } })).toMatchObject({ error: { code: 'invalid-args' } });
  });
});

describe('selection.edgeLengths', () => {
  const selecting = (items: unknown[], options: Parameters<typeof edgePage>[0] = {}) => {
    const page = edgePage(options);
    page.world.add({ functions: { 'selection.items': { needs: [], run: async () => items } } });
    return page;
  };

  it('measures the selected edges and lists what else is selected', async () => {
    const { world } = selecting([
      { kind: 'edge', id: 'E1', curve: 'line', length: 99 },
      { kind: 'face', id: 'F1', surface: 'plane' },
      { kind: 'edge', id: 'E2', curve: 'line' },
    ]);
    expect(await world.call('selection.edgeLengths', {})).toEqual({
      value: {
        observation: seen,
        edges: [
          { edge: { id: 'E1' }, length: { value: 0.31, unit: 'mm' } },
          { edge: { id: 'E2' }, length: { value: 0.5, unit: 'mm' } },
        ],
        complete: true,
        skipped: [{ id: 'F1', kind: 'face' }],
      },
    });
  });

  it('tells nothing selected from no edge selected', async () => {
    expect(await selecting([]).world.call('selection.edgeLengths', {})).toMatchObject({ value: { edges: [], complete: true, skipped: [] } });
    expect(await selecting([{ kind: 'face', id: 'F1' }]).world.call('selection.edgeLengths', {})).toMatchObject({
      value: { edges: [], complete: true, skipped: [{ id: 'F1', kind: 'face' }] },
    });
  });

  it('keeps the path of an edge selected in an Assembly', async () => {
    const { world, state } = selecting([{ kind: 'edge', id: 'E1', path: ['I1'] }], { elementType: 1 });
    expect(await world.call('selection.edgeLengths', {})).toMatchObject({
      value: { edges: [{ edge: { id: 'E1', path: ['I1'] }, length: { value: 0.31, unit: 'mm' } }] },
    });
    expect(state.sent).toEqual([{ ids: ['E1'], path: ['I1'], elementId: 'a1' }]);
  });
});
