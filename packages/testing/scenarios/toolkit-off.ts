// Onshape changes: with the toolkit's lookups of the 3D view and of Onshape's message classes made
// to fail, as an Onshape release might, only the functions that need them turn off. The shell says
// so once and that Onshape is fine, outside control names the pieces, a package's view command and
// a change to the model fail with a message naming the package, reading still works, and Onshape
// still draws.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { toolkitChecks } from '@cadflow/contracts/package';
import { commandsRun } from '@cadflow/contracts/shell';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const app = await launchOnshape({
  packages: ['acme.views', 'acme.blocks'],
  files: { 'packages.json': '{ "on": ["acme.views", "acme.blocks"] }\n' },
  env: { CADFLOW_TOOLKIT_FAIL: 'viewer,messageClasses' },
});
const { document } = app;
const { client } = app;

try {
  const mark = await logMark(client);
  await client.call(tabsOpen, { url: document });
  console.log(`  logged: ${await logLine(client, "Onshape's page has changed", mark)}`);
  await logLine(client, 'acme.views: Started in a tab', mark);

  const { checks, place } = await client.call(toolkitChecks, {});
  assert.equal(place, 'partStudio');
  // Only the pieces that need the 3D view or the message classes are off; every other piece, the
  // ones added since included, still works.
  assert.deepEqual(
    checks.filter((c) => !c.ok).map((c) => c.piece),
    ['viewer', 'partGeometry', 'sketchGeometry', 'standardViews', 'zoomFit', 'cameraAnimation', 'messageClasses'],
  );
  console.log(`  toolkit.checks: ${JSON.stringify(checks)}`);
  await app.windowShot('toolkit-off-notice');

  await assert.rejects(client.call(commandsRun, { id: 'acme.views.turn' }), (error: Error) => {
    console.log(`  acme.views.turn: ${error.message}`);
    return error.message.startsWith('Acme views: view.turnTo is off');
  });
  await assert.rejects(client.call(commandsRun, { id: 'acme.blocks.add' }), (error: Error) => {
    console.log(`  acme.blocks.add: ${error.message}`);
    return error.message.startsWith('Acme blocks: partStudio.change is off');
  });
  const counted = await client.call(commandsRun, { id: 'acme.views.count' });
  console.log(`  acme.views.count still works: ${JSON.stringify(counted.result)}`);
  await app.screenshot('toolkit-off-onshape-draws');
} finally {
  await app.quit();
}
