// A package adds to Onshape's dialogs and restyles them, on the scratch document. Acme supplier asks,
// as its code starts, for a Supplier row after Depth in Extrude's dialogs and colors their labels
// through cadflow's names. The person types into the row with real keys, and Onshape hears none of
// them; they change the end type and then Solid to Thin with real clicks, Onshape redraws the rows,
// and the row stays. Closing the dialog takes the row away; editing Extrude 1 again, by a
// double-click in the feature list, shows what was kept for it. A sketch and an Assembly's mate
// dialog pass the shape check and are told, and nothing is turned off. Turning Acme supplier off takes its
// stylesheet away. Then Globex panel breaks a dialog as Onshape changing it would, and cadflow takes
// Globex's row and stylesheet out and says so once, while the dialog works on. Every dialog is
// closed without its feature, so the document does not change.
import assert from 'node:assert/strict';
import { logsRead, tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOff } from '@cadflow/contracts/package';
import { join } from 'node:path';
import { findPage } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { move, press, typeText } from '../src/input.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { poll } from '../src/poll.ts';

const app = await launchOnshape({ packages: ['acme.supplier', 'globex.panel'], files: { 'packages.json': '{ "on": ["acme.supplier", "globex.panel"] }\n' } });
const { client, document, assembly } = app;
const evaluate = (code: string, id = 'acme.supplier') => app.evaluate(id, code);
const drawn = () => app.drawn('acme.supplier');
// Answers what `test`, run in the page, finds, once it finds something within 5 seconds.
const until = (what: string, test: string, id = 'acme.supplier') => poll(what, () => evaluate(test, id), 5000);
// Where a leaf element with this text shows on top inside `within`, and not inside `not`, once it does.
const spot = (text: string, within: string, not: string) =>
  until(
    `${text} on screen`,
    `
    for (const e of document.querySelectorAll(${JSON.stringify(`${within} *`)})) {
      if (e.childElementCount !== 0 || e.textContent.trim() !== ${JSON.stringify(text)} || e.closest(${JSON.stringify(not)})) continue;
      const box = e.getBoundingClientRect();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      if (box.width > 0 && e.contains(document.elementFromPoint(x, y))) return { x, y };
    }
    return null;`,
  ) as Promise<{ x: number; y: number }>;
// The dialogs heard since `listen`, once there are more than `before`. A dialog is told only once it
// has the shape the check looks for.
const heardAfter = (what: string, before: number) =>
  until(what, `return globalThis.heard.length > ${before} ? globalThis.heard : null;`) as Promise<{ feature: string; parameters: string[] }[]>;
const rowShows = 'return document.querySelectorAll("#feature-dialog [data-cadflow-screen]").length;';
const styles = (id: string) => `return document.querySelectorAll('style[data-cadflow-style="${id}"]').length;`;

try {
  await client.call(tabsOpen, { url: document });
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

  // A new Extrude: the row shows after Depth, in Onshape's theme, and the labels take the color.
  const opened = (await evaluate("return await cadflow.onshape.run('extrude');")) as { dialog: boolean };
  assert.equal(opened.dialog, true, 'Extrude opened no dialog.');
  assert.equal(await until("Acme's row in Extrude's dialog", rowShows), 1, "Acme's row showed more than once in Extrude's dialog.");
  const heard = (await evaluate('return globalThis.heard;')) as { feature: string; featureId: string; isNew: boolean; parameters: string[] }[];
  assert.equal(heard.length, 1, `Heard ${heard.length} dialogs open, not one.`);
  assert.deepEqual([heard[0]!.feature, heard[0]!.isNew], ['extrude', true]);
  assert.ok(heard[0]!.parameters.includes('depth'), `Extrude's rows were not told: ${heard[0]!.parameters.join(', ')}`);
  // A label by the pointer lays out cadflow's layer while the dialog is open, and the toolkit puts
  // it in Onshape's page. Then something of the layer's, over the whole window, stays under the
  // dialog and over the model. It stays until the end type's list has been used through it.
  const dialogBox = (await evaluate(`
    globalThis.label = cadflow.screen.show({ place: 'pointer' }, 'Acme label under the dialog');
    const r = document.querySelector('#feature-dialog').getBoundingClientRect();
    return { x: r.right - 40, y: r.top + 150 };`)) as { x: number; y: number };
  // The pointer near the dialog's edge: the label below and right of it is half under the dialog.
  await move(tab, dialogBox);
  await until("cadflow's layer in Onshape's page", "return document.body.contains(document.querySelector('[data-cadflow-screens]')) || null;");
  await drawn();
  const theme = (await evaluate("return document.body.dataset.osTheme === 'dark' ? 'dark' : 'light';")) as 'light' | 'dark';
  await app.screenshot(`under-dialog-${theme}`);
  const other = theme === 'dark' ? 'light' : 'dark';
  await evaluate(`document.body.dataset.osTheme = '${other}'; return null;`);
  await drawn();
  await app.screenshot(`under-dialog-${other}`);
  await evaluate(`document.body.dataset.osTheme = '${theme}'; return null;`);
  await drawn();
  const looks = (await evaluate(`
    globalThis.label.close();
    const dialog = document.querySelector('#feature-dialog');
    const host = dialog.querySelector('[data-cadflow-screen]');
    const cover = document.createElement('div');
    Object.assign(cover.style, { position: 'fixed', inset: '0', pointerEvents: 'auto' });
    document.querySelector('[data-cadflow-screens]').append(cover);
    globalThis.cover = cover;
    const box = dialog.getBoundingClientRect();
    const inDialog = dialog.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
    const view = document.querySelector('canvas#canvas').getBoundingClientRect();
    const overModel = document.elementFromPoint(view.left + view.width / 2, view.top + view.height / 2) === cover;
    const row = host.getBoundingClientRect();
    const depthLabel = dialog.querySelector('[data-parameter-id="depth"] .os-param-label');
    return {
      after: host.previousElementSibling?.getAttribute('data-parameter-id') ?? null,
      row: getComputedStyle(host).display === 'block' && row.width > 0 && row.left >= box.left && row.right <= box.right,
      inDialog,
      overModel,
      theme: host.getAttribute('data-theme'),
      onshape: document.body.dataset.osTheme === 'dark' ? 'dark' : 'light',
      color: depthLabel ? getComputedStyle(depthLabel).color : null,
    };`)) as { after: string | null; row: boolean; inDialog: boolean; overModel: boolean; theme: string | null; onshape: string; color: string | null };
  assert.equal(looks.after, 'depth', "Acme's row is not after Depth.");
  assert.ok(looks.row, "Acme's row is not a block across the dialog.");
  assert.ok(looks.inDialog, "cadflow's layer covers the dialog.");
  assert.ok(looks.overModel, "cadflow's layer is under the model.");
  assert.equal(looks.theme, looks.onshape, "Acme's row is not in Onshape's theme.");
  assert.equal(looks.color, 'rgb(217, 119, 6)', ":--label did not color Extrude's labels.");
  saw("Acme's row shows once across Extrude's dialog after Depth, in Onshape's theme, and colors its labels; cadflow's layer is under the dialog and over the model");
  await app.screenshot('row');

  // The person types into the row. The keys reach the row's box, not Onshape's shortcuts.
  const box = (await evaluate(`
    const r = document.querySelector('#feature-dialog [data-cadflow-screen]').getBoundingClientRect();
    return { x: r.right - 50, y: r.top + r.height / 2 };`)) as { x: number; y: number };
  await press(tab, box);
  await typeText(tab, 'stock 6061');
  await drawn();
  const featureId = heard[0]!.featureId;
  assert.equal(await evaluate(`return globalThis.kept.get(${JSON.stringify(featureId)}) ?? null;`), 'stock 6061', 'What the person typed did not reach the row.');
  const after = await evaluate('return [document.querySelector("#feature-dialog")?.getAttribute("feature-type") ?? null, globalThis.heard.length, globalThis.keys];');
  assert.deepEqual(after, ['extrude', 1, 0], 'A key typed in the row reached Onshape.');
  saw('keys typed in the row reached the row and none reached Onshape');

  // The person picks Through all: Onshape redraws the rows, Depth goes, and the row stays.
  await press(tab, await spot('Blind', '#feature-dialog', '[data-cadflow-screen]'));
  // Onshape's list of end types opens where it likes in the page, over cadflow's layer.
  await press(tab, await spot('Through all', 'body', '[data-cadflow-screen]'));
  await evaluate('globalThis.cover.remove(); return null;');
  await until('Depth to go from the dialog', `return !document.querySelector('#feature-dialog [data-parameter-id="depth"].os-parameter-list-item');`);
  const redrawn = (await evaluate(`return {
    rows: document.querySelectorAll('#feature-dialog [data-cadflow-screen]').length,
    depth: !!document.querySelector('#feature-dialog [data-parameter-id="depth"].os-parameter-list-item'),
    heard: globalThis.heard.length,
  };`)) as { rows: number; depth: boolean; heard: number };
  assert.deepEqual(redrawn, { rows: 1, depth: false, heard: 1 }, 'The row did not stay in the open dialog when Onshape redrew it.');
  saw("the end type's list showed and took the click over cadflow's layer; clicking Through all redrew the rows without Depth, and the row stayed");
  // Solid to Thin: Onshape makes the rows anew, and the row comes back among them.
  await press(tab, await spot('Thin', '#feature-dialog', '[data-cadflow-screen]'));
  await until("Thin's rows", `return [...document.querySelectorAll('#feature-dialog .os-parameter-list-item')].some((row) => /thick/i.test(row.getAttribute('data-parameter-id')));`);
  assert.equal(await until('the row to come back when Onshape made the rows anew', rowShows), 1, 'The row came back more than once.');
  saw("clicking Thin made the rows anew, and the row came back once");
  await app.screenshot('redrawn');

  // Closing the dialog takes the row with it.
  await evaluate('await cadflow.onshape.closeDialog(); return null;');
  assert.equal(await evaluate('return document.querySelectorAll("[data-cadflow-screen]").length;'), 0, 'The row outlived its dialog.');

  // Editing Extrude 1, by a double-click in the feature list as the person does: what is kept for
  // it, by its id, shows again the next time its dialog opens.
  await press(tab, await spot('Extrude 1', 'body', '#feature-dialog'), { clicks: 2 });
  assert.equal(await until("Acme's row as Extrude 1 was edited", rowShows), 1, "Acme's row showed more than once as Extrude 1 was edited.");
  const edited = (await evaluate('return globalThis.heard.at(-1);')) as { featureId: string; isNew: boolean };
  assert.equal(edited.isNew, false, 'Editing Extrude 1 was told as a new feature.');
  await evaluate(`globalThis.kept.set(${JSON.stringify(edited.featureId)}, 'Misumi'); return null;`);
  await evaluate('await cadflow.onshape.closeDialog(); return null;');
  await press(tab, await spot('Extrude 1', 'body', '#feature-dialog'), { clicks: 2 });
  assert.equal(await until("Acme's row as Extrude 1 was edited again", rowShows), 1, "Acme's row showed more than once as Extrude 1 was edited again.");
  assert.deepEqual(await evaluate('return globalThis.shown.at(-1);'), { featureId: edited.featureId, value: 'Misumi' }, 'The row did not show what was kept for Extrude 1.');
  saw('double-clicking Extrude 1 in the feature list showed the row with what was kept for it');
  await app.screenshot('edited');
  await evaluate('await cadflow.onshape.closeDialog(); return null;');
  tab.close();

  // A sketch's dialog has the shape the check looks for, so cadflow tells it.
  const sketching = ((await evaluate('return globalThis.heard.length;')) as number);
  await evaluate("return await cadflow.onshape.run('newSketch');");
  saw(`a sketch's dialog was told: ${(await heardAfter("the sketch's dialog", sketching)).at(-1)!.feature}`);
  await evaluate('await cadflow.onshape.closeDialog(); return null;');

  // An Assembly's mate dialog is heard the same way.
  await client.call(tabsOpen, { url: assembly });
  await listen();
  await evaluate("return await cadflow.onshape.run('mate:FASTENED');");
  const mate = await heardAfter('the mate dialog', 0);
  assert.equal(mate[0]?.feature, 'mate', `The mate dialog was not heard: ${JSON.stringify(mate)}`);
  assert.ok(mate[0].parameters.includes('mateType'), `The mate dialog's rows were not told: ${mate[0].parameters.join(', ')}`);
  await evaluate('await cadflow.onshape.closeDialog(); return null;');
  const lost = await client.call(logsRead, { after: begun, grep: 'these are off: dialogShape' });
  assert.deepEqual(lost.lines, [], 'A dialog Onshape drew as usual was taken as one cadflow does not know.');

  // Turning Acme supplier off stops its code in place and takes its stylesheet away.
  assert.equal(await evaluate(styles('acme.supplier')), 1, "Acme's stylesheet is not in the page.");
  await evaluate("cadflow.screen.css(''); return null;");
  assert.equal(await evaluate(styles('acme.supplier')), 0, "Empty text did not take Acme's stylesheet away.");
  await evaluate("cadflow.screen.css(':--dialog(extrude) :--label { color: #d97706 !important; }'); return null;");
  await client.call(packagesTurnOff, { id: 'acme.supplier' });
  assert.equal(await evaluate("return document.querySelectorAll('style[data-cadflow-style]').length;", 'globex.panel'), 0, "Acme's stylesheet outlived its package.");
  saw("turning Acme supplier off took its stylesheet away");

  // Onshape changes its dialogs, as Globex panel makes it seem: the open dialog, with Globex's row in
  // it, stops saying which feature it is. cadflow takes Globex's row and stylesheet out and says so
  // once; the dialog works on.
  await evaluate(
    `
    cadflow.screen.dialogRow({ feature: 'mate' }, () => 'Globex');
    cadflow.screen.css(':--dialog :--label { color: #d97706 !important; }');
    return null;`,
    'globex.panel',
  );
  assert.equal(await evaluate(styles('globex.panel'), 'globex.panel'), 1, "Globex's stylesheet is not in the page.");
  await evaluate("return await cadflow.onshape.run('mate:FASTENED');", 'globex.panel');
  assert.equal(await until("Globex's row in the mate dialog", rowShows, 'globex.panel'), 1, "Globex's row showed more than once in the mate dialog.");
  const changed = await logMark(client);
  await evaluate(
    `
    const strip = () => document.querySelector('#feature-dialog[feature-type]')?.removeAttribute('feature-type');
    new MutationObserver(strip).observe(document.documentElement, { childList: true, subtree: true });
    strip();
    document.querySelector('#feature-dialog').append(document.createElement('div'));
    return null;`,
    'globex.panel',
  );
  await logLine(client, "these are off: dialogShape", changed);
  const broken = await evaluate(
    `return [document.querySelectorAll('[data-cadflow-screen]').length, document.querySelectorAll('style[data-cadflow-style="globex.panel"]').length, !!document.querySelector('#feature-dialog')];`,
    'globex.panel',
  );
  assert.deepEqual(broken, [0, 0, true], "Globex's row or stylesheet stayed in a dialog cadflow does not know, or the dialog went.");
  saw("a dialog cadflow does not know lost Globex's row and stylesheet and stayed open");
  await app.screenshot('broken');
  await evaluate('await cadflow.onshape.closeDialog(); return null;', 'globex.panel');
  assert.equal(await evaluate("return !!document.querySelector('#feature-dialog');", 'globex.panel'), false, 'The dialog did not close.');
  console.log('onshape-dialogs: passed');
} finally {
  await app.quit();
}
