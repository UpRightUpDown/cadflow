// A package's secret, in light and dark: the person types it on the Settings screen, which shows
// only that one is kept; it is encrypted in the profile and never in settings.json; the package's
// host reads it back and another package's cannot; an outside program needs full access to set or
// clear one and never sees it; Clear takes it out of the profile; and so does removing the
// package, even when its other settings stay.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesList, packagesTurnOn } from '@cadflow/contracts/package';
import { programsList } from '@cadflow/contracts/programs';
import { commandsRun, settingsList, settingsReset, settingsSet, shellShow } from '@cadflow/contracts/shell';
import { main } from '@cadflow/control/cli';
import { ControlClient, ControlError } from '@cadflow/control/client';
import { readControlFile } from '@cadflow/control/control-file';
import { findPage, pressButton, waitFor } from '../src/devtools.ts';
import { launchApp } from '../src/launcher.ts';

const keys = {
  id: 'acme.keys',
  name: 'Acme keys',
  version: '1.0.0',
  developer: 'Acme',
  host: 'host.js',
  commands: [{ id: 'acme.keys.use', title: 'Use the Acme token', places: ['app'] }],
  settings: [
    { id: 'acme.keys.token', title: 'Acme token', description: 'The token Acme signs in to its parts service with.', type: 'secret' },
    { id: 'acme.keys.refresh', title: 'Acme refresh token', type: 'secret' },
  ],
};
const keysHost = `cadflow.commands.handle('acme.keys.use', () => cadflow.secrets.get('acme.keys.token'));`;
const peek = {
  id: 'initech.peek',
  name: 'Initech peek',
  version: '1.0.0',
  developer: 'Initech',
  host: 'host.js',
  commands: [{ id: 'initech.peek.look', title: "Look at Acme's token", places: ['app'] }],
};
const peekHost = `cadflow.commands.handle('initech.peek.look', async () => { try { return await cadflow.secrets.get('acme.keys.token'); } catch (e) { return e.code; } });`;

const typed = 'acme-tok-5f2c9e';
const refusal = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => (error instanceof ControlError ? error.code : String(error)));

for (const theme of ['light', 'dark'] as const) {
  const app = await launchApp({
    env: { CADFLOW_THEME: theme },
    files: { 'packages/acme.keys/manifest.json': JSON.stringify(keys), 'packages/acme.keys/host.js': keysHost, 'packages/initech.peek/manifest.json': JSON.stringify(peek), 'packages/initech.peek/host.js': peekHost },
  });
  const { client, userFolder } = app;
  const profile = join(app.run, 'profile');
  const token = async () => (await client.call(settingsList, {})).settings.find((s) => s.id === 'acme.keys.token');
  // Inside the try, so the app closes even if its screens cannot be reached.
  let opened: Awaited<ReturnType<typeof findPage>> | undefined;
  try {
    const overlay = await findPage(profile, 'the overlay page', (url) => url.endsWith('#overlay'));
    opened = overlay;
    await client.call(tabsOpen, { url: 'https://example.com/' });
    await client.call(packagesTurnOn, { id: 'acme.keys' });
    await client.call(packagesTurnOn, { id: 'initech.peek' });
    await client.call(shellShow, { screen: 'settings', search: 'Acme token' });
    await waitFor('the secret field', () => overlay.read<boolean>(`!!document.getElementById('acme.keys.token')`));
    await app.windowShot('package-secrets-empty');

    // The person types the token and presses Enter, as on a keyboard.
    await overlay.read(`document.getElementById('acme.keys.token').focus()`);
    await overlay.send('Input.insertText', { text: typed });
    for (const type of ['rawKeyDown', 'keyUp']) await overlay.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await waitFor('the secret to be kept', async () => (await token())?.changed);
    await waitFor('the screen to say so', () => overlay.read<boolean>(`document.body.innerText.includes('Kept encrypted')`));
    assert.equal(await overlay.read<string>(`document.getElementById('acme.keys.token').value`), '');
    assert.equal((await token())?.value, '');
    await app.windowShot('package-secrets-kept');
    console.log(`  ${theme}: typed on the Settings screen; the field empties and says the secret is kept`);

    const settingsFile = join(userFolder, 'settings.json');
    assert.ok(!existsSync(settingsFile) || !readFileSync(settingsFile, 'utf8').includes(typed));
    const sealed = readFileSync(join(profile, 'secrets.json'), 'utf8');
    assert.ok(Object.hasOwn(JSON.parse(sealed) as object, 'acme.keys.token'));
    assert.ok(!sealed.includes(typed));
    console.log('  settings.json does not hold it; the profile holds it encrypted');

    assert.equal((await client.call(commandsRun, { id: 'acme.keys.use' })).result, typed);
    assert.equal((await client.call(commandsRun, { id: 'initech.peek.look' })).result, 'setting-not-found');
    console.log("  Acme's host reads it back; Initech's host is told there is no such secret");

    // A program paired at act can see that a secret is kept, but neither read nor set it.
    const outText: string[] = [];
    const pairing = main(['pair', 'Token script', '--access', 'act', '--user-folder', userFolder], { out: (t) => outText.push(t), err: () => {} });
    await waitFor('the request to pair', async () => (await client.call(programsList, {})).waiting);
    await pressButton(overlay, 'Pair');
    assert.equal(await pairing, 0);
    const program = await ControlClient.connectTo({ port: readControlFile(userFolder)!.port, token: outText.join('').trim() });
    const seen = (await program.call(settingsList, {})).settings.find((s) => s.id === 'acme.keys.token');
    assert.deepEqual([seen?.value, seen?.changed], ['', true]);
    assert.equal(await refusal(program.call(settingsSet, { id: 'acme.keys.token', value: 'theirs' })), 'not-allowed');
    assert.equal(await refusal(program.call(settingsReset, { id: 'acme.keys.token' })), 'not-allowed');
    assert.equal((await client.call(commandsRun, { id: 'acme.keys.use' })).result, typed);
    await program.close();
    console.log('  a program paired at act sees only that it is kept, and is refused setting or clearing it');

    await client.call(shellShow, { screen: 'settings', search: 'Acme token' });
    await pressButton(overlay, 'Clear');
    await waitFor('the secret to be cleared', async () => (await token())?.changed === false);
    assert.equal((await client.call(commandsRun, { id: 'acme.keys.use' })).result, null);
    assert.deepEqual(JSON.parse(readFileSync(join(profile, 'secrets.json'), 'utf8')), {});
    console.log('  Clear takes it out of the profile, and the host reads null');

    // Removed with its settings kept, it still takes every secret with it.
    await client.call(settingsSet, { id: 'acme.keys.token', value: typed });
    await client.call(settingsSet, { id: 'acme.keys.refresh', value: 'refresh-77' });
    await client.call(shellShow, { screen: 'packages' });
    const bin = await waitFor('the bin beside Acme keys', () =>
      overlay.read<{ x: number; y: number } | null>(`(() => {
        const box = document.querySelector('[aria-label="Remove Acme keys"]')?.getBoundingClientRect();
        return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null;
      })()`),
    );
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await overlay.send('Input.dispatchMouseEvent', { type, x: bin.x, y: bin.y, button: 'left', clickCount: 1 });
    await waitFor('the question to remove', () => overlay.read<boolean>(`document.body.innerText.includes('but its secrets are cleared')`));
    await app.windowShot('package-secrets-remove');
    await pressButton(overlay, 'Remove');
    await waitFor('Acme keys to be removed', async () => !(await client.call(packagesList, {})).packages.some((p) => p.id === 'acme.keys'));
    assert.deepEqual(JSON.parse(readFileSync(join(profile, 'secrets.json'), 'utf8')), {});
    console.log('  removing the package, keeping its settings, clears both its secrets too');
  } finally {
    opened?.close();
    await app.quit();
  }
}
