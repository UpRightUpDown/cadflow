// Packages on the scratch document: one dropped into the user folder is listed off, turns on with
// its commands, keys and settings, reads the model and turns the view through the toolkit, follows
// a hand edit to its setting, and goes at once when turned off. A package whose code fails and one
// whose manifest has a mistake are named with their file and line, and everything else carries on.
// Set CADFLOW_THEME to light or dark for the pictures.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesList, packagesTurnOff, packagesTurnOn } from '@cadflow/contracts/package';
import { commandsList, commandsRun, keysList, settingsList, shellShow } from '@cadflow/contracts/shell';
import { launchApp, onshapeScratch } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const { profile, document } = onshapeScratch();
const theme = process.env.CADFLOW_THEME === 'light' ? 'light' : 'dark';
const app = await launchApp({
  profileFrom: profile,
  packages: ['acme.views', 'acme.broken', 'acme.typo'],
  // The first tab opens a page outside Onshape: the run touches the scratch document only.
  files: { 'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n' },
  env: { ...process.env, CADFLOW_THEME: theme },
});
const { client } = app;
const shot = async (name: string) => console.log(`  picture: ${await app.windowShot(`${name}-${theme}`)}`);
const state = async (id: string) => (await client.call(packagesList, {})).packages.find((p) => p.id === id);
const command = async (id: string) => (await client.call(commandsList, {})).commands.find((c) => c.id === id);

try {
  let mark = await logMark(client);
  await client.call(tabsOpen, { url: document });

  // Dropped in, every package is listed and none is on. The one with a mistake says where.
  assert.equal((await state('acme.views'))?.state, 'off');
  assert.equal((await state('acme.broken'))?.state, 'off');
  const typo = await state('acme.typo');
  assert.equal(typo?.state, 'invalid');
  assert.match(typo?.problem ?? '', /^packages\/acme\.typo\/manifest\.json, line 7: commands\.0\.places\.0/);
  console.log(`  listed; acme.typo: ${typo?.problem}`);
  assert.equal(await command('acme.views.turn'), undefined);
  await client.call(shellShow, { screen: 'packages' });
  await shot('packages-off');
  await client.call(shellShow, { screen: null });

  // On: it starts in the document's tab, and its commands show with their keys where they apply.
  await client.call(packagesTurnOn, { id: 'acme.views' });
  await logLine(client, 'acme.views: Started in a tab', mark);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  const turn = await command('acme.views.turn');
  assert.deepEqual([turn?.keys, turn?.available, turn?.package], [['Alt+V'], true, 'acme.views']);
  assert.deepEqual((await command('acme.views.count'))?.keys, ['Alt+Shift+C']);
  console.log('  on: Turn to the chosen view (Alt+V) and Count the features (Alt+Shift+C) can run');
  await client.call(shellShow, { screen: 'palette', search: 'acme' });
  await shot('palette-with-package');
  await client.call(shellShow, { screen: 'keys', search: 'acme' });
  await shot('keys-with-package');
  await client.call(shellShow, { screen: null });

  // It reads the model and turns the view, through the toolkit.
  const counted = await client.call(commandsRun, { id: 'acme.views.count' });
  console.log(`  acme.views.count: ${JSON.stringify(counted.result)}`);
  assert.equal(typeof (counted.result as { features?: unknown }).features, 'number');
  assert.deepEqual((await client.call(commandsRun, { id: 'acme.views.turn' })).result, { view: 'isometric' });
  console.log(`  picture: ${await app.screenshot(`turned-isometric-${theme}`)}`);

  // A hand edit to its setting reaches its code in the tab within a second.
  mark = await logMark(client);
  const file = join(app.userFolder, 'settings.json');
  const started = Date.now();
  writeFileSync(file, readFileSync(file, 'utf8').replace('{', '{\n  "acme.views.view": "top",'));
  await logLine(client, 'acme.views: The view to turn to is now top', mark);
  const took = Date.now() - started;
  assert.ok(took < 1000, `took ${took} ms`);
  console.log(`  a hand edit reached the package in ${took} ms`);
  assert.equal((await client.call(settingsList, {})).settings.find((s) => s.id === 'acme.views.view')?.value, 'top');
  assert.deepEqual((await client.call(commandsRun, { id: 'acme.views.turn' })).result, { view: 'top' });
  console.log(`  picture: ${await app.screenshot(`turned-top-${theme}`)}`);
  await client.call(shellShow, { screen: 'settings' });
  await shot('settings-with-package');
  await client.call(shellShow, { screen: null });

  // A package whose code fails as it starts is turned off in the tab, with its file and line.
  mark = await logMark(client);
  await client.call(packagesTurnOn, { id: 'acme.broken' });
  console.log(`  logged: ${await logLine(client, 'missingHelper', mark)}`);
  const broken = await state('acme.broken');
  assert.equal(broken?.state, 'failed');
  assert.equal(broken?.problem, 'packages/acme.broken/page.js, line 2: missingHelper is not defined');
  assert.equal((await command('acme.broken.go'))?.available, false);
  await shot('broken-notice');
  await client.call(shellShow, { screen: 'packages' });
  await shot('packages-broken');
  await client.call(shellShow, { screen: null });
  // Everything else carries on.
  assert.equal(typeof ((await client.call(commandsRun, { id: 'acme.views.count' })).result as { features?: unknown }).features, 'number');

  // Off: its commands and keys go at once, with no restart. The tab its code ran in loads again,
  // the only way to stop that code, and Onshape comes back in it.
  mark = await logMark(client);
  await client.call(packagesTurnOff, { id: 'acme.views' });
  console.log(`  logged: ${await logLine(client, 'A tab reloads to stop the code of acme.views', mark)}`);
  await logLine(client, 'toolkit: The self-test found everything', mark);
  assert.equal(await command('acme.views.turn'), undefined);
  assert.ok(!(await client.call(keysList, {})).bindings.some((b) => b.package === 'acme.views'));
  await assert.rejects(client.call(commandsRun, { id: 'acme.views.turn' }), /command-not-found|no command/i);
  console.log('  off: its commands and keys are gone, in the same run');
  console.log(`  picture: ${await app.screenshot(`after-off-${theme}`)}`);
} finally {
  await app.quit();
}
