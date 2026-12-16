import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { appQuit, tabsClose, tabsOpen } from '@cadflow/contracts/operations';
import type { ControlClient } from '@cadflow/control/client';
import { launch } from '@cadflow/control/launch';
import { shellPage } from '@cadflow/contracts/shell-page';
import type { TestRun } from '@cadflow/contracts/test-run';
import { poll, Stop } from './poll.ts';

// A test run's cadflow, started with DevTools on and read and driven through Chromium's DevTools
// protocol, for what outside control does not offer, such as reading a page or giving it a person's input.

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
  const { client, child } = await launch({ userFolder, profile, detached: options.detached ?? false, show, test: { ...options.test, devTools: true }, env, args: ['--remote-debugging-port=0', ...(options.args ?? [])] });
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

/** The DevTools port of the cadflow started on `profile` by `startWithDevtools`. */
function devtoolsPort(profile: string): Promise<number> {
  return poll('DevTools to start', async () => {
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

// The built shell's page and what follows its #, which tells the window's page from the overlay's.
function shellRole(url: string): string | null {
  const at = url.indexOf('#');
  const [page, role] = at < 0 ? [url, ''] : [url.slice(0, at), url.slice(at + 1)];
  return page === shellPage ? role : null;
}

/** Whether a page's address is the shell's own page in the window, for `findPage`. */
export const isShellPage = (url: string): boolean => shellRole(url) === '';

/** Whether a page's address is the shell's overlay, for `findPage`. */
export const isOverlayPage = (url: string): boolean => shellRole(url) === 'overlay';

/** One page, driven through DevTools. */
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
      for (const waiter of this.waiting.values()) waiter.reject(new Stop('The page closed.'));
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

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Stop('The page closed.'));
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
  const target = await poll(what, async () => (await pages(port)).find((each) => match(each.url)));
  return Page.open(target.webSocketDebuggerUrl);
}

/** Opens an Onshape page in a tab of its own, hands the page to `act`, and closes the tab. */
export async function onOnshape<T>(client: ControlClient, profile: string, act: (page: Page) => Promise<T>, url = onshapeHome): Promise<T> {
  const port = await devtoolsPort(profile);
  const before = new Set((await pages(port)).map((target) => target.id));
  const { tab } = await client.call(tabsOpen, { url });
  try {
    const target = await poll('the new tab', async () => (await pages(port)).find((t) => !before.has(t.id) && t.url.startsWith('https://cad.onshape.com/')));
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
