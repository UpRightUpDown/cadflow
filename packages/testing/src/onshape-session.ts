import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { appQuit } from '@cadflow/contracts/operations';
import type { ControlClient } from '@cadflow/control/client';
import { launch } from '@cadflow/control/launch';
import { devtoolsArgs, isSignedIn, onOnshape, Page, settles } from './devtools.ts';

// One Onshape session, shared by every test run at once.
//
// Each run starts on a fresh, empty profile. Before it opens Onshape, the session's cookies go into
// it through DevTools, so it is signed in as the last run was. Onshape allows any number of
// browsers on one session at once: each gets its own `on` cookie for the same `on-session-id`, and
// the older ones stay good. So every run uses and renews the same session, and none waits for
// another. Onshape ends the session after four idle hours; then a person signs in once with
// `npm run sign-in`, and every run after that uses the new session.

/** Where the session is kept: in the home folder, outside every repository, readable only by its owner. */
export const sessionFolder = join(homedir(), '.cadflow-test-session');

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

/** The kept session's cookies, or none when no one has signed in yet. */
export function readSession(folder = sessionFolder): Cookie[] {
  const file = join(folder, 'cookies.json');
  if (!existsSync(file)) return [];
  try {
    return stored.parse(JSON.parse(readFileSync(file, 'utf8')));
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
 * Signs in the cadflow behind `client`, started on a fresh `profile` with `devtoolsArgs`, on the
 * shared session, or says how to start a new one when Onshape has ended it.
 */
export async function joinSession(client: ControlClient, profile: string, folder = sessionFolder): Promise<void> {
  await putCookies(profile, readSession(folder));
  if (!(await isSignedIn(client, profile))) {
    throw new Error('The shared Onshape test session has ended: Onshape ends one after four idle hours. Ask the person to run `npm run sign-in` and sign in to the test account in the window it opens.');
  }
}

/**
 * Starts a new shared session: opens Onshape in a window a person can see, waits while they sign
 * in on Onshape's own page, and keeps the session's cookies.
 */
export async function signInByHand(folder = sessionFolder): Promise<void> {
  const run = mkdtempSync(join(tmpdir(), 'cadflow-sign-in-'));
  const profile = join(run, 'profile');
  const userFolder = join(run, 'user');
  mkdirSync(userFolder, { recursive: true });
  writeFileSync(join(userFolder, 'settings.json'), quietStart);
  const { client, child } = await launch({ userFolder, profile, detached: false, show: true, args: devtoolsArgs });
  if (!child) throw new Error('A fresh user folder already had a cadflow running on it.');
  const exited = new Promise((done) => child.once('exit', done));
  try {
    console.log('Sign in to the Onshape test account in the cadflow window.');
    const closed = exited.then(() => {
      throw new Error('The window was closed before signing in.');
    });
    // It also ends when this quits after a sign-in, which is no failure.
    closed.catch(() => undefined);
    await Promise.race([onOnshape(client, profile, (page) => settles(page, { within: 15 * 60_000 })), closed]);
    writeSession(await takeCookies(profile), folder);
  } finally {
    await client.call(appQuit, {}).then(() => exited, () => undefined);
    // A folder left in the temp folder is harmless; failing to remove it must not hide the sign-in's outcome.
    try {
      rmSync(run, { recursive: true, force: true, maxRetries: 5 });
    } catch {}
  }
}

// npm run sign-in
if (import.meta.main) {
  await signInByHand();
  console.log(`Signed in. Test runs now share this session, kept in ${sessionFolder}.`);
}
