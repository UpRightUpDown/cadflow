// A binding's preset, in light and dark. A program with full access binds a key to a package's
// command with saved arguments; pressing the key runs the command with them, while the package's
// own key runs it with none. A program that may only act sees that the binding has a preset, not
// its values. A preset cannot point at cadflow's own command, and an edit made to keys.json since
// a binding was listed is refused. While the package is off the key runs nothing and keys.list
// says why; turned on again, the preset works. The Keys screen marks the binding.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eventsRead } from '@cadflow/contracts/events';
import { packagesList, packagesTurnOff, packagesTurnOn } from '@cadflow/contracts/package';
import { packagesDev } from '@cadflow/contracts/package-install';
import { programsList } from '@cadflow/contracts/programs';
import { commandsList, keysAdd, keysChange, keysList, keysRemove, shellShow } from '@cadflow/contracts/shell';
import { main } from '@cadflow/control/cli';
import { ControlClient, ControlError } from '@cadflow/control/client';
import { readControlFile } from '@cadflow/control/control-file';
import { findPage, pressButton, waitFor, type Page } from '../src/devtools.ts';
import { launchApp } from '../src/launcher.ts';
import { quietStart } from '../src/onshape-session.ts';

// A package whose command keeps every set of arguments it was run with, in its data folder.
const source = mkdtempSync(join(tmpdir(), 'cadflow-acme-presets-'));
writeFileSync(
  join(source, 'manifest.json'),
  JSON.stringify({
    id: 'acme.presets',
    name: 'Acme presets',
    version: '1.0.0',
    developer: 'Acme',
    description: 'Keeps the arguments its command was run with.',
    host: 'host.js',
    asks: { data: true },
    commands: [{ id: 'acme.presets.say', title: 'Say what it was given', places: ['app'], keys: ['Alt+Shift+Y'] }],
  }),
);
writeFileSync(
  join(source, 'host.js'),
  `cadflow.commands.handle('acme.presets.say', async (args) => {
  // Read again each time, since the host starts afresh when the package is turned on again.
  const runs = await cadflow.files.read('runs.json').then(JSON.parse, () => []);
  runs.push(args);
  await cadflow.files.write('runs.json', JSON.stringify(runs));
  return args;
});
`,
);

// A key from the keyboard reaches cadflow's main process before the page; the DevTools protocol's
// key events skip that step, so they cannot press a binding. This runs in the app's main process
// and sends a key through Electron's own input path, as the keyboard does, to the shell's page.
const keyboardFolder = mkdtempSync(join(tmpdir(), 'cadflow-keyboard-'));
const keyboard = join(keyboardFolder, 'keyboard.cjs');
writeFileSync(
  keyboard,
  // Loaded before Electron's own module is, so it waits a turn for it.
  `if (process.type === 'browser') setImmediate(() => {
  const { app, BrowserWindow } = require('electron');
  const { createServer } = require('node:http');
  const { writeFileSync } = require('node:fs');
  app.whenReady().then(() => {
    const server = createServer((request, response) => {
      let body = '';
      request.on('data', (part) => (body += part));
      request.on('end', () => {
        try {
          const { keyCode, modifiers } = JSON.parse(body);
          const shell = BrowserWindow.getAllWindows()[0].webContents;
          for (const type of ['keyDown', 'keyUp']) shell.sendInputEvent({ type, keyCode, modifiers });
          response.end('pressed');
        } catch (error) {
          response.end(String(error));
        }
      });
    });
    server.listen(0, '127.0.0.1', () => writeFileSync(process.env.CADFLOW_SCENARIO_KEYBOARD, String(server.address().port)));
  });
});
`,
);

const refusal = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => (error instanceof ControlError ? error.code : String(error)));

for (const theme of ['light', 'dark'] as const) {
  const portFile = join(keyboardFolder, `${theme}.port`);
  const app = await launchApp({ env: { CADFLOW_THEME: theme, NODE_OPTIONS: `--require "${keyboard.replaceAll('\\', '/')}"`, CADFLOW_SCENARIO_KEYBOARD: portFile }, files: { 'settings.json': quietStart } });
  const { client, userFolder } = app;
  const profile = join(app.run, 'profile');
  const opened: Page[] = [];
  let program: ControlClient | undefined;
  const runsFile = join(userFolder, 'data', 'acme.presets', 'runs.json');
  const runs = () => (existsSync(runsFile) ? (JSON.parse(readFileSync(runsFile, 'utf8')) as unknown[]) : []);
  // Presses a letter with Ctrl, Alt or Shift on the shell's page.
  const press = async (keys: { key: string; ctrl?: boolean; alt?: boolean; shift?: boolean }) => {
    const port = await waitFor('the keyboard', async () => (existsSync(portFile) ? readFileSync(portFile, 'utf8') : null));
    const modifiers = [...(keys.ctrl ? ['control'] : []), ...(keys.alt ? ['alt'] : []), ...(keys.shift ? ['shift'] : [])];
    const answer = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body: JSON.stringify({ keyCode: keys.key.toUpperCase(), modifiers }) });
    assert.equal(await answer.text(), 'pressed');
  };
  const ran = (count: number) => waitFor(`run ${count} of the command`, async () => (runs().length >= count ? runs() : null));
  try {
    const overlay = await findPage(profile, 'the overlay page', (url) => url.endsWith('#overlay'));
    opened.push(overlay);
    assert.equal((await client.call(packagesDev, { folder: source })).package.on, true);

    await client.call(keysAdd, { keys: 'Ctrl+Alt+J', command: 'acme.presets.say', args: { under: '0.5 mm', strict: true } });
    const keysFile = readFileSync(join(userFolder, 'keys.json'), 'utf8');
    assert.match(keysFile, /"command": \{\s*"id": "acme.presets.say",\s*"args": \{\s*"under": "0.5 mm",\s*"strict": true\s*\}\s*\}/);
    const listed = (await client.call(keysList, {})).bindings.filter((b) => b.command === 'acme.presets.say');
    assert.deepEqual(
      listed.map((b) => [b.keys, b.source, b.runs, b.args ?? null]),
      [
        ['Alt+Shift+Y', 'cadflow', true, null],
        ['Ctrl+Alt+J', 'you', true, { under: '0.5 mm', strict: true }],
      ],
    );
    console.log(`  ${theme}: keys.add saved the preset in keys.json as { "id", "args" }`);

    await press({ key: 'j', ctrl: true, alt: true });
    assert.deepEqual(await ran(1), [{ under: '0.5 mm', strict: true }]);
    await press({ key: 'y', alt: true, shift: true });
    assert.deepEqual(await ran(2), [{ under: '0.5 mm', strict: true }, {}]);
    console.log(`  ${theme}: Ctrl+Alt+J ran the command with its preset; the package's own Alt+Shift+Y ran it with none`);

    // The palette, the menu and the Packages screen show only the command's own keys.
    const info = (await client.call(commandsList, {})).commands.find((c) => c.id === 'acme.presets.say');
    assert.deepEqual(info?.keys, ['Alt+Shift+Y']);
    const packaged = (await client.call(packagesList, {})).packages.find((p) => p.id === 'acme.presets')?.commands.find((c) => c.id === 'acme.presets.say');
    assert.deepEqual(packaged?.keys, ['Alt+Shift+Y']);
    console.log(`  ${theme}: commands.list and packages.list show only Alt+Shift+Y for the command, not the preset's key`);

    // A long preset wraps in full under its keys, as a short one shows on one line.
    const note = 'Check every edge of the top plate against the drawing, including the chamfers on the mounting holes and the slot for the cable, then report the shortest edges first.';
    await client.call(keysAdd, { keys: 'Ctrl+Alt+L', command: 'acme.presets.say', args: { note } });
    await client.call(shellShow, { screen: 'keys', search: 'Say what' });
    const values = (text: string) =>
      overlay.read<boolean>(`(() => {
        const line = [...document.querySelectorAll('p')].find((p) => p.textContent === ${JSON.stringify(text)});
        return !!line && line.scrollWidth <= line.clientWidth && line.getBoundingClientRect().height > 0;
      })()`);
    await waitFor('the short preset', () => values('under: "0.5 mm", strict: true'));
    await waitFor('the long preset, whole and wrapped', () => values(`note: ${JSON.stringify(note)}`));
    assert.ok(await overlay.read<boolean>(`document.body.innerText.includes('with a preset')`));
    await app.windowShot('keys-screen-preset');
    await client.call(shellShow, { screen: null });
    const long = (await client.call(keysList, {})).bindings.find((b) => b.keys === 'Ctrl+Alt+L')!;
    await client.call(keysRemove, { keys: 'Ctrl+Alt+L', command: 'acme.presets.say', source: 'you', row: { entry: long.entry!, inText: false, args: long.args! } });
    console.log(`  ${theme}: the Keys screen marks each preset and shows its values under its keys, a long one wrapped in full`);

    // cadflow's own commands, such as turning a package off, cannot have a preset.
    assert.equal(await refusal(client.call(keysAdd, { keys: 'Ctrl+Alt+K', command: 'packages.turnOff', args: { id: 'acme.presets' } })), 'cannot-take-args');
    assert.equal(await refusal(client.call(keysAdd, { keys: 'Ctrl+Alt+K', command: 'acme.presets.say', args: {} })), 'invalid-args');
    console.log(`  ${theme}: a preset for packages.turnOff and an empty preset were refused`);

    // A program that may act sees the preset is there, not its values, and cannot write one.
    const token: string[] = [];
    const pairing = main(['pair', 'Act script', '--access', 'act', '--user-folder', userFolder], { out: (t) => token.push(t), err: () => {} });
    await waitFor('the request to pair', async () => (await client.call(programsList, {})).waiting);
    await pressButton(overlay, 'Pair');
    assert.equal(await pairing, 0);
    program = await ControlClient.connectTo({ port: readControlFile(userFolder)!.port, token: token.join('').trim() });
    const seen = (await program.call(keysList, {})).bindings.find((b) => b.keys === 'Ctrl+Alt+J');
    assert.deepEqual([seen?.argsHidden, seen?.args], [true, undefined]);
    assert.ok(!JSON.stringify(seen).includes('0.5 mm'));
    assert.equal(await refusal(program.call(keysAdd, { keys: 'Ctrl+Alt+K', command: 'acme.presets.say', args: { under: '9 mm' } })), 'not-allowed');
    console.log(`  ${theme}: a program at act access saw argsHidden and no values, and could not add a preset`);

    // An edit to keys.json since the binding was listed is refused, not applied to the new values.
    const row = { entry: listed[1]!.entry!, inText: false, args: listed[1]!.args! };
    writeFileSync(join(userFolder, 'keys.json'), keysFile.replace('"0.5 mm"', '"0.8 mm"'));
    await waitFor('the hand edit read', async () => (await client.call(keysList, {})).bindings.some((b) => b.args?.under === '0.8 mm'));
    assert.equal(await refusal(client.call(keysChange, { command: 'acme.presets.say', from: 'Ctrl+Alt+J', source: 'you', row, args: { under: '1 mm' } })), 'binding-not-found');
    assert.equal(await refusal(client.call(keysRemove, { keys: 'Ctrl+Alt+J', command: 'acme.presets.say', source: 'you', row })), 'binding-not-found');
    await client.call(keysChange, { command: 'acme.presets.say', from: 'Ctrl+Alt+J', source: 'you', row: { ...row, args: { under: '0.8 mm', strict: true } }, args: { under: '1 mm' } });
    await press({ key: 'j', ctrl: true, alt: true });
    assert.deepEqual((await ran(3)).at(-1), { under: '1 mm' });
    console.log(`  ${theme}: a stale row was refused; the current one changed the preset, and the key ran with { under: "1 mm" }`);

    // Off, the key runs nothing and keys.list says why; on again, the preset works.
    await client.call(packagesTurnOff, { id: 'acme.presets' });
    const off = await client.call(keysList, {});
    assert.ok(!off.bindings.some((b) => b.command === 'acme.presets.say'));
    assert.ok(off.problems.some((p) => p.message === 'acme.presets.say belongs to a package that is off. Its keys work again when it is on.'));
    let mark = (await client.call(eventsRead, {})).next;
    await press({ key: 'j', ctrl: true, alt: true });
    await client.call(packagesTurnOn, { id: 'acme.presets' });
    await waitFor('the binding back', async () => (await client.call(keysList, {})).bindings.some((b) => b.keys === 'Ctrl+Alt+J' && b.runs));
    await press({ key: 'j', ctrl: true, alt: true });
    // Every command that finished since the key was pressed while off: none from that press.
    const finished: unknown[] = [];
    while (!finished.some((e) => (e as { command: string }).command === 'acme.presets.say')) {
      const answer = await client.call(eventsRead, { after: mark, names: ['command.finished'], wait: true });
      mark = answer.next;
      finished.push(...answer.events.map((event) => event.data));
    }
    assert.deepEqual(finished, [
      { command: 'packages.turnOn', source: 'outside' },
      { command: 'acme.presets.say', source: 'key' },
    ]);
    assert.deepEqual((await ran(4)).at(-1), { under: '1 mm' });
    console.log(`  ${theme}: off, keys.list said why and the key ran nothing; on again, the key ran with its preset`);

    await client.call(keysChange, { command: 'acme.presets.say', from: 'Ctrl+Alt+J', source: 'you', args: null });
    assert.match(readFileSync(join(userFolder, 'keys.json'), 'utf8'), /"command": "acme.presets.say"/);
    console.log(`  ${theme}: args null took the preset away, leaving a plain binding`);
  } finally {
    await program?.close();
    for (const page of opened) page.close();
    await app.quit();
  }
}
