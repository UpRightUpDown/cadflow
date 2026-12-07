// The shell and its screens in light and dark: the tab strip and toolbar, the palette, the keys
// screen with a clash, and the settings screen with a changed setting.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tabsOpen } from '@cadflow/contracts/operations';
import { keysAdd, keysList, keysRemove, settingsSet, shellShow } from '@cadflow/contracts/shell';
import { launchApp } from '../src/launcher.ts';

for (const theme of ['light', 'dark'] as const) {
  const app = await launchApp({ env: { ...process.env, CADFLOW_THEME: theme } });
  try {
    await app.client.call(tabsOpen, { url: 'https://example.com' });
    await app.client.call(tabsOpen, { url: 'https://en.wikipedia.org/wiki/Gear' });
    console.log(`  picture: ${await app.windowShot(`${theme}-shell`)}`);

    await app.client.call(shellShow, { screen: 'palette' });
    console.log(`  picture: ${await app.windowShot(`${theme}-palette`)}`);

    // Your binding on keys cadflow already uses: both show the clash, and yours runs.
    await app.client.call(keysAdd, { keys: 'Ctrl+T', command: 'tabs.reopen' });
    const { bindings } = await app.client.call(keysList, {});
    const yours = bindings.find((b) => b.command === 'tabs.reopen' && b.source === 'you');
    assert.deepEqual([yours?.runs, yours?.clashesWith], [true, ['tabs.new']]);
    assert.equal(bindings.find((b) => b.command === 'tabs.new')?.runs, false);
    await app.client.call(shellShow, { screen: 'keys' });
    console.log(`  picture: ${await app.windowShot(`${theme}-keys-clash`)}`);
    await app.client.call(keysRemove, { keys: 'Ctrl+T', command: 'tabs.new' });
    assert.match(readFileSync(join(app.userFolder, 'keys.json'), 'utf8'), /"-tabs\.new"/);

    await app.client.call(settingsSet, { id: 'search.engine', value: 'duckduckgo' });
    await app.client.call(shellShow, { screen: 'settings' });
    console.log(`  picture: ${await app.windowShot(`${theme}-settings`)}`);
  } finally {
    await app.quit();
  }
}
