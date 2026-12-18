import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { tabsList, tabsOpen } from '@cadflow/contracts/operations';
import { toolkitChecks } from '@cadflow/contracts/package';
import type { ControlClient } from '@cadflow/control/client';
import { documentIdOf } from '@cadflow/toolkit/onshape-address';
import { findPage, onOnshape, startWithDevtools } from './devtools.ts';
import { poll } from './poll.ts';

// One Onshape session, shared by every test run at once.
//
// A person signs the test account in once with `npm run sign-in`, in cadflow on a profile kept in
// the home folder, outside every repository. Chromium keeps the session in that profile's cookie
// store. Each run starts on a fresh profile with a copy of the store, so it is signed in as the
// person was. Onshape lets many browsers use one session at once, and ends it about four hours
// after the sign-in, however much runs use it. Then a run stops at once: only a person signs in.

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
export async function startSignedIn(
  options: Parameters<typeof startWithDevtools>[0],
  address: string,
): Promise<Awaited<ReturnType<typeof startWithDevtools>> & { tab: number }> {
  const started = await startOnSession(options);
  try {
    const before = new Set((await started.client.call(tabsList, {})).tabs.map((each) => each.id));
    // tabs.open answers once the page says where it is, which a page Onshape never finishes does
    // not, so the run finds the new tab itself and `shows` keeps the time limit.
    started.client.call(tabsOpen, { url: address }).catch(() => {});
    const tab = await poll(
      'the tab for the Onshape document to open',
      async () => (await started.client.call(tabsList, {})).tabs.find((each) => !before.has(each.id))?.id,
    );
    await shows(started.client, tab, address);
    return { ...started, tab };
  } catch (error) {
    // The caller gets no app to quit, so this closes it.
    await started.quit();
    throw error;
  }
}

// Starts the built app as `startWithDevtools` does, on a fresh `profile` with a copy of the kept
// cookie store. A user folder with no settings yet gets `quietStart`.
function startOnSession(options: Parameters<typeof startWithDevtools>[0]): ReturnType<typeof startWithDevtools> {
  if (!existsSync(join(keptProfile, cookieStore))) throw new Error(`No one has signed in to the shared Onshape test session on this computer. ${ask}`);
  cpSync(join(keptProfile, cookieStore), join(options.profile, cookieStore));
  const settings = join(options.userFolder, 'settings.json');
  mkdirSync(options.userFolder, { recursive: true });
  if (!existsSync(settings)) writeFileSync(settings, quietStart);
  return startWithDevtools(options);
}

/**
 * Page code that answers whether the page is signed in to Onshape, or null while it cannot tell
 * yet. It asks as Onshape's own pages ask, for the current user, whom Onshape answers with no one
 * once a session has ended. The address alone does not tell: a page can sit on /documents a while
 * after its session has ended.
 */
export const session = `(async () => {
  if (location.origin !== 'https://cad.onshape.com' || document.readyState !== 'complete') return null;
  if (location.pathname.startsWith('/signin')) return 'signed-out';
  const answer = await fetch('/api/users/session', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
  return answer.status === 200 ? 'signed-in' : answer.status === 204 ? 'signed-out' : null;
})()`;

// Whether a fresh profile with a copy of the kept cookie store is signed in, as each run's is.
async function sessionKept(env: NodeJS.ProcessEnv): Promise<boolean> {
  const run = mkdtempSync(join(tmpdir(), 'cadflow-sign-in-'));
  const profile = join(run, 'profile');
  try {
    const { client, quit } = await startOnSession({ userFolder: join(run, 'user'), profile, env });
    try {
      const seen = await onOnshape(client, profile, (page) =>
        poll('Onshape to say whether the kept session signs a new profile in', () => page.read<string | null>(session)),
      );
      return seen === 'signed-in';
    } finally {
      await quit();
    }
  } finally {
    // The copy holds a live session, so it does not stay in the temp folder; failing to remove it
    // must not change what the check found.
    try {
      rmSync(run, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      console.log(`The copy of the session in ${run} could not be removed. Delete it by hand.`);
    }
  }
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
    const why =
      last && documentIdOf(last) === documentIdOf(address)
        ? "the page did not finish loading, or the toolkit does not recognize Onshape's page."
        : `the shared Onshape test session may have ended. ${ask}`;
    throw new Error(
      `The tab did not show the Onshape document within a minute, and Onshape did not ask for a sign-in. It was last on ${last ?? 'no address'}, so ${why}`,
      { cause: error },
    );
  });
  if (seen === 'ended') throw new Error(`The shared Onshape test session has ended. ${ask}`);
}

// npm run sign-in: a person signs in to the test account in cadflow on the kept profile, and it quits
// once Onshape answers the page as signed in, so Chromium writes its cookie store whole. Then it
// checks the store as runs use it. From source, so the store is plain text, which a run from source
// and an installed cadflow (CADFLOW_APP) can both read.
if (import.meta.main) {
  const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-sign-in-'));
  writeFileSync(join(userFolder, 'settings.json'), '{ "tabs.restore": false, "tabs.home": "https://cad.onshape.com/signin" }\n');
  const { CADFLOW_APP: _installed, ...env } = process.env;
  const { exited, quit } = await startWithDevtools({ userFolder, profile: keptProfile, show: true, env });
  console.log('Sign in to the Onshape test account in the cadflow window. It closes once Onshape lets you in, or after half an hour.');
  // A window the person closes ends the wait at once, as its page can no longer be read.
  const inside = findPage(keptProfile, "Onshape's sign-in page", (url) => url.startsWith('https://cad.onshape.com/')).then((page) =>
    poll('a sign-in', async () => (await page.read(session)) === 'signed-in', 30 * 60_000).finally(() => page.close()),
  );
  const signedIn = await Promise.race([
    inside.then(
      () => true,
      () => false,
    ),
    exited.then(() => false),
  ]);
  // Quit by cadflow itself, so Chromium writes its cookie store whole. The person may have closed the
  // window already, and outside control stops answering first.
  await quit();
  await exited;
  rmSync(userFolder, { recursive: true, force: true });
  let kept = false;
  let unchecked: string | undefined;
  try {
    kept = signedIn && (await sessionKept(env));
  } catch (error) {
    unchecked = error instanceof Error ? error.message : String(error);
  }
  if (kept) console.log(`Signed in. Test runs now start from the session kept in ${keptProfile}.`);
  else if (unchecked)
    console.log(
      `Onshape let you in, but checking that a new profile with a copy of the cookie store kept in ${keptProfile} is signed in did not finish:\n${unchecked}\nRun \`npm run sign-in\` again.`,
    );
  else if (signedIn)
    console.log(
      `Onshape let you in, but a new profile with a copy of the cookie store kept in ${keptProfile} is not signed in, so test runs would not be. Run \`npm run sign-in\` again.`,
    );
  else console.log('Onshape did not let you in before cadflow closed. Run `npm run sign-in` again.');
  process.exit(kept ? 0 : 1);
}
