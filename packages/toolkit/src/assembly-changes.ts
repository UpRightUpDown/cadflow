import { z } from 'zod';
import {
  configuration,
  configurationValue,
  insertFrom,
  parameters,
  parseChange,
  planParameters,
  planStep,
  Unplannable,
  type ConfigurationValue,
  type OtherDocumentTab,
  type PlannedValue,
} from './part-studio-changes.ts';

// The changes a package asks for with `cadflow.assembly.change`, as packages write them (the types
// are in packages/api/cadflow.d.ts), checked where they enter and planned in Onshape's terms for
// onshape-changes.ts, as part-studio-changes.ts does for a Part Studio.

/** Onshape's names for the kinds of mate between two connectors. */
const mateTypes = {
  fastened: 'FASTENED',
  revolute: 'REVOLUTE',
  slider: 'SLIDER',
  cylindrical: 'CYLINDRICAL',
  pinSlot: 'PIN_SLOT',
  planar: 'PLANAR',
  ball: 'BALL',
  parallel: 'PARALLEL',
} as const;
type MateType = (typeof mateTypes)[keyof typeof mateTypes];
/** Onshape's numbers for the points it infers on a face, edge or vertex. */
const inferences = { point: 1, centroid: 2, center: 3, midpoint: 4, axisTop: 5, axisMiddle: 6, axisBottom: 7, loopCenter: 11, virtualSharp: 12 } as const;
/** Onshape's names for where a connector's x axis points, as Reorient secondary axis sets it. */
const reorients = { '+x': 'PLUS_X', '+y': 'PLUS_Y', '-x': 'MINUS_X', '-y': 'MINUS_Y' } as const;
/** Onshape's names for the kinds of mate relation. */
const relationTypes = { gear: 'GEAR', rackAndPinion: 'RACK_AND_PINION', screw: 'SCREW', linear: 'LINEAR' } as const;
type RelationType = (typeof relationTypes)[keyof typeof relationTypes];
/** Onshape's numbers for a mate's degrees of freedom: moves along its x, y and z, and the turn about its z. */
const freedoms = { x: 0, y: 1, z: 2, angle: 3 } as const;
/**
 * Where a mate or connector attaches, in Onshape's terms: an instance's own origin, a point Onshape
 * infers on a face, edge or vertex of an instance by its number for the inference, a part's own mate
 * connector, the Assembly's origin with the connector's z along one of its axes, a mate connector
 * made in the Assembly an instance is of, or one made in the Assembly on screen.
 */
type PlannedPlace =
  | { origin: string }
  | (PlannedEntity & { inference: number; second?: string })
  | { instance: string; partConnector: string }
  | { instance: string; connector: string }
  | { assemblyOrigin: 'ORIGIN_X' | 'ORIGIN_Y' | 'ORIGIN_Z' };
export type PlannedConnector = PlannedPlace | { connector: string };
/** A limit's least and most, each a quantity with its unit, or null for no limit that way. */
type PlannedLimit = { min?: string | null; max?: string | null };
/**
 * A mate's, tangent mate's or connector's settings, as the package gave them, with quantities as
 * expressions with their units. Which apply depends on what is set, which the page knows.
 */
export interface PlannedSettings {
  type?: MateType;
  flip?: boolean;
  reorient?: (typeof reorients)[keyof typeof reorients];
  offset?: [string, string, string];
  rotation?: { axis: 'ABOUT_X' | 'ABOUT_Y' | 'ABOUT_Z'; angle: string } | null;
  limits?: { x?: PlannedLimit; y?: PlannedLimit; z?: PlannedLimit; angle?: PlannedLimit; cone?: string } | null;
  propagate?: boolean;
  align?: { primary?: PlannedEntity; secondary?: PlannedEntity } | null;
  between?: PlannedEntity | null;
}
/** A point in the Assembly, in meters. */
type Point = [number, number, number];
/** A face, edge or vertex of an instance, by the instance's id at the top or its path from there, and Onshape's id of the face, edge or vertex. */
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
  | { mate: { type: MateType; between: [PlannedConnector, PlannedConnector]; name?: string; ref?: string; settings: PlannedSettings } }
  | { mate: { type: 'TANGENT'; between: [PlannedEntity, PlannedEntity]; name?: string; ref?: string; settings: PlannedSettings } }
  | { mate: { type: 'WIDTH'; tab: [PlannedConnector, PlannedConnector]; width: [PlannedConnector, PlannedConnector]; name?: string; ref?: string } }
  | { relation: { type: RelationType; mates: string[]; ratio?: number; perTurn?: string; reverse?: boolean; name?: string; ref?: string } }
  | { replicate: { seeds: string[]; mate: string; targets: string[]; ref?: string } }
  // A mate's values by Onshape's number for each degree of freedom, in meters and radians.
  | { drive: string; values: Partial<Record<(typeof freedoms)[keyof typeof freedoms], number>> }
  | { connector: { on: PlannedConnector; name?: string; ref?: string; settings: PlannedSettings } }
  | { edit: string; parameters: Record<string, PlannedValue> }
  | { edit: string; settings: PlannedSettings }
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
// The ids of the instances from the top of the Assembly down to one.
const path = z.array(id).min(1).max(50);
// A face or edge of an instance, by the instance's id or ref, or by its path from the top as a
// picked Item has it, whose other fields are let through.
const entity = z.union([z.strictObject({ instance: id, id }), z.object({ path, id, instance: z.never().optional() })], {
  error: 'give a face or edge of an instance as { instance, id }, { path, id } or an Item the selection gives',
});
const inferred = z.enum(Object.keys(inferences) as [keyof typeof inferences]);
const place = z.union(
  [
    z.strictObject({ origin: id }),
    z.strictObject({ instance: id, id, at: inferred, second: id.optional() }),
    z.strictObject({ path, id, at: inferred, second: id.optional() }),
    z.strictObject({ instance: id, partConnector: id }),
    z.strictObject({ instance: id, connector: id }),
    z.strictObject({ assemblyOrigin: z.enum(['x', 'y', 'z']) }),
  ],
  {
    error:
      "give { origin }, { instance, id, at }, { path, id, at }, { instance, partConnector }, { instance, connector } or { assemblyOrigin: 'x', 'y' or 'z' }",
  },
);
const connector = z.union([...place.options, z.strictObject({ connector: id })], {
  error:
    "give { origin }, { instance, id, at }, { path, id, at }, { instance, partConnector }, { instance, connector }, { assemblyOrigin: 'x', 'y' or 'z' } or { connector }",
});
// A length in millimeters or an angle in degrees, as packages give them.
const amount = z.number().finite();
const rotation = z.strictObject({ axis: z.enum(['x', 'y', 'z']), angle: amount });
const limit = z.strictObject({ min: amount.nullable().optional(), max: amount.nullable().optional() });
const reorient = z.enum(Object.keys(reorients) as [keyof typeof reorients]);
const mateSettings = {
  flip: z.boolean().optional(),
  reorient: reorient.optional(),
  offset: point.optional(),
  rotation: rotation.nullable().optional(),
  limits: z
    .strictObject({ x: limit.optional(), y: limit.optional(), z: limit.optional(), angle: limit.optional(), cone: amount.min(0).max(180).optional() })
    .nullable()
    .optional(),
};
const tangentSettings = { flip: z.boolean().optional(), propagate: z.boolean().optional() };
const connectorSettings = {
  offset: point.optional(),
  rotation: rotation.nullable().optional(),
  flip: z.boolean().optional(),
  reorient: reorient.optional(),
  align: z.strictObject({ primary: entity.optional(), secondary: entity.optional() }).nullable().optional(),
  between: entity.nullable().optional(),
};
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
    mate: z.discriminatedUnion('type', [
      z.strictObject({
        type: z.enum(Object.keys(mateTypes) as [keyof typeof mateTypes]),
        between: z.tuple([connector, connector]),
        name: name.optional(),
        ref: id.optional(),
        ...mateSettings,
      }),
      z.strictObject({ type: z.literal('tangent'), between: z.tuple([entity, entity]), name: name.optional(), ref: id.optional(), ...tangentSettings }),
      z.strictObject({
        type: z.literal('width'),
        tab: z.tuple([connector, connector]),
        width: z.tuple([connector, connector]),
        name: name.optional(),
        ref: id.optional(),
      }),
    ]),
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
      .strictObject({
        x: z.number().finite().optional(),
        y: z.number().finite().optional(),
        z: z.number().finite().optional(),
        angle: z.number().finite().optional(),
      })
      .refine((v) => Object.values(v).some((value) => value !== undefined), 'give at least one of x, y, z or angle.'),
  }),
  connector: z.strictObject({ connector: z.strictObject({ on: z.union([id, connector]), name: name.optional(), ref: id.optional(), ...connectorSettings }) }),
  edit: z.union([
    z.strictObject({ edit: id, parameters }),
    z.strictObject({
      edit: id,
      settings: z
        .strictObject({
          type: z.enum(Object.keys(mateTypes) as [keyof typeof mateTypes]).optional(),
          ...mateSettings,
          ...tangentSettings,
          ...connectorSettings,
        })
        .refine((v) => Object.values(v).some((value) => value !== undefined), 'give at least one setting.'),
    }),
  ]),
  rename: z.strictObject({ rename: id, name }),
  move: z.union([z.strictObject({ move: id, to: point }), z.strictObject({ move: id, into: id }), z.strictObject({ move: id, after: id })]),
  fix: z.strictObject({ fix: id }),
  unfix: z.strictObject({ unfix: id }),
  hide: z.strictObject({ hide: id }),
  show: z.strictObject({ show: id }),
  delete: z.strictObject({ delete: id }),
  folder: z.strictObject({ folder: z.strictObject({ name, holds: z.array(id).min(1).max(500), ref: id.optional() }) }),
  unpack: z.strictObject({ unpack: id }),
  configure: z.strictObject({
    configure: id,
    values: z.record(id, configurationValue).refine((v) => Object.keys(v).length > 0, 'give at least one input and the value to set it to.'),
  }),
  update: z.strictObject({ update: id }),
};
/** The keys that name a kind of change, one of which each change has. */
export const assemblyKinds = Object.keys(kinds);
const meters = (mm: Point): Point => [mm[0] / 1000, mm[1] / 1000, mm[2] / 1000];
const mm = (value: number) => `${value} mm`;
const deg = (value: number) => `${value} deg`;
const about = (axis: 'x' | 'y' | 'z') => `ABOUT_${axis.toUpperCase()}` as 'ABOUT_X' | 'ABOUT_Y' | 'ABOUT_Z';

function planPlace(given: z.infer<typeof place>): PlannedPlace {
  if ('at' in given) {
    const { at, ...rest } = given;
    // Onshape finds a loop's center and a rounded corner's virtual sharp from the flat face and one
    // edge, and nothing else from two.
    if (at === 'loopCenter' && rest.second === undefined) throw new Unplannable(': a loopCenter takes the face as id and one edge of the loop as second.');
    if (at === 'virtualSharp' && rest.second === undefined)
      throw new Unplannable(': a virtualSharp takes the flat face as id and the rounded edge of the corner as second.');
    if (at !== 'loopCenter' && at !== 'virtualSharp' && rest.second !== undefined)
      throw new Unplannable(`: only a loopCenter or a virtualSharp takes a second id, not a ${at}.`);
    return { ...rest, inference: inferences[at] };
  }
  if ('assemblyOrigin' in given) return { assemblyOrigin: `ORIGIN_${given.assemblyOrigin.toUpperCase()}` as 'ORIGIN_X' | 'ORIGIN_Y' | 'ORIGIN_Z' };
  return given;
}
const planConnector = (given: z.infer<typeof connector>): PlannedConnector => ('connector' in given ? given : planPlace(given));

// Settings as packages give them, in millimeters and degrees, as Onshape's expressions with units.
function planSettings(
  given: { type?: keyof typeof mateTypes } & Partial<
    Record<keyof typeof mateSettings | keyof typeof tangentSettings | keyof typeof connectorSettings, unknown>
  >,
): PlannedSettings {
  const s = given as z.infer<z.ZodObject<typeof mateSettings & typeof tangentSettings & typeof connectorSettings>> & { type?: keyof typeof mateTypes };
  const planned: PlannedSettings = {};
  if (s.type !== undefined) planned.type = mateTypes[s.type];
  if (s.flip !== undefined) planned.flip = s.flip;
  if (s.reorient !== undefined) planned.reorient = reorients[s.reorient];
  if (s.offset !== undefined) planned.offset = [mm(s.offset[0]), mm(s.offset[1]), mm(s.offset[2])];
  if (s.rotation !== undefined) planned.rotation = s.rotation === null ? null : { axis: about(s.rotation.axis), angle: deg(s.rotation.angle) };
  if (s.limits !== undefined) {
    const each = (l: z.infer<typeof limit> | undefined, unit: (value: number) => string): PlannedLimit | undefined => {
      if (l === undefined) return undefined;
      if (typeof l.min === 'number' && typeof l.max === 'number' && l.min > l.max)
        throw new Unplannable(`: a limit's min, ${l.min}, is more than its max, ${l.max}.`);
      const out: PlannedLimit = {};
      if (l.min !== undefined) out.min = l.min === null ? null : unit(l.min);
      if (l.max !== undefined) out.max = l.max === null ? null : unit(l.max);
      return out;
    };
    if (s.limits === null) planned.limits = null;
    else {
      const limits: NonNullable<PlannedSettings['limits']> = {};
      for (const axis of ['x', 'y', 'z'] as const) {
        const l = each(s.limits[axis], mm);
        if (l) limits[axis] = l;
      }
      const angle = each(s.limits.angle, deg);
      if (angle) limits.angle = angle;
      if (s.limits.cone !== undefined) limits.cone = deg(s.limits.cone);
      planned.limits = limits;
    }
  }
  if (s.propagate !== undefined) planned.propagate = s.propagate;
  if (s.align !== undefined) planned.align = s.align;
  if (s.between !== undefined) planned.between = s.between;
  return planned;
}

function planOne(change: unknown): PlannedAssemblyChange {
  const c = parseChange(kinds, change);
  if ('insert' in c) {
    const { at, onto, ...rest } = c.insert;
    if (at && onto) throw new Unplannable(': give an insert at or onto, not both.');
    if (typeof rest.from === 'object' && 'standard' in rest.from && rest.part !== undefined)
      throw new Unplannable(': standard content is inserted whole, with no part.');
    return { insert: { ...rest, at: meters(at ?? [0, 0, 0]), ...(onto ? { onto: planConnector(onto) } : {}) } };
  }
  if ('replace' in c && typeof c.with.from === 'object' && 'standard' in c.with.from && c.with.part !== undefined)
    throw new Unplannable(': standard content is inserted whole, with no part.');
  if ('mate' in c) {
    const m = c.mate;
    const { name: mateName, ref } = m;
    const named = { ...(mateName ? { name: mateName } : {}), ...(ref ? { ref } : {}) };
    if (m.type === 'width') {
      const { tab, width } = m;
      return {
        mate: { type: 'WIDTH', tab: [planConnector(tab[0]), planConnector(tab[1])], width: [planConnector(width[0]), planConnector(width[1])], ...named },
      };
    }
    const [first, second] = m.between;
    if (JSON.stringify(first) === JSON.stringify(second)) throw new Unplannable(': a mate joins two different connectors.');
    if (m.type === 'tangent') {
      const { type: _type, between, name: _name, ref: _ref, ...settings } = m;
      return { mate: { type: 'TANGENT', between, ...named, settings: planSettings(settings) } };
    }
    const { type, between, name: _name, ref: _ref, ...settings } = m;
    return { mate: { type: mateTypes[type], between: [planConnector(between[0]), planConnector(between[1])], ...named, settings: planSettings(settings) } };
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
    const { on, name: connectorName, ref, ...settings } = c.connector;
    return {
      connector: {
        on: typeof on === 'string' ? { origin: on } : planConnector(on),
        ...(connectorName ? { name: connectorName } : {}),
        ...(ref ? { ref } : {}),
        settings: planSettings(settings),
      },
    };
  }
  if ('edit' in c && 'settings' in c) return { edit: c.edit, settings: planSettings(c.settings) };
  if ('edit' in c) return { edit: c.edit, parameters: planParameters(c.parameters) };
  if ('move' in c && 'to' in c) return { move: c.move, to: meters(c.to) };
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
