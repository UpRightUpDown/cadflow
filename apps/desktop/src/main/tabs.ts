import { WebContentsView, type BrowserWindow } from 'electron';
import type { Tab } from '@cadflow/contracts/operations';
import { OperationError } from '@cadflow/runtime/operations';
import { shellRowHeight } from '@cadflow/ui/window';

// A tab.open answers once the page has loaded, so a screenshot after it shows the page. A page that
// keeps loading gets its answer after this long anyway.
const longestLoad = 30_000;
const notDrawn = 'The tab is not drawn: the window is covered, minimised or on a locked screen.';

/**
 * The window's tabs: one sandboxed page each, filling the window below the shell's row, with one
 * on screen at a time. The shell's tab strip will be drawn from this.
 */
export class Tabs {
  readonly #window: BrowserWindow;
  readonly #views = new Map<number, WebContentsView>();
  #active: number | null = null;
  #nextId = 1;

  constructor(window: BrowserWindow) {
    this.#window = window;
    window.on('resize', () => this.#layout());
    window.on('closed', () => {
      for (const view of this.#views.values()) view.webContents.close();
      this.#views.clear();
    });
  }

  async open(url: string, onNewWindow: (url: string) => void): Promise<Tab> {
    const view = new WebContentsView({
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    // A page's new windows open as tabs, never as windows of their own.
    view.webContents.setWindowOpenHandler(({ url: opened }) => {
      if (/^https?:/.test(opened)) onNewWindow(opened);
      return { action: 'deny' };
    });
    const id = this.#nextId++;
    this.#views.set(id, view);
    this.#window.contentView.addChildView(view);
    this.#show(id);
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      // A page that fails to load still has its tab, showing Chromium's error page.
      view.webContents.loadURL(url).catch(() => {}),
      new Promise((resolve) => (timer = setTimeout(resolve, longestLoad))),
    ]);
    clearTimeout(timer);
    return this.#describe(id);
  }

  list(): Tab[] {
    return [...this.#views.keys()].map((id) => this.#describe(id));
  }

  switch(id: number): Tab {
    this.#view(id);
    this.#show(id);
    return this.#describe(id);
  }

  close(id: number): void {
    const view = this.#view(id);
    this.#window.contentView.removeChildView(view);
    view.webContents.close();
    this.#views.delete(id);
    if (this.#active === id) {
      this.#active = null;
      const last = [...this.#views.keys()].at(-1);
      if (last !== undefined) this.#show(last);
    }
  }

  async capture(id?: number): Promise<{ png: string; width: number; height: number }> {
    const target = id ?? this.#active;
    if (target === null) throw new OperationError('no-tab', 'No tab is open.');
    const view = this.#view(target);
    if (target !== this.#active) throw new OperationError('not-on-screen', 'The tab is not on screen; switch to it first.');
    const image = await view.webContents.capturePage().catch(() => {
      throw new OperationError('not-on-screen', notDrawn);
    });
    const { width, height } = image.getSize();
    return { png: image.toPNG().toString('base64'), width, height };
  }

  #view(id: number): WebContentsView {
    const view = this.#views.get(id);
    if (!view) throw new OperationError('tab-not-found', 'No open tab has that id.');
    return view;
  }

  #describe(id: number): Tab {
    const contents = this.#view(id).webContents;
    return { id, url: contents.getURL(), title: contents.getTitle(), active: id === this.#active };
  }

  #show(id: number): void {
    this.#active = id;
    for (const [other, view] of this.#views) view.setVisible(other === id);
    this.#layout();
  }

  #layout(): void {
    const { width, height } = this.#window.getContentBounds();
    const bounds = { x: 0, y: shellRowHeight, width, height: Math.max(0, height - shellRowHeight) };
    for (const view of this.#views.values()) view.setBounds(bounds);
  }
}
