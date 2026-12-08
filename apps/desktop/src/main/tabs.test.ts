import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { describe, expect, it, vi } from 'vitest';

// A page that draws its first frame only after `blank` pictures, as a page just opened does.
let blank = 0;
const image = (empty: boolean) => ({ isEmpty: () => empty, getSize: () => ({ width: 10, height: 10 }), toPNG: () => Buffer.from('') });
class FakeView {
  visible = true;
  webContents = Object.assign(new EventEmitter(), {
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
const { Tabs } = await import('./tabs.ts');

let minimised = false;
function tabs() {
  const window = Object.assign(new EventEmitter(), {
    contentView: { addChildView: () => {}, removeChildView: () => {} },
    getContentBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    isMinimized: () => minimised,
  }) as unknown as BrowserWindow;
  return new Tabs(window, { preload: '', top: () => 0, onChange: () => {}, onPageClosed: () => {}, onContents: () => {}, onPage: () => {}, closing: async () => ({}) });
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
