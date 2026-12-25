import { describe, expect, it, vi } from 'vitest';
import { pageWorld } from './onshape-base.ts';
import { documentKit } from './onshape-document.ts';

const onshapeDocument = (root: unknown) => {
  const world = pageWorld(root);
  documentKit(world);
  return world;
};

// A stand-in for what Onshape's Measure and Mass properties tools use: their calls over the tab's
// connection, answered as Onshape answered them for a 40 x 20 x 25 mm box at the origin. It tests
// the toolkit's own rules. Whether Onshape answers so is checked by the measuring scenario.

type Sent = { name: string; fields: Record<string, unknown> };
const vector = (x: number, y: number, z: number) => ({ x, y, z });

const node = (kind: string, displayName: string) => ({ getMessageName: () => `assembly.tree.GBTAssemblyTree${kind}`, displayName });
function measurePage(
  options: {
    elementType?: number;
    parts?: { id: string; density: number | null }[];
    instances?: string[];
    measureError?: number;
    noMeasurements?: boolean;
    silent?: boolean;
    partsLoadIn?: number;
    assemblyLoadIn?: number;
    switchesAfterFirst?: boolean;
    switchesIn?: number;
    noViewer?: boolean;
  } = {},
) {
  const sent: Sent[] = [];
  const message = (name: string) =>
    class {
      [key: string]: unknown;
      getMessageName() {
        return name;
      }
    };
  const names = [
    'ui.GBTUiAddFeatureCall',
    'ui.GBTUiMeasureCall',
    'bsedit.GBTMIndividualQuery',
    'assembly.GBTMIndividualQueryWithOccurrence',
    'ui.GBTUiMassPropCall',
    'ui.assembly.GBTUiAssemblyMassPropCall',
    'assembly.GBTOccurrence',
  ];
  const classes = Object.fromEntries(names.map((name) => [name, message(name)]));
  const parts = options.parts ?? [{ id: 'JID', density: 7850 }];
  const instances = options.instances ?? ['I1', 'I2'];
  // Onshape's answer: each quantity is its value then the least and most it may be; a centroid is x,
  // y, z then the least and most of each, and the inertia nine values then the least and most of each.
  const massAnswer = (ids: string[], useDensities: boolean) => {
    const count = ids.length;
    const missing = useDensities ? ids.filter((id) => (parts.find((p) => p.id === id)?.density ?? null) === null) : [];
    const hasMass = useDensities && missing.length === 0;
    const kg = hasMass ? 0.157 * count : 0;
    // Without a density for every part, Onshape's centroid with densities is nonsense; without
    // densities it is the center of volume.
    const centroid = useDensities && !hasMass ? [0, 0, 0] : [0.02, 0.01, 0.0125];
    const inertia = hasMass
      ? [0.0000134104, 0, 0, 0, 0.0000291104, 0, 0, 0, 0.0000261667]
      : useDensities
        ? [0, 0, 0, 0, 0, 0, 0, 0, 0]
        : [1.7e-9, 0, 0, 0, 3.7e-9, 0, 0, 0, 3.3e-9];
    return {
      error: 0,
      massProp: {
        volume: [0.00002 * count, 0, 0],
        surfaceArea: [0.0046 * count, 0, 0],
        centroid: [...centroid, 0, 0, 0, 0, 0, 0],
        inertia: [...inertia, ...Array.from({ length: 18 }, () => 0)],
        mass: [kg, 0, 0],
        hasMass,
        massMissingCount: missing.length,
      },
      entitiesMissingMass: missing,
    };
  };
  const measureAnswer = () => ({
    error: options.measureError ?? 0,
    measurements: options.noMeasurements
      ? []
      : [
          {
            measurementId: 'Mindist:',
            measurementType: 4,
            value: 0.060000000000000005,
            startPoint: vector(0.04, 0.01, 0.0125),
            endPoint: vector(0.1, 0.01, 0.0125),
          },
          { measurementId: 'Area:', measurementType: 19, value: 0.001 },
          { measurementId: 'Perpplanesangle:', measurementType: 16, value: Math.PI / 2, startPoint: vector(0, 0, 0.0125), endPoint: vector(0, 0, 0.0125) },
          { measurementId: 'Curvaturedeviation:', measurementType: 23, value: 0 },
        ],
  });
  // What another tab's connection was sent, once the person switched to it.
  const sentElsewhere: Sent[] = [];
  const elsewhere = {
    getObservableForMessageType: () => ({ subscribe: () => {} }),
    callAndPromise: async (m: Record<string, unknown> & { getMessageName(): string }) => (
      sentElsewhere.push({ name: m.getMessageName(), fields: { ...m } }),
      {}
    ),
  };
  let switched = false;
  if (options.switchesIn !== undefined) setTimeout(() => (switched = true), options.switchesIn);
  const elementConnection = {
    getObservableForMessageType: () => ({ subscribe: () => {} }),
    callAndPromise: async (m: Record<string, unknown> & { getMessageName(): string }) => {
      sent.push({ name: m.getMessageName(), fields: { ...m } });
      if (options.switchesAfterFirst) switched = true;
      if (options.silent) return new Promise(() => {});
      if (m.getMessageName() === 'ui.GBTUiMeasureCall') return measureAnswer();
      if (m.getMessageName() === 'ui.GBTUiMassPropCall') return massAnswer(m.entityIds as string[], m.useDensities as boolean);
      const paths = (m.occurrences as { path: string[] }[]).map((o) => o.path[0]!);
      return {
        ...massAnswer(
          paths.map(() => 'JID'),
          m.useDensities as boolean,
        ),
        entitiesMissingMass: m.useDensities && parts[0]!.density === null ? paths : [],
      };
    },
  };
  // The 3D view's instances, by path: the Assembly's own root, each instance, and a part of a
  // subassembly under its instance.
  const occurrences = Object.fromEntries(['', ...instances, ...instances.slice(0, 1).map((i) => `${i}.sub`)].map((path) => [path, {}]));
  // The view shows the Part Studio, and its parts are there, a while after the tab is.
  let loaded = options.partsLoadIn === undefined;
  if (!loaded) setTimeout(() => (loaded = true), options.partsLoadIn);
  // The view draws the Assembly a while after the tab shows.
  let drawn = options.assemblyLoadIn === undefined;
  if (!drawn) setTimeout(() => (drawn = true), options.assemblyLoadIn);
  const manager = {
    get assemblies() {
      return drawn ? { a1: { occurrences } } : {};
    },
    get displayedPartStudio() {
      return loaded ? { id: 'p1' } : {};
    },
  };
  const exports = Object.values(classes);
  const require = Object.assign(() => exports, { m: { m1: new Function('return class { getMessageName(){return"ui.GBTUiAddFeatureCall"} }') } });
  const tab = {
    get: (key: string) => ({ elementId: options.elementType === 1 ? 'a1' : 'p1', elementType: options.elementType ?? 0 })[key],
    getVisibleBodiesParts: () => (loaded ? parts.map((p) => ({ id: p.id, name: p.id })) : []),
    // The Assembly's tree: the second instance sits in a folder.
    definition: {
      assemblyTree: {
        pathToNodes: new Map([
          ['I1', node('Instance', 'Bolt <1>')],
          ['F1', node('Folder', 'Hardware')],
          ['F1.I2', node('Instance', 'Bolt <2>')],
          ['mateList.M1', node('Mate', 'Bolt <2>')],
        ]),
      },
    },
  };
  const model = { get: (key: string) => ({ workspaceId: 'w1', documentId: 'd1', canEdit: true })[key], getActiveElement: () => tab };
  const root = {
    webpackChunkNewton: { push: ([, , run]: [unknown, unknown, (r: typeof require) => void]) => run(require) },
    btTs: {
      ui: {
        model: { document: { Model: { getOpenDocumentModel: () => model } } },
        controller: {
          documentcontroller: {
            Controller: {
              getOpenDocumentController: () => ({
                connection: { send() {} },
                elementConnection: switched ? elsewhere : elementConnection,
                getViewer: () => (options.noViewer ? null : { getModelViewManagers: () => ({ getManager: () => manager }) }),
              }),
            },
          },
        },
      },
    },
  };
  return { kit: onshapeDocument(root), sent, sentElsewhere };
}

const box = {
  mass: 0.157,
  volume: 20000,
  area: 4600,
  centroid: [20, 10, 12.5],
  inertia: [
    [13.4104, 0, 0],
    [0, 29.1104, 0],
    [0, 0, 26.1667],
  ],
  withoutMaterial: [],
};

describe('partStudio.massProperties', () => {
  it("answers every part's mass properties together, in millimeters and kilograms, as the Mass properties tool gets them", async () => {
    const { kit, sent } = measurePage({ parts: [{ id: 'JID', density: 7850 }] });
    expect(await kit.call('partStudio.massProperties', {})).toEqual({ value: box });
    expect(sent.map((s) => [s.name, s.fields.elementId, s.fields.entityIds, s.fields.useDensities])).toEqual([['ui.GBTUiMassPropCall', 'p1', ['JID'], true]]);
  });

  it('answers no mass, and the center of volume, when a part has no material, and names the parts', async () => {
    const { kit } = measurePage({
      parts: [
        { id: 'JID', density: null },
        { id: 'JKD', density: 2700 },
      ],
    });
    expect(await kit.call('partStudio.massProperties', {})).toEqual({
      value: { mass: null, volume: 40000, area: 9200, centroid: [20, 10, 12.5], inertia: null, withoutMaterial: ['JID'] },
    });
  });

  it('answers the parts asked for, and refuses a part the Part Studio does not have', async () => {
    const { kit, sent } = measurePage({
      parts: [
        { id: 'JID', density: 7850 },
        { id: 'JKD', density: 7850 },
      ],
    });
    expect(await kit.call('partStudio.massProperties', { parts: ['JKD'] })).toEqual({ value: box });
    expect(sent.map((s) => s.fields.entityIds)).toEqual([['JKD']]);
    expect(await kit.call('partStudio.massProperties', { parts: ['JZZ'] })).toMatchObject({
      error: { code: 'not-found', message: expect.stringContaining('JZZ') },
    });
    expect(await kit.call('partStudio.massProperties', { parts: 'JKD' })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it('waits for the parts of a Part Studio that just opened, rather than answer none', async () => {
    const { kit, sent } = measurePage({ partsLoadIn: 50 });
    expect(await kit.call('partStudio.massProperties', {})).toEqual({ value: box });
    expect(sent.map((s) => s.fields.entityIds)).toEqual([['JID']]);
  });

  it("asks again for the center of volume on the connection it first asked on, never another tab's", async () => {
    const { kit, sent, sentElsewhere } = measurePage({ parts: [{ id: 'JID', density: null }], switchesAfterFirst: true });
    expect(await kit.call('partStudio.massProperties', {})).toMatchObject({ value: { mass: null, centroid: [20, 10, 12.5] } });
    expect(sent.map((s) => s.fields.useDensities)).toEqual([true, false]);
    expect(sentElsewhere).toEqual([]);
  });

  it('answers nothing of everything in a Part Studio with no parts, without asking Onshape', async () => {
    const { kit, sent } = measurePage({ parts: [] });
    expect(await kit.call('partStudio.massProperties', {})).toEqual({
      value: {
        mass: 0,
        volume: 0,
        area: 0,
        centroid: [0, 0, 0],
        inertia: [
          [0, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
        ],
        withoutMaterial: [],
      },
    });
    expect(sent).toEqual([]);
  });

  it('works only in a Part Studio', async () => {
    expect(await measurePage({ elementType: 1 }).kit.call('partStudio.massProperties', {})).toMatchObject({
      error: { code: 'wrong-place', message: expect.stringContaining('Part Studio') },
    });
  });

  it('fails in time when Onshape never answers, rather than hold the tab', async () => {
    vi.useFakeTimers();
    try {
      const answer = measurePage({ silent: true }).kit.call('partStudio.massProperties', {});
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await answer).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('did not answer in time') } });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('assembly.massProperties', () => {
  it('answers the whole Assembly from each instance at its top, as the Mass properties tool does', async () => {
    const { kit, sent } = measurePage({ elementType: 1 });
    expect(await kit.call('assembly.massProperties', {})).toMatchObject({ value: { mass: 0.314, volume: 40000, withoutMaterial: [] } });
    expect(sent.map((s) => [s.name, s.fields.elementId, (s.fields.occurrences as { path: string[] }[]).map((o) => o.path), s.fields.useDensities])).toEqual([
      ['ui.assembly.GBTUiAssemblyMassPropCall', 'a1', [['I1'], ['I2']], true],
    ]);
  });

  it("sends on the tab's own connection even if another tab shows while it is drawn", async () => {
    for (const [name, args] of [
      ['assembly.massProperties', {}],
      ['assembly.measure', { entities: [{ instance: 'I1', id: 'JIO' }] }],
    ] as const) {
      const { kit, sent, sentElsewhere } = measurePage({ elementType: 1, assemblyLoadIn: 60, switchesIn: 20 });
      expect(await kit.call(name, args)).toHaveProperty('value');
      expect(sent).toHaveLength(1);
      expect(sentElsewhere).toEqual([]);
    }
    const { kit, sentElsewhere } = measurePage({ partsLoadIn: 60, switchesIn: 20 });
    await kit.call('partStudio.massProperties', {});
    expect(sentElsewhere).toEqual([]);
  });

  it('a tab with no 3D view leaves the functions on, and says so when one is called', async () => {
    const { kit } = measurePage({ elementType: 1, noViewer: true });
    expect(
      kit
        .selfTest()
        .filter((r) => !r.ok)
        .map((r) => r.piece),
    ).not.toEqual(expect.arrayContaining([expect.stringMatching(/measure|mass|View/)]));
    expect(await kit.call('assembly.massProperties', {})).toMatchObject({ error: { code: 'not-available', message: expect.stringContaining('3D view') } });
  });

  it('waits for the view to draw an Assembly that just opened, rather than answer it empty', async () => {
    const { kit } = measurePage({ elementType: 1, assemblyLoadIn: 50 });
    expect(await kit.call('assembly.massProperties', {})).toMatchObject({ value: { mass: 0.314 } });
    expect(
      await measurePage({ elementType: 1, assemblyLoadIn: 50 }).kit.call('assembly.measure', { entities: [{ instance: 'I1', id: 'JIO' }] }),
    ).toHaveProperty('value');
  });

  it('answers the instances asked for, names those with no material, and refuses one the Assembly does not have', async () => {
    const { kit, sent } = measurePage({ elementType: 1, parts: [{ id: 'JID', density: null }] });
    expect(await kit.call('assembly.massProperties', { instances: ['I2'] })).toMatchObject({
      value: { mass: null, inertia: null, centroid: [20, 10, 12.5], withoutMaterial: ['I2'] },
    });
    expect(sent.map((s) => (s.fields.occurrences as { path: string[] }[]).map((o) => o.path))).toEqual([[['I2']], [['I2']]]);
    expect(await kit.call('assembly.massProperties', { instances: ['I9'] })).toMatchObject({
      error: { code: 'not-found', message: expect.stringContaining('I9') },
    });
  });

  it('takes an instance by the name the tree shows, in a folder too, and not a mate of that name', async () => {
    const { kit, sent } = measurePage({ elementType: 1, parts: [{ id: 'JID', density: null }] });
    expect(await kit.call('assembly.massProperties', { instances: ['Bolt <2>'] })).toMatchObject({ value: { withoutMaterial: ['I2'] } });
    expect(
      await kit.call('assembly.measure', {
        entities: [
          { instance: 'Bolt <2>', id: 'JIO' },
          { path: ['Bolt <1>', 'sub'], id: 'JIC' },
        ],
      }),
    ).toHaveProperty('value');
    expect(sent.map((s) => ((s.fields.occurrences ?? s.fields.entityQueries) as { path: string[] }[]).map((o) => o.path))).toEqual([
      [['I2']],
      [['I2']],
      [['I2'], ['I1', 'sub']],
    ]);
  });

  it('takes an instance inside a sub-assembly by its path, and refuses a path the Assembly does not show', async () => {
    const { kit, sent } = measurePage({ elementType: 1 });
    expect(await kit.call('assembly.massProperties', { instances: [{ path: ['Bolt <1>', 'sub'] }, 'I2'] })).toHaveProperty('value');
    expect(await kit.call('assembly.massProperties', { instances: [{ path: ['I2', 'sub'] }] })).toMatchObject({
      error: { code: 'not-found', message: expect.stringContaining('I2 > sub') },
    });
    expect(await kit.call('assembly.massProperties', { instances: [{ path: [] }] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(sent.map((s) => (s.fields.occurrences as { path: string[] }[]).map((o) => o.path))).toEqual([[['I1', 'sub'], ['I2']]]);
  });

  it('works only in an Assembly', async () => {
    expect(await measurePage().kit.call('assembly.massProperties', {})).toMatchObject({
      error: { code: 'wrong-place', message: expect.stringContaining('Assembly') },
    });
  });
});

describe('measure', () => {
  const measured = [
    { type: 'minDistance', value: 60, from: [40, 10, 12.5], to: [100, 10, 12.5] },
    { type: 'area', value: 1000 },
    { type: 'perpendicularPlaneAngle', value: 90 },
  ];

  it("measures faces, edges and points of a Part Studio by Onshape's ids, as the Measure tool does, in millimeters and degrees", async () => {
    const { kit, sent } = measurePage();
    expect(await kit.call('partStudio.measure', { ids: ['JIO', 'JIW'] })).toEqual({ value: measured });
    const [call] = sent;
    expect([call!.name, call!.fields.elementId, call!.fields.measurementReference, call!.fields.customOriginCoordinateSystem]).toEqual([
      'ui.GBTUiMeasureCall',
      'p1',
      null,
      null,
    ]);
    expect(
      (call!.fields.entityQueries as Record<string, unknown>[]).map((q) => [(q as { getMessageName(): string }).getMessageName(), q.deterministicIds]),
    ).toEqual([
      ['bsedit.GBTMIndividualQuery', ['JIO']],
      ['bsedit.GBTMIndividualQuery', ['JIW']],
    ]);
  });

  it('measures faces of instances of an Assembly, each by its instance', async () => {
    const { kit, sent } = measurePage({ elementType: 1 });
    expect(
      await kit.call('assembly.measure', {
        entities: [
          { instance: 'I1', id: 'JIO' },
          { instance: 'I2', id: 'JIW' },
        ],
      }),
    ).toEqual({ value: measured });
    expect(
      (sent[0]!.fields.entityQueries as Record<string, unknown>[]).map((q) => [
        (q as { getMessageName(): string }).getMessageName(),
        q.path,
        q.deterministicIds,
      ]),
    ).toEqual([
      ['assembly.GBTMIndividualQueryWithOccurrence', ['I1'], ['JIO']],
      ['assembly.GBTMIndividualQueryWithOccurrence', ['I2'], ['JIW']],
    ]);
  });

  it('measures a face of an instance inside a sub-assembly by its path, as a picked item has it', async () => {
    const { kit, sent } = measurePage({ elementType: 1 });
    const picked = { kind: 'face', id: 'JIW', surface: 'plane', path: ['I2'] };
    expect(await kit.call('assembly.measure', { entities: [{ path: ['I1', 'S2'], id: 'JIO' }, picked] })).toEqual({ value: measured });
    expect((sent[0]!.fields.entityQueries as Record<string, unknown>[]).map((q) => [q.path, q.deterministicIds])).toEqual([
      [['I1', 'S2'], ['JIO']],
      [['I2'], ['JIW']],
    ]);
    expect(await kit.call('assembly.measure', { entities: [{ path: ['I9', 'S2'], id: 'JIO' }] })).toMatchObject({
      error: { code: 'not-found', message: expect.stringContaining('I9') },
    });
    expect(await kit.call('assembly.measure', { entities: [{ instance: 'I1', path: ['I1'], id: 'JIO' }] })).toMatchObject({ error: { code: 'invalid-args' } });
  });

  it('refuses before sending what is not a list of ids, or an instance the Assembly does not have', async () => {
    const { kit, sent } = measurePage({ elementType: 1 });
    expect(await kit.call('assembly.measure', { entities: [{ instance: 'I9', id: 'JIO' }] })).toMatchObject({
      error: { code: 'not-found', message: expect.stringContaining('I9') },
    });
    expect(await kit.call('assembly.measure', { entities: [] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await measurePage().kit.call('partStudio.measure', { ids: [] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(await measurePage().kit.call('partStudio.measure', { ids: [3] })).toMatchObject({ error: { code: 'invalid-args' } });
    expect(sent).toEqual([]);
  });

  it('refuses what Onshape cannot measure, such as a whole part, or an id that is not there', async () => {
    expect(await measurePage({ measureError: 17 }).kit.call('partStudio.measure', { ids: ['JID'] })).toMatchObject({ error: { code: 'rejected' } });
    expect(await measurePage({ noMeasurements: true }).kit.call('partStudio.measure', { ids: ['JZZ'] })).toMatchObject({
      error: { code: 'rejected', message: expect.stringContaining('JZZ') },
    });
  });

  it('works only in its own place', async () => {
    expect(await measurePage({ elementType: 1 }).kit.call('partStudio.measure', { ids: ['JIO'] })).toMatchObject({
      error: { code: 'wrong-place', message: expect.stringContaining('Part Studio') },
    });
    expect(await measurePage().kit.call('assembly.measure', { entities: [{ instance: 'I1', id: 'JIO' }] })).toMatchObject({
      error: { code: 'wrong-place', message: expect.stringContaining('Assembly') },
    });
  });
});
