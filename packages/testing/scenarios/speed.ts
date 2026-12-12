// How fast cadflow feels: the app starting, the palette opening, a tab switching and a command
// answering, each timed several times against its target. The median is checked, so one slow
// frame on a busy computer does not fail the run, and a change that slows every try does.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { commandsRun } from '@cadflow/contracts/shell';
import { findPage, type Page } from '../src/devtools.ts';
import { launchApp, launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

/** The most each may take, in milliseconds, at the median. */
const targets = {
  start: 2500,
  palette: 50,
  tabSwitch: 50,
  command: 50,
};

const measured: Record<string, number> = {};
const record = (name: keyof typeof targets, what: string, times: number[]) => {
  const median = times.toSorted((a, b) => a - b)[Math.floor(times.length / 2)]!;
  measured[name] = median;
  console.log(`  ${what}: median ${Math.round(median)} ms, target ${targets[name]} ms (each try: ${times.map(Math.round).join(', ')})`);
};

// Arms the page to note the start of the first frame it draws once `condition` holds, as a time
// this process's Date.now() can be compared with. A hidden page draws no frames, so a tab's first
// frame after it shows is the one that shows it.
const armDrawn = (page: Page, condition: string) =>
  page.read<void>(`void (window.cadflowDrawn = new Promise((done) => {
    const check = () => (${condition}) ? done(performance.timeOrigin + performance.now()) : requestAnimationFrame(check);
    requestAnimationFrame(check);
  }))`);
const drawn = (page: Page) => page.read<number>('window.cadflowDrawn');
const element = (address: string) => address.split('/e/')[1]!;

// Start: from starting the app to the shell's first frame with something in it.
const starts: number[] = [];
for (let i = 0; i < 5; i++) {
  const before = Date.now();
  const app = await launchApp({ devtools: true });
  try {
    const shell = await findPage(join(app.run, 'profile'), 'the shell page', (url) => /index\.html#?$/.test(url));
    const painted = await shell.read<number>(`new Promise((done) => new PerformanceObserver((list) => {
      const paint = list.getEntriesByName('first-contentful-paint')[0];
      if (paint) done(performance.timeOrigin + paint.startTime);
    }).observe({ type: 'paint', buffered: true }))`);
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
  const overlay = await findPage(profile, 'the overlay page', (url) => url.endsWith('index.html#overlay'));
  const palette: number[] = [];
  for (let i = 0; i < 10; i++) {
    await armDrawn(overlay, `document.querySelector('[cmdk-input]')`);
    const before = Date.now();
    await client.call(commandsRun, { id: 'palette.open' });
    palette.push((await drawn(overlay)) - before);
    await client.call(commandsRun, { id: 'screen.close' });
  }
  overlay.close();
  record('palette', 'palette open', palette);

  // Each tab finishes its self-test on screen before the next opens: a hidden tab would stall it.
  let mark = await logMark(client);
  const { tab: studio } = await client.call(tabsOpen, { url: app.document });
  await logLine(client, 'toolkit: The self-test found everything', mark);
  mark = await logMark(client);
  const { tab: assembly } = await client.call(tabsOpen, { url: app.assembly });
  await logLine(client, 'toolkit: The self-test found everything', mark);
  const pages = new Map([
    [studio.id, await findPage(profile, 'the Part Studio', (url) => url.includes(element(app.document)))],
    [assembly.id, await findPage(profile, 'the Assembly', (url) => url.includes(element(app.assembly)))],
  ]);

  // Tab switch: from switching between the two Onshape tabs to the first frame of the one shown.
  const switches: number[] = [];
  for (let i = 0; i < 20; i++) {
    const to = i % 2 === 0 ? studio.id : assembly.id;
    const page = pages.get(to)!;
    await armDrawn(page, `document.visibilityState === 'visible'`);
    const before = Date.now();
    await client.call(tabsSwitch, { id: to });
    switches.push((await drawn(page)) - before);
  }
  for (const page of pages.values()) page.close();
  record('tabSwitch', 'tab switch', switches);

  // Command: a package's command that reads the Part Studio, from running it to its answer.
  await client.call(tabsSwitch, { id: studio.id });
  const commands: number[] = [];
  for (let i = 0; i < 10; i++) {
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
  missed.map(([name, target]) => `${name}: ${Math.round(measured[name]!)} ms, target ${target} ms`),
  [],
  'cadflow missed a speed target.',
);
