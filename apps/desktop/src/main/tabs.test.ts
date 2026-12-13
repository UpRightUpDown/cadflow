import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { describe, expect, it, vi } from 'vitest';

// A page that draws its first frame only after `blank` pictures, as a page just opened does.
let blank = 0;
let nextPage = 1;
const image = (empty: boolean) => ({ isEmpty: () => empty, getSize: () => ({ width: 10, height: 10 }), toPNG: () => Buffer.from('') });
const views: FakeView[] = [];
class FakeView {
  visible = true;
  constructor() {
    views.push(this);
  }
  webContents = Object.assign(new EventEmitter(), {
    id: nextPage++,
    loadURL: async () => {},
    setWindowOpenHandler: () => {},
    isDestroyed: () => false,
    getURL: () => 'https://example.com/',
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
function tabs(onPage: (contents: Electron.WebContents) => void = () => {}) {
  const window = Object.assign(new EventEmitter(), {
    contentView: { addChildView: () => {}, removeChildView: () => {} },
    getContentBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    isMinimized: () => minimised,
  }) as unknown as BrowserWindow;
  return new Tabs(window, { preload: '', top: () => 0, onChange: () => {}, onPageClosed: () => {}, onContents: () => {}, onPage, closing: async () => ({}) });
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
