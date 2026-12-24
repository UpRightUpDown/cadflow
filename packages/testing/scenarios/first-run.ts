// The first-run tour in light and dark: it opens on a welcome on a fresh user folder, moves on
// as each step is done through outside control, as a person's mouse or keys would do it, and
// goes back a step. It ends, starts again from its command, and does not show again on a user
// folder that has seen it.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { commandsList, commandsRun, shellShow } from '@cadflow/contracts/shell';
import type { ControlClient } from '@cadflow/control/client';
import { launchApp } from '../src/launcher.ts';
import { poll } from '../src/poll.ts';

const touring = async (client: ControlClient) =>
  (await client.call(commandsList, {})).commands.some((command) => command.id === 'tour.end' && command.available);

// The start page is Onshape's, which can be too busy loading to draw for a few seconds after a start.
const firstPicture = (app: Awaited<ReturnType<typeof launchApp>>, name: string) =>
  poll('the window to draw over the start page', async () => (await app.windowShot(name), true), 30_000);

let run = '';
for (const theme of ['light', 'dark'] as const) {
  const app = await launchApp({ tour: true, theme });
  run = app.run;
  try {
    assert.equal(await touring(app.client), true, 'the tour shows on a fresh user folder');
    await firstPicture(app, '0-welcome');
    await app.client.call(commandsRun, { id: 'tour.next' });
    await app.windowShot('1-tabs');
    await app.client.call(tabsOpen, { url: 'https://example.com' });
    await app.windowShot('2-palette');
    await app.client.call(shellShow, { screen: 'palette' });
    await app.windowShot('3-keys-in-palette');
    await app.client.call(shellShow, { screen: null });
    await app.windowShot('3-keys');
    await app.client.call(shellShow, { screen: 'keys' });
    await app.windowShot('4-packages');
    await app.client.call(shellShow, { screen: 'packages' });
    await app.windowShot('5-done-in-screen');
    await app.client.call(shellShow, { screen: null });
    await app.windowShot('5-done');
    // Back from the last step leaves one step to do again before Next finishes the tour.
    await app.client.call(commandsRun, { id: 'tour.back' });
    await app.client.call(commandsRun, { id: 'tour.next' });
    assert.equal(await touring(app.client), true, 'Back goes back a step');
    await app.client.call(commandsRun, { id: 'tour.next' });
    assert.equal(await touring(app.client), false, 'Next on the last step finishes the tour');

    await app.client.call(commandsRun, { id: 'tour.start' });
    await app.client.call(commandsRun, { id: 'tour.end' });
    assert.equal(await touring(app.client), false, 'the tour ends');
    await app.windowShot('6-ended');
    await app.client.call(commandsRun, { id: 'tour.start' });
    assert.equal(await touring(app.client), true, 'the tour starts again from its command');
    await app.windowShot('7-again');
  } finally {
    await app.quit();
  }
}

// The same user folder again: it has seen the tour.
const again = await launchApp({ run, tour: true });
try {
  assert.equal(await touring(again.client), false, 'the tour shows only once');
  await firstPicture(again, 'second-start');
} finally {
  await again.quit();
}
