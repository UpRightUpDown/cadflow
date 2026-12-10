import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve as absolute } from 'node:path';
import { appQuit, tabsClose, tabsOpen } from '@cadflow/contracts/operations';
import { commandsList, commandsRun } from '@cadflow/contracts/shell';
import type { ControlClient } from '@cadflow/control/client';
import { launch } from '@cadflow/control/launch';
import { readAccount, storeAccount } from './onshape-account.ts';

// Signs test profiles in to Onshape, and keeps them signed in, with no one at the computer.
//
// Onshape ends a session after four idle hours. Opening Onshape on a profile renews its session,
// so running this every two hours keeps a profile signed in. When the page really is Onshape's
// sign-in page, it types the stored test account into it with real input through DevTools, the way
// a person would. Onshape's sign-in runs a bot check; once it refuses, this stops trying on that
// profile until someone has looked, so the account is never flagged by retries.

/** What a launch needs so that the profile can be signed in: DevTools on a port Chromium picks. */
export const signInArgs = ['--remote-debugging-port=0'];

const home = 'https://cad.onshape.com/documents';
const refusedMark = 'cadflow-sign-in-refused.txt';
// Signed out, Onshape loads the page and moves to /signin about a second later, so a page counts as
// signed in only once it has stayed off /signin this long.
const settledFor = 10_000;
const longest = 60_000;

/** Removes a DevTools port file left by an earlier run, so the next launch's is the one read. */
export function forgetDevtoolsPort(profile: string): void {
  rmSync(join(profile, 'DevToolsActivePort'), { force: true });
}

interface Target {
  id: string;
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

async function waitFor<T>(what: string, check: () => Promise<T | undefined | null | false>, within = longest): Promise<T> {
  const end = Date.now() + within;
  for (;;) {
    // A page between two addresses cannot be read for a moment; that counts as not yet.
    const found = await check().catch(() => undefined);
    if (found) return found;
    if (Date.now() > end) throw new Error(`Gave up waiting for ${what}.`);
    await new Promise((done) => setTimeout(done, 500));
  }
}

async function targets(port: number): Promise<Target[]> {
  const answer = await fetch(`http://127.0.0.1:${port}/json/list`);
  return ((await answer.json()) as Target[]).filter((target) => target.type === 'page');
}

// One page, driven through the DevTools protocol.
class Page {
  private next = 0;
  private waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

  private socket: WebSocket;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message: string } };
      const waiter = message.id === undefined ? undefined : this.waiting.get(message.id);
      if (!waiter) return;
      this.waiting.delete(message.id!);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    });
    socket.addEventListener('close', () => {
      for (const waiter of this.waiting.values()) waiter.reject(new Error('The page closed.'));
      this.waiting.clear();
    });
  }

  static open(url: string): Promise<Page> {
    const socket = new WebSocket(url);
    return new Promise((resolve, reject) => {
      socket.addEventListener('open', () => resolve(new Page(socket)), { once: true });
      socket.addEventListener('error', () => reject(new Error('DevTools refused the connection to the page.')), { once: true });
    });
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('The page closed.'));
    const id = ++this.next;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject }));
  }

  // Only ever reads the page: values typed in never pass through here.
  async read<T>(expression: string): Promise<T> {
    const answer = (await this.send('Runtime.evaluate', { expression, returnByValue: true })) as { result: { value: T }; exceptionDetails?: { text: string } };
    if (answer.exceptionDetails) throw new Error(`The page could not be read: ${answer.exceptionDetails.text}`);
    return answer.result.value;
  }

  close(): void {
    this.socket.close();
  }
}

interface Seen {
  onshape: boolean;
  path: string;
  ready: boolean;
  email: boolean;
  password: boolean;
  // The page's visible text, a line each: what appears after a click is Onshape's answer to it.
  lines: string[];
}

const look = `(() => {
  const shown = (el) => !!el && el.getBoundingClientRect().width > 0;
  return {
    onshape: location.origin === 'https://cad.onshape.com',
    path: location.pathname,
    ready: document.readyState === 'complete',
    email: shown(document.querySelector('input[name=username]')),
    password: shown(document.querySelector('input[name=password]')),
    lines: (document.body?.innerText ?? '').split('\\n').map((line) => line.trim()).filter(Boolean),
  };
})()`;

// What Onshape said since `before`, such as "Email not recognized.", for the failure message.
async function onshapeSaid(page: Page, before: Seen, otherwise: string): Promise<string> {
  const said = (await page.read<Seen>(look)).lines.filter((line) => !before.lines.includes(line)).join(' ');
  return said ? `Onshape said "${said}"` : otherwise;
}

// Whether the page settles signed in, or on the sign-in page.
async function settle(page: Page): Promise<'signed-in' | 'signed-out'> {
  let since = 0;
  return waitFor('Onshape to show either a signed-in page or its sign-in page', async () => {
    const seen = await page.read<Seen>(look);
    // Never types into, or trusts, a page that is not Onshape's own.
    if (!seen.onshape) return undefined;
    if (seen.path.startsWith('/signin')) {
      since = 0;
      return seen.email || seen.password ? 'signed-out' : undefined;
    }
    if (!seen.ready) return undefined;
    since ||= Date.now();
    return Date.now() - since >= settledFor ? 'signed-in' : undefined;
  });
}

// A real click in the middle of the element the expression finds.
async function click(page: Page, element: string, what: string, within = longest): Promise<void> {
  const box = await waitFor(what, () =>
    page.read<{ x: number; y: number } | null>(`(() => {
      const el = ${element};
      if (!el || el.getBoundingClientRect().width === 0) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`),
    within,
  );
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
}

// Replaces whatever the focused field holds, as Ctrl+A and typing would.
async function type(page: Page, text: string): Promise<void> {
  const selectAll = { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2, commands: ['selectAll'] };
  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...selectAll });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...selectAll });
  await page.send('Input.insertText', { text });
}

const shownButton = (pattern: string) =>
  `[...document.querySelectorAll('button')].find((b) => ${pattern}.test(b.innerText.trim()) && b.getBoundingClientRect().width > 0)`;

async function signIn(page: Page, profile: string): Promise<void> {
  const mark = join(profile, refusedMark);
  if (existsSync(mark)) {
    throw new Error(`An earlier automatic sign-in on this profile went wrong, so this one does not try again: ${readFileSync(mark, 'utf8').trim()} Sign in once by hand on this profile, then delete ${mark}.`);
  }
  const account = await readAccount();
  if (!account) throw new Error('No Onshape test account is stored. Store it with `node packages/testing/src/onshape-sign-in.ts --store <email file> <password file>`.');

  const fail = (why: string) => {
    writeFileSync(mark, `${new Date().toISOString()} ${why}\n`);
    return new Error(`Onshape did not take the automatic sign-in: ${why} Nothing more is tried on this profile until someone deletes ${mark}.`);
  };
  try {
    // Onshape asks for the email first, then the password.
    const first = await page.read<Seen>(look);
    if (first.email) {
      await click(page, `document.querySelector('input[name=username]')`, 'the email field');
      await type(page, account.email);
    }
    if (!first.password) {
      const before = await page.read<Seen>(look);
      const continueButton = shownButton('/^(continue|next)$/i');
      await click(page, continueButton, 'the Continue button');
      // A Continue pressed straight after typing is sometimes dropped, so it is pressed again while
      // Onshape's sign-in page has said nothing new and still shows the button. Anything Onshape says,
      // or leaving the page, ends the retries.
      let presses = 1;
      let quiet = true;
      let pressedAt = Date.now();
      const asked = await waitFor('the password field', async () => {
        const seen = await page.read<Seen>(look);
        if (seen.onshape && seen.path.startsWith('/signin') && seen.password) return true;
        quiet &&= seen.onshape && seen.path.startsWith('/signin') && seen.lines.every((line) => before.lines.includes(line));
        if (quiet && presses < 3 && Date.now() - pressedAt > 6_000) {
          presses++;
          pressedAt = Date.now();
          // A button gone by now is not waited for: the password field may be on its way.
          await click(page, continueButton, 'the Continue button', 1_000);
        }
        return false;
      }, 20_000).catch(() => false);
      if (!asked) throw fail(`${await onshapeSaid(page, before, 'The password field never came.')} after the email.`);
    }
    await click(page, `document.querySelector('input[name=password]')`, 'the password field');
    await type(page, account.password);
    const before = await page.read<Seen>(look);
    await click(page, `[...document.querySelectorAll('button[type=submit]')].find((b) => b.getBoundingClientRect().width > 0)`, 'the Sign in button');
    const left = await waitFor('Onshape to leave its sign-in page', async () => !(await page.read<Seen>(look)).path.startsWith('/signin')).catch(() => false);
    if (!left) throw fail(`${await onshapeSaid(page, before, 'It stayed on the sign-in page.')} after the password.`);
    if ((await settle(page)) !== 'signed-in') throw fail('It went back to the sign-in page after signing in.');
  } catch (error) {
    if (existsSync(mark)) throw error;
    throw fail(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Makes sure the cadflow behind `client`, started on `profile` with `signInArgs`, is signed in to
 * Onshape: it opens Onshape in a tab of its own, signs in there if the page really is the sign-in
 * page, and closes the tab. Opening Onshape also renews the session.
 */
export async function ensureSignedIn(client: ControlClient, profile: string): Promise<'signed-in' | 'signed-in-again'> {
  const port = await waitFor('DevTools to start', async () => {
    const file = join(profile, 'DevToolsActivePort');
    return existsSync(file) ? Number(readFileSync(file, 'utf8').split('\n')[0]) : undefined;
  }, 10_000);
  const before = new Set((await targets(port)).map((target) => target.id));
  const { tab } = await client.call(tabsOpen, { url: home });
  try {
    const target = await waitFor('the new tab', async () => (await targets(port)).find((t) => !before.has(t.id) && t.url.startsWith('https://cad.onshape.com/')));
    const page = await Page.open(target.webSocketDebuggerUrl);
    try {
      if ((await settle(page)) === 'signed-in') return 'signed-in';
      await signIn(page, profile);
      return 'signed-in-again';
    } finally {
      page.close();
    }
  } finally {
    await client.call(tabsClose, { id: tab.id });
  }
}

// Chromium holds this file open while it runs on the profile.
function inUse(profile: string): boolean {
  const lock = join(profile, 'lockfile');
  if (!existsSync(lock)) return false;
  try {
    closeSync(openSync(lock, 'r+'));
    return false;
  } catch {
    return true;
  }
}

/** Waits until no cadflow runs on the profile, so it can be copied whole. */
export async function whenFree(profile: string): Promise<void> {
  await waitFor(`${profile} to be free`, async () => !inUse(profile)).catch(() => {
    throw new Error(`Another cadflow is still running on ${profile}, so it cannot be copied.`);
  });
}

// The profiles a person's own cadflow uses (see the app's profile.ts). This never touches them.
function personsProfile(profile: string): boolean {
  const appData = process.env.APPDATA;
  return !!appData && [join(appData, 'cadflow'), join(appData, 'cadflow-dev')].some((own) => absolute(own).toLowerCase() === absolute(profile).toLowerCase());
}

/**
 * Starts cadflow on a test profile, signs it in if Onshape signed it out, and closes cadflow by its
 * window. A profile a cadflow is already running on is left to that run, which keeps it signed in.
 */
export async function keepSignedIn(profile: string): Promise<'signed-in' | 'signed-in-again' | 'in-use'> {
  if (personsProfile(profile)) throw new Error(`${profile} is a person's own cadflow profile. Only test profiles are signed in this way.`);
  if (!existsSync(profile)) throw new Error(`${profile} does not exist.`);
  if (inUse(profile)) return 'in-use';
  const userFolder = mkdtempSync(join(tmpdir(), 'cadflow-sign-in-'));
  try {
    forgetDevtoolsPort(profile);
    const { client, child } = await launch({ userFolder, profile, detached: false, args: signInArgs });
    if (!child) throw new Error('A fresh user folder already had a cadflow running on it.');
    const exited = new Promise((done) => child.once('exit', done));
    try {
      const touring = (await client.call(commandsList, {})).commands.some((command) => command.id === 'tour.end' && command.available);
      if (touring) await client.call(commandsRun, { id: 'tour.end' });
      return await ensureSignedIn(client, profile);
    } finally {
      await client.call(appQuit, {});
      await exited;
    }
  } finally {
    rmSync(userFolder, { recursive: true, force: true });
  }
}

// node packages/testing/src/onshape-sign-in.ts <profile>...
// node packages/testing/src/onshape-sign-in.ts --store <email file> <password file>
if (import.meta.main) {
  const given = process.argv.slice(2);
  if (given[0] === '--store') {
    if (given.length !== 3) throw new Error('Usage: onshape-sign-in.ts --store <email file> <password file>');
    const [email, password] = given.slice(1).map((file) => readFileSync(file!, 'utf8').replace(/\r?\n$/, ''));
    await storeAccount({ email: email!, password: password! });
    console.log('Stored the Onshape test account in Windows Credential Manager.');
  } else {
    if (given.length === 0) throw new Error('Usage: onshape-sign-in.ts <profile>...');
    for (const profile of given) {
      try {
        console.log(`${new Date().toISOString()} ${profile} ${await keepSignedIn(profile)}`);
      } catch (error) {
        console.log(`${new Date().toISOString()} ${profile} failed: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
      }
    }
  }
}
