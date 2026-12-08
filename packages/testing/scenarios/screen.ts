// The screen pieces a package uses, on the scratch document. Acme blocks adds a block to pick; Acme
// measure shows its panel beside the document, picks the block's top face and pins a label to it,
// holds the keyboard until Esc, shows a progress note and cancels it, and runs from its entries in
// Onshape's toolbar and right-click menu; Globex panel's component breaks, which turns off only
// Globex's interface. Turning Acme measure off takes its entries away. The run takes its block out
// again at the end.
//
// The pictures take the theme the signed-in account chose in Onshape.
import assert from 'node:assert/strict';
import { tabsInput, tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOff } from '@cadflow/contracts/package';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { commandsRun } from '@cadflow/contracts/shell';
import { launchApp, onshapeScratch } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const { profile, document } = onshapeScratch();

const app = await launchApp({
  profileFrom: profile,
  packages: ['acme.blocks', 'acme.measure', 'globex.panel'],
  files: {
    // The first tab opens a page outside Onshape: the run touches the scratch document only.
    'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n',
    'packages.json': '{ "on": ["acme.blocks", "acme.measure", "globex.panel"] }\n',
  },
});
const { client } = app;
const run = async (id: string) => (await client.call(commandsRun, { id })).result;
const evaluate = async (id: string, code: string) => (await client.call(packagesEval, { id, code })).result;
type Input = { type: 'key'; key: string } | { type: 'move'; x: number; y: number } | { type: 'click'; x: number; y: number; button?: 'left' | 'right' };
const input = (events: Input[]) => client.call(tabsInput, { events });
// The centre of one of cadflow's elements on the page, read in a package's world, which shares the page's DOM.
const centre = async (selector: string, id = 'acme.measure') =>
  (await evaluate(id, `const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;`)) as { x: number; y: number } | null;
// Two frames of the page, so what a package just drew is on screen for a picture.
const drawn = (id = 'acme.measure') => evaluate(id, 'await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); return null;');
// Starts a command that holds input, and answers once it does, with the command still running. The
// command's answer is wrapped, since an async function that answered it would wait for it.
async function holding(id: string) {
  const mark = await logMark(client);
  const running = client.call(commandsRun, { id });
  running.catch(() => {});
  await logLine(client, 'took the keyboard and pointer', mark);
  return { running };
}
let block: { block: string; sketch: string } | null = null;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.measure: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  block = (await run('acme.blocks.add')) as { block: string; sketch: string };
  await evaluate('acme.measure', "await cadflow.view.turnTo('front'); await cadflow.view.turnTo('isometric'); await cadflow.view.fit(); return null;");

  // The panel beside the document, and the document making room for it.
  assert.deepEqual(await run('acme.measure.panel'), { shown: true });
  await drawn();
  console.log(`  picture: ${await app.windowShot('panel')}`);


  // Where the middle of the block's top face is on the page: where a label pinned there puts its dot.
  // Another part of the document may stand in front of it; any face there will do.
  const spot = (await evaluate(
    'acme.measure',
    "const label = cadflow.screen.show({ place: 'point', at: [20, 10, 25] }, 'here'); await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); const hosts = document.querySelectorAll('[data-cadflow-screen]'); const r = hosts[hosts.length - 1].getBoundingClientRect(); label.close(); return { x: r.left + r.width / 2, y: r.bottom - 4 };",
  )) as { x: number; y: number };

  console.log(`  the middle of the block's top face is at ${spot.x.toFixed(0)}, ${spot.y.toFixed(0)} on the page`);

  // A pick: the label by the pointer says what a click would pick, and the click returns the face.
  const { running: picking } = await holding('acme.measure.pick');
  await input([{ type: 'move', x: spot.x - 4, y: spot.y }, { type: 'move', ...spot }]);
  await drawn();
  console.log(`  picture: ${await app.screenshot('hovering')}`);
  await input([{ type: 'click', ...spot }]);
  // A click the pick did not take leaves it waiting: Esc ends it, and the run fails here.
  const late = setTimeout(() => void input([{ type: 'key', key: 'Escape' }]), 10_000);
  const picked = (await picking).result as { surface: string; at: number[] | null };
  clearTimeout(late);
  assert.equal(picked.surface, 'plane');
  assert.equal(picked.at?.length, 3);
  await drawn();
  console.log(`  picked a ${picked.surface} face at ${picked.at!.map((n) => n.toFixed(1)).join(', ')}`);
  console.log(`  picture: ${await app.windowShot('picked')}`);

  // Esc cancels a pick.
  const { running: cancelled } = await holding('acme.measure.pick');
  await input([{ type: 'key', key: 'Escape' }]);
  assert.deepEqual((await cancelled).result, { cancelled: true });

  // While Acme holds input, keys reach it and not the page; after Esc the page gets them again.
  await evaluate('globex.panel', "globalThis.seen = []; window.addEventListener('keydown', (event) => globalThis.seen.push(event.key)); return null;");
  const keys = await logMark(client);
  await holding('acme.measure.keys');
  await input([{ type: 'key', key: 'A' }, { type: 'key', key: 'B' }]);
  await drawn();
  console.log(`  picture: ${await app.screenshot('keys')}`);
  assert.deepEqual(await evaluate('globex.panel', 'return globalThis.seen;'), []);
  await input([{ type: 'key', key: 'Escape' }, { type: 'key', key: 'C' }]);
  console.log(`  ${await logLine(client, 'Keys seen before Esc', keys)}`);
  assert.deepEqual(await evaluate('globex.panel', 'return globalThis.seen;'), ['c']);

  // A progress note, and its Cancel, which sits at the right of the note.
  const surveying = client.call(commandsRun, { id: 'acme.measure.survey' });
  await drawn();
  console.log(`  picture: ${await app.screenshot('progress')}`);
  const note = (await evaluate('acme.measure', "const hosts = document.querySelectorAll('[data-cadflow-screen]'); const r = hosts[hosts.length - 1].getBoundingClientRect(); return { x: r.right - 44, y: r.top + 26 };")) as { x: number; y: number };
  await input([{ type: 'click', ...note }]);
  assert.equal(((await surveying).result as { cancelled: boolean }).cancelled, true);

  // Acme's toolbar entry and right-click entry each start its pick.
  const tool = await centre('[data-cadflow-tool="acme.measure"] .tool');
  assert.ok(tool, "Acme's toolbar section was not found.");
  const toolMark = await logMark(client);
  await input([{ type: 'click', ...tool }]);
  await logLine(client, 'took the keyboard and pointer', toolMark);
  await input([{ type: 'key', key: 'Escape' }]);
  // The pointer comes back over the view first, as a person's does: Onshape opens no menu for a
  // right-click on the view it did not see the pointer arrive over. It clicks below the spot, where
  // the label the pick pinned does not cover the model.
  const below = { x: spot.x, y: spot.y + 12 };
  await input([{ type: 'move', x: below.x - 4, y: below.y }, { type: 'move', ...below }, { type: 'click', ...below, button: 'right' }]);
  // Onshape opens its menu a moment after the click: the run waits until Acme's entry is in it.
  const entrySelector = 'li[data-cadflow-menu="acme.measure"]:not(.context-menu-separator)';
  await evaluate(
    'acme.measure',
    `await new Promise((done) => { const look = () => { if (document.querySelector(${JSON.stringify(entrySelector)})) { watcher.disconnect(); done(); } }; const watcher = new MutationObserver(look); watcher.observe(document.documentElement, { childList: true, subtree: true }); look(); }); return null;`,
  );
  await drawn();
  const entry = await centre(entrySelector);
  assert.ok(entry, "Acme's right-click entry was not found.");
  console.log(`  picture: ${await app.screenshot('menu')}`);
  const menuMark = await logMark(client);
  await input([{ type: 'click', ...entry }]);
  await logLine(client, 'took the keyboard and pointer', menuMark);
  await input([{ type: 'key', key: 'Escape' }]);

  // Typing in the panel's text box types there: no key bubbles out to the page, and Onshape changes
  // nothing in the model. A capture listener on the page's window still sees the keys, as it sees any.
  const featuresBefore = await run('acme.blocks.list');
  await evaluate('globex.panel', 'globalThis.seen = []; return null;');
  const panelBox = (await evaluate('acme.measure', "const r = document.querySelector('[data-cadflow-screens] > :first-child > [data-cadflow-screen]').getBoundingClientRect(); return { x: r.left + 40, y: r.top + 62 };")) as { x: number; y: number };
  await input([{ type: 'click', ...panelBox }, ...['Backspace', 'Backspace', 'Backspace', 'Backspace', 'H', 'o', 'l', 'e'].map((key) => ({ type: 'key' as const, key }))]);
  assert.deepEqual(await evaluate('globex.panel', 'return globalThis.seen;'), []);
  assert.deepEqual(await run('acme.blocks.list'), featuresBefore, 'Onshape changed the model while keys were typed in the panel.');
  // A click on an empty corner of the view takes the focus back out of the panel.
  const corner = (await evaluate('acme.measure', "const r = document.querySelector('[data-cadflow-screens] > :nth-child(2)').getBoundingClientRect(); return { x: r.left + 30, y: r.bottom - 30 };")) as { x: number; y: number };
  await input([{ type: 'click', ...corner }]);

  // Globex's component throws: its interface goes, Acme's stays, and Globex's commands still run.
  assert.deepEqual(await run('globex.panel.show'), { shown: true });
  await drawn('globex.panel');
  console.log(`  picture: ${await app.screenshot('globex')}`);
  const broke = await logMark(client);
  await run('globex.panel.break');
  console.log(`  ${await logLine(client, 'Its interface was turned off', broke)}`);
  assert.deepEqual(await run('globex.panel.ping'), { running: true });
  assert.deepEqual(await run('acme.measure.panel'), { shown: true });
  await drawn();
  console.log(`  picture: ${await app.windowShot('globex-broken')}`);

  // Turning Acme measure off takes its toolbar section and menu entries away.
  const off = await logMark(client);
  await client.call(packagesTurnOff, { id: 'acme.measure' });
  await logLine(client, 'globex.panel: Started in a tab', off);
  await logLine(client, 'toolkit: The self-test found everything', off);
  // Globex's own toolbar entry shows the toolbar is drawn again; Acme's is not in it.
  await evaluate(
    'globex.panel',
    "await new Promise((done) => { const look = () => { if (document.querySelector('[data-cadflow-tool=\"globex.panel\"]')) { watcher.disconnect(); done(); } }; const watcher = new MutationObserver(look); watcher.observe(document.documentElement, { childList: true, subtree: true }); look(); }); return null;",
  );
  await drawn('globex.panel');
  assert.equal(await centre('[data-cadflow-tool="acme.measure"]', 'globex.panel'), null);
  console.log(`  picture: ${await app.windowShot('measure-off')}`);
} finally {
  if (block) await client.call(commandsRun, { id: 'acme.blocks.remove', args: block }).catch((error: unknown) => console.log(`  could not take the block out: ${String(error)}`));
  await app.quit();
}
