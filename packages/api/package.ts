// The "cadflow" module a package written in TypeScript imports. `command` declares a command, and
// the fields say what it takes and answers. `cadflow build` reads the declarations to write the
// manifest, then bundles this module with the package's code, where the same declarations hand
// cadflow each command's code. Your editor reads this file through the tsconfig `paths` the starter
// writes.
import type { Place } from './cadflow.d.ts';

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
}

type Fields = Record<string, Field<unknown, boolean>>;
type ValueOf<F> = F extends Field<infer T, boolean> ? T : never;
type Flat<T> = { -readonly [K in keyof T]: T[K] } & {};

/** The arguments `run` gets for a command's input fields. */
export type ArgsOf<F extends Fields> = Flat<
  { [K in keyof F as F[K] extends Field<unknown, true> ? never : K]: ValueOf<F[K]> } & { [K in keyof F as F[K] extends Field<unknown, true> ? K : never]?: ValueOf<F[K]> }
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
type IsOptional<O> = O extends { default: string | number | boolean } ? false : 'optional' extends keyof O ? ([O['optional' & keyof O]] extends [false | undefined] ? false : true) : false;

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

/** A list of values of one field, such as `list(number())`. A list and its item have no default. */
export function list<T, const O extends Leavable<never> = {}>(item: Field<T, boolean>, options?: O): Field<T[], IsOptional<O>> {
  noDefaultsIn([item], 'The item of list()');
  return field({ type: 'array', items: item.type }, options);
}

/** An object with fields of its own. Neither it nor its fields have a default. */
export function object<const F extends Fields, const O extends Leavable<never> = {}>(fields: F, options?: O): Field<ArgsOf<F>, IsOptional<O>> {
  noDefaultsIn(Object.values(fields), 'A field inside object()');
  return field(objectType(fields), options);
}

function objectType(fields: Fields): ValueType {
  const entries = Object.entries(fields);
  const required = entries.filter(([, f]) => !f.optional).map(([name]) => name);
  return { type: 'object', properties: Object.fromEntries(entries.map(([name, f]) => [name, f.type])), ...(required.length > 0 ? { required } : {}) };
}

/** Where a command works, as the manifest says. `app` runs it in your host code, with or without a document open. */
export type CommandPlace = Exclude<Place, 'tab'>;

/** What `command` takes. */
export interface CommandDeclaration<F extends Fields, R> {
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
  /** Its code. It gets the input, with defaults filled in, and answers the output. */
  // A property rather than a method, so TypeScript refuses a run that asks for more than the input.
  run: (args: ArgsOf<F>) => NoInfer<R> | Promise<NoInfer<R>>;
}

/** A command a package declares. Export it from your package's source file and cadflow adds it. */
export class Command {
  readonly declaration: CommandDeclaration<Fields, unknown>;
  /** Where it was declared, as a stack names it, so a build can point at it. */
  readonly at: string;
  /** The field types and defaults the manifest gives the command. */
  readonly args: ValueType;
  readonly defaults: Record<string, string | number | boolean>;
  readonly result: ValueType | undefined;

  // Plain fields rather than parameter properties, so a project with erasableSyntaxOnly builds this file.
  constructor(declaration: CommandDeclaration<Fields, unknown>, at: string) {
    noDefaultsIn([declaration.output], "A command's output");
    this.declaration = declaration;
    this.at = at;
    const input = declaration.input ?? {};
    this.args = objectType(input);
    this.defaults = Object.fromEntries(Object.entries(input).flatMap(([name, f]) => (f.default === undefined ? [] : [[name, f.default]])));
    this.result = declaration.output?.type;
  }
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
export function command<const F extends Fields = {}, R = unknown>(declaration: CommandDeclaration<F, R>): Command {
  return new Command(declaration as unknown as CommandDeclaration<Fields, unknown>, new Error().stack?.split('\n')[2]?.trim() ?? '');
}
