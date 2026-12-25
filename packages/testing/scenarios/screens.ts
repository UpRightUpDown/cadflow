// The shell and its screens in light and dark: the sidebar and toolbar, the palette, the keys
// screen with a clash, and the settings screen with a changed setting. The palette opens on a short
// list, and typing finds the rest with the best match selected. Check for updates and the tour have
// their buttons on the settings screen.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { commandsList, commandsRun, keysAdd, keysList, keysRemove, settingsSet, shellShow } from '@cadflow/contracts/shell';
import { findPage, isOverlayPage, isShellPage } from '../src/devtools.ts';
import { saw } from '../src/evidence.ts';
import { button, key, press, typeText } from '../src/input.ts';
import { launchApp } from '../src/launcher.ts';
import { poll } from '../src/poll.ts';

for (const theme of ['light', 'dark'] as const) {
  const app = await launchApp({ theme });
  try {
    await app.client.call(tabsOpen, { url: 'https://example.com' });
    await app.client.call(tabsOpen, { url: 'https://en.wikipedia.org/wiki/Gear' });
    await app.windowShot('shell');

    await app.record('palette-opens', () => app.client.call(shellShow, { screen: 'palette' }));
    await app.windowShot('palette');
    const overlay = await findPage(join(app.run, 'profile'), 'the overlay page', isOverlayPage);
    const shellPage = await findPage(join(app.run, 'profile'), 'the shell page', isShellPage);
    const listed = () => overlay.read<string[]>(`[...document.querySelectorAll('[cmdk-item]')].map((item) => item.dataset.value)`);
    const opensOn = await listed();
    assert.ok(opensOn.includes('settings.open') && !opensOn.some((id) => ['updates.check', 'tabs.new', 'tour.start', 'app.quit'].includes(id)), opensOn.join());
    saw(`${theme}: the palette opens on ${opensOn.join(', ')}`);
    // One letter brings in the typed ones; what is selected is the first in the list, whatever came in.
    const selected = () => overlay.read<string | null>(`document.querySelector('[cmdk-item][data-selected="true"]')?.dataset.value ?? null`);
    for (const [at, letter] of [...'check for updates'].entries()) {
      await typeText(overlay, letter);
      await poll(`the best match selected after ${at + 1} letters`, async () => (await listed())[0] === (await selected()));
    }
    assert.equal(await selected(), 'updates.check');
    await app.windowShot('palette-typed');
    await key(overlay, 'Enter');
    // This copy runs from source, so the check says it cannot update.
    await poll('what the check found', () => shellPage.read<boolean>(`document.body.innerText.includes('This copy of cadflow does not update itself.')`));
    saw(`${theme}: typing "check for updates" selects it, and Enter runs it`);
    await app.client.call(shellShow, { screen: 'palette', search: 'quit cadflow' });
    await poll('no match', () => overlay.read<boolean>(`document.body.innerText.includes('No command matches.')`));
    saw(`${theme}: Quit cadflow is not in the palette`);

    // Your binding on keys cadflow already uses: both show the clash, and yours runs.
    await app.client.call(keysAdd, { keys: 'Ctrl+T', command: 'tabs.reopen' });
    const { bindings } = await app.client.call(keysList, {});
    const yours = bindings.find((b) => b.command === 'tabs.reopen' && b.source === 'you');
    assert.deepEqual([yours?.runs, yours?.clashesWith], [true, ['tabs.new']]);
    assert.equal(bindings.find((b) => b.command === 'tabs.new')?.runs, false);
    await app.client.call(shellShow, { screen: 'keys' });
    await app.windowShot('keys-clash');
    await app.client.call(keysRemove, { keys: 'Ctrl+T', command: 'tabs.new' });
    assert.match(readFileSync(join(app.userFolder, 'keys.json'), 'utf8'), /"-tabs\.new"/);

    await app.client.call(settingsSet, { id: 'search.engine', value: 'duckduckgo' });
    await app.client.call(shellShow, { screen: 'settings' });
    await app.windowShot('settings');
    await app.client.call(shellShow, { screen: 'settings', search: 'updates' });
    await poll('the check button', () => overlay.read<boolean>(`[...document.querySelectorAll('button')].some((b) => b.textContent === 'Check for updates')`));
    await app.windowShot('settings-updates');
    await app.client.call(shellShow, { screen: 'settings', search: 'tour' });
    await app.windowShot('settings-tour');
    // With the toolbar and sidebar hidden, the tour shows them again, since it points at them.
    await app.client.call(commandsRun, { id: 'bars.hide' });
    await press(overlay, button('Take the tour'));
    await poll('the tour over the pages', async () => {
      const { commands } = await app.client.call(commandsList, {});
      const can = (id: string) => commands.find((command) => command.id === id)?.available;
      return can('tour.end') === true && can('screen.close') === false && can('bars.hide') === true;
    });
    await app.windowShot('settings-tour-started');
    saw(`${theme}: Settings has Check for updates, and Take the tour, which closes the screen, shows the hidden toolbar and sidebar, and starts it`);
  } finally {
    await app.quit();
  }
}
