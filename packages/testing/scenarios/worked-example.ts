// The whole tool in docs/api/guides/12_a-whole-tool.md, run as the guide gives it, so the guide
// cannot drift from what works. The run takes the guide's manifest and page code as a package, adds
// a block to its branch, and answers the pick as a person would: a click on the block's top face,
// sent as real input through DevTools. Then the face's edges are rounded, one undo takes the round
// back, and Esc during a pick ends it with nothing changed.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { commandsRun } from '@cadflow/contracts/shell';
import { examplesOf, readSources } from '../../../scripts/api-docs.ts';
import { tabAt } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { whileRunning } from '../src/running.ts';

const guide = examplesOf(readSources()).filter((example) => example.where.includes('12_a-whole-tool.md'));
const manifest = guide.find((example) => example.schema === 'manifest')?.code;
const page = guide.find((example) => example.lang === 'ts' && example.code.includes('cadflow.commands.handle('))?.code;
assert.ok(manifest && page, 'The guide has no manifest block or no page code.');
const { id, commands } = JSON.parse(manifest) as { id: string; commands: { id: string }[] };
const command = commands[0]!.id;

const app = await launchOnshape({
  files: {
    [`packages/${id}/manifest.json`]: manifest,
    [`packages/${id}/page.js`]: page,
    'packages.json': JSON.stringify({ on: [id] }),
  },
});
const { client, document } = app;
const evaluate = async (code: string) => {
  const { result, error } = await client.call(packagesEval, { id, code });
  if (error) throw new Error(`The code threw ${error.code}: ${error.message}`);
  return result;
};
const features = async () => (await evaluate('return await cadflow.partStudio.features();')) as { id: string; name: string; state: string }[];
// The slots go in the order page-dom.ts appends them: the view is the second child of cadflow's
// layer, and in it the point labels are the first, the pointer label the second, the prompt the seventh.
const slot = (n: number) => `[data-cadflow-screens] > :nth-child(2) > :nth-child(${n}) > [data-cadflow-screen]`;
// Waits until an element is on the page, shown and drawn, read in the package's world, which shares
// the page's DOM. A host is 0 by 0 until what it shows has drawn inside its closed shadow root,
// which only a ResizeObserver sees.
const shows = (selector: string) =>
  evaluate(
    `await new Promise((done) => { const sized = new ResizeObserver(() => look()); const look = () => { const e = document.querySelector(${JSON.stringify(selector)}); if (e) sized.observe(e); if (e && getComputedStyle(e).visibility === 'visible' && e.getBoundingClientRect().width > 0) { sized.disconnect(); watcher.disconnect(); done(); } }; const watcher = new MutationObserver(look); watcher.observe(document.documentElement, { childList: true, subtree: true, attributes: true }); look(); }); return null;`,
  );
const drawn = () => evaluate('await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); return null;');

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, `${id}: Started in a tab`, mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);

  // A block well away from what the branch starts with, so nothing stands over its top face.
  const top: [number, number, number] = [1000, 1000, 100];
  await evaluate(`await cadflow.partStudio.change([
    { sketch: { on: { plane: 'top' }, ref: 'outline', entities: [{ rectangle: 'r', from: [900, 900], to: [1100, 1100] }] } },
    { add: { type: 'extrude', name: 'Block to round', parameters: { entities: [{ sketchRegions: 'outline' }], depth: '100 mm' } } },
  ]); return null;`);
  // view.turnTo cannot tell when it is asked for the view already shown, so turn away first.
  await evaluate("await cadflow.view.turnTo('front'); await cadflow.view.turnTo('top'); await cadflow.view.fit(); return null;");

  // Where the top face's middle is on the page: where cadflow pins a label to it. A point label
  // stands centred above its point, with the bottom of its dot 4 pixels below the point.
  await evaluate(`globalThis.spot = cadflow.screen.show({ place: 'point', at: ${JSON.stringify(top)} }, 'here'); return null;`);
  await shows(slot(1));
  const at = (await evaluate(`const r = document.querySelector(${JSON.stringify(slot(1))}).getBoundingClientRect(); globalThis.spot.close(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.bottom - 4) };`)) as { x: number; y: number };

  const before = await features();
  const tab = await tabAt(join(app.run, 'profile'), document);
  try {
    // Step 1: the pick. Its prompt shows, the label by the pointer says what a click would pick,
    // and the click answers it.
    const rounding = client.call(commandsRun, { id: command });
    rounding.catch(() => {});
    await whileRunning(shows(slot(7)), rounding, 'its prompt showed');
    // The label by the pointer draws only once the pick knows the face under it and its filter
    // took it; a click before then is not a pick.
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    await whileRunning(shows(slot(2)), rounding, 'it labelled the face under the pointer');
    await drawn();
    await app.screenshot('picking');
    await tab.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', clickCount: 1 });
    await tab.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', clickCount: 1 });

    // Step 2: the round, as one step, with a feature that builds.
    const answer = (await rounding).result as { fillet: string; radius: string };
    console.log(`  ${JSON.stringify(answer)}`);
    const after = await features();
    const fillet = after.find((feature) => feature.id === answer.fillet);
    assert.equal(after.length, before.length + 1);
    assert.equal(fillet?.state, 'ok', `The round did not build: ${JSON.stringify(fillet)}`);
    await drawn();
    await app.screenshot('rounded');

    // The way back: one undo takes the whole round out.
    await evaluate('await cadflow.onshape.undo(); return null;');
    assert.deepEqual((await features()).map((feature) => feature.id), before.map((feature) => feature.id));

    // Esc during the pick ends the command and changes nothing.
    const cancelling = client.call(commandsRun, { id: command });
    cancelling.catch(() => {});
    await whileRunning(shows(slot(7)), cancelling, 'its prompt showed');
    for (const type of ['rawKeyDown', 'keyUp']) await tab.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    assert.deepEqual((await cancelling).result, { cancelled: true });
    assert.equal((await features()).length, before.length);
  } finally {
    tab.close();
  }
} finally {
  await app.quit();
}
