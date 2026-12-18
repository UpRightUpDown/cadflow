import { z } from 'zod';

const id = z.int().positive();
const name = z.string().trim().min(1).max(80);
const ratio = z.number().min(0.1).max(0.9);
const pane = z.object({
  kind: z.literal('pane'),
  id,
  tabs: z.array(id).min(1),
  active: id.describe('The tab showing in this pane'),
});
export type Pane = z.infer<typeof pane>;

const split = z.object({
  kind: z.literal('split'),
  id,
  axis: z.enum(['x', 'y']).describe('x divides left from right, y divides top from bottom'),
  ratio: ratio.describe('Share of the space given to the first child'),
  get first(): typeof node {
    return node;
  },
  get second(): typeof node {
    return node;
  },
});
const node = z.discriminatedUnion('kind', [pane, split]);
export type Split = z.infer<typeof split>;
export type LayoutNode = z.infer<typeof node>;

const space = z.object({
  id,
  name,
  root: node.nullable(),
  focus: id.nullable().describe('The pane that receives commands'),
  zoom: id.nullable().describe('The pane or split filling the view, or null for the whole space'),
});
export type Space = z.infer<typeof space>;

export const layout = z.object({
  spaces: z.array(space).min(1),
  current: id.describe('The current space id'),
  sidebar: z.boolean(),
});
export type Layout = z.infer<typeof layout>;

export const layoutAction = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('create'), name: name.optional() }),
  z.strictObject({ type: z.literal('rename'), space: id.optional(), name }),
  z.strictObject({ type: z.literal('remove'), space: id.optional() }),
  z.strictObject({ type: z.literal('select'), space: id }),
  z.strictObject({ type: z.literal('nextSpace') }),
  z.strictObject({ type: z.literal('previousSpace') }),
  z.strictObject({ type: z.literal('send'), tab: id.optional(), space: id }),
  z.strictObject({ type: z.literal('sidebar') }),
  z.strictObject({ type: z.literal('dock'), tab: id, target: id, edge: z.enum(['left', 'top', 'right', 'bottom', 'center']) }),
  z.strictObject({ type: z.literal('resize'), split: id, ratio }),
  z.strictObject({ type: z.literal('splitRight') }),
  z.strictObject({ type: z.literal('splitDown') }),
  z.strictObject({ type: z.literal('merge') }),
  z.strictObject({ type: z.literal('nextPane') }),
  z.strictObject({ type: z.literal('previousPane') }),
  z.strictObject({ type: z.literal('zoom') }),
  z.strictObject({ type: z.literal('out') }),
  z.strictObject({ type: z.literal('reset') }),
  z.strictObject({ type: z.literal('balance') }),
]);
export type LayoutAction = z.infer<typeof layoutAction>;

export function currentSpace(state: Layout): Space {
  return state.spaces.find((item) => item.id === state.current)!;
}

export function panes(root: LayoutNode | null): Pane[] {
  if (!root) return [];
  return root.kind === 'pane' ? [root] : [...panes(root.first), ...panes(root.second)];
}

export function findNode(root: LayoutNode | null, target: number | null): LayoutNode | undefined {
  if (!root || target === null) return undefined;
  if (root.id === target) return root;
  if (root.kind === 'split') return findNode(root.first, target) ?? findNode(root.second, target);
}

export function viewedRoot(item: Space): LayoutNode | null {
  return findNode(item.root, item.zoom) ?? item.root;
}
