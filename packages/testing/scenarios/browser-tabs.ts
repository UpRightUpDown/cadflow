// Links a page opens in new windows, by target=_blank and by window.open, open as cadflow tabs.
// The opener can still steer a window it opened, and a form posted into a new window stays a POST.
// Then tabs are moved, closed and reopened, by operation and by the commands keys run.
import assert from 'node:assert/strict';
import { logsRead, tabsClose, tabsList, tabsMove, tabsOpen, tabsReopen } from '@cadflow/contracts/operations';
import { commandsRun } from '@cadflow/contracts/shell';
import { launchApp } from '../src/launcher.ts';
import { html, serveSite } from '../src/site.ts';

// The opener opens its windows the first time only. Reopened, it loads again, and four new tabs
// arriving as a picture is taken would each take the screen from the tab being pictured.
let openerServed = false;
const opener = html(
  'Opener',
  `<a id="link" href="/linked" target="_blank">A link that opens a new window</a>
     <form id="form" action="/posted" method="post" target="_blank"><input name="part" value="bracket"></form>
     <script>
       document.getElementById('link').click();
       window.open('/opened');
       const blank = window.open('');
       if (blank) blank.location = '/steered';
       document.getElementById('form').submit();
     </script>`,
);
const site = await serveSite({
  '/': (request, response) => {
    const first = !openerServed;
    openerServed = true;
    (first ? opener : html('Opener'))(request, response);
  },
  '/linked': html('Linked page'),
  '/opened': html('Opened page'),
  '/steered': html('Steered by its opener'),
  '/posted': html('Posted form'),
  '/closer': html('Opens a window that closes itself', `<script>window.open('/self-closing');</script>`),
  '/self-closing': html('Closes itself', '<script>window.close();</script>'),
});
const app = await launchApp();
try {
  const linked = site.requested('/linked');
  const opened = site.requested('/opened');
  const steered = site.requested('/steered');
  const posted = site.requested('/posted');
  const { tab: opener } = await app.client.call(tabsOpen, { url: `${site.origin}/` });
  const [, , , post] = await Promise.all([linked, opened, steered, posted]);
  assert.equal(post.method, 'POST');
  console.log('  the opener steered the blank window it opened, and the form arrived as a POST');

  const urls = async () => (await app.client.call(tabsList, {})).tabs.map((tab) => new URL(tab.url).pathname);
  const after = await urls();
  assert.ok(after.includes('/linked'), `target=_blank opened a tab: ${after.join(', ')}`);
  assert.ok(after.includes('/opened'), `window.open opened a tab: ${after.join(', ')}`);
  // The blank window may not have finished going to /steered yet; that it asked for it is the proof.
  assert.ok(after.includes('/posted'), `the posted form opened a tab: ${after.join(', ')}`);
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

  // A popup that closes itself takes its tab with it, and cadflow still saves and quits cleanly.
  const { next } = await app.client.call(logsRead, { limit: 1 });
  await app.client.call(tabsOpen, { url: `${site.origin}/closer` });
  const closed = await app.client.call(logsRead, { after: next, grep: 'closed its own tab', wait: true });
  assert.equal(closed.lines.length, 1, 'the self-closing popup was logged');
  assert.ok(!(await urls()).includes('/self-closing'));
  console.log(`  ${closed.lines[0]!.message}`);
} finally {
  await app.quit();
  await site.close();
}
