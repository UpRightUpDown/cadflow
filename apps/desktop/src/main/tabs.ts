import { WebContentsView, type BrowserWindow, type WebContents } from 'electron';
import type { Tab } from '@cadflow/contracts/operations';
import { OperationError } from '@cadflow/runtime/operations';

// tabs.open answers once the page has loaded, so a screenshot after it shows the page. A page that
// keeps loading gets its answer after this long anyway.
const longestLoad = 30_000;
const notDrawn = 'The tab is not drawn: the window is covered, minimised or on a locked screen.';
// Reopen remembers this many closed tabs.
const closedKept = 25;

interface Entry {
  id: number;
  // A restored tab gets its page only when it is first shown, so a start with many tabs is quick.
  view: WebContentsView | null;
  url: string;
  title: string;
  favicon?: string;
}

export interface TabsOptions {
  preload: string;
  /** Where pages start, below the shell's rows, or 0 while the shell is hidden. */
  top: () => number;
  onChange: () => void;
  /** Each new page, so keys and the text-box tracking can be attached to it. */
  onContents: (contents: WebContents) => void;
}

/**
 * The window's tabs, in strip order: one sandboxed page each, filling the window below the shell,
 * with one on screen at a time. Every link a page opens in a new window opens here as a tab
 * (PRD B2).
 */
export class Tabs {
  readonly #window: BrowserWindow;
  readonly #options: TabsOptions;
  readonly #entries = new Map<number, Entry>();
  #order: number[] = [];
  #active: number | null = null;
  #nextId = 1;
  #closed: { url: string; title: string; index: number }[] = [];

  constructor(window: BrowserWindow, options: TabsOptions) {
    this.#window = window;
    this.#options = options;
    window.on('resize', () => this.layout());
    window.on('closed', () => {
      for (const entry of this.#entries.values()) entry.view?.webContents.close();
      this.#entries.clear();
    });
  }

  get count(): number {
    return this.#order.length;
  }

  get canReopen(): boolean {
    return this.#closed.length > 0;
  }

  get activeId(): number | null {
    return this.#active;
  }

  /** The page on screen, if it has one. */
  activeContents(): WebContents | null {
    return this.#active === null ? null : (this.#entries.get(this.#active)?.view?.webContents ?? null);
  }

  /** `after` puts the tab after that one, as for a link it opened; `at` puts it at that place. */
  async open(url: string, options: { background?: boolean; wait?: boolean; after?: number; at?: number } = {}): Promise<Tab> {
    const entry: Entry = { id: this.#nextId++, view: null, url, title: '' };
    this.#entries.set(entry.id, entry);
    const after = options.after === undefined ? -1 : this.#order.indexOf(options.after);
    const at = options.at ?? (after >= 0 ? after + 1 : this.#order.length);
    this.#order.splice(Math.min(at, this.#order.length), 0, entry.id);
    const loaded = this.#createView(entry);
    if (!options.background || this.#active === null) this.#show(entry.id);
    else this.#options.onChange();
    if (options.wait) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([loaded, new Promise((resolve) => (timer = setTimeout(resolve, longestLoad)))]);
      clearTimeout(timer);
    }
    return this.#describe(entry.id);
  }

  /** Puts back the tabs of the last run. Only the one on screen loads now. */
  restore(tabs: readonly { url: string; title: string }[], active: number): void {
    for (const { url, title } of tabs) {
      const entry: Entry = { id: this.#nextId++, view: null, url, title };
      this.#entries.set(entry.id, entry);
      this.#order.push(entry.id);
    }
    const shown = this.#order[active] ?? this.#order[0];
    if (shown !== undefined) this.#show(shown);
  }

  list(): Tab[] {
    return this.#order.map((id) => this.#describe(id));
  }

  switch(id: number): Tab {
    this.#entry(id);
    this.#show(id);
    return this.#describe(id);
  }

  /** The tab after or before the one on screen, going round. */
  step(by: 1 | -1): void {
    if (this.#active === null || this.#order.length < 2) return;
    const index = this.#order.indexOf(this.#active);
    this.#show(this.#order[(index + by + this.#order.length) % this.#order.length]!);
  }

  close(id: number): void {
    const entry = this.#entry(id);
    const index = this.#order.indexOf(id);
    this.#closed.push({ url: entry.view?.webContents.getURL() || entry.url, title: this.#title(entry), index });
    if (this.#closed.length > closedKept) this.#closed.shift();
    if (entry.view) {
      this.#window.contentView.removeChildView(entry.view);
      entry.view.webContents.close();
    }
    this.#entries.delete(id);
    this.#order.splice(index, 1);
    if (this.#active === id) {
      this.#active = null;
      // Like other browsers: the tab to the right takes its place, else the one to the left.
      const next = this.#order[index] ?? this.#order[index - 1];
      if (next !== undefined) return this.#show(next);
    }
    this.#options.onChange();
  }

  move(id: number, index: number): Tab[] {
    this.#entry(id);
    this.#order.splice(this.#order.indexOf(id), 1);
    this.#order.splice(Math.min(index, this.#order.length), 0, id);
    this.#options.onChange();
    return this.list();
  }

  async reopen(): Promise<Tab> {
    const closed = this.#closed.pop();
    if (!closed) throw new OperationError('nothing-closed', 'No tab has been closed since cadflow started.');
    return this.open(closed.url, { at: closed.index });
  }

  navigate(id: number | undefined, url: string): Tab {
    const entry = this.#target(id);
    entry.url = url;
    if (entry.view) void entry.view.webContents.loadURL(url).catch(() => {});
    else void this.#createView(entry);
    // After Enter in the address bar the page has the keys, as in other browsers.
    if (entry.id === this.#active) entry.view?.webContents.focus();
    this.#options.onChange();
    return this.#describe(entry.id);
  }

  back(): void {
    const history = this.activeContents()?.navigationHistory;
    if (history?.canGoBack()) history.goBack();
  }

  forward(): void {
    const history = this.activeContents()?.navigationHistory;
    if (history?.canGoForward()) history.goForward();
  }

  reload(): void {
    this.activeContents()?.reload();
  }

  stop(): void {
    this.activeContents()?.stop();
  }

  async capture(id?: number): Promise<{ png: string; width: number; height: number }> {
    const image = await this.captureImage(id);
    const { width, height } = image.getSize();
    return { png: image.toPNG().toString('base64'), width, height };
  }

  async captureImage(id?: number): Promise<Electron.NativeImage> {
    const target = id ?? this.#active;
    if (target === null) throw new OperationError('no-tab', 'No tab is open.');
    const entry = this.#entry(target);
    if (target !== this.#active || !entry.view) throw new OperationError('not-on-screen', 'The tab is not on screen; switch to it first.');
    return entry.view.webContents.capturePage().catch(() => {
      throw new OperationError('not-on-screen', notDrawn);
    });
  }

  /** What to put back next run. */
  saved(): { tabs: { url: string; title: string }[]; active: number } {
    const tabs = this.#order.map((id) => {
      const entry = this.#entries.get(id)!;
      return { url: entry.view?.webContents.getURL() || entry.url, title: this.#title(entry) };
    });
    return { tabs, active: this.#active === null ? 0 : Math.max(0, this.#order.indexOf(this.#active)) };
  }

  layout(): void {
    const { width, height } = this.#window.getContentBounds();
    const top = this.#options.top();
    const bounds = { x: 0, y: top, width, height: Math.max(0, height - top) };
    for (const entry of this.#entries.values()) entry.view?.setBounds(bounds);
  }

  #createView(entry: Entry): Promise<void> {
    const view = new WebContentsView({
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: this.#options.preload },
    });
    entry.view = view;
    const contents = view.webContents;
    // A page's new windows, from target=_blank, window.open or a middle click, open as tabs.
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (/^https?:/.test(url)) void this.open(url, { background: disposition === 'background-tab', after: entry.id });
      return { action: 'deny' };
    });
    const changed = () => this.#options.onChange();
    contents.on('page-title-updated', changed);
    contents.on('did-start-loading', changed);
    contents.on('did-stop-loading', changed);
    contents.on('did-navigate', changed);
    contents.on('did-navigate-in-page', changed);
    contents.on('page-favicon-updated', (_event, favicons) => {
      entry.favicon = favicons.find((icon) => /^(https?|data):/.test(icon));
      changed();
    });
    this.#options.onContents(contents);
    view.setVisible(false);
    // At the bottom, so the shell's overlay stays above every page.
    this.#window.contentView.addChildView(view, 0);
    this.layout();
    // A page that fails to load still has its tab, showing Chromium's error page.
    return contents.loadURL(entry.url).catch(() => {});
  }

  #entry(id: number): Entry {
    const entry = this.#entries.get(id);
    if (!entry) throw new OperationError('tab-not-found', 'No open tab has that id.');
    return entry;
  }

  #target(id: number | undefined): Entry {
    if (id !== undefined) return this.#entry(id);
    if (this.#active === null) throw new OperationError('no-tab', 'No tab is open.');
    return this.#entry(this.#active);
  }

  #title(entry: Entry): string {
    return entry.view?.webContents.getTitle() ?? entry.title;
  }

  #describe(id: number): Tab {
    const entry = this.#entry(id);
    const contents = entry.view?.webContents;
    const url = contents?.getURL() || entry.url;
    return {
      id,
      url,
      // Chromium uses the address as the title until the page names itself.
      title: contents && contents.getTitle() !== url ? contents.getTitle() : entry.title,
      active: id === this.#active,
      loading: contents?.isLoading() ?? false,
      canGoBack: contents?.navigationHistory.canGoBack() ?? false,
      canGoForward: contents?.navigationHistory.canGoForward() ?? false,
      ...(entry.favicon ? { favicon: entry.favicon } : {}),
    };
  }

  #show(id: number): void {
    this.#active = id;
    const entry = this.#entry(id);
    if (!entry.view) void this.#createView(entry);
    for (const [other, { view }] of this.#entries) view?.setVisible(other === id);
    this.layout();
    this.#options.onChange();
  }
}
