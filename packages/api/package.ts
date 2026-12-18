// The "cadflow" module a package written in TypeScript imports. `command` declares a command, and
// the fields say what it takes and answers. `cadflow build` reads the declarations to write the
// manifest, then bundles this module with the package's code, where the same declarations hand
// cadflow each command's code. Your editor reads this file through the tsconfig `paths` the starter
// writes.
import type { EdgeRef, Length as LengthData, LengthUnit, LiveState, Observation, Place, Proposal, ScreenNode, SelectedEdgeLengths } from './cadflow.d.ts';

// oxlint-disable-next-line cadflow/no-barrel-files -- a package's code imports only "cadflow", so the types its declarations name come from it too
export type { EdgeRef, LiveState, Observation, Proposal } from './cadflow.d.ts';

/** What kind of value a field holds, as the manifest writes it: a small part of JSON Schema. */
export interface ValueType {
  type: 'string' | 'number' | 'integer' | 'boolean' | 'null' | 'array' | 'object';
  description?: string;
  enum?: (string | number)[];
  minimum?: number;
  maximum?: number;
  items?: ValueType;
  properties?: Record<string, ValueType>;
  required?: string[];
  format?: 'positive-length';
}

/**
 * One value a command takes or answers. `Optional` is true for a field a caller may leave out
 * that has no default, so `run` gets it as possibly `undefined`.
 */
export interface Field<T, Optional extends boolean = false> {
  readonly type: ValueType;
  readonly default?: string | number | boolean;
  readonly optional: Optional;
  /** Never set. It carries the field's value type to `run`. */
  readonly value?: T;
  /** Turns the value as it arrives into what `run` gets, such as a length's text into a `Length`. */
  readonly decode?: (value: unknown) => T;
  /** For a `pick`: the edges it measures, which a key or the palette takes from the selection. */
  readonly picks?: EdgeList<unknown>;
  /** Set on a list or object with an edge list in it, which only an answer may hold. */
  readonly holdsEdges?: true;
}

type Fields = Record<string, Field<unknown, boolean>>;
type ValueOf<F> = F extends Field<infer T, boolean> ? T : never;
type Flat<T> = { -readonly [K in keyof T]: T[K] } & {};

/** The arguments `run` gets for a command's input fields. */
export type ArgsOf<F extends Fields> = Flat<
  // Only a field that is surely there is required: options chosen at run time make Field<T, boolean>.
  { [K in keyof F as F[K] extends Field<unknown, false> ? K : never]: ValueOf<F[K]> } & {
    [K in keyof F as F[K] extends Field<unknown, false> ? never : K]?: ValueOf<F[K]>;
  }
>;

interface Described {
  /** What the field means, for the form and the docs. */
  description?: string;
}
interface Leavable<T> extends Described {
  /** The value when a caller leaves the field out. */
  default?: T;
  /** Whether a caller may leave it out when it has no default. `run` then gets `undefined`. */
  optional?: boolean;
}
interface Bounded extends Leavable<number> {
  /** The smallest number allowed. */
  min?: number;
  /** The largest number allowed. */
  max?: number;
}
// Optional unless it has a default or `optional` is surely false, so options shared through a
// variable, whose `optional` is only a boolean, never claim a value is always there.
type IsOptional<O> = O extends { default: string | number | boolean }
  ? false
  : 'optional' extends keyof O
    ? [O['optional' & keyof O]] extends [false | undefined]
      ? false
      : true
    : false;

function field<T, O extends Leavable<unknown>>(type: ValueType, options: O | undefined): Field<T, IsOptional<O>> {
  const { description, default: value, optional } = options ?? {};
  return {
    type: description === undefined ? type : { ...type, description },
    ...(value === undefined ? {} : { default: value as string | number | boolean }),
    optional: (optional === true && value === undefined) as IsOptional<O>,
  };
}

/** A line of text. */
export function text<const O extends Leavable<string> = {}>(options?: O): Field<string, IsOptional<O>> {
  return field({ type: 'string' }, options);
}

const bounds = (options: Bounded | undefined) => ({
  ...(options?.min === undefined ? {} : { minimum: options.min }),
  ...(options?.max === undefined ? {} : { maximum: options.max }),
});

/** A number, with optional limits. */
export function number<const O extends Bounded = {}>(options?: O): Field<number, IsOptional<O>> {
  return field({ type: 'number', ...bounds(options) }, options);
}

/** A whole number, with optional limits. */
export function integer<const O extends Bounded = {}>(options?: O): Field<number, IsOptional<O>> {
  return field({ type: 'integer', ...bounds(options) }, options);
}

/** True or false. */
export function boolean<const O extends Leavable<boolean> = {}>(options?: O): Field<boolean, IsOptional<O>> {
  return field({ type: 'boolean' }, options);
}

/** One of a few texts, such as `choice(['top', 'front'])`. */
export function choice<const V extends string, const O extends Leavable<NoInfer<V>> = {}>(values: readonly [V, ...V[]], options?: O): Field<V, IsOptional<O>> {
  return field({ type: 'string', enum: [...values] }, options);
}

// cadflow fills in defaults only for a command's own input fields, so a default anywhere else would
// never apply. The build reports this error at its line.
function noDefaultsIn(fields: (Field<unknown, boolean> | undefined)[], where: string): void {
  if (fields.some((f) => f?.default !== undefined)) {
    throw new Error(`${where} cannot have a default: only a command's own input fields have defaults.`);
  }
}

// cadflow measures picks and reads lengths only in a command's own input fields: anywhere else `run`
// would get a length as text.
function onlyInInput(fields: (Field<unknown, boolean> | undefined)[], where: string): void {
  if (fields.some((f) => f !== undefined && (f.decode !== undefined || f.picks !== undefined))) {
    throw new Error(`${where} cannot be a positiveLength or a pick: only a command's own input fields are measured and read as lengths.`);
  }
}

// An edge list in the input would take lengths its caller made up, so only an answer holds one.
const edgesIn = (fields: Field<unknown, boolean>[]): { holdsEdges?: true } => (fields.some((f) => 'read' in f || f.holdsEdges) ? { holdsEdges: true } : {});

/** A list of values of one field, such as `list(number())`. A list and its item have no default. */
export function list<T, const O extends Leavable<never> = {}>(item: Field<T, boolean>, options?: O): Field<T[], IsOptional<O>> {
  noDefaultsIn([item], 'The item of list()');
  onlyInInput([item], 'The item of list()');
  return { ...field({ type: 'array', items: item.type }, options), ...edgesIn([item]) };
}

/** An object with fields of its own. Neither it nor its fields have a default. */
export function object<const F extends Fields, const O extends Leavable<never> = {}>(fields: F, options?: O): Field<ArgsOf<F>, IsOptional<O>> {
  noDefaultsIn(Object.values(fields), 'A field inside object()');
  onlyInInput(Object.values(fields), 'A field inside object()');
  return { ...field(objectType(fields), options), ...edgesIn(Object.values(fields)) };
}

function objectType(fields: Fields): ValueType {
  const entries = Object.entries(fields);
  // A pick is always there for run, but a key or the palette leaves it out for the selection.
  const required = entries.filter(([, f]) => !f.optional && !f.picks).map(([name]) => name);
  return { type: 'object', properties: Object.fromEntries(entries.map(([name, f]) => [name, f.type])), ...(required.length > 0 ? { required } : {}) };
}

/** Throws an error with a code cadflow passes to the command's caller as it is. */
function refuse(code: string, message: string): never {
  throw Object.assign(new Error(message), { code });
}

/**
 * A length as `run` gets it: plain data, `{ value, unit }`, that compares with another length in
 * any unit. Say which you mean: `lt` is strictly shorter, `le` shorter or the same. It compares as
 * `cadflow.lengths.compare` does, so only inside `run` or a panel, where `cadflow` is.
 */
export class Length implements LengthData {
  readonly value: number;
  readonly unit: LengthUnit;

  constructor(given: string | LengthData) {
    const { value, unit } = cadflow.lengths.parse(given);
    this.value = value;
    this.unit = unit;
    Object.freeze(this);
  }

  /** Whether it is shorter than `other`. */
  lt(other: string | LengthData): boolean {
    return cadflow.lengths.compare(this, other) < 0;
  }
  /** Whether it is shorter than `other` or the same length. */
  le(other: string | LengthData): boolean {
    return cadflow.lengths.compare(this, other) <= 0;
  }
  /** Whether it is longer than `other`. */
  gt(other: string | LengthData): boolean {
    return cadflow.lengths.compare(this, other) > 0;
  }
  /** Whether it is longer than `other` or the same length. */
  ge(other: string | LengthData): boolean {
    return cadflow.lengths.compare(this, other) >= 0;
  }
  /** Whether it is the same length as `other`, to the 12 significant figures cadflow measures to. */
  eq(other: string | LengthData): boolean {
    return cadflow.lengths.compare(this, other) === 0;
  }
  /** The same length in another unit. */
  to(unit: LengthUnit): Length {
    return new Length(cadflow.lengths.convert(this, unit));
  }
  toString(): string {
    return `${this.value} ${this.unit}`;
  }
}

/**
 * A length more than zero, given as text such as `2 mm` or `0.08 in`. `run` gets it as a `Length`.
 * @example
 * input: { under: positiveLength('2 mm') }
 */
export function positiveLength(defaultValue: string, options?: Described): Field<Length>;
export function positiveLength<const O extends Described & { optional?: boolean } = {}>(defaultValue?: undefined, options?: O): Field<Length, IsOptional<O>>;
export function positiveLength(defaultValue?: string, options?: Described & { optional?: boolean }): Field<Length, boolean> {
  const made = field<Length, Leavable<string>>(
    { type: 'string', format: 'positive-length' },
    { ...options, ...(defaultValue === undefined ? {} : { default: defaultValue }) },
  );
  return { ...made, decode: (value: unknown) => new Length(value as string) };
}

/** An edge as `run` gets it from an `edgeList`, with its length when the list measures one. */
export type Edge<M extends 'length' | undefined> = EdgeRef & (M extends 'length' ? { length: Length } : {});

const idType: ValueType = { type: 'string' };
// Each the same as cadflow's own, which the manifest checks a pick against.
const refType: ValueType = { type: 'object', properties: { id: idType, path: { type: 'array', items: idType } }, required: ['id'] };
const observationType: ValueType = {
  type: 'object',
  properties: {
    documentId: idType,
    workspaceId: idType,
    elementId: idType,
    place: { type: 'string', enum: ['partStudio', 'assembly'] },
    configuration: idType,
    microversion: idType,
  },
  required: ['documentId', 'workspaceId', 'elementId', 'place', 'configuration', 'microversion'],
};
const lengthType: ValueType = {
  type: 'object',
  properties: { value: { type: 'number' }, unit: { type: 'string', enum: ['mm', 'cm', 'm', 'in', 'ft', 'yd'] } },
  required: ['value', 'unit'],
};

/** The edges an `edgeList` read, and the model it read them against. */
export interface EdgesRead<E> {
  edges: E[];
  /** The model they were read against. */
  observation: Observation;
  /** What was selected that is not an edge, for a read of the selection. */
  skipped: { id: string; kind: string }[];
}

/**
 * A list of edges, as a command answers it, or as `pick` takes it. With `'length'`, each edge has
 * the length Onshape's Measure tool gives it.
 */
export interface EdgeList<E> extends Field<E[]> {
  /**
   * Reads the edges given, against the observation given, or else the selected ones. With
   * `'length'`, it measures each one, at most 100 in one read, and throws `incomplete` if one could
   * not be measured, naming the first few edges and why and counting the rest, so no edge is left
   * out unsaid. Without it, it measures
   * nothing and does not check that each is an edge: what the edges are for checks them. In page
   * code only, as in `run` or a panel's `read`.
   */
  read(edges?: EdgeRef[], observation?: Observation): Promise<EdgesRead<E>>;
}

const shown = 5;

// Edges taken without their lengths are found, never measured, so they are not held to what one
// Measure read takes: the selection in the model observed, or the edges named, in the model named.
// The same rule as the measured read: another tab is the wrong target, and the same tab changed is stale.
async function stillShows(was: Observation): Promise<void> {
  let now: Observation;
  try {
    now = await cadflow.model.observation();
  } catch (error) {
    // A tab that is no longer a Part Studio or an Assembly in a workspace is another tab.
    if ((error as { code?: string }).code === 'wrong-place')
      refuse('wrong-target', 'The tab on screen is no longer the one these edges were read in, so cadflow takes nothing else in its place.');
    throw error;
  }
  if (now.documentId !== was.documentId || now.workspaceId !== was.workspaceId || now.elementId !== was.elementId)
    refuse('wrong-target', 'The tab on screen is not the one these edges were read in, so cadflow takes nothing else in its place.');
  if (now.microversion !== was.microversion || now.configuration !== was.configuration)
    refuse('stale', 'The model changed, or another configuration shows, since these edges were read. Read them again.');
}

async function located(edges: EdgeRef[] | undefined, named: Observation | undefined): Promise<EdgesRead<EdgeRef>> {
  if (edges !== undefined && named) {
    await stillShows(named);
    return { edges, observation: named, skipped: [] };
  }
  const now = await cadflow.model.observation();
  if (edges !== undefined) return { edges, observation: now, skipped: [] };
  const items = (await cadflow.selection.items()) as { kind: string; id: string; path?: string[] }[];
  // The selection belongs to the model observed only if nothing changed while it was read.
  await stillShows(now);
  return {
    edges: items.filter((item) => item.kind === 'edge').map(({ id, path }) => (path ? { id, path } : { id })),
    observation: now,
    skipped: items.filter((item) => item.kind !== 'edge').map(({ id, kind }) => ({ id, kind })),
  };
}

/**
 * A list of edges, each by Onshape's id, and with `'length'`, measured.
 * @example
 * const measured = edgeList('length');
 */
export function edgeList<const M extends 'length' | undefined = undefined>(measure?: M): EdgeList<Edge<M>> {
  const item: ValueType =
    measure === 'length' ? { ...refType, properties: { ...refType.properties, length: lengthType }, required: ['id', 'length'] } : refType;
  return {
    ...field<Edge<M>[], {}>({ type: 'array', items: item }, undefined),
    async read(edges, observation) {
      if (measure !== 'length') return (await located(edges, observation)) as EdgesRead<Edge<M>>;
      const got = edges === undefined ? await cadflow.selection.edgeLengths() : await cadflow.model.edgeLengths(edges, observation ? { observation } : {});
      const failed = got.edges.flatMap((e) => ('error' in e ? [`${e.edge.id}: ${e.error.message}`] : []));
      // A notice is one line: the first few reasons, and how many more.
      const named = failed.length > shown ? [...failed.slice(0, shown), `And ${failed.length - shown} more.`] : failed;
      if (failed.length > 0) refuse('incomplete', `cadflow could not measure ${failed.length} of ${got.edges.length} edges: ${named.join(' ')}`);
      const measured = got.edges.map((e) => ({ ...e.edge, ...('length' in e ? { length: new Length(e.length) } : {}) }) as Edge<M>);
      return { edges: measured, observation: got.observation, skipped: 'skipped' in got ? (got as SelectedEdgeLengths).skipped : [] };
    },
  };
}

/**
 * Edges a command takes. A key or the palette picks the selection as the command runs; an outside
 * program names the edges, with the observation they were read against. With `edgeList('length')`,
 * cadflow measures them and `run` gets each one measured; with `edgeList()`, it checks the
 * observation and measures none. A command that picks also takes `observation`.
 * @example
 * input: { edges: pick(edgeList('length')) }
 */
export function pick<E>(edges: EdgeList<E>, options?: Described): Field<E[]> {
  return {
    type: { type: 'array', items: refType, description: options?.description ?? 'The edges, by id. Left out, the selected ones' },
    optional: false,
    picks: edges as never,
  };
}

/** The kinds of change a command can propose, as the manifest's `proposes` names them. */
export type ProposalKind = 'fillet';

/** What `run` can propose, as `cadflow.propose` does, for the kinds its command declares. A proposal changes nothing. */
export interface Proposers {
  /** Proposes one fillet of the edges, at the radius. When the edges were picked, it is kept against the model they were read in. */
  fillet(fillet: { edges: (string | EdgeRef)[]; radius: string | LengthData }): Promise<Proposal>;
}

/** What `run` gets beside its arguments: `propose`, with only the kinds its command declares. */
export type Tools<P extends ProposalKind> = [P] extends [never] ? {} : { propose: Pick<Proposers, P> };

/** Where a command works, as the manifest says. `app` runs it in your host code, with or without a document open. */
export type CommandPlace = Exclude<Place, 'tab'>;

/** What `command` takes. */
export interface CommandDeclaration<F extends Fields, R, P extends ProposalKind = never> {
  /** Its name in your package, such as `double`. Its id is your package's id, a dot and this, such as `shop.double`. */
  id: string;
  /** What the palette and the Keys screen show. */
  title: string;
  /** Where it works. Without it, any Onshape document. `app` goes alone, since it runs in host code and the rest in page code. */
  places?: readonly ['app'] | readonly Exclude<CommandPlace, 'app'>[];
  /** Suggested keys, such as `Alt+Shift+D`. The person can change them. A copy made with `cadflow copy` suggests none. */
  keys?: readonly string[];
  /** What it takes, by name. */
  input?: F;
  /** What it answers. Without it, the answer is not checked. An object answer with a field `output` does not name passes TypeScript, and cadflow refuses it when the command runs. */
  output?: Field<R, boolean>;
  /** The kinds of change to the model it proposes, such as `['fillet']`. `run` gets `propose` with only these. */
  proposes?: readonly P[];
  /** Its code. It gets the input, with defaults filled in and picks measured, and answers the output. */
  // A property rather than a method, so TypeScript refuses a run that asks for more than the input.
  run: (args: ArgsOf<F>, tools: Tools<P>) => NoInfer<R> | Promise<NoInfer<R>>;
}

/** A command a package declares. Export it from your package's source file and cadflow adds it. */
export class Command {
  readonly declaration: CommandDeclaration<Fields, unknown, ProposalKind>;
  /** Where it was declared, as a stack names it, so a build can point at it. */
  readonly at: string;
  /** The field types and defaults the manifest gives the command. */
  readonly args: ValueType;
  readonly defaults: Record<string, string | number | boolean>;
  readonly result: ValueType | undefined;

  // Plain fields rather than parameter properties, so a project with erasableSyntaxOnly builds this file.
  /** The input fields a key or the palette picks from the selection, as the manifest's `picks` names them. */
  readonly picks: Record<string, 'edges'>;

  constructor(declaration: CommandDeclaration<Fields, unknown, ProposalKind>, at: string) {
    noDefaultsIn([declaration.output], "A command's output");
    onlyInInput([declaration.output], "A command's output");
    this.declaration = declaration;
    this.at = at;
    const input = declaration.input ?? {};
    this.picks = Object.fromEntries(Object.entries(input).flatMap(([name, f]) => (f.picks ? [[name, 'edges' as const]] : [])));
    const picking = Object.keys(this.picks).length > 0;
    if (picking && 'observation' in input) throw new Error('observation is the field cadflow gives a command that picks: name your field otherwise.');
    // The selection is one, and so is the model it was read in, which a proposal is pinned to.
    if (Object.keys(this.picks).length > 1) throw new Error('A command picks one list of edges.');
    const unpicked = Object.entries(input).find(([, f]) => !f.picks && edgesIn([f]).holdsEdges);
    if (unpicked)
      throw new Error(`${unpicked[0]} holds an edgeList: take edges with pick(), so cadflow measures them rather than trusting lengths it is given.`);
    if ((declaration.places as readonly string[] | undefined)?.includes('app') && (declaration.proposes ?? []).length > 0) {
      throw new Error('A command in the app place cannot propose: a proposal is made in the tab whose model it reads.');
    }
    // Any Onshape document includes Part Studios.
    if (
      (declaration.proposes ?? []).includes('fillet') &&
      declaration.places &&
      !(declaration.places as readonly string[]).some((place) => place === 'partStudio' || place === 'onshape')
    ) {
      throw new Error('A command that proposes a fillet works in a Part Studio: a fillet is proposed in one.');
    }
    const args = objectType(input);
    // The model picked edges were read against, which an outside program gives beside them.
    this.args = picking
      ? {
          ...args,
          properties: {
            ...args.properties,
            observation: { ...observationType, description: 'The model the edges were read against, as model.observation or an earlier read answered it' },
          },
        }
      : args;
    this.defaults = Object.fromEntries(Object.entries(input).flatMap(([name, f]) => (f.default === undefined ? [] : [[name, f.default]])));
    this.result = declaration.output?.type;
  }

  /**
   * Runs the command's code as cadflow hands it the arguments, already checked: measures what it
   * picks, makes each length a `Length`, and gives `run` only the proposals it declares.
   */
  async invoke(given: Record<string, unknown>): Promise<unknown> {
    // Only a command that picks takes observation from cadflow; another keeps a field of that name.
    const { observation: named, ...rest } = given as Record<string, unknown> & { observation?: Observation };
    const args = Object.keys(this.picks).length > 0 ? rest : { ...given };
    let seen: Observation | undefined;
    for (const [name, f] of Object.entries(this.declaration.input ?? {})) {
      if (f.picks) {
        const refs = args[name] as EdgeRef[] | undefined;
        const read = await f.picks.read(refs, named);
        // cadflow refused an outside program that left edges out, so this is the person's selection.
        if (refs === undefined && read.edges.length === 0) {
          const what = read.skipped.length > 0 ? 'none of what is selected is an edge' : 'nothing is selected';
          refuse('missing-args', `${this.declaration.title} needs ${name}: ${what}. Select edges, then run it again.`);
        }
        args[name] = read.edges;
        seen = read.observation;
      } else if (f.decode && args[name] !== undefined) {
        args[name] = f.decode(args[name]);
      }
    }
    const proposers: Proposers = {
      fillet: ({ edges, radius }) =>
        cadflow.propose.fillet({
          edges: edges.map((e) => (typeof e === 'string' ? e : e.id)),
          radius: cadflow.lengths.parse(radius, { positive: true }),
          ...(seen ? { observation: seen } : {}),
        }),
    };
    const kinds = this.declaration.proposes ?? [];
    const tools = kinds.length > 0 ? { propose: Object.fromEntries(kinds.map((kind) => [kind, proposers[kind]])) } : {};
    return this.declaration.run(args as never, tools as never);
  }
}

/** What `panel` takes. */
export interface PanelDeclaration<T> {
  /** Its name in your package, such as `short`. Its id is your package's id, a dot and this. */
  id: string;
  /** The title on the panel, which names its show and close commands. */
  title: string;
  /** `side` stacks it beside the document; `float` lays it over the 3D view. */
  place: 'side' | 'float';
  /** Suggested keys for the command that shows it. */
  keys?: readonly string[];
  /**
   * What it shows, read again whenever the selection, the model, the place or a setting changes,
   * while the panel shows. A read made out of date while it ran is dropped.
   */
  read(): T | Promise<T>;
  /** Draws the panel from the read's state: stopped, reading, ready with its value, or failed. */
  draw(state: LiveState<T>): ScreenNode;
}

/** A panel a package declares. Export it from your package's source file and cadflow adds it. */
export class Panel {
  readonly declaration: PanelDeclaration<unknown>;
  readonly at: string;

  constructor(declaration: PanelDeclaration<unknown>, at: string) {
    this.declaration = declaration;
    this.at = at;
  }

  /** Draws it in page code under its full id, reading live only while it shows. */
  show(id: string): void {
    const { read, draw } = this.declaration;
    const live = cadflow.live(read, () => shown.render());
    const shown = cadflow.screen.panel(
      id,
      () => {
        live.start();
        return draw(live.state);
      },
      { onClose: () => live.stop() },
    );
  }
}

/**
 * Declares a panel whose `read` is kept up to date while it shows, through `cadflow.live`, and
 * stopped when it closes, so it never listens twice or after it closed.
 * @example
 * export const short = panel({
 *   id: 'short',
 *   title: 'Short edges',
 *   place: 'side',
 *   read: () => edgeList('length').read(),
 *   draw: (state) => (state.status === 'ready' ? `${state.value.edges.length} edges` : state.status),
 * });
 */
export function panel<T>(declaration: PanelDeclaration<T>): Panel {
  return new Panel(declaration as PanelDeclaration<unknown>, new Error().stack?.split('\n')[2]?.trim() ?? '');
}

/**
 * Declares a command: what it takes, what it answers and its code.
 * @example
 * import { command, number } from 'cadflow';
 *
 * export default command({
 *   id: 'double',
 *   title: 'Double a number',
 *   places: ['app'],
 *   input: { value: number({ default: 2 }) },
 *   output: number(),
 *   run: ({ value }) => value * 2,
 * });
 */
export function command<const F extends Fields = {}, R = unknown, const P extends ProposalKind = never>(declaration: CommandDeclaration<F, R, P>): Command {
  return new Command(declaration as unknown as CommandDeclaration<Fields, unknown, ProposalKind>, new Error().stack?.split('\n')[2]?.trim() ?? '');
}
