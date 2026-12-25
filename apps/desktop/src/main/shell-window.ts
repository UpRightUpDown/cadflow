import { join } from 'node:path';
import { app, BrowserWindow, nativeTheme, WebContentsView, type IpcMainEvent, type IpcMainInvokeEvent, type Rectangle, type WebContents } from 'electron';
import { channels } from '@cadflow/contracts/channels';
import type { Screen, ShellEvent, ShellState, TourStep } from '@cadflow/contracts/shell';
import { sidebarWidth } from '@cadflow/ui/layout';
import { pageTop, shellHeight, tabRowHeight, toolbarBackground, transparent, windowBackground, windowForeground } from '@cadflow/ui/window';
import pngIcon from '../../../../build/icon.png?asset';
import icoIcon from '../../../../build/icon.ico?asset';
import { picture, windowNotDrawn } from './drawn.ts';
import { isOwnPage, shellPageUrl, shellPartition } from './own-page.ts';
import { tabOf, Tabs } from './tabs.ts';

// Windows gets its own icon file, which holds each size it shows: scaling the 1024-pixel picture down
// instead made the window about 100 ms slower to open.
const icon = process.platform === 'win32' ? icoIcon : pngIcon;

interface ShellWindowOptions {
  bounds?: Rectangle;
  maximized?: boolean;
  /** Kept off every screen and the taskbar, and never made the active window. */
  unseen?: Rectangle;
  hidden: boolean;
  onContents: (contents: WebContents) => void;
  onPage: (contents: WebContents) => void;
  onChange: () => void;
  onPageClosed: () => void;
  closing: (contents: WebContents, id: number) => void;
}

const preloads = join(import.meta.dirname, '../preload');
// The dev server only for a run from source: the page it names gets the bridge with full access.
const ownPage = shellPageUrl(app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL);

/**
 * The window: the shell's toolbar and sidebar drawn by the window's own page, native pages, and an
 * overlay page above everything for the palette, the keys and settings screens and the tour. The overlay
 * is a second page because a tab's page is drawn over the window's own page, and it is kept
 * loaded so the palette opens at once.
 */
export class ShellWindow {
  readonly window: BrowserWindow;
  readonly tabs: Tabs;
  readonly #overlay: WebContentsView;
  readonly #onChange: () => void;
  #screen: Screen | null = null;
  #search = '';
  #hidden: boolean;
  #asking = false;
  #tour: TourStep | null = null;
  #overlayOff = false;
  #previewing = false;
  #normal: Rectangle;
  // The package window a screen was asked for from, which gets the focus back when the screen closes.
  #cameFrom: BrowserWindow | null = null;
  // Off screen while an agent's run holds the window; a person can take it over.
  #unseen: Rectangle | undefined;
  // Windows leaves a window with an owner out of Alt+Tab, so nobody ends up in one off screen.
  #owner: BrowserWindow | undefined;
  #packageWindows = new Set<BrowserWindow>();

  constructor(options: ShellWindowOptions) {
    this.#hidden = options.hidden;
    this.#onChange = options.onChange;
    this.#unseen = options.unseen;
    const dark = nativeTheme.shouldUseDarkColors;
    const webPreferences = { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: shellPartition, preload: join(preloads, 'shell.cjs') };
    this.window = new BrowserWindow({
      width: 1280,
      height: 800,
      minWidth: 640,
      minHeight: 400,
      title: 'cadflow',
      icon,
      show: false,
      skipTaskbar: options.unseen !== undefined,
      backgroundColor: dark ? windowBackground.dark : windowBackground.light,
      // The toolbar is the title bar. The system still draws the window's buttons.
      titleBarStyle: 'hidden',
      ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 12, y: 13 } } : { titleBarOverlay: this.#titleBar() }),
      webPreferences,
    });
    // Content bounds, not window bounds: on a scaled Windows screen a window without a title bar
    // comes back a pixel or more larger each run when given its own outer size.
    if (options.bounds) this.window.setContentBounds(options.bounds);
    this.#normal = this.window.getContentBounds();
    const track = () => {
      if (!this.window.isMaximized() && !this.window.isMinimized() && !this.window.isFullScreen()) this.#normal = this.window.getContentBounds();
    };
    this.window.on('resize', track);
    this.window.on('move', track);
    // Shown at once, in its own background color, once its size and place are set. Waiting for
    // ready-to-show left the window hidden on some starts: with pages added as views, Electron
    // does not always send it. An unseen window is still shown, off screen, because a hidden
    // page stops drawing: Onshape's canvas would picture black and the page would count as away.
    if (options.unseen) {
      this.window.setBounds(options.unseen);
      if (process.platform === 'win32') {
        this.#owner = new BrowserWindow({ show: false });
        this.window.setParentWindow(this.#owner);
        this.window.once('closed', () => this.#disown());
      }
      this.window.showInactive();
    } else {
      if (options.maximized) this.window.maximize();
      this.window.show();
    }

    this.#overlay = new WebContentsView({ webPreferences });
    this.#overlay.setBackgroundColor(transparent);
    this.#overlay.setVisible(false);
    this.window.contentView.addChildView(this.#overlay);
    this.#load(this.window.webContents, '');
    this.#load(this.#overlay.webContents, 'overlay');
    // The overlay can cover the page, so a crashed one loads again rather than leave the page
    // covered. One that keeps crashing turns itself off, and Onshape carries on without it.
    let crashes = 0;
    this.#overlay.webContents.on('render-process-gone', (_event, details) => {
      this.preview(null);
      if (details.reason === 'clean-exit' || this.#overlay.webContents.isDestroyed()) return;
      if (++crashes > 2) {
        this.#overlayOff = true;
        this.#overlay.setVisible(false);
        (this.tabs.activeContents() ?? this.window.webContents).focus();
        return;
      }
      this.#overlay.webContents.reload();
    });
    options.onContents(this.window.webContents);
    options.onContents(this.#overlay.webContents);

    this.tabs = new Tabs(this.window, {
      preload: join(preloads, 'page.cjs'),
      packagePreload: join(preloads, 'package-tab.cjs'),
      top: () => this.pageTop(),
      hidden: () => this.#hidden,
      onChange: () => this.#onChange(),
      onContents: options.onContents,
      onPage: options.onPage,
      onPageClosed: options.onPageClosed,
      closing: options.closing,
      newWindow: (bounds) => this.#packageWindow(bounds, this.#unseen),
      screenForWindow: () => this.#screen !== null && this.#cameFrom !== null,
      // Closing the screen then leaves the person in this window, where they chose a tab.
      inStrip: () => (this.#cameFrom = null),
      // An unseen run's windows stay where they are, off screen and in the background.
      raise: (window) => {
        if (this.#unseen) return;
        if (window.isMinimized()) window.restore();
        window.focus();
      },
    });
    this.window.on('blur', () => this.preview(null));
    this.window.webContents.on('render-process-gone', () => this.preview(null));
    this.window.on('resize', () => this.#layoutOverlay());
    const retheme = () => {
      if (process.platform !== 'darwin' && !this.window.isDestroyed()) this.window.setTitleBarOverlay(this.#titleBar());
    };
    nativeTheme.on('updated', retheme);
    this.window.on('closed', () => nativeTheme.off('updated', retheme));
  }

  // A window of its own for a package's tab, which fills it: the system's title bar, with the page's title.
  #packageWindow(bounds: Rectangle | undefined, unseen: Rectangle | undefined): BrowserWindow {
    const dark = nativeTheme.shouldUseDarkColors;
    const window = new BrowserWindow({
      width: 900,
      height: 700,
      minWidth: 320,
      minHeight: 240,
      title: 'cadflow',
      icon,
      show: false,
      skipTaskbar: unseen !== undefined,
      autoHideMenuBar: true,
      backgroundColor: dark ? windowBackground.dark : windowBackground.light,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    if (unseen) {
      window.setBounds({ ...window.getBounds(), x: unseen.x, y: unseen.y });
      if (this.#owner) window.setParentWindow(this.#owner);
      window.showInactive();
    } else {
      if (bounds) window.setContentBounds(bounds);
      window.show();
    }
    this.#packageWindows.add(window);
    window.on('closed', () => this.#packageWindows.delete(window));
    return window;
  }

  /** The screens changed, as when a laptop is docked: an unseen run's windows go where none of them reaches. */
  moveUnseen(place: Rectangle): void {
    if (!this.#unseen || this.window.isDestroyed()) return;
    this.#unseen = place;
    this.window.setBounds(place);
    for (const window of this.#packageWindows) window.setPosition(place.x, place.y);
  }

  /** A person took over this unseen run: its windows come on screen, each where the person last had it. */
  takeOver(place: { bounds: Rectangle; maximized: boolean } | undefined, places: ReadonlyMap<string, Rectangle | undefined>): void {
    this.#unseen = undefined;
    for (const window of [this.window, ...this.#packageWindows]) {
      if (this.#owner) window.setParentWindow(null);
      window.setSkipTaskbar(false);
    }
    this.#disown();
    if (place) this.window.setContentBounds(place.bounds);
    else this.window.center();
    if (place?.maximized) this.window.maximize();
    this.tabs.takeOver(places);
    for (const window of this.#packageWindows) window.show();
  }

  #disown(): void {
    this.#owner?.destroy();
    this.#owner = undefined;
  }

  /** The window's size and place when it is neither maximized nor minimized, to restore next run. */
  get normalBounds(): Rectangle {
    return this.#normal;
  }

  get screen(): Screen | null {
    return this.#screen;
  }

  get hidden(): boolean {
    return this.#hidden;
  }

  /** Whether a page is one of cadflow's own, which may call operations. */
  isShell(contents: WebContents): boolean {
    return !this.window.isDestroyed() && (contents === this.window.webContents || contents === this.#overlay.webContents);
  }

  /** Whether a message came from the shell's own page in one of the shell's views, not from a frame or page in it. */
  isShellFrame(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    const frame = event.senderFrame;
    return this.isShell(event.sender) && frame !== null && frame === event.sender.mainFrame && isOwnPage(frame.url, ownPage);
  }

  /** Whether a message came from the page of one of cadflow's tabs itself, in any window, not from a frame in it: what speaks for that tab. */
  isTabFrame(event: IpcMainEvent | IpcMainInvokeEvent): boolean {
    const frame = event.senderFrame;
    return frame !== null && frame === event.sender.mainFrame && tabOf(event.sender.id) !== undefined;
  }

  get search(): string {
    return this.#search;
  }

  setScreen(screen: Screen | null, search = ''): void {
    // Asked for from a package's window, as by its keys, the screen comes forward with this window,
    // even when it is open already.
    const focused = BrowserWindow.getFocusedWindow();
    if (screen !== null && focused !== null && focused !== this.window) {
      this.#cameFrom = focused;
      if (this.window.isMinimized()) this.window.restore();
      this.window.focus();
    }
    if (screen === this.#screen && search === this.#search) return;
    this.#search = screen === null ? '' : search;
    this.#screen = screen;
    this.#showOverlay();
    this.#onChange();
  }

  /** The overlay shows for a screen, and for the tour while the shell's rows it points at show. */
  #overlayShowing(): boolean {
    return !this.#overlayOff && (this.#screen !== null || (this.#tour !== null && !this.#hidden));
  }

  #showOverlay(): void {
    this.preview(null);
    const showing = this.#overlayShowing();
    this.#overlay.setVisible(showing);
    if (showing) {
      // On top of the tabs, which are added after it.
      this.window.contentView.addChildView(this.#overlay);
      this.#layoutOverlay();
      this.#overlay.webContents.focus();
    } else if (this.#cameFrom && !this.#cameFrom.isDestroyed()) {
      this.#cameFrom.focus();
    } else {
      (this.tabs.activeContents() ?? this.window.webContents).focus();
    }
    if (!showing) this.#cameFrom = null;
  }

  // A DOM highlight would sit underneath every native page. Tint the idle overlay without
  // focusing it, so the shell keeps pointer capture until the person drops the tab.
  preview(bounds: Rectangle | null): void {
    if (this.window.isDestroyed() || this.#overlay.webContents.isDestroyed()) return;
    if (!bounds) {
      if (!this.#previewing) return;
      this.#previewing = false;
      this.#overlay.setVisible(false);
      this.#overlay.webContents.send(channels.event, { type: 'preview', on: false } satisfies ShellEvent);
      return;
    }
    const { width, height } = this.window.getContentBounds();
    if (this.#overlayOff || this.#overlayShowing() || bounds.y < this.pageTop() || bounds.x + bounds.width > width || bounds.y + bounds.height > height) return;
    if (!this.#previewing) this.window.contentView.addChildView(this.#overlay);
    // Told on every move, so an overlay still loading, or loaded again after a crash, catches up.
    this.#overlay.webContents.send(channels.event, { type: 'preview', on: true } satisfies ShellEvent);
    this.#previewing = true;
    this.#overlay.setBounds(bounds);
    this.#overlay.setVisible(true);
  }

  setHidden(hidden: boolean): void {
    if (hidden === this.#hidden) return;
    this.#hidden = hidden;
    if (process.platform === 'darwin') this.window.setWindowButtonVisibility(!hidden);
    else this.window.setTitleBarOverlay(this.#titleBar());
    this.tabs.layout();
    if (this.#tour !== null && this.#screen === null) this.#showOverlay();
    else this.#layoutOverlay();
    this.#onChange();
  }

  /** Moves the focus to the tour while it shows over the page. */
  focusTour(): void {
    if (this.#tour !== null && this.#screen === null && this.#overlayShowing()) this.#overlay.webContents.focus();
  }

  focusAddress(): void {
    this.setScreen(null);
    this.window.webContents.focus();
    this.send({ type: 'focus-address' });
  }

  renameSpace(): void {
    this.setScreen(null);
    this.window.webContents.focus();
    this.send({ type: 'rename-space' });
  }

  push(state: ShellState): void {
    // The tour takes the focus as it starts. A step the person does keeps the focus where they
    // put it, such as the address bar of a tab they opened; Esc reaches the tour from the shell too.
    const was = this.#tour;
    this.#tour = state.tour;
    if ((was === null) !== (state.tour === null) && this.#screen === null) this.#showOverlay();
    else if (this.#tour !== null && this.#screen === null) this.#layoutOverlay();
    for (const contents of [this.window.webContents, this.#overlay.webContents]) {
      if (!contents.isDestroyed()) contents.send(channels.state, state);
    }
  }

  send(event: ShellEvent): void {
    if (!this.window.isDestroyed()) this.window.webContents.send(channels.event, event);
  }

  /** The pictures that make up the window, top to bottom, for window.screenshot. */
  async capture() {
    // Changes reach the shell in one state on the next turn (push in index.ts): the picture waits a
    // turn, then for the page to draw it, so it shows what was just done, such as a screen opened.
    await new Promise((resolve) => setImmediate(resolve));
    const overlayShown = this.#overlayShowing() || this.#previewing;
    // Every part waits for its frame at once, so a window that draws nothing fails in one wait.
    const [shell, overlayImage, pages] = await Promise.all([
      picture(this.window.webContents, windowNotDrawn, { motion: true }),
      // An overlay that closes while its picture waits draws no more: the window is pictured without it.
      overlayShown
        ? picture(this.#overlay.webContents, windowNotDrawn, { motion: true }).catch((error: unknown) => {
            if (this.#overlayShowing() || this.#previewing) throw error;
            return null;
          })
        : null,
      // A tab that cannot be pictured fails the whole picture: a window with an empty page in it
      // would look like Onshape had drawn nothing.
      Promise.all(
        this.tabs.visiblePanes.map(async ({ tab, bounds }) => ({
          image: await this.tabs.captureImage(tab),
          bounds,
        })),
      ),
    ]);
    const overlay = overlayImage ? { bounds: this.#overlay.getBounds(), image: overlayImage } : null;
    return { shell, pages, overlay };
  }

  /**
   * Where pages start. Hidden, the shell gives the page the whole window on macOS. Windows and
   * Linux keep a bare strip for the window's buttons, which the system will not take away and
   * which would otherwise sit over the page's own top corner.
   */
  pageTop(): number {
    return pageTop(process.platform, this.#hidden, this.#asking);
  }

  /** Makes room for the bar that asks the person about a change, while one waits. */
  setAsking(asking: boolean): void {
    if (asking === this.#asking) return;
    this.#asking = asking;
    this.tabs.layout();
    this.#layoutOverlay();
  }

  overlayTop(): number {
    return this.#screen === 'palette' ? 0 : this.pageTop();
  }

  #titleBar() {
    const dark = nativeTheme.shouldUseDarkColors;
    return {
      color: dark ? toolbarBackground.dark : toolbarBackground.light,
      symbolColor: dark ? windowForeground.dark : windowForeground.light,
      height: this.#hidden ? tabRowHeight : shellHeight,
    };
  }

  #layoutOverlay(): void {
    this.preview(null);
    const { width, height } = this.window.getContentBounds();
    const top = this.overlayTop();
    // The tour points at New tab. Leave the sidebar clickable while it points there.
    const left = this.#screen === null && this.#tour !== null ? sidebarWidth(this.tabs.layoutState, width, this.#hidden) : 0;
    this.#overlay.setBounds({ x: left, y: top, width: width - left, height: Math.max(0, height - top) });
  }

  #load(contents: WebContents, role: string): void {
    // The shell's pages carry a bridge with full access, so they never go anywhere else: not by a
    // link dropped on them, nor by a window they open.
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    void contents.loadURL(`${ownPage}#${role}`);
  }
}
