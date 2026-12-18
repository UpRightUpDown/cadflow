import { describe, expect, it } from 'vitest';
import { layout, type LayoutNode, type Pane } from '@cadflow/contracts/layout';
import { pageLayout } from '@cadflow/ui/layout';
import { depthOf, dropOnPages, moveIndex, paneBoxes, placeNames, seamRatio } from './panes.ts';

const pane = (id: number, tabs = [id * 10]): Pane => ({ kind: 'pane', id, tabs, active: tabs[0]! });
const split = (id: number, axis: 'x' | 'y', first: LayoutNode, second: LayoutNode, ratio = 0.5): LayoutNode => ({
  kind: 'split',
  id,
  axis,
  ratio,
  first,
  second,
});

// A model on the left, and a drawing above a reference page on the right.
const left = pane(1, [10, 11]);
const upper = pane(2);
const lower = pane(3);
const root = split(5, 'x', left, split(4, 'y', upper, lower));
const area = { width: 1200, height: 840, top: 40, hidden: false };
const arranged = (node: LayoutNode = root, zoom: number | null = null) => {
  const state = layout.parse({ spaces: [{ id: 1, name: 'Gearbox', root: node, focus: 1, zoom }], current: 1, sidebar: true });
  return { root: zoom === null ? node : null, ...pageLayout(state, area) };
};

const named = (node: LayoutNode) => [...placeNames(paneBoxes(node, { x: 0, y: 0, width: 300, height: 200 }, 2)).values()];

describe('placeNames', () => {
  it('names a pane by where it sits, leaving out the side it spans', () => {
    expect(named(root)).toEqual(['Left', 'Top right', 'Bottom right']);
    expect(named(split(7, 'y', pane(1), split(8, 'y', pane(2), pane(3)), 0.33))).toEqual(['Top', 'Middle', 'Bottom']);
    // However far the divider moves, two panes stay left and right.
    expect(named(split(7, 'x', pane(1), pane(2), 0.15))).toEqual(['Left', 'Right']);
    expect(named(split(7, 'x', pane(1), pane(2), 0.85))).toEqual(['Left', 'Right']);
    // A pane however close to an edge, short of touching it, is not on that side.
    expect(named(split(7, 'x', split(8, 'x', split(9, 'x', pane(1), pane(2), 0.1), pane(3), 0.1), pane(4), 0.1))).toEqual([
      'Left',
      'Middle 1',
      'Middle 2',
      'Right',
    ]);
  });

  it('numbers panes that share a place, in the order the next-pane keys visit them', () => {
    const columns = split(9, 'x', split(7, 'x', pane(1), pane(2)), split(8, 'x', pane(3), pane(4)));
    expect(named(columns)).toEqual(['Left', 'Middle 1', 'Middle 2', 'Right']);
  });
});

describe('dropOnPages', () => {
  const { panes, seams } = arranged();
  const box = (id: number) => panes.find((p) => p.id === id)!.bounds;
  const drop = (x: number, y: number, from: Pane | undefined = pane(9)) => dropOnPages({ x, y }, from, { root, panes, seams });

  it('splits the pane under the pointer on its nearest edge, and stacks in its middle', () => {
    const { x, y, width, height } = box(2);
    expect(drop(x + width - 40, y + height / 2)).toEqual({ target: 2, edge: 'right', preview: { x: x + width / 2, y, width: width / 2, height } });
    expect(drop(x + width / 2, y + height - 30)).toEqual({ target: 2, edge: 'bottom', preview: { x, y: y + height / 2, width, height: height / 2 } });
    expect(drop(x + width / 2, y + height / 2)).toEqual({ target: 2, edge: 'center', preview: box(2) });
  });

  it('docks against the whole space along its outer edge', () => {
    const all = { x: box(1).x, y: box(1).y, width: area.width - box(1).x, height: area.height - area.top };
    expect(drop(area.width - 6, all.y + 200)).toEqual({ target: 5, edge: 'right', preview: { ...all, x: all.x + all.width / 2, width: all.width / 2 } });
    expect(drop(all.x + 300, area.height - 4)).toEqual({ target: 5, edge: 'bottom', preview: { ...all, y: all.y + all.height / 2, height: all.height / 2 } });
  });

  it('puts the tab between both sides of a divider, the whole length of the divider', () => {
    const column = seams.find((s) => s.id === 5)!.bounds;
    const right = { x: column.x + column.width, y: column.y, width: area.width - column.x - column.width, height: column.height };
    expect(drop(column.x + 3, 300)).toEqual({ target: 4, edge: 'left', preview: { ...right, width: right.width / 2 } });
    expect(drop(column.x - 6, 300)).toEqual(drop(column.x + 12, 300));
  });

  it('lands nowhere when nothing would change, or off the pages', () => {
    const { x, y, width, height } = box(2);
    expect(drop(x + width / 2, y + height / 2, upper)).toBeNull();
    expect(drop(x + width - 40, y + height / 2, upper)).toBeNull();
    expect(drop(box(1).x + 40, box(1).y + 300, left)).toMatchObject({ target: 1, edge: 'left' });
    expect(drop(box(1).x + 200, box(1).y + 300, left)).toBeNull();
    expect(drop(100, 300)).toBeNull();
    expect(drop(x + width / 2, 20)).toBeNull();
  });

  it('docks only within the panes a zoom shows', () => {
    const zoomed = arranged(root, 4);
    const shown = { root: split(4, 'y', upper, lower), panes: zoomed.panes, seams: zoomed.seams };
    const top = zoomed.panes[0]!.bounds;
    expect(dropOnPages({ x: area.width - 4, y: top.y + 100 }, pane(9), shown)).toMatchObject({ target: 4, edge: 'right' });
    expect(dropOnPages({ x: top.x + 4, y: top.y + top.height / 2 }, pane(9), shown)).toMatchObject({ target: 4, edge: 'left' });
  });
});

describe('moveIndex', () => {
  const list = [7, 10, 11, 12, 13, 20];
  const stack = [10, 11, 12, 13];

  it("answers the tab list's place that puts the tab at a slot of its stack", () => {
    expect(moveIndex(list, stack, 10, 3)).toBe(list.indexOf(12));
    expect(moveIndex(list, stack, 13, 0)).toBe(list.indexOf(10));
    expect(moveIndex(list, stack, 11, 4)).toBe(list.indexOf(13));
  });

  it('answers null where the tab already is', () => {
    expect(moveIndex(list, stack, 11, 1)).toBeNull();
    expect(moveIndex(list, stack, 11, 2)).toBeNull();
  });
});

describe('seamRatio', () => {
  const seam = { axis: 'x' as const, bounds: { x: 600, y: 40, width: 6, height: 800 }, parent: { x: 200, y: 40, width: 1006, height: 800 } };

  it('gives the first side what lies before the divider, out of the room both sides share', () => {
    expect(seamRatio(seam, 450)).toBe(0.25);
    expect(seamRatio({ axis: 'y', bounds: { x: 0, y: 400, width: 400, height: 6 }, parent: { x: 0, y: 100, width: 400, height: 506 } }, 400)).toBe(0.6);
  });

  it('keeps each side at least a tenth', () => {
    expect(seamRatio(seam, 0)).toBe(0.1);
    expect(seamRatio(seam, 5000)).toBe(0.9);
  });
});

describe('depthOf', () => {
  it('counts the splits that hold a node, so a zoom knows whether one level out still leaves a split', () => {
    expect(depthOf(root, 5)).toBe(0);
    expect(depthOf(root, 1)).toBe(1);
    expect(depthOf(root, 4)).toBe(1);
    expect(depthOf(root, 3)).toBe(2);
  });

  it('answers -1 for a node the tree does not hold', () => {
    expect(depthOf(root, 99)).toBe(-1);
    expect(depthOf(null, 1)).toBe(-1);
  });
});
