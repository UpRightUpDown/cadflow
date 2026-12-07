// The first-run tour in light and dark (PRD B25): it shows on a fresh user folder and moves on as
// each step is done through outside control, as a person's mouse or keys would do it. It ends,
// starts again from its command, and does not show again on a user folder that has seen it.
import assert from 'node:assert/strict';
import { tabsOpen } from '@cadflow/contracts/operations';
import { commandsList, commandsRun, shellShow } from '@cadflow/contracts/shell';
import type { ControlClient } from '@cadflow/control/client';
import { launchApp } from '../src/launcher.ts';

const touring = async (client: ControlClient) =>
  (await client.call(commandsList, {})).commands.some((command) => command.id === 'tour.end' && command.available);

let run = '';
for (const theme of ['light', 'dark'] as const) {
  const app = await launchApp({ tour: true, env: { ...process.env, CADFLOW_THEME: theme } });
  run = app.run;
  try {
    assert.equal(await touring(app.client), true, 'the tour shows on a fresh user folder');
    console.log(`  picture: ${await app.windowShot(`${theme}-1-tabs`)}`);
    await app.client.call(tabsOpen, { url: 'https://example.com' });
    console.log(`  picture: ${await app.windowShot(`${theme}-2-palette`)}`);
    await app.client.call(shellShow, { screen: 'palette' });
    console.log(`  picture: ${await app.windowShot(`${theme}-3-keys`)}`);
    await app.client.call(shellShow, { screen: 'keys' });
    console.log(`  picture: ${await app.windowShot(`${theme}-4-packages`)}`);
    await app.client.call(shellShow, { screen: 'packages' });
    console.log(`  picture: ${await app.windowShot(`${theme}-5-done`)}`);

    await app.client.call(shellShow, { screen: null });
    await app.client.call(commandsRun, { id: 'tour.end' });
    assert.equal(await touring(app.client), false, 'the tour ends');
    console.log(`  picture: ${await app.windowShot(`${theme}-6-ended`)}`);
    await app.client.call(commandsRun, { id: 'tour.start' });
    assert.equal(await touring(app.client), true, 'the tour starts again from its command');
    console.log(`  picture: ${await app.windowShot(`${theme}-7-again`)}`);
  } finally {
    await app.quit();
  }
}

// The same user folder again: it has seen the tour.
const again = await launchApp({ run, tour: true });
try {
  assert.equal(await touring(again.client), false, 'the tour shows only once');
  console.log(`  picture: ${await again.windowShot('second-start')}`);
} finally {
  await again.quit();
}
