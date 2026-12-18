// A package's own tab, with no Onshape sign-in. Acme parts opens its parts browser by its show
// command, which the palette offers: a page from its folder, in a tab beside the others, that reads the
// parts list through its host function and its folder setting. The page's network request, the
// script written inside it and settings.get, which a tab replaces with settings.read, are refused.
// With the folder setting changed, the reloaded tab reads the new folder. Running the command again
// brings the same tab back on screen. Moved to a window of its own, it leaves the strip, comes back
// in its window after a restart, goes back to the strip, and its close command closes it. Moved to a window again and
// started with the package off, it does not come back; turned on, its command opens it in its
// window; turning the package off closes it, in its window or in the strip, and so does the
// package breaking or its folder going.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { tabsList, tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { packagesTurnOff, packagesTurnOn } from '@cadflow/contracts/package';
import { commandsRun, settingsSet, shellShow } from '@cadflow/contracts/shell';
import type { ControlClient } from '@cadflow/control/client';
import { saw } from '../src/evidence.ts';
import { launchApp } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';
import { poll } from '../src/poll.ts';

const parts = mkdtempSync(join(tmpdir(), 'cadflow-parts-'));
writeFileSync(join(parts, 'parts.csv'), 'bolt,4\nnut,8\nwasher,2\n');
const otherParts = mkdtempSync(join(tmpdir(), 'cadflow-other-parts-'));
writeFileSync(join(otherParts, 'parts.csv'), 'gear,1\nshaft,3\n');
const address = 'cadflow-package://acme.parts/tabs/browser.html';
// Tabs come back at start, as they do for a person, so the restart below can show it.
const settings = `${JSON.stringify({ 'tabs.restore': true, 'tabs.home': 'https://example.com/', 'acme.parts.folder': parts })}\n`;
const start = (on: boolean, run?: string) =>
  launchApp({
    ...(run ? { run } : {}),
    packages: ['acme.parts'],
    files: { 'settings.json': settings, 'packages.json': `{ "on": [${on ? '"acme.parts"' : ''}] }\n` },
  });
const tabs = async (client: ControlClient) => (await client.call(tabsList, {})).tabs;
const browserTabs = async (client: ControlClient) => (await tabs(client)).filter((tab) => tab.url.startsWith('cadflow-package://'));
// A tab restored at start loads before a log mark can be taken, so its title says it showed the list.
const titled = (client: ControlClient, title: string) =>
  poll(`a tab titled "${title}"`, async () => (await browserTabs(client)).find((tab) => tab.title === title), 20_000);

const first = await start(true);
const { run } = first;
try {
  const { client } = first;
  const { tab: page } = await client.call(tabsOpen, { url: 'https://example.com/' });

  // The palette offers the tab's command.
  await client.call(shellShow, { screen: 'palette', search: 'parts browser' });
  await first.windowShot('palette');
  await client.call(shellShow, { screen: null });

  // Its command opens the tab, which reads the parts list through the host.
  const mark = await logMark(client);
  await client.call(commandsRun, { id: 'acme.parts.browser.show' });
  saw(`${await logLine(client, 'acme.parts browser: showed', mark)}`);
  const read = await logLine(client, 'acme.parts browser: read the folder setting', mark);
  assert.match(read, new RegExp(`${basename(parts)}$`));
  saw(`${read}`);
  const network = await logLine(client, 'acme.parts browser: the network', mark);
  assert.match(network, /refused/);
  saw(`${network}`);
  const get = await logLine(client, 'acme.parts browser: settings.get', mark);
  assert.match(get, /refused with not-available: .*cadflow\.settings\.read/);
  saw(`${get}`);
  const inline = await logLine(client, 'acme.parts browser: the inline script', mark);
  assert.match(inline, /did not run/);
  saw(`${inline}`);
  const [browser] = await browserTabs(client);
  assert.ok(browser, 'the parts browser has a tab');
  assert.equal(browser.url, address);
  assert.equal(browser.title, 'Parts browser (3 parts)');
  assert.equal(browser.active, true);
  await first.screenshot('parts-browser');
  saw(`the tab "${browser.title}" opened at ${browser.url}`);

  // The folder setting changed, the reloaded tab reads the new folder.
  await client.call(settingsSet, { id: 'acme.parts.folder', value: otherParts });
  const changed = await logMark(client);
  await client.call(commandsRun, { id: 'page.reload' });
  const reread = await logLine(client, 'acme.parts browser: read the folder setting', changed);
  assert.match(reread, new RegExp(`${basename(otherParts)}$`));
  saw(`${reread}`);
  const relisted = await logLine(client, 'acme.parts browser: showed', changed);
  assert.match(relisted, /showed 2 parts$/);
  saw(`${relisted}`);
  await first.screenshot('parts-browser-other-folder');
  await client.call(settingsSet, { id: 'acme.parts.folder', value: parts });
  await client.call(commandsRun, { id: 'page.reload' });
  await titled(client, 'Parts browser (3 parts)');

  // Run again from another tab, it brings the same tab back rather than open a second.
  await client.call(tabsSwitch, { id: page.id });
  await client.call(commandsRun, { id: 'acme.parts.browser.show' });
  assert.equal((await browserTabs(client)).length, 1);
  assert.equal((await tabs(client)).find((tab) => tab.active)?.id, browser.id);
  await first.windowShot('parts-browser-in-the-strip');
  saw('run again, it came back on screen instead of opening twice');

  // Moved to a window of its own, it leaves the strip; its command brings that window forward.
  await client.call(commandsRun, { id: 'tabs.toWindow' });
  const [windowed] = await browserTabs(client);
  assert.equal(windowed?.window, true);
  assert.equal(windowed.id, browser.id);
  assert.equal((await tabs(client)).find((tab) => tab.active)?.id, page.id);
  await first.screenshot('parts-browser-window', windowed.id);
  await first.windowShot('strip-without-the-window');
  await client.call(commandsRun, { id: 'acme.parts.browser.show' });
  assert.deepEqual(
    (await browserTabs(client)).map((tab) => [tab.id, tab.window]),
    [[browser.id, true]],
  );
  saw('moved to a window of its own, it left the strip, and its command brought the window forward');
} finally {
  await first.quit();
}

// After a restart it comes back in its window, with its list, and moves back to the strip.
const second = await start(true, run);
try {
  const { client } = second;
  await titled(client, 'Parts browser (3 parts)');
  const [back] = await browserTabs(client);
  assert.equal(back?.url, address);
  assert.equal(back.window, true);
  saw('after a restart it came back in its window, showing its 3 parts');
  await client.call(commandsRun, { id: 'tabs.toStrip' });
  const [home] = await browserTabs(client);
  assert.ok(home);
  assert.equal(home.window, undefined);
  assert.equal(home.active, true);
  await second.windowShot('back-in-the-strip');
  saw('moved back, it is the tab on screen in the strip');
  await client.call(commandsRun, { id: 'acme.parts.browser.close' });
  assert.deepEqual(await browserTabs(client), []);
  saw('its close command closed it');

  // In a window again when cadflow closes, so the next start has a windowed tab to leave out.
  await client.call(commandsRun, { id: 'acme.parts.browser.show' });
  await client.call(commandsRun, { id: 'tabs.toWindow' });
  assert.equal((await browserTabs(client))[0]?.window, true);
} finally {
  await second.quit();
}

// Started with the package off, its windowed tab does not come back, but its window's place does:
// turned on, its command opens it in its window. Turned off, it closes, in its window or the strip.
const third = await start(false, run);
try {
  const { client } = third;
  assert.deepEqual(await browserTabs(client), []);
  assert.ok((await tabs(client)).length > 0, 'the strip still has a tab');
  saw('started with Acme parts off, its tab did not come back');
  await client.call(packagesTurnOn, { id: 'acme.parts' });
  await client.call(commandsRun, { id: 'acme.parts.browser.show' });
  assert.equal((await browserTabs(client))[0]?.window, true, 'it opens in the window it had');
  await client.call(packagesTurnOff, { id: 'acme.parts' });
  assert.deepEqual(await browserTabs(client), []);
  saw('turned on, it opened in its window; turned off, the window closed');

  // In the strip, the tab closes with the package and the other tabs stay.
  await client.call(packagesTurnOn, { id: 'acme.parts' });
  await client.call(commandsRun, { id: 'acme.parts.browser.show' });
  await client.call(commandsRun, { id: 'tabs.toStrip' });
  const [browser] = await browserTabs(client);
  assert.ok(browser);
  assert.equal(browser.window, undefined);
  const others = (await tabs(client)).filter((tab) => tab.id !== browser.id).map((tab) => tab.id);
  await client.call(packagesTurnOff, { id: 'acme.parts' });
  assert.deepEqual(
    (await tabs(client)).map((tab) => tab.id),
    others,
  );
  await third.windowShot('package-off');
  saw('in the strip, its tab closed with the package and the other tabs stayed');

  // A package that breaks stops, and so does one whose folder goes: each takes its tab with it.
  const folder = join(third.userFolder, 'packages', 'acme.parts');
  const manifest = join(folder, 'manifest.json');
  const working = readFileSync(manifest, 'utf8');
  const shown = () => poll('the parts browser to open', () => client.call(commandsRun, { id: 'acme.parts.browser.show' }), 20_000);
  const closed = (why: string) => poll(`the parts browser to close as ${why}`, async () => (await browserTabs(client)).length === 0, 20_000);
  await client.call(packagesTurnOn, { id: 'acme.parts' });
  await shown();
  assert.equal((await browserTabs(client)).length, 1);
  writeFileSync(manifest, '{ "id": "acme.parts" }');
  await closed('its manifest breaks');
  await third.windowShot('package-broken');
  saw('its manifest broken, the package stopped and its tab closed');
  writeFileSync(manifest, working);
  await shown();
  assert.equal((await browserTabs(client)).length, 1);
  rmSync(folder, { recursive: true, maxRetries: 5, retryDelay: 50 });
  await closed('its folder goes');
  await third.windowShot('package-removed');
  saw('its folder removed, the package stopped and its tab closed');
} finally {
  await third.quit();
}
