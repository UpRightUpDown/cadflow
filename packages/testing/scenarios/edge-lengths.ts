// Measuring edges against an observation of the model, on the run's branch of the scratch document.
// Acme edges finds the selected edges shorter than a limit. Two blocks beside the box give edges of
// 0.31, 0.5, 1.9 and 2 mm. Selected with a face, outside control reads their lengths as Onshape
// measures them and the face apart, and Acme's function counts the short ones by a strict and an
// inclusive limit, in millimeters and in inches. An observation goes stale with an edit, an undo
// and another configuration, and holds again when the configuration switches back. It is the wrong
// target in another tab, where the same edges read through their instance's path, and the
// Assembly's goes stale when its Part Studio changes. The panel follows a configuration switch, and
// the panel, the command and the outside report agree.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { settingsSet } from '@cadflow/contracts/shell';
import { findPage } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { poll } from '../src/poll.ts';

const app = await launchOnshape({
  packages: ['acme.edges'],
  files: { 'packages.json': '{ "on": ["acme.edges"], "outside": ["acme.edges"] }\n' },
});
const { client, call } = app;
type Ref = { id: string; path?: string[] };
type Observation = { documentId: string; workspaceId: string; elementId: string; place: string; configuration: string; microversion: string };
type Read = {
  observation: Observation;
  edges: ({ edge: Ref; length: { value: number; unit: string } } | { edge: Ref; error: { code: string } })[];
  complete: boolean;
  skipped?: { id: string; kind: string }[];
};
type Found = { short: { edge: Ref; length: { value: number } }[]; edges: number; complete: boolean; observation: Observation };
type Changed = { added: string[]; refs: Record<string, string> };
const evaluate = (code: string, tab?: number) => app.evaluate('acme.edges', code, tab);
// The code a call failed with, or what it answered.
const codeOf = (asked: Promise<unknown>) =>
  asked.then(
    () => 'answered',
    (error: { code?: string }) => error.code,
  );
const lengthsOf = (read: Read) => read.edges.map((e) => ('length' in e ? e.length.value : e.error.code));

try {
  const mark = await logMark(client);
  const studioTab = (await client.call(tabsOpen, { url: app.document })).tab.id;
  await logLine(client, 'acme.edges: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  // The panel's text and buttons, read through the closed shadow roots cadflow's screens are drawn
  // in, which only DevTools sees into. Only those hosts are read, as Onshape's whole page is slow to.
  const page = await findPage(join(app.run, 'profile'), 'the Part Studio', (url) => url.startsWith(app.document));
  type DomNode = { backendNodeId: number; nodeName: string; nodeValue?: string; children?: DomNode[]; shadowRoots?: DomNode[] };
  const textOf = (node: DomNode): string => (node.nodeValue ?? '') + [...(node.children ?? []), ...(node.shadowRoots ?? [])].map(textOf).join('');
  const screens = async () => {
    const { root } = (await page.send('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } };
    const { nodeIds } = (await page.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '[data-cadflow-screen]' })) as { nodeIds: number[] };
    return Promise.all(nodeIds.map(async (nodeId) => ((await page.send('DOM.describeNode', { nodeId, depth: -1, pierce: true })) as { node: DomNode }).node));
  };
  const panelSays = (text: string) =>
    poll(`the panel to say "${text}"`, async () => (await screens()).some((host) => textOf(host).includes(text)), 20_000).catch(async (error: Error) => {
      throw new Error(`${error.message} It says: ${(await screens()).map(textOf).join(' | ')}`);
    });
  // Presses the button with this text with real input, where a person's pointer would.
  const press = async (text: string) => {
    const buttonOf = (node: DomNode): DomNode | undefined =>
      node.nodeName === 'BUTTON' && textOf(node).trim() === text ? node : [...(node.shadowRoots ?? []), ...(node.children ?? [])].map(buttonOf).find(Boolean);
    const button = await poll(`the ${text} button`, async () => (await screens()).map(buttonOf).find(Boolean), 20_000);
    const { model } = (await page.send('DOM.getBoxModel', { backendNodeId: button.backendNodeId })) as { model: { content: number[] } };
    const [x1, y1, , , x3, y3] = model.content as [number, number, number, number, number, number];
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
      await page.send('Input.dispatchMouseEvent', { type, x: (x1 + x3) / 2, y: (y1 + y3) / 2, button: 'left', clickCount: 1 });
  };
  // Onshape fills the part list a moment after the tab opens; the branch has its Part 1 already.
  const before = new Set(
    await poll(
      "the branch's parts in the Part Studio's list",
      async () => {
        const ids = ((await evaluate('return await cadflow.partStudio.parts();')) as { id: string }[]).map((p) => p.id);
        return ids.length > 0 ? ids : undefined;
      },
      20_000,
    ),
  );

  // A 0.31 x 1.9 mm block 0.5 mm high, a 2 x 5 mm block 3 mm high, and a round boss, away from the box.
  const built = (await evaluate(`return await cadflow.partStudio.change([
    { sketch: { ref: 'small', on: { plane: 'top' }, entities: [{ rectangle: 'r', from: [200, 0], to: [200.31, 1.9] }] } },
    { add: { type: 'extrude', ref: 'smallBlock', parameters: { entities: [{ sketchRegions: 'small' }], depth: '0.5 mm' } } },
    { sketch: { ref: 'wide', on: { plane: 'top' }, entities: [{ rectangle: 'r', from: [203, 0], to: [205, 5] }] } },
    { add: { type: 'extrude', parameters: { entities: [{ sketchRegions: 'wide' }], depth: '3 mm' } } },
    { sketch: { ref: 'round', on: { plane: 'top' }, entities: [{ circle: 'c', center: [240, 0], radius: 1 }] } },
    { add: { type: 'extrude', parameters: { entities: [{ sketchRegions: 'round' }], depth: '1 mm' } } },
  ]);`)) as Changed;
  const made = ((await evaluate('return await cadflow.partStudio.parts();')) as { id: string; name: string }[]).filter((p) => !before.has(p.id));
  assert.equal(made.length, 3, `Three new parts: ${JSON.stringify(made)}`);
  type Edge = { id: string; curve: string; length?: number; radius?: number };
  type Face = { id: string };
  const geometry = await Promise.all(
    made.map(async (p) => ({ part: p, ...((await call('cadflow.partStudio.partGeometry', { part: p.id })) as { edges: Edge[]; faces: Face[] }) })),
  );
  // One edge of each length, as the view draws it; only the setup reads the view's lengths.
  const near = (edge: Edge, mm: number) => edge.curve === 'line' && Math.abs((edge.length ?? 0) - mm) < 0.01;
  const pick = (mm: number) => geometry.flatMap((g) => g.edges).find((e) => near(e, mm))!;
  const [e031, e05, e19, e2] = [0.31, 0.5, 1.9, 2].map(pick);
  const circle = geometry.flatMap((g) => g.edges).find((e) => e.curve === 'circle')!;
  const face = geometry[0]!.faces[0]!;
  assert.ok(e031 && e05 && e19 && e2 && circle, 'The blocks have edges of each length and the boss a round one.');
  // The view on the two blocks, so the pictures show which edges are selected.
  await call('cadflow.view.setCamera', { camera: { eye: [260.2, -55.2, 59.2], direction: [-1, 1, -1], up: [-1, 1, 2], perspective: false, height: 10 } });

  // What Measure answers for one straight edge and one round one, as partStudio.measure lists it.
  console.log(`  Measure of a line: ${JSON.stringify(await call('cadflow.partStudio.measure', { ids: [e2.id] }))}`);
  console.log(`  Measure of a circle: ${JSON.stringify(await call('cadflow.partStudio.measure', { ids: [circle.id] }))}`);

  // Nothing selected answers no edges, and nothing skipped.
  await call('cadflow.selection.set', { ids: [] });
  const none = (await call('cadflow.selection.edgeLengths')) as Read;
  assert.deepEqual([none.edges, none.complete, none.skipped], [[], true, []]);

  // The four edges and a face, selected: four lengths from Onshape's own Measure, and the face apart.
  await call('cadflow.selection.set', { ids: [e031.id, e05.id, e19.id, e2.id, face.id] });
  const read = (await call('cadflow.selection.edgeLengths')) as Read;
  assert.deepEqual(lengthsOf(read), [0.31, 0.5, 1.9, 2]);
  assert.deepEqual([read.complete, read.skipped], [true, [{ id: face.id, kind: 'face' }]]);
  assert.equal(read.observation.place, 'partStudio');
  console.log(`  selected: ${lengthsOf(read).join(', ')} mm; ${JSON.stringify(read.observation)}`);
  // A circle's length is its circumference, and a face or a made-up id is no edge's length.
  const odd = (await call('cadflow.model.edgeLengths', { edges: [{ id: circle.id }, { id: face.id }, { id: 'JZZZZ' }] })) as Read;
  assert.deepEqual(lengthsOf(odd), [Number((2 * Math.PI).toPrecision(12)), 'not-an-edge', 'not-found']);
  assert.equal(odd.complete, false);

  // The rule, by Acme's function, as an outside report: strict and inclusive, in mm and in inches.
  const count = async (args: Record<string, unknown>) => ((await call('acme.edges.short', args)) as Found).short.map((e) => e.length.value);
  assert.deepEqual(await count({ under: '2 mm' }), [0.31, 0.5, 1.9]);
  assert.deepEqual(await count({ under: '2 mm', inclusive: true }), [0.31, 0.5, 1.9, 2]);
  assert.deepEqual(await count({ under: '0.5 mm' }), [0.31]);
  assert.deepEqual(await count({ under: '0.0787401574803 in' }), [0.31, 0.5, 1.9]);
  assert.deepEqual(await count({ under: '0.0787401574803 in', inclusive: true }), [0.31, 0.5, 1.9, 2]);
  assert.equal(await codeOf(call('acme.edges.short', { under: '0 mm' })), 'bad-limit');
  // An observation names the model some edges were read in, so it never comes without them.
  assert.equal(await codeOf(call('acme.edges.short', { observation: read.observation })), 'edges-needed');
  console.log('  short by 2 mm: 3; by 2 mm or less: 4; by 0.5 mm: 1; the same in inches');

  // An observation reads its model or nothing: an edit makes it stale. Its undo puts the model back,
  // and Onshape gives the document either its old microversion or a new one, so the read before the
  // edit either holds again, with the same lengths, or is stale.
  const edges = read.edges.map((e) => e.edge);
  const seen = read.observation;
  const observe = () => call('cadflow.model.observation') as Promise<Observation>;
  const again = (observation: Observation) => call('cadflow.model.edgeLengths', { edges, observation }) as Promise<Read>;
  assert.deepEqual(lengthsOf(await again(seen)), [0.31, 0.5, 1.9, 2]);
  // Onshape fires three events for one change of the model: a package hears them as one.
  await evaluate("globalThis.changes = []; cadflow.events.on('model.changed', () => { globalThis.changes.push(Date.now()); }); return null;");
  const changesHeard = async () => (await evaluate('return globalThis.changes;')) as number[];
  await evaluate("return await cadflow.partStudio.change([{ sketch: { on: { plane: 'front' }, entities: [{ point: 'p', at: [300, 0] }] } }]);");
  const edited = await observe();
  assert.notEqual(edited.microversion, seen.microversion, 'An edit moves the microversion.');
  assert.equal(await codeOf(again(seen)), 'stale');
  // The edit's own changes end before the undo's are counted: none new over three checks, half a second.
  const counts: number[] = [];
  const beforeUndo = await poll(
    'the changes of the edit to end',
    async () => {
      counts.push((await changesHeard()).length);
      const [a, b, c] = counts.slice(-3);
      return counts.length >= 3 && a === b && b === c ? c : undefined;
    },
    10_000,
  );
  await call('cadflow.onshape.undo');
  const undone = await poll(
    'the undo to show',
    async () => {
      const now = await observe();
      return now.microversion !== edited.microversion ? now : undefined;
    },
    10_000,
  );
  console.log(`  microversions: read ${seen.microversion}, edited ${edited.microversion}, undone ${undone.microversion}`);
  assert.equal(await codeOf(again(edited)), 'stale');
  const afterUndo = await again(seen).then(
    (r) => lengthsOf(r),
    (error: { code?: string }) => error.code,
  );
  assert.ok(
    undone.microversion === seen.microversion ? Array.isArray(afterUndo) && afterUndo.join() === '0.31,0.5,1.9,2' : afterUndo === 'stale',
    `After the undo, the read before the edit answered ${JSON.stringify(afterUndo)}.`,
  );
  assert.deepEqual(lengthsOf(await again(undone)), [0.31, 0.5, 1.9, 2]);
  const heard = await changesHeard();
  assert.equal(heard.length - beforeUndo, 1, 'An undo is one change.');
  console.log(
    `  model.changed: ${beforeUndo} for the edit, at +${heard
      .slice(0, beforeUndo)
      .map((t) => t - heard[0]!)
      .join(', +')} ms, then 1 for the undo`,
  );

  // A configuration switch shows other geometry with no new microversion. The observation names
  // every input's value, defaults filled in, and a read measures the configuration it observed:
  // the small block is as high as a length input says.
  const step = (await evaluate(`return await cadflow.partStudio.change([
    { addInput: { name: 'Edge height', type: 'length', default: 0.5, min: 0.1, max: 5, ref: 'height' } },
    { edit: '${built.refs.smallBlock}', parameters: { depth: '#Edge_height' } },
  ]);`)) as Changed;
  const height = step.refs.height!;
  const configure = (value: string) => evaluate(`return await cadflow.partStudio.change([{ configuration: { '${height}': '${value}' } }]);`);
  const atDefault = await observe();
  assert.ok(Object.hasOwn(JSON.parse(atDefault.configuration) as object, height), 'An input at its default is in the observation.');
  assert.deepEqual(lengthsOf(await again(atDefault)), [0.31, 0.5, 1.9, 2]);
  await configure('0.8 mm');
  const taller = await observe();
  console.log(`  configurations: ${atDefault.configuration} at ${atDefault.microversion}, then ${taller.configuration} at ${taller.microversion}`);
  assert.equal(taller.microversion, atDefault.microversion, 'A configuration switch moves no microversion.');
  assert.notEqual(taller.configuration, atDefault.configuration);
  assert.equal(await codeOf(again(atDefault)), 'stale');
  assert.deepEqual(lengthsOf(await again(taller)), [0.31, 0.8, 1.9, 2]);
  await configure('0.5 mm');
  assert.deepEqual(await observe(), atDefault, 'The same configuration is observed the same, set or left at its default.');
  assert.deepEqual(lengthsOf(await again(atDefault)), [0.31, 0.5, 1.9, 2]);

  // The panel and the command, with the same model and limit, agree with the outside report. Each
  // picture waits for what the panel says, as its read ends a moment after what changed.
  const report = (await call('acme.edges.short', {})) as Found;
  assert.equal(report.short.length, 3);
  await app.runCommand('acme.edges.panel.show');
  await panelSays('3 of 4 edges are shorter than 2 mm.');
  await panelSays('1 selected item is not an edge, so it was left out.');
  await app.screenshot('short-edges-panel');
  // A configuration switch reaches the open panel: the 0.5 mm edge grows past the limit and back.
  await configure('2.5 mm');
  await panelSays('2 of 4 edges are shorter than 2 mm.');
  await app.screenshot('short-edges-panel-configured');
  await configure('0.5 mm');
  await panelSays('3 of 4 edges are shorter than 2 mm.');
  // A limit in inches, inclusive: the 2 mm edge is as long as 0.0787401574803 in to 12 figures.
  await client.call(settingsSet, { id: 'acme.edges.under', value: '0.0787401574803 in' });
  await client.call(settingsSet, { id: 'acme.edges.inclusive', value: true });
  await panelSays('4 of 4 edges are at most 0.0787401574803 in.');
  await app.screenshot('short-edges-panel-inches');
  assert.equal(((await call('acme.edges.short', {})) as Found).short.length, 4);
  await client.call(settingsSet, { id: 'acme.edges.under', value: '2 mm' });
  await client.call(settingsSet, { id: 'acme.edges.inclusive', value: false });
  await panelSays('3 of 4 edges are shorter than 2 mm.');
  // Its button, pressed as a person presses it, and its command select the same short edges.
  await press('Select only these');
  await panelSays('3 of 3 edges are shorter than 2 mm.');
  const selected = (await call('cadflow.selection.edgeLengths')) as Read;
  assert.deepEqual(
    lengthsOf(selected),
    report.short.map((e) => e.length.value),
  );
  await app.screenshot('short-edges-selected');
  await call('cadflow.selection.set', { ids: [e031.id, e05.id, e19.id, e2.id, face.id] });
  assert.deepEqual(await app.runCommand('acme.edges.select'), { selected: report.short.length });
  assert.deepEqual(lengthsOf((await call('cadflow.selection.edgeLengths')) as Read), lengthsOf(selected));
  // An edge that is not short, and nothing but a face: no match and no usable selection read apart.
  await call('cadflow.selection.set', { ids: [e2.id] });
  await panelSays('No edge is shorter than 2 mm.');
  await app.screenshot('short-edges-none-short');
  await call('cadflow.selection.set', { ids: [face.id] });
  await panelSays('The selected item is not an edge. Select edges to measure them.');
  await app.screenshot('short-edges-no-edges');
  await app.runCommand('acme.edges.panel.close');
  // Opened and closed again and again, it still opens as one panel and reads.
  for (let i = 0; i < 10; i++) {
    await app.runCommand('acme.edges.panel.show');
    await app.runCommand('acme.edges.panel.close');
  }
  await app.runCommand('acme.edges.panel.show');
  await panelSays('The selected item is not an edge. Select edges to measure them.');
  await app.runCommand('acme.edges.panel.close');
  page.close();
  console.log('  the panel, the command and the outside report agree; the panel opened and closed ten times');

  // In another tab, the Part Studio's observation is the wrong target: nothing is read in its place.
  const partStudio = atDefault;
  const assemblyTab = (await client.call(tabsOpen, { url: app.assembly })).tab.id;
  await logLine(client, 'acme.edges: Started in a tab', mark);
  await poll(
    'the Assembly on screen',
    async () => ((await call('cadflow.model.observation').catch(() => null)) as Observation | null)?.place === 'assembly',
    20_000,
  );
  assert.equal(await codeOf(call('cadflow.model.edgeLengths', { edges, observation: partStudio })), 'wrong-target');
  // The blocks as an instance: the same edges, by the instance's path.
  const wide = made.find((p) => geometry.find((g) => g.part === p)!.edges.some((e) => e.id === e2.id))!;
  await evaluate(`return await cadflow.assembly.change([{ insert: { from: 'Part Studio 1', part: '${wide.name}', ref: 'w' } }]);`);
  const { instances } = (await evaluate('return await cadflow.assembly.tree();')) as { instances: { id: string; name: string }[] };
  const instance = instances.find((i) => i.name.startsWith(wide.name))!;
  const inAssembly = (await call('cadflow.model.edgeLengths', { edges: [{ id: e2.id, path: [instance.id] }, { id: e2.id }] })) as Read;
  assert.deepEqual(lengthsOf(inAssembly), [2, 'not-found']);
  assert.equal(inAssembly.observation.place, 'assembly');
  // The Assembly's own version stays when its Part Studio changes; the document's moves, so what
  // the Assembly was observed at is stale. A step changes only the tab on screen, so the Part
  // Studio's tab comes to the front for the edit.
  await client.call(tabsSwitch, { id: studioTab });
  await call('cadflow.partStudio.change', { changes: [{ sketch: { on: { plane: 'front' }, entities: [{ point: 'p', at: [310, 0] }] } }] });
  await client.call(tabsSwitch, { id: assemblyTab });
  // The Assembly's page hears of an edit made in another tab only when Onshape tells it.
  await poll("the Part Studio's edit in the Assembly's tab", async () => (await observe()).microversion !== inAssembly.observation.microversion, 20_000);
  const instanceEdge = [{ id: e2.id, path: [instance.id] }];
  assert.equal(await codeOf(call('cadflow.model.edgeLengths', { edges: instanceEdge, observation: inAssembly.observation })), 'stale');
  assert.deepEqual(lengthsOf((await call('cadflow.model.edgeLengths', { edges: instanceEdge })) as Read), [2]);
  console.log(
    `  in the Assembly, ${e2.id} of ${instance.id}: ${lengthsOf(inAssembly)[0]} mm; the Part Studio's observation is the wrong target, and an edit of the Part Studio makes the Assembly's stale`,
  );
  console.log('edge-lengths: passed');
} finally {
  await app.quit();
}
