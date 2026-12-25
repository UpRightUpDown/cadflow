// The items `pick` asks for, as the toolkit types them, what a pick allows, and how the hover label names each.
import type { Extent, Point } from '@cadflow/runtime/screen-types';

export type Kind = 'face' | 'edge' | 'vertex';
export type Item =
  | {
      kind: 'face';
      id: string;
      path?: string[];
      surface: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'other';
      origin?: Point;
      normal?: Point;
      axis?: Point;
      radius?: number;
    }
  | { kind: 'edge'; id: string; path?: string[]; curve: 'line' | 'circle' | 'other'; center?: Point; axis?: Point; radius?: number }
  | { kind: 'vertex'; id: string; path?: string[]; point: Point };

const surfaces: Record<string, string> = {
  plane: 'Flat face',
  cylinder: 'Cylindrical face',
  cone: 'Conical face',
  sphere: 'Spherical face',
  torus: 'Toroidal face',
  other: 'Face',
};
const curves: Record<string, string> = { line: 'Straight edge', circle: 'Circular edge', other: 'Edge' };

export const isPoint = (at: unknown): at is Point => Array.isArray(at) && at.length === 3 && at.every((n) => typeof n === 'number' && Number.isFinite(n));

/**
 * The things a box beside `at` stands clear of, each by all of it: `at` is a point, a
 * selected thing or a list of them, or 'pointer'. Only a point, a vertex and a straight edge say where
 * all of them is. A round thing may be a part of its circle, and a flat face's origin may lie off it.
 * With one of those there are none, which means the pointer, where a person clicked. Null for
 * anything else.
 */
export function placesOf(at: unknown): Extent[] | null {
  if (at === 'pointer') return [];
  const places = (Array.isArray(at) && !isPoint(at) ? at : [at]).map(placeOf);
  if (!places.every((place) => place !== null)) return null;
  return places.includes('unknown') ? [] : places.filter((place) => place !== 'unknown');
}
function placeOf(one: unknown): Extent | 'unknown' | null {
  if (isPoint(one)) return [one];
  if (typeof one !== 'object' || one === null || typeof (one as { kind?: unknown }).kind !== 'string') return null;
  const { point, curve, from, to } = one as { point?: unknown; curve?: unknown; from?: unknown; to?: unknown };
  if (isPoint(point)) return [point];
  return curve === 'line' && isPoint(from) && isPoint(to) ? [from, to] : 'unknown';
}

/** Whether two items are the same: one id can be on several instances of a part in an Assembly. */
export const same = (a: Item, b: Item) => a.id === b.id && (a.path ?? []).join('\n') === (b.path ?? []).join('\n');

const kinds: Kind[] = ['face', 'edge', 'vertex'];
const invalid = (message: string) => Object.assign(new Error(message), { code: 'invalid-args' });
const whole = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1;

/**
 * What a package's options to `pick` allow: the kinds, and how many items at least and at most.
 * Without a count it picks one item and answers it alone; with one, it answers a list.
 */
export function pickRules(options: { kind?: unknown; prompt?: unknown; filter?: unknown; count?: unknown }): {
  kinds: Kind[];
  min: number;
  max: number;
  many: boolean;
} {
  if (typeof options !== 'object' || options === null) throw invalid('Give pick its options, such as { kind: "face", prompt: "Pick a face" }.');
  const given = Array.isArray(options.kind) ? options.kind : [options.kind];
  if (given.length === 0 || !given.every((kind) => kinds.includes(kind as Kind))) throw invalid(`kind must be one of ${kinds.join(', ')}, or a list of them.`);
  if (typeof options.prompt !== 'string' || options.prompt.trim() === '') throw invalid('Give pick a prompt, such as "Pick a face to measure".');
  if (options.filter !== undefined && typeof options.filter !== 'function') throw invalid('filter must be a function.');
  const picked = { kinds: [...new Set(given as Kind[])], min: 1, max: 1, many: false };
  const { count } = options;
  if (count === undefined) return picked;
  if (whole(count)) return { ...picked, min: count, max: count, many: true };
  if (typeof count === 'object' && count !== null) {
    const { min = 1, max = Infinity } = count as { min?: unknown; max?: unknown };
    if (whole(min) && (max === Infinity || whole(max)) && min <= (max as number)) return { ...picked, min, max: max as number, many: true };
  }
  throw invalid('count must be a whole number of items, or { min, max } with 1 <= min <= max.');
}

/** Names an item for the person, such as "Cylindrical face, 10 mm across". */
export function describe(item: Item): string {
  if (item.kind === 'vertex') return 'Vertex';
  const name = item.kind === 'face' ? (surfaces[item.surface] ?? 'Face') : (curves[item.curve] ?? 'Edge');
  return item.radius === undefined ? name : `${name}, ${Number((item.radius * 2).toFixed(2))} mm across`;
}
