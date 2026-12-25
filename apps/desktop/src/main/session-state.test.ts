import { describe, expect, it } from 'vitest';
import { startLayout } from './arrange.ts';
import { offScreenBounds, reachable, readSession } from './session-state.ts';

const screens = [{ x: 0, y: 0, width: 1920, height: 1040 }];

describe('reachable', () => {
  it('drops the places on a screen that has gone, and keeps the rest', () => {
    const near = { x: 100, y: 100, width: 800, height: 600 };
    const far = { ...near, x: 2100 };
    const saved = {
      window: { bounds: far, maximized: true },
      places: [
        { page: 'a', bounds: near },
        { page: 'b', bounds: far },
      ],
    };
    const docked = [...screens, { x: 1920, y: 0, width: 1920, height: 1040 }];
    expect(reachable(saved, docked)).toEqual(saved);
    expect(reachable(saved, screens)).toEqual({ places: [{ page: 'a', bounds: near }, { page: 'b' }] });
  });
});

describe('readSession', () => {
  it('gives back the tabs, the layout and the window as they were saved', () => {
    const window = { bounds: { x: 100, y: 80, width: 1200, height: 800 }, maximized: false };
    const tabs = [
      { id: 3, url: 'https://example.com/', title: 'Example Domain' },
      { id: 7, url: 'https://example.org/', title: 'Example' },
    ];
    const layout = {
      spaces: [
        { id: 1, name: 'Gearbox', root: { kind: 'pane', id: 2, tabs: [3], active: 3 }, focus: 2, zoom: null },
        { id: 4, name: 'Fixture', root: { kind: 'pane', id: 5, tabs: [7], active: 7 }, focus: 5, zoom: null },
      ],
      current: 4,
      sidebar: false,
    };
    expect(readSession(JSON.stringify({ window, tabs, active: 1, layout, places: [] }), screens)).toEqual({ window, tabs, layout, places: [] });
  });

  it('drops a window that would open off every screen, and keeps the tabs', () => {
    const saved = { window: { bounds: { x: 4000, y: 80, width: 1200, height: 800 }, maximized: false }, tabs: [], active: 0 };
    expect(readSession(JSON.stringify(saved), screens)).toEqual({ tabs: [], layout: startLayout(), places: [] });
  });

  it('drops tabs that are not web pages', () => {
    const saved = {
      tabs: [
        { url: 'file:///C:/x', title: '' },
        { url: 'https://a.example/', title: 'A' },
      ],
      active: 1,
    };
    expect(readSession(JSON.stringify(saved), screens)?.tabs).toEqual([{ id: 2, url: 'https://a.example/', title: 'A' }]);
  });

  it("keeps a package's own tab, which closes at start if its package no longer runs", () => {
    const saved = { tabs: [{ url: 'cadflow-package://acme/tabs/parts.html', title: 'Parts' }], active: 0 };
    expect(readSession(JSON.stringify(saved), screens)?.tabs).toEqual([{ id: 1, ...saved.tabs[0] }]);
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
    expect(readSession(JSON.stringify(saved), screens)).toEqual({
      tabs: [{ id: 1, ...saved.tabs[0] }],
      layout: startLayout(),
      places: [saved.places[0], { page: 'cadflow-package://acme/tabs/report.html' }],
    });
  });

  it('puts the tabs of a session from before spaces in one pane, showing the same tab when one before it is dropped', () => {
    const tabs = [
      { url: 'about:blank', title: '' },
      { url: 'https://a.example/', title: 'A' },
      { url: 'https://b.example/', title: 'B' },
    ];
    expect(readSession(JSON.stringify({ tabs, active: 1 }), screens)?.layout).toEqual(startLayout([2, 3], 2));
  });

  it('shows the tab that takes the place of a dropped tab that was on screen, as when it closes', () => {
    const tabs = [
      { url: 'https://a.example/', title: 'A' },
      { url: 'about:blank', title: '' },
      { url: 'https://b.example/', title: 'B' },
    ];
    expect(readSession(JSON.stringify({ tabs, active: 1 }), screens)?.layout).toEqual(startLayout([1, 3], 3));
  });

  it('puts the tabs in one pane when the layout is damaged, or cannot name them because ids are missing or repeated', () => {
    const layout = {
      spaces: [{ id: 1, name: 'Gearbox', root: { kind: 'pane', id: 2, tabs: [5, 6], active: 6 }, focus: 2, zoom: null }],
      current: 1,
      sidebar: true,
    };
    const tabs = [
      { id: 5, url: 'https://a.example/', title: 'A' },
      { id: 6, url: 'https://b.example/', title: 'B' },
    ];
    const read = (saved: object) => readSession(JSON.stringify({ active: 1, ...saved }), screens);
    expect(read({ tabs, layout })?.layout).toEqual(layout);
    expect(read({ tabs, layout: { ...layout, spaces: [] } })).toMatchObject({ tabs, layout: startLayout([5, 6], 6) });
    expect(read({ tabs: [{ ...tabs[0], id: 6 }, tabs[1]], layout })).toMatchObject({ tabs: [{ id: 1 }, { id: 2 }], layout: startLayout([1, 2], 2) });
    expect(read({ tabs: [tabs[0], { ...tabs[1], id: undefined }], layout })).toMatchObject({ tabs: [{ id: 1 }, { id: 2 }], layout: startLayout([1, 2], 2) });
  });

  it('starts fresh from a missing or damaged file', () => {
    expect(readSession(null, screens)).toBeNull();
    expect(readSession('{"tabs": [', screens)).toBeNull();
    expect(readSession('{"tabs": 5}', screens)).toBeNull();
    expect(readSession('{"tabs": [{"id": 0, "url": "https://a.example/", "title": ""}]}', screens)).toBeNull();
  });
});

describe('offScreenBounds', () => {
  it('places a window clear of every screen, even one left of the main screen', () => {
    const two = [
      { x: 0, y: 0, width: 1920, height: 1040 },
      { x: -2560, y: -200, width: 2560, height: 1400 },
    ];
    const bounds = offScreenBounds({ width: 1280, height: 800 }, two);
    expect(bounds).toMatchObject({ width: 1280, height: 800 });
    for (const s of two) expect(bounds.x + bounds.width <= s.x || bounds.x >= s.x + s.width).toBe(true);
  });
});
