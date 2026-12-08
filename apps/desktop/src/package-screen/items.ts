// The items `pick` asks for, as the toolkit types them, and how the hover label names each.
import type { Point } from '@cadflow/runtime/screen-types';

export type Kind = 'face' | 'edge' | 'vertex';
export type Item =
  | { kind: 'face'; id: string; surface: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'other'; origin?: Point; normal?: Point; axis?: Point; radius?: number }
  | { kind: 'edge'; id: string; curve: 'line' | 'circle' | 'other'; center?: Point; axis?: Point; radius?: number }
  | { kind: 'vertex'; id: string; point: Point };

const surfaces: Record<string, string> = { plane: 'Flat face', cylinder: 'Cylindrical face', cone: 'Conical face', sphere: 'Spherical face', torus: 'Toroidal face', other: 'Face' };
const curves: Record<string, string> = { line: 'Straight edge', circle: 'Circular edge', other: 'Edge' };

/** Names an item for the person, such as "Cylindrical face, 10 mm across". */
export function describe(item: Item): string {
  if (item.kind === 'vertex') return 'Vertex';
  const name = item.kind === 'face' ? (surfaces[item.surface] ?? 'Face') : (curves[item.curve] ?? 'Edge');
  return item.radius === undefined ? name : `${name}, ${Number((item.radius * 2).toFixed(2))} mm across`;
}
