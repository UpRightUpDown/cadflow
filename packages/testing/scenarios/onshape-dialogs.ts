// A package adds to Onshape's dialogs and restyles them, on the scratch document. Acme supplier asks,
// as its code starts, for a Supplier row after Depth in Extrude's dialogs and colours their labels
// through cadflow's names. The person types into the row with real keys, and Onshape hears none of
// them; they change the end type and then Solid to Thin with real clicks, Onshape redraws the rows,
// and the row stays. Closing the dialog takes the row away; editing Extrude 1 again, by a
// double-click in the feature list, shows what was kept for it. A sketch and an Assembly's mate
// dialog stay open past the shape check and are not turned off. Turning Acme supplier off takes its
// stylesheet away. Then Globex panel breaks a dialog as Onshape changing it would, and cadflow takes
// Globex's row and stylesheet out and says so once, while the dialog works on. Every dialog is
// closed without its feature, so the document does not change.
import assert from 'node:assert/strict';
import { logsRead, tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOff } from '@cadflow/contracts/package';
import { join } from 'node:path';
import { findPage, type Page } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({ packages: ['acme.supplier', 'globex.panel'], files: { 'packages.json': '{ "on": ["acme.supplier", "globex.panel"] }\n' } });
const { client, document, assembly } = app;
const evaluate = (code: string, id = 'acme.supplier') => app.evaluate(id, code);
const drawn = () => app.drawn('acme.supplier');
// Answers what `test` finds, read in the page as each frame is drawn, or null once 5 seconds pass.
// A frame, not the DOM, is what to wait on: a list that opens moves without changing the DOM.
const until = (test: string, id = 'acme.supplier') =>
  evaluate(
    `
  const test = () => { ${test} };
  return await new Promise((done) => {
    const end = performance.now() + 5000;
    const look = (now) => {
      const found = test();
      if (found || now > end) done(found ?? null);
      else requestAnimationFrame(look);
    };
    look(performance.now());
  });`,
    id,
  );
// Where a leaf element with this text shows on top inside `within`, and not inside `not`, once it does.
const spot = (text: string, within: string, not: string) =>
  until(`
    for (const e of document.querySelectorAll(${JSON.stringify(`${within} *`)})) {
      if (e.childElementCount !== 0 || e.textContent.trim() !== ${JSON.stringify(text)} || e.closest(${JSON.stringify(not)})) continue;
      const box = e.getBoundingClientRect();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      if (box.width > 0 && e.contains(document.elementFromPoint(x, y))) return { x, y };
    }`) as Promise<{ x: number; y: number } | null>;
// The person's own presses: a click, or a double-click, at a point of the page.
async function press(tab: Page, at: { x: number; y: number } | null, what: string, clicks = 1): Promise<void> {
  assert.ok(at, `${what} was not on screen.`);
  await tab.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
  for (let count = 1; count <= clicks; count++) {
    for (const type of ['mousePressed', 'mouseReleased']) await tab.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: count });
  }
}
// Longer than the toolkit's shape check waits for a dialog to take its shape.
const pastTheCheck = 'await new Promise((done) => setTimeout(done, 4000)); return null;';
const rowShows = 'return document.querySelectorAll("#feature-dialog [data-cadflow-screen]").length;';
const styles = (id: string) => `return document.querySelectorAll('style[data-cadflow-style="${id}"]').length;`;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'toolkit: The self-test found everything', mark);
  const tab = await findPage(join(app.run, 'profile'), 'the Part Studio', (url) => url.startsWith(document));

  const begun = await logMark(client);
  // Acme supplier asked for its row and stylesheet as its code started (its page.js). The scenario
  // listens for each dialog, and for any key that reaches the page.
  const listen = () =>
    evaluate(`
    globalThis.heard = [];
    globalThis.keys = 0;
    cadflow.events.on('dialog.opened', (event) => globalThis.heard.push(event));
    document.addEventListener('keydown', () => globalThis.keys++);
    return null;`);
  await listen();

  // A new Extrude: the row shows after Depth, in Onshape's theme, and the labels take the colour.
  const opened = (await evaluate("return await cadflow.onshape.run('extrude');")) as { dialog: boolean };
  assert.equal(opened.dialog, true, 'Extrude opened no dialog.');
  assert.equal(await until(rowShows), 1, "Acme's row did not show in Extrude's dialog.");
  const heard = (await evaluate('return globalThis.heard;')) as { feature: string; featureId: string; isNew: boolean; parameters: string[] }[];
  assert.equal(heard.length, 1, `Heard ${heard.length} dialogs open, not one.`);
  assert.deepEqual([heard[0]!.feature, heard[0]!.isNew], ['extrude', true]);
  assert.ok(heard[0]!.parameters.includes('depth'), `Extrude's rows were not told: ${heard[0]!.parameters.join(', ')}`);
  const looks = (await evaluate(`
    const host = document.querySelector('#feature-dialog [data-cadflow-screen]');
    const label = document.querySelector('#feature-dialog [data-parameter-id="depth"] .os-param-label');
    return {
      after: host?.previousElementSibling?.getAttribute('data-parameter-id') ?? null,
      theme: host?.getAttribute('data-theme') ?? null,
      onshape: document.body.dataset.osTheme === 'dark' ? 'dark' : 'light',
      colour: label ? getComputedStyle(label).color : null,
    };`)) as { after: string | null; theme: string | null; onshape: string; colour: string | null };
  assert.equal(looks.after, 'depth', "Acme's row is not after Depth.");
  assert.equal(looks.theme, looks.onshape, "Acme's row is not in Onshape's theme.");
  assert.equal(looks.colour, 'rgb(217, 119, 6)', ":--label did not colour Extrude's labels.");
  await app.screenshot('row');

  // The person types into the row. The keys reach the row's box, not Onshape's shortcuts.
  const box = (await evaluate(`
    const r = document.querySelector('#feature-dialog [data-cadflow-screen]').getBoundingClientRect();
    return { x: r.right - 50, y: r.top + r.height / 2 };`)) as { x: number; y: number };
  await press(tab, box, "The row's box");
  for (const key of 'stock 6061') {
    const code = key === ' ' ? 'Space' : /\d/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`;
    const pressed = { key, code, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) };
    await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', ...pressed, text: key });
    await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...pressed });
  }
  await drawn();
  const featureId = heard[0]!.featureId;
  assert.equal(await evaluate(`return globalThis.kept.get(${JSON.stringify(featureId)}) ?? null;`), 'stock 6061', 'What the person typed did not reach the row.');
  const after = await evaluate('return [document.querySelector("#feature-dialog")?.getAttribute("feature-type") ?? null, globalThis.heard.length, globalThis.keys];');
  assert.deepEqual(after, ['extrude', 1, 0], 'A key typed in the row reached Onshape.');

  // The person picks Through all: Onshape redraws the rows, Depth goes, and the row stays.
  await press(tab, await spot('Blind', '#feature-dialog', '[data-cadflow-screen]'), 'Blind');
  // Onshape's list of end types opens where it likes in the page.
  await press(tab, await spot('Through all', 'body', '[data-cadflow-screen]'), 'Through all');
  await until(`return !document.querySelector('#feature-dialog [data-parameter-id="depth"].os-parameter-list-item');`);
  const redrawn = (await evaluate(`return {
    rows: document.querySelectorAll('#feature-dialog [data-cadflow-screen]').length,
    depth: !!document.querySelector('#feature-dialog [data-parameter-id="depth"].os-parameter-list-item'),
    heard: globalThis.heard.length,
  };`)) as { rows: number; depth: boolean; heard: number };
  assert.deepEqual(redrawn, { rows: 1, depth: false, heard: 1 }, 'The row did not stay in the open dialog when Onshape redrew it.');
  // Solid to Thin: Onshape makes the rows anew, and the row comes back among them.
  await press(tab, await spot('Thin', '#feature-dialog', '[data-cadflow-screen]'), 'Thin');
  const thin = await until(`return [...document.querySelectorAll('#feature-dialog .os-parameter-list-item')].some((row) => /thick/i.test(row.getAttribute('data-parameter-id')));`);
  assert.ok(thin, "Thin's rows did not show.");
  assert.equal(await until(rowShows), 1, 'The row did not come back when Onshape made the rows anew.');
  await app.screenshot('redrawn');

  // Closing the dialog takes the row with it.
  await evaluate('await cadflow.onshape.closeDialog(); return null;');
  assert.equal(await evaluate('return document.querySelectorAll("[data-cadflow-screen]").length;'), 0, 'The row outlived its dialog.');

  // Editing Extrude 1, by a double-click in the feature list as the person does: what is kept for
  // it, by its id, shows again the next time its dialog opens.
  await press(tab, await spot('Extrude 1', 'body', '#feature-dialog'), 'Extrude 1 in the feature list', 2);
  assert.equal(await until(rowShows), 1, "Acme's row did not show as Extrude 1 was edited.");
  const edited = (await evaluate('return globalThis.heard.at(-1);')) as { featureId: string; isNew: boolean };
  assert.equal(edited.isNew, false, 'Editing Extrude 1 was told as a new feature.');
  await evaluate(`globalThis.kept.set(${JSON.stringify(edited.featureId)}, 'Misumi'); return null;`);
  await evaluate('await cadflow.onshape.closeDialog(); return null;');
  await press(tab, await spot('Extrude 1', 'body', '#feature-dialog'), 'Extrude 1 in the feature list', 2);
  assert.equal(await until(rowShows), 1, "Acme's row did not show as Extrude 1 was edited again.");
  assert.deepEqual(await evaluate('return globalThis.shown.at(-1);'), { featureId: edited.featureId, value: 'Misumi' }, 'The row did not show what was kept for Extrude 1.');
  await app.screenshot('edited');
  await evaluate('await cadflow.onshape.closeDialog(); return null;');
  tab.close();

  // A sketch held open past the shape check is a dialog cadflow knows.
  await evaluate("return await cadflow.onshape.run('newSketch');");
  await evaluate(pastTheCheck);
  await evaluate('await cadflow.onshape.closeDialog(); return null;');

  // An Assembly's mate dialog is heard the same way.
  const opening = await logMark(client);
  await client.call(tabsOpen, { url: assembly });
  await logLine(client, 'toolkit: The self-test found everything', opening);
  await listen();
  await evaluate("return await cadflow.onshape.run('mate:FASTENED');");
  await evaluate(pastTheCheck);
  const mate = (await evaluate('return globalThis.heard;')) as { feature: string; parameters: string[] }[];
  assert.equal(mate[0]?.feature, 'mate', `The mate dialog was not heard: ${JSON.stringify(mate)}`);
  assert.ok(mate[0].parameters.includes('mateType'), `The mate dialog's rows were not told: ${mate[0].parameters.join(', ')}`);
  await evaluate('await cadflow.onshape.closeDialog(); return null;');
  const lost = await client.call(logsRead, { after: begun, grep: 'these are off: dialogShape' });
  assert.deepEqual(lost.lines, [], 'A dialog Onshape drew as usual was taken as one cadflow does not know.');

  // Turning Acme supplier off takes its stylesheet away: the tabs load again without it.
  assert.equal(await evaluate(styles('acme.supplier')), 1, "Acme's stylesheet is not in the page.");
  await evaluate("cadflow.screen.css(''); return null;");
  assert.equal(await evaluate(styles('acme.supplier')), 0, "Empty text did not take Acme's stylesheet away.");
  await evaluate("cadflow.screen.css(':--dialog(extrude) :--label { color: #d97706 !important; }'); return null;");
  let off = await logMark(client);
  await client.call(packagesTurnOff, { id: 'acme.supplier' });
  // Both tabs load again; the log does not say which tab is ready, so wait for both.
  for (let started = 0; started < 2; ) {
    const { lines, next } = await client.call(logsRead, { after: off, grep: 'toolkit: The self-test found everything', wait: true });
    started += lines.length;
    off = next;
  }
  assert.equal(await evaluate("return document.querySelectorAll('style[data-cadflow-style]').length;", 'globex.panel'), 0, "Acme's stylesheet outlived its package.");

  // Onshape changes its dialogs, as Globex panel makes it seem: each one opens without saying which
  // feature it is. cadflow takes Globex's row and stylesheet out and says so once; the dialog works on.
  await evaluate(
    `
    cadflow.screen.dialogRow({ feature: 'mate' }, () => 'Globex');
    cadflow.screen.css(':--dialog :--label { color: #d97706 !important; }');
    new MutationObserver(() => document.querySelector('#feature-dialog[feature-type]')?.removeAttribute('feature-type')).observe(document.documentElement, { childList: true, subtree: true });
    return null;`,
    'globex.panel',
  );
  assert.equal(await evaluate(styles('globex.panel'), 'globex.panel'), 1, "Globex's stylesheet is not in the page.");
  const changed = await logMark(client);
  await evaluate("return await cadflow.onshape.run('mate:FASTENED');", 'globex.panel');
  await logLine(client, "these are off: dialogShape", changed);
  const broken = await evaluate(
    `return [document.querySelectorAll('[data-cadflow-screen]').length, document.querySelectorAll('style[data-cadflow-style="globex.panel"]').length, !!document.querySelector('#feature-dialog')];`,
    'globex.panel',
  );
  assert.deepEqual(broken, [0, 0, true], "Globex's row or stylesheet stayed in a dialog cadflow does not know, or the dialog went.");
  await app.screenshot('broken');
  await evaluate('await cadflow.onshape.closeDialog(); return null;', 'globex.panel');
  assert.equal(await evaluate("return !!document.querySelector('#feature-dialog');", 'globex.panel'), false, 'The dialog did not close.');
  console.log('onshape-dialogs: passed');
} finally {
  await app.quit();
}
