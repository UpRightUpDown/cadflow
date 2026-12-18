// The shop example, written in TypeScript and built by `cadflow build`, on the run's branch of the
// scratch document. Two blocks give edges of 0.31, 0.5, 1.9 and 2 mm. A paired program names the
// edges with the observation it read them in, and Find short edges answers them measured: strictly
// under 2 mm, under 0.5 mm, and in inches. Left out by the program, the edges are a missing
// argument, never a picker; from the palette, they are the selection. An edge cadflow cannot
// measure, an edit since the observation and another tab each refuse with their own code. The
// panel, by the same rule, says what the program's report says, and follows a new selection. Round
// edges proposes a fillet, from the program on its named edges and from the palette on the selected
// ones, and changes nothing. Turning the package off takes its panel and commands away.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { eventsRead } from '@cadflow/contracts/events';
import { tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { packagesTurnOff, packagesTurnOn } from '@cadflow/contracts/package';
import { programsList } from '@cadflow/contracts/programs';
import { proposalsApply, proposalsGet, proposalsList } from '@cadflow/contracts/proposals';
import { commandsRun, shellShow } from '@cadflow/contracts/shell';
import { buildPackage } from '@cadflow/control/build';
import { main } from '@cadflow/control/cli';
import { ControlClient, ControlError } from '@cadflow/control/client';
import { readControlFile } from '@cadflow/control/control-file';
import { findPage, type Page } from '../src/devtools.ts';
import { button, key, press } from '../src/input.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { poll } from '../src/poll.ts';

// The example as it is in the repo, built as its developer builds it, with the repo's TypeScript
// where `npm install` would put the project's own.
const folder = join(mkdtempSync(join(tmpdir(), 'cadflow-shop-')), 'shop');
cpSync(join(import.meta.dirname, '../examples/shop'), folder, { recursive: true, filter: (from) => !/[\\/](dist|\.cadflow|node_modules)$/.test(from) });
mkdirSync(join(folder, 'node_modules'));
symlinkSync(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), join(folder, 'node_modules', 'typescript'), 'junction');
const built = await buildPackage(folder);
const files = Object.fromEntries(built.files.map((name) => [`packages/shop/${name}`, readFileSync(join(folder, 'dist', name), 'utf8')]));
console.log(
  `  built shop: ${built.manifest.commands.map((c) => c.id).join(', ')}; panels ${built.manifest.panels.map((p) => p.id).join(', ')}; proposes ${built.manifest.proposes.join(', ')}`,
);

type Ref = { id: string; path?: string[] };
type Observation = { documentId: string; workspaceId: string; elementId: string; place: string; configuration: string; microversion: string };
type Read = { observation: Observation; edges: { edge: Ref; length?: { value: number } }[] };
type Measured = { id: string; length: { value: number; unit: string } };

// A refusal's code, the fields it names and its message, or null when it answered.
const refused = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) =>
      error instanceof ControlError ? { code: error.code, fields: error.fields?.map((f) => f.path), message: error.message } : { code: String(error) },
  );

async function pair(userFolder: string, overlay: Page, client: ControlClient): Promise<string> {
  const out: string[] = [];
  const err: string[] = [];
  const pairing = main(['pair', 'Shop report', '--access', 'act', '--user-folder', userFolder], { out: (t) => out.push(t), err: (t) => err.push(t) });
  await poll('the request to pair', async () => (await client.call(programsList, {})).waiting);
  await press(overlay, button('Pair'));
  assert.equal(await pairing, 0, err.join(''));
  return out.join('').trim();
}

const app = await launchOnshape({ files: { ...files, 'packages.json': '{ "on": ["shop"] }\n' } });
const { client, call, userFolder } = app;
const profile = join(app.run, 'profile');
let program: ControlClient | undefined;
// Whatever fails, quitting deletes the scenario's branch of the scratch document.
try {
  const overlay = await findPage(profile, 'the overlay page', (url) => url.endsWith('#overlay'));
  const mark = await logMark(client);
  const { tab: partStudio } = await client.call(tabsOpen, { url: app.document });
  await logLine(client, 'shop: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  const evaluate = (code: string) => app.evaluate('shop', code);
  const before = new Set(((await evaluate('return await cadflow.partStudio.parts();')) as { id: string }[]).map((p) => p.id));
  await evaluate(`return await cadflow.partStudio.change([
    { sketch: { ref: 'small', on: { plane: 'top' }, entities: [{ rectangle: 'r', from: [200, 0], to: [200.31, 1.9] }] } },
    { add: { type: 'extrude', parameters: { entities: [{ sketchRegions: 'small' }], depth: '0.5 mm' } } },
    { sketch: { ref: 'wide', on: { plane: 'top' }, entities: [{ rectangle: 'r', from: [203, 0], to: [205, 5] }] } },
    { add: { type: 'extrude', parameters: { entities: [{ sketchRegions: 'wide' }], depth: '3 mm' } } },
  ]);`);
  const made = ((await evaluate('return await cadflow.partStudio.parts();')) as { id: string }[]).filter((p) => !before.has(p.id));
  type Edge = { id: string; curve: string; length?: number };
  const geometry = await Promise.all(
    made.map(async (p) => (await call('cadflow.partStudio.partGeometry', { part: p.id })) as { edges: Edge[]; faces: { id: string }[] }),
  );
  // One edge of each length, found by the view's lengths; only this setup reads them.
  const edgeOf = (mm: number) => geometry.flatMap((g) => g.edges).find((e) => e.curve === 'line' && Math.abs((e.length ?? 0) - mm) < 0.01)!;
  const [e031, e05, e19, e2] = [0.31, 0.5, 1.9, 2].map(edgeOf) as [Edge, Edge, Edge, Edge];
  const face = geometry[0]!.faces[0]!;
  await call('cadflow.view.setCamera', { camera: { eye: [260.2, -55.2, 59.2], direction: [-1, 1, -1], up: [-1, 1, 2], perspective: false, height: 10 } });
  await call('cadflow.selection.set', { ids: [e031.id, e05.id, e19.id, e2.id, face.id] });

  // The program reads the edges and the model it read them in, then names both.
  program = await ControlClient.connectTo({ port: readControlFile(userFolder)!.port, token: await pair(userFolder, overlay, client) });
  await client.call(commandsRun, { id: 'screen.close' });
  const read = (await call('cadflow.selection.edgeLengths')) as Read;
  const edges = read.edges.map((e) => e.edge);
  const seen = read.observation;
  const report = async (args: Record<string, unknown>) =>
    ((await program!.call(commandsRun, { id: 'shop.short-edges', args: args as never })).result as Measured[]).map((e) => e.length.value);
  const shortEdges = (args: Record<string, unknown>) => refused(program!.call(commandsRun, { id: 'shop.short-edges', args: args as never }));

  assert.deepEqual(await report({ edges, observation: seen }), [0.31, 0.5, 1.9]);
  assert.deepEqual(await report({ edges, observation: seen, under: '0.5 mm' }), [0.31]);
  assert.deepEqual(await report({ edges, observation: seen, under: '0.0787401574803 in' }), [0.31, 0.5, 1.9]);
  assert.deepEqual(await report({ edges, observation: seen, under: '0.2 cm' }), [0.31, 0.5, 1.9]);
  assert.deepEqual(await report({ edges: [], observation: seen }), []);
  console.log('  the program: under 2 mm 0.31, 0.5, 1.9; under 0.5 mm 0.31; the same in inches and centimeters; no edges, none');

  // Nothing picks for a program, and a program names edges but never their lengths or who it is.
  const missing = await shortEdges({});
  assert.deepEqual([missing?.code, missing?.fields], ['missing-args', ['edges']]);
  console.log(`  edges left out: ${missing?.code}: ${missing?.message}`);
  assert.deepEqual((await shortEdges({ edges }))?.fields, ['observation']);
  assert.deepEqual((await shortEdges({ edges: [{ id: e031.id, length: { value: 9, unit: 'mm' } }], observation: seen }))?.code, 'invalid-args');
  assert.deepEqual((await shortEdges({ edges, observation: seen, source: 'shell' }))?.code, 'invalid-args');
  assert.deepEqual((await shortEdges({ edges, observation: seen, under: '0 mm' }))?.fields, ['under']);
  const unmeasured = await shortEdges({ edges: [...edges, { id: face.id }, { id: 'JZZZZ' }], observation: seen });
  assert.equal(unmeasured?.code, 'incomplete');
  console.log(`  a face and a made-up id among the edges: ${unmeasured?.code}: ${unmeasured?.message}`);

  // The panel, by the same rule, says what the report says.
  const page = await findPage(profile, 'the Part Studio', (url) => url.startsWith(app.document));
  type DomNode = { nodeValue?: string; children?: DomNode[]; shadowRoots?: DomNode[] };
  const textOf = (node: DomNode): string => (node.nodeValue ?? '') + [...(node.children ?? []), ...(node.shadowRoots ?? [])].map(textOf).join('');
  // The text of each of cadflow's screens in the tab, one per host.
  const hosts = async () => {
    const { root } = (await page.send('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } };
    const { nodeIds } = (await page.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '[data-cadflow-screen]' })) as { nodeIds: number[] };
    return (
      await Promise.all(nodeIds.map(async (nodeId) => ((await page.send('DOM.describeNode', { nodeId, depth: -1, pierce: true })) as { node: DomNode }).node))
    ).map(textOf);
  };
  const screens = async () => (await hosts()).join('\n');
  const panelSays = (text: string) => poll(`the panel to say "${text}"`, async () => (await screens()).includes(text), 20_000);
  await app.runCommand('shop.short-edges.show');
  await panelSays('3 of 4 edges are shorter than 2 mm.');
  await panelSays('1 selected item is not an edge, so it was left out.');
  const shown = await screens();
  for (const edge of [e031, e05, e19]) assert.ok(shown.includes(edge.id), `The panel lists ${edge.id}.`);
  assert.ok(!shown.includes(e2.id), 'The panel leaves out the 2 mm edge.');
  await app.drawn('shop');
  await app.screenshot('ts-short-edges-panel');
  // The panel in Onshape's other theme, for its picture: Onshape names its theme on the page's body,
  // and this changes only this page, never the account's choice.
  const theme = await page.read<string>('document.body.dataset.osTheme');
  const other = theme === 'dark' ? 'light' : 'dark';
  const themed = (name: string) =>
    poll(
      `the panel to take the ${name} theme`,
      () =>
        page.read<boolean>(
          `[...document.querySelectorAll('[data-cadflow-screen]')].every((host) => host.getAttribute('data-theme') === ${JSON.stringify(name)})`,
        ),
      10_000,
    );
  await page.read(`document.body.dataset.osTheme = ${JSON.stringify(other)}`);
  await themed(other);
  await app.drawn('shop');
  await app.screenshot(`ts-short-edges-panel-${other}-theme`);
  await page.read(`document.body.dataset.osTheme = ${JSON.stringify(theme)}`);
  await themed(theme);
  await call('cadflow.selection.set', { ids: [e2.id] });
  await panelSays('No edge is shorter than 2 mm.');
  await app.screenshot('ts-short-edges-none-short');
  await call('cadflow.selection.set', { ids: [face.id] });
  await panelSays('Select edges to measure them.');
  await app.screenshot('ts-short-edges-no-edges');
  console.log('  the panel listed the same three edges, then none short, then no edges, as the selection changed');

  // From the palette, Find short edges takes the selection, and with no edge selected says so.
  let after = (await client.call(eventsRead, {})).next;
  const finished = async (command = 'shop.short-edges') => {
    for (;;) {
      const answer = await client.call(eventsRead, { after, names: ['command.finished'], wait: true });
      after = answer.next;
      const mine = answer.events
        .map((e) => e.data as { command: string; source: string; error?: { code: string; message: string } })
        .find((e) => e.command === command);
      if (mine) return mine;
    }
  };
  // A command that answers something opens its page in the palette and runs there, so the person reads
  // its answer, or why it did not run, on that page.
  const fromPalette = async (command = 'shop.short-edges', search = 'Find short edges') => {
    await client.call(shellShow, { screen: 'palette', search });
    await poll('the palette', () => overlay.read<boolean>(`!!document.querySelector('[cmdk-item][data-value="${command}"]')`));
    await key(overlay, 'Enter');
    return finished(command);
  };
  const answer = () => overlay.read<string>(`document.querySelector('section[aria-label="Answer"]')?.innerText ?? ''`);
  // Esc goes from the command's page back to the list, and from the list closes the palette.
  const closePalette = () =>
    poll('the palette closed', async () => {
      if (!(await overlay.read<boolean>(`!!document.querySelector('[cmdk-root], section[aria-label="Answer"]')`))) return true;
      await key(overlay, 'Escape');
      return false;
    });
  const noEdges = await fromPalette();
  assert.deepEqual([noEdges.source, noEdges.error?.code], ['shell', 'missing-args']);
  console.log(`  the palette with only a face selected: ${noEdges.error?.code}: ${noEdges.error?.message}`);
  await poll('why, on its page', async () => (await answer()).includes('Select edges, then run it again.'), 10_000);
  await app.windowShot('ts-short-edges-palette-no-edges');
  await closePalette();
  await call('cadflow.selection.set', { ids: [e031.id, e05.id, e19.id, e2.id, face.id] });
  await panelSays('3 of 4 edges are shorter than 2 mm.');
  const picked = await fromPalette();
  assert.deepEqual([picked.source, picked.error], ['shell', undefined]);
  await closePalette();
  console.log('  the palette with the edges selected: ran on the selection');

  // The fillet proposal is the program's, against its observation, and changes nothing.
  const features = async () => ((await evaluate('return (await cadflow.partStudio.features()).map((f) => f.name);')) as string[]).join(', ');
  const start = await features();
  const proposed = (await program.call(commandsRun, { id: 'shop.round-edges', args: { edges: [{ id: e05.id }, { id: e19.id }], observation: seen } as never }))
    .result as { proposal: string; title: string };
  assert.equal(proposed.title, 'Fillet 2 edges at 1 mm');
  const { proposal } = await program.call(proposalsGet, { id: proposed.proposal });
  assert.deepEqual([proposal.state, proposal.target.microversion], ['proposed', seen.microversion]);
  assert.equal((await refused(program.call(proposalsApply, { id: proposed.proposal })))?.code, 'unsupported');
  assert.equal(await features(), start, 'A proposal adds no feature.');
  assert.equal(((await call('cadflow.model.observation')) as Observation).microversion, seen.microversion, 'The model is as it was.');
  console.log(`  the program proposed ${proposed.title}: ${proposal.state}, and the features are as they were`);
  // From the palette, Round edges takes the selected edges unmeasured, leaves the face out, and proposes.
  // Only events from now on: the program's own run of Round edges finished before.
  after = (await client.call(eventsRead, {})).next;
  const rounded = await fromPalette('shop.round-edges', 'Propose rounding the edges');
  assert.deepEqual([rounded.source, rounded.error], ['shell', undefined]);
  await closePalette();
  const [newest] = (await client.call(proposalsList, {})).proposals;
  assert.ok(newest, 'The palette made a proposal.');
  assert.deepEqual([newest.title, (newest.fillet?.edges ?? []).toSorted()], ['Fillet 4 edges at 1 mm', [e031.id, e05.id, e19.id, e2.id].toSorted()]);
  assert.equal(await features(), start, 'A proposal from the palette adds no feature.');
  console.log(`  the palette proposed ${newest.title} on the four selected edges, and the features are as they were`);

  // An edit since the observation makes it stale, for a read and a proposal alike.
  await evaluate("return await cadflow.partStudio.change([{ sketch: { on: { plane: 'front' }, entities: [{ point: 'p', at: [300, 0] }] } }]);");
  assert.equal((await shortEdges({ edges, observation: seen }))?.code, 'stale');
  assert.equal(
    (await refused(program.call(commandsRun, { id: 'shop.round-edges', args: { edges: [{ id: e05.id }], observation: seen } as never })))?.code,
    'stale',
  );
  const now = (await call('cadflow.selection.edgeLengths')) as Read;
  assert.deepEqual(await report({ edges, observation: now.observation }), [0.31, 0.5, 1.9]);
  await panelSays('3 of 4 edges are shorter than 2 mm.');
  console.log('  after an edit: the old observation reads stale and proposes nothing; a new one reads the same edges');

  // With the Assembly on screen, the Part Studio's observation is the wrong target: nothing is read in its place.
  const opening = await logMark(client);
  await client.call(tabsOpen, { url: app.assembly });
  await logLine(client, 'shop: Started in a tab', opening);
  // Until cadflow has the Assembly's place, the command answers that it cannot run here yet.
  let last: Awaited<ReturnType<typeof shortEdges>> = null;
  const elsewhere = await poll(
    () => `the Assembly to answer, which last said ${last?.code}: ${last?.message}`,
    async () => {
      last = await shortEdges({ edges, observation: now.observation });
      return last?.code === 'not-available' || last?.code === 'wrong-place' ? undefined : last;
    },
    30_000,
  );
  assert.equal(elsewhere?.code, 'wrong-target', elsewhere?.message);
  console.log(`  in the Assembly tab: ${elsewhere.code}: ${elsewhere.message}`);
  await client.call(tabsSwitch, { id: partStudio.id });

  // Opened and closed again and again it is one panel; turned off, the package's panel and commands go.
  for (let n = 0; n < 10; n++) {
    await app.runCommand('shop.short-edges.close');
    await app.runCommand('shop.short-edges.show');
  }
  await panelSays('3 of 4 edges are shorter than 2 mm.');
  assert.equal((await hosts()).filter((text) => text.includes('edges are shorter')).length, 1, 'One panel shows after ten closes and shows.');
  // Turning it off stops the package's code in place, so its panel goes and the tab stays as it was.
  await client.call(packagesTurnOff, { id: 'shop' });
  await poll('the panel to go with the package', async () => !(await screens()).includes('edges are shorter'), 10_000);
  assert.equal((await shortEdges({ edges, observation: now.observation }))?.code, 'package-off');
  // The picture shows Onshape's feature list, so it waits until Onshape lists the features.
  await poll('Onshape to list the features', async () => ((await call('cadflow.partStudio.features')) as unknown[]).length > 0, 30_000);
  await app.screenshot('ts-short-edges-off');
  await client.call(packagesTurnOn, { id: 'shop' });
  console.log('  the panel closed and opened ten times; turned off, the panel went and Find short edges said package-off');
  page.close();
  console.log('typescript-cad: passed');
} finally {
  program?.close();
  await app.quit();
}
