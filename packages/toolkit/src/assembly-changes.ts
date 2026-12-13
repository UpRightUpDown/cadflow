import { z } from 'zod';
import { insertFrom, parameters, parseChange, planParameters, planStep, Unplannable, type OtherDocumentTab, type PlannedValue } from './part-studio-changes.ts';

// The changes a package asks for with `cadflow.assembly.change`, as packages write them (the types
// are in packages/api/cadflow.d.ts), checked where they enter and planned in Onshape's terms for
// onshape-changes.ts, as part-studio-changes.ts does for a Part Studio.

/** Onshape's names for the kinds of mate cadflow makes. Pin slot and ball are refused when made this way. */
const mateTypes = { fastened: 'FASTENED', revolute: 'REVOLUTE', slider: 'SLIDER', cylindrical: 'CYLINDRICAL', planar: 'PLANAR', parallel: 'PARALLEL' } as const;
type MateType = (typeof mateTypes)[keyof typeof mateTypes];
/** Where a mate attaches: an instance's own origin, or a mate connector in the Assembly. */
export type PlannedConnector = { origin: string } | { connector: string };
/** A point in the Assembly, in metres. */
type Point = [number, number, number];
/** A face or edge of an instance at the top of the Assembly, by the instance's id and Onshape's id of the face or edge. */
type PlannedEntity = { instance: string; id: string };
/** A part of Onshape's standard content, by the four choices its Insert dialog offers. */
export interface StandardContent {
  standard: string;
  category: string;
  type: string;
  component: string;
}
export type PlannedAssemblyChange =
  | { insert: { from: string | OtherDocumentTab | StandardContent; part?: string; ref?: string; at: Point; onto?: PlannedConnector; configuration?: Record<string, string> } }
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
const from = z.union([insertFrom, z.strictObject({ standard: name, category: name, type: name, component: name })], {
  error:
    "give a tab of this document by its name or id, a tab in a version of another document as { documentId, versionId, elementId }, the ids in that version's address, or Onshape's standard content as { standard, category, type, component }",
});

// One schema per kind of change, picked by the key the change has, so a mistake is named precisely.
const kinds = {
  insert: z.strictObject({
    insert: z.strictObject({ from, part: name.optional(), ref: id.optional(), at: point.optional(), onto: connector.optional(), configuration: z.record(id, name).optional() }),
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
const metres = (mm: Point): Point => [mm[0] / 1000, mm[1] / 1000, mm[2] / 1000];

function planOne(change: unknown): PlannedAssemblyChange {
  const c = parseChange(kinds, change);
  if ('insert' in c) {
    const { at, onto, ...rest } = c.insert;
    if (at && onto) throw new Unplannable(': give an insert at or onto, not both.');
    if (typeof rest.from === 'object' && 'standard' in rest.from && rest.part !== undefined) throw new Unplannable(': standard content is inserted whole, with no part.');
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
  if ('move' in c && 'to' in c) return { move: c.move, to: metres(c.to) };
  if ('fix' in c) return { fix: c.fix, fixed: true };
  if ('unfix' in c) return { fix: c.unfix, fixed: false };
  if ('hide' in c) return { hide: c.hide, hidden: true };
  if ('show' in c) return { hide: c.show, hidden: false };
  if ('suppress' in c) return { suppress: c.suppress, suppressed: true };
  if ('unsuppress' in c) return { suppress: c.unsuppress, suppressed: false };
  if ('pattern' in c) {
    const p = c.pattern;
    // Onshape's own default for a circular pattern: a full turn.
    return p.type === 'linear' ? { pattern: { ...p, type: 'LINEAR' } } : { pattern: { ...p, type: 'CIRCULAR', angle: p.angle ?? '360 deg' } };
  }
  // The rest are planned as they were written.
  return c;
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
  return planStep('assembly.change', '[{ insert: { from: "Part Studio 1", part: "Part 1" } }]', changes, planOne, refOf);
}
