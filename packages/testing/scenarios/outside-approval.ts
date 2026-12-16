// A paired program's changes wait for the person, on the scratch document's own branch, in light
// and dark. A program at act access asks first: its change of units waits under the address bar,
// Refuse sends nothing and Allow sends it, and reading never asks. Neither the program nor the
// control file's token can answer for the person, or bind a key that would. Read only, chosen from the palette for this
// document, refuses at once; Always allow here lets the next change through without asking.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall } from '@cadflow/contracts/package';
import { programsList } from '@cadflow/contracts/programs';
import { commandsRun, keysAdd, keysRemove } from '@cadflow/contracts/shell';
import { main } from '@cadflow/control/cli';
import { ControlClient, ControlError } from '@cadflow/control/client';
import { readControlFile } from '@cadflow/control/control-file';
import { findPage, type Page } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { button, press } from '../src/input.ts';
import { poll } from '../src/poll.ts';
import { launchOnshape } from '../src/launcher.ts';
import { logLine, logMark } from '../src/logs.ts';

type Units = { length: string; angle: string; mass: string };

async function pair(userFolder: string, overlay: Page, client: ControlClient): Promise<string> {
  const out: string[] = [];
  const err: string[] = [];
  const pairing = main(['pair', 'Claude Code', '--access', 'act', '--user-folder', userFolder], { out: (t) => out.push(t), err: (t) => err.push(t) });
  await poll('the request to pair', async () => (await client.call(programsList, {})).waiting);
  await press(overlay, button('Pair'));
  assert.equal(await pairing, 0, err.join(''));
  return out.join('').trim();
}

const refusal = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => (error instanceof ControlError ? error.code : String(error)));

for (const theme of ['light', 'dark'] as const) {
  const app = await launchOnshape({ theme });
  const { client, userFolder, document } = app;
  const profile = join(app.run, 'profile');
  const opened: Page[] = [];
  let program: ControlClient | undefined;
  // Whatever fails, quitting deletes the scenario's branch of the scratch document.
  try {
    const overlay = await findPage(profile, 'the overlay page', (url) => url.endsWith('#overlay'));
    opened.push(overlay);
    const shell = await findPage(profile, 'the shell page', (url) => /index\.html#?$/.test(url));
    opened.push(shell);
    const mark = await logMark(client);
    await client.call(tabsOpen, { url: document });
    await logLine(client, 'toolkit: The self-test found everything', mark);
    const { port } = readControlFile(userFolder)!;
    program = await ControlClient.connectTo({ port, token: await pair(userFolder, overlay, client) });
    await client.call(commandsRun, { id: 'screen.close' });

    const units = async () => (await client.call(functionsCall, { id: 'cadflow.document.units' })).result as Units;
    const setUnits = (length: string) => program!.call(functionsCall, { id: 'cadflow.document.setUnits', args: { units: { length } } });
    const barShows = () => shell.read<boolean>(`document.body.innerText.includes('wants to change')`);
    // The palette runs commands through the shell, as the person does.
    const palette = (id: string) => overlay.read(`window.cadflow.call('commands.run', { id: ${JSON.stringify(id)} })`);

    // Reading never asks.
    assert.ok((await program.call(functionsCall, { id: 'cadflow.document.info' })).result);
    assert.equal(await barShows(), false);

    const start = await units();
    const other = start.length === 'millimeter' ? 'inch' : 'millimeter';

    // Asked first: the change waits under the address bar, and nobody but the person can answer.
    const refused = setUnits(other);
    await poll('the approval bar', barShows);
    await app.windowShot('approval-bar');
    assert.equal(await refusal(program.call(commandsRun, { id: 'outside.allow' })), 'not-allowed');
    assert.equal(await refusal(client.call(commandsRun, { id: 'outside.allow' })), 'not-allowed');
    // Nor can either bind a key the person would press anyway, which runs as the person.
    assert.equal(await refusal(program.call(keysAdd, { keys: 'Escape', command: 'outside.allow', inText: true })), 'not-allowed');
    assert.equal(await refusal(client.call(keysAdd, { keys: 'Escape', command: 'outside.allow', inText: true })), 'not-allowed');
    // Nor does it take away a key the person has, such as one they bound to answer.
    assert.equal(await refusal(program.call(keysRemove, { keys: 'Ctrl+T', command: 'tabs.new' })), 'not-allowed');
    await press(shell, button('Refuse'));
    assert.equal((await refused).error?.code, 'refused', JSON.stringify(await refused));
    assert.deepEqual(await units(), start, 'A refused change sends nothing.');
    await poll('the bar to go', async () => !(await barShows()));

    const allowed = setUnits(other);
    await poll('the approval bar', barShows);
    await press(shell, button('Allow'));
    assert.deepEqual((await allowed).result, { ...start, length: other });
    saw(`${theme}: refused, then allowed, a change of length to ${other}; reading never asked`);

    // Read only in this document, chosen from the palette, refuses at once.
    await palette('outside.readHere');
    const readOnly = await setUnits(start.length);
    assert.equal(readOnly.error?.code, 'refused');
    assert.match(readOnly.error?.message ?? '', /may only read this document/);
    assert.equal(await barShows(), false);
    await client.call(commandsRun, { id: 'programs.open' });
    await poll('the choice on the Programs screen', () => overlay.read<boolean>(`document.body.innerText.includes('Changes to your models')`));
    // The choice names the document, not the Part Studio in its tab's title.
    assert.ok(!(await overlay.read<string>('document.body.innerText')).includes(' | '), 'The document is named by its tab title.');
    await app.windowShot('approval-programs');
    await client.call(commandsRun, { id: 'screen.close' });

    // Always allow here lets this change and the next through.
    await palette('outside.askHere');
    const always = setUnits(start.length);
    await poll('the approval bar', barShows);
    await press(shell, button('Always allow here'));
    assert.deepEqual((await always).result, start);
    assert.deepEqual((await setUnits(other)).result, { ...start, length: other });
    assert.deepEqual((await setUnits(start.length)).result, start);
    assert.equal(await barShows(), false);
    saw(`${theme}: read only refused at once; always allow here let the next changes through`);
  } finally {
    await program?.close();
    for (const page of opened) page.close();
    await app.quit();
  }
}
console.log('outside-approval: passed');
