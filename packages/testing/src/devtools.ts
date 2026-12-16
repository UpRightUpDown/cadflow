import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { appQuit, tabsClose, tabsOpen } from '@cadflow/contracts/operations';
import type { ControlClient } from '@cadflow/control/client';
import { launch } from '@cadflow/control/launch';
import type { TestRun } from '@cadflow/contracts/test-run';

// A test run's cadflow, started with DevTools on and read and driven through Chromium's DevTools protocol: what outside control
// does not offer, such as cookies, or whether a page is signed in.


const onshapeHome = 'https://cad.onshape.com/documents';

/**
 * Starts the built app on `userFolder` and `profile` with DevTools on a port Chromium picks, so
 * every helper here can reach it. The window works off screen unless `show`, or
 * CADFLOW_SHOW_WINDOW=1 in `env`, for a person who wants to watch. `quit` closes it by its windows
 * and answers once its process has ended.
 */
export async function startWithDevtools(options: { userFolder: string; profile: string; detached?: boolean; show?: boolean; test?: TestRun; env?: NodeJS.ProcessEnv; args?: string[] }) {
  const { userFolder, profile } = options;
  const env = options.env ?? process.env;
  // A restart on the same profile must read the port this start writes, not the last one's.
  rmSync(join(profile, 'DevToolsActivePort'), { force: true });
  const show = options.show ?? env.CADFLOW_SHOW_WINDOW === '1';
  const { client, child } = await launch({ userFolder, profile, detached: options.detached ?? false, show, test: options.test, env, args: ['--remote-debugging-port=0', ...(options.args ?? [])] });
  if (!child) {
    await client.close();
    throw new Error(`cadflow already runs on ${userFolder}. Start on an empty folder.`);
  }
  const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));
  // An app that cannot be asked to quit, or that a package kept open, is not waited for. One that
  // quits is waited for even when detached, which unrefs it: otherwise this process could end
  // first, losing an error thrown after.
  const quit = () =>
    client.call(appQuit, {}).then(
      ({ stoppedBy }) => {
        if (stoppedBy) return null;
        child.ref();
        return exited;
      },
      () => null,
    );
  return { client, exited, quit };
}

/** What a page answers once its DevTools connection has closed: nothing more will come from it. */
class PageClosed extends Error {
  constructor() {
    super('The page closed.');
  }
}

/** Tries `check` every half second until it answers something; a failed try counts as not yet, unless the page closed. */
export async function waitFor<T>(what: string, check: () => Promise<T | undefined | null | false>, within = 60_000): Promise<T> {
  const end = Date.now() + within;
  for (;;) {
    // A page between two addresses cannot be read for a moment; that counts as not yet.
    const found = await check().catch((error: unknown) => {
      if (error instanceof PageClosed) throw error;
      return undefined;
    });
    if (found) return found;
    if (Date.now() > end) throw new Error(`Gave up waiting for ${what}.`);
    await new Promise((done) => setTimeout(done, 500));
  }
}

/** The DevTools port of the cadflow started on `profile` by `startWithDevtools`. */
function devtoolsPort(profile: string): Promise<number> {
  return waitFor('DevTools to start', async () => {
    const file = join(profile, 'DevToolsActivePort');
    return existsSync(file) ? Number(readFileSync(file, 'utf8').split('\n')[0]) : undefined;
  }, 10_000);
}

interface Target {
  id: string;
  type: string;
  url: string;
  webSocketDebuggerUrl: string;
}

async function pages(port: number): Promise<Target[]> {
  const answer = await fetch(`http://127.0.0.1:${port}/json/list`);
  return ((await answer.json()) as Target[]).filter((target) => target.type === 'page');
}

/** One page, or the browser itself, driven through DevTools. */
export class Page {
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
      for (const waiter of this.waiting.values()) waiter.reject(new PageClosed());
      this.waiting.clear();
    });
  }

  static open(url: string): Promise<Page> {
    const socket = new WebSocket(url);
    return new Promise((resolve, reject) => {
      socket.addEventListener('open', () => resolve(new Page(socket)), { once: true });
      socket.addEventListener('error', () => reject(new Error('DevTools refused the connection.')), { once: true });
    });
  }

  /** The browser of the cadflow started on `profile`, for what is not one page's, such as cookies. */
  static async browser(profile: string): Promise<Page> {
    const port = await devtoolsPort(profile);
    const version = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as { webSocketDebuggerUrl: string };
    return Page.open(version.webSocketDebuggerUrl);
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new PageClosed());
    const id = ++this.next;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject }));
  }

  /** The value of an expression in the page, once any promise it makes has settled. */
  async read<T>(expression: string): Promise<T> {
    const answer = (await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })) as { result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } };
    if (answer.exceptionDetails) throw new Error(`The page could not be read: ${answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text}`);
    return answer.result.value;
  }

  close(): void {
    this.socket.close();
  }
}

/** The page of the cadflow started on `profile` whose address passes `match`, once there is one: a tab, or the shell's own pages. */
export async function findPage(profile: string, what: string, match: (url: string) => boolean): Promise<Page> {
  const port = await devtoolsPort(profile);
  const target = await waitFor(what, async () => (await pages(port)).find((each) => match(each.url)));
  return Page.open(target.webSocketDebuggerUrl);
}

/** Presses the button with this text the way a person's mouse does, through real input. */
export async function pressButton(page: Page, text: string): Promise<void> {
  const at = await waitFor(`the ${text} button`, () =>
    page.read<{ x: number; y: number } | null>(`(() => {
      const button = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)});
      if (!button) return null;
      const box = button.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`),
  );
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
  }
}

/**
 * Presses the element `selector` finds the way a person's mouse does, through real input, even inside
 * the closed shadow roots a package's interface draws in, which only DevTools can see into.
 */
export async function pressHidden(page: Page, selector: string): Promise<void> {
  const at = await waitFor(`${selector} on the page`, async () => {
    await page.send('DOM.getDocument', { depth: -1, pierce: true });
    const { searchId, resultCount } = (await page.send('DOM.performSearch', { query: selector, includeUserAgentShadowDOM: false })) as { searchId: string; resultCount: number };
    const { nodeIds } = resultCount === 0 ? { nodeIds: [] } : ((await page.send('DOM.getSearchResults', { searchId, fromIndex: 0, toIndex: 1 })) as { nodeIds: number[] });
    await page.send('DOM.discardSearchResults', { searchId });
    if (nodeIds.length === 0) return null;
    const { model } = (await page.send('DOM.getBoxModel', { nodeId: nodeIds[0] })) as { model: { content: number[] } };
    const [x1, y1, , , x3, y3] = model.content as [number, number, number, number, number, number];
    return { x: (x1 + x3) / 2, y: (y1 + y3) / 2 };
  });
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
  }
}

/** Opens an Onshape page in a tab of its own, hands the page to `act`, and closes the tab. */
export async function onOnshape<T>(client: ControlClient, profile: string, act: (page: Page) => Promise<T>, url = onshapeHome): Promise<T> {
  const port = await devtoolsPort(profile);
  const before = new Set((await pages(port)).map((target) => target.id));
  const { tab } = await client.call(tabsOpen, { url });
  try {
    const target = await waitFor('the new tab', async () => (await pages(port)).find((t) => !before.has(t.id) && t.url.startsWith('https://cad.onshape.com/')));
    const page = await Page.open(target.webSocketDebuggerUrl);
    try {
      return await act(page);
    } finally {
      page.close();
    }
  } finally {
    // A person may have closed the tab already; that must not hide how `act` ended.
    await client.call(tabsClose, { id: tab.id }).catch(() => undefined);
  }
}

// Where a page is, and whether its session is live, asked from the page as Onshape's own session
// check asks it: the current user from /api/users/session, judged by Onshape's rule for a signed-in
// user. An ended session answers with no user. With fetch, not Onshape's user resource, as that
// answers only while Angular's digest runs, and a stuck page would hang the run. A page whose
// services are not up answers no session; an answer other than a user or none throws, so it counts
// as not known yet, never as signed out.
// oxlint-disable-next-line cadflow/onshape-only-in-toolkit -- test tooling asks the page whether a run is signed in; no command a person has does
const look = `(async () => {
  const seen = { onshape: location.origin === 'https://cad.onshape.com', path: location.pathname, ready: document.readyState === 'complete', session: null };
  const auth = window.btTs?.injector?.AuthenticationService;
  if (!seen.onshape || !seen.ready || seen.path.startsWith('/signin') || !auth?.checkUserIsSignedIn) return seen;
  const answer = await fetch('/api/users/session', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
  if (answer.status !== 200 && answer.status !== 204) throw new Error('Onshape answered ' + answer.status + ' for the current user.');
  const user = answer.status === 200 ? await answer.json() : null;
  return { ...seen, session: auth.checkUserIsSignedIn(user) ? 'signed-in' : 'signed-out' };
})()`;

/** What one look at an Onshape page shows. */
export interface Seen {
  onshape: boolean;
  path: string;
  ready: boolean;
  session: 'signed-in' | 'signed-out' | null;
}

/**
 * Whether a page `seen` this way is signed in, signed out, or not known yet. The sign-in page is
 * signed out; elsewhere, Onshape's answer about the session decides, not the address, as a page
 * can sit on /documents a while after its session has ended. Waiting for a person to `signIn`,
 * only signed in counts.
 */
export function judge(seen: Seen, signIn: boolean): 'signed-in' | 'signed-out' | undefined {
  if (!seen.onshape || !seen.ready) return undefined;
  const state = seen.path.startsWith('/signin') ? 'signed-out' : (seen.session ?? undefined);
  return signIn && state === 'signed-out' ? undefined : state;
}

// Onshape moves a page whose session has ended to /signin within a few seconds. One still on
// /documents after this long is held there, and cadflow's sign-back-in, which starts on /signin,
// would never run.
const heldFor = 15_000;

/**
 * Whether the page is signed in to Onshape, or on its sign-in page or with an ended session. With
 * `signIn`, it waits for a person to sign in, for as long as `signIn` gives them, and sends a page
 * held on /documents with an ended session to /signin, as Onshape would.
 */
export function settles(page: Page, signIn?: { within: number }): Promise<'signed-in' | 'signed-out'> {
  let since: number | undefined;
  return waitFor('Onshape to say whether it is signed in', async () => {
    const seen = await page.read<Seen>(look);
    if (signIn && seen.session === 'signed-out' && seen.path.startsWith('/documents')) {
      since ??= Date.now();
      if (Date.now() - since >= heldFor) {
        since = undefined;
        await page.send('Page.navigate', { url: 'https://cad.onshape.com/signin' });
      }
    } else since = undefined;
    return judge(seen, signIn !== undefined);
  }, signIn?.within);
}

/** Whether the cadflow behind `client` is signed in to Onshape. Opening Onshape renews the session. */
export function isSignedIn(client: ControlClient, profile: string): Promise<boolean> {
  return onOnshape(client, profile, async (page) => (await settles(page)) === 'signed-in');
}
