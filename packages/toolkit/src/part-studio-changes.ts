import { z } from 'zod';

// The changes a package asks for with `cadflow.partStudio.change`, as packages write them (the
// types are in packages/api/cadflow.d.ts), checked where they enter and turned into a plan in
// Onshape's own terms, which onshape-changes.ts sends. Nothing here needs Onshape's page, so what a
// package can ask for is checked before anything is sent.

/** Onshape's ids of the default planes. */
const planes = { top: 'JDC', front: 'JCC', right: 'JEC' } as const;

/**
 * Geometry, as a plan names it: Onshape's ids, or every region of a sketch by its feature id or ref.
 * A feature, by its id or ref, goes in a feature list such as a pattern's.
 */
type PlannedGeometry = { ids: string[] } | { sketchRegions: string } | { feature: string };
/**
 * A parameter's value before the page knows the parameter's kind: a check box, text, a list of
 * geometry or features, a lookup table's choices such as a hole's size, or an array's items, each
 * with its own parameters.
 */
export type PlannedValue = { boolean: boolean } | { text: string } | { geometry: PlannedGeometry[] } | { lookup: Record<string, ConfigurationValue> } | { items: Record<string, PlannedValue>[] };
type PlannedEntity =
  | { line: string; x: number; y: number; dx: number; dy: number; length: number; construction: boolean }
  | { circle: string; x: number; y: number; radius: number; construction: boolean }
  // Its circle starts at the arc's start, in the direction dirX, dirY from the center, and the arc
  // runs from there through sweep radians, clockwise for a clockwise arc.
  | { arc: string; x: number; y: number; radius: number; dirX: number; dirY: number; sweep: number; clockwise: boolean; construction: boolean }
  | { point: string; x: number; y: number; construction: boolean }
  | { ellipse: string; x: number; y: number; radius: number; minorRadius: number; dirX: number; dirY: number; construction: boolean };
/**
 * What Onshape's own sketch tools draw, since they work out what the sketch's message needs. The
 * tools pick their entities' ids, so these take no name.
 */
type PlannedTool =
  | { spline: [number, number][]; closed: boolean; construction: boolean }
  | { slot: string; width: number; construction: boolean }
  | { text: string; at: [number, number]; height: number; font: string; construction: boolean };
/** A constraint by Onshape's name for its type, between the entities or points it names. */
interface PlannedConstraint {
  id: string;
  type: ConstraintType;
  first: string;
  second?: string;
  value?: string;
  direction?: 'MINIMUM' | 'HORIZONTAL' | 'VERTICAL';
}
type ConstraintType = 'COINCIDENT' | 'PARALLEL' | 'VERTICAL' | 'HORIZONTAL' | 'PERPENDICULAR' | 'CONCENTRIC' | 'TANGENT' | 'EQUAL' | 'LENGTH' | 'DISTANCE' | 'RADIUS' | 'FIX' | 'DIAMETER';
/** A tab in a version of another document, by Onshape's ids. */
export interface OtherDocumentTab {
  documentId: string;
  versionId: string;
  elementId: string;
}
export type PlannedChange =
  | { insert: { from: string | OtherDocumentTab; part: string; configuration?: Record<string, ConfigurationValue>; name?: string; ref?: string } }
  | { add: { type: string; from?: string; name?: string; ref?: string; parameters: Record<string, PlannedValue> } }
  | { sketch: { plane: { ids: string[] }; name?: string; ref?: string; entities: PlannedEntity[]; tools: PlannedTool[]; constraints: PlannedConstraint[] } }
  | { edit: string; parameters: Record<string, PlannedValue> }
  | { rename: string; name: string }
  | { move: string; after: string | null }
  | { move: string; into: string }
  | { suppress: string; suppressed: boolean }
  | { delete: string }
  | { variable: string; expression: string }
  | { deleteVariable: string }
  | { part: string; name?: string; material?: PlannedMaterial; color?: [number, number, number]; opacity?: number; hidden?: boolean }
  | { folder: { name: string; holds: string[]; ref?: string } }
  | { unpack: string }
  | { addInput: PlannedInput }
  | { addOption: string; name: string }
  | { renameInput: string; name: string }
  | { deleteInput: string }
  | { configuration: Record<string, ConfigurationValue> }
  | { passThrough: string; to: string }
  | { useVariableStudio: string };
/**
 * A material of the package's own, in kilograms per cubic meter, one copied from another part, or
 * one from a material library by its name: Onshape's own library when `library` is null.
 */
type PlannedMaterial = { custom: { name: string; density: number } } | { from: string } | { library: { name: string; library: string | null } };

const id = z.string().min(1).max(200);
const name = z.string().min(1).max(200);
// Onshape's ids of documents, versions and tabs are 24 hex digits.
const onshapeId = z.string().regex(/^[0-9a-f]{24}$/, "an Onshape id is 24 digits and letters a to f, as in the tab's address");
/** A tab of this document by its name or id, or a tab in a version of another document by Onshape's ids. */
export const insertFrom = z.union([name, z.strictObject({ documentId: onshapeId, versionId: onshapeId, elementId: onshapeId })], {
  error: "give a tab of this document by its name or id, or a tab in a version of another document as { documentId, versionId, elementId }, the ids in that version's address",
});
const point = z.tuple([z.number().finite(), z.number().finite()]);
const expression = z.string().min(1).max(500);
const variableName = name.refine((given) => !given.startsWith('#'), 'name a variable without its #, such as width');
const geometry = z.union([z.strictObject({ plane: z.enum(['top', 'front', 'right']) }), z.strictObject({ id }), z.strictObject({ sketchRegions: id })]);
const key = z.string().min(1).max(200);
/**
 * The value a configuration input is set to: a list's option by its id or name, a checkbox's true or
 * false, a text's text, or a quantity's expression such as `'12.5 in'`, or a number in the input's
 * own units.
 */
export type ConfigurationValue = string | number | boolean;

/** A configuration input to add: a list with its options, a checkbox, text, or a number with its range. */
type PlannedInput = { name: string; ref?: string } & (
  | { options: string[] }
  | { type: 'checkbox'; default: boolean }
  | { type: 'text'; default: string }
  | { type: 'length' | 'angle' | 'integer' | 'real'; default: number; min: number; max: number; units: string }
);
const numberKinds = ['length', 'angle', 'integer', 'real'] as const;
const unitsOf = { length: ['millimeter', 'centimeter', 'meter', 'inch', 'foot', 'yard'], angle: ['degree', 'radian'] } as const;
export const configurationValue = z.union([z.string().max(200), z.number().finite(), z.boolean()]);
export const configuration = z.record(key, configurationValue).refine((values) => Object.keys(values).length <= 100, 'at most 100 inputs');
// A value with no items in it: what an array's item holds in each of its parameters.
const plain = z.union([
  z.boolean(),
  z.string().max(2000),
  z.array(z.union([geometry, z.strictObject({ feature: id })])).max(500),
  z.record(key, configurationValue).refine((choices) => Object.keys(choices).length <= 100, 'at most 100 choices'),
]);
const fewer = (most: number) => (record: object) => Object.keys(record).length <= most;
const value = z.union([plain, z.array(z.record(key, plain).refine(fewer(200), 'at most 200 parameters in an item')).max(500)]);
export const parameters = z.record(key, value).refine(fewer(200), 'at most 200 parameters');

const entity = z.union([
  z.strictObject({ line: id, from: point, to: point, construction: z.boolean().optional() }),
  z.strictObject({ circle: id, center: point, radius: z.number().finite().positive(), construction: z.boolean().optional() }),
  z.strictObject({ rectangle: id, from: point, to: point }),
  z.strictObject({ arc: id, center: point, from: point, to: point, radius: z.number().finite().positive().optional(), clockwise: z.boolean().optional(), construction: z.boolean().optional() }),
  z.strictObject({ point: id, at: point, construction: z.boolean().optional() }),
  z.strictObject({ ellipse: id, center: point, radius: z.number().finite().positive(), minorRadius: z.number().finite().positive(), angle: z.number().finite().optional(), construction: z.boolean().optional() }),
  z.strictObject({ spline: z.array(point).min(2, 'A spline goes through at least 2 points.').max(100), closed: z.boolean().optional(), construction: z.boolean().optional() }),
  z.strictObject({ slot: id, width: z.number().finite().positive(), construction: z.boolean().optional() }),
  z.strictObject({ text: z.string().min(1).max(500), at: point, height: z.number().finite().positive(), font: z.string().min(1).optional(), construction: z.boolean().optional() }),
]);
const pair = z.tuple([id, id]);
const constraint = z.union([
  z.strictObject({ coincident: pair }),
  z.strictObject({ parallel: pair }),
  z.strictObject({ perpendicular: pair }),
  z.strictObject({ equal: pair }),
  z.strictObject({ concentric: pair }),
  z.strictObject({ tangent: pair }),
  z.strictObject({ horizontal: id }),
  z.strictObject({ vertical: id }),
  z.strictObject({ fix: id }),
  z.strictObject({ length: id, value: expression }),
  z.strictObject({ radius: id, value: expression }),
  z.strictObject({ diameter: id, value: expression }),
  z.strictObject({ distance: pair, value: expression, direction: z.enum(['minimum', 'horizontal', 'vertical']).optional() }),
]);

// One schema per kind of change, picked by the key the change has, so a mistake is named precisely.
const kinds = {
  add: z.strictObject({ add: z.strictObject({ type: name, from: z.string().min(1).max(500).nullable().optional(), name: name.optional(), ref: id.optional(), parameters: parameters.optional() }) }),
  sketch: z.strictObject({
    sketch: z.strictObject({ on: geometry, name: name.optional(), ref: id.optional(), entities: z.array(entity).max(500), constraints: z.array(constraint).max(1000).optional() }),
  }),
  edit: z.strictObject({ edit: id, parameters }),
  rename: z.strictObject({ rename: id, name }),
  move: z.union([z.strictObject({ move: id, after: id.nullable() }), z.strictObject({ move: id, into: id })]),
  suppress: z.strictObject({ suppress: id }),
  unsuppress: z.strictObject({ unsuppress: id }),
  delete: z.strictObject({ delete: id }),
  part: z.strictObject({
    part: id,
    name: name.optional(),
    material: z.union([z.strictObject({ name, density: z.number().finite().positive() }), z.strictObject({ from: id }), z.strictObject({ name, library: name.optional() })]).optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a color is #rrggbb, such as #ff0000').optional(),
    opacity: z.number().min(0).max(1).optional(),
    hidden: z.boolean().optional(),
  }),
  folder: z.strictObject({ folder: z.strictObject({ name, holds: z.array(id).min(1).max(500), ref: id.optional() }) }),
  unpack: z.strictObject({ unpack: id }),
  addVariable: z.strictObject({ addVariable: z.strictObject({ name: variableName, expression, type: z.enum(['length', 'angle', 'number', 'any']).optional(), ref: id.optional() }) }),
  setVariable: z.strictObject({ setVariable: variableName, expression }),
  deleteVariable: z.strictObject({ deleteVariable: variableName }),
  addInput: z.strictObject({
    addInput: z.strictObject({
      name,
      options: z.array(name).min(1).max(100).optional(),
      type: z.enum(['list', 'checkbox', 'text', ...numberKinds]).optional(),
      default: z.union([z.string().max(200), z.number().finite(), z.boolean()]).optional(),
      min: z.number().finite().optional(),
      max: z.number().finite().optional(),
      units: z.enum([...unitsOf.length, ...unitsOf.angle]).optional(),
      ref: id.optional(),
    }),
  }),
  addOption: z.strictObject({ addOption: id, name }),
  renameInput: z.strictObject({ renameInput: id, name }),
  deleteInput: z.strictObject({ deleteInput: id }),
  configuration: z.strictObject({ configuration: z.record(id, configurationValue).refine((values) => Object.keys(values).length > 0, 'name at least one input and its value') }),
  passThrough: z.strictObject({ passThrough: id, to: id }),
  useVariableStudio: z.strictObject({ useVariableStudio: name }),
  insert: z.strictObject({ insert: z.strictObject({ from: insertFrom, part: name, configuration: configuration.optional(), name: name.optional(), ref: id.optional() }) }),
};
/** The keys that name a kind of change, one of which each change has. */
export const partStudioKinds = Object.keys(kinds);
const mostChanges = 100;

/** Thrown with the end of the message that follows "Change <n>". */
export class Unplannable extends Error {}
const about = (text: string) => new Unplannable(`: ${text}`);

const meters = (mm: number) => mm / 1000;
const constraintTypes = {
  coincident: 'COINCIDENT',
  parallel: 'PARALLEL',
  perpendicular: 'PERPENDICULAR',
  equal: 'EQUAL',
  concentric: 'CONCENTRIC',
  tangent: 'TANGENT',
  horizontal: 'HORIZONTAL',
  vertical: 'VERTICAL',
  fix: 'FIX',
  length: 'LENGTH',
  radius: 'RADIUS',
  diameter: 'DIAMETER',
  distance: 'DISTANCE',
} as const satisfies Record<string, ConstraintType>;

function planGeometry(given: z.infer<typeof geometry> | { feature: string }): PlannedGeometry {
  if ('feature' in given) return { feature: given.feature };
  if ('plane' in given) return { ids: [planes[given.plane]] };
  if ('id' in given) return { ids: [given.id] };
  return { sketchRegions: given.sketchRegions };
}

/**
 * The schema to check a change with: for a kind with several forms, such as a move, the form whose
 * fields the change has, so a mistake names its field rather than failing every form at once.
 */
function formOf<T extends z.ZodType>(schema: T, change: object): T {
  if (!(schema instanceof z.ZodUnion)) return schema;
  const forms = schema.options as z.ZodObject[];
  const keys = Object.keys(change);
  const fits = (form: z.ZodObject) => keys.filter((key) => key in form.shape).length;
  return (forms.find((form) => keys.every((key) => key in form.shape)) ?? forms.reduce((best, form) => (fits(form) > fits(best) ? form : best))) as unknown as T;
}

// A list is geometry or features when it is a valid list of them, and an array's items otherwise:
// a misspelled plane is then an item, which a selection refuses before anything is sent.
const geometryList = z.array(z.union([geometry, z.strictObject({ feature: id })]));
function planValue(v: z.infer<typeof value>): PlannedValue {
  if (typeof v === 'boolean') return { boolean: v };
  if (typeof v === 'string') return { text: v };
  if (!Array.isArray(v)) return { lookup: v };
  const list = geometryList.safeParse(v);
  if (list.success) return { geometry: list.data.map(planGeometry) };
  return { items: (v as Record<string, z.infer<typeof plain>>[]).map((item) => Object.fromEntries(Object.entries(item).map(([k, inner]) => [k, planValue(inner)]))) };
}

export function planParameters(given: z.infer<typeof parameters> | undefined): Record<string, PlannedValue> {
  return Object.fromEntries(Object.entries(given ?? {}).map(([k, v]) => [k, planValue(v)]));
}

function planInput(given: z.infer<typeof kinds.addInput>['addInput']): PlannedInput {
  const { name: input, options, type = options ? 'list' : undefined, ref } = given;
  const base = { name: input, ...(ref ? { ref } : {}) };
  const only = (kind: string, allowed: string[]) => {
    const extra = (['options', 'default', 'min', 'max', 'units'] as const).find((key) => given[key] !== undefined && !allowed.includes(key));
    if (extra) throw about(`${extra} is not for a ${kind} input.`);
  };
  if (type === undefined) throw about(`give the input ${input} its options for a list, or a type: checkbox, text, length, angle, integer or real.`);
  if (type === 'list') {
    if (!options) throw about(`a list input takes its options, such as options: ['Small', 'Large'].`);
    only('list', ['options']);
    const doubled = options.find((option, i) => options.indexOf(option) !== i);
    if (doubled !== undefined) throw about(`the input ${input} has two options named ${doubled}.`);
    return { ...base, options };
  }
  if (type === 'checkbox') {
    only('checkbox', ['default']);
    if (given.default !== undefined && typeof given.default !== 'boolean') throw about('a checkbox input defaults to true or false.');
    return { ...base, type, default: given.default === true };
  }
  if (type === 'text') {
    only('text', ['default']);
    if (given.default !== undefined && typeof given.default !== 'string') throw about('a text input defaults to text.');
    return { ...base, type, default: given.default ?? '' };
  }
  only(type, ['default', 'min', 'max', ...(type === 'length' || type === 'angle' ? ['units'] : [])]);
  const { default: start, min, max } = given;
  if (typeof start !== 'number' || min === undefined || max === undefined) throw about(`a ${type} input takes a default, a min and a max, as numbers${type === 'length' || type === 'angle' ? ' in its units' : ''}.`);
  if (!(min <= start && start <= max)) throw about(`the default of ${input} is between its min and max.`);
  if (type === 'integer' && ![start, min, max].every(Number.isInteger)) throw about(`an integer input's default, min and max are whole numbers.`);
  const units = type === 'length' || type === 'angle' ? (given.units ?? unitsOf[type][0]) : '';
  if (units && !(unitsOf[type as 'length' | 'angle'] as readonly string[]).includes(units)) throw about(`a ${type} input's units are ${unitsOf[type as 'length' | 'angle'].join(', ')}.`);
  return { ...base, type, default: start, min, max, units };
}

function line(lineId: string, from: [number, number], to: [number, number], construction: boolean): PlannedEntity {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const length = Math.hypot(dx, dy);
  if (length === 0) throw about(`line ${lineId} starts and ends at the same point.`);
  return { line: lineId, x: meters(from[0]), y: meters(from[1]), dx: dx / length, dy: dy / length, length: meters(length), construction };
}

function planSketch(given: z.infer<typeof kinds.sketch>['sketch']): Extract<PlannedChange, { sketch: unknown }>['sketch'] {
  if (!('plane' in given.on) && !('id' in given.on)) throw about('a sketch goes on a plane or a face, such as { plane: "top" } or { id: "JHK" }.');
  const entities: PlannedEntity[] = [];
  const tools: PlannedTool[] = [];
  const constraints: PlannedConstraint[] = [];
  const at = (p: [number, number]): [number, number] => [meters(p[0]), meters(p[1])];
  for (const e of given.entities) {
    const construction = 'construction' in e ? (e.construction ?? false) : false;
    if ('line' in e) entities.push(line(e.line, e.from, e.to, construction));
    else if ('circle' in e) entities.push({ circle: e.circle, x: meters(e.center[0]), y: meters(e.center[1]), radius: meters(e.radius), construction });
    else if ('arc' in e) entities.push(arc(e.arc, e.center, e.from, e.to, e.radius, e.clockwise ?? false, construction));
    else if ('point' in e) entities.push({ point: e.point, x: meters(e.at[0]), y: meters(e.at[1]), construction });
    else if ('ellipse' in e) {
      if (e.minorRadius > e.radius) throw about(`ellipse ${e.ellipse} has a minor radius larger than its radius. Give the larger as radius, and turn it with angle.`);
      const angle = ((e.angle ?? 0) * Math.PI) / 180;
      entities.push({ ellipse: e.ellipse, x: meters(e.center[0]), y: meters(e.center[1]), radius: meters(e.radius), minorRadius: meters(e.minorRadius), dirX: Math.cos(angle), dirY: Math.sin(angle), construction });
    } else if ('spline' in e) {
      const [first, last] = [e.spline[0]!, e.spline.at(-1)!];
      if (e.spline.some((p, i) => i > 0 && p[0] === e.spline[i - 1]![0] && p[1] === e.spline[i - 1]![1])) throw about('A spline goes through the same point twice in a row.');
      if ((e.closed ?? false) && first[0] === last[0] && first[1] === last[1]) throw about('A closed spline joins its last point to its first: leave out the repeated first point at its end.');
      if ((e.closed ?? false) && e.spline.length < 3) throw about('A closed spline goes through at least 3 points.');
      tools.push({ spline: e.spline.map(at), closed: e.closed ?? false, construction });
    } else if ('slot' in e) tools.push({ slot: e.slot, width: meters(e.width), construction });
    else if ('text' in e) tools.push({ text: e.text, at: at(e.at), height: meters(e.height), font: e.font ?? 'OpenSans-Regular.ttf', construction });
    else {
      // Four lines round the rectangle, joined at the corners, as Onshape's own rectangle tool draws it.
      const [x1, x2] = [Math.min(e.from[0], e.to[0]), Math.max(e.from[0], e.to[0])];
      const [y1, y2] = [Math.min(e.from[1], e.to[1]), Math.max(e.from[1], e.to[1])];
      if (x1 === x2 || y1 === y2) throw about(`rectangle ${e.rectangle} has no width or no height.`);
      const r = e.rectangle;
      entities.push(line(`${r}.bottom`, [x1, y1], [x2, y1], false), line(`${r}.right`, [x2, y1], [x2, y2], false), line(`${r}.top`, [x2, y2], [x1, y2], false), line(`${r}.left`, [x1, y2], [x1, y1], false));
      const sides = ['bottom', 'right', 'top', 'left'];
      sides.forEach((side, i) => constraints.push({ id: `${r}.corner${i + 1}`, type: 'COINCIDENT', first: `${r}.${side}.end`, second: `${r}.${sides[(i + 1) % 4]}.start` }));
      constraints.push(
        { id: `${r}.level1`, type: 'HORIZONTAL', first: `${r}.bottom` },
        { id: `${r}.level2`, type: 'HORIZONTAL', first: `${r}.top` },
        { id: `${r}.upright1`, type: 'VERTICAL', first: `${r}.right` },
        { id: `${r}.upright2`, type: 'VERTICAL', first: `${r}.left` },
      );
    }
  }
  // What a constraint may name: each entity, and the points Onshape gives it.
  const names = new Set<string>();
  const parts = (e: PlannedEntity): [string, string[]] =>
    'line' in e ? [e.line, ['', '.start', '.end']] : 'arc' in e ? [e.arc, ['', '.start', '.end', '.center']] : 'point' in e ? [e.point, ['']] : 'circle' in e ? [e.circle, ['', '.center']] : [e.ellipse, ['', '.center']];
  for (const entityId of entities.map((e) => parts(e)[0])) {
    if (names.has(entityId)) throw about(`two sketch entities are named ${entityId}.`);
    if (entityId.startsWith('cadflow.')) throw about(`${entityId} starts with cadflow., which cadflow keeps for the constraints it names.`);
    names.add(entityId);
  }
  for (const e of entities) {
    const [entityId, points] = parts(e);
    for (const point of points.filter(Boolean)) {
      if (names.has(entityId + point)) throw about(`${entityId + point} names both an entity and a point of ${entityId}. Give the entity another name.`);
      names.add(entityId + point);
    }
  }
  for (const t of tools) {
    if ('slot' in t && !entities.some((e) => ('line' in e && e.line === t.slot) || ('arc' in e && e.arc === t.slot))) {
      throw about(`A slot goes around ${t.slot}, which is no line or arc of the sketch. Draw the slot's path as a line or arc, often a construction one, and name it.`);
    }
  }
  (given.constraints ?? []).forEach((c, index) => {
    const key = Object.keys(c).find((k) => k in constraintTypes) as keyof typeof constraintTypes;
    const named = (c as Record<string, unknown>)[key] as string | [string, string];
    const [first, second] = Array.isArray(named) ? named : [named];
    for (const ref of [first, second]) {
      if (ref !== undefined && !names.has(ref)) {
        throw about(`constraint ${index + 1} names ${ref}, which is not in the sketch. Name an entity, or a point such as line.start, arc.end or circle.center.`);
      }
    }
    // An id no entity a package names is likely to have.
    const planned: PlannedConstraint = { id: `cadflow.c${index + 1}`, type: constraintTypes[key], first: first! };
    if (second !== undefined) planned.second = second;
    if ('value' in c) planned.value = c.value;
    if (key === 'length') planned.direction = 'MINIMUM';
    if ('distance' in c) planned.direction = (c.direction ?? 'minimum').toUpperCase() as PlannedConstraint['direction'];
    constraints.push(planned);
  });
  const plane = planGeometry(given.on) as { ids: string[] };
  return { plane, ...(given.ref ? { ref: given.ref } : {}), ...(given.name ? { name: given.name } : {}), entities, tools, constraints };
}

function arc(arcId: string, center: [number, number], from: [number, number], to: [number, number], radius: number | undefined, clockwise: boolean, construction: boolean): PlannedEntity {
  const [fx, fy, tx, ty] = [from[0] - center[0], from[1] - center[1], to[0] - center[0], to[1] - center[1]];
  if (Math.hypot(fx, fy) === 0) throw about(`arc ${arcId} starts at its center.`);
  if (Math.hypot(tx, ty) === 0) throw about(`arc ${arcId} ends at its center.`);
  // The arc's circle starts at its start, so the arc runs from 0 to the angle it sweeps, counted
  // clockwise for a clockwise one.
  const [cross, dot] = [fx * ty - fy * tx, fx * tx + fy * ty];
  // Rounding leaves a start and end in one direction a hair apart, which is no arc either.
  if (Math.abs(cross) <= 1e-9 * Math.hypot(fx, fy) * Math.hypot(tx, ty) && dot > 0) throw about(`arc ${arcId} starts and ends at the same angle. Draw a circle instead.`);
  let sweep = Math.atan2(clockwise ? -cross : cross, dot);
  if (sweep < 0) sweep += 2 * Math.PI;
  const length = Math.hypot(fx, fy);
  return { arc: arcId, x: meters(center[0]), y: meters(center[1]), radius: meters(radius ?? length), dirX: fx / length, dirY: fy / length, sweep, clockwise, construction };
}

/** Checks a change against the form of the one kind it names, and answers what that form read. */
export function parseChange<K extends Record<string, z.ZodType>>(kinds: K, change: unknown): z.infer<K[keyof K]> {
  const names = Object.keys(kinds);
  const present = typeof change === 'object' && change !== null && !Array.isArray(change) ? names.filter((k) => Object.hasOwn(change, k)) : [];
  if (present.length !== 1) throw new Unplannable(` must have one of ${names.slice(0, -1).join(', ')} or ${names.at(-1)}.`);
  const parsed = formOf(kinds[present[0]!]!, change as object).safeParse(change);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new Unplannable(`, ${issue.path.join('.')}: ${issue.message}`);
  }
  return parsed.data as z.infer<K[keyof K]>;
}

/**
 * Plans a step's changes, each with `planOne`, as one list of at most a hundred whose refs differ.
 * A mistake answers `invalid-args`, naming the change by its place in the list and the field.
 */
export function planStep<P>(
  name: string,
  example: string,
  changes: unknown,
  planOne: (change: unknown) => P,
  refOf: (planned: P) => string | undefined,
): { plan: P[] } | { error: { code: 'invalid-args'; message: string } } {
  const invalid = (message: string) => ({ error: { code: 'invalid-args' as const, message } });
  if (!Array.isArray(changes)) return invalid(`Give ${name} a list of changes, such as ${example}.`);
  if (changes.length === 0) return invalid(`Give ${name} at least one change.`);
  if (changes.length > mostChanges) return invalid(`Give ${name} at most ${mostChanges} changes at once.`);
  const plan: P[] = [];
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

function planOne(change: unknown): PlannedChange {
  const c = parseChange(kinds, change);
  // A from of null is Onshape's own, as featureTypes gives it.
  if ('add' in c) return { add: { type: c.add.type, ...(c.add.from !== undefined ? { from: c.add.from ?? '' } : {}), ...(c.add.name ? { name: c.add.name } : {}), ...(c.add.ref ? { ref: c.add.ref } : {}), parameters: planParameters(c.add.parameters) } };
  if ('sketch' in c) return { sketch: planSketch(c.sketch) };
  if ('edit' in c) return { edit: c.edit, parameters: planParameters(c.parameters) };
  if ('suppress' in c) return { suppress: c.suppress, suppressed: true };
  if ('unsuppress' in c) return { suppress: c.unsuppress, suppressed: false };
  if ('part' in c) return planPart(c);
  // A variable is a Variable feature: its type picks the parameter that holds its expression.
  if ('addVariable' in c) {
    const { name: variable, expression: text, type = 'length', ref } = c.addVariable;
    return { add: { type: 'assignVariable', ...(ref ? { ref } : {}), parameters: { variableType: { text: type.toUpperCase() }, name: { text: variable }, [`${type}Value`]: { text } } } };
  }
  if ('setVariable' in c) return { variable: c.setVariable, expression: c.expression };
  if ('addInput' in c) return { addInput: planInput(c.addInput) };
  // The rest are planned as they were written.
  return c;
}

function planMaterial(given: NonNullable<z.infer<typeof kinds.part>['material']>): PlannedMaterial {
  if ('from' in given) return { from: given.from };
  if ('density' in given) return { custom: given };
  return { library: { name: given.name, library: given.library ?? null } };
}

// Onshape keeps a color as three bytes and its opacity as one, from 0 to 255.
function planPart(c: z.infer<typeof kinds.part>): PlannedChange {
  const { part, material, color, opacity, hidden } = c;
  // Onshape keeps a part's name without spaces around it.
  const newName = c.name?.trim();
  if (newName === '') throw about('give a part a name that is not only spaces.');
  if (newName === undefined && material === undefined && color === undefined && opacity === undefined && hidden === undefined) throw about('give a part change at least one of name, material, color, opacity or hidden.');
  return {
    part,
    ...(newName !== undefined ? { name: newName } : {}),
    ...(material ? { material: planMaterial(material) } : {}),
    ...(color ? { color: [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)) as [number, number, number] } : {}),
    ...(opacity !== undefined ? { opacity: Math.round(opacity * 255) } : {}),
    ...(hidden !== undefined ? { hidden } : {}),
  };
}

/**
 * Checks a step's changes as a package wrote them and plans them in Onshape's terms. A mistake
 * answers `invalid-args`, naming the change by its place in the list and the field.
 */
export function planChanges(changes: unknown): { plan: PlannedChange[] } | { error: { code: 'invalid-args'; message: string } } {
  return planStep('partStudio.change', '[{ add: { type: "extrude" } }]', changes, planOne, (planned) =>
    'add' in planned ? planned.add.ref : 'insert' in planned ? planned.insert.ref : 'sketch' in planned ? planned.sketch.ref : 'folder' in planned ? planned.folder.ref : 'addInput' in planned ? planned.addInput.ref : undefined,
  );
}
