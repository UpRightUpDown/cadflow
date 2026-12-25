import { currentSpace, viewedRoot, type Layout, type LayoutNode, type Split } from '@cadflow/contracts/layout';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PageLayout {
  left: number;
  /** Where the panes go, all together. */
  area: Box;
  panes: { tab: number; id: number; bounds: Box }[];
  seams: { id: number; axis: Split['axis']; bounds: Box; parent: Box; ratio: number }[];
}

const gap = 6;
const minimum = { width: 160, height: 100 };

export function sidebarWidth(layout: Layout, width: number, hidden: boolean): number {
  if (hidden || !layout.sidebar || currentSpace(layout).zoom !== null) return 0;
  return Math.min(224, Math.max(176, Math.floor(width / 5)));
}

// Native pages cover the shell. Both processes must agree on every pixel left for its controls,
// including on odd-sized windows and while a divider is moving.
export function pageLayout(layout: Layout, area: { width: number; height: number; top: number; hidden: boolean }): PageLayout {
  const space = currentSpace(layout);
  const root = viewedRoot(space);
  const left = sidebarWidth(layout, area.width, area.hidden);
  const pages = { x: left, y: area.top, width: Math.max(0, area.width - left), height: Math.max(0, area.height - area.top) };
  const result: PageLayout = { left, area: pages, panes: [], seams: [] };

  // Keep a model beside its references even when the column of references gets crowded.
  // Reserve room for all the descendants that fit and fold the innermost splits first.
  const sizes = new Map<number, { width: number; height: number; focused: boolean }>();
  function measure(node: LayoutNode) {
    if (node.kind === 'pane') {
      sizes.set(node.id, { ...minimum, focused: node.id === space.focus });
      return;
    }
    measure(node.first);
    measure(node.second);
    const a = sizes.get(node.first.id)!;
    const b = sizes.get(node.second.id)!;
    sizes.set(node.id, {
      width: node.axis === 'x' ? a.width + b.width + gap : Math.max(a.width, b.width),
      height: node.axis === 'y' ? a.height + b.height + gap : Math.max(a.height, b.height),
      focused: a.focused || b.focused,
    });
  }

  function place(node: LayoutNode, parent: Box): void {
    if (node.kind === 'pane') {
      result.panes.push({ tab: node.active, id: node.id, bounds: parent });
      return;
    }
    const a = sizes.get(node.first.id)!;
    const b = sizes.get(node.second.id)!;
    const length = node.axis === 'x' ? 'width' : 'height';
    const available = parent[length] - gap;
    if (available < 2 * minimum[length]) {
      place(b.focused ? node.second : node.first, parent);
      return;
    }
    const fits = a[length] + b[length] <= available;
    const low = fits ? a[length] : minimum[length];
    const high = available - (fits ? b[length] : minimum[length]);
    const first = Math.max(low, Math.min(high, Math.round(available * node.ratio)));
    const bounds = { ...parent, [node.axis]: parent[node.axis] + first, [length]: gap };
    result.seams.push({ id: node.id, axis: node.axis, bounds, parent, ratio: node.ratio });
    place(node.first, { ...parent, [length]: first });
    place(node.second, { ...parent, [node.axis]: bounds[node.axis] + gap, [length]: available - first });
  }

  if (root) {
    measure(root);
    place(root, pages);
  }
  return result;
}
