// Pairing an outside program, in light and dark: `cadflow pair` puts the request on the Programs
// screen, the person presses Pair, and the program calls with its own token at its own access, no
// more. It shows on the screen with when it last acted; unpairing shuts it out at once; a program
// turned away is told so; and no program can approve a request itself.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { programsApprove, programsDecline, programsList, programsRevoke } from '@cadflow/contracts/programs';
import { main } from '@cadflow/control/cli';
import { ControlClient, ControlError } from '@cadflow/control/client';
import { readControlFile } from '@cadflow/control/control-file';
import { findPage, isOverlayPage } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { button, press } from '../src/input.ts';
import { poll } from '../src/poll.ts';
import { launchApp } from '../src/launcher.ts';

async function cli(...argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, { out: (t) => out.push(t), err: (t) => err.push(t) });
  return { code, out: out.join(''), err: err.join('') };
}

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => (error instanceof ControlError ? error.code : String(error)),
  );

for (const theme of ['light', 'dark'] as const) {
  const app = await launchApp({ theme });
  const { client, userFolder } = app;
  // A run that cannot reach the overlay still closes its app.
  const overlay = await findPage(join(app.run, 'profile'), 'the overlay page', isOverlayPage).catch(async (error: unknown) => {
    await app.quit().catch(() => undefined);
    throw error;
  });
  try {
    await client.call(tabsOpen, { url: 'https://example.com/' });
    const { port } = readControlFile(userFolder)!;

    // The request waits on the Programs screen, which opens for it.
    const pairing = cli('pair', 'Bill of materials script', '--access', 'read', '--user-folder', userFolder);
    const waiting = await poll('the request to pair', async () => (await client.call(programsList, {})).waiting);
    assert.deepEqual(waiting, { name: 'Bill of materials script', access: 'read' });
    // A program cannot approve it, not even one holding the control file's token.
    assert.equal(await refusal(client.call(programsApprove, {})), 'not-allowed');
    await poll('the Programs screen', () => overlay.read<boolean>(`document.body.innerText.includes('asks to pair')`));
    await app.windowShot('pairing-asks');

    await press(overlay, button('Pair'));
    const paired = await pairing;
    assert.equal(paired.code, 0, paired.err);
    const token = paired.out.trim();

    // The paired program can look, and nothing more.
    const program = await ControlClient.connectTo({ port, token });
    assert.ok((await program.call(tabsList, {})).tabs.some((tab) => tab.url === 'https://example.com/'));
    assert.equal(await refusal(program.call(tabsOpen, { url: 'https://example.org/' })), 'not-allowed');
    const [listed] = (await client.call(programsList, {})).programs;
    assert.equal(listed?.name, 'Bill of materials script');
    assert.equal(listed?.access, 'read');
    assert.notEqual(listed?.lastActed, null);
    await poll('the paired program on screen', () => overlay.read<boolean>(`document.body.innerText.includes('last acted')`));
    await app.windowShot('pairing-paired');

    // Unpairing closes its connection and its token stops working.
    await client.call(programsRevoke, { id: listed!.id });
    await program.closed;
    assert.equal(await refusal(ControlClient.connectTo({ port, token })), 'refused');
    assert.deepEqual((await client.call(programsList, {})).programs, []);

    // A program turned away is told so.
    const turnedAway = cli('pair', 'Unknown helper', '--access', 'full', '--user-folder', userFolder);
    await poll('the second request', async () => (await client.call(programsList, {})).waiting);
    await client.call(programsDecline, {});
    const declined = await turnedAway;
    assert.equal(declined.code, 1);
    assert.match(declined.err, /turned it away/);
    saw(`${theme}: paired at read, refused an act, unpaired, turned one away`);
  } finally {
    overlay.close();
    await app.quit();
  }
}
