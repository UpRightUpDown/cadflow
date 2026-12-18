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

// Arms a page on screen to note the first frame it draws in which `condition` holds, once `before`
// has held, as a time this process's Date.now() can be compared with. A message posted from a
// frame's callbacks runs once that frame's rendering is done, so slow work anywhere in the frame
// counts. A hidden page draws no frames, so a page's first frame after it shows is the one that
// shows it. `before`, checked as the page changes or hides, keeps what is on screen now, such as the
// open palette, from ending the wait at once. The page is armed while on screen, before the step
// that hides it: Chromium slows a page out of sight, and on a busy computer it may not run for minutes.
const armDrawn = (page: Page, what: string, before: string, condition: string) =>
  within(
    what,
    page.read<void>(`void (window.cadflowDrawn = new Promise((ready) => {
    const settled = () => (${before}) && (observer.disconnect(), document.removeEventListener('visibilitychange', settled), ready());
    const observer = new MutationObserver(settled);
    observer.observe(document, { subtree: true, childList: true });
    document.addEventListener('visibilitychange', settled);
    settled();
  }).then(() => new Promise((done) => {
    const after = new MessageChannel();
    after.port1.onmessage = () => done(performance.timeOrigin + performance.now());
    const check = () => (${condition}) ? after.port2.postMessage(null) : requestAnimationFrame(check);
    requestAnimationFrame(check);
  })))`),
  );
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
    const painted = await poll('the shell to draw', () =>
      within(
        'the shell to draw',
        shell.read<number>(`new Promise((done) => new PerformanceObserver((list) => {
      const paint = list.getEntriesByName('first-contentful-paint')[0];
      if (paint) done(performance.timeOrigin + paint.startTime);
    }).observe({ type: 'paint', buffered: true }))`),
      ),
    );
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

  // Palette: from its command to the frame that shows its search box. The overlay is on screen only
  // while the palette is open, so it is armed then, for the next opening, and the first opening,
  // the slowest as the overlay's code warms up, is not timed.
  const overlay = await findPage(profile, 'the overlay page', isOverlayPage);
  const paletteShown = `document.querySelector('[cmdk-input]')`;
  await client.call(commandsRun, { id: 'palette.open' });
  await poll('the palette to show', () => within('the palette to show', overlay.read<boolean>(`!!${paletteShown}`)));
  const palette: number[] = [];
  for (let i = 0; i < 9; i++) {
    // Closed once the overlay hides, even if a slowed page handles closing and opening again at once.
    await armDrawn(overlay, 'the open palette to be armed', `document.visibilityState === 'hidden' || !${paletteShown}`, paletteShown);
    await client.call(commandsRun, { id: 'screen.close' });
    const before = Date.now();
    await client.call(commandsRun, { id: 'palette.open' });
    palette.push((await drawn(overlay, 'the palette to draw')) - before);
  }
  await client.call(commandsRun, { id: 'screen.close' });
  overlay.close();
  record('palette', 'palette open', palette);

  const tabHidden = `document.visibilityState === 'hidden'`;
  const tabShown = `document.visibilityState === 'visible'`;
  // Each tab finishes its self-test on screen before the next opens: a hidden tab would stall it.
  // The Part Studio is armed then too, for the first switch back to it.
  let mark = await logMark(client);
  const { tab: studio } = await client.call(tabsOpen, { url: app.document });
  await logLine(client, 'toolkit: The self-test found everything', mark);
  const studioPage = await findPage(profile, 'the Part Studio', (url) => elementIdOf(url) === elementIdOf(app.document));
  await armDrawn(studioPage, 'the Part Studio to be armed', tabHidden, tabShown);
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
    await armDrawn(pages.get(from)!, 'the tab on screen to be armed', tabHidden, tabShown);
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
