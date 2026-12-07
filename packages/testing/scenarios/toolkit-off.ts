// Onshape changes: with the toolkit's lookup of the 3D view made to fail, as an Onshape release
// might, only the functions that need the view turn off. The shell says so once and that Onshape is
// fine, outside control names the piece, a package's view command fails with a message naming the
// package, its other command still works, and Onshape still draws.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { toolkitChecks } from '@cadflow/contracts/package';
import { commandsRun } from '@cadflow/contracts/shell';
import { launchApp, onshapeScratch } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const { profile, document } = onshapeScratch();
const theme = process.env.CADFLOW_THEME === 'light' ? 'light' : 'dark';
const app = await launchApp({
  profileFrom: profile,
  packages: ['acme.views'],
  // The first tab opens a page outside Onshape: the run touches the scratch document only.
  files: { 'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n', 'packages.json': '{ "on": ["acme.views"] }\n' },
  env: { ...process.env, CADFLOW_THEME: theme, CADFLOW_TOOLKIT_FAIL: 'viewer' },
});
const { client } = app;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  console.log(`  logged: ${await logLine(client, "Onshape's page has changed", mark)}`);
  await logLine(client, 'acme.views: Started in a tab', mark);

  const { checks, place } = await client.call(toolkitChecks, {});
  assert.equal(place, 'partStudio');
  assert.deepEqual(
    checks.map((c) => [c.piece, c.ok]),
    [
      ['documentModel', true],
      ['activeElement', true],
      ['featureList', true],
      ['shownView', true],
      ['viewer', false],
      ['selection', true],
      ['pointer', true],
      ['modelVersion', true],
      ['standardViews', false],
      ['zoomFit', false],
    ],
  );
  console.log(`  toolkit.checks: ${JSON.stringify(checks)}`);
  console.log(`  picture: ${await app.windowShot(`toolkit-off-notice-${theme}`)}`);

  await assert.rejects(client.call(commandsRun, { id: 'acme.views.turn' }), (error: Error) => {
    console.log(`  acme.views.turn: ${error.message}`);
    return error.message.startsWith('Acme views: view.turnTo is off');
  });
  const counted = await client.call(commandsRun, { id: 'acme.views.count' });
  console.log(`  acme.views.count still works: ${JSON.stringify(counted.result)}`);
  console.log(`  picture: ${await app.screenshot(`toolkit-off-onshape-draws-${theme}`)}`);
} finally {
  await app.quit();
}
