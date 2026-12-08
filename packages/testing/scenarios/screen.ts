// The screen pieces a package uses, on the scratch document. Acme blocks adds a block to pick; Acme
// measure shows its panel beside the document, picks a face of the block and pins a label to it,
// shows a progress note and cancels it, holds the keyboard until Esc, and runs from its entries in
// Onshape's toolbar and right-click menu; Globex panel's component breaks, which turns off only
// Globex's interface. Turning Acme measure off takes its entries away. The run leaves the Part
// Studio empty, as it found it.
//
// It runs on CADFLOW_SCENARIO_PROFILE as it is, not on a copy, so the Onshape session it renews is
// kept. Set CADFLOW_THEME to light or dark: Onshape follows the system's theme, and so the pictures.
import assert from 'node:assert/strict';
import { tabsInput, tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOff } from '@cadflow/contracts/package';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { commandsRun } from '@cadflow/contracts/shell';
import { launchApp, onshapeScratch } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const { profile, document } = onshapeScratch();
const theme = process.env.CADFLOW_THEME === 'light' ? 'light' : 'dark';

const app = await launchApp({
  profile,
  packages: ['acme.blocks', 'acme.measure', 'globex.panel'],
  files: {
    // The first tab opens a page outside Onshape: the run touches the scratch document only.
    'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n',
    'packages.json': '{ "on": ["acme.blocks", "acme.measure", "globex.panel"] }\n',
  },
  env: { ...process.env, CADFLOW_THEME: theme },
});
const { client } = app;
const run = async (id: string) => (await client.call(commandsRun, { id })).result;
const evaluate = async (id: string, code: string) => (await client.call(packagesEval, { id, code })).result;
type Input = { type: 'key'; key: string } | { type: 'move'; x: number; y: number } | { type: 'click'; x: number; y: number; button?: 'left' | 'right' };
const input = (events: Input[]) => client.call(tabsInput, { events });
// Where cadflow's own elements are on the page, read in a package's world, which shares the page's DOM.
type Box = { left: number; top: number; width: number; height: number };
const box = async (id: string, selector: string) =>
  (await evaluate(id, `const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;`)) as Box | null;
// Two frames of the page, so what a package just drew is on screen for a picture.
const drawn = (id = 'acme.measure') => evaluate(id, 'await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); return null;');
// Starts a command that holds input, and answers once it says so, with the command still running.
async function holding(id: string) {
  const mark = await logMark(client);
  const running = client.call(commandsRun, { id });
  await logLine(client, 'took the keyboard and pointer', mark);
  return running;
}
let block: { block: string; sketch: string } | null = null;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.measure: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  assert.deepEqual(await run('acme.blocks.list'), [], 'The scratch Part Studio must start empty.');
  block = (await run('acme.blocks.add')) as { block: string; sketch: string };
  await evaluate('acme.measure', "await cadflow.view.turnTo('isometric').catch(() => {}); await cadflow.view.fit(); return null;");

  // The panel beside the document, and the document making room for it.
  assert.deepEqual(await run('acme.measure.panel'), { shown: true });
  await drawn();
  console.log(`  picture: ${await app.screenshot(`panel-${theme}`)}`);
  const view = await box('acme.measure', '[data-cadflow-screens] > :nth-child(2)');
  assert.ok(view, 'The 3D view was not found.');
  const onBlock = { x: view.left + view.width / 2, y: view.top + view.height * 0.42 };

  // A pick: the label by the pointer says what a click would pick, and the click returns the face.
  const picking = await holding('acme.measure.pick');
  await input([{ type: 'move', ...onBlock }]);
  await drawn();
  console.log(`  picture: ${await app.screenshot(`hovering-${theme}`)}`);
  await input([{ type: 'click', ...onBlock }]);
  const picked = (await picking).result as { surface: string; at: number[] | null };
  assert.equal(picked.surface, 'plane');
  assert.equal(picked.at?.length, 3);
  await drawn();
  console.log(`  picked a ${picked.surface} face at ${picked.at!.map((n) => n.toFixed(1)).join(', ')}`);
  console.log(`  picture: ${await app.screenshot(`picked-${theme}`)}`);
  console.log(`  picture: ${await app.windowShot(`top-row-${theme}`)}`);

  // Esc cancels a pick.
  const cancelled = await holding('acme.measure.pick');
  await input([{ type: 'key', key: 'Escape' }]);
  assert.deepEqual((await cancelled).result, { cancelled: true });

  // While Acme holds input, keys reach it and not the page; after Esc the page gets them again.
  await evaluate('globex.panel', "globalThis.seen = []; window.addEventListener('keydown', (event) => globalThis.seen.push(event.key)); return null;");
  const keys = await logMark(client);
  await holding('acme.measure.keys');
  await input([{ type: 'key', key: 'A' }, { type: 'key', key: 'B' }]);
  await drawn();
  console.log(`  picture: ${await app.screenshot(`keys-${theme}`)}`);
  assert.deepEqual(await evaluate('globex.panel', 'return globalThis.seen;'), []);
  await input([{ type: 'key', key: 'Escape' }, { type: 'key', key: 'C' }]);
  console.log(`  ${await logLine(client, 'Keys seen before Esc', keys)}`);
  assert.deepEqual(await evaluate('globex.panel', 'return globalThis.seen;'), ['c']);

  // A progress note with Cancel.
  const surveying = client.call(commandsRun, { id: 'acme.measure.survey' });
  await drawn();
  console.log(`  picture: ${await app.screenshot(`progress-${theme}`)}`);
  const note = await box('acme.measure', '[data-cadflow-screens] > :nth-child(2) > :nth-child(8) > [data-cadflow-screen]');
  assert.ok(note, 'The progress note was not found.');
  await input([{ type: 'click', x: note.left + note.width - 40, y: note.top + 26 }]);
  assert.equal(((await surveying).result as { cancelled: boolean }).cancelled, true);

  // Acme's toolbar entry and right-click entry each start its pick.
  const tool = await box('acme.measure', '[data-cadflow-tool="acme.measure"] > :first-child');
  assert.ok(tool, "Acme's toolbar section was not found.");
  console.log(`  picture: ${await app.screenshot(`toolbar-${theme}`)}`);
  const fromTool = await logMark(client);
  await input([{ type: 'click', x: tool.left + tool.width / 2, y: tool.top + tool.height / 2 }]);
  await logLine(client, 'acme.measure took the keyboard and pointer', fromTool);
  await input([{ type: 'key', key: 'Escape' }]);
  await input([{ type: 'click', ...onBlock, button: 'right' }]);
  await drawn();
  const entry = await box('acme.measure', '[data-cadflow-menu="acme.measure"]');
  assert.ok(entry, "Acme's right-click entry was not found.");
  console.log(`  picture: ${await app.screenshot(`menu-${theme}`)}`);
  const fromMenu = await logMark(client);
  await input([{ type: 'click', x: entry.left + entry.width / 2, y: entry.top + entry.height / 2 }]);
  await logLine(client, 'acme.measure took the keyboard and pointer', fromMenu);
  await input([{ type: 'key', key: 'Escape' }]);

  // Globex's component throws: its interface goes, Acme's stays, and Globex's commands still run.
  assert.deepEqual(await run('globex.panel.show'), { shown: true });
  await drawn('globex.panel');
  console.log(`  picture: ${await app.screenshot(`globex-${theme}`)}`);
  const broke = await logMark(client);
  await run('globex.panel.break');
  console.log(`  ${await logLine(client, 'Its interface was turned off', broke)}`);
  assert.deepEqual(await run('globex.panel.ping'), { running: true });
  await drawn();
  console.log(`  picture: ${await app.screenshot(`globex-broken-${theme}`)}`);

  // Turning Acme measure off takes its toolbar section and menu entries away.
  const off = await logMark(client);
  await client.call(packagesTurnOff, { id: 'acme.measure' });
  await logLine(client, 'globex.panel: Started in a tab', off);
  await logLine(client, 'toolkit: The self-test found everything', off);
  assert.equal(await box('globex.panel', '[data-cadflow-tool="acme.measure"]'), null);
  console.log(`  picture: ${await app.screenshot(`measure-off-${theme}`)}`);
} finally {
  // Leaves the Part Studio as it was.
  if (block) await run('acme.blocks.remove').catch((error: unknown) => console.log(`  could not take the block out: ${String(error)}`));
  await app.quit();
}
