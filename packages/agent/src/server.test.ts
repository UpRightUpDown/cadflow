import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Item, PartGeometry, Point } from '@cadflow/api/cadflow.d.ts';
import { closeFakes, fakeCadflow, token } from '@cadflow/client/fake-cadflow';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { serveAgent } from './server.ts';

// A Part Studio with one block, 40 x 20 x 10, and a 6 mm hole through it.
const corner = (x: number, y: number, z: number) => ({ kind: 'vertex' as const, id: `V${x}/${y}/${z}`, point: [x, y, z] as Point, part: 'P1' });
const corners = [0, 40].flatMap((x) => [0, 20].flatMap((y) => [0, 10].map((z) => corner(x, y, z))));
const flat = (id: string, normal: Point) => ({
  kind: 'face' as const,
  id,
  surface: 'plane' as const,
  origin: [0, 0, 0] as Point,
  normal,
  part: 'P1',
  feature: 'x1',
  loops: [],
});
const block = (holeRadius: number, sweptAt = 0): PartGeometry => ({
  faces: [
    // A freeform face, which Onshape gives no numbers for.
    {
      kind: 'face',
      id: 'swept',
      surface: 'other',
      part: 'P1',
      feature: 'x1',
      box: [
        [sweptAt, 0, 0],
        [sweptAt + 5, 5, 5],
      ],
      loops: [],
    },
    flat('top', [0, 0, 1]),
    flat('bottom', [0, 0, -1]),
    {
      kind: 'face',
      id: 'bore',
      surface: 'cylinder',
      origin: [10, 10, 0],
      axis: [0, 0, 1],
      radius: holeRadius,
      hole: true,
      part: 'P1',
      feature: 'x2',
      box: [
        [10 - holeRadius, 10 - holeRadius, 0],
        [10 + holeRadius, 10 + holeRadius, 10],
      ],
      loops: [],
    },
  ],
  edges: [
    { kind: 'edge', id: 'edge1', curve: 'line', from: [0, 0, 10], to: [40, 0, 10], length: 40, part: 'P1', faces: ['top'], vertices: ['V0/0/10', 'V40/0/10'] },
    { kind: 'edge', id: 'rim', curve: 'circle', center: [10, 10, 10], axis: [0, 0, 1], radius: holeRadius, part: 'P1', faces: ['top', 'bore'], vertices: [] },
  ],
  vertices: corners,
  box: [
    [0, 0, 0],
    [40, 20, 10],
  ],
});

const placed = (id: string, name: string, path: string[]) => ({
  id,
  name,
  path,
  position: [0, 0, 0],
  axes: { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] },
  fixed: false,
  suppressed: false,
  hidden: false,
});

/** The document in one of cadflow's tabs: what the functions the tools call answer, and every change asked for. */
function studio() {
  const state = {
    documentId: 'd',
    workspaceId: 'w',
    versionId: null as string | null,
    canEdit: true,
    elementId: 'e1',
    elementName: 'Part Studio 1',
    place: 'partStudio',
    holeRadius: 3,
    sweptAt: 0,
    /** The planes that cut the view, which all of a document's tabs share. */
    cut: [] as unknown[],
    /** How many of cadflow's tabs are open. */
    tabs: 1,
    version: 'v1',
    text: 'one\ntwo\n',
    changes: [] as unknown[],
    /** A function that fails once a change was made. */
    breaks: '',
    /** Functions that always fail. */
    unreadable: [] as string[],
    /** The function during whose call the person opens another tab, and what that is. */
    leavesAt: '',
    leavesFor: 'partStudio',
    /** The parts it lists: a closed composite part stands for the parts in it, whose ids their faces keep. */
    parts: [{ id: 'P1', name: 'Block' }],
    calls: [] as { id: string; args: unknown }[],
  };
  const functions: Record<string, (args: never) => unknown> = {
    'cadflow.document.info': () => ({
      documentId: state.documentId,
      workspaceId: state.workspaceId,
      versionId: state.versionId,
      canEdit: state.canEdit,
      elementId: state.elementId,
      elementName: state.elementName,
      place: state.place,
    }),
    'cadflow.document.name': () => 'Bracket',
    'cadflow.document.units': () => ({ length: 'millimeter', angle: 'degree', mass: 'kilogram' }),
    'cadflow.document.tabs': () => [
      { elementId: 'e1', name: 'Part Studio 1', type: 'partStudio' },
      { elementId: 'e2', name: 'Gears', type: 'featureStudio' },
    ],
    'cadflow.document.addFeatureStudio': ({ name }: { name: string }) => ({ elementId: 'e2', name }),
    'cadflow.document.showTab': ({ tab }: { tab: string }) => {
      const studio = tab === 'Gears' || tab === 'e2';
      if (studio) Object.assign(state, { elementId: 'e2', elementName: 'Gears', place: 'featureStudio' });
      else Object.assign(state, { elementId: 'e1', elementName: 'Part Studio 1', place: 'partStudio' });
      return { elementId: studio ? 'e2' : 'e1' };
    },
    'cadflow.partStudio.features': () => [
      { id: 'x1', name: 'Extrude 1', type: 'extrude', state: 'ok' },
      { id: 'x2', name: 'Hole 1', type: 'hole', state: 'ok' },
    ],
    'cadflow.partStudio.parts': () => state.parts.map((part) => ({ ...part, material: null, color: null, opacity: 1, hidden: false })),
    // As the screen reads a face when the reader of the model does not answer for it: without its box.
    'cadflow.selection.items': () => block(state.holeRadius).faces.flatMap(({ box: _box, loops: _loops, ...face }) => (face.id === 'bore' ? [face] : [])),
    'cadflow.partStudio.problems': () => ({ problems: [], console: '' }),
    'cadflow.partStudio.massProperties': () => ({ mass: null, volume: 8000, area: 1, centroid: [0, 0, 0], inertia: null, withoutMaterial: ['P1'] }),
    'cadflow.partStudio.partGeometry': () => block(state.holeRadius, state.sweptAt),
    'cadflow.partStudio.geometry': ({ ids }: { ids: string[] }) => {
      const { faces, edges, vertices } = block(state.holeRadius, state.sweptAt);
      return ids.map((id) => ([...faces, ...edges, ...vertices] as Item[]).find((each) => each.id === id) ?? null);
    },
    'cadflow.assembly.tree': () => ({
      instances: ['S1', 'S2'].map((sub, i) => ({
        ...placed(sub, `Hinge <${i + 1}>`, [sub]),
        instances: [placed('L', 'Leaf <1>', [sub, 'L']), placed('P', 'Pin <1>', [sub, 'P'])],
      })),
      mates: [],
      connectors: [],
      relations: [],
    }),
    'cadflow.assembly.partGeometry': ({ path }: { path: string[] }) => {
      const { faces, edges, vertices, box } = block(path[0] === 'S1' ? 3 : 4);
      const on = <T extends object>(all: T[]) => all.map((each) => ({ ...each, path }));
      return { faces: on(faces), edges: on(edges), vertices: on(vertices), box };
    },
    'cadflow.assembly.geometry': ({ items }: { items: Item[] }) => items,
    'cadflow.assembly.massProperties': () => ({ mass: 1, volume: 1, area: 1, centroid: [0, 0, 0], inertia: null, withoutMaterial: [] }),
    'cadflow.view.highlight': () => null,
    'cadflow.view.section': () => state.cut,
    'cadflow.view.setSection': ({ planes }: { planes: unknown[] }) => {
      state.cut = planes;
      return planes;
    },
    'cadflow.view.picture': () => ({ format: 'png', data: '', width: 1, height: 1 }),
    'cadflow.partStudio.change': (args: unknown) => {
      state.changes.push(args);
      return { added: [], refs: {} };
    },
    'cadflow.onshape.undo': () => ({ entries: ['Suppress : Hole 1 (outside control)'] }),
    'cadflow.featureStudio.read': () => ({ text: state.text, version: state.version, committed: true, problems: [] }),
    'cadflow.featureStudio.write': ({ text }: { text: string }) => {
      Object.assign(state, { text, version: `${state.version}+` });
      return { version: state.version, committed: true, problems: [] };
    },
  };
  const answer = (method: string, params: unknown) => {
    if (method === 'tabs.list' && state.tabs === 0) return { result: { tabs: [] } };
    if (method === 'tabs.list')
      return {
        result: { tabs: [{ id: 7, title: 'Bracket', url: 'https://cad.onshape.com/', active: true, loading: false, canGoBack: false, canGoForward: false }] },
      };
    const { id, args } = params as { id: string; args: never };
    if (state.tabs === 0) return { error: 'tab-not-found' };
    // Which tab is on screen is asked around every call.
    if (id !== 'cadflow.document.info') state.calls.push({ id, args });
    if ((state.changes.length > 0 && state.breaks === id) || state.unreadable.includes(id)) return { error: 'failed' };
    if (state.place === 'featureStudio' && id.startsWith('cadflow.view.')) return { error: 'wrong-place' };
    const result = functions[id]!(args);
    if (state.leavesAt === id) Object.assign(state, { elementId: 'e3', elementName: 'Someone else', place: state.leavesFor, leavesAt: '' });
    return { result: { result } };
  };
  return { state, answer };
}

/**
 * cadflow with several tabs, each a document of its own. It opens addresses as Onshape does: Main in
 * place of a workspace that is not there, and for this test the version `one` in place of `gone`.
 */
function browser() {
  const tabs: { id: number; url: string; active: boolean; studio: ReturnType<typeof studio> | null }[] = [];
  const state = {
    signedOut: false,
    opened: [] as unknown[],
    /** A method or function that does its work and answers only once `answers` is called. */
    hangs: '',
    answers: () => {},
    /** The tab in the other pane of a split view. */
    beside: undefined as number | undefined,
  };
  const add = (url: string, active = false) => {
    const [, documentId, kind, where, element = 'e1', query = ''] = /documents\/(\w+)(?:\/(\w)\/(\w+))?(?:\/e\/(\w+))?(\?.*)?/.exec(url) ?? [];
    const made = { id: tabs.length + 1, url, active, studio: documentId && documentId !== 'gone' && !state.signedOut ? studio() : null };
    tabs.push(made);
    if (state.signedOut) made.url = 'https://cad.onshape.com/signin?r=1';
    else if (documentId === 'gone') made.url = 'https://cad.onshape.com/documents?nodeId=1';
    if (!made.studio) return made;
    const versionId = kind !== 'v' ? null : where === 'gone' ? 'one' : where;
    Object.assign(made.studio.state, { documentId, workspaceId: versionId ? 'hidden' : 'w', versionId, canEdit: !versionId });
    if (element === 'e2') Object.assign(made.studio.state, { elementId: 'e2', elementName: 'Gears', place: 'featureStudio' });
    made.url = `https://cad.onshape.com/documents/${documentId}/${versionId ? `v/${versionId}` : 'w/w'}/e/${element}${query}`;
    return made;
  };
  // The address follows the tab of the document on screen, whose configuration is its own.
  const addressOf = ({ url, studio: shown }: (typeof tabs)[number]) => {
    const at = shown && /\/e\/(\w+)/.exec(url)?.[1];
    return at && at !== shown.state.elementId ? url.replace(/\/e\/.*/, `/e/${shown.state.elementId}`) : url;
  };
  const listed = (each: (typeof tabs)[number]) => ({
    id: each.id,
    url: addressOf(each),
    active: each.active,
    title: 'Tab',
    loading: false,
    canGoBack: false,
    canGoForward: false,
  });
  const answer = (method: string, params: unknown) => {
    if (state.hangs !== '' && [method, (params as { id?: unknown }).id].includes(state.hangs)) {
      state.hangs = '';
      const done = now(method, params);
      return new Promise<ReturnType<typeof now>>((resolve) => (state.answers = () => resolve(done)));
    }
    return now(method, params);
  };
  const now = (method: string, params: unknown) => {
    if (method === 'tabs.list') return { result: { tabs: tabs.map(listed) } };
    if (method === 'layout.get') {
      const pane = (id: number, tab: number) => ({ kind: 'pane', id, tabs: [tab], active: tab });
      const active = tabs.find((each) => each.active);
      const first = active ? pane(1, active.id) : null;
      const root = state.beside === undefined ? first : { kind: 'split', id: 3, axis: 'x', ratio: 0.5, first, second: pane(2, state.beside) };
      return { result: { layout: { spaces: [{ id: 1, name: 'Space 1', root, focus: 1, zoom: null }], current: 1, sidebar: true } } };
    }
    if (method === 'tabs.open') {
      state.opened.push(params);
      const made = add((params as { url: string }).url);
      return { result: { tab: listed(made), place: made.studio ? 'partStudio' : 'none' } };
    }
    if (method === 'tabs.close') {
      const at = tabs.findIndex(({ id }) => id === (params as { id: number }).id);
      if (at < 0) return { error: 'tab-not-found' };
      tabs.splice(at, 1);
      return { result: {} };
    }
    const tab = tabs.find(({ id }) => id === (params as { tab: number }).tab);
    if (!tab) return { error: 'tab-not-found' };
    return tab.studio?.answer(method, params) ?? { error: 'not-available' };
  };
  /** The person puts a tab on their screen. */
  const show = (id: number) => tabs.forEach((each) => (each.active = each.id === id));
  return { tabs, state, add, answer, show };
}

let folder: string;
let clients: Client[] = [];
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'cadflow-agent-'));
});
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
  await closeFakes();
  rmSync(folder, { recursive: true, force: true });
});

const runOn = (port: number) => writeFileSync(join(folder, 'port.json'), JSON.stringify({ port }));

async function agent(patience = 5000, leave?: AbortSignal, start?: () => Promise<void>) {
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  void serveAgent(theirs, { userFolder: folder, patience, ...(start ? { start } : {}) });
  const client = new Client({ name: 'test-agent', title: 'Test agent', version: '1' });
  await client.connect(ours);
  clients.push(client);
  leave?.addEventListener('abort', () => void client.close());
  return async (name: string, args: Record<string, unknown> = {}, signal?: AbortSignal) => {
    const { content, isError } = await client.callTool({ name, arguments: args }, undefined, signal ? { signal } : {});
    const text = (content as { type: string; text?: string }[]).map((each) => each.text ?? each.type).join('\n');
    return isError ? `ERROR ${text}` : text;
  };
}

test('an agent pairs once, and works again after cadflow restarts without asking', async () => {
  const { answer } = studio();
  const first = await fakeCadflow({ answer });
  runOn(first.port);
  const call = await agent();
  expect(await call('outline')).toContain('Block (P1): 40 x 20 x 10 mm, from [0, 0, 0] to [40, 20, 10]');
  expect(first.asked).toEqual([{ name: 'Test agent', access: 'act' }]);
  await first.close();
  await vi.waitFor(async () => expect(await call('outline')).toContain('ERROR not-running'));
  const second = await fakeCadflow({ answer });
  runOn(second.port);
  expect(await call('outline')).toContain('Part Studio 1');
  // Another run of the agent finds the token too.
  expect(await (await agent())('outline')).toContain('Part Studio 1');
  expect(second.asked).toEqual([]);
  expect(readdirSync(join(folder, 'agents'))).toEqual([expect.stringMatching(/^test-agent-\w{8}\.token$/)]);
});

test('code goes between a Feature Studio and a .fs file', async () => {
  const { state, answer } = studio();
  Object.assign(state, { text: 'FeatureScript 3132;\r\n// from Onshape\r\n' });
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  const file = join(folder, 'Gears.fs');
  expect(await call('save_code', { tab: 'Gears', file })).toBe(`Saved Gears, 3 lines, in ${file}.`);
  expect(readFileSync(file, 'utf8')).toBe('FeatureScript 3132;\n// from Onshape\n');

  writeFileSync(file, '\uFEFFFeatureScript 3132;\r\n// from the file\r\n');
  expect(await call('write_code', { studio: 'Gears', file })).toBe('Written to Gears and committed.');
  expect(state.text).toBe('FeatureScript 3132;\n// from the file\n');
  expect(await call('write_code', { studio: 'Gears', file, text: 'x' })).toMatch(/^ERROR invalid-args/);
  writeFileSync(file, Buffer.from('FeatureScript 3132;', 'utf16le'));
  writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), readFileSync(file)]));
  expect(await call('write_code', { studio: 'Gears', file })).toMatch(/^ERROR failed: .* could not be read/);
  expect(state.text).toBe('FeatureScript 3132;\n// from the file\n');
});

test('neither side of a file and its studio is lost', async () => {
  const { state, answer } = studio();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  const file = join(folder, 'Gears.fs');
  writeFileSync(file, 'my edit\n');
  // The answer never sends the agent to save over the file it wants to write.
  const refused = await call('write_code', { studio: 'Gears', file });
  expect(refused).toMatch(/^ERROR stale: You have not read the code in Onshape yet\. Call save_code with another \.fs file/);
  // A save that fails gives the agent no code, so it may still not write over it.
  expect(await call('save_code', { tab: 'Gears', file: join(folder, 'gone', 'Gears.fs') })).toMatch(/^ERROR failed/);
  expect(await call('write_code', { studio: 'Gears', file })).toMatch(/^ERROR stale/);
  expect(state.text).toBe('one\ntwo\n');
  // The person opened another studio as it was read, so that one's code goes in no file.
  Object.assign(state, { leavesAt: 'cadflow.featureStudio.read', leavesFor: 'featureStudio' });
  expect(await call('save_code', { tab: 'Gears', file })).toMatch(/^ERROR moved/);
  expect(readFileSync(file, 'utf8')).toBe('my edit\n');
});

test('only a .fs file on this computer is read or written, never through a link', async () => {
  const { state, answer } = studio();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  await call('read_code', { tab: 'Gears' });
  const secret = join(folder, 'secret');
  mkdirSync(secret);
  const link = join(folder, 'link.fs');
  // A junction needs no rights on Windows, where a link to a file does.
  symlinkSync(secret, link, 'junction');
  const wrong = ['Gears.fs', join(folder, 'port.json')];
  if (process.platform === 'win32') wrong.push(String.raw`\\host\share\Gears.fs`, '//host/share/Gears.fs', join(folder, 'note.txt:Gears.fs'));
  for (const file of wrong) {
    expect(await call('save_code', { tab: 'Gears', file })).toMatch(/^ERROR invalid-args/);
    expect(await call('write_code', { studio: 'Gears', file })).toMatch(/^ERROR invalid-args/);
  }
  for (const [tool, args] of [
    ['save_code', { tab: 'Gears' }],
    ['write_code', { studio: 'Gears' }],
  ] as const)
    expect(await call(tool, { ...args, file: link })).toMatch(/^ERROR failed: .*it is a link or a folder, not a file/);
  expect(state.text).toBe('one\ntwo\n');
});

test('an agent starts cadflow when it is closed, and again once it closed meanwhile', async () => {
  const { answer } = studio();
  let fake: Awaited<ReturnType<typeof fakeCadflow>> | undefined;
  let starts = 0;
  const start = async () => {
    if (fake) return;
    starts += 1;
    fake = await fakeCadflow({ answer });
    runOn(fake.port);
  };
  const call = await agent(5000, undefined, start);
  expect(await call('outline')).toContain('Part Studio 1');
  expect(await call('outline')).toContain('Part Studio 1');
  expect(starts).toBe(1);
  await fake!.close();
  fake = undefined;
  await vi.waitFor(async () => expect(await call('outline')).toContain('Part Studio 1'));
  expect(starts).toBe(2);
  const failing = await agent(5000, undefined, () => Promise.reject(new Error('The app is not built.')));
  expect(await failing('outline')).toBe('ERROR not-running: cadflow could not start: The app is not built. Tell the person.');
});

test('an agent hears that Onshape is signed out, and whom to ask', async () => {
  const signIn = { id: 7, title: 'Sign in', url: 'https://cad.onshape.com/signin', active: true, loading: false, canGoBack: false, canGoForward: false };
  const fake = await fakeCadflow({
    answer: (method) => (method === 'tabs.list' ? { result: { tabs: [signIn] } } : { result: { error: { code: 'not-available', message: 'No document.' } } }),
  });
  runOn(fake.port);
  expect(await (await agent())('outline')).toMatch(/^ERROR signed-out: .*sign in/);
});

test('an agent paired at Read is told what to ask for, and one that leaves takes its request to pair with it', async () => {
  const { answer } = studio();
  let person: unknown = { approved: true, token, access: 'read' };
  const fake = await fakeCadflow({ answer, pairs: () => person });
  runOn(fake.port);
  expect(await (await agent())('outline')).toMatch(/^ERROR not-allowed: The person paired Test agent at Read.*unpair it/);
  rmSync(join(folder, 'agents'), { recursive: true });
  person = 'never';
  const leaving = new AbortController();
  const answered = (await agent(5000, leaving.signal))('outline').catch(() => 'left');
  await vi.waitFor(() => expect(fake.waiting()).toBe(1));
  leaving.abort();
  await vi.waitFor(() => expect(fake.waiting()).toBe(0));
  expect(await answered).toBe('left');
});

test('names stand for faces in a change, until the model makes the face something else', async () => {
  const { state, answer } = studio();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  const holes = await call('find', { hole: true });
  expect(holes).toMatch(/^1 found\.\nF1 \{"surface":"cylinder".*"radius":3,.*"on":"Block","box":\[\[7,7,0\],\[13,13,10\]\],"madeBy":"Hole 1"\}$/);
  expect(await call('find', { facing: '+z', shape: 'plane' })).toContain('F2 {"surface":"plane"');
  expect(await call('find', { kind: 'edge', touching: 'F1' })).toContain('E1 {"curve":"circle"');
  // Inside the hole's box, however far that is from its middle.
  expect(await call('find', { near: [10, 10, 1], limit: 1 })).toMatch(/\nF1 .*"away":0,/);
  expect(await call('find', { madeBy: 'Hole 9' })).toBe('ERROR not-found: No feature is named Hole 9. outline lists them.');
  await call('change', { changes: [{ sketch: { on: { id: 'F2' }, entities: [] } }] });
  expect(state.changes).toEqual([{ changes: [{ sketch: { on: { id: 'top' }, entities: [] } }], tab: 'e1' }]);
  // Its id goes to another freeform face, which only the box it fills tells apart.
  const swept = /(F\d+) /.exec(await call('find', { shape: 'other' }))![1]!;
  state.sweptAt = 30;
  expect(await call('change', { changes: [{ add: { type: 'thicken', parameters: { entities: [{ id: swept }] } } }] })).toContain('ERROR stale-name');
  // Onshape works a place out again after a change, and it can round the other way.
  state.holeRadius = 3.00004999;
  const drifted = /(F\d+) /.exec(await call('find', { hole: true }))![1]!;
  state.holeRadius = 3.00005001;
  expect(await call('look', { highlight: [drifted] })).toContain(`${drifted} is orange`);
  state.holeRadius = 4;
  expect(await call('change', { changes: [{ add: { type: 'thicken', parameters: { entities: [{ id: 'F1' }] } } }] })).toContain('ERROR stale-name');
  expect(state.changes).toHaveLength(1);
});

test('a change whose agent left, or that lost cadflow, before it was sent is not sent', async () => {
  for (const way of ['leaves', 'cut']) {
    const { state, answer } = studio();
    let looking = false;
    let waits = 0;
    const fake = await fakeCadflow({
      answer: (method, params) => {
        if (looking && (params as { id?: string }).id === 'cadflow.partStudio.features') {
          waits++;
          return 'never';
        }
        return answer(method, params);
      },
    });
    runOn(fake.port);
    const leaving = new AbortController();
    const call = await agent(5000, leaving.signal);
    await call('outline');
    looking = true;
    const opened = fake.headers.length;
    const said = call('change', { changes: [{ suppress: 'Hole 1' }] }).catch(() => 'left');
    await vi.waitFor(() => expect(waits).toBe(1));
    if (way === 'leaves') leaving.abort();
    else fake.cut();
    expect(await said).toMatch(way === 'leaves' ? /^left$/ : /^ERROR lost: /);
    // oxlint-disable-next-line cadflow/no-wait-in-tests -- this proves nothing is sent, so there is nothing to wait for.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect([state.changes, fake.headers.length]).toEqual([[], opened]);
  }
});

test('a cut made for a picture comes off when the agent leaves before it is taken', async () => {
  const { state, answer } = studio();
  const own = [{ point: [0, 0, 5], normal: [0, 0, 1] }];
  state.cut = own;
  const leaving = new AbortController();
  const fake = await fakeCadflow({
    answer: (method, params) => {
      if ((params as { id?: string }).id === 'cadflow.view.picture') leaving.abort();
      return answer(method, params);
    },
  });
  runOn(fake.port);
  const call = await agent(5000, leaving.signal);
  await call('look', { section: { at: [10, 10, 0], remove: '-y' } }).catch(() => 'left');
  await vi.waitFor(() => expect(state.calls.filter(({ id }) => id === 'cadflow.view.setSection')).toHaveLength(2));
  expect(state.cut).toEqual(own);
  await vi.waitFor(() => expect(fake.rpc.clients.size).toBe(0));
});

test('a face of a part inside a closed composite part is worked with as any other', async () => {
  const { state, answer } = studio();
  state.parts = [{ id: 'C1', name: 'Kit' }];
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  expect(await call('selection')).toMatch(/^face F1 .*"on":"Kit"/);
  expect(await call('find', { hole: true })).toMatch(/\nF1 .*"on":"Kit"/);
  expect(await call('find', { kind: 'edge', touching: 'F1' })).toContain('E1 {"curve":"circle"');
  await call('look', { views: ['front'], closeUp: { on: 'F1', size: 20 } });
  // Straight in front of the middle of the hole's box.
  expect(state.calls.at(-1)?.args).toMatchObject({ camera: { eye: [10, -390, 5], height: 20 } });
});

/** A document whose changes each wait until the person allows them. */
async function asking() {
  const { state, answer } = studio();
  const person = { allow: () => {}, asked: 0 };
  const fake = await fakeCadflow({
    answer: (method, params) => {
      if ((params as { id?: string }).id !== 'cadflow.partStudio.change') return answer(method, params);
      const id = lastId;
      person.asked++;
      person.allow = () => {
        const reply = { jsonrpc: '2.0', id, ...answer(method, params) };
        fake.rpc.clients.forEach((socket) => socket.send(JSON.stringify(reply)));
      };
      return 'never';
    },
  });
  let lastId = 0;
  fake.rpc.on('connection', (socket) => socket.prependListener('message', (data) => (lastId = (JSON.parse(String(data)) as { id: number }).id)));
  runOn(fake.port);
  return { state, person };
}

test('a change that waits for the person is asked for once, and wait gives its answer', async () => {
  const { state, person } = await asking();
  const call = await agent(300);
  await call('outline');
  const change = { changes: [{ suppress: 'Hole 1' }] };
  expect(await call('change', change)).toContain('change is still going. cadflow may be asking the person to allow it');
  expect(await call('change', change)).toContain('ERROR busy');
  person.allow();
  expect(await call('wait')).toContain('Done.');
  expect(state.changes).toHaveLength(1);
  expect(await call('wait')).toBe('Nothing is going on.');
});

test('a call canceled before its turn is never made, and a change canceled while it runs keeps its answer for wait', async () => {
  const { state, person } = await asking();
  const call = await agent();
  await call('outline');
  const [first, second] = [new AbortController(), new AbortController()];
  const change = (name: string, { signal }: AbortController) => call('change', { changes: [{ suppress: name }] }, signal).catch(() => 'canceled');
  const calls = [change('Hole 1', first), change('Extrude 1', second)];
  await vi.waitFor(() => expect(person.asked).toBe(1));
  second.abort();
  first.abort();
  expect(await Promise.all(calls)).toEqual(['canceled', 'canceled']);
  expect(await call('outline')).toContain('ERROR busy: change is still going');
  person.allow();
  expect(await call('wait')).toContain('Done.');
  expect(state.changes).toEqual([{ changes: [{ suppress: 'Hole 1' }], tab: 'e1' }]);
  expect(person.asked).toBe(1);
});

test('a change that was made is never answered as an error, even when cadflow cannot read what it did', async () => {
  const { state, answer } = studio();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  await call('outline');
  state.breaks = 'cadflow.partStudio.features';
  const said = await call('change', { changes: [{ suppress: 'Hole 1' }] });
  expect(said).toMatch(/^Done\.\nIt was made, so do not make it again\./);
});

test('a change is made though cadflow cannot read all that was there before it', async () => {
  const { state, answer } = studio();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  const change = { changes: [{ suppress: 'Hole 1' }] };
  state.unreadable = ['cadflow.partStudio.massProperties', 'cadflow.partStudio.problems'];
  expect(await call('outline')).toContain('Block (P1): 40 x 20 x 10 mm');
  expect(await call('change', change)).toMatch(/^Done\.\nparts: Block \(P1\)\nvolume of all parts: not known/);
  state.unreadable = ['cadflow.partStudio.parts'];
  expect(await call('change', change)).toMatch(/^Done\.\nIt was made/);
  expect(state.changes).toHaveLength(2);
});

test('names reach the parts inside sub-assemblies, and tell two copies of one apart', async () => {
  const { state, answer } = studio();
  Object.assign(state, { elementId: 'a1', elementName: 'Assembly 1', place: 'assembly' });
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  expect(await call('outline')).toContain('  Pin <1> (S2.P)');
  expect(await call('find', { hole: true, radius: 4, in: ['Hinge <2>'] })).toMatch(/^2 found\.\nF1 .*"on":"Hinge <2> \/ Leaf <1>"/);
  expect(await call('measure', { parts: ['Pin <1>'] })).toContain(
    'ERROR not-found: 2 are named Pin <1>. Give the id of the one you mean: S1.P (Hinge <1> / Pin <1>), S2.P',
  );
  await call('measure', { parts: ['S2.P'] });
  expect(state.calls.at(-1)).toEqual({ id: 'cadflow.assembly.massProperties', args: { instances: [{ path: ['S2', 'P'] }] } });
  await call('look', { views: ['top'], parts: ['Hinge <1> / Pin <1>'], closeUp: { on: 'F1', size: 20 } });
  expect(state.calls.at(-1)).toMatchObject({ id: 'cadflow.view.picture', args: { items: [{ path: ['S1', 'P'] }] } });
});

test('an agent stops when the person opens another tab, until it names the tab it means', async () => {
  const { state, answer } = studio();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  await call('outline');
  Object.assign(state, { elementId: 'e3', elementName: 'Someone else', place: 'partStudio' });
  expect(await call('change', { changes: [{ suppress: 'Hole 1' }] })).toContain(
    'ERROR moved: The person opened Someone else while you worked in Part Studio 1.',
  );
  expect(state.changes).toEqual([]);
  expect(await call('change', { changes: [{ suppress: 'Hole 1' }], tab: 'Part Studio 1' })).toContain('Done.');
  // Another document can have a tab of the same name.
  state.documentId = 'other';
  expect(await call('change', { changes: [{ suppress: 'Hole 1' }], tab: 'Part Studio 1' })).toContain(
    'ERROR moved: The tab you worked in, at Part Studio 1, shows another document now',
  );
  expect(state.changes).toHaveLength(1);
  expect(await call('outline')).toContain('ERROR moved');
  await call('outline', { onScreen: true });
  expect(await call('change', { changes: [{ suppress: 'Hole 1' }] })).toContain('Done.');
});

test('what is read while the person goes to another tab is refused, and a change made before that is told as made', async () => {
  const { state, answer } = studio();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  await call('outline');
  state.leavesAt = 'cadflow.partStudio.partGeometry';
  expect(await call('find', { hole: true })).toContain('ERROR moved: The person opened Someone else while you worked in Part Studio 1.');
  await call('outline', { tab: 'Part Studio 1' });
  state.leavesAt = 'cadflow.partStudio.change';
  expect(await call('change', { changes: [{ suppress: 'Hole 1' }] })).toMatch(
    /^Done\.\nIt was made, so do not make it again\..*The person opened Someone else/,
  );
  // The tab asked for was shown, and the person went on to another before anything was sent.
  state.leavesAt = 'cadflow.document.showTab';
  expect(await call('change', { changes: [{ suppress: 'Hole 1' }], tab: 'Part Studio 1' })).toContain('ERROR moved: The person opened Someone else just as');
  expect(state.changes).toHaveLength(1);
  // The cut a picture is taken with goes with the person to the next tab, and comes off there.
  await call('outline', { tab: 'Part Studio 1' });
  state.leavesAt = 'cadflow.view.picture';
  expect(await call('look', { views: ['front'], section: { at: [10, 10, 0], remove: '-y' } })).toContain('ERROR moved: The person opened Someone else');
  expect(state.calls.filter(({ id }) => id === 'cadflow.view.setSection')).toHaveLength(2);
  expect(state.cut).toEqual([]);
  // A Feature Studio has no view to take it off in, so the next look does, and does not take it for the person's own.
  await call('outline', { tab: 'Part Studio 1' });
  Object.assign(state, { leavesAt: 'cadflow.view.picture', leavesFor: 'featureStudio' });
  await call('look', { views: ['front'], section: { at: [10, 10, 0], remove: '-y' } });
  expect(state.cut).toHaveLength(1);
  await call('look', { views: ['front'], tab: 'Part Studio 1' });
  expect(state.cut).toEqual([]);
  // The undo names its tab, so cadflow refuses it where the person went meanwhile.
  await call('undo', { tab: 'Part Studio 1' });
  expect(state.calls.find(({ id }) => id === 'cadflow.onshape.undo')).toEqual({ id: 'cadflow.onshape.undo', args: { tab: 'e1' } });
});

test('an agent keeps its own tab while the person looks at another, and goes to theirs only when told', async () => {
  const { tabs, add, answer, show } = browser();
  const change = { changes: [{ suppress: 'Hole 1' }] };
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  expect(await call('outline')).toContain('ERROR no-document: No tab is open in cadflow.');
  const mine = add('https://cad.onshape.com/documents/d/w/w/e/e1', true).studio!.state;
  const theirs = add('https://cad.onshape.com/documents/other/w/w/e/e1').studio!.state;
  await call('outline');
  show(2);
  expect(await call('change', change)).toContain('Done.');
  await call('outline');
  expect(await call('change', change)).toContain('Done.');
  expect([mine.changes.length, theirs.changes.length]).toEqual([2, 0]);
  // What they picked is on their screen, so in another document it is no answer.
  expect(await call('selection')).toContain("ERROR other-document: The person's screen shows another document than yours");
  expect(theirs.calls).toEqual([]);
  expect(await call('outline', { onScreen: true, tab: 'Gears' })).toContain('ERROR invalid-args');
  await call('outline', { onScreen: true });
  expect(await call('change', change)).toContain('Done.');
  expect([mine.changes.length, theirs.changes.length]).toEqual([2, 1]);
  expect(await call('selection')).toMatch(/^face F1/);
  // A tab that closed never sends the agent to the one on screen by itself.
  tabs.splice(1);
  show(1);
  expect(await call('outline')).toContain('ERROR closed: The tab you worked in is closed.');
  expect(await call('change', change)).toContain('ERROR closed');
  expect(mine.changes).toHaveLength(2);
});

test('a selection comes from the tab on screen, and says when that is another one of the same document', async () => {
  const { add, answer, show } = browser();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  add('https://cad.onshape.com/documents/d/w/w/e/e2', true);
  await call('outline');
  Object.assign(add('https://cad.onshape.com/documents/d/w/w/e/e1').studio!.state, { elementName: 'Lid' });
  show(2);
  const picked = await call('selection');
  expect(picked).toMatch(/^face F1/);
  expect(picked).toContain('These are in Lid, and you work in Gears: give tab with their names.');
  // It went back to its own.
  expect(await call('read_code')).toContain('Gears, 3 lines');
});

test("open leaves the person's tabs alone, also one that shows the document, and works in a tab of its own", async () => {
  const { tabs, state, add, answer } = browser();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  // The person looks at Part Studio 1 and gives a link to another tab of the document.
  const theirs = add('https://cad.onshape.com/documents/d/w/w/e/e1', true).studio!.state;
  await call('outline');
  const url = 'https://cad.onshape.com/documents/d/w/w/e/e2';
  expect(await call('open', { url })).toContain('Working in Gears, a Feature Studio.');
  expect([theirs.elementName, theirs.calls.filter(({ id }) => id === 'cadflow.document.showTab')]).toEqual(['Part Studio 1', []]);
  expect(state.opened).toEqual([{ url, background: true }]);
  // It goes on in its own tab, best the one at the element the link names.
  await call('open', { url: 'https://cad.onshape.com/documents/other/w/w/e/e1' });
  await call('open', { url: 'https://cad.onshape.com/documents/d/w/w/e/e1' });
  expect(tabs.map(({ studio: each }) => each!.state.elementName)).toEqual(['Part Studio 1', 'Part Studio 1', 'Part Studio 1']);
  expect(state.opened).toHaveLength(2);
});

test('open goes on in a tab of its own, which it can close once the person does not look at it', async () => {
  const { tabs, state, add, answer, show } = browser();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  add('https://cad.onshape.com/documents/d/w/w/e/e1', true);
  await call('outline');
  expect(await call('close')).toContain('ERROR not-yours: The tab at Part Studio 1 is not yours to close');
  add('https://example.com/');
  show(2);

  const url = 'https://cad.onshape.com/documents/other/w/w/e/e1';
  expect(await call('open', { url })).toContain('Working in Part Studio 1');
  expect(tabs.map(({ active }) => active)).toEqual([false, true, false]);
  show(3);
  expect(await call('close')).toContain('ERROR not-yours: The tab at Part Studio 1 is not yours to close');
  // The other pane of a split view is on screen too, though the keyboard is not in it.
  show(2);
  state.beside = 3;
  expect(await call('close')).toContain('ERROR not-yours');
  state.beside = undefined;
  // The person opened another document in it, so it is theirs now.
  tabs[2]!.studio!.state.documentId = 'theirs';
  expect(await call('close')).toContain('ERROR moved');
  tabs[2]!.studio!.state.documentId = 'other';
  expect(await call('close')).toContain('Closed the tab at Part Studio 1.');
  expect(tabs).toHaveLength(2);
  expect(await call('close')).toContain('ERROR closed');
});

test("open never moves a tab on the person's screen, also one it opened itself", async () => {
  const { tabs, state, add, answer, show } = browser();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  add('https://example.com/', true);
  await call('open', { url: 'https://cad.onshape.com/documents/d/w/w/e/e1' });
  const showsTab = () => tabs[1]!.studio!.state.calls.filter(({ id }) => id === 'cadflow.document.showTab');
  // In either pane of a split view.
  for (const look of [() => show(2), () => (show(1), (state.beside = 2))]) {
    look();
    expect(await call('open', { url: 'https://cad.onshape.com/documents/d/w/w/e/e2' })).toContain('Working in Gears');
    expect([tabs.length, showsTab()]).toEqual([3, []]);
    expect(await call('close')).toContain('Closed the tab at Gears.');
  }
  // Nobody looks at it now.
  state.beside = undefined;
  expect(await call('open', { url: 'https://cad.onshape.com/documents/d/w/w/e/e2' })).toContain('Working in Gears');
  expect([tabs.length, showsTab().length]).toEqual([2, 1]);
  // The person comes to it while its page has yet to answer.
  state.hangs = 'cadflow.document.info';
  const going = call('open', { url: 'https://cad.onshape.com/documents/d/w/w/e/e1' });
  await vi.waitFor(() => expect(state.hangs).toBe(''));
  show(2);
  state.answers();
  expect(await going).toContain('ERROR moved: The person came to the tab you were opening it in');
  expect([tabs.length, showsTab().length]).toEqual([2, 1]);
  expect(await call('open', { url: 'https://cad.onshape.com/documents/d/w/w/e/e1' })).toContain('Working in Part Studio 1');
  expect([tabs.length, showsTab().length]).toEqual([3, 1]);
});

test('a link to the document alone keeps the tab it opened', async () => {
  const { tabs, state, add, answer } = browser();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  add('https://example.com/', true);
  await call('open', { url: 'https://cad.onshape.com/documents/d/w/w/e/e2' });
  expect(await call('open', { url: 'https://cad.onshape.com/documents/d' })).toContain('Working in Part Studio 1');
  expect(await call('outline')).toContain('Extrude 1');
  expect([tabs.length, state.opened.length]).toEqual([3, 2]);
});

test('open goes on only in a tab of the very workspace or version of the link, and in no other version that opened', async () => {
  const { tabs, add, answer } = browser();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  add('https://example.com/', true);
  await call('open', { url: 'https://cad.onshape.com/documents/d/v/one/e/e1' });
  // The address of one version can begin as another's does.
  expect(await call('open', { url: 'https://cad.onshape.com/documents/d/v/on/e/e1' })).toContain('of a saved version');
  expect(tabs.map(({ studio: each }) => each?.state.versionId)).toEqual([undefined, 'one', 'on']);
  expect(await call('open', { url: 'https://cad.onshape.com/documents/d/v/gone/e/e1' })).toContain('ERROR not-found: The document has no such saved version');
  expect(tabs).toHaveLength(3);
});

test('open goes on in a tab only where it shows the configuration of the link', async () => {
  const { state, add, answer } = browser();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  add('https://example.com/', true);
  const at = (rest: string) => call('open', { url: `https://cad.onshape.com/documents/d/w/w/e/${rest}` });
  const long = 'e1?configuration=Size%3DLong';
  await at('e1');
  await at(long);
  expect(state.opened).toHaveLength(2);
  // Each has a tab now, whatever else its address says.
  await at('e1');
  await at(`${long}&renderMode=0`);
  expect(state.opened).toHaveLength(2);
  // A tab at another element shows the configuration only when the whole link opens.
  await at('e2?configuration=Size%3DLong');
  expect(state.opened).toHaveLength(3);
  await at('e3?configuration=Size%3DLong');
  expect(state.opened.at(-1)).toEqual({ url: 'https://cad.onshape.com/documents/d/w/w/e/e3?configuration=Size%3DLong', background: true });
});

test('a saved version is read, and a change to it is refused before the person is asked', async () => {
  const { tabs, answer } = browser();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  expect(await call('open', { url: 'https://cad.onshape.com/documents/d/v/one/e/e1' })).toContain('of a saved version, to read only');
  expect(await call('outline')).toContain('Part Studio 1, a Part Studio of the document Bracket (a saved version, read only)');
  for (const [tool, args] of [
    ['change', { changes: [{ suppress: 'Hole 1' }] }],
    ['undo', {}],
    ['write_code', { studio: 'Gears', text: 'x' }],
  ] as const)
    expect(await call(tool, args)).toMatch(/^ERROR cannot-edit: .*saved version/);
  const { calls } = tabs[0]!.studio!.state;
  expect(calls.filter(({ id }) => /change|undo|write|addFeatureStudio/.test(id))).toEqual([]);
});

test('a link that opens nothing says why, and leaves no tab and the agent where it was', async () => {
  const { tabs, state, add, answer } = browser();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  add('https://cad.onshape.com/documents/d/w/w/e/e1', true);
  await call('outline');
  for (const url of ['https://cad.onshape.com/documents/d/m/one/e/e1', 'https://cad.onshape.com/documents', 'https://example.com/documents/d'])
    expect(await call('open', { url })).toContain('ERROR invalid-args: That is not the address of an Onshape document');
  expect(await call('open', { url: 'https://cad.onshape.com/documents/gone/w/w' })).toContain('ERROR not-found: Onshape could not open that document');
  expect(await call('open', { url: 'https://cad.onshape.com/documents/d/w/wrong' })).toContain('ERROR not-found: The document has no such workspace');
  expect(tabs).toHaveLength(1);
  expect(await call('outline')).toContain('Part Studio 1');
  // One tab to sign in stays for the person, and only one.
  state.signedOut = true;
  for (const _ of [1, 2]) expect(await call('open', { url: 'https://cad.onshape.com/documents/other/w/w' })).toContain('ERROR signed-out');
  expect(tabs).toHaveLength(2);
});

/** Calls open while `hangs` does not answer and `meanwhile` happens, and answers what the agent hears once its time is up. */
async function opensTooLate(call: Awaited<ReturnType<typeof agent>>, { state }: ReturnType<typeof browser>, url: string, hangs: string, meanwhile = () => {}) {
  state.hangs = hangs;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    let going = call('open', { url });
    while (state.hangs !== '') await new Promise(setImmediate);
    meanwhile();
    // Its patience is 50 s a call.
    for (const _ of [1, 2]) {
      await vi.advanceTimersByTimeAsync(50_000);
      expect(await going).toContain('open is still going.');
      going = call('wait');
    }
    await vi.advanceTimersByTimeAsync(20_000);
    return await going;
  } finally {
    vi.useRealTimers();
  }
}

test('a document that opens too late is not worked in, and its tab closes', async () => {
  const cadflow = browser();
  const { tabs, state, add, answer } = cadflow;
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent(50_000);
  const mine = add('https://cad.onshape.com/documents/d/w/w/e/e1', true).studio!.state;
  await call('outline');
  expect(await opensTooLate(call, cadflow, 'https://cad.onshape.com/documents/other/w/w/e/e1', 'tabs.open')).toContain(
    'ERROR timed-out: Onshape did not open the document in two minutes, so you do not work in it.',
  );
  state.answers();
  await vi.waitFor(() => expect(state.opened).toHaveLength(1));
  await vi.waitFor(() => expect(tabs).toHaveLength(1));
  expect(await call('change', { changes: [{ suppress: 'Hole 1' }] })).toContain('Done.');
  expect(mine.changes).toHaveLength(1);
});

test('a tab whose opening was too late stays when the person took it to a document of their own', async () => {
  const cadflow = browser();
  const { tabs, state, add, answer } = cadflow;
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent(50_000);
  add('https://cad.onshape.com/documents/d/w/w/e/e1', true);
  await call('outline');
  // They open theirs in the tab, and go back to another.
  const theirs = () => void (tabs[1]!.url = 'https://cad.onshape.com/documents/theirs/w/w/e/e1');
  const late = await opensTooLate(call, cadflow, 'https://cad.onshape.com/documents/other/w/w/e/e1', 'cadflow.document.info', theirs);
  expect(late).toContain('ERROR timed-out');
  state.answers();
  // What the late answer set off is done by the time of these.
  for (const _ of [1, 2, 3]) expect(await call('outline')).toContain('Part Studio 1');
  expect(tabs).toHaveLength(2);
});

test('a tab whose opening was too late stays when the agent took it from the screen meanwhile', async () => {
  const cadflow = browser();
  const { tabs, state, add, answer, show } = cadflow;
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent(50_000);
  add('https://cad.onshape.com/documents/d/w/w/e/e1', true);
  await call('outline');
  expect(await opensTooLate(call, cadflow, 'https://cad.onshape.com/documents/other/w/w/e/e2', 'tabs.open')).toContain('ERROR timed-out');
  show(2);
  expect(await call('outline', { onScreen: true })).toContain('Gears');
  show(1);
  state.answers();
  for (const _ of [1, 2, 3]) expect(await call('outline')).toContain('Gears');
  expect(tabs).toHaveLength(2);
});

test('a tab of a document that answers too late is asked nothing more, and the agent stays where it was', async () => {
  for (const hangs of ['cadflow.document.info', 'cadflow.document.showTab']) {
    const cadflow = browser();
    const { tabs, state, add, answer } = cadflow;
    const asked: unknown[] = [];
    const heard = (method: string, params: unknown) => {
      const { id, tab } = params as { id?: unknown; tab?: number };
      if (tab === 2) asked.push(id);
      return answer(method, params);
    };
    runOn((await fakeCadflow({ answer: heard })).port);
    const call = await agent(50_000);
    const mine = add('https://cad.onshape.com/documents/d/w/w/e/e1', true).studio!.state;
    await call('open', { url: 'https://cad.onshape.com/documents/other/w/w/e/e1' });
    await call('outline', { onScreen: true });
    const change = { changes: [{ suppress: 'Hole 1' }] };
    expect(await opensTooLate(call, cadflow, 'https://cad.onshape.com/documents/other/w/w/e/e2', hangs)).toContain('ERROR timed-out');
    expect(asked.at(-1)).toBe(hangs);
    const before = asked.length;
    state.answers();
    // It hears the late answer before those of a change it makes after it.
    for (const _ of [1, 2]) expect(await call('change', change)).toContain('Done.');
    expect([hangs, asked.slice(before)]).toEqual([hangs, []]);
    expect([mine.changes.length, tabs[1]!.studio!.state.changes.length]).toEqual([2, 0]);
  }
});

test('code is written only over the code the agent read', async () => {
  const { state, answer } = studio();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  await call('outline');
  const edits = [{ old: 'two', new: 'three' }];
  // A name that is wrong makes no studio, and shows no tab.
  expect(await call('write_code', { studio: 'Gaers', edits })).toContain('ERROR not-found: There is no Feature Studio Gaers to edit. There is Gears.');
  expect(await call('write_code', { studio: 'Part Studio 1', text: 'x' })).toContain('ERROR wrong-place');
  expect(state.calls.map(({ id }) => id).filter((id) => /addFeatureStudio|showTab/.test(id))).toEqual([]);
  expect(await call('write_code', { studio: 'Gears', edits })).toContain('ERROR stale: Read the code first');
  expect(await call('read_code', { tab: 'Gears' })).toContain('2\ttwo');
  state.version = 'v2';
  expect(await call('write_code', { studio: 'Gears', edits })).toContain('ERROR stale: The code changed since you read it');
  state.unreadable = ['cadflow.featureStudio.read'];
  expect(await call('write_code', { studio: 'Shafts', text: 'x' })).toContain(
    'The Feature Studio Shafts was made: call read_code on it before you write again.',
  );
  state.unreadable = [];
  await call('read_code', { tab: 'Gears' });
  expect(await call('write_code', { studio: 'Gears', edits: [{ old: 'four', new: '' }] })).toContain('is in the code 0 times');
  expect(await call('write_code', { studio: 'Gears', edits })).toBe('Written to Gears and committed.');
  expect(state.text).toBe('one\nthree\n');
  expect(await call('write_code', { studio: 'Gears', edits: [{ old: 'one', new: 'zero' }] })).toBe('Written to Gears and committed.');
});
