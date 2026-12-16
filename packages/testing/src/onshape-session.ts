import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { appQuit, tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { toolkitChecks } from '@cadflow/contracts/package';
import type { ControlClient } from '@cadflow/control/client';
import { launch } from '@cadflow/control/launch';
import { startWithDevtools } from './devtools.ts';
import { poll } from './poll.ts';

// One Onshape session, shared by every test run at once.
//
// A person signs the test account in once with `npm run sign-in`, in cadflow on a profile kept in
// the home folder, outside every repository. Chromium keeps the session in that profile's cookie
// store. Each run starts on a fresh profile with a copy of the store, so it is signed in as the
// person was. Onshape lets many browsers use one session at once, and every run renews it. Onshape
// ends it after four idle hours, and then a run stops at once: only a person signs in.

const keptProfile = join(homedir(), '.cadflow-test-session', 'profile');
// Chromium's cookie store in a profile. Only on Windows does Chromium keep it in Network, where its
// network sandbox may write.
const cookieStore = process.platform === 'win32' ? join('Network', 'Cookies') : 'Cookies';
const ask = 'Ask the person to run `npm run sign-in`.';

/** Settings for a run's user folder: no first-run tour, and a first tab outside Onshape, so a run opens only the Onshape pages it asks for. */
export const quietStart = '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n';

/**
 * Starts the built app on `userFolder` and a fresh `profile`, as `startWithDevtools` does, signed in
 * on the shared session, and opens the Onshape document at `address` in a tab, whose id it answers
 * once the document shows. A user folder with no settings yet gets `quietStart`. If the session has
 * ended, it quits the app and throws.
 */
export async function startSignedIn(options: Parameters<typeof startWithDevtools>[0], address: string): Promise<Awaited<ReturnType<typeof startWithDevtools>> & { tab: number }> {
  if (!existsSync(join(keptProfile, cookieStore))) throw new Error(`No one has signed in to the shared Onshape test session on this computer. ${ask}`);
  cpSync(join(keptProfile, cookieStore), join(options.profile, cookieStore));
  const settings = join(options.userFolder, 'settings.json');
  mkdirSync(options.userFolder, { recursive: true });
  if (!existsSync(settings)) writeFileSync(settings, quietStart);
  const started = await startWithDevtools(options);
  try {
    const { tab } = await started.client.call(tabsOpen, { url: address });
    await shows(started.client, tab.id, address);
    return { ...started, tab: tab.id };
  } catch (error) {
    // The caller gets no app to quit, so this closes it.
    await started.quit();
    throw error;
  }
}

// The id of the Onshape document an address opens, or undefined when it opens none. `npm run live`
// refuses an address without one.
export function documentId(url: string): string | undefined {
  const address = URL.parse(url);
  if (address?.protocol !== 'https:' || !/(^|\.)onshape\.com$/.test(address.hostname)) return undefined;
  return /^\/documents\/([0-9a-f]{24})(\/|$)/.exec(address.pathname)?.[1];
}

// Waits until the tab shows its Onshape document, or throws once Onshape has sent it to its sign-in
// page, where Onshape sends a document opened on an ended session.
async function shows(client: ControlClient, tab: number, address: string): Promise<void> {
  let last: string | undefined;
  const seen = await poll('the Onshape document to open, or Onshape to ask for a sign-in', async () => {
    last = (await client.call(tabsList, {})).tabs.find((each) => each.id === tab)?.url ?? last;
    if (last && new URL(last).pathname.startsWith('/signin')) return 'ended';
    return (await client.call(toolkitChecks, { id: tab })).place !== 'none' && 'shown';
  }).catch((error: unknown) => {
    // On the document's own address, signing in again is unlikely to help: the page did not finish
    // loading, or the toolkit does not recognize it.
    const why = last && documentId(last) === documentId(address) ? "the page did not finish loading, or the toolkit does not recognize Onshape's page." : `the shared Onshape test session may have ended. ${ask}`;
    throw new Error(`The tab did not show the Onshape document within a minute, and Onshape did not ask for a sign-in. It was last on ${last ?? 'no address'}, so ${why}`, { cause: error });
  });
  if (seen === 'ended') throw new Error(`The shared Onshape test session has ended. ${ask}`);
}

// npm run sign-in: a person signs in to the test account in cadflow on the kept profile, and it quits
// once Onshape has let them in, so Chromium writes its cookie store whole. From source, so the store
// is plain text, which a run from source and an installed cadflow (CADFLOW_APP) can both read.
if (import.meta.main) {
  const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-sign-in-'));
  writeFileSync(join(userFolder, 'settings.json'), '{ "tabs.restore": false, "tabs.home": "https://cad.onshape.com/signin" }\n');
  const { CADFLOW_APP: _installed, ...env } = process.env;
  const { client, child } = await launch({ userFolder, profile: keptProfile, detached: false, show: true, env });
  // The user folder is new, so no other cadflow runs on it and this one has a process.
  let closed = false;
  const exited = new Promise<void>((done) =>
    child!.once('exit', () => {
      closed = true;
      done();
    }),
  );
  console.log('Sign in to the Onshape test account in the cadflow window. It closes once Onshape lets you in, or after half an hour.');
  // Onshape sends a person it let in from its sign-in page to their documents.
  const inside = poll('a sign-in', async () => (await client.call(tabsList, {})).tabs.some(({ url }) => url.startsWith('https://cad.onshape.com/documents')), 30 * 60_000);
  const signedIn = await Promise.race([inside.then(() => true, () => false), exited.then(() => false)]);
  // Quit by cadflow itself, so Chromium writes its cookie store whole.
  if (!closed) {
    // The person may close the window at the same moment, and outside control stops answering first.
    await client.call(appQuit, {}).catch(() => undefined);
    await exited;
  }
  await client.close();
  console.log(signedIn ? `Signed in. Test runs now start from the session kept in ${keptProfile}.` : 'Onshape did not let you in before cadflow closed. Run `npm run sign-in` again.');
  rmSync(userFolder, { recursive: true, force: true });
  process.exit(signedIn ? 0 : 1);
}
