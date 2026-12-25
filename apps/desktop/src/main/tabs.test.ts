import { EventEmitter } from 'node:events';
import { currentSpace, type Layout } from '@cadflow/contracts/layout';
import { pageLayout } from '@cadflow/ui/layout';
import type { BrowserWindow } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// When a page draws the frame a picture waits for, whether its picture is empty, and the pictures taken.
let frame: Promise<void> = Promise.resolve();
let emptyPicture = false;
let pictures = 0;
// Whether a picture never comes back.
let pictureHangs = false;
// Whether pages are still loading: then, as in Electron, the page's own executeJavaScript waits for
// loading to end and its main frame's does not.
let loading = false;
let nextPage = 1;
const image = (empty: boolean) => ({ isEmpty: () => empty, getSize: () => ({ width: 10, height: 10 }), toPNG: () => Buffer.from('') });
const made: FakeView[] = [];
const views = made;
// The page with the keyboard, and each page that took it, in turn. With `shellKeyboard`, the
// shell's own page has it.
let keyboard: FakeView | null = null;
let shellKeyboard = false;
const tookKeyboard: FakeView[] = [];
// How the next page's first load ends, when not at once.
let firstLoad: ((view: FakeView) => Promise<void>) | undefined;
class FakeView {
  visible = true;
  url = '';
  loads = 0;
  bounds: object | null = null;
  // The views of the window it is in.
  parent: FakeView[] | null = null;
  constructor(readonly options: { webPreferences: Record<string, unknown> }) {
    made.push(this);
  }
  webContents = Object.assign(new EventEmitter(), {
    id: nextPage++,
    loadURL: async (url: string) => {
      this.loads++;
      this.url = url;
      const load = firstLoad;
      firstLoad = undefined;
      await load?.(this);
    },
    setWindowOpenHandler: (handler: (details: { url: string; disposition: string }) => unknown) => void (this.opens = handler),
    isDestroyed: () => false,
    getURL: () => this.url,
    getTitle: () => '',
    isLoading: () => loading,
    navigationHistory: { canGoBack: () => false, canGoForward: () => false },
    // As in Chromium, a page that takes the keyboard says so at once.
    focus: () => takeKeyboard(this),
    isFocused: () => keyboard === this,
    close: () => {},
    executeJavaScript: async (_code: string): Promise<unknown> => (loading ? new Promise(() => {}) : frame),
    mainFrame: { executeJavaScript: async (_code: string): Promise<unknown> => frame },
    capturePage: async () => {
      pictures++;
      if (pictureHangs) await new Promise(() => {});
      return image(emptyPicture);
    },
  });
  opens?: (details: { url: string; disposition: string }) => unknown;
  setVisible(visible: boolean) {
    if (!visible) passOn(this);
    this.visible = visible;
  }
  setBounds(bounds: object) {
    this.bounds = bounds;
  }
}
function takeKeyboard(view: FakeView) {
  if (!view.visible || keyboard === view) return;
  keyboard = view;
  shellKeyboard = false;
  tookKeyboard.push(view);
  view.webContents.emit('focus');
}
// As Chromium does, a page that hides or goes with the keyboard passes it to another page on screen.
function passOn(view: FakeView) {
  if (keyboard !== view) return;
  keyboard = null;
  view.parent?.find((other) => other !== view && other.visible)?.webContents.focus();
}
vi.mock('electron', () => ({
  WebContentsView: FakeView,
  webContents: { getFocusedWebContents: () => (shellKeyboard ? {} : (keyboard?.webContents ?? null)) },
}));
const { Tabs, tabOf } = await import('./tabs.ts');

const contentView = (children: FakeView[]) => ({
  addChildView: (view: FakeView) => {
    children.push(view);
    view.parent = children;
  },
  removeChildView: (view: FakeView) => {
    passOn(view);
    children.splice(children.indexOf(view), 1);
  },
});

let minimized = false;
// The windows of their own that package tabs moved to, with the place each was asked for.
const windows: (EventEmitter & { bounds?: object | string; views: unknown[]; destroyed: boolean; destroy: () => void })[] = [];
function packageWindow(bounds?: object) {
  const children: FakeView[] = [];
  const window = Object.assign(new EventEmitter(), {
    bounds: bounds as object | string | undefined,
    views: children,
    destroyed: false,
    contentView: contentView(children),
    getContentBounds: () => ({ x: 5, y: 5, width: 400, height: 300 }),
    setContentBounds: (moved: object) => (window.bounds = moved),
    center: () => (window.bounds = 'middle'),
    isMinimized: () => false,
    isDestroyed: () => window.destroyed,
    setTitle: () => {},
    destroy: () => {
      window.destroyed = true;
      window.emit('closed');
    },
  });
  windows.push(window);
  return window as unknown as BrowserWindow;
}
let screenForWindow = false;
let mainFocused = false;
let size = { width: 800, height: 600 };
let shellHidden = false;
let main: EventEmitter;
function tabs(onPage: (contents: Electron.WebContents) => void = () => {}, closing: (contents: Electron.WebContents, id: number) => void = () => {}) {
  const window = Object.assign(new EventEmitter(), {
    contentView: contentView([]),
    getContentBounds: () => ({ x: 0, y: 0, ...size }),
    isMinimized: () => minimized,
    isFocused: () => mainFocused,
    isDestroyed: () => false,
    webContents: {
      focus: () => {
        keyboard = null;
        shellKeyboard = true;
      },
    },
  }) as unknown as BrowserWindow;
  main = window as unknown as EventEmitter;
  return new Tabs(window, {
    preload: 'page.cjs',
    packagePreload: 'package-tab.cjs',
    top: () => 0,
    hidden: () => shellHidden,
    onChange: () => {},
    onPageClosed: () => {},
    onContents: () => {},
    onPage,
    closing,
    newWindow: packageWindow,
    raise: () => {},
    inStrip: () => (screenForWindow = false),
    screenForWindow: () => screenForWindow,
  });
}

beforeEach(() => {
  keyboard = null;
  shellKeyboard = false;
  mainFocused = false;
  size = { width: 800, height: 600 };
  shellHidden = false;
  frame = Promise.resolve();
  emptyPicture = false;
  pictures = 0;
  loading = false;
  pictureHangs = false;
});

describe('Tabs.captureImage', () => {
  // A frame the test draws when it says.
  const later = () => {
    let draw!: () => void;
    frame = new Promise((resolve) => (draw = resolve));
    return draw;
  };

  it('takes one picture, once the page has drawn a frame', async () => {
    const strip = tabs();
    await strip.open('https://example.com/');
    const draw = later();
    const picture = strip.captureImage();
    await Promise.resolve();
    expect(pictures).toBe(0);
    draw();
    expect((await picture).isEmpty()).toBe(false);
    expect(pictures).toBe(1);
  });

  it('pictures a page still loading once it has drawn', async () => {
    const strip = tabs();
    await strip.open('https://example.com/');
    loading = true;
    expect((await strip.captureImage()).isEmpty()).toBe(false);
  });

  it('pictures the next page when the page moves to another address while it waits', async () => {
    const strip = tabs();
    await strip.open('https://example.com/');
    const page = made.at(-1)!.webContents;
    // As in Electron, the page that leaves drops the script it was running.
    let left!: (error: Error) => void;
    frame = new Promise((_resolve, reject) => (left = reject));
    const picture = strip.captureImage();
    await Promise.resolve();
    frame = Promise.resolve();
    left(new Error('JavaScriptExecuteRequestForTestsHandler was destroyed without running the callback.'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pictures).toBe(0);
    page.emit('did-navigate');
    expect((await picture).isEmpty()).toBe(false);
    expect(pictures).toBe(1);
  });

  it('fails as not drawn when the page draws no frame, without a picture', async () => {
    vi.useFakeTimers();
    try {
      const strip = tabs();
      await strip.open('https://example.com/');
      frame = new Promise(() => {});
      const failed = strip.captureImage().catch((error: unknown) => error);
      await vi.runAllTimersAsync();
      expect(await failed).toMatchObject({ code: 'not-on-screen', message: expect.stringContaining('not drawn') });
      expect(pictures).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails as not drawn after 5 s when the picture never comes back', async () => {
    vi.useFakeTimers();
    try {
      const strip = tabs();
      await strip.open('https://example.com/');
      pictureHangs = true;
      let failed: unknown;
      void strip.captureImage().catch((error: unknown) => (failed = error));
      await vi.advanceTimersByTimeAsync(4999);
      expect(failed).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(failed).toMatchObject({ code: 'not-on-screen', message: expect.stringContaining('not drawn') });
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails as not drawn when the picture comes back empty, without trying again', async () => {
    const strip = tabs();
    await strip.open('https://example.com/');
    emptyPicture = true;
    await expect(strip.captureImage()).rejects.toMatchObject({ code: 'not-on-screen', message: expect.stringContaining('not drawn') });
    expect(pictures).toBe(1);
  });

  it('fails as not on screen when another tab comes on screen while it waits, rather than picture a hidden page', async () => {
    const strip = tabs();
    const first = await strip.open('https://example.com/');
    const second = await strip.open('https://example.org/', { background: true });
    const draw = later();
    const picture = strip.captureImage(first.id);
    strip.switch(second.id);
    draw();
    await expect(picture).rejects.toMatchObject({ code: 'not-on-screen', message: expect.stringContaining('switch to it first') });
  });

  it('fails as minimized when the window is minimized while it waits', async () => {
    const strip = tabs();
    await strip.open('https://example.com/');
    const draw = later();
    const picture = strip.captureImage();
    minimized = true;
    draw();
    await expect(picture).rejects.toMatchObject({ code: 'not-on-screen', message: expect.stringContaining('minimized') });
    minimized = false;
  });
});

describe("a package's tab", () => {
  const parts = 'cadflow-package://acme/tabs/parts.html';

  it('gets a session of its own and the package preload, apart from the Onshape tabs', async () => {
    const strip = tabs();
    await strip.open('https://cad.onshape.com/');
    await strip.open(parts);
    expect(made.at(-2)!.options.webPreferences).toMatchObject({ preload: 'page.cjs' });
    expect(made.at(-2)!.options.webPreferences.partition).toBeUndefined();
    expect(made.at(-1)!.options.webPreferences).toMatchObject({ preload: 'package-tab.cjs', partition: 'package-tabs', sandbox: true, contextIsolation: true });
  });

  it('comes on screen again when asked for again, rather than open twice, even after its page changed its address', async () => {
    const strip = tabs();
    const first = await strip.show(parts);
    made.at(-1)!.url = `${parts}#details`;
    await strip.open('https://cad.onshape.com/');
    const again = await strip.show(parts);
    expect(again).toMatchObject({ id: first.id, active: true });
    expect(strip.count).toBe(2);
  });

  it('brings back a tab found at the address, after its page moved on in its package', async () => {
    const strip = tabs();
    const first = await strip.open(parts);
    await strip.show(parts);
    made.at(-1)!.url = `${parts}#details`;
    expect((await strip.show(parts)).id).toBe(first.id);
    expect(strip.count).toBe(1);
  });

  it('opens afresh once the tab it opened went to a web page', async () => {
    const strip = tabs();
    const first = await strip.show(parts);
    strip.navigate(first.id, 'https://cad.onshape.com/');
    made.at(-1)!.url = 'https://cad.onshape.com/';
    const again = await strip.show(parts);
    expect(again.id).not.toBe(first.id);
    expect(strip.count).toBe(2);
  });

  it('closes without asking, and cannot be reopened, when its package stops', async () => {
    const strip = tabs();
    await strip.open('https://cad.onshape.com/');
    await strip.open(parts);
    strip.closeWhere((url) => url.startsWith('cadflow-package://acme/'));
    expect(strip.list().map((tab) => tab.url)).toEqual(['https://cad.onshape.com/']);
    expect(strip.canReopen).toBe(false);
  });

  it('forgets a tab closed earlier that closeWhere matches, so it cannot be reopened', async () => {
    const strip = tabs();
    await strip.open('https://cad.onshape.com/');
    const tab = await strip.open(parts);
    strip.close(tab.id);
    expect(strip.canReopen).toBe(true);
    strip.closeWhere((url) => url.startsWith('cadflow-package://acme/'));
    expect(strip.canReopen).toBe(false);
  });

  it('gets a fresh page in the web session when a package tab goes to a web address', async () => {
    const strip = tabs();
    const tab = await strip.open(parts);
    strip.navigate(tab.id, 'https://cad.onshape.com/');
    expect(made.at(-1)!.options.webPreferences.partition).toBeUndefined();
    expect(strip.count).toBe(1);
  });
});

describe("a package's tab in a window of its own", () => {
  const parts = 'cadflow-package://acme/tabs/parts.html';

  it('leaves the layout for a window of its own and comes back, keeping its page', async () => {
    const strip = tabs();
    await strip.open('https://cad.onshape.com/');
    const tab = await strip.open(parts);
    const page = made.at(-1)!;
    strip.toWindow(tab.id);
    expect(windows.at(-1)!.views).toEqual([page]);
    expect(strip.count).toBe(1);
    expect(strip.list().find((each) => each.id === tab.id)).toMatchObject({ window: true, active: false });
    expect(strip.list().find((each) => each.active)?.url).toBe('https://cad.onshape.com/');
    strip.toStrip(tab.id);
    expect(windows.at(-1)!.destroyed).toBe(true);
    expect(strip.list().find((each) => each.id === tab.id)).toMatchObject({ active: true });
    expect(strip.list().find((each) => each.id === tab.id)?.window).toBeUndefined();
    expect(made.at(-1)).toBe(page);
  });

  it('refuses a window for an Onshape tab', async () => {
    const strip = tabs();
    const tab = await strip.open('https://cad.onshape.com/');
    expect(() => strip.toWindow(tab.id)).toThrow(expect.objectContaining({ code: 'not-available' }));
  });

  it('comes forward in its window when asked for again, rather than open a tab', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    const opened = windows.length;
    expect((await strip.show(parts)).id).toBe(tab.id);
    expect(windows.length).toBe(opened);
    expect(strip.count).toBe(0);
  });

  it('closes with its window, and opens next time where its window was', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    windows.at(-1)!.emit('close');
    windows.at(-1)!.destroy();
    expect(strip.list()).toEqual([]);
    expect(strip.canReopen).toBe(true);
    await strip.reopen();
    expect(strip.list().map((each) => [each.url, each.window])).toEqual([[parts, true]]);
    strip.close(strip.list()[0]!.id);
    await strip.show(parts);
    expect(windows.at(-1)!.bounds).toEqual({ x: 5, y: 5, width: 400, height: 300 });
    expect(strip.count).toBe(0);
  });

  it('puts windows back where they stood at start when a person takes over an unseen run', async () => {
    const report = 'cadflow-package://acme/tabs/report.html';
    const start = { x: 100, y: 100, width: 600, height: 500 };
    const strip = tabs();
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    strip.close(tab.id);
    const open = await strip.show(report);
    strip.toWindow(open.id);
    strip.takeOver(new Map([[parts, start]]));
    expect(windows.at(-1)!.bounds).toBe('middle');
    await strip.show(parts);
    expect(windows.at(-1)!.bounds).toEqual(start);
  });

  it('keeps a page moved back to the layout there when a person takes over an unseen run', async () => {
    const strip = tabs();
    strip.restore(
      [
        { url: 'https://cad.onshape.com/', title: '' },
        { url: parts, title: '', window: true },
      ],
      undefined,
      [{ page: parts, bounds: { x: 100, y: 100, width: 600, height: 500 } }],
    );
    strip.toStrip();
    strip.takeOver(new Map([[parts, { x: 100, y: 100, width: 600, height: 500 }]]));
    const id = strip.find(parts)!;
    strip.close(id);
    expect((await strip.show(parts)).window).toBeUndefined();
  });

  it('keeps where its window stood when closed as a tab', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    strip.close(tab.id);
    expect(strip.saved().places).toEqual([{ page: parts, bounds: { x: 5, y: 5, width: 400, height: 300 } }]);
  });

  it('opens in the layout again once moved back', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    strip.toStrip(tab.id);
    strip.close(tab.id);
    await strip.show(parts);
    expect(strip.count).toBe(1);
  });

  it('closes when its package stops', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    strip.closeWhere((url) => url.startsWith('cadflow-package://acme/'));
    expect(windows.at(-1)!.destroyed).toBe(true);
    expect(strip.list()).toEqual([]);
  });

  it('is saved as a window, with its place, and put back in one', async () => {
    const strip = tabs();
    await strip.open('https://cad.onshape.com/');
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    const saved = strip.saved();
    expect(saved.tabs).toEqual([
      { id: 1, url: 'https://cad.onshape.com/', title: '' },
      { id: 2, url: parts, title: '', window: true, shown: parts },
    ]);
    expect(saved.places).toEqual([{ page: parts, bounds: { x: 5, y: 5, width: 400, height: 300 } }]);
    const again = tabs();
    again.restore(saved.tabs, saved.layout, saved.places);
    expect(again.count).toBe(1);
    expect(windows.at(-1)!.bounds).toEqual({ x: 5, y: 5, width: 400, height: 300 });
  });

  it('opens a page in a window of its own when its window stood on a screen that has gone', async () => {
    const strip = tabs();
    strip.restore([{ url: 'https://cad.onshape.com/', title: '' }], undefined, [{ page: parts }]);
    const tab = await strip.show(parts);
    expect(strip.list().find((each) => each.id === tab.id)?.window).toBe(true);
  });

  it('comes back beside the tab the focused pane shows', async () => {
    const strip = tabs();
    const left = await strip.open('https://example.com/');
    const right = await strip.open('https://example.org/');
    strip.arrange({ type: 'splitRight' });
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    strip.switch(left.id);
    strip.toStrip(tab.id);
    expect(currentSpace(strip.layoutState).root).toMatchObject({
      kind: 'split',
      first: { tabs: [left.id, tab.id], active: tab.id },
      second: { tabs: [right.id] },
    });
    expect(strip.activeId).toBe(tab.id);
  });
});

describe('a tab in a window of its own, asked for by id', () => {
  const parts = 'cadflow-package://acme/tabs/parts.html';

  it('is the tab keys act on while its window has the focus', async () => {
    const strip = tabs();
    const page = await strip.open('https://cad.onshape.com/');
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    expect(strip.focusedId).toBe(page.id);
    windows.at(-1)!.emit('focus');
    expect(strip.focusedId).toBe(tab.id);
    // The palette, asked for from that window, brings this one forward: the tab in hand stays.
    screenForWindow = true;
    main.emit('focus');
    expect(strip.focusedId).toBe(tab.id);
    screenForWindow = false;
    main.emit('focus');
    expect(strip.focusedId).toBe(page.id);
  });

  it('is not the tab keys act on once the person picks a tab in this window, with a screen open for its window', async () => {
    const strip = tabs();
    const page = await strip.open('https://cad.onshape.com/');
    const other = await strip.open('https://cad.onshape.com/');
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    windows.at(-1)!.emit('focus');
    screenForWindow = true;
    main.emit('focus');
    strip.switch(page.id);
    expect(strip.focusedId).toBe(tab.id);
    mainFocused = true;
    strip.switch(other.id);
    mainFocused = false;
    expect(strip.focusedId).toBe(other.id);
    expect(screenForWindow).toBe(false);
  });

  it('is not the tab keys act on once the person comes back to the main window, even with its palette open', async () => {
    const strip = tabs();
    const page = await strip.open('https://cad.onshape.com/');
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    // The palette opened in the main window, a visit to the package window, then back.
    windows.at(-1)!.emit('focus');
    main.emit('focus');
    expect(strip.focusedId).toBe(page.id);
  });

  it('can be reopened once closed by the person', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    strip.close(tab.id);
    expect(strip.canReopen).toBe(true);
    expect((await strip.reopen()).url).toBe(parts);
  });

  it('cannot be moved or arranged in the layout', async () => {
    const strip = tabs();
    const page = await strip.open('https://cad.onshape.com/');
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    const before = strip.layoutState;
    expect(() => strip.move(tab.id, 0)).toThrow(expect.objectContaining({ code: 'not-available' }));
    expect(() => strip.arrange({ type: 'dock', tab: tab.id, target: currentSpace(before).focus!, edge: 'right' })).toThrow(
      expect.objectContaining({ code: 'not-available' }),
    );
    expect(() => strip.arrange({ type: 'send', tab: tab.id, space: before.current })).toThrow(expect.objectContaining({ code: 'not-available' }));
    expect(strip.layoutState).toBe(before);
    expect(strip.list().map((each) => each.id)).toEqual([page.id, tab.id]);
  });

  it('comes back to the layout to go to a web page', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    strip.navigate(tab.id, 'https://cad.onshape.com/');
    expect(windows.at(-1)!.destroyed).toBe(true);
    expect(strip.list()).toMatchObject([{ id: tab.id, active: true }]);
    expect(strip.list()[0]!.window).toBeUndefined();
  });

  it('moves back the window still open when the one last in front has gone', async () => {
    const strip = tabs();
    const a = await strip.show(parts);
    strip.toWindow(a.id);
    const b = await strip.show('cadflow-package://acme/tabs/report.html');
    strip.toWindow(b.id);
    strip.toStrip(b.id);
    expect(strip.toStrip().id).toBe(a.id);
  });
});

describe('Tabs.load', () => {
  it('opens a tab in the background with the size of the page on screen, which keeps the screen and the keyboard', async () => {
    const strip = tabs();
    const shown = await strip.open('https://example.com/');
    const first = made.at(-1)!;
    first.webContents.focus();
    const { tab, loaded } = await strip.load('https://example.org/', true);
    expect({ active: tab.active, loaded }).toEqual({ active: false, loaded: true });
    expect(strip.list().map(({ id, active }) => ({ id, active }))).toEqual([
      { id: shown.id, active: true },
      { id: tab.id, active: false },
    ]);
    expect(made.at(-1)).toMatchObject({ visible: false, bounds: first.bounds, options: { webPreferences: { focusOnNavigation: false } } });
    expect(first.options.webPreferences.focusOnNavigation).toBe(true);
    expect(first.visible).toBe(true);
    expect(keyboard).toBe(first);
  });

  it('gives the keyboard to a page that began in the background as it goes back, forward or loads again, only where an address would', async () => {
    const strip = tabs();
    const first = await strip.open('https://example.com/');
    const { tab } = await strip.load('https://example.org/', true);
    const view = made.at(-1)!;
    let went = 0;
    const go = () => void went++;
    Object.assign(view.webContents, { reload: go, navigationHistory: { canGoBack: () => true, canGoForward: () => true, goBack: go, goForward: go } });
    const ways = [() => strip.back(tab.id), () => strip.forward(tab.id), () => strip.reload(tab.id)];
    // Out of sight, and in a window behind another, it leaves the keyboard alone.
    mainFocused = true;
    for (const way of ways) way();
    strip.switch(tab.id);
    mainFocused = false;
    keyboard = null;
    for (const way of ways) way();
    expect([went, keyboard]).toEqual([6, null]);
    mainFocused = true;
    for (const way of ways) {
      keyboard = null;
      way();
      expect(keyboard).toBe(view);
    }
    expect(first.id).not.toBe(tab.id);
  });

  it('shows a tab opened in the background when no page is on screen', async () => {
    const strip = tabs();
    await strip.open('https://example.com/');
    // A new space shows no page.
    strip.arrange({ type: 'create' });
    await strip.load('https://example.org/', true);
    expect(made.at(-1)).toMatchObject({ visible: true });
    expect(made.at(-1)!.bounds).not.toBeNull();
  });

  it('answers loaded once a page that sent itself elsewhere while loading loads where it went', async () => {
    let view!: FakeView;
    firstLoad = async (first) => {
      view = first;
      loading = true;
      throw Object.assign(new Error('ERR_ABORTED (-3)'), { errno: -3, code: 'ERR_ABORTED' });
    };
    const strip = tabs();
    let loaded: boolean | undefined;
    const done = strip.load('https://example.com/').then((answer) => (loaded = answer.loaded));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loaded).toBeUndefined();
    view.webContents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'https://example.com/next', true);
    view.webContents.emit('did-finish-load');
    loading = false;
    view.webContents.emit('did-stop-loading');
    await done;
    expect(loaded).toBe(true);
  });

  it('answers not loaded for a page that failed to load', async () => {
    firstLoad = async () => {
      throw Object.assign(new Error('ERR_UNSAFE_PORT (-312)'), { errno: -312, code: 'ERR_UNSAFE_PORT' });
    };
    expect((await tabs().load('https://example.com:6000/')).loaded).toBe(false);
  });
});

describe('Tabs.close', () => {
  it("tells the tab's packages it is closing while it is still open, then closes it", async () => {
    const heard: [number, boolean][] = [];
    const strip = tabs(undefined, (_contents, id) => heard.push([id, strip.list().some((tab) => tab.id === id)]));
    const tab = await strip.open('https://example.com/');
    strip.close(tab.id);
    expect(heard).toEqual([[tab.id, true]]);
    expect(strip.list().some((each) => each.id === tab.id)).toBe(false);
  });
});

describe('Tabs.find', () => {
  const parts = 'cadflow-package://acme/tabs/parts.html';

  it('finds the tab a package page shows in, in the layout or a window, and nothing once it closed', async () => {
    const strip = tabs();
    expect(strip.find(parts)).toBeUndefined();
    const tab = await strip.show(parts);
    made.at(-1)!.url = `${parts}#details`;
    expect(strip.find(parts)).toBe(tab.id);
    strip.toWindow(tab.id);
    expect(strip.find(parts)).toBe(tab.id);
    strip.close(tab.id);
    expect(strip.find(parts)).toBeUndefined();
  });
});

describe('Tabs.show with more than one tab of a package', () => {
  const parts = 'cadflow-package://acme/tabs/parts.html';
  const report = 'cadflow-package://acme/tabs/report.html';

  it('finds the tab at the exact address before one that moved on from it', async () => {
    const strip = tabs();
    const first = await strip.show(parts);
    made.at(-1)!.url = report;
    const second = await strip.open(parts);
    expect((await strip.show(parts)).id).toBe(second.id);
    expect(first.id).not.toBe(second.id);
  });

  it('finds a restored tab whose address has a fragment, rather than open it twice', async () => {
    const strip = tabs();
    strip.restore([{ url: `${parts}#details`, title: 'Parts' }]);
    expect((await strip.show(parts)).url).toBe(`${parts}#details`);
    expect(strip.count).toBe(1);
  });

  it('forgets its window once moved back, even after it moved on to another page of its package', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    strip.saved();
    made.at(-1)!.url = report;
    strip.saved();
    strip.toStrip(tab.id);
    strip.close(tab.id);
    expect((await strip.show(parts)).window).toBeUndefined();
  });

  it('forgets its window once moved back after a restart, even after it moved on', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    const saved = strip.saved();
    const again = tabs();
    again.restore(saved.tabs, saved.layout, saved.places);
    const [restored] = again.list();
    again.toStrip(restored!.id);
    // The tab loads its page only once on screen, then follows a link.
    made.at(-1)!.url = report;
    again.saved();
    await again.close(restored!.id);
    expect((await again.show(parts)).window).toBeUndefined();
  });

  it('takes its window place along when another command of its package shows it', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    strip.saved();
    made.at(-1)!.url = report;
    await strip.show(report);
    strip.saved();
    strip.toStrip(tab.id);
    strip.close(tab.id);
    expect((await strip.show(parts)).window).toBeUndefined();
    expect(strip.saved().places).toEqual([]);
  });

  it('finds a reopened tab that moved on to another page of its package', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    made.at(-1)!.url = report;
    strip.close(tab.id);
    await strip.reopen();
    expect(strip.find(parts)).toBeDefined();
    expect(strip.count).toBe(1);
  });

  it('finds a restored tab that moved on to another page of its package', async () => {
    const strip = tabs();
    await strip.show(parts);
    made.at(-1)!.url = report;
    const again = tabs();
    again.restore(strip.saved().tabs);
    expect((await again.show(parts)).url).toBe(report);
    expect(again.count).toBe(1);
  });
});

describe('Tabs.pageOf and tabOf', () => {
  it("links a tab and its page both ways, the focused one's without an id", async () => {
    const strip = tabs();
    const first = await strip.open('https://example.com/');
    const second = await strip.open('https://example.org/');
    expect(tabOf(strip.pageOf(first.id))).toBe(first.id);
    expect(tabOf(strip.pageOf())).toBe(second.id);
  });

  it('fails as not available when no tab is open, or the tab has no page yet', () => {
    const strip = tabs();
    expect(() => strip.pageOf()).toThrow(expect.objectContaining({ code: 'not-available' }));
    strip.restore([
      { url: 'https://example.com/', title: '' },
      { url: 'https://example.org/', title: '' },
    ]);
    const unshown = strip.list()[1]!.id;
    expect(() => strip.pageOf(unshown)).toThrow(expect.objectContaining({ code: 'not-available', message: expect.stringContaining('switch to it first') }));
    expect(() => strip.pageOf(99)).toThrow(expect.objectContaining({ code: 'tab-not-found' }));
  });

  it('loads the page of a restored tab out of sight when it is asked for', async () => {
    const strip = tabs();
    strip.restore([
      { url: 'https://example.com/', title: '' },
      { url: 'https://example.org/', title: '' },
    ]);
    const [shown, unshown] = strip.list();
    expect(tabOf(await strip.loadedPageOf(unshown!.id))).toBe(unshown!.id);
    expect(made.at(-1)).toMatchObject({ url: 'https://example.org/', visible: false, loads: 1, options: { webPreferences: { focusOnNavigation: false } } });
    await strip.loadedPageOf(unshown!.id);
    expect(made.at(-1)!.loads).toBe(1);
    expect(strip.activeId).toBe(shown!.id);
    await expect(strip.loadedPageOf(99)).rejects.toMatchObject({ code: 'tab-not-found' });
    strip.restore([{ url: 'https://example.com:6000/', title: '' }]);
    firstLoad = async () => {
      throw Object.assign(new Error('ERR_UNSAFE_PORT (-312)'), { errno: -312, code: 'ERR_UNSAFE_PORT' });
    };
    await expect(strip.loadedPageOf(strip.list().at(-1)!.id)).rejects.toMatchObject({ code: 'not-available' });
  });

  it('says that a tab closed while its page loads is gone, on screen or not', async () => {
    const strip = tabs();
    for (const background of [false, true]) {
      let end!: () => void;
      firstLoad = (view) => {
        // As in Electron, closing a page ends its load, and the view has no page any more.
        view.webContents.close = () => {
          end();
          Object.assign(view, { webContents: undefined });
        };
        return new Promise((_resolve, reject) => (end = () => reject(Object.assign(new Error('ERR_FAILED (-2)'), { errno: -2 }))));
      };
      const opening = strip.load('https://example.com/', background).catch((error: unknown) => error);
      await vi.waitFor(() => expect(end).toBeDefined());
      strip.close(strip.list().at(-1)!.id);
      expect(await opening).toMatchObject({ code: 'tab-not-found' });
    }
  });

  it('waits for the load under way of a page a call needs, and loads it again for a call after it failed out of sight', async () => {
    const strip = tabs();
    strip.restore([
      { url: 'https://example.com/', title: '' },
      { url: 'https://example.org/', title: '' },
    ]);
    const { id } = strip.list()[1]!;
    const offline = Object.assign(new Error('ERR_INTERNET_DISCONNECTED (-106)'), { errno: -106, code: 'ERR_INTERNET_DISCONNECTED' });
    const before = made.length;
    let fail!: (error: Error) => void;
    firstLoad = () => new Promise((_resolve, reject) => (fail = reject));
    // Two calls made at once share one load, and hear of its failure.
    const calls = [strip.loadedPageOf(id), strip.loadedPageOf(id)].map((call) => call.catch((error: unknown) => error));
    await vi.waitFor(() => expect(fail).toBeDefined());
    fail(offline);
    for (const call of calls) expect(await call).toMatchObject({ code: 'not-available', message: 'The page of that tab failed to load.' });
    expect(made).toHaveLength(before + 1);
    expect(strip.list()[1]).toMatchObject({ id, url: 'https://example.org/' });
    // The next one loads it again, once more for both.
    let land!: () => void;
    firstLoad = () => new Promise((resolve) => (land = resolve));
    const again = [strip.loadedPageOf(id), strip.loadedPageOf(id)];
    let answered = false;
    void Promise.race(again).then(() => (answered = true));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(answered).toBe(false);
    land();
    const [one, other] = await Promise.all(again);
    expect([one === other, tabOf(one!)]).toEqual([true, id]);
    expect(made).toHaveLength(before + 2);
    // A tab a program opened in the background that failed to load is loaded again too.
    firstLoad = () => Promise.reject(offline);
    const { tab, loaded } = await strip.load('https://example.net/', true);
    expect(loaded).toBe(false);
    expect(tabOf(await strip.loadedPageOf(tab.id))).toBe(tab.id);
  });

  it("gives a page that loads out of sight the size of the window's page area, though nothing is on screen", async () => {
    const strip = tabs();
    strip.restore([
      { url: 'https://example.com/', title: '' },
      { url: 'https://example.org/', title: '' },
    ]);
    const { bounds } = made.at(-1)!;
    // A new space shows no page.
    strip.arrange({ type: 'create' });
    await strip.loadedPageOf(strip.list()[1]!.id);
    expect(made.at(-1)).toMatchObject({ url: 'https://example.org/', visible: false, bounds });
  });

  it("keeps a closed tab's id for its page until the page is gone, so what it says as it closes is still its tab's", async () => {
    const strip = tabs();
    const tab = await strip.open('https://example.com/');
    const page = strip.pageOf(tab.id);
    strip.close(tab.id);
    expect(tabOf(page)).toBe(tab.id);
    views.at(-1)!.webContents.emit('destroyed');
    expect(tabOf(page)).toBeUndefined();
  });

  it("still names a page's tab to the page's own listeners as it goes, so its last events name the tab", async () => {
    let said: number | undefined;
    const strip = tabs((contents) => contents.once('destroyed', () => (said = tabOf(contents.id))));
    const tab = await strip.open('https://example.com/');
    strip.close(tab.id);
    views.at(-1)!.webContents.emit('destroyed');
    expect(said).toBe(tab.id);
  });

  it('names the tab of a page from a window that closed, while it goes after a new window opened', async () => {
    const closed = tabs();
    const tab = await closed.open('https://example.com/');
    const page = closed.pageOf(tab.id);
    await tabs().open('https://example.org/');
    expect(tabOf(page)).toBe(tab.id);
  });
});

describe('Tabs in spaces and panes', () => {
  // Tabs 1 and 2 stacked left of tab 3, with tab 1 in hand, and tab 4 in a space of its own.
  const saved: Layout = {
    spaces: [
      {
        id: 1,
        name: 'Gearbox',
        root: {
          kind: 'split',
          id: 10,
          axis: 'x',
          ratio: 0.65,
          first: { kind: 'pane', id: 11, tabs: [1, 2], active: 1 },
          second: { kind: 'pane', id: 12, tabs: [3], active: 3 },
        },
        focus: 11,
        zoom: null,
      },
      { id: 2, name: 'Fixture', root: { kind: 'pane', id: 20, tabs: [4], active: 4 }, focus: 20, zoom: null },
    ],
    current: 1,
    sidebar: true,
  };
  const four = [1, 2, 3, 4].map((id) => ({ id, url: `https://example.com/${id}`, title: `Tab ${id}` }));
  const restored = () => {
    const strip = tabs();
    strip.restore(four, saved);
    return strip;
  };
  const page = (strip: ReturnType<typeof tabs>, tab: number) => made.find((view) => view.webContents === strip.contentsOf(tab));
  const laidOut = (strip: ReturnType<typeof tabs>) =>
    pageLayout(strip.layoutState, { ...size, top: 0, hidden: shellHidden }).panes.map(({ tab, bounds }) => ({ tab, bounds }));

  it('puts back the saved layout under the saved tab ids, loading only the pages on screen', async () => {
    const before = made.length;
    const strip = restored();
    expect(strip.layoutState).toEqual(saved);
    expect(made.slice(before).map((view) => view.url)).toEqual(['https://example.com/1', 'https://example.com/3']);
    expect(strip.visiblePanes).toEqual(laidOut(strip));
    for (const { tab, bounds } of strip.visiblePanes) expect(page(strip, tab)).toMatchObject({ visible: true, bounds });
    // A page loads as its tab first comes on screen.
    strip.arrange({ type: 'select', space: 2 });
    expect(made.slice(before).map((view) => view.url)).toEqual(['https://example.com/1', 'https://example.com/3', 'https://example.com/4']);
    expect([1, 3, 4].map((tab) => page(strip, tab)!.visible)).toEqual([false, false, true]);
    // A new tab gets an id above the restored ones.
    expect((await strip.open('https://example.com/5')).id).toBe(5);
  });

  it('keeps the saved title of a restored tab whose page has not loaded yet', () => {
    const strip = restored();
    expect(
      strip
        .list()
        .slice(0, 3)
        .map((tab) => tab.title),
    ).toEqual(['Tab 1', 'Tab 2', 'Tab 3']);
    expect(
      strip
        .saved()
        .tabs.slice(0, 3)
        .map((tab) => tab.title),
    ).toEqual(['Tab 1', 'Tab 2', 'Tab 3']);
  });

  it('fits a saved layout to the tabs that came back, losing none', () => {
    const strip = tabs();
    // Tab 2 did not come back, and tab 9 is not in the layout; a tab without an id gets a new one.
    strip.restore([four[0]!, four[2]!, four[3]!, { id: 9, url: 'https://example.com/9', title: '' }, { url: 'https://example.com/new', title: '' }], saved);
    expect(strip.list().map((tab) => tab.id)).toEqual([1, 9, 10, 3, 4]);
    expect(currentSpace(strip.layoutState).root).toMatchObject({ first: { id: 11, tabs: [1, 9, 10], active: 1 } });
  });

  it('starts with one pane when the saved layout is missing, showing the first tab', () => {
    const strip = tabs();
    strip.restore(four);
    expect(strip.layoutState.spaces).toHaveLength(1);
    expect(currentSpace(strip.layoutState).root).toMatchObject({ kind: 'pane', tabs: [1, 2, 3, 4], active: 1 });
    expect(strip.visiblePanes.map(({ tab }) => tab)).toEqual([1]);
  });

  it('keeps each page as its tab moves between panes and spaces, without loading it again', () => {
    const strip = restored();
    const first = page(strip, 1)!;
    const third = page(strip, 3)!;
    strip.arrange({ type: 'dock', tab: 3, target: 11, edge: 'left' });
    strip.arrange({ type: 'send', tab: 1, space: 2 });
    strip.arrange({ type: 'select', space: 2 });
    expect([page(strip, 1), page(strip, 3)]).toEqual([first, third]);
    expect([first.loads, third.loads]).toEqual([1, 1]);
    expect([first.visible, third.visible]).toEqual([true, false]);
  });

  it('gives the keyboard to the page the focused pane comes to show before the page that had it hides', () => {
    mainFocused = true;
    const strip = restored();
    page(strip, 1)!.webContents.focus();
    const from = tookKeyboard.length;
    strip.arrange({ type: 'select', space: 2 });
    // Not to tab 3's page on its way, which Chromium would pick were tab 1's page hidden first.
    expect(tookKeyboard.slice(from)).toEqual([page(strip, 4)]);
    expect(strip.layoutState.current).toBe(2);
    strip.arrange({ type: 'select', space: 1 });
    strip.arrange({ type: 'nextPane' });
    expect(keyboard).toBe(page(strip, 3));
    strip.arrange({ type: 'previousPane' });
    strip.step(1);
    expect(keyboard).toBe(page(strip, 2));
  });

  it('gives the keyboard to the window itself when the space comes to show no page', () => {
    mainFocused = true;
    const strip = restored();
    page(strip, 1)!.webContents.focus();
    strip.arrange({ type: 'create' });
    expect([keyboard, shellKeyboard]).toEqual([null, true]);
  });

  it('leaves the keyboard alone when it was not in a page, or the window is behind another', () => {
    const strip = restored();
    page(strip, 1)!.webContents.focus();
    strip.arrange({ type: 'nextPane' });
    expect(keyboard).toBe(page(strip, 1));
    mainFocused = true;
    keyboard = null;
    shellKeyboard = true;
    strip.arrange({ type: 'nextPane' });
    expect(keyboard).toBeNull();
  });

  it('keeps to the pane closing picks while Chromium passes the keyboard on as a page goes', async () => {
    mainFocused = true;
    size = { width: 1200, height: 800 };
    const strip = tabs();
    const pane = (id: number, tab: number) => ({ kind: 'pane' as const, id, tabs: [tab], active: tab });
    const root = {
      kind: 'split' as const,
      id: 10,
      axis: 'x' as const,
      ratio: 0.5,
      first: pane(11, 1),
      second: { kind: 'split' as const, id: 12, axis: 'x' as const, ratio: 0.5, first: pane(13, 3), second: pane(14, 5) },
    };
    strip.restore(
      [1, 3, 5].map((id) => ({ id, url: `https://example.com/${id}`, title: '' })),
      { spaces: [{ id: 1, name: 'Space 1', root, focus: 13, zoom: null }], current: 1, sidebar: true },
    );
    page(strip, 3)!.webContents.focus();
    strip.close(3);
    // Chromium hands the keyboard to tab 1's page as tab 3's goes; the pane beside tab 3's still takes over.
    expect(strip.activeId).toBe(5);
    expect(keyboard).toBe(page(strip, 5));
  });

  it('makes a pane the focused one when the person clicks in its page, without moving the keyboard', () => {
    mainFocused = true;
    const strip = restored();
    const from = tookKeyboard.length;
    page(strip, 3)!.webContents.focus();
    expect(strip.activeId).toBe(3);
    expect(currentSpace(strip.layoutState).focus).toBe(12);
    expect(tookKeyboard.slice(from)).toEqual([page(strip, 3)]);
    // A page not on screen taking the keyboard moves no pane's focus.
    strip.arrange({ type: 'select', space: 2 });
    page(strip, 1)!.webContents.emit('focus');
    expect(strip.layoutState.current).toBe(2);
  });

  it('gives the keyboard to the focused pane when the window comes forward with the keyboard nowhere', () => {
    vi.useFakeTimers({ toFake: ['setImmediate'] });
    try {
      const strip = restored();
      mainFocused = true;
      shellKeyboard = true;
      main.emit('focus');
      vi.runAllTimers();
      expect(keyboard).toBeNull();
      shellKeyboard = false;
      main.emit('focus');
      vi.runAllTimers();
      expect(keyboard).toBe(page(strip, 1));
      // A space with no tab has no page to take it: the window's own page does.
      strip.arrange({ type: 'create' });
      shellKeyboard = false;
      keyboard = null;
      main.emit('focus');
      vi.runAllTimers();
      expect(shellKeyboard).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('pictures the page any pane shows, and refuses one its pane hides', async () => {
    const strip = restored();
    expect((await strip.captureImage(3)).isEmpty()).toBe(false);
    await expect(strip.captureImage(2)).rejects.toMatchObject({ code: 'not-on-screen' });
    strip.arrange({ type: 'select', space: 2 });
    await expect(strip.captureImage(3)).rejects.toMatchObject({ code: 'not-on-screen' });
  });

  it('lays the pages out again as the window resizes and the bars hide, hiding a pane with no room', () => {
    const strip = restored();
    size = { width: 1200, height: 900 };
    main.emit('resize');
    expect(strip.visiblePanes).toEqual(laidOut(strip));
    shellHidden = true;
    strip.layout();
    expect(strip.visiblePanes).toEqual(laidOut(strip));
    expect(page(strip, 1)!.bounds).toEqual(strip.visiblePanes[0]!.bounds);
    // Too narrow for both: only the focused pane shows.
    size = { width: 300, height: 600 };
    main.emit('resize');
    expect(strip.visiblePanes.map(({ tab }) => tab)).toEqual([1]);
    expect(page(strip, 3)!.visible).toBe(false);
  });

  it('refuses an action that names nothing, or cannot be taken, and changes nothing', () => {
    const strip = restored();
    const before = strip.layoutState;
    expect(() => strip.arrange({ type: 'send', tab: 99, space: 2 })).toThrow(expect.objectContaining({ code: 'tab-not-found' }));
    expect(() => strip.arrange({ type: 'select', space: 99 })).toThrow(expect.objectContaining({ code: 'space-not-found' }));
    expect(() => strip.arrange({ type: 'resize', split: 10, ratio: 2 })).toThrow(expect.objectContaining({ code: 'invalid-args' }));
    expect(() => strip.arrange({ type: 'zoomed' } as never)).toThrow(expect.objectContaining({ code: 'invalid-args' }));
    expect(strip.layoutState).toBe(before);
  });

  it('opens a page’s new window beside it in its pane, on screen unless asked for in the background', () => {
    const strip = restored();
    const opener = page(strip, 3)!;
    const open = (disposition: string) => {
      const answer = opener.opens!({ url: 'https://example.com/opened', disposition }) as { createWindow: (options: object) => unknown };
      answer.createWindow({ webPreferences: {} });
      return tabOf(made.at(-1)!.webContents.id)!;
    };
    const behind = open('background-tab');
    expect(currentSpace(strip.layoutState).root).toMatchObject({ second: { tabs: [3, behind], active: 3 } });
    expect(strip.activeId).toBe(1);
    const shown = open('foreground-tab');
    expect(currentSpace(strip.layoutState).root).toMatchObject({ second: { tabs: [3, shown, behind], active: shown } });
    expect(strip.activeId).toBe(shown);
  });

  it('reopens a closed tab at its place in its pane while the pane stands, else in the focused pane', async () => {
    const strip = restored();
    strip.close(1);
    const back = await strip.reopen();
    expect(currentSpace(strip.layoutState).root).toMatchObject({ first: { id: 11, tabs: [back.id, 2] } });
    strip.close(3);
    const again = await strip.reopen();
    expect(currentSpace(strip.layoutState).root).toMatchObject({ kind: 'pane', tabs: [back.id, 2, again.id] });
  });

  it('saves the layout with the tab ids, and the focused tab’s place for an older cadflow', () => {
    const strip = restored();
    strip.switch(3);
    expect(strip.saved()).toMatchObject({ layout: strip.layoutState, active: 2 });
  });
});
