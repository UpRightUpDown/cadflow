// `npm run live -- --user-folder <empty folder> [--url <address>]` starts the built app on a fresh
// profile signed in to Onshape on the shared test session, opens the address given, and prints
// where it runs as JSON. Drive it with `npx cadflow ... --user-folder` as usual, and close it with
// `npx cadflow quit`. Any number run at once.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { appQuit, tabsOpen } from '@cadflow/contracts/operations';
import { launch } from '@cadflow/control/launch';
import { joinSession, quietStart } from './onshape-session.ts';
import { devtoolsArgs } from './devtools.ts';

const { values } = parseArgs({ options: { 'user-folder': { type: 'string' }, url: { type: 'string' } } });
if (!values['user-folder']) {
  console.error('Say which empty folder to run on with --user-folder <folder>.');
  process.exit(2);
}
const userFolder = resolve(values['user-folder']);
// A user folder with a file in it is not new, so the first-run tour does not show, and the first
// tab is a page outside Onshape.
mkdirSync(userFolder, { recursive: true });
const settings = join(userFolder, 'settings.json');
if (!existsSync(settings)) writeFileSync(settings, quietStart);

const profile = join(mkdtempSync(join(tmpdir(), 'cadflow-live-')), 'profile');
// The window works off screen; CADFLOW_SHOW_WINDOW=1 shows it, for a person who wants to watch.
const show = process.env.CADFLOW_SHOW_WINDOW === '1';
const { client, child } = await launch({ userFolder, profile, detached: true, show, args: devtoolsArgs });
if (!child) {
  await client.close();
  throw new Error(`cadflow is already running on ${userFolder}. Use an empty folder.`);
}
try {
  await joinSession(client, profile);
  const tab = values.url ? (await client.call(tabsOpen, { url: values.url })).tab.id : undefined;
  console.log(JSON.stringify({ userFolder, profile, tab }, null, 2));
} catch (error) {
  // Nothing else would close it.
  await client.call(appQuit, {}).catch(() => undefined);
  throw error;
} finally {
  await client.close();
}
