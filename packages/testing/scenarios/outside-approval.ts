// A paired program's changes wait for the person, on the scratch document's own branch, in light
// and dark. A program at act access asks first: its rename of a feature waits under the address bar,
// Refuse and Stop what is running send nothing and Allow sends it, and reading never asks. Neither the program nor the
// control file's token can answer for the person, or bind a key that would. Read only, chosen from the palette for this
// document, refuses at once; Always allow here lets the next change through without asking. A delete
// of Main or of the workspace open is refused before the bar shows; one that may go is asked about,
// saying it cannot be undone.
import assert from 'node:assert/strict';
import { basename, join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { functionsCall } from '@cadflow/contracts/package';
import { programsList } from '@cadflow/contracts/programs';
import { commandsList, commandsRun, keysAdd, keysRemove } from '@cadflow/contracts/shell';
import { main } from '@cadflow/control/cli';
import { ControlClient, ControlError } from '@cadflow/control/client';
import { readControlFile } from '@cadflow/control/control-file';
import { workspaceIdOf } from '@cadflow/toolkit/onshape-address';
import { findPage, isOverlayPage, isShellPage, type Page } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { button, press } from '../src/input.ts';
import { poll } from '../src/poll.ts';
import { launchOnshape } from '../src/launcher.ts';

async function pair(userFolder: string, overlay: Page, client: ControlClient): Promise<string> {
  const out: string[] = [];
  const err: string[] = [];
  const pairing = main(['pair', 'Claude Code', '--access', 'act', '--user-folder', userFolder], { out: (t) => out.push(t), err: (t) => err.push(t) });
  await poll('the request to pair', async () => (await client.call(programsList, {})).waiting);
  await press(overlay, button('Pair'));
  assert.equal(await pairing, 0, err.join(''));
  return out.join('').trim();
}

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => (error instanceof ControlError ? error.code : String(error)),
  );

for (const theme of ['light', 'dark'] as const) {
  const app = await launchOnshape({ theme });
  const { client, userFolder, document } = app;
  const profile = join(app.run, 'profile');
  const opened: Page[] = [];
  let program: ControlClient | undefined;
  let spare: string | undefined;
  // Whatever fails, quitting deletes the scenario's branch of the scratch document.
  try {
    const overlay = await findPage(profile, 'the overlay page', isOverlayPage);
    opened.push(overlay);
    const shell = await findPage(profile, 'the shell page', isShellPage);
    opened.push(shell);
    await client.call(tabsOpen, { url: document });
    const { port } = readControlFile(userFolder)!;
    program = await ControlClient.connectTo({ port, token: await pair(userFolder, overlay, client) });
    await client.call(commandsRun, { id: 'screen.close' });

    // A rename is a step, so it waits for the person; naming the feature back takes it back.
    const [first] = (await client.call(functionsCall, { id: 'cadflow.partStudio.features' })).result as { id: string; name: string }[];
    assert.ok(first, 'The branch starts with features.');
    const nameNow = async () =>
      ((await client.call(functionsCall, { id: 'cadflow.partStudio.features' })).result as { id: string; name: string }[]).find((f) => f.id === first.id)?.name;
    const rename = (name: string) => program!.call(functionsCall, { id: 'cadflow.partStudio.change', args: { changes: [{ rename: first.id, name }] } });
    const barShows = () => shell.read<boolean>(`document.body.innerText.includes('wants to change')`);
    // The palette runs commands through the shell, as the person does.
    const palette = (id: string) => overlay.read(`window.cadflow.call('commands.run', { id: ${JSON.stringify(id)} })`);

    // Reading never asks.
    assert.ok((await program.call(functionsCall, { id: 'cadflow.document.info' })).result);
    assert.equal(await barShows(), false);

    const start = first.name;
    const other = `${start} renamed`;

    // Asked first: the change waits under the address bar, and nobody but the person can answer.
    const refused = rename(other);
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
    assert.equal(await nameNow(), start, 'A refused change sends nothing.');
    await poll('the bar to go', async () => !(await barShows()));

    // Stop takes the question back, so nobody can allow the change any more.
    const stopped = rename(other);
    await poll('the approval bar', barShows);
    await poll('Stop what is running', async () => (await client.call(commandsList, {})).commands.find(({ id }) => id === 'app.stop')?.available);
    await palette('app.stop');
    assert.equal((await stopped).error?.code, 'canceled', JSON.stringify(await stopped));
    await poll('the bar to go', async () => !(await barShows()));
    assert.equal(await nameNow(), start, 'A change stopped before the answer sends nothing.');
    saw(`${theme}: Stop what is running took back a rename that waited, and its bar`);

    const allowed = rename(other);
    await poll('the approval bar', barShows);
    await press(shell, button('Allow'));
    assert.ok((await allowed).result, JSON.stringify(await allowed));
    assert.equal(await nameNow(), other);
    saw(`${theme}: refused, then allowed, a rename of ${start} to ${other}; reading never asked`);

    // A delete that would be refused is refused before the bar shows, with the reason, so Always
    // allow here can never be given for it: Main, and the workspace open in the tab.
    const home = workspaceIdOf(document)!;
    const listed = (await client.call(functionsCall, { id: 'cadflow.document.workspaces' })).result as { id: string; name: string }[];
    const remove = (workspace: string) => program!.call(functionsCall, { id: 'cadflow.document.deleteWorkspace', args: { workspace } });
    const mainRefused = await remove(listed.find((w) => w.name === 'Main')!.id);
    assert.equal(mainRefused.error?.code, 'not-allowed', JSON.stringify(mainRefused));
    const openRefused = await remove(home);
    assert.equal(openRefused.error?.code, 'wrong-place', JSON.stringify(openRefused));
    assert.equal(await barShows(), false);
    saw(`${theme}: deleting Main: ${mainRefused.error?.message} Deleting the open workspace: ${openRefused.error?.message} No bar showed.`);
    // One that may go is asked about, and the bar says it cannot be undone.
    const branched = await client.call(functionsCall, {
      id: 'cadflow.document.branch',
      args: { version: app.startVersion, name: `scenario ${basename(app.run)} spare` },
    });
    spare = (branched.result as { workspaceId: string }).workspaceId;
    await client.call(functionsCall, { id: 'cadflow.document.switchWorkspace', args: { workspace: home } });
    const asked = remove(spare);
    await poll('the approval bar', barShows);
    assert.ok(await shell.read<boolean>(`document.body.innerText.includes('Cannot be undone: delete the workspace')`));
    await app.windowShot('approval-delete');
    await press(shell, button('Refuse'));
    assert.equal((await asked).error?.code, 'refused');
    saw(`${theme}: deleting a branch that may go asked first, saying it cannot be undone`);

    // Read only in this document, chosen from the palette, refuses at once.
    await palette('outside.readHere');
    const readOnly = await rename(start);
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
    const always = rename(start);
    await poll('the approval bar', barShows);
    await press(shell, button('Always allow here'));
    assert.ok((await always).result, JSON.stringify(await always));
    assert.ok((await rename(other)).result);
    assert.ok((await rename(start)).result);
    assert.equal(await nameNow(), start);
    assert.equal(await barShows(), false);
    saw(`${theme}: read only refused at once; always allow here let the next changes through`);
  } finally {
    // The spare branch goes, as the person's own delete, from the run's branch, which a failed step
    // may have left the tab out of.
    if (spare) {
      await client.call(functionsCall, { id: 'cadflow.document.switchWorkspace', args: { workspace: workspaceIdOf(document)! } }).catch(() => undefined);
      const gone = await client
        .call(functionsCall, { id: 'cadflow.document.deleteWorkspace', args: { workspace: spare } })
        .catch((error: Error) => ({ error }));
      if (gone.error) console.error(`  could not delete the branch ${spare}: ${gone.error.message}`);
    }
    await program?.close();
    for (const page of opened) page.close();
    await app.quit();
  }
}
console.log('outside-approval: passed');
