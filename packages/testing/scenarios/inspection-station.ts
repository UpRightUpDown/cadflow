// The inspection station, a separate app, pairs with a real cadflow for one connection and asks
// for an explicit target. The person turns it away once, then pairs it. It runs a typed tool in
// cadflow itself, shows the fields cadflow refuses, and shows a tool refused in a tab it does not
// fit. Unpairing it and quitting cadflow end its contact, it says so, and it pairs again once
// cadflow is back. Closing it unpairs it. In light and dark.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesTurnOn } from '@cadflow/contracts/package';
import { programsList, programsRevoke } from '@cadflow/contracts/programs';
import { testRunVariable, type TestRun } from '@cadflow/contracts/test-run';
import { findPage, isOverlayPage, Page } from '../src/devtools.ts';
import { keepPicture, saw } from '../src/evidence.ts';
import { button, key, press, typeText } from '../src/input.ts';
import { poll, Stop } from '../src/poll.ts';
import { launchApp } from '../src/launcher.ts';

const root = join(import.meta.dirname, '../../..');
// The station's own Electron, as `npm run station` starts it.
const electron = createRequire(join(root, 'apps/station/package.json'))('electron') as string;

// Built once, as `npm run station` does before it starts.
const built = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build', '-w', 'apps/station'], {
  cwd: root,
  stdio: 'ignore',
  shell: process.platform === 'win32',
});
assert.equal(built.status, 0, 'The station builds.');

function startStation(userFolder: string, theme: 'light' | 'dark') {
  const folder = mkdtempSync(join(tmpdir(), 'cadflow-station-'));
  // Off screen and drawing while covered, as cadflow launch starts cadflow itself.
  const child = spawn(
    electron,
    [
      join(root, 'apps/station'),
      '--user-folder',
      userFolder,
      '--station-folder',
      folder,
      '--remote-debugging-port=0',
      '--disable-features=CalculateNativeWinOcclusion',
    ],
    {
      env: { ...process.env, [testRunVariable]: JSON.stringify({ hidden: true, theme } satisfies TestRun) },
      stdio: 'ignore',
    },
  );
  const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));
  return { folder, exited, running: () => child.exitCode === null && child.signalCode === null, stop: () => child.kill() };
}

const text = (page: Page) => page.read<string>('document.body.innerText');
const shows = (page: Page, what: string) => poll(`the station to show "${what}"`, async () => (await text(page)).includes(what));

async function picture(page: Page, name: string, theme: string) {
  const { data } = (await page.send('Page.captureScreenshot', { format: 'png' })) as { data: string };
  const pictures = join(tmpdir(), 'cadflow-station-pictures');
  mkdirSync(pictures, { recursive: true });
  const file = join(pictures, `${name}-${theme}.png`);
  writeFileSync(file, Buffer.from(data, 'base64'));
  console.log(`  picture: ${file}`);
  keepPicture(file);
}

// Picks a target the way a person does from the keyboard: focus the list, then a key.
async function chooseTarget(page: Page, title: string) {
  const index = await page.read<number>(
    `[...document.querySelectorAll('#target option')].findIndex((o) => o.textContent.startsWith(${JSON.stringify(title)}))`,
  );
  assert.ok(index > 0, `The station lists ${title}.`);
  await page.read(`document.getElementById('target').focus()`);
  const from = await page.read<number>(`document.getElementById('target').selectedIndex`);
  for (let i = 0; i < Math.abs(index - from); i++) await key(page, index > from ? 'ArrowDown' : 'ArrowUp');
}

// Presses the tool whose name starts with `title`, which may say it is not here now.
const pressTool = (page: Page, title: string) => press(page, `//nav//button[starts-with(normalize-space(.), ${JSON.stringify(title)})]`);

// Types into a box as a person does: put the caret in it, select what is there, type over it.
async function typeInto(page: Page, id: string, typed: string) {
  await page.read(`(() => { const box = document.getElementById(${JSON.stringify(id)}); box.focus(); box.select(); })()`);
  await typeText(page, typed);
}

for (const theme of ['light', 'dark'] as const) {
  let app = await launchApp({ packages: ['acme.typed'], theme });
  const { userFolder, run } = app;
  const station = startStation(userFolder, theme);
  let overlay: Page;
  let page: Page;
  try {
    overlay = await findPage(join(run, 'profile'), 'the overlay page', isOverlayPage);
    // The station's page is read only once it has parsed past its <title>: read from the moment its
    // target appeared, it took 17 to 25 s to load. DevTools' list tells the title without reading it.
    let listed: { type: string; url: string; title: string; webSocketDebuggerUrl: string }[] = [];
    const target = await poll(
      () => `the station to load. DevTools listed: ${listed.map((each) => `${each.url} "${each.title}"`).join(', ') || 'nothing'}`,
      async () => {
        if (!station.running()) throw new Stop('The station closed before its page loaded.');
        const [port] = readFileSync(join(station.folder, 'DevToolsActivePort'), 'utf8').split('\n');
        const answer = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) });
        listed = (await answer.json()) as typeof listed;
        return listed.find((each) => each.type === 'page' && each.url.endsWith('index.html') && each.title === 'Inspection station');
      },
    );
    page = await Page.open(target.webSocketDebuggerUrl);
  } catch (error) {
    // With no page to close its window by, the station is stopped; it keeps no session to lose.
    station.stop();
    await app.quit().catch(() => {});
    throw error;
  }
  try {
    const { tab } = await app.client.call(tabsOpen, { url: 'https://example.com/' });
    // A package with host code starts off until someone turns it on.
    await app.client.call(packagesTurnOn, { id: 'acme.typed' });

    // It pairs only when the person asks, and a request turned away stays turned away.
    await shows(page, 'Pair the station with cadflow');
    await picture(page, 'station-not-paired', theme);
    await press(page, button('Ask to pair'));
    await poll('the request on the Programs screen', () => overlay.read<boolean>(`document.body.innerText.includes('Inspection station asks to pair')`));
    assert.ok(await overlay.read<boolean>(`document.body.innerText.includes('It asks for one connection')`), 'The person sees it asks for one connection.');
    await app.windowShot('station-asks-to-pair');
    await press(overlay, button('Turn away'));
    await shows(page, 'cadflow turned the station away');
    assert.equal((await app.client.call(programsList, {})).waiting, null);

    // cadflow takes no request for a few seconds after one is turned away; the station says so and asks nothing.
    await poll(
      'cadflow to take requests again',
      async () => {
        if ((await app.client.call(programsList, {})).waiting !== null) return true;
        // Pressed only while it shows: once the station asks, the button waits for cadflow's answer.
        if (await page.read<boolean>(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Ask to pair')`))
          await press(page, button('Ask to pair'));
        return undefined;
      },
      30_000,
    );
    await press(overlay, button('Pair'));
    await shows(page, 'Paired with cadflow, act access');
    const [paired] = (await app.client.call(programsList, {})).programs;
    assert.equal(paired?.lasts, 'connection');
    await poll('the paired row on the Programs screen', () => overlay.read<boolean>(`document.body.innerText.includes('until it disconnects')`));
    await app.windowShot('station-paired-row');

    // A tab is on screen, but the station waits for the person to choose a target.
    await shows(page, 'Choose what to inspect');
    assert.equal(await page.read<string>(`document.getElementById('target').value`), '');
    await picture(page, 'station-choose-a-target', theme);

    // A tool that needs no tab runs in cadflow itself, with cadflow filling the defaults left empty.
    await chooseTarget(page, 'cadflow itself');
    await pressTool(page, 'Find short edges');
    await shows(page, 'Left empty, it is 2.');
    await typeInto(page, 'arg-lengths', '0.31, 0.5, 1.9, 2');
    await press(page, button('Run Find short edges'));
    await shows(page, 'Done');
    assert.deepEqual(await page.read<string[]>(`[...document.querySelectorAll('[aria-label="Result"] li')].map((li) => li.textContent)`), [
      '0.31',
      '0.5',
      '1.9',
    ]);
    await picture(page, 'station-run-done', theme);

    // cadflow fails a run whose arguments do not fit before its command runs, and what it says of
    // each field shows under that field.
    await typeInto(page, 'arg-lengths', '1, two');
    await press(page, button('Run Find short edges'));
    await shows(page, '(invalid-args)');
    assert.equal(await page.read<string>(`document.getElementById('arg-lengths').getAttribute('aria-invalid')`), 'true');
    assert.match(await page.read<string>(`document.getElementById('arg-lengths-error').textContent`), /^Item 2: /);
    await picture(page, 'station-invalid-args', theme);

    // In a web tab, a Part Studio tool is listed as not here, and cadflow refuses it.
    await chooseTarget(page, 'Example Domain');
    assert.equal(await page.read<string>(`document.getElementById('target').value`), String(tab.id));
    await shows(page, 'Not here now');
    await pressTool(page, 'Count the selected edges');
    await press(page, button('Run Count the selected edges'));
    await shows(page, '(not-available)');
    await picture(page, 'station-refused', theme);

    // The person unpairs it in cadflow: its contact ends at once, and it says so.
    await app.client.call(programsRevoke, { id: paired!.id });
    await shows(page, 'Lost contact with cadflow');
    await picture(page, 'station-lost-contact', theme);

    // cadflow quits: the station says it is not running, and offers to pair once it is back.
    await press(page, button('Ask to pair'));
    await poll('the second request', async () => (await app.client.call(programsList, {})).waiting);
    await press(overlay, button('Pair'));
    await shows(page, 'Paired with cadflow');
    overlay.close();
    await app.quit();
    await shows(page, 'cadflow is not running');
    await shows(page, 'cadflow closed');
    app = await launchApp({ run, theme });
    overlay = await findPage(join(run, 'profile'), 'the overlay page', isOverlayPage);
    // The pairing died with the connection; the last cadflow left none behind.
    assert.deepEqual((await app.client.call(programsList, {})).programs, []);
    await shows(page, 'Pair the station with cadflow');
    await press(page, button('Ask to pair'));
    await poll('the request after the restart', async () => (await app.client.call(programsList, {})).waiting);
    await press(overlay, button('Pair'));
    await shows(page, 'Paired with cadflow');
    // Tab ids from before the restart may name other pages now, so nothing stays chosen.
    await shows(page, 'Choose what to inspect');

    // Closing the station by its window ends its connection, and cadflow unpairs it.
    void page.read('window.close()').catch(() => {});
    assert.equal(await station.exited, 0);
    await poll('cadflow to unpair the closed station', async () => (await app.client.call(programsList, {})).programs.length === 0);
    saw(
      `${theme}: turned away, paired for one connection, ran a typed tool in cadflow, field errors, a refusal in a tab, lost contact on unpair and quit, paired again, unpaired on close`,
    );
  } catch (error) {
    // What each side showed when it failed, to read the failure by.
    console.log(`  the station showed: ${JSON.stringify(await text(page).catch(() => '?'))}`);
    await picture(page, 'station-failed', theme).catch(() => {});
    await app.windowShot('station-failed').catch(() => {});
    throw error;
  } finally {
    // A failed run closes the station by its window too, so no station outlives the scenario.
    if (station.running()) await page.read('window.close()').catch(() => {});
    page.close();
    overlay.close();
    await app.quit();
  }
}
