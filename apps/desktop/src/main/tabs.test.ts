import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { describe, expect, it, vi } from 'vitest';

// A page that draws its first frame only after `blank` pictures, as a page just opened does.
let blank = 0;
let nextPage = 1;
const image = (empty: boolean) => ({ isEmpty: () => empty, getSize: () => ({ width: 10, height: 10 }), toPNG: () => Buffer.from('') });
const made: FakeView[] = [];
const views = made;
class FakeView {
  visible = true;
  url = '';
  constructor(readonly options: { webPreferences: Record<string, unknown> }) {
    made.push(this);
  }
  webContents = Object.assign(new EventEmitter(), {
    id: nextPage++,
    loadURL: async (url: string) => void (this.url = url),
    setWindowOpenHandler: () => {},
    isDestroyed: () => false,
    getURL: () => this.url,
    getTitle: () => '',
    isLoading: () => false,
    navigationHistory: { canGoBack: () => false, canGoForward: () => false },
    focus: () => {},
    close: () => {},
    capturePage: async () => image(blank-- > 0),
  });
  setVisible(visible: boolean) {
    this.visible = visible;
  }
  setBounds() {}
}
vi.mock('electron', () => ({ WebContentsView: FakeView }));
const { Tabs, tabOf } = await import('./tabs.ts');

let minimised = false;
// The windows of their own that package tabs moved to, with the place each was asked for.
const windows: (EventEmitter & { bounds?: object | string; views: unknown[]; destroyed: boolean; destroy: () => void })[] = [];
function packageWindow(bounds?: object) {
  const window = Object.assign(new EventEmitter(), {
    bounds: bounds as object | string | undefined,
    views: [] as unknown[],
    destroyed: false,
    contentView: { addChildView: (view: unknown) => window.views.push(view), removeChildView: (view: unknown) => window.views.splice(window.views.indexOf(view), 1) },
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
let main: EventEmitter;
function tabs(onPage: (contents: Electron.WebContents) => void = () => {}) {
  const window = Object.assign(new EventEmitter(), {
    contentView: { addChildView: () => {}, removeChildView: () => {} },
    getContentBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    isMinimized: () => minimised,
    isFocused: () => mainFocused,
  }) as unknown as BrowserWindow;
  main = window as unknown as EventEmitter;
  return new Tabs(window, { preload: 'page.cjs', packagePreload: 'package-tab.cjs', top: () => 0, onChange: () => {}, onPageClosed: () => {}, onContents: () => {}, onPage, closing: async () => ({}), newWindow: packageWindow, raise: () => {}, inStrip: () => (screenForWindow = false), screenForWindow: () => screenForWindow });
}

describe('Tabs.captureImage', () => {
  it('waits for a page just opened to draw its first frame', async () => {
    const strip = tabs();
    await strip.open('https://example.com/');
    blank = 2;
    expect((await strip.captureImage()).isEmpty()).toBe(false);
  });

  it('fails as not on screen when another tab comes on screen while it waits, rather than picture a hidden page', async () => {
    const strip = tabs();
    const first = await strip.open('https://example.com/');
    const second = await strip.open('https://example.org/', { background: true });
    blank = 1;
    const picture = strip.captureImage(first.id);
    strip.switch(second.id);
    await expect(picture).rejects.toMatchObject({ code: 'not-on-screen', message: expect.stringContaining('switch to it first') });
  });

  it('fails as minimised when the window is minimised while it waits', async () => {
    const strip = tabs();
    await strip.open('https://example.com/');
    blank = 1;
    const picture = strip.captureImage();
    minimised = true;
    await expect(picture).rejects.toMatchObject({ code: 'not-on-screen', message: expect.stringContaining('minimised') });
    minimised = false;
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

  it('leaves the strip for a window of its own and comes back, keeping its page', async () => {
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
    await strip.close(strip.list()[0]!.id);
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
    await strip.close(tab.id);
    const open = await strip.show(report);
    strip.toWindow(open.id);
    strip.takeOver(new Map([[parts, start]]));
    expect(windows.at(-1)!.bounds).toBe('middle');
    await strip.show(parts);
    expect(windows.at(-1)!.bounds).toEqual(start);
  });

  it('keeps a page moved back to the strip in the strip when a person takes over an unseen run', async () => {
    const strip = tabs();
    strip.restore([{ url: 'https://cad.onshape.com/', title: '' }, { url: parts, title: '', window: true }], 0, [{ page: parts, bounds: { x: 100, y: 100, width: 600, height: 500 } }]);
    strip.toStrip();
    strip.takeOver(new Map([[parts, { x: 100, y: 100, width: 600, height: 500 }]]));
    const id = strip.find(parts)!;
    await strip.close(id);
    expect((await strip.show(parts)).window).toBeUndefined();
  });

  it('keeps where its window stood when closed as a tab', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    await strip.close(tab.id);
    expect(strip.saved().places).toEqual([{ page: parts, bounds: { x: 5, y: 5, width: 400, height: 300 } }]);
  });

  it('opens in the strip again once moved back', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    strip.toStrip(tab.id);
    await strip.close(tab.id);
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
      { url: 'https://cad.onshape.com/', title: '' },
      { url: parts, title: '', window: true, shown: parts },
    ]);
    expect(saved.places).toEqual([{ page: parts, bounds: { x: 5, y: 5, width: 400, height: 300 } }]);
    const again = tabs();
    again.restore(saved.tabs, saved.active, saved.places);
    expect(again.count).toBe(1);
    expect(windows.at(-1)!.bounds).toEqual({ x: 5, y: 5, width: 400, height: 300 });
  });

  it('opens a page in a window of its own when its window stood on a screen that has gone', async () => {
    const strip = tabs();
    strip.restore([{ url: 'https://cad.onshape.com/', title: '' }], 0, [{ page: parts }]);
    const tab = await strip.show(parts);
    expect(strip.list().find((each) => each.id === tab.id)?.window).toBe(true);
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

  it('is not the tab keys act on once the person picks a tab in the strip, with a screen open for its window', async () => {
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
    await strip.close(tab.id);
    expect(strip.canReopen).toBe(true);
    expect((await strip.reopen()).url).toBe(parts);
  });

  it('cannot be moved in the strip', async () => {
    const strip = tabs();
    await strip.open('https://cad.onshape.com/');
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    expect(() => strip.move(tab.id, 0)).toThrow(expect.objectContaining({ code: 'not-available' }));
    expect(strip.list().map((each) => each.id)).toHaveLength(2);
  });

  it('comes back to the strip to go to a web page', async () => {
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

describe('Tabs.find', () => {
  const parts = 'cadflow-package://acme/tabs/parts.html';

  it('finds the tab a package page shows in, in the strip or a window, and nothing once it closed', async () => {
    const strip = tabs();
    expect(strip.find(parts)).toBeUndefined();
    const tab = await strip.show(parts);
    made.at(-1)!.url = `${parts}#details`;
    expect(strip.find(parts)).toBe(tab.id);
    strip.toWindow(tab.id);
    expect(strip.find(parts)).toBe(tab.id);
    await strip.close(tab.id);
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
    strip.restore([{ url: `${parts}#details`, title: 'Parts' }], 0);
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
    await strip.close(tab.id);
    expect((await strip.show(parts)).window).toBeUndefined();
  });

  it('forgets its window once moved back after a restart, even after it moved on', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    strip.toWindow(tab.id);
    const saved = strip.saved();
    const again = tabs();
    again.restore(saved.tabs, saved.active, saved.places);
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
    await strip.close(tab.id);
    expect((await strip.show(parts)).window).toBeUndefined();
    expect(strip.saved().places).toEqual([]);
  });

  it('finds a reopened tab that moved on to another page of its package', async () => {
    const strip = tabs();
    const tab = await strip.show(parts);
    made.at(-1)!.url = report;
    await strip.close(tab.id);
    await strip.reopen();
    expect(strip.find(parts)).toBeDefined();
    expect(strip.count).toBe(1);
  });

  it('finds a restored tab that moved on to another page of its package', async () => {
    const strip = tabs();
    await strip.show(parts);
    made.at(-1)!.url = report;
    const again = tabs();
    again.restore(strip.saved().tabs, 0);
    expect((await again.show(parts)).url).toBe(report);
    expect(again.count).toBe(1);
  });
});

describe('Tabs.pageOf and tabOf', () => {
  it("links a tab and its page both ways, the one on screen's without an id", async () => {
    const strip = tabs();
    const first = await strip.open('https://example.com/');
    const second = await strip.open('https://example.org/');
    expect(tabOf(strip.pageOf(first.id))).toBe(first.id);
    expect(tabOf(strip.pageOf())).toBe(second.id);
  });

  it('fails as not available when no tab is open, or the tab has no page yet', () => {
    const strip = tabs();
    expect(() => strip.pageOf()).toThrow(expect.objectContaining({ code: 'not-available' }));
    strip.restore([{ url: 'https://example.com/', title: '' }, { url: 'https://example.org/', title: '' }], 0);
    const unshown = strip.list()[1]!.id;
    expect(() => strip.pageOf(unshown)).toThrow(expect.objectContaining({ code: 'not-available', message: expect.stringContaining('switch to it first') }));
    expect(() => strip.pageOf(99)).toThrow(expect.objectContaining({ code: 'tab-not-found' }));
  });

  it('keeps a closed tab\'s id for its page until the page is gone, so what it says as it closes is still its tab\'s', async () => {
    const strip = tabs();
    const tab = await strip.open('https://example.com/');
    const page = strip.pageOf(tab.id);
    await strip.close(tab.id);
    expect(tabOf(page)).toBe(tab.id);
    views.at(-1)!.webContents.emit('destroyed');
    expect(tabOf(page)).toBeUndefined();
  });

  it("still names a page's tab to the page's own listeners as it goes, so its last events name the tab", async () => {
    let said: number | undefined;
    const strip = tabs((contents) => contents.once('destroyed', () => (said = tabOf(contents.id))));
    const tab = await strip.open('https://example.com/');
    await strip.close(tab.id);
    views.at(-1)!.webContents.emit('destroyed');
    expect(said).toBe(tab.id);
  });

  it("names the tab of a page from a window that closed, while it goes after a new window opened", async () => {
    const closed = tabs();
    const tab = await closed.open('https://example.com/');
    const page = closed.pageOf(tab.id);
    await tabs().open('https://example.org/');
    expect(tabOf(page)).toBe(tab.id);
  });
});
