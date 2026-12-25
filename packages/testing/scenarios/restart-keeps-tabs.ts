// Quit and start again: the tabs and a sign-in cookie come back, and the window's saved size and
// place are kept. The run works off screen, so the place saved before it is the place after it.
// The cookie is a session cookie, the kind Onshape's sign-in uses, which Chromium drops at quit.
// With "Reopen tabs at start" off, the tabs stay closed and the sign-in is still kept.
// A tab brought back but not yet shown has no page, so what reads a page fails there until the tab
// is switched to. Only a function call loads the page itself, and leaves the screen as it is.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tabsList, tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { functionsCall, toolkitChecks } from '@cadflow/contracts/package';
import { packagesEval } from '@cadflow/contracts/package-dev';
import { settingsSet } from '@cadflow/contracts/shell';
import { ControlError } from '@cadflow/control/client';
import { saw } from '../src/evidence.ts';
import { launchApp } from '../src/launcher.ts';
import { html, serveSite } from '../src/site.ts';

const site = await serveSite({
  '/set': html('Signed in', 'A session cookie was set.', { 'set-cookie': 'session=kept; Path=/; HttpOnly; SameSite=Lax' }),
  '/set-later': html('Signed in again', 'Another session cookie was set.', { 'set-cookie': 'later=kept; Path=/; HttpOnly' }),
  '/read': (request, response) => html(`Cookies: ${request.headers.cookie ?? 'none'}`)(request, response),
});
const savedWindow = (run: string) => JSON.parse(readFileSync(join(run, 'profile', 'session.json'), 'utf8')).window;

try {
  const run = mkdtempSync(join(tmpdir(), 'cadflow-scenario-'));
  const windowBefore = { bounds: { x: 120, y: 90, width: 1100, height: 700 }, maximized: false };
  mkdirSync(join(run, 'profile'));
  writeFileSync(join(run, 'profile', 'session.json'), JSON.stringify({ window: windowBefore, tabs: [], active: 0 }));
  const first = await launchApp({ run });
  let before: string[];
  try {
    await first.client.call(tabsOpen, { url: `${site.origin}/set` });
    await first.client.call(tabsOpen, { url: 'https://example.com' });
    before = (await first.client.call(tabsList, {})).tabs.map((tab) => tab.url);
  } finally {
    await first.quit();
  }
  assert.deepEqual(savedWindow(first.run), windowBefore);

  const second = await launchApp({ run: first.run });
  try {
    const after = (await second.client.call(tabsList, {})).tabs.map((tab) => tab.url);
    assert.deepEqual(after, before);
    saw(`tabs came back: ${after.join(', ')}`);
    const unshown = (await second.client.call(tabsList, {})).tabs.find((t) => !t.active)!.id;
    const inPage = {
      'toolkit.checks': () => second.client.call(toolkitChecks, { id: unshown }),
      'packages.eval': () => second.client.call(packagesEval, { id: 'acme', code: 'return 1;', tab: unshown }),
    };
    for (const [name, call] of Object.entries(inPage)) {
      const refused = await call().then(
        () => null,
        (error: unknown) => error,
      );
      assert.ok(
        refused instanceof ControlError && refused.code === 'not-available' && refused.message === 'That tab has no page yet: switch to it first.',
        `${name}: ${String(refused)}`,
      );
      saw(`${name} in a tab not shown yet: ${refused.code}: ${refused.message}`);
    }
    // Its page is Onshape's list of documents or the sign-in page, so the call gets as far as finding no document.
    await assert.rejects(second.client.call(functionsCall, { id: 'cadflow.document.info', tab: unshown }), /The tab you named is not an Onshape document/);
    const { tabs } = await second.client.call(tabsList, {});
    assert.ok(!tabs.find(({ id }) => id === unshown)!.active);
    assert.equal((await second.client.call(toolkitChecks, { id: unshown })).place, 'none');
    saw('functions.call loaded the page of a tab not shown yet, which stayed out of sight');
    await second.client.call(tabsSwitch, { id: unshown });
    const checks = await second.client.call(toolkitChecks, { id: unshown });
    saw(`switched to it, toolkit.checks answers: place ${checks.place}`);
    const { tab } = await second.client.call(tabsOpen, { url: `${site.origin}/read` });
    assert.equal(tab.title, 'Cookies: session=kept');
    saw(`after the restart the site sees: ${tab.title}`);
    await second.windowShot('after-restart');
    // A sign-in made while tabs are not reopened is kept too.
    await second.client.call(settingsSet, { id: 'tabs.restore', value: false });
    await second.client.call(tabsOpen, { url: `${site.origin}/set-later` });
  } finally {
    await second.quit();
  }
  assert.deepEqual(savedWindow(first.run), windowBefore);
  saw(`window came back at ${JSON.stringify(windowBefore)}`);

  const third = await launchApp({ run: first.run });
  try {
    const tabs = (await third.client.call(tabsList, {})).tabs;
    assert.ok(!tabs.some((tab) => tab.url.startsWith(site.origin)), 'tabs were not reopened');
    const { tab } = await third.client.call(tabsOpen, { url: `${site.origin}/read` });
    assert.equal(tab.title, 'Cookies: session=kept; later=kept');
    saw(`with tabs not reopened, ${tabs.length} tab came up and the site still sees: ${tab.title}`);
  } finally {
    await third.quit();
  }
} finally {
  await site.close();
}
