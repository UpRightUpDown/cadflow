// A paired program runs a package's command in a tab it names, while another tab is on screen,
// and follows it as a run. The command runs in the tab named and focus stays put; the tab on screen
// is never used instead. Asking again with the same request id joins the run, a different
// payload is refused, and another caller cannot read it. A command that does not act in a tab, and
// a tab that is not open, are refused before anything runs.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsList, tabsOpen, tabsSwitch } from '@cadflow/contracts/operations';
import { programsList } from '@cadflow/contracts/programs';
import { runsGet, runsList, runsStart } from '@cadflow/contracts/runs';
import { commandsList, commandsRun } from '@cadflow/contracts/shell';
import { main } from '@cadflow/control/cli';
import { ControlClient, ControlError } from '@cadflow/control/client';
import { readControlFile } from '@cadflow/control/control-file';
import { findPage, pressButton, waitFor, type Page } from '../src/devtools.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

const refusal = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => (error instanceof ControlError ? error.code : String(error)));

const app = await launchOnshape({ packages: ['acme.views'], files: { 'packages.json': '{ "on": ["acme.views"] }' } });
const { client, userFolder, document } = app;
const opened: Page[] = [];
let program: ControlClient | undefined;
try {
  const overlay = await findPage(join(app.run, 'profile'), 'the overlay page', (url) => url.endsWith('#overlay'));
  opened.push(overlay);
  const mark = await logMark(client);
  const onshape = (await client.call(tabsOpen, { url: document })).tab.id;
  await logLine(client, 'toolkit: The self-test found everything', mark);
  await waitFor('acme.views to start in the Part Studio', async () => (await client.call(commandsList, { tab: onshape })).commands.find((c) => c.id === 'acme.views.count')?.available === true);
  const other = (await client.call(tabsOpen, { url: 'https://example.com/' })).tab.id;
  const onScreen = async () => (await client.call(tabsList, {})).tabs.find((t) => t.active)?.id;
  assert.equal(await onScreen(), other);

  let token = '';
  const pairing = main(['pair', 'Station', '--access', 'act', '--user-folder', userFolder], { out: (t) => (token += t), err: () => {} });
  await waitFor('the request to pair', async () => (await client.call(programsList, {})).waiting);
  await pressButton(overlay, 'Pair');
  assert.equal(await pairing, 0);
  await client.call(commandsRun, { id: 'screen.close' });
  program = await ControlClient.connectTo({ port: readControlFile(userFolder)!.port, token: token.trim() });

  // The tab on screen cannot run it; the tab named can.
  const count = (list: { commands: { id: string; available: boolean }[] }) => list.commands.find((c) => c.id === 'acme.views.count')?.available;
  assert.equal(count(await program.call(commandsList, {})), false);
  assert.equal(count(await program.call(commandsList, { tab: onshape })), true);
  assert.equal(await refusal(program.call(commandsRun, { id: 'acme.views.count' })), 'not-available');
  console.log(`  acme.views.count can run in tab ${onshape}, not in tab ${other} on screen; untargeted it is refused, never run elsewhere`);

  const { start } = await program.call(runsList, {});
  const asked = { id: 'acme.views.count', tab: onshape, requestId: 'station-1', start };
  const first = await program.call(runsStart, asked);
  assert.equal(first.joined, false);
  const again = await program.call(runsStart, asked);
  assert.deepEqual([again.joined, again.run.id], [true, first.run.id]);
  let done = (await program.call(runsGet, { id: first.run.id, wait: true })).run;
  // Each wait is at most 25 seconds; a cold Part Studio can take longer to count.
  for (let waits = 1; waits < 4 && (done.status === 'starting' || done.status === 'running'); waits++) done = (await program.call(runsGet, { id: first.run.id, wait: true })).run;
  assert.equal(done.status, 'done', JSON.stringify(done));
  const result = done.result as { features: number; part: string };
  assert.ok(result.features >= 3, JSON.stringify(result));
  assert.equal(await onScreen(), other, 'focus stayed on the tab on screen');
  console.log(`  run ${done.id} in tab ${onshape}: ${done.status}, ${result.features} features in ${result.part}; the same request joined it; tab ${other} stayed on screen`);

  assert.equal(await refusal(program.call(runsStart, { ...asked, args: { more: true } })), 'request-conflict');
  assert.equal(await refusal(program.call(runsStart, { ...asked, requestId: 'station-2', start: 'deadbeef' })), 'restarted');
  assert.equal(await refusal(client.call(runsGet, { id: first.run.id })), 'run-not-found');
  assert.deepEqual((await client.call(runsList, {})).runs, []);
  assert.equal(await refusal(program.call(runsStart, { id: 'tabs.new', tab: onshape })), 'not-in-tab');
  assert.equal(await refusal(program.call(runsStart, { id: 'acme.views.count', tab: 999 })), 'tab-not-found');
  assert.equal(await refusal(program.call(commandsRun, { id: 'acme.views.count', tab: 999 })), 'tab-not-found');
  console.log('  a different payload, an earlier start, another caller, a command with no tab and a closed tab are each refused with their own code');

  // The convenience path still runs in the tab on screen.
  await client.call(tabsSwitch, { id: onshape });
  const direct = await program.call(commandsRun, { id: 'acme.views.count' });
  assert.equal((direct.result as { features: number }).features, result.features);
  console.log('  commands.run without a tab still runs in the tab on screen');
} finally {
  await program?.close();
  for (const page of opened) page.close();
  await app.quit();
}
