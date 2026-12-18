import { describe, expect, it } from 'vitest';
import { layout, type LayoutNode } from '@cadflow/contracts/layout';
import { pageLayout } from './layout.ts';

const pane = (id: number): LayoutNode => ({ kind: 'pane', id, tabs: [id, id + 10], active: id });
const root: LayoutNode = {
  kind: 'split',
  id: 4,
  axis: 'x',
  ratio: 0.6,
  first: pane(1),
  second: { kind: 'split', id: 5, axis: 'y', ratio: 0.5, first: pane(2), second: pane(3) },
};
const space = { id: 1, name: 'Drive train', root, focus: 3 };
const area = { width: 1439, height: 801, top: 80, hidden: false };
const arrange = (zoom: number | null) => pageLayout(layout.parse({ spaces: [{ ...space, zoom }], current: 1, sidebar: true }), area);

describe('native pages and shell hit targets', () => {
  it('fills the window around the sidebar, approval and resize handles without covering them', () => {
    const { left, panes, seams } = arrange(null);
    expect(left).toBeGreaterThan(0);
    expect(panes.map((p) => p.tab)).toEqual([1, 2, 3]);
    const [cad, upper, lower] = panes.map((p) => p.bounds);
    const [column, row] = seams.map((s) => s.bounds);
    expect(cad).toMatchObject({ x: left, y: area.top, height: 721 });
    expect(cad!.x + cad!.width).toBe(column!.x);
    expect(column!.x + column!.width).toBe(upper!.x);
    expect(upper!.x + upper!.width).toBe(area.width);
    expect(upper!.y + upper!.height).toBe(row!.y);
    expect(row!.y + row!.height).toBe(lower!.y);
    expect(lower!.y + lower!.height).toBe(area.height);
    expect(lower!.x).toBe(upper!.x);
  });

  it('frames one pane or its parent, then restores exactly the original arrangement', () => {
    const initial = arrange(null);
    expect(arrange(3).panes).toEqual([{ id: 3, tab: 3, bounds: { x: 0, y: 80, width: 1439, height: 721 } }]);
    expect(arrange(5).panes.map((p) => p.tab)).toEqual([2, 3]);
    expect(arrange(null)).toEqual(initial);
  });

  it('keeps the focused page usable when a narrow window cannot fit the nested split', () => {
    let tree: LayoutNode = pane(1);
    for (let i = 2; i <= 12; i++) {
      tree = { kind: 'split', id: i + 20, axis: 'x', ratio: 0.9, first: pane(i), second: tree };
    }
    const state = { spaces: [{ ...space, focus: 1, root: tree, zoom: null }], current: 1, sidebar: true };
    const small = pageLayout(state, { ...area, width: 640 });
    expect(small.panes.find((p) => p.tab === 1)!.bounds.width).toBeGreaterThanOrEqual(100);
    expect(small.panes.every((p) => p.bounds.x >= small.left && p.bounds.width > 0)).toBe(true);
    expect(pageLayout(state, { ...area, width: 2400 }).panes).toHaveLength(12);
  });

  it('keeps the model beside the focused reference when the references cannot all fit', () => {
    const column: LayoutNode = { kind: 'split', id: 7, axis: 'y', ratio: 0.5, first: pane(6), second: pane(8) };
    const crowded = { ...root, second: { ...root.second, first: column } };
    const state = layout.parse({ spaces: [{ ...space, root: crowded, focus: 8, zoom: null }], current: 1, sidebar: true });
    const small = pageLayout(state, { ...area, width: 640, height: 380 });
    expect(small.panes.map((p) => p.id)).toEqual([1, 8, 3]);
    expect(pageLayout(state, area).panes.map((p) => p.id)).toEqual([1, 6, 8, 3]);
  });
});
