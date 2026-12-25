import { webContents, WebContentsView, type BrowserWindow, type Rectangle, type WebContents } from 'electron';
import { layoutAction, panes, type Layout, type LayoutAction } from '@cadflow/contracts/layout';
import type { Tab } from '@cadflow/contracts/operations';
import { readPackageTabUrl } from '@cadflow/contracts/package-tab';
import { OperationError } from '@cadflow/runtime/operations';
import { pageLayout } from '@cadflow/ui/layout';
import { picture } from './drawn.ts';
import { arrange, fit, focusedTab, insert, move, order, show, startLayout, step, take, topId } from './arrange.ts';

/**
 * The session every package's own tab shares. It holds none of Onshape's cookies, and each package
 * is an origin of its own in it, so a package's tab reaches neither Onshape nor another package.
 */
export const packageTabPartition = 'package-tabs';
const isPackageTab = (url: string) => readPackageTabUrl(url) !== null;
// The page an address names, without its query or fragment: a package tab's window place is kept by it.
const pageOf = (url: string) => url.replace(/[?#].*$/, '');

const notDrawn = 'The tab is not drawn: the window is covered, minimized or on a locked screen, or the page is busy.';
// Reopen remembers this many closed tabs.
const closedKept = 25;
// Each page's tab, by the page's id, until the page is gone. It outlives a closing tab and a closed
// window, whose pages go after them. A page's id is never reused, so it is one map for every window.
const tabOfPage = new Map<number, number>();

/** The tab a page is in, by the page's id, until the page is gone. */
export function tabOf(page: number): number | undefined {
  return tabOfPage.get(page);
}

// Chromium's code for a load cut short, as when the page sends itself elsewhere while it loads.
const aborted = -3;
// Whether a page whose load was cut short loads after all: a page that sent itself elsewhere is
// still loading, and loaded if it stops with a page finished and no failure. The page it left may
// finish first, so only the stop decides. One that sends itself on once it has loaded answers at
// its first address.
function replaced(contents: WebContents): Promise<boolean> {
  if (contents.isDestroyed() || !contents.isLoading()) return Promise.resolve(false);
  return new Promise((resolve) => {
    let finished = false;
    let failed = false;
    const finish = () => (finished = true);
    const fail = (_event: unknown, code: number, _description: string, _url: string, mainFrame: boolean) => {
      if (mainFrame && code !== aborted) failed = true;
    };
    const end = (ok: boolean) => {
      contents.off('did-finish-load', finish).off('did-fail-load', fail).off('did-stop-loading', stopped).off('destroyed', gone);
      resolve(ok);
    };
    const stopped = () => end(finished && !failed);
    const gone = () => end(false);
    contents.on('did-finish-load', finish).on('did-fail-load', fail).on('did-stop-loading', stopped).on('destroyed', gone);
  });
}

interface Entry {
  id: number;
  // A tab gets its page only when it first shows, so a start with many tabs is quick.
  view: WebContentsView | null;
  /** The first load of its page while it is under way, which says whether the page loaded. */
  loading?: Promise<boolean>;
  url: string;
  title: string;
  favicon?: string;
  /** Whether its page is a package's own tab, which lives in the package session with its own preload. */
  packaged?: boolean;
  /** The address `show` opened it at, which still names it after its page moves on. */
  shown?: string;
  /** The window of its own a package's tab has moved to, out of the layout. */
  window?: BrowserWindow;
}

/** A tab as the session file keeps it. Without an id, or with one taken, it gets a new one. */
interface SavedTab {
  id?: number;
  url: string;
  title: string;
  window?: boolean;
  shown?: string;
}

interface TabsOptions {
  preload: string;
  /** The preload of a package's own tab: the small `cadflow` its page gets. */
  packagePreload: string;
  /** Where pages start, below the shell's bars. */
  top: () => number;
  /** Whether the shell is hidden, which takes the sidebar away too. */
  hidden?: () => boolean;
  onChange: () => void;
  /** A page closed itself, and with it its tab. */
  onPageClosed: () => void;
  /** Each new page, so keys and the text-box tracking can be attached to it. */
  onContents: (contents: WebContents) => void;
  /** Each new tab's page, which packages may run in. */
  onPage: (contents: WebContents) => void;
  /** A tab is about to close because the person or a program asked: its packages hear tab.closing. */
  closing: (contents: WebContents, id: number) => void;
  /** A window for a package's tab of its own, at that place when it has one. */
  newWindow: (bounds?: Rectangle) => BrowserWindow;
  /** Brings a window to the front: a package's, or the main one. */
  raise: (window: BrowserWindow) => void;
  /** The person picked a tab in this window: a screen asked for from a package's window is now this window's. */
  inStrip: () => void;
  /** Whether a screen such as the palette is open for a package's window, which brings this window forward without leaving that tab. */
  screenForWindow: () => boolean;
}

/**
 * The window's tabs, laid out in spaces of panes (see arrange.ts), each with a sandboxed page of
 * its own. The panes of the current space show their tabs, as many as the window has room for.
 * Every link a page opens in a new window opens here as a tab. A package's own tab can leave the
 * layout for a window of its own; it stays a tab, listed last.
 */
export class Tabs {
  readonly #window: BrowserWindow;
  readonly #options: TabsOptions;
  readonly #entries = new Map<number, Entry>();
  #layout: Layout = startLayout();
  #nextId = 1;
  #nextNode = topId(this.#layout) + 1;
  readonly #ids = () => this.#nextNode++;
  // The tabs on screen and where, as the last layout placed them.
  #shown = new Map<number, Rectangle>();
  // Set while pages are shown and hidden, when Chromium may move the keyboard on its own.
  #settling = false;
  #closed: { url: string; title: string; pane?: number; index?: number; shown?: string }[] = [];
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
      // Chromium gives the keyboard back to the page that had it, once the window is in front. If
      // that page left the screen meanwhile, the keyboard is nowhere: the focused pane's page takes it,
      // or with none, the window's own page.
      setImmediate(() => {
        if (!window.isDestroyed() && window.isFocused() && !webContents.getFocusedWebContents()) (this.activeContents() ?? window.webContents).focus();
      });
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

  /** The tabs in the layout, in every space. */
  get count(): number {
    return order(this.#layout).length;
  }

  get canReopen(): boolean {
    return this.#closed.length > 0;
  }

  /** The tab the focused pane shows. */
  get activeId(): number | null {
    return focusedTab(this.#layout);
  }

  /** The tab keys act on: one in a window of its own while that window has the focus, else the one the focused pane shows. */
  get focusedId(): number | null {
    const last = this.#lastWindowed === null ? undefined : this.#entries.get(this.#lastWindowed);
    return this.#inWindow && last?.window ? last.id : this.activeId;
  }

  /** The spaces, panes and splits the tabs are laid out in. */
  get layoutState(): Layout {
    return this.#layout;
  }

  /** The tabs on screen in this window, each with its place in the window. */
  get visiblePanes(): { tab: number; bounds: Rectangle }[] {
    return [...this.#shown].map(([tab, bounds]) => ({ tab, bounds }));
  }

  /** Changes the layout. An id that names nothing is refused, never skipped. */
  arrange(action: LayoutAction): void {
    const parsed = layoutAction.safeParse(action);
    if (!parsed.success)
      throw new OperationError('invalid-args', `The layout cannot take that: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`);
    const tab = 'tab' in parsed.data ? parsed.data.tab : undefined;
    if (tab !== undefined && this.#entry(tab).window) throw new OperationError('not-available', 'That tab is in a window of its own: move it back first.');
    this.#update(arrange(this.#layout, parsed.data, this.#ids));
  }

  /** A tab's page, or the focused one without an id. */
  contentsOf(id?: number): WebContents | null {
    const entry = this.#target(id);
    return this.#live(entry);
  }

  /**
   * The id of a tab's page, or of the focused one without an id: how packages and the shell know
   * a page. A tab gets its page when it first shows, or a function is called in it.
   */
  pageOf(id?: number): number {
    if (id === undefined && this.activeId === null) throw new OperationError('not-available', 'No tab is open.');
    const page = this.contentsOf(id);
    if (!page) throw new OperationError('not-available', 'That tab has no page yet: switch to it first.');
    return page.id;
  }

  /** As pageOf, for a tab that need not be on screen: one that has no page yet, as after a restart, loads its page out of sight. */
  async loadedPageOf(id: number): Promise<number> {
    const entry = this.#entry(id);
    const loaded = entry.view ? (entry.loading ?? true) : this.#createView(entry, true);
    if (!(await loaded)) throw new OperationError('not-available', 'The page of that tab failed to load.');
    return this.pageOf(id);
  }

  /** The page the focused pane shows, if it has one. */
  activeContents(): WebContents | null {
    const id = this.activeId;
    const entry = id === null ? undefined : this.#entries.get(id);
    return entry ? this.#live(entry) : null;
  }

  /** Opens a tab last in the focused pane, or at place `at` among the tabs of `pane`, while that pane stands. */
  async open(url: string, options: { background?: boolean; pane?: number; at?: number; shown?: string } = {}): Promise<Tab> {
    return this.#describe(this.#open(url, options).id);
  }

  /**
   * Opens a tab as `open` does, and answers once its page has loaded, so a picture after it shows
   * the page, or failed to: `loaded` says which. In the background it leaves the screen as it is.
   */
  async load(url: string, background = false): Promise<{ tab: Tab; loaded: boolean }> {
    const { id, loaded } = this.#open(url, { background });
    const ok = await loaded;
    return { tab: this.#describe(id), loaded: ok };
  }

  #open(url: string, options: { background?: boolean; pane?: number; at?: number; shown?: string }): { id: number; loaded: Promise<boolean> } {
    const entry = this.#add(url, options.shown);
    const loaded = this.#createView(entry, options.background);
    if (isPackageTab(url) && this.#places.has(this.#placeOf(entry))) this.#toWindow(entry, this.#places.get(this.#placeOf(entry)));
    else this.#place(entry, { pane: options.pane, index: options.at }, options.background);
    return { id: entry.id, loaded };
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

  /** The id of the tab `show` would bring back for this address, in the layout or a window, if one is open. */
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

  /** Closes, without asking its page and past reopening, each tab whose address passes the test, as when a package stops. */
  closeWhere(test: (url: string) => boolean): void {
    // A tab closed earlier would come back as a dead page.
    this.#closed = this.#closed.filter(({ url }) => !test(url));
    for (const entry of [...this.#entries.values()].filter((each) => test(this.#address(each)))) this.#remove(entry.id, false);
  }

  /**
   * Puts back the tabs and layout of the last run, and the places of package windows, as the
   * window opens. Only the tabs on screen load now, and each tab that was in a window of its own, in
   * its window. A tab keeps its saved id, by which the layout names it, unless that id is taken; the
   * layout is made to fit the tabs that came back (see `fit`), and without one they share one pane.
   */
  restore(tabs: readonly SavedTab[], saved?: Layout, places: readonly { page: string; bounds?: Rectangle }[] = []): void {
    for (const { page, bounds } of places) this.#places.set(page, bounds);
    // Ids from here up are free. New ones for the tabs without one start above the saved ones.
    const floor = this.#nextId;
    const free = new Set(tabs.flatMap(({ id }) => (id !== undefined && id >= floor ? [id] : [])));
    this.#nextId = Math.max(floor, ...[...free].map((id) => id + 1));
    const restored: number[] = [];
    const windowed: Entry[] = [];
    for (const { id, url, title, window, shown } of tabs) {
      // The first tab with a free id keeps it; delete makes a second one with the same id get a new one.
      const entry: Entry = { id: id !== undefined && free.delete(id) ? id : this.#nextId++, view: null, url, title, ...(shown ? { shown } : {}) };
      this.#entries.set(entry.id, entry);
      if (window && isPackageTab(url)) windowed.push(entry);
      else restored.push(entry.id);
    }
    const base = saved ?? this.#layout;
    this.#nextNode = Math.max(this.#nextNode, topId(base) + 1);
    this.#update(fit(base, [...order(this.#layout), ...restored], this.#ids), false);
    for (const entry of windowed) this.#toWindow(entry, this.#places.get(this.#placeOf(entry)));
  }

  /** The tabs in the layout, space by space and pane by pane, then those in windows of their own. */
  list(): Tab[] {
    const windowed = [...this.#entries.values()].filter((entry) => entry.window).map((entry) => entry.id);
    return [...order(this.#layout), ...windowed].map((id) => this.#describe(id));
  }

  /** Shows a tab: its space becomes the current one and its pane the focused one. A tab in a window of its own comes forward. */
  switch(id: number): Tab {
    const entry = this.#entry(id);
    if (entry.window) {
      this.#lastWindowed = id;
      this.#options.raise(entry.window);
    } else {
      // Picked in this window, as opposed to by a program while a package's window is in front.
      if (this.#window.isFocused()) {
        this.#inWindow = false;
        this.#options.inStrip();
      }
      this.#update(show(this.#layout, id));
    }
    return this.#describe(id);
  }

  /** Moves a package's own tab out of the layout, to a window of its own where its page was last in one. */
  toWindow(id?: number): Tab {
    const entry = this.#target(id);
    if (!isPackageTab(this.#address(entry))) throw new OperationError('not-available', "Only a package's own tab can have a window of its own.");
    if (entry.window) this.#options.raise(entry.window);
    else this.#toWindow(entry, this.#places.get(this.#placeOf(entry)));
    return this.#describe(entry.id);
  }

  /** Moves a tab from its own window back beside the tab the focused pane shows; without an id, the window last in front. */
  toStrip(id?: number): Tab {
    const last = this.#lastWindowed === null ? undefined : this.#entries.get(this.#lastWindowed);
    const target = id ?? (last?.window ? last.id : [...this.#entries.values()].find((entry) => entry.window)?.id);
    const entry = target === undefined ? undefined : this.#entries.get(target);
    if (!entry?.window)
      throw new OperationError('not-available', id === undefined ? 'No tab is in a window of its own.' : 'That tab is not in a window of its own.');
    this.#places.delete(this.#placeOf(entry));
    const window = this.#unwindow(entry)!;
    if (entry.view) window.contentView.removeChildView(entry.view);
    window.destroy();
    if (entry.view) this.#addView(entry.view);
    const beside = this.activeId;
    this.#update(show(insert(this.#layout, entry.id, beside === null ? {} : { after: beside }, this.#ids), entry.id));
    return this.#describe(entry.id);
  }

  /** The tab after or before the one the focused pane shows, among that pane's tabs, going round. */
  step(by: 1 | -1): void {
    const next = step(this.#layout, by);
    if (next !== this.#layout) this.#update(next);
  }

  /** Closes a tab. Its packages hear it is closing, and nothing they do keeps it open. */
  close(id: number): void {
    const live = this.#live(this.#entry(id));
    if (live) this.#options.closing(live, id);
    this.#remove(id, true);
  }

  // `remember`: whether reopen can bring it back. A page that closed itself is not remembered.
  // A tab comes back to its place in its pane while that pane stands; one in a window of its own, in its window.
  #remember(entry: Entry): void {
    const live = this.#live(entry);
    const pane = this.#layout.spaces.flatMap((space) => panes(space.root)).find((each) => each.tabs.includes(entry.id));
    const at = pane && { pane: pane.id, index: pane.tabs.indexOf(entry.id) };
    this.#closed.push({ url: live?.getURL() || entry.url, title: live?.getTitle() || entry.title, ...at, ...(entry.shown ? { shown: entry.shown } : {}) });
    if (this.#closed.length > closedKept) this.#closed.shift();
  }

  #remove(id: number, remember: boolean): void {
    const entry = this.#entry(id);
    const live = this.#live(entry);
    // Asked before the page goes, while it can still say whether it had the keyboard.
    const typing = this.#typing();
    if (remember) this.#remember(entry);
    if (entry.window) {
      // destroy() skips the window's own close, which keeps where it stood.
      this.#places.set(this.#placeOf(entry), entry.window.getContentBounds());
      this.#entries.delete(id);
      live?.close();
      this.#unwindow(entry)!.destroy();
      return this.#options.onChange();
    }
    this.#entries.delete(id);
    if (entry.view)
      this.#quiet(() => {
        this.#window.contentView.removeChildView(entry.view!);
        live?.close();
      });
    this.#update(take(this.#layout, id), typing);
  }

  /**
   * Moves a tab to a place in `list`, counted from 0, past the end meaning last. It joins the pane
   * that holds that place, keeping to its own where two panes meet.
   */
  move(id: number, index: number): Tab[] {
    if (this.#entry(id).window) throw new OperationError('not-available', 'That tab is in a window of its own: move it back first.');
    this.#update(move(this.#layout, id, index, this.#ids));
    return this.list();
  }

  async reopen(): Promise<Tab> {
    const closed = this.#closed.pop();
    if (!closed) throw new OperationError('nothing-closed', 'No tab has been closed since cadflow started.');
    // The tab a package's command showed stays its, so the command still finds it.
    return this.open(closed.url, { pane: closed.pane, at: closed.index, shown: closed.shown });
  }

  navigate(id: number | undefined, url: string): Tab {
    const entry = this.#target(id);
    // A window of its own is for a package's page; a tab leaving its package comes back to the layout.
    if (entry.window && !isPackageTab(url)) this.toStrip(entry.id);
    entry.url = url;
    // A page goes between Onshape and a package's tab only by a fresh page, in the other session.
    if (entry.view && Boolean(entry.packaged) !== isPackageTab(url)) this.#drop(entry);
    const live = this.#live(entry);
    if (live) void live.loadURL(url).catch(() => {});
    else void this.#createView(entry);
    this.layout();
    this.#giveKeys(entry);
    this.#options.onChange();
    return this.#describe(entry.id);
  }

  // After Enter in the address bar, Back, Forward or Reload the page has the keys, as in other
  // browsers. A window in the background stays there: focusing its page would bring it forward.
  #giveKeys(entry: Entry): void {
    if (entry.id === this.activeId && this.#window.isFocused()) this.#live(entry)?.focus();
  }

  // Each acts on the tab given, or the focused one.
  back(id?: number): void {
    const entry = this.#target(id);
    const history = this.#live(entry)?.navigationHistory;
    if (!history?.canGoBack()) return;
    history.goBack();
    this.#giveKeys(entry);
  }

  forward(id?: number): void {
    const entry = this.#target(id);
    const history = this.#live(entry)?.navigationHistory;
    if (!history?.canGoForward()) return;
    history.goForward();
    this.#giveKeys(entry);
  }

  reload(id?: number): void {
    const entry = this.#target(id);
    this.#live(entry)?.reload();
    this.#giveKeys(entry);
  }

  stop(id?: number): void {
    (id === undefined ? this.activeContents() : this.contentsOf(id))?.stop();
  }

  async capture(id?: number): Promise<{ png: string; width: number; height: number }> {
    const image = await this.captureImage(id);
    const { width, height } = image.getSize();
    return { png: image.toPNG().toString('base64'), width, height };
  }

  /** A picture of a tab on screen: one a pane of the current space shows, or one in a window of its own. */
  async captureImage(id?: number): Promise<Electron.NativeImage> {
    const target = id ?? this.activeId;
    if (target === null) throw new OperationError('no-tab', 'No tab is open.');
    const entry = this.#entry(target);
    const live = this.#live(entry);
    const onScreen = () => this.#shown.has(target) || entry.window !== undefined;
    const minimized = () => (entry.window ?? this.#window).isMinimized();
    if (!onScreen() || !live) throw new OperationError('not-on-screen', 'The tab is not on screen; switch to it first.');
    if (minimized()) throw new OperationError('not-on-screen', 'The window is minimized: restore it first.');
    // The tab may leave the screen while its page draws; a picture of it would be of a hidden page.
    const stillShown = () => {
      if (live.isDestroyed() || !onScreen()) throw new OperationError('not-on-screen', 'The tab is not on screen; switch to it first.');
      if (minimized()) throw new OperationError('not-on-screen', 'The window is minimized: restore it first.');
    };
    const image = await picture(live, notDrawn).catch((error: unknown) => {
      stillShown();
      throw error;
    });
    stillShown();
    return image;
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

  /**
   * What to put back next run: the tabs, those in windows of their own last, and the layout, which
   * names them by id. `active` is the focused tab's place among the others, for a cadflow from
   * before spaces, which reads only that.
   */
  saved(): {
    tabs: { id: number; url: string; title: string; window?: true; shown?: string }[];
    active: number;
    layout: Layout;
    places: { page: string; bounds?: Rectangle }[];
  } {
    const windowed = [...this.#entries.values()].filter((entry) => entry.window);
    for (const entry of windowed) this.#places.set(this.#placeOf(entry), entry.window!.getContentBounds());
    const laid = order(this.#layout);
    const tabs = [...laid.flatMap((id) => this.#entries.get(id) ?? []), ...windowed].map((entry) => ({
      id: entry.id,
      url: this.#address(entry),
      title: this.#title(entry),
      ...(entry.window ? { window: true as const } : {}),
      // The tab a package's command showed, so the command still finds it once its page moves on.
      ...(entry.shown ? { shown: entry.shown } : {}),
    }));
    const places = [...this.#places].map(([page, bounds]) => ({ page, ...(bounds ? { bounds } : {}) }));
    return { tabs, active: Math.max(0, laid.indexOf(this.activeId ?? -1)), layout: this.#layout, places };
  }

  /** Puts each tab the layout shows where it shows, giving it its page if it has none yet, and hides the rest. */
  layout(): void {
    this.#sync(null);
  }

  #pageLayout() {
    const { width, height } = this.#window.getContentBounds();
    return pageLayout(this.#layout, { width, height, top: this.#options.top(), hidden: this.#options.hidden?.() ?? false });
  }

  // `focus`: the tab to give the keyboard to, before the page that had it hides, so Chromium never
  // passes the keyboard to another pane's page on its own.
  #sync(focus: number | null): void {
    const { panes: shown } = this.#pageLayout();
    this.#shown = new Map(shown.map(({ tab, bounds }) => [tab, bounds]));
    this.#quiet(() => {
      for (const [tab, bounds] of this.#shown) {
        const entry = this.#entries.get(tab);
        if (!entry) continue;
        if (!entry.view) void this.#createView(entry);
        entry.view!.setBounds(bounds);
        entry.view!.setVisible(true);
      }
      if (focus !== null) this.#live(this.#entries.get(focus))?.focus();
      for (const entry of this.#entries.values()) if (!entry.window && !this.#shown.has(entry.id)) entry.view?.setVisible(false);
    });
  }

  // Chromium passes the keyboard on by itself as pages hide or go. That is not the person clicking
  // in a page, so it moves no pane's focus.
  #quiet(change: () => void): void {
    const was = this.#settling;
    this.#settling = true;
    try {
      change();
    } finally {
      this.#settling = was;
    }
  }

  /**
   * Every change to the layout ends here: the pages on screen follow it, and so does the keyboard,
   * when it was in one of this window's pages and the focused pane now shows another.
   */
  #update(layout: Layout, typing = this.#typing()): void {
    const was = focusedTab(this.#layout);
    this.#layout = layout;
    const now = focusedTab(layout);
    this.#sync(typing && now !== was ? now : null);
    // A space with no tab leaves no page to type in: the window's own page takes the keyboard, so
    // its keys still work.
    if (typing && now === null) this.#window.webContents.focus();
    this.#options.onChange();
  }

  // Whether the keyboard is in one of this window's pages. Focusing a page brings its window
  // forward, so a window in the background never counts.
  #typing(): boolean {
    return this.#window.isFocused() && [...this.#entries.values()].some((entry) => !entry.window && this.#live(entry)?.isFocused());
  }

  // A click in a page on screen makes its pane the focused one. Never the other way round: focusing
  // a page here would bring a window forward and could pass the focus back and forth.
  #focused(entry: Entry): void {
    if (this.#settling || entry.window || !this.#shown.has(entry.id) || this.activeId === entry.id) return;
    this.#update(show(this.#layout, entry.id), false);
  }

  #toWindow(entry: Entry, bounds: Rectangle | undefined): void {
    if (!entry.view) void this.#createView(entry);
    const view = entry.view!;
    const rest = take(this.#layout, entry.id);
    this.#quiet(() => this.#window.contentView.removeChildView(view));
    const window = this.#options.newWindow(bounds);
    entry.window = window;
    window.contentView.addChildView(view);
    view.setVisible(true);
    const fill = () => {
      const { width, height } = window.getContentBounds();
      view.setBounds({ x: 0, y: 0, width, height });
    };
    fill();
    window.on('resize', fill);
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
      this.#remember(entry);
      entry.window = undefined;
      this.#entries.delete(entry.id);
      this.#live(entry)?.close();
      this.#options.onChange();
    });
    this.#lastWindowed = entry.id;
    // The keyboard goes with the page to its window.
    this.#update(rest, false);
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

  #add(url: string, shown?: string): Entry {
    const entry: Entry = { id: this.#nextId++, view: null, url, title: '', ...(shown ? { shown } : {}) };
    this.#entries.set(entry.id, entry);
    return entry;
  }

  // Into the layout, and on screen unless it opens in the background. One opened in the background
  // in a space with no tab yet starts its first pane, and shows there.
  #place(entry: Entry, where: Parameters<typeof insert>[2], background = false): void {
    const layout = insert(this.#layout, entry.id, where, this.#ids);
    this.#update(background ? layout : show(layout, entry.id));
  }

  #webPreferences(url: string, background: boolean) {
    // Chromium gives the keyboard to a page as it loads, on screen or not.
    const common = { sandbox: true, contextIsolation: true, nodeIntegration: false, focusOnNavigation: !background };
    if (isPackageTab(url)) return { ...common, partition: packageTabPartition, preload: this.#options.packagePreload };
    return { ...common, preload: this.#options.preload };
  }

  // Whether the page loaded. One that fails to load still has its tab: on screen it shows Chromium's
  // error page, and out of sight the tab gives the page up, so what needs it next loads it again.
  #createView(entry: Entry, background = false): Promise<boolean> {
    const view = new WebContentsView({ webPreferences: this.#webPreferences(entry.url, background) });
    entry.packaged = isPackageTab(entry.url);
    this.#attach(entry, view);
    // Held, as the view has no page any more once it closed.
    const contents = view.webContents;
    const loading = contents
      .loadURL(entry.url)
      .then(
        () => true,
        (error: { errno?: number }) => (error.errno === aborted ? replaced(contents) : false),
      )
      .then((loaded) => {
        // Closing a tab or the window ends the load of a page that is gone by now.
        if (this.#entries.get(entry.id) !== entry || entry.view !== view) return loaded;
        entry.loading = undefined;
        if (!loaded && !entry.window && !this.#shown.has(entry.id)) {
          this.#drop(entry);
          this.#options.onChange();
        }
        return loaded;
      });
    entry.loading = loading;
    return loading;
  }

  #attach(entry: Entry, view: WebContentsView): void {
    entry.view = view;
    const contents = view.webContents;
    const page = contents.id;
    tabOfPage.set(page, entry.id);
    if (entry.packaged) return this.#attachPackageTab(entry, view);
    // A page's new windows, from target=_blank, window.open or a middle click, open as tabs beside
    // it in its pane. The tab gets the new window's own page, so a form's POST stays a POST and the
    // opener can still reach the window it opened, as in other browsers. Blank and blob: windows are
    // ones a page fills in itself, such as an exported file.
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (!/^(https?:|blob:)/.test(url) && url !== 'about:blank') return { action: 'deny' };
      return {
        action: 'allow',
        outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences: this.#webPreferences(url, disposition === 'background-tab') },
        createWindow: (options) => {
          const child = this.#add(url);
          this.#attach(child, new WebContentsView(options as Electron.WebContentsViewConstructorOptions));
          this.#place(child, { after: entry.id }, disposition === 'background-tab');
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

  // Keeps the shell up to date with the page, focuses its pane when the person clicks in it, and
  // closes the tab when the page closes itself.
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
    contents.on('focus', () => this.#focused(entry));
    // A page that closes itself, as a popup may, closes its tab.
    contents.on('destroyed', () => {
      if (this.#entries.get(entry.id)?.view !== view) return;
      this.#remove(entry.id, false);
      this.#options.onPageClosed();
    });
  }

  // Hidden until the layout shows it, and as large as all the pages on screen, so one that opens in
  // the background lays itself out and can be drawn. At the bottom, so the shell's overlay stays above every page.
  #addView(view: WebContentsView): void {
    view.setBounds(this.#pageLayout().area);
    view.setVisible(false);
    this.#window.contentView.addChildView(view, 0);
  }

  // Takes a tab's page away, leaving the tab, so a new page can take its place.
  #drop(entry: Entry): void {
    const view = entry.view!;
    entry.view = null;
    this.#quiet(() => {
      this.#window.contentView.removeChildView(view);
      if (!view.webContents.isDestroyed()) view.webContents.close();
    });
  }

  #address(entry: Entry): string {
    return this.#live(entry)?.getURL() || entry.url;
  }

  // The tab's page while it lives. A view whose page has gone hands back no page at all.
  #live(entry: Entry | undefined): WebContents | null {
    const contents = entry?.view?.webContents as WebContents | null | undefined;
    return contents && !contents.isDestroyed() ? contents : null;
  }

  #entry(id: number): Entry {
    const entry = this.#entries.get(id);
    if (!entry) throw new OperationError('tab-not-found', 'No open tab has that id.');
    return entry;
  }

  #target(id: number | undefined): Entry {
    if (id !== undefined) return this.#entry(id);
    const active = this.activeId;
    if (active === null) throw new OperationError('no-tab', 'No tab is open.');
    return this.#entry(active);
  }

  // A page that has not started loading has no title yet: a restored tab keeps its saved one.
  #title(entry: Entry): string {
    return this.#live(entry)?.getTitle() || entry.title;
  }

  #describe(id: number): Tab {
    const entry = this.#entry(id);
    const contents = this.#live(entry);
    const url = contents?.getURL() || entry.url;
    const named = contents?.getTitle();
    return {
      id,
      url,
      // Chromium uses the address as the title until the page names itself.
      title: named && named !== url ? named : entry.title,
      active: id === this.activeId,
      loading: contents?.isLoading() ?? false,
      canGoBack: contents?.navigationHistory.canGoBack() ?? false,
      canGoForward: contents?.navigationHistory.canGoForward() ?? false,
      ...(entry.favicon ? { favicon: entry.favicon } : {}),
      ...(entry.window ? { window: true as const } : {}),
    };
  }
}
