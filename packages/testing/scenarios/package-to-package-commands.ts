// One package runs another's command, with no Onshape sign-in. Initech inspect's manifest lists
// Acme edges' Find short edges in its needs, and the Packages screen shows that line before it is
// turned on, in light and dark. Its host code runs the command for an outside program: the answer
// comes back checked, Acme edges' code hears who ran it, and command.finished names both the
// program and the package. A command the manifest does not list, arguments Acme edges' manifest
// does not allow, and Acme edges turned off are each refused with their own code.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { eventsRead } from '@cadflow/contracts/events';
import { logsRead } from '@cadflow/contracts/operations';
import { packagesList, packagesTurnOff, packagesTurnOn } from '@cadflow/contracts/package';
import { commandsRun, shellShow } from '@cadflow/contracts/shell';
import { findPage, waitFor } from '../src/devtools.ts';
import { launchApp } from '../src/launcher.ts';
import { quietStart } from '../src/onshape-session.ts';

const line = 'The command acme.edges.short of acme.edges, which it runs as you would from the palette.';
const lengths = [0.31, 0.5, 1.9, 2];

for (const theme of ['light', 'dark'] as const) {
  const app = await launchApp({ env: { CADFLOW_THEME: theme }, packages: ['acme.edges', 'initech.inspect'], files: { 'settings.json': quietStart, 'packages.json': '{ "on": [] }\n' } });
  const { client } = app;
  const overlay = await findPage(join(app.run, 'profile'), 'the overlay page', (url) => url.endsWith('#overlay'));
  const inspect = (args: object) => client.call(commandsRun, { id: 'initech.inspect.edges', args: args as never });
  try {
    const listed = (await client.call(packagesList, {})).packages.find((p) => p.id === 'initech.inspect');
    assert.ok(listed?.reaches.includes(line), JSON.stringify(listed?.reaches));
    await client.call(shellShow, { screen: 'packages' });
    await waitFor('the line on the Packages screen', () => overlay.read<boolean>(`document.body.innerText.includes(${JSON.stringify(line)})`));
    await app.windowShot('packages-asks-for-command');
    console.log(`  ${theme}: before it is turned on, the Packages screen shows Initech inspect asks for: ${line}`);
    if (theme === 'dark') continue;

    await client.call(packagesTurnOn, { id: 'acme.edges' });
    await client.call(packagesTurnOn, { id: 'initech.inspect' });
    let after = (await client.call(eventsRead, {})).next;
    const logged = (await client.call(logsRead, {})).next;

    assert.deepEqual(await inspect({ lengths }), { result: { result: [0.31, 0.5, 1.9] } });
    console.log('  Initech inspect ran Find short edges with the default limit of 2 mm and got 3 edges back');
    const finished: { command: string; source: string; package?: string }[] = [];
    while (!finished.some((event) => event.command === 'acme.edges.short')) {
      const read = await client.call(eventsRead, { after, names: ['command.finished'], wait: true });
      after = read.next;
      finished.push(...read.events.map((event) => event.data as never));
    }
    const short = finished.find((event) => event.command === 'acme.edges.short');
    assert.deepEqual({ source: short?.source, package: short?.package }, { source: 'outside', package: 'initech.inspect' });
    const heard = await client.call(logsRead, { after: logged, grep: 'ran Find short edges', wait: true });
    assert.ok(heard.lines.some((l) => l.message.includes('initech.inspect ran Find short edges.')), JSON.stringify(heard.lines));
    console.log(`  command.finished for it: ${JSON.stringify(short)}; Acme edges' code logged "${heard.lines.at(-1)?.message}"`);

    assert.deepEqual(await inspect({ lengths: [1, 'two'] }), { result: { code: 'invalid-args' } });
    assert.deepEqual(await inspect({ lengths, command: 'acme.edges.sloppy' }), { result: { code: 'not-needed' } });
    console.log('  arguments Acme edges does not allow: invalid-args; a command its manifest does not list: not-needed');

    await client.call(packagesTurnOff, { id: 'acme.edges' });
    assert.deepEqual(await inspect({ lengths }), { result: { code: 'package-off' } });
    console.log('  with Acme edges turned off, Initech inspect still runs and hears package-off');
  } finally {
    overlay.close();
    await app.quit();
  }
}
