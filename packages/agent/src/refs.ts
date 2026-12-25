import type { Item } from '@cadflow/api/cadflow.d.ts';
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
  delete rest.box;
  delete rest.faces;
  delete rest.vertices;
  return deep(rest) as Record<string, unknown>;
}

/** Equal but for what Onshape's working a place out again changes: numbers a thousandth apart are the same. */
function alike(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 0.001;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return a === b;
  const [one, other] = [a, b] as Record<string, unknown>[];
  return Object.keys({ ...one, ...other }).every((key) => alike(one![key], other![key]));
}

/**
 * Whether two items are the same, however each was read. A freeform face has no numbers of its own, and
 * two flat ones can share theirs, so the box it fills, its part and its feature tell it apart too.
 */
const same = (one: Item, other: Item) => {
  const whatIs = (item: Item) => ({ ...shapeOf(item), part: item.part, feature: item.feature, box: 'box' in item ? item.box : undefined });
  return alike(whatIs(one), whatIs(other));
};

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
  #byName = new Map<string, { tab: string; item: Item }>();
  /** The names given to each id in a tab, one for each item it stood for. */
  #names = new Map<string, string[]>();
  #next = { face: 1, edge: 1, vertex: 1 };

  /** The name of an item, the one it already has while it is the shape it was. */
  name(tab: string, item: Item): string {
    const key = JSON.stringify([tab, item.id, item.path]);
    const given = this.#names.get(key) ?? [];
    const known = given.find((name) => same(this.#byName.get(name)!.item, item));
    if (known !== undefined) return known;
    const name = `${letter[item.kind]}${this.#next[item.kind]++}`;
    this.#names.set(key, [...given, name]);
    this.#byName.set(name, { tab, item });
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
    const gone = names.filter((_, i) => !now[i] || !same(now[i], held[i]!.item));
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
