// Quit and start again: the tabs, the window's size and place, and a sign-in cookie come back.
// The cookie is a session cookie, the kind Onshape's sign-in uses, which Chromium drops at quit.
// With "Reopen tabs at start" off, the tabs stay closed and the sign-in is still kept.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { settingsSet } from '@cadflow/contracts/shell';
import { launchApp } from '../src/launcher.ts';
import { html, serveSite } from '../src/site.ts';

const site = await serveSite({
  '/set': html('Signed in', 'A session cookie was set.', { 'set-cookie': 'session=kept; Path=/; HttpOnly; SameSite=Lax' }),
  '/set-later': html('Signed in again', 'Another session cookie was set.', { 'set-cookie': 'later=kept; Path=/; HttpOnly' }),
  '/read': (request, response) => html(`Cookies: ${request.headers.cookie ?? 'none'}`)(request, response),
});
const savedWindow = (run: string) => JSON.parse(readFileSync(join(run, 'profile', 'session.json'), 'utf8')).window;

try {
  const first = await launchApp();
  await first.client.call(tabsOpen, { url: `${site.origin}/set` });
  await first.client.call(tabsOpen, { url: 'https://example.com' });
  const before = (await first.client.call(tabsList, {})).tabs.map((tab) => tab.url);
  await first.quit();
  const windowBefore = savedWindow(first.run);

  const second = await launchApp({ run: first.run });
  try {
    const after = (await second.client.call(tabsList, {})).tabs.map((tab) => tab.url);
    assert.deepEqual(after, before);
    console.log(`  tabs came back: ${after.join(', ')}`);
    const { tab } = await second.client.call(tabsOpen, { url: `${site.origin}/read` });
    assert.equal(tab.title, 'Cookies: session=kept');
    console.log(`  after the restart the site sees: ${tab.title}`);
    console.log(`  picture: ${await second.windowShot('after-restart')}`);
    // A sign-in made while tabs are not reopened is kept too.
    await second.client.call(settingsSet, { id: 'tabs.restore', value: false });
    await second.client.call(tabsOpen, { url: `${site.origin}/set-later` });
  } finally {
    await second.quit();
  }
  assert.deepEqual(savedWindow(first.run), windowBefore);
  console.log(`  window came back at ${JSON.stringify(windowBefore)}`);

  const third = await launchApp({ run: first.run });
  try {
    const tabs = (await third.client.call(tabsList, {})).tabs;
    assert.ok(!tabs.some((tab) => tab.url.startsWith(site.origin)), 'tabs were not reopened');
    const { tab } = await third.client.call(tabsOpen, { url: `${site.origin}/read` });
    assert.equal(tab.title, 'Cookies: session=kept; later=kept');
    console.log(`  with tabs not reopened, ${tabs.length} tab came up and the site still sees: ${tab.title}`);
  } finally {
    await third.quit();
  }
} finally {
  await site.close();
}
