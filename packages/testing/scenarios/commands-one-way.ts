// A command behaves the same wherever it starts, in light and dark. The toolbar's problem button
// opens its screen through the screen's command. Choosing a command in the palette closes the
// palette through screen.close, then runs it, so a package that hears commands hears both. A
// command that fails from the palette says why in the toolbar, as it would from its key.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eventsRead } from '@cadflow/contracts/events';
import { tabsOpen } from '@cadflow/contracts/operations';
import { packagesAgree, packagesInstall } from '@cadflow/contracts/package-install';
import { commandsRun, shellShow } from '@cadflow/contracts/shell';
import { findPage, waitFor, type Page } from '../src/devtools.ts';
import { examplePackages, launchApp } from '../src/launcher.ts';
import { quietStart } from '../src/onshape-session.ts';

// Acme parts' count fails until a parts folder is chosen.
const source = mkdtempSync(join(tmpdir(), 'cadflow-acme-parts-'));
cpSync(join(examplePackages, 'acme.parts'), source, { recursive: true });

// Clicks the first element that `find` returns, the way a person's mouse does.
async function click(page: Page, what: string, find: string): Promise<void> {
  const at = await waitFor(what, () =>
    page.read<{ x: number; y: number } | null>(`(() => {
      const element = ${find};
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`),
  );
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
  }
}

for (const theme of ['light', 'dark'] as const) {
  // A mistake in keys.json puts a problem button in the toolbar.
  const app = await launchApp({ env: { CADFLOW_THEME: theme }, files: { 'settings.json': quietStart, 'keys.json': '{ oops' } });
  const { client } = app;
  const profile = join(app.run, 'profile');
  const opened: Page[] = [];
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
  try {
    const overlay = await findPage(profile, 'the overlay page', (url) => url.endsWith('#overlay'));
    opened.push(overlay);
    // The shell's own page is the one the overlay's address ends differently from.
    const shell = await findPage(profile, 'the shell page', (url) => url.startsWith('file:') && !url.endsWith('#overlay'));
    opened.push(shell);
    await client.call(tabsOpen, { url: 'https://example.com/' });

    await click(shell, 'the problem button', `[...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('keys.json'))`);
    assert.deepEqual(await finished(1), [{ command: 'keys.open', source: 'shell' }]);
    await waitFor('the Keys screen', () => overlay.read<boolean>(`document.body.innerText.includes('keys.json')`));
    await app.windowShot('problem-opens-keys');
    await client.call(commandsRun, { id: 'screen.close' });
    await finished(1);
    console.log(`  ${theme}: the problem button ran keys.open`);

    const review = (await client.call(packagesInstall, { from: source })).package;
    await client.call(packagesAgree, { id: review.id, review: review.review! });
    // Agreeing to a package is a command too, which the operation runs for the program.
    assert.deepEqual(await finished(1), [{ command: 'packages.agree', source: 'outside' }]);
    await client.call(shellShow, { screen: 'palette', search: 'Count the parts' });
    await click(overlay, 'the Count the parts command', `document.querySelector('[cmdk-item][data-value="acme.parts.count"]')`);
    assert.deepEqual(await finished(2), [
      { command: 'screen.close', source: 'shell' },
      // A host command's failure names its package, as the toolbar's notice does.
      { command: 'acme.parts.count', source: 'shell', error: { code: 'failed', message: 'Acme parts: Choose a parts folder in Settings first.' } },
    ]);
    await waitFor('the failure in the toolbar', () => shell.read<boolean>(`document.body.innerText.includes('Acme parts: Choose a parts folder in Settings first.')`));
    await app.windowShot('palette-failure');
    console.log(`  ${theme}: the palette closed through screen.close, and the failed command said why in the toolbar`);
  } finally {
    for (const page of opened) page.close();
    await app.quit();
  }
}
