// Events on the scratch document. Globex watch wraps Acme views' command and cadflow's own Reload
// page through their chains: it changes the view Acme turns to, and holds both when asked, without
// either knowing about it. Two packages on the same command run in the person's order, which the
// person can change with no restart. A handler that throws or hangs is skipped, the command still
// runs, and one notice names the package. A package can keep a tab from closing. Packages hear the
// place change, the document open and another package turn on.
// Set CADFLOW_THEME to light or dark for the pictures.
import assert from 'node:assert/strict';
import { logsRead, tabsClose, tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { packagesList, packagesMove, packagesTurnOn } from '@cadflow/contracts/package';
import { commandsRun, settingsSet, shellShow } from '@cadflow/contracts/shell';
import { launchApp, onshapeScratch } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const { profile, document } = onshapeScratch();
const theme = process.env.CADFLOW_THEME === 'light' ? 'light' : 'dark';

// Two made-up packages written here: one that notes when Acme's view turn is about to run, and one
// whose handlers fail, one by throwing and one by never answering.
const initech = (id: string, name: string, code: string) => ({
  [`packages/${id}/manifest.json`]: JSON.stringify({ id, name, version: '1.0.0', developer: 'Initech', page: 'page.js' }),
  [`packages/${id}/page.js`]: code,
});

const app = await launchApp({
  profileFrom: profile,
  packages: ['acme.views', 'globex.watch'],
  files: {
    // The first tab opens a page outside Onshape: the run touches the scratch document only.
    'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n',
    'packages.json': '{ "on": ["acme.views", "globex.watch"] }\n',
    ...initech('initech.audit', 'Initech audit', "cadflow.events.on('command.running', { command: 'acme.views.turn' }, (event, next) => { cadflow.log(`Saw ${event.command} about to run.`); return next(); });"),
    ...initech(
      'initech.flaky',
      'Initech flaky',
      "cadflow.events.on('command.running', { command: 'acme.views.turn' }, () => { throw new Error('Initech flaky broke.'); });\ncadflow.events.on('command.running', { command: 'acme.views.turn' }, () => new Promise(() => {}));",
    ),
  },
  env: { ...process.env, CADFLOW_THEME: theme },
});
const { client } = app;
const shot = async (name: string) => console.log(`  picture: ${await app.windowShot(`${name}-${theme}`)}`);
const turn = async () => client.call(commandsRun, { id: 'acme.views.turn' });
// The seq of the first line after `after` that contains `text`.
const seqOf = async (text: string, after: number) => (await client.call(logsRead, { after, grep: text, limit: 1 })).lines[0]?.seq ?? -1;

try {
  let mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'globex.watch: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  // Onshape opens a document at the view it was left at, and view.turnTo cannot tell when it is
  // asked for that same view first, so the run first turns to two views, either of which may be it.
  for (const view of ['front', 'right']) await client.call(commandsRun, { id: 'acme.views.turn', args: { view } }).catch(() => {});
  // Globex hears the place change as Onshape opens the Part Studio, and the document open.
  console.log(`  logged: ${await logLine(client, 'to partStudio.', mark)}`);
  console.log(`  logged: ${await logLine(client, 'globex.watch: A document opened in this tab', mark)}`);

  // Globex runs before Acme's command, which does not know it is there.
  mark = await logMark(client);
  assert.deepEqual((await turn()).result, { view: 'isometric' });
  console.log(`  logged: ${await logLine(client, 'globex.watch: acme.views.turn is about to run, asked for by outside', mark)}`);
  console.log(`  logged: ${await logLine(client, 'globex.watch: acme.views.turn finished.', mark)}`);

  // It changes the command on the way: Acme turns to the view Globex chose.
  await client.call(settingsSet, { id: 'globex.watch.view', value: 'front' });
  assert.deepEqual((await turn()).result, { view: 'front' });
  console.log('  Globex changed the view Acme turned to: front');
  console.log(`  picture: ${await app.screenshot(`turned-front-by-globex-${theme}`)}`);

  // Two packages on the same command run in the person's order, which changes with no restart.
  mark = await logMark(client);
  await client.call(packagesTurnOn, { id: 'initech.audit' });
  await logLine(client, 'initech.audit: Started in a tab', mark);
  console.log(`  logged: ${await logLine(client, 'globex.watch: initech.audit was turned on', mark)}`);
  mark = await logMark(client);
  await turn();
  assert.ok((await seqOf('globex.watch: acme.views.turn is about to run', mark)) < (await seqOf('initech.audit: Saw acme.views.turn', mark)), 'Globex runs first');
  await client.call(packagesMove, { id: 'initech.audit', index: 0 });
  const order = (await client.call(packagesList, {})).packages.filter((p) => p.on).map((p) => p.id);
  assert.deepEqual(order, ['initech.audit', 'acme.views', 'globex.watch']);
  mark = await logMark(client);
  await turn();
  assert.ok((await seqOf('initech.audit: Saw acme.views.turn', mark)) < (await seqOf('globex.watch: acme.views.turn is about to run', mark)), 'Initech runs first');
  assert.equal(await seqOf('Started in a tab', mark), -1, 'nothing restarted');
  console.log(`  order ${order.join(', ')}: Initech audit now runs before Globex watch, with no restart`);
  await client.call(shellShow, { screen: 'packages' });
  await shot('packages-order');
  await client.call(shellShow, { screen: null });

  // Globex stops Acme's command and cadflow's own Reload page before they run.
  await client.call(settingsSet, { id: 'globex.watch.hold', value: true });
  mark = await logMark(client);
  const held = await turn();
  assert.deepEqual(held, { result: { held: true }, stoppedBy: 'globex.watch' });
  await shot('held-turn');
  const reload = await client.call(commandsRun, { id: 'page.reload' });
  assert.equal(reload.stoppedBy, 'globex.watch');
  console.log(`  logged: ${await logLine(client, 'globex.watch: page.reload finished, stopped by globex.watch', mark)}`);
  assert.equal(await seqOf('Started in a tab', mark), -1, 'the page did not reload');
  console.log('  held: acme.views.turn and page.reload never ran');
  await client.call(settingsSet, { id: 'globex.watch.hold', value: false });

  // A package can keep a tab from closing.
  await client.call(settingsSet, { id: 'globex.watch.keepTabs', value: true });
  const tab = (await client.call(tabsList, {})).tabs.find((t) => t.active)!;
  assert.deepEqual(await client.call(tabsClose, { id: tab.id }), { stoppedBy: 'globex.watch' });
  assert.ok((await client.call(tabsList, {})).tabs.some((t) => t.id === tab.id));
  // tabs.close ran as the command it is, so its chain heard it as it hears the key.
  console.log(`  logged: ${await logLine(client, 'globex.watch: tabs.close finished', mark)}`);
  console.log('  Globex kept the document tab open');
  await client.call(settingsSet, { id: 'globex.watch.keepTabs', value: false });

  // A handler that throws, and one that never answers, are skipped; the command still runs.
  mark = await logMark(client);
  await client.call(packagesTurnOn, { id: 'initech.flaky' });
  await logLine(client, 'initech.flaky: Started in a tab', mark);
  const started = Date.now();
  assert.deepEqual((await turn()).result, { view: 'front' });
  const took = Date.now() - started;
  // The hung handler held the turn for its five seconds, then was skipped.
  assert.ok(took >= 5000, `took ${took} ms`);
  console.log(`  acme.views.turn still ran, in ${took} ms`);
  console.log(`  logged: ${await logLine(client, 'initech.flaky: Its handler for command.running was skipped: it failed: Initech flaky broke', mark)}`);
  await shot('skipped-handler');
  // The person is told once about a package whose handlers for an event keep failing.
  await turn();
  const told = (await client.call(logsRead, { after: mark, grep: 'initech.flaky: Its handler' })).lines;
  assert.equal(told.length, 1);
  console.log('  told once, though its handlers failed four times');
} finally {
  await app.quit();
}
