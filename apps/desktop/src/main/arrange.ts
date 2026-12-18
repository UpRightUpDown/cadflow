import { currentSpace, findNode, panes, type Layout, type LayoutAction, type LayoutNode, type Pane, type Space, type Split } from '@cadflow/contracts/layout';
import { OperationError } from '@cadflow/runtime/operations';

// How the window's tabs are laid out: spaces of panes, each pane a stack of tabs. Every change here
// makes a new layout and leaves the old one as it was, so a change that fails changes nothing.

/** Hands out an id for a new space, pane or split, above every id in use. */
type Ids = () => number;
type Edge = Extract<LayoutAction, { type: 'dock' }>['edge'];

const noSpace = () => new OperationError('space-not-found', 'No space has that id.');
const noTab = () => new OperationError('tab-not-found', 'No open tab has that id.');
const noNode = (what: string) => new OperationError('node-not-found', `No ${what} has that id.`);
const empty = () => new OperationError('not-available', 'No tab is open in this space.');
const ratio = (value: number) => Math.min(0.9, Math.max(0.1, value));

/**
 * One space holding these tabs in one pane, with `active` on screen: how cadflow starts, and how a
 * session saved before spaces comes back.
 */
export function startLayout(tabs: readonly number[] = [], active?: number): Layout {
  const root: Pane | null =
    tabs.length > 0 ? { kind: 'pane', id: 2, tabs: [...tabs], active: active !== undefined && tabs.includes(active) ? active : tabs[0]! } : null;
  return { spaces: [{ id: 1, name: 'Space 1', root, focus: root?.id ?? null, zoom: null }], current: 1, sidebar: true };
}

/** The tabs in the order tabs.list gives them: space by space, pane by pane, each pane's tabs in order. */
export function order(layout: Layout): number[] {
  return layout.spaces.flatMap((space) => panes(space.root).flatMap((pane) => pane.tabs));
}

/** The highest id of a space, pane or split, so new ones start above it. */
export function topId(layout: Layout): number {
  const top = (node: LayoutNode | null): number => (!node ? 0 : node.kind === 'pane' ? node.id : Math.max(node.id, top(node.first), top(node.second)));
  return Math.max(...layout.spaces.map((space) => Math.max(space.id, top(space.root))));
}

function locate(layout: Layout, tab: number): { space: Space; pane: Pane } | undefined {
  for (const space of layout.spaces) {
    const pane = panes(space.root).find((each) => each.tabs.includes(tab));
    if (pane) return { space, pane };
  }
  return undefined;
}

function focusedIn(space: Space): Pane | undefined {
  const node = findNode(space.root, space.focus);
  return node?.kind === 'pane' ? node : undefined;
}

/** The tab the focused pane of the current space shows: the one keys act on. */
export function focusedTab(layout: Layout): number | null {
  return focusedIn(currentSpace(layout))?.active ?? null;
}

function spaceById(layout: Layout, id: number): Space {
  const space = layout.spaces.find((each) => each.id === id);
  if (!space) throw noSpace();
  return space;
}

function withSpace(layout: Layout, space: Space): Layout {
  return { ...layout, spaces: layout.spaces.map((each) => (each.id === space.id ? space : each)) };
}

function parentOf(root: LayoutNode | null, id: number): Split | undefined {
  if (root?.kind !== 'split') return undefined;
  if (root.first.id === id || root.second.id === id) return root;
  return parentOf(root.first, id) ?? parentOf(root.second, id);
}

function replace(root: LayoutNode, id: number, by: LayoutNode): LayoutNode {
  if (root.id === id) return by;
  if (root.kind === 'pane') return root;
  const first = replace(root.first, id, by);
  const second = replace(root.second, id, by);
  return first === root.first && second === root.second ? root : { ...root, first, second };
}

// The pane nearest a node's place among the panes of its other side: what takes over when it goes.
function nearest(parent: Split, gone: number): Pane {
  const other = parent.first.id === gone ? parent.second : parent.first;
  const near = panes(other);
  return (parent.first.id === gone ? near[0] : near.at(-1))!;
}

/**
 * A space after a change: the focus on one of its panes, and the zoom on one of its nodes that holds
 * the focused pane, or following it there. `took` maps each node that went to the one in its place.
 */
function settle(space: Space, took: ReadonlyMap<number, number> = new Map()): Space {
  const all = panes(space.root);
  if (all.length === 0) return { ...space, root: null, focus: null, zoom: null };
  const follow = (id: number | null) => {
    let at = id;
    for (let hops = 0; at !== null && took.has(at) && hops < took.size; hops++) at = took.get(at)!;
    return at;
  };
  const focus = all.find((pane) => pane.id === follow(space.focus))?.id ?? all[0]!.id;
  const zoomed = findNode(space.root, follow(space.zoom));
  const zoom = !zoomed ? null : findNode(zoomed, focus) ? zoomed.id : focus;
  // A zoom on what is now the whole space shows every pane, so it is no zoom.
  return { ...space, focus, zoom: zoom === space.root!.id ? null : zoom };
}

/**
 * A space without one of its tabs. As when a tab closes, the tab to its right takes its place in
 * its pane, else the one to its left. A pane left empty goes, its split gives way to the other side,
 * and the pane beside it takes the focus; a zoom on the pane that went ends.
 */
function without(space: Space, pane: Pane, tab: number): { space: Space; took: Map<number, number> } {
  const index = pane.tabs.indexOf(tab);
  const tabs = pane.tabs.filter((each) => each !== tab);
  if (tabs.length > 0) {
    const active = pane.active === tab ? (tabs[index] ?? tabs[index - 1])! : pane.active;
    return { space: { ...space, root: replace(space.root!, pane.id, { ...pane, tabs, active }) }, took: new Map() };
  }
  const parent = parentOf(space.root, pane.id);
  if (!parent) return { space: { ...space, root: null, focus: null, zoom: null }, took: new Map() };
  const other = parent.first.id === pane.id ? parent.second : parent.first;
  const took = new Map([[parent.id, other.id]]);
  const focus = space.focus === pane.id ? nearest(parent, pane.id).id : space.focus;
  const zoom = space.zoom === pane.id ? null : space.zoom;
  return { space: settle({ ...space, root: replace(space.root!, parent.id, other), focus, zoom }, took), took };
}

/** The layout without a tab, as closing it or moving it to a window of its own leaves it. */
export function take(layout: Layout, tab: number): Layout {
  const at = locate(layout, tab);
  return at ? withSpace(layout, without(at.space, at.pane, tab).space) : layout;
}

/**
 * Adds a tab to a pane without showing it: after or before another tab, or at a place in a pane,
 * else last in the focused pane. In a space with no tab yet, it starts the space's first pane.
 */
export function insert(layout: Layout, tab: number, where: { after?: number; before?: number; pane?: number; index?: number }, ids: Ids): Layout {
  const beside = where.after ?? where.before;
  const near = beside === undefined ? undefined : locate(layout, beside);
  const named =
    where.pane === undefined
      ? undefined
      : layout.spaces.flatMap((space) =>
          panes(space.root)
            .filter((pane) => pane.id === where.pane)
            .map((pane) => ({ space, pane })),
        )[0];
  const space = currentSpace(layout);
  const focused = focusedIn(space);
  const at = near ?? named ?? (focused && { space, pane: focused });
  if (!at) {
    const pane: Pane = { kind: 'pane', id: ids(), tabs: [tab], active: tab };
    return withSpace(layout, { ...space, root: pane, focus: pane.id, zoom: null });
  }
  const tabs = [...at.pane.tabs];
  const index = near ? tabs.indexOf(beside!) + (where.after === undefined ? 0 : 1) : named ? Math.min(where.index ?? tabs.length, tabs.length) : tabs.length;
  tabs.splice(index, 0, tab);
  return withSpace(layout, { ...at.space, root: replace(at.space.root!, at.pane.id, { ...at.pane, tabs }) });
}

/** Brings a tab on screen: its space becomes the current one, its pane the focused one, and its pane shows it. */
export function show(layout: Layout, tab: number): Layout {
  const at = locate(layout, tab);
  if (!at) throw noTab();
  const space = settle({ ...at.space, root: replace(at.space.root!, at.pane.id, { ...at.pane, active: tab }), focus: at.pane.id });
  return { ...withSpace(layout, space), current: space.id };
}

/** Shows the next or previous tab of the focused pane, going round. */
export function step(layout: Layout, by: 1 | -1): Layout {
  const pane = focusedIn(currentSpace(layout));
  if (!pane || pane.tabs.length < 2) return layout;
  const index = pane.tabs.indexOf(pane.active);
  return show(layout, pane.tabs[(index + by + pane.tabs.length) % pane.tabs.length]!);
}

/**
 * Moves a tab to a place in `order`, counted from 0, past the end meaning last. It joins the pane
 * that holds that place. Where two panes meet, it keeps to its own pane, else joins the one it moves
 * into. What each pane shows stays the same, except that the tab keys act on keeps the focus.
 */
export function move(layout: Layout, tab: number, index: number, ids: Ids): Layout {
  const list = order(layout);
  const was = list.indexOf(tab);
  if (was < 0) throw noTab();
  const to = Math.min(index, list.length - 1);
  if (to === was) return layout;
  const from = locate(layout, tab)!;
  const rest = list.filter((each) => each !== tab);
  const left = rest[to - 1];
  const right = rest[to];
  const own = (other: number | undefined) => other !== undefined && from.pane.tabs.includes(other);
  const after = right === undefined || (left !== undefined && (own(left) || (!own(right) && to > was)));
  let moved = insert(take(layout, tab), tab, after ? { after: left! } : { before: right }, ids);
  const at = locate(moved, tab)!;
  if (at.pane.id === from.pane.id && from.pane.active === tab)
    moved = withSpace(moved, { ...at.space, root: replace(at.space.root!, at.pane.id, { ...at.pane, active: tab }) });
  return focusedTab(layout) === tab ? show(moved, tab) : moved;
}

/**
 * A saved layout made to fit the tabs that came back, whatever the file held: each id once, each
 * pane with tabs and showing one of them, the focus and zoom on nodes their space has. A tab that did
 * not come back leaves as if closed; a tab the layout does not place joins the focused pane, so none
 * is lost. `ids` must hand out ids above every id in `saved`.
 */
export function fit(saved: Layout, tabs: readonly number[], ids: Ids): Layout {
  const nodes = new Set<number>();
  const placed = new Set<number>();
  const clean = (node: LayoutNode): LayoutNode | null => {
    const id = nodes.has(node.id) ? ids() : node.id;
    nodes.add(id);
    if (node.kind === 'pane') {
      const kept = node.tabs.filter((tab) => !placed.has(tab) && placed.add(tab));
      return kept.length > 0 ? { kind: 'pane', id, tabs: kept, active: kept.includes(node.active) ? node.active : kept[0]! } : null;
    }
    const first = clean(node.first);
    const second = clean(node.second);
    return first && second ? { kind: 'split', id, axis: node.axis, ratio: ratio(node.ratio), first, second } : (first ?? second);
  };
  const named = new Set<number>();
  const spaces = saved.spaces.map((space) => {
    const id = named.has(space.id) ? ids() : space.id;
    named.add(id);
    return settle({ id, name: space.name, root: space.root && clean(space.root), focus: space.focus, zoom: space.zoom });
  });
  if (spaces.length === 0) return fit(startLayout(), tabs, ids);
  let layout: Layout = { spaces, current: spaces.some((space) => space.id === saved.current) ? saved.current : spaces[0]!.id, sidebar: saved.sidebar };
  const known = new Set(tabs);
  for (const tab of order(layout)) if (!known.has(tab)) layout = take(layout, tab);
  const there = new Set(order(layout));
  for (const tab of tabs) if (!there.has(tab)) layout = insert(layout, tab, {}, ids);
  return layout;
}

/** The layout after an action. An id that names nothing is refused, never skipped. */
export function arrange(layout: Layout, action: LayoutAction, ids: Ids): Layout {
  const space = currentSpace(layout);
  const pane = () => focusedIn(space) ?? throwing(empty());
  switch (action.type) {
    case 'create': {
      // Made empty and gone to, like a new window.
      const made: Space = { id: ids(), name: action.name ?? freeName(layout), root: null, focus: null, zoom: null };
      return { ...layout, spaces: [...layout.spaces, made], current: made.id };
    }
    case 'rename':
      return withSpace(layout, { ...spaceById(layout, action.space ?? layout.current), name: action.name });
    case 'remove':
      return remove(layout, spaceById(layout, action.space ?? layout.current));
    case 'select':
      return { ...layout, current: spaceById(layout, action.space).id };
    case 'nextSpace':
    case 'previousSpace': {
      const index = layout.spaces.indexOf(space) + (action.type === 'nextSpace' ? 1 : -1);
      return { ...layout, current: layout.spaces[(index + layout.spaces.length) % layout.spaces.length]!.id };
    }
    case 'send':
      return send(layout, action.tab ?? focusedTab(layout) ?? throwing(empty()), spaceById(layout, action.space), ids);
    case 'sidebar':
      return { ...layout, sidebar: !layout.sidebar };
    case 'dock':
      return dock(layout, action.tab, action.target, action.edge, ids);
    case 'resize': {
      const holder = layout.spaces.find((each) => findNode(each.root, action.split)?.kind === 'split');
      if (!holder) throw noNode('split');
      const split = findNode(holder.root, action.split) as Split;
      return withSpace(layout, { ...holder, root: replace(holder.root!, split.id, { ...split, ratio: ratio(action.ratio) }) });
    }
    case 'splitRight':
    case 'splitDown': {
      const at = pane();
      if (at.tabs.length < 2) throw new OperationError('not-available', 'The pane has one tab: open another to split it.');
      return dock(layout, at.active, at.id, action.type === 'splitRight' ? 'right' : 'bottom', ids);
    }
    case 'merge':
      return merge(layout, space, pane());
    case 'nextPane':
    case 'previousPane': {
      const all = panes(space.root);
      if (all.length < 2) return layout;
      const index = all.findIndex((each) => each.id === space.focus) + (action.type === 'nextPane' ? 1 : -1);
      return withSpace(layout, settle({ ...space, focus: all[(index + all.length) % all.length]!.id }));
    }
    case 'zoom':
      return withSpace(layout, { ...space, zoom: space.zoom === null && pane().id !== space.root!.id ? pane().id : null });
    case 'out': {
      if (space.zoom === null) throw new OperationError('not-available', 'No pane is zoomed in this space.');
      // One level out from a child of the whole space is the whole space.
      const parent = parentOf(space.root, space.zoom);
      return withSpace(layout, { ...space, zoom: parent && parent.id !== space.root!.id ? parent.id : null });
    }
    case 'reset': {
      if (!space.root) return layout;
      const at = pane();
      return withSpace(layout, { ...space, root: { ...at, tabs: panes(space.root).flatMap((each) => each.tabs) }, zoom: null });
    }
    case 'balance':
      return space.root ? withSpace(layout, { ...space, root: even(space.root) }) : layout;
  }
}

function throwing(error: Error): never {
  throw error;
}

// The first of Space 2, Space 3 and so on, counting from the spaces there are, that no space has.
function freeName(layout: Layout): string {
  const names = new Set(layout.spaces.map((space) => space.name));
  let number = layout.spaces.length + 1;
  while (names.has(`Space ${number}`)) number++;
  return `Space ${number}`;
}

// Its tabs join the focused pane of the space before it, or after it for the first, behind the tab
// that pane shows; the current space then is that one.
function remove(layout: Layout, gone: Space): Layout {
  if (layout.spaces.length === 1) throw new OperationError('not-available', 'The only space cannot be removed.');
  const index = layout.spaces.indexOf(gone);
  const into = layout.spaces[index > 0 ? index - 1 : 1]!;
  const tabs = panes(gone.root).flatMap((pane) => pane.tabs);
  const target = focusedIn(into);
  const goneFocus = focusedIn(gone);
  const kept: Space =
    tabs.length === 0
      ? into
      : target
        ? { ...into, root: replace(into.root!, target.id, { ...target, tabs: [...target.tabs, ...tabs] }) }
        : // The empty space takes the pane's place whole, under the pane id it had, which nothing else uses.
          { ...into, root: { kind: 'pane', id: goneFocus!.id, tabs, active: goneFocus!.active }, focus: goneFocus!.id, zoom: null };
  const spaces = layout.spaces.filter((space) => space.id !== gone.id).map((space) => (space.id === kept.id ? kept : space));
  return { ...layout, spaces, current: layout.current === gone.id ? into.id : layout.current };
}

// A tab sent to another space shows in that space's focused pane, while this one stays on screen.
function send(layout: Layout, tab: number, to: Space, ids: Ids): Layout {
  const from = locate(layout, tab);
  if (!from) throw noTab();
  if (from.space.id === to.id) return layout;
  const rest = take(layout, tab);
  const into = spaceById(rest, to.id);
  const target = focusedIn(into);
  if (target) return withSpace(rest, { ...into, root: replace(into.root!, target.id, { ...target, tabs: [...target.tabs, tab], active: tab }) });
  const pane: Pane = { kind: 'pane', id: ids(), tabs: [tab], active: tab };
  return withSpace(rest, { ...into, root: pane, focus: pane.id, zoom: null });
}

/**
 * A tab put by a pane or split. At the center of a pane it joins that pane's tabs; at an edge it
 * gets a pane of its own on that side, which halves the space the target had. Either way it shows
 * and takes the focus, and the target's space becomes the current one.
 */
function dock(layout: Layout, tab: number, target: number, edge: Edge, ids: Ids): Layout {
  const from = locate(layout, tab);
  if (!from) throw noTab();
  const holder = layout.spaces.find((space) => findNode(space.root, target));
  if (!holder) throw noNode('pane or split');
  if (edge === 'center' && findNode(holder.root, target)!.kind !== 'pane')
    throw new OperationError('not-available', 'A tab joins the tabs of a pane, not of a split: dock it at an edge of the split.');
  // Into its own pane, or by the pane it is alone in: it stays where it is.
  if (target === from.pane.id && (edge === 'center' || from.pane.tabs.length === 1)) return show(layout, tab);
  const { space: left, took } = without(from.space, from.pane, tab);
  const rest = withSpace(layout, left);
  let space = spaceById(rest, holder.id);
  // A split the tab's pane left gave way to its other side, which stands where the split stood.
  let at = target;
  if (holder.id === from.space.id) for (let hops = 0; took.has(at) && hops < took.size; hops++) at = took.get(at)!;
  const there = findNode(space.root, at)!;
  if (edge === 'center') {
    const pane = there as Pane;
    space = { ...space, root: replace(space.root!, pane.id, { ...pane, tabs: [...pane.tabs, tab], active: tab }), focus: pane.id };
  } else {
    const pane: Pane = { kind: 'pane', id: ids(), tabs: [tab], active: tab };
    const before = edge === 'left' || edge === 'top';
    const split: Split = {
      kind: 'split',
      id: ids(),
      axis: edge === 'left' || edge === 'right' ? 'x' : 'y',
      ratio: 0.5,
      first: before ? pane : there,
      second: before ? there : pane,
    };
    // A zoom on the target takes in the new pane beside it.
    space = { ...space, root: replace(space.root!, there.id, split), focus: pane.id, zoom: space.zoom === there.id ? split.id : space.zoom };
  }
  return { ...withSpace(rest, settle(space)), current: space.id };
}

// The focused pane's tabs join the nearest pane of the split's other side, which takes the focus
// and still shows the same tab.
function merge(layout: Layout, space: Space, pane: Pane): Layout {
  const parent = parentOf(space.root, pane.id);
  if (!parent) throw new OperationError('not-available', 'The space has one pane: there is no pane beside it.');
  const into = nearest(parent, pane.id);
  const other = parent.first.id === pane.id ? parent.second : parent.first;
  const root = replace(replace(space.root!, parent.id, other), into.id, { ...into, tabs: [...into.tabs, ...pane.tabs], active: pane.active });
  return withSpace(
    layout,
    settle(
      { ...space, root, focus: into.id },
      new Map([
        [parent.id, other.id],
        [pane.id, into.id],
      ]),
    ),
  );
}

// Each split gives its sides room by how many panes sit side by side along its axis in each.
function even(node: LayoutNode): LayoutNode {
  if (node.kind === 'pane') return node;
  const across = (each: LayoutNode): number =>
    each.kind === 'pane' ? 1 : each.axis === node.axis ? across(each.first) + across(each.second) : Math.max(across(each.first), across(each.second));
  const first = across(node.first);
  return { ...node, ratio: ratio(first / (first + across(node.second))), first: even(node.first), second: even(node.second) };
}
