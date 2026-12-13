import { WebContentsView, type BrowserWindow, type WebContents } from 'electron';
import type { Tab } from '@cadflow/contracts/operations';
import { readPackageTabUrl } from '@cadflow/contracts/package-tab';
import { OperationError } from '@cadflow/runtime/operations';

/**
 * The session every package's own tab shares. It holds none of Onshape's cookies, and each package
 * is an origin of its own in it, so a package's tab reaches neither Onshape nor another package.
 */
export const packageTabPartition = 'package-tabs';
const isPackageTab = (url: string) => readPackageTabUrl(url) !== null;

// tabs.open answers once the page has loaded, so a screenshot after it shows the page. A page that
// keeps loading gets its answer after this long anyway.
const longestLoad = 30_000;
const notDrawn = 'The tab is not drawn: the window is covered, minimised or on a locked screen.';
// How long a picture waits for a page just opened to draw its first frame.
const firstFrameWait = 2000;
// Reopen remembers this many closed tabs.
const closedKept = 25;

interface Entry {
  id: number;
  // A restored tab gets its page only when it is first shown, so a start with many tabs is quick.
  view: WebContentsView | null;
  url: string;
  title: string;
  favicon?: string;
  /** Whether its page is a package's own tab, which lives in the package session with its own preload. */
  packaged?: boolean;
  /** The address `show` opened it at, which still names it after its page moves on. */
  shown?: string;
}

interface TabsOptions {
  preload: string;
  /** The preload of a package's own tab: the small `cadflow` its page gets. */
  packagePreload: string;
  /** Where pages start, below the shell's rows, or 0 while the shell is hidden. */
  top: () => number;
  onChange: () => void;
  /** A page closed itself, and with it its tab. */
  onPageClosed: () => void;
  /** Each new page, so keys and the text-box tracking can be attached to it. */
  onContents: (contents: WebContents) => void;
  /** Each new tab's page, which packages may run in. */
  onPage: (contents: WebContents) => void;
  /**
   * A tab is about to close because the person or a program asked: its packages' chain for
   * tab.closing runs first, and can stop it.
   */
  closing: (contents: WebContents, id: number) => Promise<{ stoppedBy?: string }>;
}

/**
 * The window's tabs, in strip order: one sandboxed page each, filling the window below the shell,
 * with one on screen at a time. Every link a page opens in a new window opens here as a tab.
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
      for (const entry of this.#entries.values()) this.#live(entry)?.close();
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

  /** A tab's page, or the one on screen without an id. */
  contentsOf(id?: number): WebContents | null {
    const entry = this.#target(id);
    return this.#live(entry);
  }

  /** The page on screen, if it has one. */
  activeContents(): WebContents | null {
    const entry = this.#active === null ? undefined : this.#entries.get(this.#active);
    return entry ? this.#live(entry) : null;
  }

  /** `at` puts the tab at that place. */
  async open(url: string, options: { background?: boolean; wait?: boolean; at?: number } = {}): Promise<Tab> {
    const entry = this.#add(url, options);
    const loaded = this.#createView(entry);
    this.#place(entry, options.background);
    if (options.wait) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([loaded, new Promise((resolve) => (timer = setTimeout(resolve, longestLoad)))]);
      clearTimeout(timer);
    }
    return this.#describe(entry.id);
  }

  /** Brings the tab showing this address on screen, or opens one: a package's tab opens once. */
  async show(url: string): Promise<Tab> {
    // The tab this address was shown in still counts while it shows a page of the same package.
    const at = readPackageTabUrl(url)?.id;
    const open = this.#order.find((id) => {
      const entry = this.#entries.get(id)!;
      const address = this.#address(entry);
      return address === url || (at !== undefined && entry.shown === url && readPackageTabUrl(address)?.id === at);
    });
    const tab = open === undefined ? await this.open(url) : this.switch(open);
    this.#entries.get(tab.id)!.shown = url;
    return tab;
  }

  /** Closes, without asking its page and past reopening, each tab whose address fails the test, as when a package stops. */
  closeWhere(test: (url: string) => boolean): void {
    for (const id of this.#order.filter((each) => test(this.#address(this.#entries.get(each)!)))) this.#remove(id, false);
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

  /** Closes a tab, unless a package in it stops that; then answers which package did. */
  async close(id: number): Promise<{ stoppedBy?: string }> {
    const live = this.#live(this.#entry(id));
    if (live) {
      const { stoppedBy } = await this.#options.closing(live, id);
      if (stoppedBy) return { stoppedBy };
    }
    // Asked twice, or closed by its own page meanwhile.
    if (this.#entries.has(id)) this.#remove(id, true);
    return {};
  }

  // `remember`: whether reopen can bring it back. A page that closed itself is not remembered.
  #remove(id: number, remember: boolean): void {
    const entry = this.#entry(id);
    const index = this.#order.indexOf(id);
    const live = this.#live(entry);
    if (remember) {
      this.#closed.push({ url: live?.getURL() || entry.url, title: live?.getTitle() || entry.title, index });
      if (this.#closed.length > closedKept) this.#closed.shift();
    }
    this.#entries.delete(id);
    this.#order.splice(index, 1);
    if (entry.view) {
      this.#window.contentView.removeChildView(entry.view);
      live?.close();
    }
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
    // A page goes between Onshape and a package's tab only by a fresh page, in the other session.
    if (entry.view && Boolean(entry.packaged) !== isPackageTab(url)) this.#drop(entry);
    const live = this.#live(entry);
    if (live) void live.loadURL(url).catch(() => {});
    else void this.#createView(entry);
    // After Enter in the address bar the page has the keys, as in other browsers.
    if (entry.id === this.#active) this.#live(entry)?.focus();
    this.#options.onChange();
    return this.#describe(entry.id);
  }

  // Each acts on the tab given, or the one on screen.
  back(id?: number): void {
    const history = this.contentsOf(id)?.navigationHistory;
    if (history?.canGoBack()) history.goBack();
  }

  forward(id?: number): void {
    const history = this.contentsOf(id)?.navigationHistory;
    if (history?.canGoForward()) history.goForward();
  }

  reload(id?: number): void {
    this.contentsOf(id)?.reload();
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
    const live = this.#live(entry);
    if (target !== this.#active || !live) throw new OperationError('not-on-screen', 'The tab is not on screen; switch to it first.');
    if (this.#window.isMinimized()) throw new OperationError('not-on-screen', 'The window is minimised: restore it first.');
    // A page that is not drawn, as in a window Windows thinks is hidden, pictures as nothing. So does
    // one just opened, such as a reopened tab, until its first frame: that gets a moment to come.
    const end = Date.now() + firstFrameWait;
    for (;;) {
      const image = await live.capturePage().catch(() => null);
      // Another tab may have come on screen meanwhile; a picture of this one would be of a hidden page.
      if (live.isDestroyed() || this.#active !== target) throw new OperationError('not-on-screen', 'The tab is not on screen; switch to it first.');
      if (this.#window.isMinimized()) throw new OperationError('not-on-screen', 'The window is minimised: restore it first.');
      if (image && !image.isEmpty()) return image;
      if (Date.now() >= end) throw new OperationError('not-on-screen', notDrawn);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /** What to put back next run. */
  saved(): { tabs: { url: string; title: string }[]; active: number } {
    const tabs = this.#order.map((id) => {
      const entry = this.#entries.get(id)!;
      return { url: this.#live(entry)?.getURL() || entry.url, title: this.#title(entry) };
    });
    return { tabs, active: this.#active === null ? 0 : Math.max(0, this.#order.indexOf(this.#active)) };
  }

  layout(): void {
    const { width, height } = this.#window.getContentBounds();
    const top = this.#options.top();
    const bounds = { x: 0, y: top, width, height: Math.max(0, height - top) };
    for (const entry of this.#entries.values()) entry.view?.setBounds(bounds);
  }

  #add(url: string, options: { after?: number; at?: number }): Entry {
    const entry: Entry = { id: this.#nextId++, view: null, url, title: '' };
    this.#entries.set(entry.id, entry);
    const after = options.after === undefined ? -1 : this.#order.indexOf(options.after);
    const at = options.at ?? (after >= 0 ? after + 1 : this.#order.length);
    this.#order.splice(Math.min(at, this.#order.length), 0, entry.id);
    return entry;
  }

  #place(entry: Entry, background = false): void {
    if (!background || this.#active === null) this.#show(entry.id);
    else this.#options.onChange();
  }

  #webPreferences(url: string) {
    const common = { sandbox: true, contextIsolation: true, nodeIntegration: false };
    if (isPackageTab(url)) return { ...common, partition: packageTabPartition, preload: this.#options.packagePreload };
    return { ...common, preload: this.#options.preload };
  }

  #createView(entry: Entry): Promise<void> {
    const view = new WebContentsView({ webPreferences: this.#webPreferences(entry.url) });
    entry.packaged = isPackageTab(entry.url);
    this.#attach(entry, view);
    if (entry.id === this.#active) view.setVisible(true);
    // A page that fails to load still has its tab, showing Chromium's error page.
    return view.webContents.loadURL(entry.url).catch(() => {});
  }

  #attach(entry: Entry, view: WebContentsView): void {
    entry.view = view;
    const contents = view.webContents;
    if (entry.packaged) return this.#attachPackageTab(entry, view);
    // A page's new windows, from target=_blank, window.open or a middle click, open as tabs. The
    // tab gets the new window's own page, so a form's POST stays a POST and the opener can still
    // reach the window it opened, as in other browsers. Blank and blob: windows are ones a page
    // fills in itself, such as an exported file.
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (!/^(https?:|blob:)/.test(url) && url !== 'about:blank') return { action: 'deny' };
      return {
        action: 'allow',
        outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences: this.#webPreferences(url) },
        createWindow: (options) => {
          const child = this.#add(url, { after: entry.id });
          this.#attach(child, new WebContentsView(options as Electron.WebContentsViewConstructorOptions));
          this.#place(child, disposition === 'background-tab');
          return child.view!.webContents;
        },
      };
    });
    this.#follow(entry, view);
    this.#options.onContents(contents);
    this.#options.onPage(contents);
    this.#addView(view);
  }

  // A package's tab stays on its package's own files. A link to the web opens in a tab of its own, as
  // any web page there; anything else goes nowhere. No package code from the Onshape tabs runs in it.
  #attachPackageTab(entry: Entry, view: WebContentsView): void {
    const contents = view.webContents;
    const elsewhere = (url: string) => {
      if (/^https?:/.test(url)) void this.open(url);
    };
    contents.setWindowOpenHandler(({ url }) => {
      elsewhere(url);
      return { action: 'deny' };
    });
    contents.on('will-navigate', (event) => {
      if (readPackageTabUrl(event.url)?.id === readPackageTabUrl(contents.getURL() || entry.url)?.id) return;
      event.preventDefault();
      elsewhere(event.url);
    });
    this.#follow(entry, view);
    this.#options.onContents(contents);
    this.#addView(view);
  }

  // Keeps the strip up to date with the page, and closes the tab when the page closes itself.
  #follow(entry: Entry, view: WebContentsView): void {
    const contents = view.webContents;
    const changed = () => this.#options.onChange();
    contents.on('page-title-updated', changed);
    contents.on('did-start-loading', changed);
    contents.on('did-stop-loading', changed);
    contents.on('did-navigate', (_event, url) => {
      entry.url = url;
      changed();
    });
    contents.on('did-navigate-in-page', changed);
    contents.on('page-favicon-updated', (_event, favicons) => {
      entry.favicon = favicons.find((icon) => /^(https?|data):/.test(icon));
      changed();
    });
    // A page that closes itself, as a popup may, closes its tab.
    contents.on('destroyed', () => {
      if (this.#entries.get(entry.id)?.view !== view) return;
      this.#remove(entry.id, false);
      this.#options.onPageClosed();
    });
  }

  #addView(view: WebContentsView): void {
    view.setVisible(false);
    // At the bottom, so the shell's overlay stays above every page.
    this.#window.contentView.addChildView(view, 0);
    this.layout();
  }

  // Takes a tab's page away, leaving the tab, so a new page can take its place.
  #drop(entry: Entry): void {
    const view = entry.view!;
    entry.view = null;
    this.#window.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  #address(entry: Entry): string {
    return this.#live(entry)?.getURL() || entry.url;
  }

  // The tab's page while it lives. A view whose page has gone hands back no page at all.
  #live(entry: Entry): WebContents | null {
    const contents = entry.view?.webContents as WebContents | null | undefined;
    return contents && !contents.isDestroyed() ? contents : null;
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
    return this.#live(entry)?.getTitle() ?? entry.title;
  }

  #describe(id: number): Tab {
    const entry = this.#entry(id);
    const contents = this.#live(entry);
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
