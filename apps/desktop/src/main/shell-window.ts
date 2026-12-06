import { join } from 'node:path';
import { BrowserWindow, nativeTheme, WebContentsView, type Rectangle, type WebContents } from 'electron';
import { channels } from '@cadflow/contracts/channels';
import type { Screen, ShellEvent, ShellState } from '@cadflow/contracts/shell';
import { shellHeight, tabRowHeight, windowBackground, windowForeground } from '@cadflow/ui/window';
import icon from '../../../../build/icon.png?asset';
import { Tabs } from './tabs.ts';

export interface ShellWindowOptions {
  bounds?: Rectangle;
  maximized?: boolean;
  hidden: boolean;
  onContents: (contents: WebContents) => void;
  onChange: () => void;
}

const preloads = join(import.meta.dirname, '../preload');

/**
 * The window: the shell's two rows drawn by the window's own page, the tabs below them, and an
 * overlay page above everything for the palette and the keys and settings screens. The overlay
 * is a second page because a tab's page is drawn over the window's own page, and it is kept
 * loaded so the palette opens at once.
 */
export class ShellWindow {
  readonly window: BrowserWindow;
  readonly tabs: Tabs;
  readonly #overlay: WebContentsView;
  readonly #onChange: () => void;
  #screen: Screen | null = null;
  #hidden: boolean;

  constructor(options: ShellWindowOptions) {
    this.#hidden = options.hidden;
    this.#onChange = options.onChange;
    const dark = nativeTheme.shouldUseDarkColors;
    const webPreferences = { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: join(preloads, 'shell.cjs') };
    this.window = new BrowserWindow({
      ...(options.bounds ?? { width: 1280, height: 800 }),
      minWidth: 640,
      minHeight: 400,
      title: 'cadflow',
      icon,
      show: false,
      backgroundColor: dark ? windowBackground.dark : windowBackground.light,
      // The tab strip is the title bar (PRD B6). The system still draws the window's buttons.
      titleBarStyle: 'hidden',
      ...(process.platform === 'darwin'
        ? { trafficLightPosition: { x: 12, y: 11 } }
        : { titleBarOverlay: this.#titleBar() }),
      webPreferences,
    });
    if (options.maximized) this.window.maximize();
    this.window.once('ready-to-show', () => this.window.show());

    this.#overlay = new WebContentsView({ webPreferences });
    this.#overlay.setBackgroundColor('#00000000');
    this.#overlay.setVisible(false);
    this.window.contentView.addChildView(this.#overlay);
    this.#load(this.window.webContents, '');
    this.#load(this.#overlay.webContents, 'overlay');
    options.onContents(this.window.webContents);
    options.onContents(this.#overlay.webContents);

    this.tabs = new Tabs(this.window, {
      preload: join(preloads, 'page.cjs'),
      top: () => (this.#hidden ? 0 : shellHeight),
      onChange: () => this.#changed(),
      onContents: options.onContents,
    });
    this.window.on('resize', () => this.#layoutOverlay());
    const retheme = () => {
      if (process.platform !== 'darwin' && !this.window.isDestroyed()) this.window.setTitleBarOverlay(this.#titleBar());
    };
    nativeTheme.on('updated', retheme);
    this.window.on('closed', () => nativeTheme.off('updated', retheme));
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

  isOverlay(contents: WebContents): boolean {
    return !this.window.isDestroyed() && contents === this.#overlay.webContents;
  }

  setScreen(screen: Screen | null): void {
    if (screen === this.#screen) return;
    this.#screen = screen;
    this.#overlay.setVisible(screen !== null);
    if (screen !== null) {
      // On top of the tabs, which are added after it.
      this.window.contentView.addChildView(this.#overlay);
      this.#layoutOverlay();
      this.#overlay.webContents.focus();
    } else {
      (this.tabs.activeContents() ?? this.window.webContents).focus();
    }
    this.#changed();
  }

  setHidden(hidden: boolean): void {
    if (hidden === this.#hidden) return;
    this.#hidden = hidden;
    // While hidden, the system's window buttons would sit over the page, so they go too.
    if (process.platform !== 'darwin') this.window.setTitleBarOverlay(this.#titleBar());
    if (process.platform === 'darwin') this.window.setWindowButtonVisibility(!hidden);
    this.tabs.layout();
    this.#layoutOverlay();
    this.#changed();
  }

  focusAddress(): void {
    this.setScreen(null);
    this.window.webContents.focus();
    this.send({ type: 'focus-address' });
  }

  push(state: ShellState): void {
    for (const contents of [this.window.webContents, this.#overlay.webContents]) {
      if (!contents.isDestroyed()) contents.send(channels.state, state);
    }
  }

  send(event: ShellEvent): void {
    if (!this.window.isDestroyed()) this.window.webContents.send(channels.event, event);
  }

  /** The pictures that make up the window, top to bottom, for window.screenshot. */
  async capture(): Promise<{ shell: Electron.NativeImage; tab: Electron.NativeImage | null; overlay: Electron.NativeImage | null; top: number }> {
    const shell = await this.window.webContents.capturePage();
    const tab = this.tabs.count > 0 ? await this.tabs.captureImage().catch(() => null) : null;
    const overlay = this.#screen !== null ? await this.#overlay.webContents.capturePage() : null;
    return { shell, tab, overlay, top: this.#hidden ? 0 : shellHeight };
  }

  overlayTop(): number {
    return this.#screen === 'palette' || this.#hidden ? 0 : shellHeight;
  }

  #changed(): void {
    this.#onChange();
  }

  #titleBar() {
    const dark = nativeTheme.shouldUseDarkColors;
    return {
      color: dark ? windowBackground.dark : windowBackground.light,
      symbolColor: dark ? windowForeground.dark : windowForeground.light,
      height: this.#hidden ? 0 : tabRowHeight,
    };
  }

  #layoutOverlay(): void {
    const { width, height } = this.window.getContentBounds();
    const top = this.overlayTop();
    this.#overlay.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
  }

  #load(contents: WebContents, role: string): void {
    const devServer = process.env.ELECTRON_RENDERER_URL;
    if (devServer) void contents.loadURL(`${devServer}#${role}`);
    else void contents.loadFile(join(import.meta.dirname, '../renderer/index.html'), { hash: role });
  }
}
