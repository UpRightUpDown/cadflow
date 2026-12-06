// Links a page opens in new windows, by target=_blank and by window.open, open as cadflow tabs.
// Then tabs are moved, closed and reopened, by operation and by the commands keys run.
import assert from 'node:assert/strict';
import { tabsClose, tabsList, tabsMove, tabsOpen, tabsReopen } from '@cadflow/contracts/operations';
import { commandsRun } from '@cadflow/contracts/shell';
import { launchApp } from '../src/launcher.ts';
import { html, serveSite } from '../src/site.ts';

const site = await serveSite({
  '/': html(
    'Opener',
    `<a id="link" href="/linked" target="_blank">A link that opens a new window</a>
     <script>document.getElementById('link').click(); window.open('/opened');</script>`,
  ),
  '/linked': html('Linked page'),
  '/opened': html('Opened page'),
});
const app = await launchApp();
try {
  const linked = site.requested('/linked');
  const opened = site.requested('/opened');
  const { tab: opener } = await app.client.call(tabsOpen, { url: `${site.origin}/` });
  await Promise.all([linked, opened]);

  const urls = async () => (await app.client.call(tabsList, {})).tabs.map((tab) => new URL(tab.url).pathname);
  const after = await urls();
  assert.ok(after.includes('/linked'), `target=_blank opened a tab: ${after.join(', ')}`);
  assert.ok(after.includes('/opened'), `window.open opened a tab: ${after.join(', ')}`);
  console.log(`  tabs after the popups: ${after.join(', ')}`);
  console.log(`  picture: ${await app.windowShot('popups-as-tabs')}`);

  // Move the opener to the front, close it, and reopen it where it was.
  await app.client.call(tabsMove, { id: opener.id, index: 0 });
  assert.equal((await urls())[0], '/');
  await app.client.call(tabsClose, { id: opener.id });
  assert.ok(!(await urls()).includes('/'));
  const { tab: back } = await app.client.call(tabsReopen, {});
  assert.equal(new URL(back.url).pathname, '/');
  assert.equal((await urls())[0], '/');

  // The same through commands, as their keys run them.
  const count = (await urls()).length;
  await app.client.call(commandsRun, { id: 'tabs.close' });
  assert.equal((await urls()).length, count - 1);
  await app.client.call(commandsRun, { id: 'tabs.reopen' });
  assert.equal((await urls()).length, count);
  await app.client.call(commandsRun, { id: 'tabs.moveRight' });
  console.log(`  tabs after close, reopen and move right: ${(await urls()).join(', ')}`);
  console.log(`  picture: ${await app.windowShot('tabs-after-moves')}`);
} finally {
  await app.quit();
  await site.close();
}
