import { readFileSync, rmSync, watch } from 'node:fs';
import { join } from 'node:path';
import { appQuit, tabsClose, tabsOpen } from '@cadflow/contracts/operations';
import type { ControlClient } from '@cadflow/control/client';
import { launch } from '@cadflow/control/launch';
import { shellPage } from '@cadflow/contracts/shell-page';
import type { TestRun } from '@cadflow/contracts/test-run';
import { Stop } from './poll.ts';

// A test run's cadflow, started with DevTools on and read and driven through Chromium's DevTools
// protocol, for what outside control does not offer, such as reading a page or giving it a person's
// input. An installed cadflow (CADFLOW_APP) never opens DevTools, so only a run from source has them.

const onshapeHome = 'https://cad.onshape.com/documents';

/**
 * Starts the built app on `userFolder` and `profile` with DevTools on a port Chromium picks, so
 * every helper here can reach it from source. The window works off screen unless `show`, or
 * CADFLOW_SHOW_WINDOW=1 in `env`, for a person who wants to watch. `quit` closes it by its windows
 * and answers once its process has ended.
 */
export async function startWithDevtools(options: {
  userFolder: string;
  profile: string;
  detached?: boolean;
  show?: boolean;
  test?: TestRun;
  env?: NodeJS.ProcessEnv;
  args?: string[];
}) {
  const { userFolder, profile } = options;
  const env = options.env ?? process.env;
  // A restart on the same profile must read the port this start writes, not the last one's.
  rmSync(join(profile, portFile), { force: true });
  const show = options.show ?? env.CADFLOW_SHOW_WINDOW === '1';
  const { client, child } = await launch({
    userFolder,
    profile,
    detached: options.detached ?? false,
    show,
    test: options.test,
    env,
    args: ['--remote-debugging-port=0', ...(options.args ?? [])],
  });
  if (!child) {
    await client.close();
    throw new Error(`cadflow already runs on ${userFolder}. Start on an empty folder.`);
  }
  const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));
  // An app that cannot be asked to quit is not waited for. One that quits is waited for even when
  // detached, which unrefs it: otherwise this process could end first, losing an error thrown after.
  const quit = () =>
    client.call(appQuit, {}).then(
      () => {
        child.ref();
        return exited;
      },
      () => null,
    );
  try {
    await devtoolsWritten(profile, exited, env.CADFLOW_APP);
  } catch (error) {
    await quit();
    throw error;
  }
  return { client, exited, quit };
}

const portFile = 'DevToolsActivePort';

// Where the DevTools of the cadflow started on `profile` answer, or undefined until Chromium has
// written its port file whole: the port, then the browser's own address.
function devtools(profile: string): { port: string; browser: string } | undefined {
  try {
    const [port, browser] = readFileSync(join(profile, portFile), 'utf8').split('\n');
    return port && browser ? { port, browser } : undefined;
  } catch {
    return undefined;
  }
}

// Chromium writes the port file on a thread of its own, which can finish just after the app
// answers outside control, so this waits on the profile folder for it. `installed` is CADFLOW_APP.
async function devtoolsWritten(profile: string, exited: Promise<unknown>, installed: string | undefined): Promise<void> {
  const watcher = watch(profile);
  let timer: NodeJS.Timeout | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const late = installed
        ? `cadflow started without DevTools: CADFLOW_APP names an installed cadflow, ${installed}, which never opens them. Unset CADFLOW_APP to run from source.`
        : `cadflow wrote no DevTools port to ${profile} within 10 s after it answered.`;
      timer = setTimeout(() => reject(new Error(late)), 10_000);
      void exited.then(() => reject(new Error('cadflow closed before its DevTools started.')));
      const check = () => devtools(profile) && resolve();
      // Not filtered by name: Windows names no file when its watch overflows.
      watcher.on('change', check);
      check();
    });
  } finally {
    clearTimeout(timer);
    watcher.close();
  }
}

interface Target {
  targetId: string;
  type: string;
  url: string;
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
  private listeners = new Map<string, (params: unknown) => void>();

  private socket: WebSocket;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message: string } };
      if (message.method) this.listeners.get(message.method)?.(message.params);
      const waiter = message.id === undefined ? undefined : this.waiting.get(message.id);
      if (!waiter) return;
      this.waiting.delete(message.id!);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    });
    socket.addEventListener('close', () => {
      for (const waiter of this.waiting.values()) waiter.reject(new Stop('The page closed.'));
      this.waiting.clear();
      this.listeners.get('close')?.(undefined);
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

  /** Hands `listener` each of DevTools' events named `method`, or 'close' once the connection closes. One listener per event: another replaces it. */
  on(method: string, listener: (params: unknown) => void): void {
    this.listeners.set(method, listener);
  }

  /** The value of an expression in the page, once any promise it makes has settled. */
  async read<T>(expression: string): Promise<T> {
    const answer = (await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })) as {
      result: { value: T };
      exceptionDetails?: { text: string; exception?: { description?: string } };
    };
    if (answer.exceptionDetails)
      throw new Error(`The page could not be read: ${answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text}`);
    return answer.result.value;
  }

  close(): void {
    this.socket.close();
  }
}

/**
 * The browser of the cadflow started on `profile` by `startWithDevtools`, which tells of every page
 * it has, then of each page that comes or changes address. Its own connection speaks DevTools as a
 * page's does. Every failure names `what` was waited for.
 */
async function watchPages(
  profile: string,
  what: string,
): Promise<{ open: Map<string, Target>; next: (match: (target: Target) => boolean) => Promise<Page>; close: () => void }> {
  const at = devtools(profile);
  if (!at) throw new Error(`cadflow on ${profile} has no DevTools, so ${what} cannot be found. Start it with startWithDevtools.`);
  const gone = (error: unknown) => new Stop(`cadflow closed before ${what} opened.`, { cause: error });
  const connection = await Page.open(`ws://127.0.0.1:${at.port}${at.browser}`).catch((error: unknown) => {
    throw gone(error);
  });
  const open = new Map<string, Target>();
  let changed: (() => void) | undefined;
  let closed = false;
  const seen = (params: unknown) => {
    const { targetInfo } = params as { targetInfo: Target };
    if (targetInfo.type !== 'page') return;
    open.set(targetInfo.targetId, targetInfo);
    changed?.();
  };
  connection.on('Target.targetCreated', seen);
  connection.on('Target.targetInfoChanged', seen);
  connection.on('Target.targetDestroyed', (params) => open.delete((params as { targetId: string }).targetId));
  connection.on('close', () => {
    closed = true;
    changed?.();
  });
  // Chromium tells of the pages it has before it answers.
  await connection.send('Target.setDiscoverTargets', { discover: true }).catch((error: unknown) => {
    connection.close();
    throw gone(error);
  });

  // Waits up to a minute for a page that passes `match`, and fails at once if cadflow closes.
  const next = (match: (target: Target) => boolean) =>
    new Promise<Target>((resolve, reject) => {
      const timer = setTimeout(() => {
        const addresses = [...open.values()].map((target) => target.url).join(', ');
        reject(new Error(`Gave up waiting for ${what}. The pages open were: ${addresses || 'none'}.`));
      }, 60_000);
      changed = () => {
        const found = [...open.values()].find(match);
        if (!found && !closed) return;
        clearTimeout(timer);
        if (found) resolve(found);
        else reject(new Stop(`cadflow closed before ${what} opened.`));
      };
      changed();
    }).then((target) =>
      Page.open(`ws://127.0.0.1:${at.port}/devtools/page/${target.targetId}`).catch((error: unknown) => {
        throw new Stop(`${what} closed before it could be read.`, { cause: error });
      }),
    );
  return { open, next, close: () => connection.close() };
}

/** The page of the cadflow started on `profile` whose address passes `match`, once there is one: a tab, or the shell's own pages. */
export async function findPage(profile: string, what: string, match: (url: string) => boolean): Promise<Page> {
  const pages = await watchPages(profile, what);
  try {
    return await pages.next((target) => match(target.url));
  } finally {
    pages.close();
  }
}

/** Opens an Onshape page in a tab of its own, hands the page to `act`, and closes the tab. */
export async function onOnshape<T>(client: ControlClient, profile: string, act: (page: Page) => Promise<T>, url = onshapeHome): Promise<T> {
  const pages = await watchPages(profile, 'the new tab');
  let tab: number | undefined;
  try {
    const before = new Set(pages.open.keys());
    tab = (await client.call(tabsOpen, { url })).tab.id;
    const page = await pages.next((target) => !before.has(target.targetId) && target.url.startsWith(`${new URL(url).origin}/`));
    try {
      return await act(page);
    } finally {
      page.close();
    }
  } finally {
    pages.close();
    // A person may have closed the tab already; that must not hide how `act` ended.
    if (tab !== undefined) await client.call(tabsClose, { id: tab }).catch(() => undefined);
  }
}
