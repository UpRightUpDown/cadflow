import { z } from 'zod';
import { configuration, configurationValue, insertFrom, parameters, parseChange, planParameters, planStep, Unplannable, type ConfigurationValue, type OtherDocumentTab, type PlannedValue } from './part-studio-changes.ts';

// The changes a package asks for with `cadflow.assembly.change`, as packages write them (the types
// are in packages/api/cadflow.d.ts), checked where they enter and planned in Onshape's terms for
// onshape-changes.ts, as part-studio-changes.ts does for a Part Studio.

/** Onshape's names for the kinds of mate cadflow makes. Pin slot and ball are refused when made this way. */
const mateTypes = { fastened: 'FASTENED', revolute: 'REVOLUTE', slider: 'SLIDER', cylindrical: 'CYLINDRICAL', planar: 'PLANAR', parallel: 'PARALLEL' } as const;
type MateType = (typeof mateTypes)[keyof typeof mateTypes];
/** Onshape's names for the kinds of mate relation. */
const relationTypes = { gear: 'GEAR', rackAndPinion: 'RACK_AND_PINION', screw: 'SCREW', linear: 'LINEAR' } as const;
type RelationType = (typeof relationTypes)[keyof typeof relationTypes];
/** Onshape's numbers for a mate's degrees of freedom: moves along its x, y and z, and the turn about its z. */
const freedoms = { x: 0, y: 1, z: 2, angle: 3 } as const;
/** Where a mate attaches: an instance's own origin, or a mate connector in the Assembly. */
export type PlannedConnector = { origin: string } | { connector: string };
/** A point in the Assembly, in metres. */
type Point = [number, number, number];
/** A face or edge of an instance at the top of the Assembly, by the instance's id and Onshape's id of the face or edge. */
type PlannedEntity = { instance: string; id: string } | { path: string[]; id: string };
/** A part of Onshape's standard content, by the four choices its Insert dialog offers. */
export interface StandardContent {
  standard: string;
  category: string;
  type: string;
  component: string;
}
// What an insert or a replacement brings in: a tab and part, in a configuration.
type InsertSource = { from: string | OtherDocumentTab | StandardContent; part?: string; configuration?: Record<string, ConfigurationValue> };
export type PlannedAssemblyChange =
  | { insert: InsertSource & { ref?: string; at: Point; onto?: PlannedConnector } }
  | { replace: string; with: InsertSource; all?: boolean }
  | { suppress: string; suppressed: boolean }
  | { group: { holds: string[]; name?: string; ref?: string } }
  | { pattern: { type: 'LINEAR'; seeds: string[]; direction: PlannedEntity; distance: string; count: number; ref?: string } }
  | { pattern: { type: 'CIRCULAR'; seeds: string[]; axis: PlannedEntity; angle: string; count: number; ref?: string } }
  | { mirror: { seeds: string[]; plane: PlannedEntity; ref?: string } }
  | { mate: { type: MateType; between: [PlannedConnector, PlannedConnector]; name?: string; ref?: string } }
  | { relation: { type: RelationType; mates: string[]; ratio?: number; perTurn?: string; reverse?: boolean; name?: string; ref?: string } }
  | { replicate: { seeds: string[]; mate: string; targets: string[]; ref?: string } }
  // A mate's values by Onshape's number for each degree of freedom, in metres and radians.
  | { drive: string; values: Partial<Record<(typeof freedoms)[keyof typeof freedoms], number>> }
  | { connector: { on: string; offset?: Point; name?: string; ref?: string } }
  | { edit: string; parameters: Record<string, PlannedValue> }
  | { rename: string; name: string }
  | { move: string; to: Point }
  | { move: string; into: string }
  | { move: string; after: string }
  | { fix: string; fixed: boolean }
  | { hide: string; hidden: boolean }
  | { delete: string }
  | { configure: string; values: Record<string, ConfigurationValue> }
  | { update: string }
  | { folder: { name: string; holds: string[]; ref?: string } }
  | { unpack: string };

const id = z.string().min(1).max(200);
const name = z.string().min(1).max(200);
const point = z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]);
const connector = z.union([z.strictObject({ origin: id }), z.strictObject({ connector: id })]);
// A face or edge of an instance, by the instance's id or ref, or by its path from the top as a
// picked Item has it, whose other fields are let through.
const entity = z.union([z.strictObject({ instance: id, id }), z.object({ path: z.array(id).min(1).max(50), id, instance: z.never().optional() })], {
  error: 'give a face or edge of an instance as { instance, id }, { path, id } or an Item the selection gives',
});
const instances = z.array(id).min(1).max(100);
const count = z.number().int().min(2).max(2500);
const quantity = z.string().min(1).max(100);
const from = z.union([insertFrom, z.strictObject({ standard: name, category: name, type: name, component: name })], {
  error:
    "give a tab of this document by its name or id, a tab in a version of another document as { documentId, versionId, elementId }, the ids in that version's address, or Onshape's standard content as { standard, category, type, component }",
});

// One schema per kind of change, picked by the key the change has, so a mistake is named precisely.
const source = { from, part: name.optional(), configuration: configuration.optional() };
const kinds = {
  insert: z.strictObject({ insert: z.strictObject({ ...source, ref: id.optional(), at: point.optional(), onto: connector.optional() }) }),
  replace: z.strictObject({ replace: id, with: z.strictObject(source), all: z.boolean().optional() }),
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
  relation: z.strictObject({
    relation: z.strictObject({
      type: z.enum(Object.keys(relationTypes) as [keyof typeof relationTypes]),
      mates: z.array(id).min(1).max(2),
      ratio: z.number().finite().positive().optional(),
      perTurn: quantity.optional(),
      reverse: z.boolean().optional(),
      name: name.optional(),
      ref: id.optional(),
    }),
  }),
  replicate: z.strictObject({ replicate: z.strictObject({ seeds: instances, mate: id, targets: instances, ref: id.optional() }) }),
  drive: z.strictObject({
    drive: id,
    to: z
      .strictObject({ x: z.number().finite().optional(), y: z.number().finite().optional(), z: z.number().finite().optional(), angle: z.number().finite().optional() })
      .refine((v) => Object.values(v).some((value) => value !== undefined), 'give at least one of x, y, z or angle.'),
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
  configure: z.strictObject({ configure: id, values: z.record(id, configurationValue).refine((v) => Object.keys(v).length > 0, 'give at least one input and the value to set it to.') }),
  update: z.strictObject({ update: id }),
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
  if ('replace' in c && typeof c.with.from === 'object' && 'standard' in c.with.from && c.with.part !== undefined) throw new Unplannable(': standard content is inserted whole, with no part.');
  if ('mate' in c) {
    const [first, second] = c.mate.between;
    if (JSON.stringify(first) === JSON.stringify(second)) throw new Unplannable(': a mate joins two different connectors.');
    return { mate: { ...c.mate, type: mateTypes[c.mate.type] } };
  }
  if ('relation' in c) {
    const { type, mates, ratio, perTurn } = c.relation;
    // A screw turns and slides along one cylindrical mate; the others tie two mates together.
    if (type === 'screw' && mates.length !== 1) throw new Unplannable(': a screw relation takes one cylindrical mate.');
    if (type !== 'screw' && mates.length !== 2) throw new Unplannable(`: a ${type} relation takes two mates.`);
    if (mates[0] === mates[1]) throw new Unplannable(`: a ${type} relation takes two different mates.`);
    const byLength = type === 'screw' || type === 'rackAndPinion';
    if (byLength && ratio !== undefined) throw new Unplannable(`: a ${type} relation takes perTurn, not a ratio.`);
    if (!byLength && perTurn !== undefined) throw new Unplannable(`: a ${type} relation takes a ratio, not perTurn.`);
    if (byLength && perTurn === undefined) throw new Unplannable(`: give a ${type} relation its distance per turn, such as perTurn: '10 mm'.`);
    return { relation: { ...c.relation, type: relationTypes[type] } };
  }
  if ('drive' in c) {
    const values = Object.entries(c.to)
      .filter((entry): entry is [string, number] => entry[1] !== undefined)
      .map(([axis, value]) => [freedoms[axis as keyof typeof freedoms], axis === 'angle' ? (value * Math.PI) / 180 : value / 1000] as const)
      .toSorted(([a], [b]) => a - b);
    return { drive: c.drive, values: Object.fromEntries(values) };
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

// The changes that make something a later change can name by its ref.
const madeBy = ['insert', 'mate', 'relation', 'replicate', 'connector', 'folder', 'group', 'pattern', 'mirror'] as const;
const refOf = (change: PlannedAssemblyChange) => {
  const kind = madeBy.find((key) => key in change);
  return kind && (change as unknown as Record<typeof kind, { ref?: string }>)[kind].ref;
};

/**
 * Checks a step's changes to an Assembly as a package wrote them and plans them in Onshape's terms.
 * A mistake answers `invalid-args`, naming the change by its place in the list and the field.
 */
export function planAssemblyChanges(changes: unknown): { plan: PlannedAssemblyChange[] } | { error: { code: 'invalid-args'; message: string } } {
  return planStep('assembly.change', '[{ insert: { from: "Part Studio 1", part: "Part 1" } }]', changes, planOne, refOf);
}
