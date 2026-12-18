// A mistake in programs.json, in light and dark: the address bar and the Programs screen name the
// file and line, the paired program is shut out, pairing another is refused without writing over
// the file, and fixing the file pairs the program again.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { programsDecline, programsList } from '@cadflow/contracts/programs';
import { shellShow } from '@cadflow/contracts/shell';
import { main } from '@cadflow/control/cli';
import { ControlClient, ControlError } from '@cadflow/control/client';
import { readControlFile } from '@cadflow/control/control-file';
import { findPage, isOverlayPage, isShellPage } from '../src/devtools.ts';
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
  const profile = join(app.run, 'profile');
  // A run that cannot reach the shell's pages still closes its app, which ends any it reached.
  const [overlay, shell] = await Promise.all([findPage(profile, 'the overlay page', isOverlayPage), findPage(profile, 'the shell page', isShellPage)]).catch(
    async (error: unknown) => {
      await app.quit().catch(() => undefined);
      throw error;
    },
  );
  const file = join(userFolder, 'programs.json');
  try {
    await client.call(tabsOpen, { url: 'https://example.com/' });
    const { port } = readControlFile(userFolder)!;

    const pairing = cli('pair', 'Bill of materials script', '--access', 'read', '--user-folder', userFolder);
    await poll('the Programs screen', () => overlay.read<boolean>(`document.body.innerText.includes('asks to pair')`));
    await press(overlay, button('Pair'));
    const token = (await pairing).out.trim();
    const program = await ControlClient.connectTo({ port, token });
    await program.call(tabsList, {});
    await client.call(shellShow, { screen: null });

    // A comma goes missing: the program is shut out, and the file and line show.
    const good = readFileSync(file, 'utf8');
    const broken = good.replace('"Bill of materials script",', '"Bill of materials script"');
    const line = broken.split('\n').findIndex((l) => l.includes('"access"')) + 1;
    writeFileSync(file, broken);
    const problem = await poll('the mistake', async () => (await client.call(programsList, {})).problems[0]);
    assert.deepEqual([problem?.file, problem?.line], ['programs.json', line]);
    await program.closed;
    assert.equal(await refusal(ControlClient.connectTo({ port, token })), 'refused');
    assert.deepEqual((await client.call(programsList, {})).programs, []);
    await poll('the warning in the address bar', () => shell.read<boolean>(`document.body.innerText.includes('programs.json, line ${line}')`));
    await app.windowShot('programs-mistake-in-shell');
    saw(`${theme}: programs.json, line ${line}: ${problem?.message}`);

    // Pairing another is refused, the file stays as it is, and the screen says why.
    const second = cli('pair', 'Another script', '--access', 'read', '--user-folder', userFolder);
    await poll('the second request', () => overlay.read<boolean>(`document.body.innerText.includes('asks to pair')`));
    await press(overlay, button('Pair'));
    await poll('the refusal', () => overlay.read<boolean>(`document.body.innerText.includes('Fix it first')`));
    assert.equal(readFileSync(file, 'utf8'), broken);
    await app.windowShot('programs-mistake-on-screen');
    await client.call(programsDecline, {});
    await second;

    // Fixed, the program is paired again with the same token.
    writeFileSync(file, good);
    await poll('the fix', async () => (await client.call(programsList, {})).problems.length === 0 || undefined);
    const again = await ControlClient.connectTo({ port, token });
    assert.ok((await again.call(tabsList, {})).tabs.some((tab) => tab.url === 'https://example.com/'));
    assert.equal((await client.call(programsList, {})).programs[0]?.name, 'Bill of materials script');
    await app.windowShot('programs-fixed');
    saw(`${theme}: shut out while broken, file kept, paired again once fixed`);
  } finally {
    overlay.close();
    shell.close();
    await app.quit();
  }
}
