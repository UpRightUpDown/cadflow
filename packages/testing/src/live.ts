// `npm run live -- --user-folder <empty folder> [--url <address>]` starts the built app on a fresh
// profile signed in to Onshape on the shared test session, opens the address given, and prints
// where it runs as JSON. Drive it with `npx cadflow ... --user-folder` as usual, and close it with
// `npx cadflow quit`. Any number run at once.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { tabsOpen } from '@cadflow/contracts/operations';
import { startSignedIn } from './onshape-session.ts';

const { values } = parseArgs({ options: { 'user-folder': { type: 'string' }, url: { type: 'string' } } });
if (!values['user-folder']) {
  console.error('Say which empty folder to run on with --user-folder <folder>.');
  process.exit(2);
}
const userFolder = resolve(values['user-folder']);
const profile = join(mkdtempSync(join(tmpdir(), 'cadflow-live-')), 'profile');
// Its settings make the user folder not new, so the first-run tour does not show, and the first
// tab is a page outside Onshape.
const { client, quit } = await startSignedIn({ userFolder, profile, detached: true });
try {
  const tab = values.url ? (await client.call(tabsOpen, { url: values.url })).tab.id : undefined;
  console.log(JSON.stringify({ userFolder, profile, tab }, null, 2));
} catch (error) {
  // Nothing else would close it.
  await quit();
  throw error;
} finally {
  await client.close();
}
