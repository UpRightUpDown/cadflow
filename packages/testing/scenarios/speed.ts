// How fast cadflow feels: the app starting, the palette opening, a tab switching and a command
// answering, each timed several times against its target. The median is checked, so one slow
// frame on a busy computer does not fail the run, and a change that slows every try does.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { commandsRun } from '@cadflow/contracts/shell';
import { elementIdOf } from '@cadflow/toolkit/onshape-address';
import { findPage, isOverlayPage, isShellPage, type Page } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { poll } from '../src/poll.ts';
import { launchApp, launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

/**
 * The most each may take, in milliseconds, at the median: the targets on the Goals page
 * (apps/docs/src/content/docs/goals.mdoc), so change both together. A command here is a read
 * through outside control, there and back.
 */
const targets = {
  start: 1000,
  palette: 32,
  tabSwitch: 16,
  command: 10,
};

const measured: Record<string, number> = {};
const record = (name: keyof typeof targets, what: string, times: number[]) => {
  const median = times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)]!;
  measured[name] = median;
  saw(`${what}: median ${Math.round(median)} ms, target ${targets[name]} ms (each try: ${times.map(Math.round).join(', ')})`);
};

// A wait inside a page that never comes true would hang the run without a word; this names it.
const within = <T>(what: string, wait: Promise<T>, ms = 10_000): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Error(`Gave up waiting for ${what}.`)), ms)));
  return Promise.race([wait, late]).finally(() => clearTimeout(timer));
};

// Arms the page to note when it has drawn the first frame in which `condition` holds, as a time
// this process's Date.now() can be compared with. A message posted from a frame's callbacks runs
// once that frame's rendering is done, so slow work anywhere in the frame counts.
// It first waits for `before` to hold, re-checked as the page changes, so what is left of the last
// try, such as the closed palette's box before it unmounts, cannot end this one at once.
const armDrawn = (page: Page, what: string, before: string, condition: string) =>
  within(what, page.read<void>(`new Promise((ready) => {
    const settled = () => (${before}) && (observer.disconnect(), ready());
    const observer = new MutationObserver(settled);
    observer.observe(document, { subtree: true, childList: true });
    settled();
  }).then(() => void (window.cadflowDrawn = new Promise((done) => {
    const after = new MessageChannel();
    after.port1.onmessage = () => done(performance.timeOrigin + performance.now());
    const check = () => (${condition}) ? after.port2.postMessage(null) : requestAnimationFrame(check);
    requestAnimationFrame(check);
  })))`));
// Arms a tab's page, while it is on screen, to note as armDrawn does the first frame it draws once it
// has hidden and shown again. A hidden page draws no frames, so that frame is the one that shows it.
// Only a page on screen is read: Chromium slows one out of sight, and on a busy computer it may not
// run for minutes.
const armShown = (page: Page) =>
  within('the tab on screen to be armed', page.read<void>(`void (window.cadflowDrawn = new Promise((done) => {
    let hid = false;
    const changed = () => {
      if (document.visibilityState === 'hidden') return void (hid = true);
      if (!hid) return;
      document.removeEventListener('visibilitychange', changed);
      const after = new MessageChannel();
      after.port1.onmessage = () => done(performance.timeOrigin + performance.now());
      requestAnimationFrame(() => after.port2.postMessage(null));
    };
    document.addEventListener('visibilitychange', changed);
  }))`));
const drawn = (page: Page, what: string) => within(what, page.read<number>('window.cadflowDrawn'));

// Start: from starting the app to the shell's first frame with something in it.
const starts: number[] = [];
for (let i = 0; i < 5; i++) {
  const before = Date.now();
  const app = await launchApp();
  try {
    const shell = await findPage(join(app.run, 'profile'), 'the shell page', isShellPage);
    // The page can be found while it is still loading, which ends a read sent to it; the paint is
    // kept in the page's timeline, so reading again loses nothing.
    const painted = await poll('the shell to draw', () => within('the shell to draw', shell.read<number>(`new Promise((done) => new PerformanceObserver((list) => {
      const paint = list.getEntriesByName('first-contentful-paint')[0];
      if (paint) done(performance.timeOrigin + paint.startTime);
    }).observe({ type: 'paint', buffered: true }))`)));
    shell.close();
    starts.push(painted - before);
  } finally {
    await app.quit();
  }
}
record('start', 'start to the shell drawn', starts);

const app = await launchOnshape({ packages: ['acme.blocks'], files: { 'packages.json': '{ "on": ["acme.blocks"] }\n' } });
const { client } = app;
try {
  const profile = join(app.run, 'profile');

  // Palette: from its command to the frame that shows its search box. The first opening is the
  // slowest, as the overlay's code warms up.
  const overlay = await findPage(profile, 'the overlay page', isOverlayPage);
  const palette: number[] = [];
  for (let i = 0; i < 9; i++) {
    await armDrawn(overlay, 'the last palette to close', `!document.querySelector('[cmdk-input]')`, `document.querySelector('[cmdk-input]')`);
    const before = Date.now();
    await client.call(commandsRun, { id: 'palette.open' });
    palette.push((await drawn(overlay, 'the palette to draw')) - before);
    await client.call(commandsRun, { id: 'screen.close' });
  }
  overlay.close();
  record('palette', 'palette open', palette);

  // Each tab finishes its self-test on screen before the next opens: a hidden tab would stall it.
  // The Part Studio is armed then too, for the first switch back to it.
  let mark = await logMark(client);
  const { tab: studio } = await client.call(tabsOpen, { url: app.document });
  await logLine(client, 'toolkit: The self-test found everything', mark);
  const studioPage = await findPage(profile, 'the Part Studio', (url) => elementIdOf(url) === elementIdOf(app.document));
  await armShown(studioPage);
  mark = await logMark(client);
  const { tab: assembly } = await client.call(tabsOpen, { url: app.assembly });
  await logLine(client, 'toolkit: The self-test found everything', mark);
  const pages = new Map([
    [studio.id, studioPage],
    [assembly.id, await findPage(profile, 'the Assembly', (url) => elementIdOf(url) === elementIdOf(app.assembly))],
  ]);

  // Tab switch: from switching between the two Onshape tabs to the first frame of the one shown. The
  // tab on screen is armed before it hides, for the switch back to it.
  const switches: number[] = [];
  for (let i = 0; i < 19; i++) {
    const [to, from] = i % 2 === 0 ? [studio.id, assembly.id] : [assembly.id, studio.id];
    await armShown(pages.get(from)!);
    const before = Date.now();
    await client.call(tabsSwitch, { id: to });
    switches.push((await drawn(pages.get(to)!, 'the tab to draw')) - before);
  }
  for (const page of pages.values()) page.close();
  record('tabSwitch', 'tab switch', switches);

  // Command: a package's command that reads the Part Studio, from running it to its answer.
  await client.call(tabsSwitch, { id: studio.id });
  const commands: number[] = [];
  for (let i = 0; i < 9; i++) {
    const before = performance.now();
    const { result } = await client.call(commandsRun, { id: 'acme.blocks.list' });
    commands.push(performance.now() - before);
    assert.ok(Array.isArray(result) && result.length > 0, "The command read the Part Studio's features.");
  }
  record('command', 'command answers', commands);
} finally {
  await app.quit();
}

const missed = Object.entries(targets).filter(([name, target]) => measured[name]! > target);
assert.deepEqual(
  missed.map(([name, target]) => `${name}: ${measured[name]!.toFixed(1)} ms, target ${target} ms`),
  [],
  'cadflow missed a speed target.',
);
