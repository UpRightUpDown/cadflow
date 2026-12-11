// A cadflow link opens its Onshape page in a tab: one cadflow is started with, and one sent while
// cadflow runs, as Windows and Linux pass a link: a second start, with the link as an argument,
// that hands it to the running cadflow. A link to another site opens nothing.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { tabsList } from '@cadflow/contracts/operations';
import { appCommand, childEnv } from '@cadflow/control/launch';
import { waitFor } from '../src/devtools.ts';
import { launchApp } from '../src/launcher.ts';

const link = (url: string) => `cadflow://open?url=${encodeURIComponent(url)}`;
const onshape = (url: string) => new URL(url).hostname.endsWith('onshape.com');

const app = await launchApp({ args: [link('https://cad.onshape.com/documents?from=start')] });
try {
  const tabs = async () => (await app.client.call(tabsList, {})).tabs;
  // Onshape sends a page with no sign-in to its sign-in page, so the tab is known by its host.
  await waitFor('the link cadflow started with to open', async () => (await tabs()).find((tab) => onshape(tab.url)));
  console.log(`  started with a link: ${(await tabs()).map((tab) => tab.url).join(', ')}`);

  // The link arrives as a second start on the same profile, which hands it over and ends.
  const sendLink = async (url: string) => {
    const { command, args } = appCommand(process.env);
    const env = childEnv(process.env, { userFolder: app.userFolder, profile: join(app.run, 'profile') });
    const child = spawn(command, [...args, link(url)], { env, stdio: 'ignore' });
    const code = await new Promise((resolve) => child.once('exit', resolve));
    assert.equal(code, 0);
  };
  const before = (await tabs()).length;
  await sendLink('https://example.com/');
  await sendLink('https://cad.onshape.com/documents?from=running');
  const after = await waitFor('the link sent while running to open', async () => {
    const now = await tabs();
    return now.length > before && now;
  });
  // The example.com link came first, so had it opened a tab it would be here too.
  assert.equal(after.length, before + 1);
  const opened = after.at(-1)!;
  assert.ok(onshape(opened.url), opened.url);
  assert.equal(opened.active, true);
  assert.ok(!after.some((tab) => tab.url.startsWith('https://example.com')));
  console.log(`  sent while running: ${opened.url}`);
  await app.windowShot('link-opened');
} finally {
  await app.quit();
}
