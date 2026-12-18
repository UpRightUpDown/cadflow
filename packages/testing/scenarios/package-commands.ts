// What the Packages screen does to a package is a command, in light and dark. `packages.dev`
// loads a folder in one call through packages.agree, and again through packages.reload. The
// screen's switch turns a package off through packages.turnOff. The palette offers no command
// that must be given a package's id. A program at act access may turn a package off, but not on.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eventsRead } from '@cadflow/contracts/events';
import { packagesList, packagesTurnOn } from '@cadflow/contracts/package';
import { packagesDev } from '@cadflow/contracts/package-install';
import { programsList } from '@cadflow/contracts/programs';
import { commandsRun, shellShow } from '@cadflow/contracts/shell';
import { main } from '@cadflow/control/cli';
import { ControlClient, ControlError } from '@cadflow/control/client';
import { readControlFile } from '@cadflow/control/control-file';
import { findPage, isOverlayPage, type Page } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { button, press } from '../src/input.ts';
import { poll } from '../src/poll.ts';
import { examplePackages, launchApp } from '../src/launcher.ts';
import { quietStart } from '../src/onshape-session.ts';

const source = mkdtempSync(join(tmpdir(), 'cadflow-acme-parts-'));
cpSync(join(examplePackages, 'acme.parts'), source, { recursive: true });

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => (error instanceof ControlError ? `${error.code}: ${error.message}` : String(error)),
  );

for (const theme of ['light', 'dark'] as const) {
  const app = await launchApp({ theme, files: { 'settings.json': quietStart } });
  const { client, userFolder } = app;
  const opened: Page[] = [];
  let program: ControlClient | undefined;
  let after = (await client.call(eventsRead, {})).next;
  // The next `count` commands that finished, with who asked and how each ended.
  const finished = async (count: number) => {
    const seen: unknown[] = [];
    for (let reads = 0; seen.length < count && reads < 8; reads++) {
      const answer = await client.call(eventsRead, { after, names: ['command.finished'], wait: true });
      after = answer.next;
      seen.push(...answer.events.map((event) => event.data));
    }
    return seen;
  };
  const isOn = async () => (await client.call(packagesList, {})).packages.find((p) => p.id === 'acme.parts')?.on;
  try {
    const overlay = await findPage(join(app.run, 'profile'), 'the overlay page', isOverlayPage);
    opened.push(overlay);

    assert.equal((await client.call(packagesDev, { folder: source })).package.on, true);
    assert.deepEqual(await finished(1), [{ command: 'packages.agree', source: 'outside' }]);
    assert.equal((await client.call(packagesDev, { folder: source })).package.on, true);
    assert.deepEqual(await finished(1), [{ command: 'packages.reload', source: 'outside' }]);
    saw(`${theme}: packages.dev installed the folder through packages.agree, then read it again through packages.reload`);

    await client.call(shellShow, { screen: 'palette', search: 'package' });
    await poll('the palette', () => overlay.read<boolean>(`!!document.querySelector('[cmdk-item][data-value="packages.open"]')`));
    const offered = await overlay.read<string[]>(`[...document.querySelectorAll('[cmdk-item]')].map((item) => item.dataset.value)`);
    for (const id of ['packages.turnOn', 'packages.turnOff', 'packages.reload', 'packages.move', 'packages.agree'])
      assert.ok(!offered.includes(id), `the palette offers ${id}`);
    await app.windowShot('palette-package');
    await client.call(commandsRun, { id: 'screen.close' });
    await finished(1);
    saw(`${theme}: the palette offers ${offered.length} commands for "package", none that needs an id`);

    await client.call(shellShow, { screen: 'packages' });
    await poll('the switch', () => overlay.read<boolean>(`!!document.querySelector('[id="package-acme.parts"]')`));
    await overlay.read(`document.querySelector('[id="package-acme.parts"]').click()`);
    assert.deepEqual(await finished(1), [{ command: 'packages.turnOff', source: 'shell' }]);
    await poll('the package off', async () => (await isOn()) === false);
    await app.windowShot('packages-switch-off');
    saw(`${theme}: the Packages screen's switch turned it off through packages.turnOff`);

    const token: string[] = [];
    const pairing = main(['pair', 'Act script', '--access', 'act', '--user-folder', userFolder], { out: (t) => token.push(t), err: () => {} });
    await poll('the request to pair', async () => (await client.call(programsList, {})).waiting);
    await press(overlay, button('Pair'));
    assert.equal(await pairing, 0);
    program = await ControlClient.connectTo({ port: readControlFile(userFolder)!.port, token: token.join('').trim() });
    assert.equal(
      await refusal(program.call(commandsRun, { id: 'packages.turnOn', args: { id: 'acme.parts' } })),
      'not-allowed: packages.turnOn needs full access.',
    );
    assert.equal(await isOn(), false);
    await client.call(packagesTurnOn, { id: 'acme.parts' });
    assert.deepEqual(await finished(1), [{ command: 'packages.turnOn', source: 'outside' }]);
    await program.call(commandsRun, { id: 'packages.turnOff', args: { id: 'acme.parts' } });
    assert.deepEqual(await finished(1), [{ command: 'packages.turnOff', source: 'outside' }]);
    assert.equal(await isOn(), false);
    saw(`${theme}: a program at act access was refused packages.turnOn and could run packages.turnOff`);
  } finally {
    await program?.close();
    for (const page of opened) page.close();
    await app.quit();
  }
}
