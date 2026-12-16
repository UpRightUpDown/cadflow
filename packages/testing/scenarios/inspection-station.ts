// The inspection station, a separate app, pairs with a real cadflow for one connection and asks
// for an explicit tab. The person turns it away once, then pairs it; unpairing it and quitting
// cadflow end its contact, it says so, and it pairs again once cadflow is back. Closing it
// unpairs it. In light and dark.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { programsList, programsRevoke } from '@cadflow/contracts/programs';
import { keepPicture } from '../src/evidence.ts';
import { findPage, pressButton, waitFor, type Page } from '../src/devtools.ts';
import { launchApp } from '../src/launcher.ts';

const root = join(import.meta.dirname, '../../..');
const electron = createRequire(import.meta.url)('electron') as string;

// Built once, as `npm run station` does before it starts.
const built = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build', '-w', 'apps/station'], { cwd: root, stdio: 'ignore', shell: process.platform === 'win32' });
assert.equal(built.status, 0, 'The station builds.');

function startStation(userFolder: string, theme: string) {
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-station-'));
  const child = spawn(electron, [join(root, 'apps/station'), '--user-folder', userFolder, '--station-folder', folder, '--remote-debugging-port=0'], {
    env: { ...process.env, CADFLOW_HIDE_WINDOW: '1', CADFLOW_THEME: theme },
    stdio: 'ignore',
  });
  const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));
  return { folder, exited };
}

const text = (page: Page) => page.read<string>('document.body.innerText');
const shows = (page: Page, what: string) => waitFor(`the station to show "${what}"`, async () => (await text(page)).includes(what));

async function picture(page: Page, name: string, theme: string) {
  const { data } = (await page.send('Page.captureScreenshot', { format: 'png' })) as { data: string };
  const pictures = join(tmpdir(), 'cadflow-station-pictures');
  mkdirSync(pictures, { recursive: true });
  const file = join(pictures, `${name}-${theme}.png`);
  writeFileSync(file, Buffer.from(data, 'base64'));
  console.log(`  picture: ${file}`);
  keepPicture(file);
}

// Picks a tab the way a person does from the keyboard: focus the list, then a key.
async function chooseTab(page: Page, title: string) {
  const index = await page.read<number>(`[...document.querySelectorAll('#target option')].findIndex((o) => o.textContent.startsWith(${JSON.stringify(title)}))`);
  assert.ok(index > 0, `The station lists ${title}.`);
  await page.read(`document.getElementById('target').focus()`);
  for (let i = await page.read<number>(`document.getElementById('target').selectedIndex`); i < index; i++) {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
  }
}

for (const theme of ['light', 'dark'] as const) {
  let app = await launchApp({ packages: ['acme.views'], env: { CADFLOW_THEME: theme } });
  const { userFolder, run } = app;
  const station = startStation(userFolder, theme);
  let overlay = await findPage(join(run, 'profile'), 'the overlay page', (url) => url.endsWith('#overlay'));
  const page = await findPage(station.folder, 'the station', (url) => url.endsWith('index.html'));
  try {
    const { tab } = await app.client.call(tabsOpen, { url: 'https://example.com/' });

    // It pairs only when the person asks, and a request turned away stays turned away.
    await shows(page, 'Pair the station with cadflow');
    await picture(page, 'station-not-paired', theme);
    await pressButton(page, 'Ask to pair');
    await waitFor('the request on the Programs screen', () => overlay.read<boolean>(`document.body.innerText.includes('Inspection station asks to pair')`));
    assert.ok(await overlay.read<boolean>(`document.body.innerText.includes('It asks for one connection')`), 'The person sees it asks for one connection.');
    await app.windowShot('station-asks-to-pair');
    await pressButton(overlay, 'Turn away');
    await shows(page, 'cadflow turned the station away');
    assert.equal((await app.client.call(programsList, {})).waiting, null);

    // cadflow takes no request for a few seconds after one is turned away; the station says so and asks nothing.
    await waitFor('cadflow to take requests again', async () => {
      await pressButton(page, 'Ask to pair');
      return (await app.client.call(programsList, {})).waiting !== null || undefined;
    }, 30_000);
    await pressButton(overlay, 'Pair');
    await shows(page, 'Paired with cadflow, act access');
    const [paired] = (await app.client.call(programsList, {})).programs;
    assert.equal(paired?.lasts, 'connection');

    // A tab is on screen, but the station waits for the person to choose one.
    await shows(page, 'Choose a tab to inspect');
    assert.equal(await page.read<string>(`document.getElementById('target').value`), '');
    await picture(page, 'station-choose-a-tab', theme);
    await chooseTab(page, 'Example Domain');
    assert.equal(await page.read<string>(`document.getElementById('target').value`), String(tab.id));
    await shows(page, 'Turn to the chosen view');
    await picture(page, 'station-tools', theme);

    // The person unpairs it in cadflow: its contact ends at once, and it says so.
    await app.client.call(programsRevoke, { id: paired!.id });
    await shows(page, 'Lost contact with cadflow');
    await picture(page, 'station-lost-contact', theme);

    // cadflow quits: the station says it is not running, and offers to pair once it is back.
    await pressButton(page, 'Ask to pair');
    await waitFor('the second request', async () => (await app.client.call(programsList, {})).waiting);
    await pressButton(overlay, 'Pair');
    await shows(page, 'Paired with cadflow');
    overlay.close();
    await app.quit();
    await shows(page, 'cadflow is not running');
    await shows(page, 'cadflow closed');
    app = await launchApp({ run, env: { CADFLOW_THEME: theme } });
    overlay = await findPage(join(run, 'profile'), 'the overlay page', (url) => url.endsWith('#overlay'));
    // The pairing died with the connection; the last cadflow left none behind.
    assert.deepEqual((await app.client.call(programsList, {})).programs, []);
    await shows(page, 'Pair the station with cadflow');
    await pressButton(page, 'Ask to pair');
    await waitFor('the request after the restart', async () => (await app.client.call(programsList, {})).waiting);
    await pressButton(overlay, 'Pair');
    await shows(page, 'Paired with cadflow');
    // Tab ids from before the restart may name other pages now, so nothing stays chosen.
    await shows(page, 'Choose a tab to inspect');

    // Closing the station by its window ends its connection, and cadflow unpairs it.
    void page.read('window.close()').catch(() => {});
    assert.equal(await station.exited, 0);
    await waitFor('cadflow to unpair the closed station', async () => (await app.client.call(programsList, {})).programs.length === 0);
    console.log(`  ${theme}: turned away, paired for one connection, explicit tab, lost contact on unpair and quit, paired again, unpaired on close`);
  } finally {
    page.close();
    overlay.close();
    await app.quit();
  }
}
