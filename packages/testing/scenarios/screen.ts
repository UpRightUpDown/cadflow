// The screen pieces a package uses, on the scratch document. Acme blocks adds a block; Acme measure
// shows its panel beside the document by the command its manifest's panel makes, closes it by the
// other one and by its close button, and shows it again; then it pins a label to the block's top face, shows a progress note
// and puts a section in Onshape's toolbar; Globex panel's component breaks, which turns off only
// Globex's interface. Then Acme measure starts a pick, and turning it off ends the pick and takes
// its toolbar section away. The run takes its block out again at the end. Outside control sends no
// keys or clicks, so what only the person can do, such as answering a pick, is left to them.
//
// The shell takes CADFLOW_THEME; Onshape's page and the package pieces on it take the theme the
// signed-in account chose in Onshape.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOff } from '@cadflow/contracts/package';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { commandsList, commandsRun } from '@cadflow/contracts/shell';
import { openedPage, pressHidden } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { whileRunning } from '../src/running.ts';


const app = await launchOnshape({
  packages: ['acme.blocks', 'acme.measure', 'globex.panel'],
  files: {
    'packages.json': '{ "on": ["acme.blocks", "acme.measure", "globex.panel"] }\n',
  },
});
const { document } = app;
const { client } = app;
const run = async (id: string) => (await client.call(commandsRun, { id })).result;
// Which of a panel's two commands can run now, so which way it is: shut or open.
const panelIs = async (id: string) => {
  const { commands } = await client.call(commandsList, {});
  const can = (command: string) => commands.find((c) => c.id === command)?.available;
  return can(`${id}.close`) ? 'open' : can(`${id}.show`) ? 'shut' : 'neither';
};
const evaluate = async (id: string, code: string) => {
  const { result, error } = await client.call(packagesEval, { id, code });
  if (error) throw new Error(`The code threw ${error.code}: ${error.message}`);
  return result;
};
// The centre of one of cadflow's elements on the page, read in a package's world, which shares the page's DOM.
const centre = async (selector: string, id = 'acme.measure') =>
  (await evaluate(id, `const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;`)) as { x: number; y: number } | null;
// Two frames of the page, so what a package just drew is on screen for a picture.
const drawn = (id = 'acme.measure') => evaluate(id, 'await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); return null;');
// A package's interface in a slot. The slots go in the order page-dom.ts appends them: the view is
// the second child of cadflow's layer, and in it the prompt is the seventh, the message the eighth.
const promptSlot = '[data-cadflow-screens] > :nth-child(2) > :nth-child(7) > [data-cadflow-screen]';
const messageSlot = '[data-cadflow-screens] > :nth-child(2) > :nth-child(8) > [data-cadflow-screen]';
// Waits until an element is on the page, read in a package's world.
const appears = (selector: string, id = 'acme.measure') =>
  evaluate(
    id,
    `await new Promise((done) => { const look = () => { if (document.querySelector(${JSON.stringify(selector)})) { watcher.disconnect(); done(); } }; const watcher = new MutationObserver(look); watcher.observe(document.documentElement, { childList: true, subtree: true }); look(); }); return null;`,
  );
let block: { block: string; sketch: string } | null = null;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.measure: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  block = (await run('acme.blocks.add')) as { block: string; sketch: string };
  await evaluate('acme.measure', "await cadflow.view.turnTo('front'); await cadflow.view.turnTo('isometric'); await cadflow.view.fit(); return null;");

  // The panel beside the document, and the document making room for it, shown and closed by its
  // commands; closing by command runs the package's onClose as the close button does.
  assert.equal(await panelIs('acme.measure.panel'), 'shut');
  await run('acme.measure.panel.show');
  await appears('[data-cadflow-screen]');
  assert.equal(await panelIs('acme.measure.panel'), 'open');
  await drawn();
  await app.windowShot('panel');
  const closing = await logMark(client);
  await run('acme.measure.panel.close');
  await logLine(client, 'The measure panel closed.', closing);
  assert.equal(await panelIs('acme.measure.panel'), 'shut');
  await drawn();
  await app.windowShot('panel-closed');
  await run('acme.measure.panel.show');
  await drawn();
  // Its close button goes the same way, pressed as a person's mouse does: what its onClose throws
  // is logged, and the panel still goes.
  await evaluate('acme.measure', "globalThis.failClose = 'Closing failed on purpose.'; return null;");
  const pressing = await logMark(client);
  const tab = await openedPage(join(app.run, 'profile'), document.split('/w/')[0]!);
  try {
    await pressHidden(tab, 'button[aria-label="Close Measure"]');
  } finally {
    tab.close();
  }
  await logLine(client, 'Measure closed, but what Acme measure runs as it closes failed: Closing failed on purpose.', pressing);
  assert.equal(await panelIs('acme.measure.panel'), 'shut');
  await evaluate('acme.measure', 'globalThis.failClose = null; return null;');
  await run('acme.measure.panel.show');
  await drawn();

  // A label pinned to the middle of the block's top face.
  await evaluate('acme.measure', "globalThis.pinned = cadflow.screen.show({ place: 'point', at: [20, 10, 25] }, 'Top face'); return null;");
  await drawn();
  await app.windowShot('label');
  await evaluate('acme.measure', 'globalThis.pinned.close(); return null;');

  // A progress note, which runs to the end: its Cancel needs the person's click.
  const surveying = client.call(commandsRun, { id: 'acme.measure.survey' });
  await whileRunning(appears(messageSlot), surveying, 'its progress note showed');
  await drawn();
  await app.screenshot('progress');
  const surveyed = (await surveying).result as { surveyed: number; cancelled: boolean };
  assert.equal(surveyed.cancelled, false);
  console.log(`  the note ran to the end over ${surveyed.surveyed} features`);

  // Acme's section in Onshape's toolbar.
  assert.ok(await centre('[data-cadflow-tool="acme.measure"] .tool'), "Acme's toolbar section was not found.");

  // Globex's component throws: its interface goes, Acme's stays, and Globex's commands still run.
  await run('globex.panel.watch.show');
  await drawn('globex.panel');
  await app.screenshot('globex');
  const broke = await logMark(client);
  await run('globex.panel.break');
  console.log(`  ${await logLine(client, 'Its interface was turned off', broke)}`);
  assert.deepEqual(await run('globex.panel.ping'), { running: true });
  assert.equal(await panelIs('acme.measure.panel'), 'open');
  await drawn();
  await app.windowShot('globex-broken');

  // A pick shows its prompt at the top of the view and holds input until the person answers it.
  const held = await logMark(client);
  const picking = client.call(commandsRun, { id: 'acme.measure.pick' });
  picking.catch(() => {});
  await whileRunning(appears(promptSlot), picking, 'its prompt showed');
  await whileRunning(logLine(client, 'took the keyboard and pointer', held), picking, 'it took the keyboard and pointer');
  await drawn();
  await app.screenshot('picking');

  // Turning Acme measure off ends the pick and takes its toolbar section away.
  const off = await logMark(client);
  await client.call(packagesTurnOff, { id: 'acme.measure' });
  await assert.rejects(picking, /turned off/);
  await logLine(client, 'globex.panel: Started in a tab', off);
  await logLine(client, 'toolkit: The self-test found everything', off);
  // Globex's own toolbar entry shows the toolbar is drawn again; Acme's is not in it.
  await appears('[data-cadflow-tool="globex.panel"]', 'globex.panel');
  await drawn('globex.panel');
  assert.equal(await centre('[data-cadflow-tool="acme.measure"]', 'globex.panel'), null);
  await app.windowShot('measure-off');
} finally {
  if (block) await client.call(commandsRun, { id: 'acme.blocks.remove', args: block }).catch((error: unknown) => console.log(`  could not take the block out: ${String(error)}`));
  await app.quit();
}
