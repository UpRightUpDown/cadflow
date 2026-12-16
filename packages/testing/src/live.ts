// `npm run live -- --user-folder <empty folder> --url <Onshape document>` starts the built app on a
// fresh profile signed in to Onshape on the shared test session, opens the document, and prints
// where it runs as JSON. Drive it with `npx cadflow ... --user-folder` as usual, and close it with
// `npx cadflow quit`. Any number run at once.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { startSignedIn } from './onshape-session.ts';

const { values } = parseArgs({ options: { 'user-folder': { type: 'string' }, url: { type: 'string' } } });
if (!values['user-folder'] || !values.url) {
  console.error('Say which empty folder to run on with --user-folder <folder>, and which Onshape document to open with --url <address>.');
  process.exit(2);
}
const address = URL.parse(values.url);
if (address?.protocol !== 'https:' || !/(^|\.)onshape\.com$/.test(address.hostname) || !/^\/documents\/[0-9a-f]{24}(\/|$)/.test(address.pathname)) {
  console.error(`${values.url} is not an Onshape document. Give --url the address of one, as https://cad.onshape.com/documents/… is.`);
  process.exit(2);
}
const userFolder = resolve(values['user-folder']);
const profile = join(mkdtempSync(join(tmpdir(), 'cadflow-live-')), 'profile');
const { client, tab } = await startSignedIn({ userFolder, profile, detached: true }, values.url);
await client.close();
console.log(JSON.stringify({ userFolder, profile, tab }, null, 2));
