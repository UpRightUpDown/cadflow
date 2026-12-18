import { describe, expect, it } from 'vitest';
import { currentSpace, findNode, layout as layoutSchema, type Layout, type LayoutAction, type LayoutNode, type Pane } from '@cadflow/contracts/layout';
import { pageLayout } from '@cadflow/ui/layout';
import { arrange as arranged, fit, focusedTab, insert, move, order, show, startLayout, step, take, topId } from './arrange.ts';

const pane = (id: number, tabs: number[], active = tabs[0]!): Pane => ({ kind: 'pane', id, tabs, active });
const x = (id: number, first: LayoutNode, second: LayoutNode, ratio = 0.5): LayoutNode => ({ kind: 'split', id, axis: 'x', ratio, first, second });
const y = (id: number, first: LayoutNode, second: LayoutNode, ratio = 0.5): LayoutNode => ({ kind: 'split', id, axis: 'y', ratio, first, second });
const space = (id: number, root: LayoutNode | null, focus: number | null = root ? firstPane(root) : null, zoom: number | null = null) => ({
  id,
  name: `Space ${id}`,
  root,
  focus,
  zoom,
});
const firstPane = (node: LayoutNode): number => (node.kind === 'pane' ? node.id : firstPane(node.first));
const spaces = (...list: ReturnType<typeof space>[]): Layout => ({ spaces: list, current: list[0]!.id, sidebar: true });

// New ids count up from 100, or from above the highest id in use, as the window hands them out.
const counter = (layout?: Layout) => {
  let next = Math.max(100, layout ? topId(layout) + 1 : 0);
  return () => next++;
};
const arrange = (layout: Layout, action: LayoutAction) => holds(arranged(layout, action, counter(layout)));

// The current space, or one node of it, as text: [1 2*] is a pane of tabs 1 and 2 showing 2, >
// marks the focused pane, and x( ) and y( ) split left from right and top from bottom.
function draw(layout: Layout, from: number | null = null): string {
  const now = currentSpace(layout);
  const of = (node: LayoutNode | null | undefined): string =>
    !node
      ? ''
      : node.kind === 'pane'
        ? `${node.id === now.focus ? '>' : ''}[${node.tabs.map((tab) => `${tab}${tab === node.active ? '*' : ''}`).join(' ')}]`
        : `${node.axis}(${of(node.first)} ${of(node.second)})`;
  return of(from === null ? now.root : findNode(now.root, from));
}

// What every layout must be: what the schema takes, each id and tab once, the focus on a pane of
// its space showing one of its tabs, and a zoom on a node that holds the focus and is not the whole space.
function holds(layout: Layout): Layout {
  const wrong: string[] = [];
  const ids: number[] = [];
  const walk = (node: LayoutNode | null): void => {
    if (!node) return;
    ids.push(node.id);
    if (node.kind === 'split') [node.first, node.second].forEach(walk);
    else if (!node.tabs.includes(node.active)) wrong.push(`pane ${node.id} shows a tab it does not hold`);
  };
  for (const each of layout.spaces) {
    walk(each.root);
    if (each.root ? findNode(each.root, each.focus)?.kind !== 'pane' : each.focus !== null || each.zoom !== null)
      wrong.push(`space ${each.id} focuses no pane of its own`);
    if (each.zoom !== null && !findNode(findNode(each.root, each.zoom) ?? null, each.focus)) wrong.push(`space ${each.id} zooms away from its focus`);
    if (each.zoom !== null && each.zoom === each.root?.id) wrong.push(`space ${each.id} zooms on the whole of it`);
  }
  if (!layoutSchema.safeParse(layout).success) wrong.push('the schema refuses it');
  if (new Set(ids).size !== ids.length) wrong.push('a pane or split id repeats');
  if (new Set(layout.spaces.map((each) => each.id)).size !== layout.spaces.length) wrong.push('a space id repeats');
  if (new Set(order(layout)).size !== order(layout).length) wrong.push('a tab is in two places');
  if (!layout.spaces.some((each) => each.id === layout.current)) wrong.push('the current space is missing');
  expect(wrong).toEqual([]);
  return layout;
}

describe('closing a tab', () => {
  it('shows the tab to its right in its pane, else the one to its left', () => {
    const start = spaces(space(1, pane(10, [1, 2, 3], 2)));
    expect(draw(holds(take(start, 2)))).toBe('>[1 3*]');
    expect(draw(holds(take(take(start, 3), 2)))).toBe('>[1*]');
  });

  it('closes a pane with its last tab: its split gives way to the other side, whose nearest pane takes the focus', () => {
    const start = spaces(space(1, x(20, pane(10, [1]), y(21, pane(11, [2]), pane(12, [3]))), 10));
    const after = holds(take(start, 1));
    expect(draw(after)).toBe('y(>[2*] [3*])');
    expect(currentSpace(after).root!.id).toBe(21);
    expect(draw(holds(take(spaces(space(1, x(20, y(21, pane(11, [2]), pane(12, [3])), pane(10, [1])), 10)), 1)))).toBe('y([2*] >[3*])');
  });

  it('ends a zoom on the pane that closed, and keeps one on a split that gave way, on what remains of it', () => {
    const tree = x(20, pane(10, [1]), y(21, pane(11, [2]), pane(12, [3])));
    expect(currentSpace(holds(take(spaces(space(1, tree, 11, 11)), 2))).zoom).toBeNull();
    expect(currentSpace(holds(take(spaces(space(1, tree, 12, 21)), 2))).zoom).toBe(12);
  });

  it('ends a zoom once what it was on is the whole space', () => {
    const two = spaces(space(1, x(20, pane(10, [1]), pane(11, [2])), 10, 10));
    expect(currentSpace(holds(take(two, 2))).zoom).toBeNull();
    expect(currentSpace(arrange(two, { type: 'merge' })).zoom).toBeNull();
    const tree = x(20, pane(10, [1]), y(21, pane(11, [2]), pane(12, [3])));
    expect(currentSpace(holds(take(spaces(space(1, tree, 12, 21)), 1))).zoom).toBeNull();
  });

  it('leaves a space empty, never removed, once its last tab closes', () => {
    const after = holds(take(spaces(space(1, pane(10, [1])), space(2, pane(11, [2]))), 1));
    expect(after.spaces.map((each) => each.root)).toEqual([null, pane(11, [2])]);
    expect(focusedTab(after)).toBeNull();
  });
});

describe('opening a tab', () => {
  it('joins the focused pane last, or the pane of the tab that opened it, beside that tab', () => {
    const start = spaces(space(1, x(20, pane(10, [1, 2]), pane(11, [3])), 11));
    expect(draw(holds(insert(start, 9, {}, counter())))).toBe('x([1* 2] >[3* 9])');
    expect(draw(holds(insert(start, 9, { after: 1 }, counter())))).toBe('x([1* 9 2] >[3*])');
  });

  it("starts an empty space's first pane, which takes the focus", () => {
    const after = holds(insert(spaces(space(1, null)), 9, {}, counter()));
    expect(draw(after)).toBe('>[9*]');
  });

  it('comes back to the pane it closed from, where that pane still stands', () => {
    const start = spaces(space(1, x(20, pane(10, [1, 2]), pane(11, [3])), 11));
    expect(draw(holds(insert(start, 9, { pane: 10, index: 1 }, counter())))).toBe('x([1* 9 2] >[3*])');
    expect(draw(holds(insert(start, 9, { pane: 77, index: 0 }, counter())))).toBe('x([1* 2] >[3* 9])');
  });
});

describe('showing a tab', () => {
  it('goes to its space, focuses its pane and shows it there, the zoom following it out of a zoomed pane', () => {
    const start = { ...spaces(space(1, x(20, pane(10, [1]), pane(11, [2, 3])), 10, 10), space(2, pane(12, [4]))), current: 2 };
    const after = holds(show(start, 3));
    expect(after.current).toBe(1);
    expect(draw(after)).toBe('x([1*] >[2 3*])');
    expect(currentSpace(after).zoom).toBe(11);
  });

  it('steps round the tabs of the focused pane only', () => {
    const start = spaces(space(1, x(20, pane(10, [1, 2], 2), pane(11, [3])), 10));
    expect(focusedTab(step(start, 1))).toBe(1);
    expect(focusedTab(step(start, -1))).toBe(1);
    expect(step(spaces(space(1, pane(10, [1]))), 1)).toEqual(spaces(space(1, pane(10, [1]))));
  });
});

describe('docking a tab', () => {
  const start = () => spaces(space(1, x(20, pane(10, [1, 2], 2), pane(11, [3])), 10));

  it("joins another pane's tabs at its center, and shows there with the focus", () => {
    expect(draw(arrange(start(), { type: 'dock', tab: 2, target: 11, edge: 'center' }))).toBe('x([1*] >[3 2*])');
  });

  it('splits a pane at an edge, giving the tab a pane of its own on that side', () => {
    expect(draw(arrange(start(), { type: 'dock', tab: 2, target: 11, edge: 'top' }))).toBe('x([1*] y(>[2*] [3*]))');
    expect(draw(arrange(start(), { type: 'dock', tab: 1, target: 10, edge: 'right' }))).toBe('x(x([2*] >[1*]) [3*])');
  });

  it("puts a tab by a whole split at the split's outer edge", () => {
    expect(draw(arrange(start(), { type: 'dock', tab: 2, target: 20, edge: 'bottom' }))).toBe('y(x([1*] [3*]) >[2*])');
  });

  it('keeps the rest of a split when the tab alone in one side of it docks at its edge', () => {
    const after = arrange(start(), { type: 'dock', tab: 3, target: 20, edge: 'left' });
    expect(draw(after)).toBe('x(>[3*] [1 2*])');
  });

  it('leaves a tab where it is when docked in its own pane, or by the pane it is alone in', () => {
    const before = start();
    expect(draw(arrange(before, { type: 'dock', tab: 3, target: 11, edge: 'right' }))).toBe('x([1 2*] >[3*])');
    expect(draw(arrange(before, { type: 'dock', tab: 1, target: 10, edge: 'center' }))).toBe('x(>[1* 2] [3*])');
  });

  it('brings a tab from another space into the space it docks in, which becomes the current one', () => {
    const two = { ...spaces(space(1, pane(10, [1, 2])), space(2, pane(11, [3]))), current: 1 };
    const after = arrange(two, { type: 'dock', tab: 1, target: 11, edge: 'right' });
    expect(after.current).toBe(2);
    expect(draw(after)).toBe('x([3*] >[1*])');
    expect(after.spaces[0]!.root).toEqual(pane(10, [2]));
  });

  it('keeps a zoom on the pane it splits, taking in the new pane', () => {
    const zoomed = spaces(space(1, x(20, pane(10, [1, 2], 2), pane(11, [3])), 10, 10));
    const after = arrange(zoomed, { type: 'dock', tab: 2, target: 10, edge: 'bottom' });
    expect(draw(after)).toBe('x(y([1*] >[2*]) [3*])');
    expect(draw(after, currentSpace(after).zoom)).toBe('y([1*] >[2*])');
  });

  it('refuses a tab, pane or split that is not there, and a split as a stack', () => {
    expect(() => arrange(start(), { type: 'dock', tab: 9, target: 11, edge: 'left' })).toThrow(expect.objectContaining({ code: 'tab-not-found' }));
    expect(() => arrange(start(), { type: 'dock', tab: 1, target: 99, edge: 'left' })).toThrow(expect.objectContaining({ code: 'node-not-found' }));
    expect(() => arrange(start(), { type: 'dock', tab: 1, target: 20, edge: 'center' })).toThrow(expect.objectContaining({ code: 'not-available' }));
  });
});

describe('splitting and merging', () => {
  it('takes the tab on screen out of its pane into a new one right or below, with the focus', () => {
    const start = spaces(space(1, pane(10, [1, 2, 3], 2)));
    const right = arrange(start, { type: 'splitRight' });
    expect(draw(right)).toBe('x([1 3*] >[2*])');
    expect(() => arrange(right, { type: 'splitDown' })).toThrow(expect.objectContaining({ code: 'not-available' }));
    expect(draw(arrange(start, { type: 'splitDown' }))).toBe('y([1 3*] >[2*])');
  });

  it('folds the focused pane into the nearest pane beside it, still showing the same tab', () => {
    const start = spaces(space(1, x(20, pane(10, [1]), y(21, pane(11, [2]), pane(12, [3, 4], 4))), 12, 12));
    const after = arrange(start, { type: 'merge' });
    expect(draw(after)).toBe('x([1*] >[2 3 4*])');
    expect(currentSpace(after).zoom).toBe(11);
    expect(draw(arrange(spaces(space(1, x(20, pane(10, [1]), y(21, pane(11, [2]), pane(12, [3]))), 10)), { type: 'merge' }))).toBe('y(>[2 1*] [3*])');
  });

  it('refuses to merge or zoom where there is nothing to act on', () => {
    expect(() => arrange(spaces(space(1, pane(10, [1]))), { type: 'merge' })).toThrow(expect.objectContaining({ code: 'not-available' }));
    expect(() => arrange(spaces(space(1, null)), { type: 'zoom' })).toThrow(expect.objectContaining({ code: 'not-available' }));
    expect(() => arrange(spaces(space(1, pane(10, [1]))), { type: 'out' })).toThrow(expect.objectContaining({ code: 'not-available' }));
  });
});

describe('panes and zoom', () => {
  const tree = x(20, pane(10, [1]), y(21, pane(11, [2]), pane(12, [3])));

  it('moves the focus round the panes, the zoom following it', () => {
    expect(currentSpace(arrange(spaces(space(1, tree, 12)), { type: 'nextPane' })).focus).toBe(10);
    expect(currentSpace(arrange(spaces(space(1, tree, 10)), { type: 'previousPane' })).focus).toBe(12);
    const zoomed = arrange(spaces(space(1, tree, 11, 11)), { type: 'nextPane' });
    expect(currentSpace(zoomed)).toMatchObject({ focus: 12, zoom: 12 });
  });

  it('zooms the focused pane, steps out one split at a time to the whole space, and toggles back', () => {
    let now = arrange(spaces(space(1, tree, 12)), { type: 'zoom' });
    expect(currentSpace(now).zoom).toBe(12);
    now = arrange(now, { type: 'out' });
    expect(currentSpace(now).zoom).toBe(21);
    now = arrange(now, { type: 'out' });
    expect(currentSpace(now).zoom).toBeNull();
    now = arrange(arrange(now, { type: 'zoom' }), { type: 'zoom' });
    expect(currentSpace(now).zoom).toBeNull();
  });

  it('does not zoom a space of one pane, which already fills the view', () => {
    expect(currentSpace(arrange(spaces(space(1, pane(10, [1]))), { type: 'zoom' })).zoom).toBeNull();
  });

  it('stacks every tab of the space in the focused pane, and evens out splits by the panes side by side', () => {
    expect(draw(arrange(spaces(space(1, tree, 11, 11)), { type: 'reset' }))).toBe('>[1 2* 3]');
    const lopsided = spaces(space(1, x(20, pane(10, [1]), x(21, pane(11, [2]), y(22, pane(12, [3]), pane(13, [4])), 0.2), 0.8)));
    const even = currentSpace(arrange(lopsided, { type: 'balance' })).root as Extract<LayoutNode, { kind: 'split' }>;
    expect(even.ratio).toBeCloseTo(1 / 3);
    expect((even.second as { ratio: number }).ratio).toBe(0.5);
  });

  it('resizes a split anywhere by its id, within limits, and refuses a pane as a split', () => {
    const start = spaces(space(1, tree));
    expect((currentSpace(arrange(start, { type: 'resize', split: 21, ratio: 0.3 })).root as { second: { ratio: number } }).second.ratio).toBe(0.3);
    expect(() => arrange(start, { type: 'resize', split: 10, ratio: 0.3 })).toThrow(expect.objectContaining({ code: 'node-not-found' }));
  });
});

describe('spaces', () => {
  it('creates an empty space and goes to it, named after the next free number', () => {
    const start = spaces(space(1, pane(10, [1])));
    const made = arrange(start, { type: 'create' });
    expect(currentSpace(made)).toMatchObject({ name: 'Space 2', root: null });
    expect(currentSpace(arrange(made, { type: 'create', name: 'Fixture' })).name).toBe('Fixture');
    expect(currentSpace(arrange({ ...made, spaces: [made.spaces[1]!], current: made.spaces[1]!.id }, { type: 'create' })).name).toBe('Space 3');
  });

  it('folds the tabs of a removed space into the focused pane of the one before it, never losing one', () => {
    const start = { ...spaces(space(1, x(20, pane(10, [1]), pane(11, [2])), 11), space(2, x(21, pane(12, [3]), pane(13, [4])), 13)), current: 2 };
    const after = arrange(start, { type: 'remove' });
    expect(after.current).toBe(1);
    expect(draw(after)).toBe('x([1*] >[2* 3 4])');
    const intoEmpty = arrange({ ...start, spaces: [space(5, null), ...start.spaces.slice(1)] }, { type: 'remove', space: 2 });
    expect(draw(intoEmpty)).toBe('>[3 4*]');
    expect(() => arrange(spaces(space(1, null)), { type: 'remove' })).toThrow(expect.objectContaining({ code: 'not-available' }));
  });

  it('sends a tab to the focused pane of another space, which shows it, while this space stays on screen', () => {
    const start = spaces(space(1, pane(10, [1, 2], 2)), space(2, pane(11, [3])), space(3, null));
    const after = arrange(start, { type: 'send', space: 2 });
    expect(after.current).toBe(1);
    expect(draw(after)).toBe('>[1*]');
    expect(after.spaces[1]!.root).toEqual(pane(11, [3, 2], 2));
    expect(arrange(after, { type: 'send', tab: 1, space: 3 }).spaces[2]!.root).toMatchObject({ tabs: [1], active: 1 });
  });

  it('refuses a space that is not there', () => {
    const start = spaces(space(1, pane(10, [1])));
    for (const action of [
      { type: 'select', space: 9 },
      { type: 'rename', space: 9, name: 'Robot' },
      { type: 'remove', space: 9 },
      { type: 'send', space: 9 },
    ] as const) {
      expect(() => arrange(start, action)).toThrow(expect.objectContaining({ code: 'space-not-found' }));
    }
  });
});

describe('moving a tab in the list', () => {
  const start = () => spaces(space(1, x(20, pane(10, [1, 2], 2), pane(11, [3, 4])), 10));

  it('reorders the tabs of a pane, which keeps showing the same tab', () => {
    const after = holds(move(start(), 2, 0, counter()));
    expect(draw(after)).toBe('x(>[2* 1] [3* 4])');
    expect(order(after)).toEqual([2, 1, 3, 4]);
  });

  it("joins another pane where the place falls among that pane's tabs, without changing what it shows", () => {
    const after = holds(move(start(), 1, 2, counter()));
    expect(draw(after)).toBe('x(>[2*] [3* 1 4])');
    expect(order(after)).toEqual([2, 3, 1, 4]);
    expect(draw(holds(move(start(), 3, 1, counter())))).toBe('x(>[1 3 2*] [4*])');
  });

  it('keeps to its own pane where two panes meet, so its own place changes nothing', () => {
    expect(move(start(), 2, 1, counter())).toEqual(start());
    const after = holds(move(start(), 4, 2, counter()));
    expect(draw(after)).toBe('x(>[1 2*] [4 3*])');
    expect(order(after)).toEqual([1, 2, 4, 3]);
  });

  it('keeps the focus on the tab keys act on as it moves to another pane', () => {
    const after = holds(move(start(), 2, 9, counter()));
    expect(draw(after)).toBe('x([1*] >[3 4 2*])');
  });
});

describe('restoring a saved layout', () => {
  const saved = (): Layout => ({ ...spaces(space(1, x(20, pane(10, [1, 2, 3], 2), pane(11, [4])), 10), space(2, pane(12, [5]))), current: 2 });
  const fitted = (layout: Layout, tabs: number[]) => {
    let next = topId(layout) + 1;
    return holds(fit(layout, tabs, () => next++));
  };

  it('keeps the spaces, splits, focus and zoom of the tabs that came back', () => {
    expect(fitted(saved(), [1, 2, 3, 4, 5])).toEqual(saved());
  });

  it('lets tabs that did not come back go as if closed, and places the ones the layout misses', () => {
    const after = fitted(saved(), [1, 3, 4, 7]);
    expect(draw({ ...after, current: 1 })).toBe('x(>[1 3*] [4*])');
    // Space 2 lost its only tab, so tab 7 starts its first pane, under the first id above the layout's.
    expect(after.spaces[1]!.root).toEqual(pane(21, [7]));
  });

  it('takes a damaged layout apart only as far as it must', () => {
    const damaged: Layout = {
      spaces: [
        { id: 1, name: 'Robot', root: x(20, pane(10, [1, 1, 2], 9), pane(10, [2, 3])), focus: 33, zoom: 44 },
        { id: 1, name: 'Arm', root: x(21, pane(12, [4]), pane(13, [9])), focus: 13, zoom: 13 },
      ],
      current: 7,
      sidebar: false,
    };
    const after = fitted(damaged, [1, 2, 3, 4]);
    expect(after.current).toBe(1);
    expect(after.sidebar).toBe(false);
    expect(draw(after)).toBe('x(>[1* 2] [3*])');
    expect(after.spaces[1]).toMatchObject({ name: 'Arm', root: pane(12, [4]), focus: 12, zoom: null });
  });

  it('starts one space with every tab in one pane from a session saved before spaces', () => {
    expect(draw(holds(startLayout([4, 5, 6], 5)))).toBe('>[4 5* 6]');
    expect(draw(holds(startLayout([4, 5], 9)))).toBe('>[4* 5]');
    expect(holds(startLayout()).spaces[0]!.root).toBeNull();
  });
});

// Hand-written cases miss the trees that only a long run of edits builds. A fixed seed keeps a
// failure the same on every run; the error names the step and action to replay.
describe('a long run of random edits', () => {
  it('keeps every layout whole, and the pages tiling the window at any size', () => {
    let seed = 41071;
    const rand = (n: number) => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) >>> 4) % n;
    const pick = <T>(list: readonly T[]): T => list[rand(list.length)]!;
    const nodes = (node: LayoutNode | null): LayoutNode[] => (!node ? [] : node.kind === 'pane' ? [node] : [node, ...nodes(node.first), ...nodes(node.second)]);
    const types = [
      'create',
      'remove',
      'nextSpace',
      'nextPane',
      'previousPane',
      'send',
      'sidebar',
      'dock',
      'dock',
      'splitRight',
      'splitDown',
      'merge',
      'zoom',
      'out',
      'reset',
      'balance',
    ] as const;
    let state = startLayout([1, 2]);
    const ids = counter(state);
    const live = new Set([1, 2]);
    let next = 3;
    for (let i = 0; i < 4000; i++) {
      const kind =
        live.size < 2
          ? 'insert'
          : live.size > 40
            ? 'take'
            : pick(['insert', 'insert', 'take', 'take', 'show', 'step', 'move', 'arrange', 'arrange', 'arrange'] as const);
      const tab = pick([...live]);
      const action = {
        type: pick(types),
        space: pick(state.spaces).id,
        tab,
        target: pick(state.spaces.flatMap((each) => nodes(each.root)))?.id ?? 0,
        edge: pick(['left', 'right', 'top', 'bottom', 'center'] as const),
      };
      const before = JSON.stringify(state);
      try {
        if (kind === 'insert') {
          state = insert(state, next, {}, ids);
          live.add(next++);
        } else if (kind === 'take') {
          state = take(state, tab);
          live.delete(tab);
        } else if (kind === 'show') state = show(state, tab);
        else if (kind === 'step') state = step(state, 1);
        else if (kind === 'move') state = move(state, tab, rand(live.size), ids);
        else state = arranged(state, action as LayoutAction, ids);
      } catch (error) {
        if ((error as { code?: string }).code !== 'not-available')
          throw new Error(`step ${i}, ${kind} ${JSON.stringify(action)} on ${before}: ${String(error)}`, { cause: error });
      }
      holds(state);
      expect(new Set(order(state))).toEqual(live);
      const width = 640 + rand(1450);
      const height = 400 + rand(1000);
      const { left, panes, seams } = pageLayout(state, { width, height, top: 40, hidden: false });
      // The focused tab is on screen, or there is none and nothing is.
      expect(panes.find((each) => each.tab === focusedTab(state))?.tab ?? null).toBe(focusedTab(state));
      const parts = [...panes, ...seams].map((each) => each.bounds);
      for (const box of parts)
        expect(box.x >= left && box.y >= 40 && box.x + box.width <= width && box.y + box.height <= height && box.width > 0 && box.height > 0).toBe(true);
      expect(parts.reduce((sum, box) => sum + box.width * box.height, 0)).toBe(panes.length > 0 ? (width - left) * (height - 40) : 0);
    }
    // Thousands of checked edits take seconds on a busy machine.
  }, 30_000);
});
