// A package adds to one of Onshape's dialogs and restyles it, on the scratch document. Acme measure
// hears dialog.opened as Onshape's Extrude dialog opens, puts a row of its own after Depth, and
// colours the dialog's labels with screen.css. Onshape redraws the rows when the end type changes
// and the row stays; the dialog closes and the row goes with it. An Assembly's mate dialog is heard
// the same way. Turning Acme measure off takes its stylesheet away. Every dialog is closed without
// its feature, so the document does not change.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOff } from '@cadflow/contracts/package';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({ packages: ['acme.measure', 'globex.panel'], files: { 'packages.json': '{ "on": ["acme.measure", "globex.panel"] }\n' } });
const { client, document, assembly } = app;
const evaluate = async (code: string, id = 'acme.measure') => (await client.call(packagesEval, { id, code })).result;
const drawn = () => evaluate('await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); return null;');

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'toolkit: The self-test found everything', mark);

  // The package's own code, which runs in each tab: a row after Depth in every Extrude dialog, and a stylesheet.
  const listen = () => evaluate(`
    globalThis.heard = [];
    cadflow.events.on('dialog.opened', (event) => {
      globalThis.heard.push(event);
      if (event.feature !== 'extrude') return;
      // After Depth, or after the last row when Onshape has filled in a value that took Depth away first.
      const rows = document.querySelectorAll('#feature-dialog .os-parameter-list-item[data-parameter-id]');
      const depth = document.querySelector('#feature-dialog [data-parameter-id="depth"].os-parameter-list-item') ?? rows[rows.length - 1];
      const row = document.createElement('div');
      row.dataset.acme = 'supplier';
      row.textContent = 'Supplier: Misumi';
      row.style.cssText = 'padding: 4px 8px;';
      depth?.after(row);
    });
    cadflow.screen.css('#feature-dialog .os-param-label { color: #d97706 !important; }');
    return null;`);
  await listen();

  const opened = (await evaluate("return await cadflow.onshape.run('extrude');")) as { dialog: boolean };
  assert.equal(opened.dialog, true, 'Extrude opened no dialog.');
  await drawn();
  const heard = (await evaluate('return globalThis.heard;')) as { feature: string; featureId: string; isNew: boolean; parameters: string[] }[];
  assert.equal(heard.length, 1, `Heard ${heard.length} dialogs open, not one.`);
  assert.equal(heard[0]!.feature, 'extrude');
  assert.equal(heard[0]!.isNew, true);
  assert.match(heard[0]!.featureId, /^F/);
  assert.ok(heard[0]!.parameters.includes('depth'), `Extrude's rows were not told: ${heard[0]!.parameters.join(', ')}`);
  const looks = (await evaluate(`
    const row = document.querySelector('#feature-dialog [data-acme="supplier"]');
    const label = document.querySelector('#feature-dialog [data-parameter-id="depth"] .os-param-label');
    return { after: row?.previousElementSibling?.getAttribute('data-parameter-id') ?? null, colour: label ? getComputedStyle(label).color : null };`)) as { after: string | null; colour: string | null };
  assert.equal(looks.after, 'depth', "Acme's row is not after Depth.");
  assert.equal(looks.colour, 'rgb(217, 119, 6)', "Acme's stylesheet did not colour the labels.");
  await app.screenshot('dialog');

  // Onshape redraws the rows when the end type changes: Depth goes, and the row stays. Whether the
  // row went in before the value did depends on which comes first; either way it stays in the
  // redrawn dialog. Research with real input saw a row after Depth stay as Depth went.
  await evaluate('await cadflow.onshape.closeDialog(); return null;');
  await evaluate("return await cadflow.onshape.run('extrude', { endBound: 'Through all' });");
  await drawn();
  const redrawn = (await evaluate(`return {
    rows: document.querySelectorAll('#feature-dialog [data-acme="supplier"]').length,
    depth: !!document.querySelector('#feature-dialog [data-parameter-id="depth"].os-parameter-list-item'),
  };`)) as { rows: number; depth: boolean };
  assert.deepEqual(redrawn, { rows: 1, depth: false }, 'The row did not stay when Onshape redrew the dialog.');
  await app.screenshot('redrawn');

  // Closing the dialog takes the row with it.
  await evaluate('await cadflow.onshape.closeDialog(); return null;');
  assert.equal(await evaluate("return document.querySelectorAll('[data-acme=\"supplier\"]').length;"), 0, 'The row outlived its dialog.');
  assert.equal(await evaluate('return globalThis.heard.length;'), 2, 'The second Extrude dialog was not heard.');

  // An Assembly's mate dialog is heard the same way.
  const opening = await logMark(client);
  await client.call(tabsOpen, { url: assembly });
  await logLine(client, 'toolkit: The self-test found everything', opening);
  await listen();
  await evaluate("return await cadflow.onshape.run('mate:FASTENED');");
  await drawn();
  const mate = (await evaluate('return globalThis.heard;')) as { feature: string; isNew: boolean; parameters: string[] }[];
  assert.equal(mate[0]?.feature, 'mate', `The mate dialog was not heard: ${JSON.stringify(mate)}`);
  assert.ok(mate[0].parameters.includes('mateType'), `The mate dialog's rows were not told: ${mate[0].parameters.join(', ')}`);
  await evaluate('await cadflow.onshape.closeDialog(); return null;');

  // Empty text takes the stylesheet away; turning the package off does too, and the tab loads again without it.
  const style = "return document.querySelectorAll('style[data-cadflow-style=\"acme.measure\"]').length;";
  assert.equal(await evaluate(style), 1, "Acme's stylesheet is not in the page.");
  await evaluate("cadflow.screen.css(''); return null;");
  assert.equal(await evaluate(style), 0, "Empty text did not take Acme's stylesheet away.");
  await evaluate("cadflow.screen.css('#feature-dialog .os-param-label { color: #d97706 !important; }'); return null;");
  const off = await logMark(client);
  await client.call(packagesTurnOff, { id: 'acme.measure' });
  await logLine(client, 'globex.panel: Started in a tab', off);
  assert.equal(await evaluate("return document.querySelectorAll('style[data-cadflow-style]').length;", 'globex.panel'), 0, "Acme's stylesheet outlived its package.");
  console.log('onshape-dialogs: passed');
} finally {
  await app.quit();
}
