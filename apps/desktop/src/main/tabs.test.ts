import { EventEmitter } from 'node:events';
import type { BrowserWindow } from 'electron';
import { describe, expect, it, vi } from 'vitest';

// A page that draws its first frame only after `blank` pictures, as a page just opened does.
let blank = 0;
const image = (empty: boolean) => ({ isEmpty: () => empty, getSize: () => ({ width: 10, height: 10 }), toPNG: () => Buffer.from('') });
const made: FakeView[] = [];
class FakeView {
  visible = true;
  url = '';
  constructor(readonly options: { webPreferences: Record<string, unknown> }) {
    made.push(this);
  }
  webContents = Object.assign(new EventEmitter(), {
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
const { Tabs } = await import('./tabs.ts');

let minimised = false;
function tabs() {
  const window = Object.assign(new EventEmitter(), {
    contentView: { addChildView: () => {}, removeChildView: () => {} },
    getContentBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    isMinimized: () => minimised,
  }) as unknown as BrowserWindow;
  return new Tabs(window, { preload: 'page.cjs', packagePreload: 'package-tab.cjs', top: () => 0, onChange: () => {}, onPageClosed: () => {}, onContents: () => {}, onPage: () => {}, closing: async () => ({}) });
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
