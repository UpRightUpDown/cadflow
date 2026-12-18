// One package runs another's command, with no Onshape sign-in. Initech inspect's manifest lists
// Acme typed's Find short edges in its needs, and the Packages screen shows that line before it is
// turned on, in light and dark. Its host code runs the command for a paired program: the answer
// comes back checked, Acme typed's code hears who ran it, and command.finished says it was outside
// work and names the package. A command the manifest does not list, arguments Acme typed's manifest
// does not allow, and Acme typed turned off are each refused with their own code.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { eventsRead } from '@cadflow/contracts/events';
import { logsRead } from '@cadflow/contracts/operations';
import { packagesList, packagesTurnOff, packagesTurnOn } from '@cadflow/contracts/package';
import { programsList } from '@cadflow/contracts/programs';
import { commandsRun, shellShow } from '@cadflow/contracts/shell';
import { main } from '@cadflow/control/cli';
import { ControlClient } from '@cadflow/control/client';
import { readControlFile } from '@cadflow/control/control-file';
import { findPage } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { button, press } from '../src/input.ts';
import { launchApp } from '../src/launcher.ts';
import { quietStart } from '../src/onshape-session.ts';
import { poll } from '../src/poll.ts';

const line = 'The command acme.typed.short of acme.typed, which it runs as you would from the palette.';
const lengths = [0.31, 0.5, 1.9, 2];

for (const theme of ['light', 'dark'] as const) {
  const app = await launchApp({
    theme,
    packages: ['acme.typed', 'initech.inspect'],
    files: { 'settings.json': quietStart, 'packages.json': '{ "on": [] }\n' },
  });
  const { client, userFolder } = app;
  const overlay = await findPage(join(app.run, 'profile'), 'the overlay page', (url) => url.endsWith('#overlay'));
  const shell = await findPage(join(app.run, 'profile'), 'the shell page', (url) => /index\.html#?$/.test(url));
  let program: ControlClient | undefined;
  const inspect = (args: object) => (program ?? client).call(commandsRun, { id: 'initech.inspect.edges', args: args as never });
  try {
    const listed = (await client.call(packagesList, {})).packages.find((p) => p.id === 'initech.inspect');
    assert.ok(listed?.reaches.includes(line), JSON.stringify(listed?.reaches));
    await client.call(shellShow, { screen: 'packages' });
    await poll('the line on the Packages screen', () => overlay.read<boolean>(`document.body.innerText.includes(${JSON.stringify(line)})`));
    // Until the shell has its first state it draws an empty bar, which a picture taken now would catch.
    await poll('the tab strip', () => shell.read<boolean>(`!!document.querySelector('[role="tab"], [aria-label="Address"]')`));
    await app.windowShot('packages-asks-for-command');
    saw(`${theme}: before it is turned on, the Packages screen shows Initech inspect asks for: ${line}`);
    if (theme === 'dark') continue;

    await client.call(packagesTurnOn, { id: 'acme.typed' });
    await client.call(packagesTurnOn, { id: 'initech.inspect' });
    const token: string[] = [];
    const pairing = main(['pair', 'Edge script', '--access', 'act', '--user-folder', userFolder], { out: (t) => token.push(t), err: () => {} });
    await poll('the request to pair', async () => (await client.call(programsList, {})).waiting);
    await press(overlay, button('Pair'));
    assert.equal(await pairing, 0);
    program = await ControlClient.connectTo({ port: readControlFile(userFolder)!.port, token: token.join('').trim() });
    let after = (await client.call(eventsRead, {})).next;
    const logged = (await client.call(logsRead, {})).next;

    assert.deepEqual(await inspect({ lengths }), { result: { result: [0.31, 0.5, 1.9] } });
    saw('for a paired program, Initech inspect ran Find short edges with the default limit of 2 mm and got 3 edges back');
    const finished: { command: string; source: string; package?: string }[] = [];
    for (let reads = 0; reads < 20 && !finished.some((event) => event.command === 'acme.typed.short'); reads++) {
      const read = await client.call(eventsRead, { after, names: ['command.finished'], wait: true });
      after = read.next;
      finished.push(...read.events.map((event) => event.data as never));
    }
    const short = finished.find((event) => event.command === 'acme.typed.short');
    assert.deepEqual({ source: short?.source, package: short?.package }, { source: 'outside', package: 'initech.inspect' });
    const heard = await client.call(logsRead, { after: logged, grep: 'ran Find short edges', wait: true });
    assert.ok(
      heard.lines.some((l) => l.message.includes('initech.inspect ran Find short edges.')),
      JSON.stringify(heard.lines),
    );
    saw(`command.finished for it: ${JSON.stringify(short)}; Acme typed's code logged "${heard.lines.at(-1)?.message}"`);

    assert.deepEqual(await inspect({ lengths: [1, 'two'] }), { result: { code: 'invalid-args' } });
    assert.deepEqual(await inspect({ lengths, command: 'acme.typed.sloppy' }), { result: { code: 'not-needed' } });
    saw('arguments Acme typed does not allow: invalid-args; a command its manifest does not list: not-needed');

    await client.call(packagesTurnOff, { id: 'acme.typed' });
    assert.deepEqual(await inspect({ lengths }), { result: { code: 'package-off' } });
    saw('with Acme typed turned off, Initech inspect still runs and hears package-off');
  } finally {
    await program?.close();
    overlay.close();
    shell.close();
    await app.quit();
  }
}
