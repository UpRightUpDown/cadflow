import { WebContentsView, type BrowserWindow, type Rectangle, type WebContents } from 'electron';
import type { Tab } from '@cadflow/contracts/operations';
import { readPackageTabUrl } from '@cadflow/contracts/package-tab';
import { OperationError } from '@cadflow/runtime/operations';

/**
 * The session every package's own tab shares. It holds none of Onshape's cookies, and each package
 * is an origin of its own in it, so a package's tab reaches neither Onshape nor another package.
 */
export const packageTabPartition = 'package-tabs';
const isPackageTab = (url: string) => readPackageTabUrl(url) !== null;
// The page an address names, without its query or fragment: a package tab's window place is kept by it.
const pageOf = (url: string) => url.replace(/[?#].*$/, '');

// tabs.open answers once the page has loaded, so a screenshot after it shows the page. A page that
// keeps loading gets its answer after this long anyway.
const longestLoad = 30_000;
const notDrawn = 'The tab is not drawn: the window is covered, minimized or on a locked screen.';
// How long a picture waits for a page just opened to draw its first frame.
const firstFrameWait = 2000;
// Reopen remembers this many closed tabs.
const closedKept = 25;
// Each page's tab, by the page's id, until the page is gone. It outlives a closing tab and a closed
// window, whose pages go after them. A page's id is never reused, so it is one map for every window.
const tabOfPage = new Map<number, number>();

/** The tab a page is in, by the page's id, until the page is gone. */
export function tabOf(page: number): number | undefined {
  return tabOfPage.get(page);
}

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
  /** The window of its own a package's tab has moved to, out of the strip. */
  window?: BrowserWindow;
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
  /** A window for a package's tab of its own, at that place when it has one. */
  newWindow: (bounds?: Rectangle) => BrowserWindow;
  /** Brings a window to the front: a package's, or the main one. */
  raise: (window: BrowserWindow) => void;
  /** The person picked a tab in the strip: a screen asked for from a package's window is now this window's. */
  inStrip: () => void;
  /** Whether a screen such as the palette is open for a package's window, which brings this window forward without leaving that tab. */
  screenForWindow: () => boolean;
}

/**
 * The window's tabs, in strip order: one sandboxed page each, filling the window below the shell,
 * with one on screen at a time. Every link a page opens in a new window opens here as a tab. A
 * package's own tab can leave the strip for a window of its own; it stays a tab, listed last.
 */
export class Tabs {
  readonly #window: BrowserWindow;
  readonly #options: TabsOptions;
  readonly #entries = new Map<number, Entry>();
  #order: number[] = [];
  #active: number | null = null;
  #nextId = 1;
  #closed: { url: string; title: string; index: number; shown?: string }[] = [];
  // Where each package page's window was last, so it opens there again, until it moves back to the strip.
  // Package pages that open in a window of their own, and where it stood, if that is known.
  #places = new Map<string, Rectangle | undefined>();
  #lastWindowed: number | null = null;
  // Whether the person is in that window, rather than in this one.
  #inWindow = false;

  constructor(window: BrowserWindow, options: TabsOptions) {
    this.#window = window;
    this.#options = options;
    window.on('resize', () => this.layout());
    // Which tab keys act on changes with the window in front, and with it what the menu offers.
    window.on('focus', () => {
      if (!this.#options.screenForWindow()) this.#inWindow = false;
      this.#options.onChange();
    });
    window.on('closed', () => {
      for (const entry of this.#entries.values()) {
        this.#unwindow(entry)?.destroy();
        this.#live(entry)?.close();
      }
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

  /** The tab keys act on: one in a window of its own while that window has the focus, else the one on screen. */
  get focusedId(): number | null {
    const last = this.#lastWindowed === null ? undefined : this.#entries.get(this.#lastWindowed);
    return this.#inWindow && last?.window ? last.id : this.#active;
  }

  /** A tab's page, or the one on screen without an id. */
  contentsOf(id?: number): WebContents | null {
    const entry = this.#target(id);
    return this.#live(entry);
  }

  /**
   * The id of a tab's page, or of the one on screen without an id: how packages and the shell know
   * a page. A tab gets its page when it is first shown.
   */
  pageOf(id?: number): number {
    if (id === undefined && this.#active === null) throw new OperationError('not-available', 'No tab is open.');
    const page = this.contentsOf(id);
    if (!page) throw new OperationError('not-available', 'That tab has no page yet: switch to it first.');
    return page.id;
  }

  /** The page on screen, if it has one. */
  activeContents(): WebContents | null {
    const entry = this.#active === null ? undefined : this.#entries.get(this.#active);
    return entry ? this.#live(entry) : null;
  }

  /** `at` puts the tab at that place. */
  async open(url: string, options: { background?: boolean; wait?: boolean; at?: number; shown?: string } = {}): Promise<Tab> {
    const entry = this.#add(url, options);
    const loaded = this.#createView(entry);
    if (isPackageTab(url) && this.#places.has(this.#placeOf(entry))) this.#toWindow(entry, this.#places.get(this.#placeOf(entry)));
    else this.#place(entry, options.background);
    if (options.wait) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([loaded, new Promise((resolve) => (timer = setTimeout(resolve, longestLoad)))]);
      clearTimeout(timer);
    }
    return this.#describe(entry.id);
  }

  /** Brings the tab showing this address on screen, or opens one: a package's tab opens once. */
  async show(url: string): Promise<Tab> {
    const open = this.#find(url);
    const tab = open === undefined ? await this.open(url) : this.switch(open.id);
    const entry = this.#entries.get(tab.id)!;
    // Shown now by another of its package's commands: its window's place goes with it.
    const before = this.#placeOf(entry);
    entry.shown = url;
    if (entry.window && this.#placeOf(entry) !== before) {
      this.#places.set(this.#placeOf(entry), this.#places.get(before));
      this.#places.delete(before);
    }
    // Asked for from a package's window, or with the main window minimized, the tab still comes on screen.
    if (!entry.window) this.#options.raise(this.#window);
    return tab;
  }

  /** The id of the tab `show` would bring back for this address, in the strip or a window, if one is open. */
  find(url: string): number | undefined {
    return this.#find(url)?.id;
  }

  // The tab at this address; else the one it was shown in, while that shows a page of the same
  // package; else one at the same page, such as a restored tab whose address had a fragment.
  #find(url: string): Entry | undefined {
    const at = readPackageTabUrl(url)?.id;
    const all = [...this.#entries.values()];
    return (
      all.find((entry) => this.#address(entry) === url) ??
      all.find((entry) => at !== undefined && entry.shown === url && readPackageTabUrl(this.#address(entry))?.id === at) ??
      all.find((entry) => at !== undefined && pageOf(this.#address(entry)) === pageOf(url))
    );
  }

  /** Closes, without asking its page and past reopening, each tab whose address fails the test, as when a package stops. */
  closeWhere(test: (url: string) => boolean): void {
    for (const entry of [...this.#entries.values()].filter((each) => test(this.#address(each)))) this.#remove(entry.id, false);
  }

  /**
   * Puts back the tabs of the last run, and the places of package windows. Only the tab on
   * screen loads now, and each tab that was in a window of its own, in its window.
   */
  restore(tabs: readonly { url: string; title: string; window?: boolean; shown?: string }[], active: number, places: readonly { page: string; bounds?: Rectangle }[] = []): void {
    for (const { page, bounds } of places) this.#places.set(page, bounds);
    const windowed: Entry[] = [];
    for (const { url, title, window, shown } of tabs) {
      const entry: Entry = { id: this.#nextId++, view: null, url, title, ...(shown ? { shown } : {}) };
      this.#entries.set(entry.id, entry);
      if (window && isPackageTab(url)) windowed.push(entry);
      else this.#order.push(entry.id);
    }
    // Past the end, as when the tab on screen was left out: the one to its left, as closing would.
    const shown = this.#order[active] ?? this.#order.at(-1);
    if (shown !== undefined) this.#show(shown);
    for (const entry of windowed) this.#toWindow(entry, this.#places.get(this.#placeOf(entry)));
  }

  /** The tabs in the strip, then those in windows of their own. */
  list(): Tab[] {
    const windowed = [...this.#entries.values()].filter((entry) => entry.window).map((entry) => entry.id);
    return [...this.#order, ...windowed].map((id) => this.#describe(id));
  }

  switch(id: number): Tab {
    const entry = this.#entry(id);
    if (entry.window) {
      this.#lastWindowed = id;
      this.#options.raise(entry.window);
    } else {
      // Picked in the strip, as opposed to by a program while a package's window is in front.
      if (this.#window.isFocused()) {
        this.#inWindow = false;
        this.#options.inStrip();
      }
      this.#show(id);
    }
    return this.#describe(id);
  }

  /** Moves a package's own tab out of the strip, to a window of its own where its page was last in one. */
  toWindow(id?: number): Tab {
    const entry = this.#target(id);
    if (!isPackageTab(this.#address(entry))) throw new OperationError('not-available', "Only a package's own tab can have a window of its own.");
    if (entry.window) this.#options.raise(entry.window);
    else this.#toWindow(entry, this.#places.get(this.#placeOf(entry)));
    return this.#describe(entry.id);
  }

  /** Moves a tab from its own window back into the strip, after the tab on screen; without an id, the window last in front. */
  toStrip(id?: number): Tab {
    const last = this.#lastWindowed === null ? undefined : this.#entries.get(this.#lastWindowed);
    const target = id ?? (last?.window ? last.id : [...this.#entries.values()].find((entry) => entry.window)?.id);
    const entry = target === undefined ? undefined : this.#entries.get(target);
    if (!entry?.window) throw new OperationError('not-available', id === undefined ? 'No tab is in a window of its own.' : 'That tab is not in a window of its own.');
    this.#places.delete(this.#placeOf(entry));
    const window = this.#unwindow(entry)!;
    if (entry.view) window.contentView.removeChildView(entry.view);
    window.destroy();
    this.#order.splice(this.#active === null ? this.#order.length : this.#order.indexOf(this.#active) + 1, 0, entry.id);
    if (entry.view) this.#addView(entry.view);
    this.#show(entry.id);
    return this.#describe(entry.id);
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
  // A tab in a window of its own comes back at the end of the strip, or in its window again.
  #remember(entry: Entry, index: number): void {
    const live = this.#live(entry);
    this.#closed.push({ url: live?.getURL() || entry.url, title: live?.getTitle() || entry.title, index: index >= 0 ? index : this.#order.length, ...(entry.shown ? { shown: entry.shown } : {}) });
    if (this.#closed.length > closedKept) this.#closed.shift();
  }

  #remove(id: number, remember: boolean): void {
    const entry = this.#entry(id);
    const index = this.#order.indexOf(id);
    const live = this.#live(entry);
    if (remember) this.#remember(entry, index);
    if (entry.window) {
      // destroy() skips the window's own close, which keeps where it stood.
      this.#places.set(this.#placeOf(entry), entry.window.getContentBounds());
      this.#entries.delete(id);
      live?.close();
      this.#unwindow(entry)!.destroy();
      return this.#options.onChange();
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
    if (this.#entry(id).window) throw new OperationError('not-available', 'That tab is in a window of its own: move it back to the strip first.');
    this.#order.splice(this.#order.indexOf(id), 1);
    this.#order.splice(Math.min(index, this.#order.length), 0, id);
    this.#options.onChange();
    return this.list();
  }

  async reopen(): Promise<Tab> {
    const closed = this.#closed.pop();
    if (!closed) throw new OperationError('nothing-closed', 'No tab has been closed since cadflow started.');
    // The tab a package's command showed stays its, so the command still finds it.
    return this.open(closed.url, { at: closed.index, ...(closed.shown ? { shown: closed.shown } : {}) });
  }

  navigate(id: number | undefined, url: string): Tab {
    const entry = this.#target(id);
    // A window of its own is for a package's page; a tab leaving its package comes back to the strip.
    if (entry.window && !isPackageTab(url)) this.toStrip(entry.id);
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

  stop(id?: number): void {
    (id === undefined ? this.activeContents() : this.contentsOf(id))?.stop();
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
    // A tab in a window of its own is on screen with its window.
    const onScreen = () => target === this.#active || entry.window !== undefined;
    const minimized = () => (entry.window ?? this.#window).isMinimized();
    if (!onScreen() || !live) throw new OperationError('not-on-screen', 'The tab is not on screen; switch to it first.');
    if (minimized()) throw new OperationError('not-on-screen', 'The window is minimized: restore it first.');
    // A page that is not drawn, as in a window Windows thinks is hidden, pictures as nothing. So does
    // one just opened, such as a reopened tab, until its first frame: that gets a moment to come.
    const end = Date.now() + firstFrameWait;
    for (;;) {
      const image = await live.capturePage().catch(() => null);
      // Another tab may have come on screen meanwhile; a picture of this one would be of a hidden page.
      if (live.isDestroyed() || !onScreen()) throw new OperationError('not-on-screen', 'The tab is not on screen; switch to it first.');
      if (minimized()) throw new OperationError('not-on-screen', 'The window is minimized: restore it first.');
      if (image && !image.isEmpty()) return image;
      if (Date.now() >= end) throw new OperationError('not-on-screen', notDrawn);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /**
   * A person took over an unseen run, whose package windows stood off screen: each page that still
   * opens in a window gets back where it stood at start, and an open window goes there, or to the middle.
   */
  takeOver(places: ReadonlyMap<string, Rectangle | undefined>): void {
    this.#places = new Map([...this.#places.keys()].map((page) => [page, places.get(page)]));
    for (const entry of this.#entries.values()) {
      const bounds = entry.window && places.get(this.#placeOf(entry));
      if (bounds) entry.window!.setContentBounds(bounds);
      else entry.window?.center();
    }
  }

  /** What to put back next run: tabs in windows of their own come last. */
  saved(): { tabs: { url: string; title: string; window?: true; shown?: string }[]; active: number; places: { page: string; bounds?: Rectangle }[] } {
    const windowed = [...this.#entries.values()].filter((entry) => entry.window);
    for (const entry of windowed) this.#places.set(this.#placeOf(entry), entry.window!.getContentBounds());
    const tabs = [...this.#order.map((id) => this.#entries.get(id)!), ...windowed].map((entry) => ({
      url: this.#address(entry),
      title: this.#title(entry),
      ...(entry.window ? { window: true as const } : {}),
      // The tab a package's command showed, so the command still finds it once its page moves on.
      ...(entry.shown ? { shown: entry.shown } : {}),
    }));
    const places = [...this.#places].map(([page, bounds]) => ({ page, ...(bounds ? { bounds } : {}) }));
    return { tabs, active: this.#active === null ? 0 : Math.max(0, this.#order.indexOf(this.#active)), places };
  }

  layout(): void {
    const { width, height } = this.#window.getContentBounds();
    const top = this.#options.top();
    const bounds = { x: 0, y: top, width, height: Math.max(0, height - top) };
    for (const entry of this.#entries.values()) if (!entry.window) entry.view?.setBounds(bounds);
  }

  #toWindow(entry: Entry, bounds: Rectangle | undefined): void {
    if (!entry.view) void this.#createView(entry);
    const view = entry.view!;
    const index = this.#order.indexOf(entry.id);
    if (index >= 0) this.#order.splice(index, 1);
    this.#window.contentView.removeChildView(view);
    const window = this.#options.newWindow(bounds);
    entry.window = window;
    window.contentView.addChildView(view);
    view.setVisible(true);
    const fit = () => {
      const { width, height } = window.getContentBounds();
      view.setBounds({ x: 0, y: 0, width, height });
    };
    fit();
    window.on('resize', fit);
    this.#retitle(entry);
    window.on('focus', () => {
      this.#lastWindowed = entry.id;
      this.#inWindow = true;
      this.#options.onChange();
    });
    // Closed by the person: its page closes with it, and the window's place is kept for next time.
    window.on('close', () => this.#places.set(this.#placeOf(entry), window.getContentBounds()));
    window.on('closed', () => {
      if (entry.window !== window) return;
      this.#remember(entry, -1);
      entry.window = undefined;
      this.#entries.delete(entry.id);
      this.#live(entry)?.close();
      this.#options.onChange();
    });
    this.#lastWindowed = entry.id;
    if (this.#active === entry.id) {
      this.#active = null;
      const next = this.#order[index] ?? this.#order[index - 1];
      if (next !== undefined) return this.#show(next);
    }
    this.#options.onChange();
  }

  // Where a tab's window is remembered: the page its package's command showed, which stays the
  // same as the tab follows links within its package.
  #placeOf(entry: Entry): string {
    return pageOf(entry.shown ?? this.#address(entry));
  }

  // Takes a tab's window from it, so closing that window leaves the tab and its page alone.
  #unwindow(entry: Entry): BrowserWindow | undefined {
    const window = entry.window;
    entry.window = undefined;
    return window;
  }

  #retitle(entry: Entry): void {
    entry.window?.setTitle(this.#title(entry) || 'cadflow');
  }

  #add(url: string, options: { after?: number; at?: number; shown?: string }): Entry {
    const entry: Entry = { id: this.#nextId++, view: null, url, title: '', ...(options.shown ? { shown: options.shown } : {}) };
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
    const page = contents.id;
    tabOfPage.set(page, entry.id);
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
    // After onPage's own listeners, so what the page says as it goes still names its tab.
    contents.on('destroyed', () => tabOfPage.delete(page));
    this.#addView(view);
  }

  // A package's tab stays on its package's own files. A link to the web opens in a tab of its own, as
  // any web page there; anything else goes nowhere. No package code from the Onshape tabs runs in it.
  #attachPackageTab(entry: Entry, view: WebContentsView): void {
    const contents = view.webContents;
    // From a window of its own, the main window comes forward to show it.
    const elsewhere = (url: string) => {
      if (!/^https?:/.test(url)) return;
      void this.open(url);
      if (entry.window) this.#options.raise(this.#window);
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
    const page = contents.id;
    contents.on('destroyed', () => tabOfPage.delete(page));
    this.#addView(view);
  }

  // Keeps the strip up to date with the page, and closes the tab when the page closes itself.
  #follow(entry: Entry, view: WebContentsView): void {
    const contents = view.webContents;
    const changed = () => {
      this.#retitle(entry);
      this.#options.onChange();
    };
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
      ...(entry.window ? { window: true as const } : {}),
    };
  }

  #show(id: number): void {
    this.#active = id;
    const entry = this.#entry(id);
    if (!entry.view) void this.#createView(entry);
    for (const [other, { view, window }] of this.#entries) if (!window) view?.setVisible(other === id);
    this.layout();
    this.#options.onChange();
  }
}
