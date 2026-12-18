// Use local reference pages so a change in a page's size, visibility or lifetime is observable
// without an account. In particular a tab that is only hidden must keep its unsaved input.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { currentSpace, panes } from '@cadflow/contracts/layout';
import { layoutGet, tabsList, tabsOpen, tabsScreenshot, tabsSwitch } from '@cadflow/contracts/operations';
import { findPage, isShellPage } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { launchApp } from '../src/launcher.ts';
import { poll } from '../src/poll.ts';
import { html, serveSite } from '../src/site.ts';

const site = await serveSite({
  '/notes': html('Design notes', '<h2>Gearbox clearance</h2><label>Offset (mm) <input></label>'),
  '/dimensions': html('Bearing dimensions', '<h2>6204</h2><p>Bore 20 mm</p><p>Outside diameter 47 mm</p><p>Width 14 mm</p>'),
  '/fits': html('Fits and tolerances', '<h2>Housing</h2><p>47 H7</p>'),
  '/list': html('Parts list', '<h2>Gearbox</h2><p>2 bearings</p><p>1 shaft</p>'),
});
const files = { 'settings.json': JSON.stringify({ 'tabs.home': site.origin + '/notes', 'updates.mode': 'off' }) };
try {
  const app = await launchApp({ files });
  try {
    const get = async () => currentSpace((await app.client.call(layoutGet, {})).layout);
    const open = async (path: string) => (await app.client.call(tabsOpen, { url: site.origin + path })).tab.id;
    const show = (id: number) => app.client.call(tabsSwitch, { id });
    const notes = (await app.client.call(tabsList, {})).tabs[0]!.id;
    const page = await findPage(join(app.run, 'profile'), 'notes', (url) => url === site.origin + '/notes');
    try {
      await poll('the offset field', () => page.read<boolean>("!!document.querySelector('input')"));
      await page.read("document.querySelector('input').value = '12.5'");
      await app.runCommand('layout.rename', { name: 'Gearbox' });
      const dimensions = await open('/dimensions');
      await app.runCommand('layout.splitRight');
      const root = (await get()).root;
      assert.ok(root?.kind === 'split');
      await app.runCommand('layout.resize', { split: root.id, ratio: 0.65 });
      const fits = await open('/fits');
      const list = await open('/list');
      await app.runCommand('layout.splitDown');
      await show(dimensions);
      const before = await get();
      assert.deepEqual(
        panes(before.root).map((p) => p.active),
        [notes, dimensions, list],
      );
      await assert.rejects(app.client.call(tabsScreenshot, { id: fits }), { code: 'not-on-screen' });
      const width = async () => (await app.client.call(tabsScreenshot, { id: notes })).width;
      const splitWidth = await width();
      // The shell draws once its state arrives: wait for a row for each tab before the picture.
      const shell = await findPage(join(app.run, 'profile'), 'the shell page', isShellPage);
      try {
        await poll('a sidebar row for each tab', () => shell.read<boolean>("document.querySelectorAll('[data-row]').length === 4"));
      } finally {
        shell.close();
      }
      await app.windowShot('references');
      await app.runCommand('layout.zoom');
      await app.runCommand('layout.out');
      assert.ok(before.root?.kind === 'split');
      assert.equal((await get()).zoom, before.root.second.id);
      await app.runCommand('layout.out');
      await show(notes);
      await app.runCommand('layout.zoom');
      assert.ok((await width()) > splitWidth);
      await app.windowShot('focus');
      await app.runCommand('layout.zoom');
      assert.equal(await width(), splitWidth);
      await app.runCommand('layout.create', { name: 'Fixture' });
      assert.equal((await get()).root, null);
      await app.windowShot('empty');
      await app.runCommand('layout.select', { space: before.id });
      assert.deepEqual((await get()).root, before.root);
      assert.equal(await page.read("document.querySelector('input').value"), '12.5');
      saw('switched references, framed a pane and returned from another space with the unsaved offset intact');
    } finally {
      page.close();
    }
  } finally {
    await app.quit();
  }

  const again = await launchApp({ run: app.run });
  try {
    const { layout: saved } = await again.client.call(layoutGet, {});
    assert.deepEqual(
      saved.spaces.map((s) => s.name),
      ['Gearbox', 'Fixture'],
    );
    const space = currentSpace(saved);
    assert.equal(space.name, 'Gearbox');
    assert.ok(space.root?.kind === 'split');
    assert.equal(space.root.ratio, 0.65);
    const { tabs } = await again.client.call(tabsList, {});
    const path = (id: number) => new URL(tabs.find((tab) => tab.id === id)!.url).pathname;
    assert.deepEqual(
      panes(space.root).map((p) => p.tabs.map(path)),
      [['/notes'], ['/dimensions', '/fits'], ['/list']],
    );
    assert.deepEqual(
      tabs.filter((t) => t.active).map((t) => path(t.id)),
      ['/notes'],
    );
    saw('restarted with the same spaces, split ratio, tab groups and focused page');
  } finally {
    await again.quit();
  }
} finally {
  await site.close();
}
