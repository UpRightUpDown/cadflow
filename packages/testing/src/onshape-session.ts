import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { ControlClient } from '@cadflow/control/client';
import { isSignedIn, onOnshape, Page, settles, startWithDevtools } from './devtools.ts';

// One Onshape session, shared by every test run at once.
//
// Each run starts on a fresh, empty profile. Before it opens Onshape, the session's cookies go into
// it through DevTools, so it is signed in as the last run was. Onshape allows any number of
// browsers on one session at once: each gets its own `on` cookie for the same `on-session-id`, and
// the older ones stay good. So every run uses and renews the same session, and none waits for
// another. Onshape ends the session after four idle hours. Then the run starts cadflow on a profile
// kept beside the cookies, where a person signed in by hand once with `npm run sign-in`: cadflow
// signs that profile back in with the login it saved, as it does for anyone, and every run uses the
// new session. That profile is kept because a fresh one cannot read a login another saved.

/** Where the session is kept: in the home folder, outside every repository, readable only by its owner. */
const sessionFolder = join(homedir(), '.cadflow-test-session');

/** Settings for a run's user folder that open no Onshape page until the run has the session's cookies. */
export const quietStart = '{ "tabs.restore": false, "tabs.home": "https://example.com/" }\n';

const cookie = z.object({
  name: z.string(),
  value: z.string(),
  domain: z.string(),
  path: z.string(),
  secure: z.boolean(),
  httpOnly: z.boolean(),
  sameSite: z.enum(['Strict', 'Lax', 'None']).optional(),
  // Seconds since 1970; a cookie with none ends with the browser.
  expires: z.number().optional(),
});
type Cookie = z.infer<typeof cookie>;
const stored = z.array(cookie);

// The kept cookies as written, or nothing when no one has signed in yet.
function keptText(folder: string): string {
  const file = join(folder, 'cookies.json');
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

/** The kept session's cookies, from `text` when given, or none when no one has signed in yet. */
export function readSession(folder = sessionFolder, text = keptText(folder)): Cookie[] {
  if (text === '') return [];
  const file = join(folder, 'cookies.json');
  try {
    return stored.parse(JSON.parse(text));
  } catch (error) {
    throw new Error(`The kept Onshape session in ${file} cannot be read. Delete it and sign in again with \`npm run sign-in\`.`, { cause: error });
  }
}

/**
 * Keeps the session's cookies, written whole so a run reading at the same time sees the old ones
 * or the new. Like the tokens gh and aws keep, the file is readable only by its owner: on Windows
 * the home folder already is, and elsewhere its mode says so.
 */
export function writeSession(cookies: Cookie[], folder = sessionFolder): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const file = join(folder, 'cookies.json');
  const next = `${file}.${process.pid}`;
  writeFileSync(next, JSON.stringify(stored.parse(cookies)), { mode: 0o600 });
  chmodSync(next, 0o600);
  renameSync(next, file);
}

/** Onshape's own cookies, as kept: none from another site, and none a site keeps apart per embedding site. */
export function onshapeCookies(all: (Cookie & { partitionKey?: unknown; session?: boolean })[]): Cookie[] {
  return all
    .filter((c) => (c.domain === 'onshape.com' || c.domain.endsWith('.onshape.com')) && c.partitionKey === undefined)
    .map(({ name, value, domain, path, secure, httpOnly, sameSite, expires, session }) => ({
      name, value, domain, path, secure, httpOnly,
      ...(sameSite ? { sameSite } : {}),
      ...(session || expires === undefined || expires < 0 ? {} : { expires }),
    }));
}

async function putCookies(profile: string, cookies: Cookie[]): Promise<void> {
  if (cookies.length === 0) return;
  const browser = await Page.browser(profile);
  try {
    await browser.send('Storage.setCookies', { cookies });
  } finally {
    browser.close();
  }
}

async function takeCookies(profile: string): Promise<Cookie[]> {
  const browser = await Page.browser(profile);
  try {
    const { cookies } = (await browser.send('Storage.getCookies')) as { cookies: (Cookie & { partitionKey?: unknown; session?: boolean })[] };
    return onshapeCookies(cookies);
  } finally {
    browser.close();
  }
}

/**
 * Starts the built app on `userFolder` and a fresh `profile`, as `startWithDevtools` does, and signs
 * it in on the shared session before it opens Onshape: a user folder with no settings yet gets
 * `quietStart`. If it cannot be signed in, it is quit.
 */
export async function startSignedIn(options: Parameters<typeof startWithDevtools>[0]): ReturnType<typeof startWithDevtools> {
  const settings = join(options.userFolder, 'settings.json');
  mkdirSync(options.userFolder, { recursive: true });
  if (!existsSync(settings)) writeFileSync(settings, quietStart);
  const started = await startWithDevtools(options);
  try {
    await joinSession(started.client, options.profile);
  } catch (error) {
    // The caller gets no app to quit, so this closes it.
    await started.quit();
    throw error;
  }
  return started;
}

/**
 * Signs in the cadflow behind `client`, started on a fresh `profile` by `startWithDevtools`, on the
 * shared session. When Onshape has ended it, signs the kept profile back in first, or says how to
 * sign in by hand when cadflow cannot.
 */
async function joinSession(client: ControlClient, profile: string, folder = sessionFolder): Promise<void> {
  const seen = keptText(folder);
  await putCookies(profile, readSession(folder, seen));
  if (await isSignedIn(client, profile)) return;
  const ask = 'Ask the person to run `npm run sign-in` and sign in to the test account in the window it opens.';
  if (!signsInAlone(folder)) throw new Error(`The shared Onshape test session has ended, and cadflow has no login to sign it back in with. ${ask}`);
  console.log('The shared Onshape test session has ended. Signing it back in.');
  try {
    await renewOnce(folder, seen, () => signInKept(folder, { show: false, within: 90_000 }));
    await putCookies(profile, readSession(folder));
    if (!(await isSignedIn(client, profile))) throw new Error('The renewed session did not sign this run in.');
  } catch (error) {
    throw new Error(`The shared Onshape test session has ended and cadflow could not sign it back in. ${ask}`, { cause: error });
  }
}

// Whether cadflow on the kept profile has a login saved and has not stopped signing in on its own.
function signsInAlone(folder: string): boolean {
  try {
    const kept = JSON.parse(readFileSync(join(folder, 'profile', 'onshape-sign-in.json'), 'utf8')) as { login?: unknown; paused?: unknown };
    return typeof kept.login === 'string' && kept.paused !== true;
  } catch {
    return false;
  }
}

/** Signs the kept profile in by hand, in a window a person can see, so cadflow saves the login there. */
function signInByHand(folder = sessionFolder): Promise<void> {
  console.log('Sign in to the Onshape test account in the cadflow window.');
  return inTurn(folder, () => signInKept(folder, { show: true, within: 15 * 60_000 }));
}

/**
 * Runs `act` while no other run signs the kept profile in, as one cadflow at a time can use it. A
 * turn left behind by a run that crashed ends after a while.
 */
export async function inTurn<T>(folder: string, act: () => Promise<T>): Promise<T> {
  const turn = join(folder, 'signing-in');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  for (;;) {
    try {
      mkdirSync(turn);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    try {
      if (Date.now() - statSync(turn).mtimeMs > 20 * 60_000) rmSync(turn, { recursive: true, force: true });
    } catch {}
    await new Promise((done) => setTimeout(done, 1_000));
  }
  try {
    return await act();
  } finally {
    rmSync(turn, { recursive: true, force: true });
  }
}

/**
 * Runs `renew` in this run's turn, unless the kept cookies are no longer the `seen` ones this run
 * found ended: then another run renewed the session first, and this one joins it.
 */
export function renewOnce(folder: string, seen: string, renew: () => Promise<void>): Promise<void> {
  return inTurn(folder, async () => {
    if (keptText(folder) === seen) await renew();
  });
}

/**
 * Opens Onshape in cadflow on the kept profile until it is signed in, by cadflow with the login it
 * saved or by a person, and keeps the session's cookies.
 */
async function signInKept(folder: string, options: { show: boolean; within: number }): Promise<void> {
  const run = mkdtempSync(join(tmpdir(), 'cadflow-sign-in-'));
  const profile = join(folder, 'profile');
  const userFolder = join(run, 'user');
  mkdirSync(userFolder, { recursive: true });
  writeFileSync(join(userFolder, 'settings.json'), quietStart);
  const { client, exited, quit } = await startWithDevtools({ userFolder, profile, show: options.show });
  try {
    const closed = exited.then(() => {
      throw new Error('The window was closed before signing in.');
    });
    // It also ends when this quits after a sign-in, which is no failure.
    closed.catch(() => undefined);
    await Promise.race([onOnshape(client, profile, (page) => settles(page, { within: options.within })), closed]);
    writeSession(await takeCookies(profile), folder);
  } finally {
    await quit();
    // A folder left in the temp folder is harmless; failing to remove it must not hide the sign-in's outcome.
    try {
      rmSync(run, { recursive: true, force: true, maxRetries: 5 });
    } catch {}
  }
}

// npm run sign-in
if (import.meta.main) {
  await signInByHand();
  console.log(`Signed in. Test runs now share this session, kept in ${sessionFolder}, and cadflow signs it back in when Onshape ends it.`);
}
