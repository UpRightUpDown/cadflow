import type { Item, PartGeometry, Point } from '@cadflow/api/cadflow.d.ts';
import { ToolError } from './session.ts';

/** Rounds what a kernel leaves of a length, so 24.999999999 reads as 25. */
export const round = (value: number) => Math.round(value * 1e4) / 1e4 || 0;
const deep = (value: unknown): unknown => {
  if (typeof value === 'number') return round(value);
  if (Array.isArray(value)) return value.map(deep);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, deep(each)]));
};
/** What an item is: its numbers, without the ids of what is around it. */
export function shapeOf(item: Item): Record<string, unknown> {
  const { id: _id, path: _path, part: _part, feature: _feature, ...rest } = item as Item & Record<string, unknown>;
  delete rest.loops;
  delete rest.faces;
  delete rest.vertices;
  return deep(rest) as Record<string, unknown>;
}

/** The shape of an item as text, the same however the item was read. */
const printOf = (item: Item) => JSON.stringify(Object.entries(shapeOf(item)).toSorted(([a], [b]) => (a < b ? -1 : 1)));

const letter = { face: 'F', edge: 'E', vertex: 'V' } as const;
const refName = /^[FEV]\d+$/;
/** The fields of a change that hold Onshape's id for a face, edge or vertex. */
const idKeys = new Set(['id', 'second']);

/**
 * The short names an agent uses for faces, edges and vertices, such as `F3`, instead of Onshape's
 * ids. A name keeps the shape its item had when it was given. Onshape may give an id to another
 * item as the model changes, so a name is read again before it is used, and one whose item is no
 * longer the shape it was is refused: an agent finds it again and never acts on the wrong face.
 */
export class Refs {
  #byName = new Map<string, { tab: string; item: Item; shape: string }>();
  #names = new Map<string, string>();
  #next = { face: 1, edge: 1, vertex: 1 };

  /** The name of an item, the one it already has while it is the shape it was. */
  name(tab: string, item: Item): string {
    const shape = printOf(item);
    const key = JSON.stringify([tab, item.id, item.path, shape]);
    const known = this.#names.get(key);
    if (known !== undefined) return known;
    const name = `${letter[item.kind]}${this.#next[item.kind]++}`;
    this.#names.set(key, name);
    this.#byName.set(name, { tab, item, shape });
    return name;
  }

  /** The names in changes, wherever one stands in place of an id. */
  static namesIn(value: unknown): string[] {
    if (typeof value !== 'object' || value === null) return [];
    const found = Object.entries(value).flatMap(([key, each]) =>
      typeof each === 'string' ? (idKeys.has(key) && refName.test(each) ? [each] : []) : Refs.namesIn(each),
    );
    return [...new Set(found)];
  }

  /** The items of `names`, each read again with `read` and still the shape it was. */
  async items(tab: string, names: string[], read: (items: Item[]) => Promise<(Item | null)[]>): Promise<Map<string, Item>> {
    const unknown = names.filter((name) => this.#byName.get(name)?.tab !== tab);
    if (unknown.length > 0)
      throw new ToolError(
        'unknown-name',
        `${unknown.join(', ')} name nothing in this tab. Names come from find, selection and read_feature: call one of them again.`,
      );
    if (names.length === 0) return new Map();
    const held = names.map((name) => this.#byName.get(name)!);
    const now = await read(held.map(({ item }) => item));
    const gone = names.filter((_, i) => !now[i] || printOf(now[i]) !== held[i]!.shape);
    if (gone.length > 0) throw new ToolError('stale-name', `The model changed, and ${gone.join(', ')} are not what they were. Call find for their names now.`);
    return new Map(names.map((name, i) => [name, held[i]!.item]));
  }
}

/** `value` with each name in place of an id turned into Onshape's id, with the instance's path in an Assembly. */
export function withIds(value: unknown, items: Map<string, Item>): unknown {
  if (Array.isArray(value)) return value.map((each) => withIds(each, items));
  if (typeof value !== 'object' || value === null) return value;
  const given = value as Record<string, unknown>;
  const itemOf = (key: string) => (idKeys.has(key) && typeof given[key] === 'string' ? items.get(given[key]) : undefined);
  const path = itemOf('id')?.path;
  const { instance: _instance, ...rest } = given;
  return {
    ...Object.fromEntries(Object.entries(path ? rest : given).map(([key, each]) => [key, itemOf(key)?.id ?? withIds(each, items)])),
    ...(path ? { path } : {}),
  };
}

/**
 * The box around a part, from its vertices and circles. `exact` is false when the part has a curve or
 * a surface that can reach past those, such as a spline or a sphere.
 */
export function boxOf({ faces, edges, vertices }: PartGeometry): { min: Point; max: Point; exact: boolean } | null {
  const points: Point[] = vertices.flatMap(({ point }) => (point ? [point] : []));
  for (const edge of edges) {
    if (edge.curve !== 'circle' || !edge.center || !edge.axis || edge.radius === undefined || edge.vertices.length > 1) continue;
    // A whole circle reaches its radius times the sine of the angle between its axis and each direction.
    const reach = edge.axis.map((along) => edge.radius! * Math.sqrt(Math.max(0, 1 - along * along)));
    for (const side of [-1, 1]) points.push(edge.center.map((at, i) => at + side * reach[i]!) as Point);
  }
  if (points.length === 0) return null;
  const by = (pick: (...values: number[]) => number) =>
    [0, 1, 2].map((i) => round(points.reduce((far, point) => pick(far, point[i]!), points[0]![i]!))) as Point;
  const exact =
    faces.every(({ surface }) => surface === 'plane' || surface === 'cylinder' || surface === 'cone') &&
    edges.every(({ curve, vertices: ends }) => curve === 'line' || (curve === 'circle' && ends.length <= 1));
  return { min: by(Math.min), max: by(Math.max), exact };
}
