import { describe, expect, it } from 'vitest';
import { offScreenBounds, readSession } from './session-state.ts';

const screens = [{ x: 0, y: 0, width: 1920, height: 1040 }];

describe('readSession', () => {
  it('gives back the tabs and the window as they were saved', () => {
    const saved = {
      window: { bounds: { x: 100, y: 80, width: 1200, height: 800 }, maximized: false },
      tabs: [{ url: 'https://example.com/', title: 'Example Domain' }],
      active: 0,
      places: [],
    };
    expect(readSession(JSON.stringify(saved), screens)).toEqual(saved);
  });

  it('drops a window that would open off every screen, and keeps the tabs', () => {
    const saved = { window: { bounds: { x: 4000, y: 80, width: 1200, height: 800 }, maximized: false }, tabs: [], active: 0 };
    expect(readSession(JSON.stringify(saved), screens)).toEqual({ tabs: [], active: 0, places: [] });
  });

  it('drops tabs that are not web pages', () => {
    const saved = { tabs: [{ url: 'file:///C:/x', title: '' }, { url: 'https://a.example/', title: 'A' }], active: 1 };
    expect(readSession(JSON.stringify(saved), screens)?.tabs).toEqual([{ url: 'https://a.example/', title: 'A' }]);
  });

  it("keeps a package's own tab, which closes at start if its package no longer runs", () => {
    const saved = { tabs: [{ url: 'cadflow-package://acme/tabs/parts.html', title: 'Parts' }], active: 0 };
    expect(readSession(JSON.stringify(saved), screens)?.tabs).toEqual(saved.tabs);
  });

  it("keeps a package's tab in a window of its own, and forgets where a window off every screen stood", () => {
    const parts = 'cadflow-package://acme/tabs/parts.html';
    const saved = {
      tabs: [{ url: parts, title: 'Parts', window: true, shown: 'cadflow-package://acme/tabs/start.html' }],
      active: 0,
      places: [
        { page: parts, bounds: { x: 1300, y: 80, width: 500, height: 600 } },
        { page: 'cadflow-package://acme/tabs/report.html', bounds: { x: 5000, y: 80, width: 500, height: 600 } },
      ],
    };
    expect(readSession(JSON.stringify(saved), screens)).toEqual({ ...saved, places: [saved.places[0], { page: 'cadflow-package://acme/tabs/report.html' }] });
  });

  it('keeps the same tab on screen when one before it is dropped', () => {
    const tabs = [{ url: 'about:blank', title: '' }, { url: 'https://a.example/', title: 'A' }, { url: 'https://b.example/', title: 'B' }];
    expect(readSession(JSON.stringify({ tabs, active: 1 }), screens)?.active).toBe(0);
  });

  it('starts fresh from a missing or damaged file', () => {
    expect(readSession(null, screens)).toBeNull();
    expect(readSession('{"tabs": [', screens)).toBeNull();
    expect(readSession('{"tabs": 5}', screens)).toBeNull();
  });
});

describe('offScreenBounds', () => {
  it('places a window clear of every screen, even one left of the main screen', () => {
    const two = [{ x: 0, y: 0, width: 1920, height: 1040 }, { x: -2560, y: -200, width: 2560, height: 1400 }];
    const bounds = offScreenBounds({ width: 1280, height: 800 }, two);
    expect(bounds).toMatchObject({ width: 1280, height: 800 });
    for (const s of two) expect(bounds.x + bounds.width <= s.x || bounds.x >= s.x + s.width).toBe(true);
  });
});
