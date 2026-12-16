// Onshape changes: Onshape's real page is changed from outside, as a release might change it,
// before the toolkit looks. The module that holds Onshape's message classes reads differently, and
// btTs no longer names the 3D view's getActiveViewer. Only the functions that need them turn off.
// The shell says so once and that Onshape is fine, outside control names the pieces, a package's
// view command and a change to the model fail with a message naming the package, reading still
// works, and Onshape still draws.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsNavigate, tabsOpen } from '@cadflow/contracts/operations';
import { toolkitChecks } from '@cadflow/contracts/package';
import { commandsRun } from '@cadflow/contracts/shell';
import { findPage } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

/* oxlint-disable cadflow/onshape-only-in-toolkit -- the scenario changes Onshape's page itself, as an Onshape release would */
// Runs in the page before any of Onshape's code. Onshape's own code reaches both through its
// modules, never through btTs, so it keeps working.
const changeOnshape = `(() => {
  // Each module whose source holds the message classes runs as before, from source that reads differently.
  const needle = 'getMessageName(){return"ui.GBTUiAddFeatureCall"}';
  const reword = (modules) => {
    for (const id of Object.keys(modules ?? {})) {
      const make = modules[id];
      if (typeof make === 'function' && Function.prototype.toString.call(make).includes(needle)) modules[id] = function (...args) { return make.apply(this, args); };
    }
  };
  // Every chunk comes through this list's push, which webpack takes over once it starts.
  const chunks = [];
  let push = chunks.push;
  Object.defineProperty(chunks, 'push', {
    get: () => {
      const inner = push;
      return function (...items) {
        for (const item of items) reword(item?.[1]);
        return inner.apply(this, items);
      };
    },
    set: (taken) => (push = taken),
  });
  window.webpackChunkNewton = chunks;
  // The view's namespace fills in a few seconds before the document opens.
  const renamed = setInterval(() => {
    const viewer = window.btTs?.graphics?.viewer;
    if (typeof viewer?.getActiveViewer !== 'function') return;
    clearInterval(renamed);
    viewer.getCurrentViewer = viewer.getActiveViewer;
    delete viewer.getActiveViewer;
  }, 5);
})()`;
/* oxlint-enable cadflow/onshape-only-in-toolkit */

const app = await launchOnshape({
  packages: ['acme.views', 'acme.blocks'],
  files: { 'packages.json': '{ "on": ["acme.views", "acme.blocks"] }\n' },
});
const { document, client } = app;

try {
  const start = 'https://example.com/?toolkit-off';
  const { tab } = await client.call(tabsOpen, { url: start });
  const page = await findPage(join(app.run, 'profile'), 'the new tab', (url) => url === start);
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: changeOnshape });
  page.close();

  const mark = await logMark(client);
  await client.call(tabsNavigate, { id: tab.id, to: document });
  console.log(`  logged: ${await logLine(client, "Onshape's page has changed", mark)}`);
  await logLine(client, 'acme.views: Started in a tab', mark);

  const { checks, place } = await client.call(toolkitChecks, {});
  assert.equal(place, 'partStudio');
  console.log(`  toolkit.checks: ${JSON.stringify(checks)}`);
  // Only the pieces that need the 3D view or the message classes are off; every other piece, the
  // ones added since included, still works.
  assert.deepEqual(
    checks.filter((c) => !c.ok).map((c) => c.piece),
    ['viewer', 'partGeometry', 'sketchGeometry', 'standardViews', 'zoomFit', 'cameraAnimation', 'messageClasses'],
  );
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
