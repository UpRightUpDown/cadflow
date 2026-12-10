import { z } from 'zod';
import { formOf, parameters, planParameters, type PlannedValue } from './part-studio-changes.ts';

// The changes a package asks for with `cadflow.assembly.change`, as packages write them (the types
// are in packages/api/cadflow.d.ts), checked where they enter and planned in Onshape's terms for
// onshape-changes.ts, as part-studio-changes.ts does for a Part Studio.

/** Onshape's names for the kinds of mate cadflow makes. Pin slot and ball are refused when made this way. */
const mateTypes = { fastened: 'FASTENED', revolute: 'REVOLUTE', slider: 'SLIDER', cylindrical: 'CYLINDRICAL', planar: 'PLANAR', parallel: 'PARALLEL' } as const;
export type MateType = (typeof mateTypes)[keyof typeof mateTypes];
/** Where a mate attaches: an instance's own origin, or a mate connector in the Assembly. */
export type PlannedConnector = { origin: string } | { connector: string };
/** A point in the Assembly, in metres. */
export type Point = [number, number, number];
/** A face or edge of an instance at the top of the Assembly, by the instance's id and Onshape's id of the face or edge. */
export type PlannedEntity = { instance: string; id: string };
export type PlannedAssemblyChange =
  | { insert: { from: string; part?: string; ref?: string; at: Point; onto?: PlannedConnector; configuration?: Record<string, string> } }
  | { suppress: string; suppressed: boolean }
  | { group: { holds: string[]; name?: string; ref?: string } }
  | { pattern: { type: 'LINEAR'; seeds: string[]; direction: PlannedEntity; distance: string; count: number; ref?: string } }
  | { pattern: { type: 'CIRCULAR'; seeds: string[]; axis: PlannedEntity; angle: string; count: number; ref?: string } }
  | { mirror: { seeds: string[]; plane: PlannedEntity; ref?: string } }
  | { mate: { type: MateType; between: [PlannedConnector, PlannedConnector]; name?: string; ref?: string } }
  | { connector: { on: string; offset?: Point; name?: string; ref?: string } }
  | { edit: string; parameters: Record<string, PlannedValue> }
  | { rename: string; name: string }
  | { move: string; to: Point }
  | { move: string; into: string }
  | { move: string; after: string }
  | { fix: string; fixed: boolean }
  | { hide: string; hidden: boolean }
  | { delete: string }
  | { configure: string; values: Record<string, string> }
  | { folder: { name: string; holds: string[]; ref?: string } }
  | { unpack: string };

const id = z.string().min(1).max(200);
const name = z.string().min(1).max(200);
const point = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const connector = z.union([z.strictObject({ origin: id }), z.strictObject({ connector: id })]);
const entity = z.strictObject({ instance: id, id });
const instances = z.array(id).min(1).max(100);
const count = z.number().int().min(2).max(2500);
const quantity = z.string().min(1).max(100);

// One schema per kind of change, picked by the key the change has, so a mistake is named precisely.
const kinds = {
  insert: z.strictObject({
    insert: z.strictObject({ from: name, part: name.optional(), ref: id.optional(), at: point.optional(), onto: connector.optional(), configuration: z.record(id, name).optional() }),
  }),
  suppress: z.strictObject({ suppress: id }),
  unsuppress: z.strictObject({ unsuppress: id }),
  group: z.strictObject({ group: z.strictObject({ holds: z.array(id).min(2).max(100), name: name.optional(), ref: id.optional() }) }),
  pattern: z.strictObject({
    pattern: z.union([
      z.strictObject({ type: z.literal('linear'), seeds: instances, direction: entity, distance: quantity, count, ref: id.optional() }),
      z.strictObject({ type: z.literal('circular'), seeds: instances, axis: entity, angle: quantity.optional(), count, ref: id.optional() }),
    ]),
  }),
  mirror: z.strictObject({ mirror: z.strictObject({ seeds: instances, plane: entity, ref: id.optional() }) }),
  mate: z.strictObject({
    mate: z.strictObject({ type: z.enum(Object.keys(mateTypes) as [keyof typeof mateTypes]), between: z.tuple([connector, connector]), name: name.optional(), ref: id.optional() }),
  }),
  connector: z.strictObject({ connector: z.strictObject({ on: id, offset: point.optional(), name: name.optional(), ref: id.optional() }) }),
  edit: z.strictObject({ edit: id, parameters }),
  rename: z.strictObject({ rename: id, name }),
  move: z.union([z.strictObject({ move: id, to: point }), z.strictObject({ move: id, into: id }), z.strictObject({ move: id, after: id })]),
  fix: z.strictObject({ fix: id }),
  unfix: z.strictObject({ unfix: id }),
  hide: z.strictObject({ hide: id }),
  show: z.strictObject({ show: id }),
  delete: z.strictObject({ delete: id }),
  folder: z.strictObject({ folder: z.strictObject({ name, holds: z.array(id).min(1).max(500), ref: id.optional() }) }),
  unpack: z.strictObject({ unpack: id }),
  configure: z.strictObject({ configure: id, values: z.record(id, name).refine((v) => Object.keys(v).length > 0, 'give at least one input and the option to set it to.') }),
};
type Kind = keyof typeof kinds;
const kindNames = Object.keys(kinds) as Kind[];
const mostChanges = 100;

class Unplannable extends Error {}
const metres = (mm: Point): Point => [mm[0] / 1000, mm[1] / 1000, mm[2] / 1000];

function planOne(change: unknown): PlannedAssemblyChange {
  const present = typeof change === 'object' && change !== null && !Array.isArray(change) ? kindNames.filter((k) => Object.hasOwn(change, k)) : [];
  if (present.length !== 1) throw new Unplannable(` must have one of ${kindNames.slice(0, -1).join(', ')} or ${kindNames.at(-1)}.`);
  const parsed = formOf(kinds[present[0]!], change as object).safeParse(change);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new Unplannable(`, ${issue.path.join('.')}: ${issue.message}`);
  }
  const c = parsed.data;
  if ('insert' in c) {
    const { at, onto, ...rest } = c.insert;
    if (at && onto) throw new Unplannable(': give an insert at or onto, not both.');
    return { insert: { ...rest, at: metres(at ?? [0, 0, 0]), ...(onto ? { onto } : {}) } };
  }
  if ('mate' in c) {
    const [first, second] = c.mate.between;
    if (JSON.stringify(first) === JSON.stringify(second)) throw new Unplannable(': a mate joins two different connectors.');
    return { mate: { ...c.mate, type: mateTypes[c.mate.type] } };
  }
  if ('connector' in c) {
    const { offset, ...rest } = c.connector;
    return { connector: { ...rest, ...(offset ? { offset: metres(offset) } : {}) } };
  }
  if ('edit' in c) return { edit: c.edit, parameters: planParameters(c.parameters) };
  if ('rename' in c) return { rename: c.rename, name: c.name };
  if ('move' in c) return 'to' in c ? { move: c.move, to: metres(c.to) } : 'into' in c ? { move: c.move, into: c.into } : { move: c.move, after: c.after };
  if ('fix' in c) return { fix: c.fix, fixed: true };
  if ('unfix' in c) return { fix: c.unfix, fixed: false };
  if ('hide' in c) return { hide: c.hide, hidden: true };
  if ('show' in c) return { hide: c.show, hidden: false };
  if ('folder' in c) return { folder: { name: c.folder.name, holds: c.folder.holds, ...(c.folder.ref ? { ref: c.folder.ref } : {}) } };
  if ('unpack' in c) return { unpack: c.unpack };
  if ('configure' in c) return { configure: c.configure, values: c.values };
  if ('suppress' in c) return { suppress: c.suppress, suppressed: true };
  if ('unsuppress' in c) return { suppress: c.unsuppress, suppressed: false };
  if ('group' in c) return { group: c.group };
  if ('pattern' in c) {
    const p = c.pattern;
    // Onshape's own default for a circular pattern: a full turn.
    return p.type === 'linear'
      ? { pattern: { type: 'LINEAR', seeds: p.seeds, direction: p.direction, distance: p.distance, count: p.count, ...(p.ref ? { ref: p.ref } : {}) } }
      : { pattern: { type: 'CIRCULAR', seeds: p.seeds, axis: p.axis, angle: p.angle ?? '360 deg', count: p.count, ...(p.ref ? { ref: p.ref } : {}) } };
  }
  if ('mirror' in c) return { mirror: c.mirror };
  return { delete: c.delete };
}

const refOf = (change: PlannedAssemblyChange) =>
  'insert' in change
    ? change.insert.ref
    : 'mate' in change
      ? change.mate.ref
      : 'connector' in change
        ? change.connector.ref
        : 'folder' in change
          ? change.folder.ref
          : 'group' in change
            ? change.group.ref
            : 'pattern' in change
              ? change.pattern.ref
              : 'mirror' in change
                ? change.mirror.ref
                : undefined;

/**
 * Checks a step's changes to an Assembly as a package wrote them and plans them in Onshape's terms.
 * A mistake answers `invalid-args`, naming the change by its place in the list and the field.
 */
export function planAssemblyChanges(changes: unknown): { plan: PlannedAssemblyChange[] } | { error: { code: 'invalid-args'; message: string } } {
  const invalid = (message: string) => ({ error: { code: 'invalid-args' as const, message } });
  if (!Array.isArray(changes)) return invalid('Give assembly.change a list of changes, such as [{ insert: { from: "Part Studio 1", part: "Part 1" } }].');
  if (changes.length === 0) return invalid('Give assembly.change at least one change.');
  if (changes.length > mostChanges) return invalid(`Give assembly.change at most ${mostChanges} changes at once.`);
  const plan: PlannedAssemblyChange[] = [];
  const refs = new Map<string, number>();
  for (const [index, change] of changes.entries()) {
    try {
      const planned = planOne(change);
      plan.push(planned);
      const ref = refOf(planned);
      if (ref !== undefined) {
        const earlier = refs.get(ref);
        if (earlier !== undefined) return invalid(`Change ${index + 1} gives the ref ${ref}, which change ${earlier + 1} gave already.`);
        refs.set(ref, index);
      }
    } catch (error) {
      if (!(error instanceof Unplannable)) throw error;
      return invalid(`Change ${index + 1}${error.message}`);
    }
  }
  return { plan };
}
