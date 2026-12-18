import { findNode, panes, type LayoutNode, type Pane, type Split } from '@cadflow/contracts/layout';
import type { Box } from '@cadflow/ui/layout';

type Edge = 'left' | 'top' | 'right' | 'bottom' | 'center';

/** Where a dropped tab goes, as layout.dock takes it, and the part of the window that lights up for it. */
export interface Drop {
  target: number;
  edge: Edge;
  preview: Box;
}

interface Seam {
  id: number;
  axis: Split['axis'];
  bounds: Box;
  parent: Box;
}

/** The panes on screen and the dividers between them as pageLayout placed them, under the node the space shows. */
export interface Arrangement {
  root: LayoutNode | null;
  panes: { id: number; bounds: Box }[];
  seams: Seam[];
}

// How near the pointer comes to the edge of the pages to dock against everything shown, or to a
// divider to go between its two sides. Inside a pane, the outer share of each side splits it.
const outerBand = 20;
const seamBand = 10;
const sideShare = 0.3;

const sizeOf = (axis: Split['axis']) => (axis === 'x' ? 'width' : 'height');

/** Keeps a split's ratio to what the layout takes, to the pixel on any screen. */
export const clampRatio = (ratio: number) => Math.round(Math.min(0.9, Math.max(0.1, ratio)) * 1e4) / 1e4;

/** Each pane's box when the whole tree is drawn in `box`, in the order the next-pane keys visit them. */
export function paneBoxes(root: LayoutNode, box: Box, gap: number): { id: number; box: Box }[] {
  if (root.kind === 'pane') return [{ id: root.id, box }];
  const size = sizeOf(root.axis);
  const first = (box[size] - gap) * root.ratio;
  return [
    ...paneBoxes(root.first, { ...box, [size]: first }, gap),
    ...paneBoxes(root.second, { ...box, [root.axis]: box[root.axis] + first + gap, [size]: box[size] - gap - first }, gap),
  ];
}

function union(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
}

// The word for where a pane sits along one way, by the space's edges it touches, so a divider moved
// far never renames it. A pane that spans the space that way is named by the other way alone.
function word(start: number, size: number, from: number, whole: number, names: readonly [string, string, string]): string {
  const first = start <= from + whole * 1e-9;
  const last = start + size >= from + whole * (1 - 1e-9);
  if (first && last) return '';
  return names[first ? 0 : last ? 2 : 1];
}

/** A name for where each pane sits, such as "Left" or "Top right", numbered where two share one. */
export function placeNames(boxes: { id: number; box: Box }[]): Map<number, string> {
  const space = union(boxes.map((each) => each.box));
  const named = boxes.map(({ id, box }) => {
    const row = word(box.y, box.height, space.y, space.height, ['top', 'middle', 'bottom']);
    const column = word(box.x, box.width, space.x, space.width, ['left', 'middle', 'right']);
    const text = [row, column === row ? '' : column].filter(Boolean).join(' ') || 'whole space';
    return { id, text: text[0]!.toUpperCase() + text.slice(1) };
  });
  const count = (text: string) => named.filter((each) => each.text === text).length;
  const seen = new Map<string, number>();
  return new Map(
    named.map(({ id, text }) => {
      if (count(text) === 1) return [id, text];
      seen.set(text, (seen.get(text) ?? 0) + 1);
      return [id, `${text} ${seen.get(text)}`];
    }),
  );
}

const inside = (box: Box, x: number, y: number) => x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
const closest = <T>(sides: [T, number][]) => sides.reduce((best, each) => (each[1] < best[1] ? each : best));

// The part of a box a tab docked on that side would fill, or all of it in the middle.
function half(box: Box, edge: Edge): Box {
  if (edge === 'center') return box;
  const [axis, size] = edge === 'left' || edge === 'right' ? (['x', 'width'] as const) : (['y', 'height'] as const);
  const far = edge === 'right' || edge === 'bottom';
  return { ...box, [size]: box[size] / 2, [axis]: box[axis] + (far ? box[size] / 2 : 0) };
}

// The smallest part of the tree that holds every pane on screen. A window too narrow for every pane
// shows only the branch with the focused one, and the edge of that branch is the edge on screen.
function spanning(node: LayoutNode, shown: Set<number>): LayoutNode {
  if (node.kind === 'pane') return node;
  const first = panes(node.first).some((each) => shown.has(each.id));
  const second = panes(node.second).some((each) => shown.has(each.id));
  return first && second ? node : spanning(first ? node.first : node.second, shown);
}

/**
 * Where a tab dragged over the pages lands if let go here, as layout.dock takes it: against the
 * edge of everything shown, between the two sides of a divider, or on a side or the middle of a
 * pane. `from` is the pane the tab is in. Null off the pages and where nothing would change.
 */
export function dropOnPages(at: { x: number; y: number }, from: Pane | undefined, { root, panes: shown, seams }: Arrangement): Drop | null {
  if (!root || shown.length === 0) return null;
  const area = union(shown.map((each) => each.bounds));
  if (!inside(area, at.x, at.y)) return null;

  const outer = spanning(root, new Set(shown.map((each) => each.id)));
  if (outer.kind === 'split') {
    const [edge, distance] = closest<Edge>([
      ['left', at.x - area.x],
      ['right', area.x + area.width - at.x],
      ['top', at.y - area.y],
      ['bottom', area.y + area.height - at.y],
    ]);
    if (distance < outerBand) return { target: outer.id, edge, preview: half(area, edge) };
  }

  for (const seam of seams) {
    const [across, along] = seam.axis === 'x' ? (['x', 'y'] as const) : (['y', 'x'] as const);
    const thickness = seam.bounds[sizeOf(seam.axis)];
    const reach = seam.bounds[sizeOf(along)];
    if (Math.abs(at[across] - (seam.bounds[across] + thickness / 2)) > seamBand || at[along] < seam.bounds[along] || at[along] >= seam.bounds[along] + reach)
      continue;
    const split = findNode(root, seam.id);
    if (split?.kind !== 'split') return null;
    // A pane's only tab dropped on its own divider would land where it is.
    if (from && from.tabs.length === 1 && (split.first.id === from.id || split.second.id === from.id)) return null;
    const end = seam.bounds[across] + thickness;
    const second = { ...seam.parent, [across]: end, [sizeOf(seam.axis)]: seam.parent[across] + seam.parent[sizeOf(seam.axis)] - end };
    const edge = seam.axis === 'x' ? 'left' : 'top';
    return { target: split.second.id, edge, preview: half(second, edge) };
  }

  const pane = shown.find((each) => inside(each.bounds, at.x, at.y));
  if (!pane) return null;
  const { x, y, width, height } = pane.bounds;
  const [side, share] = closest<Edge>([
    ['left', (at.x - x) / width],
    ['right', (x + width - at.x) / width],
    ['top', (at.y - y) / height],
    ['bottom', (y + height - at.y) / height],
  ]);
  const edge = share < sideShare ? side : 'center';
  // Its own pane takes the tab back only to split it off to one side.
  if (pane.id === from?.id && (from.tabs.length === 1 || edge === 'center')) return null;
  return { target: pane.id, edge, preview: half(pane.bounds, edge) };
}

/**
 * The place in the tab list, as tabs.move counts it, that puts a tab at a slot of its pane's stack.
 * Slots count the stack as shown, the tab still in it. Null where the tab already is.
 */
export function moveIndex(list: number[], stack: number[], tab: number, slot: number): number | null {
  const from = stack.indexOf(tab);
  const to = slot > from ? slot - 1 : slot;
  if (from < 0 || to === from || to >= stack.length) return null;
  const index = list.indexOf(stack[to]!);
  return index < 0 ? null : index;
}

/** How many splits hold a node, counted from the root at 0, or -1 when the tree does not hold it. */
export function depthOf(root: LayoutNode | null, id: number, depth = 0): number {
  if (!root) return -1;
  if (root.id === id) return depth;
  if (root.kind === 'pane') return -1;
  return Math.max(depthOf(root.first, id, depth + 1), depthOf(root.second, id, depth + 1));
}

/** The ratio that puts a divider's near edge at `edge` along its split's axis. */
export function seamRatio(seam: Pick<Seam, 'axis' | 'bounds' | 'parent'>, edge: number): number {
  const size = sizeOf(seam.axis);
  return clampRatio((edge - seam.parent[seam.axis]) / (seam.parent[size] - seam.bounds[size]));
}
