// A package's own tab, with no Onshape sign-in. Acme parts opens its parts browser by its command:
// a page from its folder, in a tab beside the others, that reads the parts list through its host
// function and its folder setting. The page's network request and the script written inside it
// are refused. Running the command again brings
// the same tab back on screen. Turning the package off closes the tab.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tabsList, tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { packagesTurnOff } from '@cadflow/contracts/package';
import { commandsRun, settingsSet } from '@cadflow/contracts/shell';
import { launchApp } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { quietStart } from '../src/onshape-session.ts';

const parts = mkdtempSync(join(tmpdir(), 'cadflow-parts-'));
writeFileSync(join(parts, 'parts.csv'), 'bolt,4\nnut,8\nwasher,2\n');

const app = await launchApp({ packages: ['acme.parts'], files: { 'settings.json': quietStart, 'packages.json': '{ "on": ["acme.parts"] }\n' } });
const { client } = app;
const tabs = async () => (await client.call(tabsList, {})).tabs;

try {
  const { tab: page } = await client.call(tabsOpen, { url: 'https://example.com/' });
  await client.call(settingsSet, { id: 'acme.parts.folder', value: parts });

  // Its command opens the tab, which reads the parts list through the host.
  const mark = await logMark(client);
  await client.call(commandsRun, { id: 'acme.parts.browser' });
  console.log(`  ${await logLine(client, 'acme.parts browser: showed', mark)}`);
  const network = await logLine(client, 'acme.parts browser: the network', mark);
  assert.match(network, /refused/);
  console.log(`  ${network}`);
  const inline = await logLine(client, 'acme.parts browser: the inline script', mark);
  assert.match(inline, /did not run/);
  console.log(`  ${inline}`);
  const browser = (await tabs()).find((tab) => tab.url.startsWith('cadflow-package://'));
  assert.ok(browser, 'the parts browser has a tab');
  assert.equal(browser.url, 'cadflow-package://acme.parts/tabs/browser.html');
  assert.equal(browser.title, 'Parts browser (3 parts)');
  assert.equal(browser.active, true);
  await app.screenshot('parts-browser');
  console.log(`  the tab "${browser.title}" opened at ${browser.url}`);

  // Run again from another tab, it brings the same tab back rather than open a second.
  await client.call(tabsSwitch, { id: page.id });
  await client.call(commandsRun, { id: 'acme.parts.browser' });
  const again = await tabs();
  assert.equal(again.filter((tab) => tab.url.startsWith('cadflow-package://')).length, 1);
  assert.equal(again.find((tab) => tab.active)?.id, browser.id);
  console.log('  run again, it came back on screen instead of opening twice');
  await app.windowShot('parts-browser-in-the-strip');

  // Turning the package off closes its tab, and the other tab carries on.
  const others = again.filter((tab) => tab.id !== browser.id).map((tab) => tab.id);
  await client.call(packagesTurnOff, { id: 'acme.parts' });
  const after = await tabs();
  assert.deepEqual(after.map((tab) => tab.id), others);
  assert.ok(others.includes(page.id));
  await app.windowShot('package-off');
  console.log('  turned off, its tab closed and example.com stayed');
} finally {
  await app.quit();
}
