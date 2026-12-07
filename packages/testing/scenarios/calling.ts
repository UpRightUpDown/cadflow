// Packages calling each other on the scratch document. Initech report requires Acme views: turning
// it on turns Acme on first, it calls Acme's function and cadflow's own toolkit the same way, and it
// changes Acme's turn through Acme's own before-event. Globex watch lists Acme as optional and gets
// a typed error while Acme is off. A package whose required package is missing is refused, and one
// whose required package is off waits. Outside control calls Acme's function only once the person
// allows it, and packages.docs makes Acme's reference and types.
// Set CADFLOW_THEME to light or dark for the pictures.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall, packagesAllowOutside, packagesDocs, packagesList, packagesTurnOff, packagesTurnOn } from '@cadflow/contracts/package';
import { commandsRun, settingsSet, shellShow } from '@cadflow/contracts/shell';
import { launchApp, onshapeScratch } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const { profile, document } = onshapeScratch();
const theme = process.env.CADFLOW_THEME === 'light' ? 'light' : 'dark';

const app = await launchApp({
  profileFrom: profile,
  packages: ['acme.views', 'globex.watch', 'initech.report'],
  files: {
    // The first tab opens a page outside Onshape: the run touches the scratch document only.
    'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n',
    'packages.json': '{ "on": ["globex.watch"] }\n',
    // A made-up package that requires one that is not there.
    'packages/initech.lost/manifest.json': JSON.stringify({ id: 'initech.lost', name: 'Initech lost', version: '1.0.0', developer: 'Initech', needs: [{ id: 'initech.missing' }] }),
  },
  env: { ...process.env, CADFLOW_THEME: theme },
});
const { client } = app;
const shot = async (name: string) => console.log(`  picture: ${await app.windowShot(`${name}-${theme}`)}`);
const run = async (id: string, args?: Record<string, string>) => (await client.call(commandsRun, { id, ...(args ? { args } : {}) })).result;
const info = async (id: string) => (await client.call(packagesList, {})).packages.find((p) => p.id === id)!;
const refused = async (call: Promise<unknown>) => {
  try {
    await call;
  } catch (error) {
    return error as { code: string; message: string };
  }
  throw new Error('It was not refused.');
};

try {
  let mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'globex.watch: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);

  // Acme views is off: Globex's call to it fails with a typed error, and Globex says so.
  assert.deepEqual(await run('globex.watch.ask'), { code: 'package-off' });
  console.log('  Globex asked Acme views while it was off: package-off');

  // A package whose required package is missing cannot be turned on, and the message names it.
  const lost = await refused(client.call(packagesTurnOn, { id: 'initech.lost' }));
  assert.equal(lost.code, 'needs');
  assert.match(lost.message, /initech\.missing/);
  console.log(`  refused: ${lost.message}`);

  // Turning on Initech report turns on Acme views first. Globex, which lists Acme as optional,
  // starts again so its code sees Acme.
  mark = await logMark(client);
  await client.call(packagesTurnOn, { id: 'initech.report' });
  const order = (await client.call(packagesList, {})).packages.filter((p) => p.on).map((p) => p.id);
  assert.deepEqual(order, ['globex.watch', 'acme.views', 'initech.report']);
  await logLine(client, 'initech.report: Started in a tab', mark);
  await logLine(client, 'globex.watch: Started in a tab', mark);
  console.log(`  turned on Initech report; on now: ${order.join(', ')}`);
  assert.deepEqual(await run('globex.watch.ask'), { view: 'isometric' });
  console.log('  Globex asked Acme views for its view: isometric');

  // Initech calls Acme's function and cadflow's document.info the same way, and gets typed answers.
  mark = await logMark(client);
  const report = (await run('initech.report.features')) as { part: string; features: number; failing: number; document: string };
  assert.equal(typeof report.features, 'number');
  assert.equal(typeof report.part, 'string');
  assert.ok(document.includes(report.document));
  console.log(`  initech.report.features: ${JSON.stringify(report)}`);
  console.log(`  logged: ${await logLine(client, 'acme.views: initech.report asked for the count', mark)}`);
  await shot('initech-report');

  // Acme's own before-event goes through the same chain and filters as cadflow's. Onshape opens a
  // document at the view it was left at, and view.turnTo cannot tell when it is asked for that same
  // view first, so the run first turns to two views, either of which may be it.
  for (const view of ['front', 'isometric']) await run('acme.views.turn', { view }).catch(() => {});
  await client.call(settingsSet, { id: 'initech.report.noRight', value: true });
  mark = await logMark(client);
  assert.deepEqual(await run('acme.views.turn', { view: 'right' }), { view: 'top' });
  console.log(`  logged: ${await logLine(client, 'initech.report: Turned Acme to the top instead of the right', mark)}`);
  console.log(`  logged: ${await logLine(client, 'initech.report: Acme turned to top', mark)}`);
  console.log(`  picture: ${await app.screenshot(`turned-top-by-initech-${theme}`)}`);
  // Its filter fits only a turn to the right.
  assert.deepEqual(await run('acme.views.turn', { view: 'front' }), { view: 'front' });
  console.log('  Acme was asked for right and turned to top; asked for front, it turned to front');

  // Outside control can call Acme's function only once the person allows it. A program cannot
  // allow itself.
  assert.equal((await refused(client.call(functionsCall, { id: 'acme.views.count' }))).code, 'not-allowed');
  assert.equal((await refused(client.call(packagesAllowOutside, { id: 'acme.views', allowed: true }))).code, 'not-allowed');
  console.log('  outside control was refused, and could not allow itself');
  await client.call(shellShow, { screen: 'packages' });
  await shot('packages-outside-off');
  // The person allows it, here by editing packages.json, as the Packages screen's switch does.
  const file = join(app.userFolder, 'packages.json');
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, text.replace(/\}\s*$/, ',\n  "outside": ["acme.views"]\n}\n'));
  for (let tries = 0; !(await info('acme.views')).outside; tries++) {
    if (tries > 50) throw new Error('packages.json was not read again.');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await shot('packages-outside-on');
  await client.call(shellShow, { screen: null });
  const counted = await client.call(functionsCall, { id: 'acme.views.count' });
  assert.equal(typeof (counted.result as { features: number }).features, 'number');
  console.log(`  functions.call acme.views.count: ${JSON.stringify(counted)}`);
  const wrong = await refused(client.call(functionsCall, { id: 'acme.views.view', args: { view: 'top' } }));
  assert.equal(wrong.code, 'invalid-args');
  console.log(`  functions.call with arguments Acme does not take: ${wrong.code}, ${wrong.message}`);

  // packages.docs makes Acme's reference and types from its manifest.
  const docs = await client.call(packagesDocs, { id: 'acme.views' });
  assert.match(docs.markdown, /### acme\.views\.count/);
  assert.match(docs.types, /'acme\.views\.count': \{/);
  console.log(`  packages.docs: ${docs.markdown.split('\n').length} lines of reference, ${docs.types.split('\n').length} lines of types`);

  // With Acme views off, Initech report waits and names it; with Acme back, it runs again.
  mark = await logMark(client);
  await client.call(packagesTurnOff, { id: 'acme.views' });
  const waiting = await info('initech.report');
  assert.equal(waiting.state, 'waiting');
  assert.match(waiting.problem ?? '', /Acme views, which is off/);
  console.log(`  Initech report with Acme off: ${waiting.state}, ${waiting.problem}`);
  await client.call(shellShow, { screen: 'packages' });
  await shot('packages-waiting');
  await client.call(shellShow, { screen: null });
  await logLine(client, 'globex.watch: Started in a tab', mark);
  mark = await logMark(client);
  await client.call(packagesTurnOn, { id: 'acme.views' });
  await logLine(client, 'initech.report: Started in a tab', mark);
  assert.equal((await info('initech.report')).state, 'on');
  console.log('  Acme views back on: Initech report runs again');
} finally {
  await app.quit();
}
