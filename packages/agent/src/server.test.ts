import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Item, PartGeometry, Point } from '@cadflow/api/cadflow.d.ts';
import { closeFakes, fakeCadflow } from '@cadflow/client/fake-cadflow';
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
const block = (holeRadius: number): PartGeometry => ({
  faces: [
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

/** The document on screen: what the functions the tools call answer, and every change asked for. */
function studio() {
  const state = {
    elementId: 'e1',
    elementName: 'Part Studio 1',
    place: 'partStudio',
    holeRadius: 3,
    version: 'v1',
    text: 'one\ntwo\n',
    changes: [] as unknown[],
    hold: null as Promise<void> | null,
  };
  const functions: Record<string, (args: never) => unknown> = {
    'cadflow.document.info': () => ({
      documentId: 'd',
      workspaceId: 'w',
      canEdit: true,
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
    'cadflow.document.showTab': ({ tab }: { tab: string }) => {
      if (tab === 'Gears' || tab === 'e2') Object.assign(state, { elementId: 'e2', elementName: 'Gears', place: 'featureStudio' });
      else Object.assign(state, { elementId: 'e1', elementName: 'Part Studio 1', place: 'partStudio' });
      return {};
    },
    'cadflow.partStudio.features': () => [
      { id: 'x1', name: 'Extrude 1', type: 'extrude', state: 'ok' },
      { id: 'x2', name: 'Hole 1', type: 'hole', state: 'ok' },
    ],
    'cadflow.partStudio.parts': () => [{ id: 'P1', name: 'Block', material: null, color: null, opacity: 1, hidden: false }],
    'cadflow.partStudio.problems': () => ({ problems: [], console: '' }),
    'cadflow.partStudio.massProperties': () => ({ mass: null, volume: 8000, area: 1, centroid: [0, 0, 0], inertia: null, withoutMaterial: ['P1'] }),
    'cadflow.partStudio.partGeometry': () => block(state.holeRadius),
    'cadflow.partStudio.geometry': ({ ids }: { ids: string[] }) => {
      const { faces, edges, vertices } = block(state.holeRadius);
      return ids.map((id) => ([...faces, ...edges, ...vertices] as Item[]).find((each) => each.id === id) ?? null);
    },
    'cadflow.partStudio.change': (args: unknown) => {
      state.changes.push(args);
      return { added: [], refs: {} };
    },
    'cadflow.featureStudio.read': () => ({ text: state.text, version: state.version, committed: true, problems: [] }),
    'cadflow.featureStudio.write': ({ text }: { text: string }) => {
      Object.assign(state, { text, version: `${state.version}+` });
      return { version: state.version, committed: true, problems: [] };
    },
  };
  const answer = (method: string, params: unknown) => {
    if (method === 'tabs.list')
      return {
        result: { tabs: [{ id: 7, title: 'Bracket', url: 'https://cad.onshape.com/', active: true, loading: false, canGoBack: false, canGoForward: false }] },
      };
    const { id, args } = params as { id: string; args: never };
    return { result: { result: functions[id]!(args) } };
  };
  return { state, answer };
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

async function agent(patience = 5000) {
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  void serveAgent(theirs, { userFolder: folder, patience });
  const client = new Client({ name: 'test-agent', title: 'Test agent', version: '1' });
  await client.connect(ours);
  clients.push(client);
  return async (name: string, args: Record<string, unknown> = {}) => {
    const { content, isError } = await client.callTool({ name, arguments: args });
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

test('names stand for faces in a change, until the model makes the face something else', async () => {
  const { state, answer } = studio();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  const holes = await call('find', { hole: true });
  expect(holes).toMatch(/^1 found\.\nF1 \{"surface":"cylinder".*"radius":3,.*"on":"Block","box":\[\[7,7,0\],\[13,13,10\]\],"madeBy":"Hole 1"\}$/);
  expect(await call('find', { facing: '+z', shape: 'plane' })).toContain('F2 {"surface":"plane"');
  expect(await call('find', { kind: 'edge', touching: 'F1' })).toContain('E1 {"curve":"circle"');
  await call('change', { changes: [{ sketch: { on: { id: 'F2' }, entities: [] } }] });
  expect(state.changes).toEqual([{ changes: [{ sketch: { on: { id: 'top' }, entities: [] } }], tab: 'e1' }]);
  state.holeRadius = 4;
  expect(await call('change', { changes: [{ add: { type: 'thicken', parameters: { entities: [{ id: 'F1' }] } } }] })).toContain('ERROR stale-name');
  expect(state.changes).toHaveLength(1);
});

test('a change that waits for the person is asked for once, and wait gives its answer', async () => {
  const { state, answer } = studio();
  let allow = () => {};
  const fake = await fakeCadflow({
    answer: (method, params) => {
      if ((params as { id?: string }).id !== 'cadflow.partStudio.change') return answer(method, params);
      allow = () => {
        const reply = { jsonrpc: '2.0', id: lastId, ...answer(method, params) };
        fake.rpc.clients.forEach((socket) => socket.send(JSON.stringify(reply)));
      };
      return 'never';
    },
  });
  let lastId = 0;
  fake.rpc.on('connection', (socket) => socket.prependListener('message', (data) => (lastId = (JSON.parse(String(data)) as { id: number }).id)));
  runOn(fake.port);
  const call = await agent(300);
  await call('outline');
  const change = { changes: [{ suppress: 'Hole 1' }] };
  expect(await call('change', change)).toContain('change is still going. cadflow may be asking the person to allow it');
  expect(await call('change', change)).toContain('ERROR busy');
  allow();
  expect(await call('wait')).toContain('Done.');
  expect(state.changes).toHaveLength(1);
  expect(await call('wait')).toBe('Nothing is going on.');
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
});

test('code is written only over the code the agent read', async () => {
  const { state, answer } = studio();
  runOn((await fakeCadflow({ answer })).port);
  const call = await agent();
  await call('outline');
  const edits = [{ old: 'two', new: 'three' }];
  expect(await call('write_code', { studio: 'Gears', edits })).toContain('ERROR stale: Read the code first');
  expect(await call('read_code', { tab: 'Gears' })).toContain('2\ttwo');
  state.version = 'v2';
  expect(await call('write_code', { studio: 'Gears', edits })).toContain('ERROR stale: The code changed since you read it');
  await call('read_code', { tab: 'Gears' });
  expect(await call('write_code', { studio: 'Gears', edits: [{ old: 'four', new: '' }] })).toContain('is in the code 0 times');
  expect(await call('write_code', { studio: 'Gears', edits })).toBe('Written to Gears and committed.');
  expect(state.text).toBe('one\nthree\n');
  expect(await call('write_code', { studio: 'Gears', edits: [{ old: 'one', new: 'zero' }] })).toBe('Written to Gears and committed.');
});
