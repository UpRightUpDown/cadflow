// A cadflow link opens its Onshape page in a tab: one cadflow is started with, and one sent while
// cadflow runs, as Windows and Linux pass a link: a second start, with the link as an argument,
// that hands it to the running cadflow, after the `--` cadflow registers its links with. A link to
// another site opens nothing and is refused. A run that works off screen stays off screen.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { logsRead, tabsList } from '@cadflow/contracts/operations';
import { appCommand, childEnv } from '@cadflow/control/launch';
import { waitFor } from '../src/devtools.ts';
import { launchApp } from '../src/launcher.ts';

const link = (url: string) => `cadflow://open?url=${encodeURIComponent(url)}`;
const onshape = (url: string) => new URL(url).hostname.endsWith('onshape.com');

const app = await launchApp({
  args: [link('https://cad.onshape.com/documents?from=start')],
  // The first tab is not Onshape, so only the link can open one.
  files: { 'settings.json': '{ "tabs.restore": false, "tabs.home": "https://example.com/", "updates.mode": "off" }\n' },
});
try {
  const tabs = async () => (await app.client.call(tabsList, {})).tabs;
  // Onshape sends a page with no sign-in to its sign-in page, so the tab is known by its host.
  const started = await waitFor('the link cadflow started with to open', async () => {
    const now = await tabs();
    return now.length === 2 && now;
  });
  assert.ok(started[1]!.active && onshape(started[1]!.url), started[1]!.url);
  console.log(`  started with a link: ${started.map((tab) => tab.url).join(', ')}`);
  // An off-screen run saves no place: the link did not bring the window onto the screen.
  if (!process.env.CADFLOW_APP && process.env.CADFLOW_SHOW_WINDOW !== '1') {
    assert.equal(JSON.parse(readFileSync(join(app.run, 'profile', 'session.json'), 'utf8')).window, undefined);
  }

  // The link arrives as a second start on the same profile, which hands it over and ends.
  const sendLink = async (url: string) => {
    const { command, args } = appCommand(process.env);
    const env = childEnv(process.env, { userFolder: app.userFolder, profile: join(app.run, 'profile') });
    const child = spawn(command, [...args, '--', link(url)], { env, stdio: 'ignore' });
    const code = await new Promise((resolve) => child.once('exit', resolve));
    assert.equal(code, 0);
  };
  const before = (await tabs()).length;
  await sendLink('https://cad.onshape.com/documents?from=running');
  const after = await waitFor('the link sent while running to open', async () => {
    const now = await tabs();
    return now.length > before && now;
  });
  assert.equal(after.length, before + 1);
  const opened = after.at(-1)!;
  assert.ok(onshape(opened.url), opened.url);
  assert.equal(opened.active, true);
  console.log(`  sent while running: ${opened.url}`);
  await app.windowShot('link-opened');

  const { next } = await app.client.call(logsRead, { limit: 1 });
  await sendLink('https://example.com/');
  const refused = await app.client.call(logsRead, { after: next, grep: 'cadflow link was refused', wait: true });
  assert.equal(refused.lines.length, 1);
  // The refusal is read from the log, not pictured: a picture taken after a second start brings
  // the window forward can take longer than the notice stays up.
  assert.equal((await tabs()).length, after.length);
} finally {
  await app.quit();
}
