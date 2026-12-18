import type { JsonObject } from '@cadflow/contracts/page';
import type { CommandDescription } from '@cadflow/contracts/shell';
import type { FieldProblem, ValueType } from '@cadflow/contracts/value-type';

// A form for a typed command's arguments, for every screen that asks for them. It checks nothing
// itself: cadflow fills in defaults and refuses what does not fit, and the form shows what it said.

type Json = JsonObject[string];

/** How a form asks for one argument. `json` is for a type no simpler box can hold. */
type FieldKind = 'choice' | 'number' | 'switch' | 'text' | 'list' | 'json';

export interface Field {
  name: string;
  kind: FieldKind;
  type: ValueType;
  /** Whether it must be filled: the command requires it and has no default for it. */
  required: boolean;
  fallback: string | number | boolean | undefined;
}

/** What has been put in each field: text for a box, on or off for a switch. */
export type Entries = Record<string, string | boolean>;

// Own keys only: an argument may be named constructor or toString, as the runtime allows.
const own = <T>(record: Readonly<Record<string, T>> | undefined, name: string): T | undefined =>
  record && Object.hasOwn(record, name) ? record[name] : undefined;

const plain = (type: ValueType | undefined) => type !== undefined && (type.type === 'string' || type.type === 'number' || type.type === 'integer');

function kindOf(type: ValueType): FieldKind {
  if (type.enum) return 'choice';
  if (type.type === 'number' || type.type === 'integer') return 'number';
  if (type.type === 'boolean') return 'switch';
  if (type.type === 'string') return 'text';
  if (type.type === 'array' && plain(type.items) && !type.items?.enum) return 'list';
  return 'json';
}

/** The arguments a key or the palette leaves to the selection: each pick, and the observation beside it. */
const picked = (command: Pick<CommandDescription, 'picks'>) => {
  const picks = Object.keys(command.picks ?? {});
  return new Set(picks.length > 0 ? [...picks, 'observation'] : []);
};

/**
 * The fields of a command that describes its arguments, or null for one that takes any object. For the
 * person, `fromSelection` leaves out the edges the command reads from the selection, and their observation.
 */
export function fieldsOf(command: Pick<CommandDescription, 'args' | 'defaults' | 'picks'>, fromSelection = false): Field[] | null {
  const args = command.args;
  if (!args || args.type !== 'object') return null;
  const required = new Set(args.required ?? []);
  const left = fromSelection ? picked(command) : new Set<string>();
  // A field with a default may be left empty even when the command requires it: cadflow fills it in.
  return Object.entries(args.properties ?? {})
    .filter(([name]) => !left.has(name))
    .map(([name, type]) => {
      const fallback = own(command.defaults, name);
      // A switch has no way to say "not given", so a yes or no with no default is a choice of three.
      const kind = type.type === 'boolean' && typeof fallback !== 'boolean' ? 'choice' : kindOf(type);
      return { name, kind, type, required: required.has(name) && fallback === undefined, fallback };
    });
}

/** A switch starts at its default; every box starts empty, so a default stays cadflow's to fill. */
export function startingEntries(fields: readonly Field[]): Entries {
  return Object.fromEntries(fields.filter((f) => f.kind === 'switch').map((f) => [f.name, f.fallback === true]));
}

// A number as typed, or the text itself when it is not one, so cadflow says what is wrong with it.
const numberOr = (text: string): Json => (text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) : text);

function valueOf(field: Field, entry: string): Json {
  switch (field.kind) {
    case 'number':
      return numberOr(entry);
    case 'choice':
      return field.type.type === 'boolean' ? entry === 'true' : field.type.type === 'string' ? entry : numberOr(entry);
    case 'list': {
      const items = entry
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item !== '');
      return field.type.items?.type === 'string' ? items : items.map(numberOr);
    }
    case 'json':
      try {
        return JSON.parse(entry) as Json;
      } catch {
        return entry;
      }
    default:
      return entry;
  }
}

/**
 * The arguments to send. A box left empty, or a switch left at its default, is left out, so cadflow
 * fills the default or says it is missing, and a key saved from the form keeps only what was chosen.
 */
export function argsOf(fields: readonly Field[], entries: Entries): JsonObject {
  const args: JsonObject = {};
  for (const field of fields) {
    const entry = own(entries, field.name);
    if (typeof entry === 'boolean') {
      if (entry !== field.fallback) args[field.name] = entry;
    } else if (entry !== undefined && entry.trim() !== '') args[field.name] = valueOf(field, entry);
  }
  return args;
}

/** The problems of a refusal that belong beside the form's boxes: only those of what was given, not of a bad answer. */
export const givenProblems = (error: { code: string; fields: readonly FieldProblem[] }) =>
  error.code === 'missing-args' || error.code === 'invalid-args' ? error.fields : [];

/** cadflow's word on each field, by field name. The rest is in the message of the error that carries them. */
export function problemsByField(fields: readonly Field[], problems: readonly FieldProblem[]): Map<string, string[]> {
  const names = new Set(fields.map((f) => f.name));
  const byField = new Map<string, string[]>();
  for (const { path, message } of problems) {
    const [top = '', ...rest] = path.split('.');
    // A list's entries are counted from 1 for the person, as "Item 2", not from 0 as in the path.
    const where = rest.length === 0 ? '' : /^\d+$/.test(rest[0]!) ? ['Item ' + String(Number(rest[0]) + 1), ...rest.slice(1)].join('.') : rest.join('.');
    if (names.has(top)) byField.set(top, [...(byField.get(top) ?? []), where ? `${where}: ${message}` : message]);
  }
  return byField;
}

// A word a shell passes through as it is, in any quoting, so a package's text cannot become a command.
const plainWord = /^[A-Za-z0-9_.-]+$/;

// A value of the type, for an example: its first choice that is a plain word, its smallest number, or an empty one.
function sampleOf(type: ValueType): Json {
  const choice = type.enum?.find((value) => typeof value === 'number' || plainWord.test(value));
  if (choice !== undefined) return choice;
  switch (type.type) {
    case 'string':
      return 'text';
    case 'number':
      return type.minimum ?? Math.min(type.maximum ?? 0, 0);
    case 'integer':
      return type.minimum === undefined ? Math.min(Math.floor(type.maximum ?? 0), 0) : Math.ceil(type.minimum);
    case 'boolean':
      return false;
    case 'null':
      return null;
    case 'array':
      return type.items ? [sampleOf(type.items)] : [];
    case 'object':
      return Object.fromEntries(
        (type.required ?? []).flatMap((name) => {
          const property = own(type.properties, name);
          return property ? [[name, sampleOf(property)]] : [];
        }),
      );
  }
}

/**
 * How an outside program runs the command from the command line. It is made from the command's types
 * alone, never from what anyone typed or saved, and gives only what has no default. Its strings
 * are cadflow's or plain words from the manifest, so it holds nothing a shell would run. None for a
 * command only the person runs.
 */
export function exampleCall(command: Pick<CommandDescription, 'id' | 'args' | 'defaults' | 'person' | 'picks'>, platform: string): string | null {
  if (command.person) return null;
  // A program names the edges a key or the palette would pick, with the observation it read them in.
  const needed = picked(command);
  const args = Object.fromEntries((fieldsOf(command) ?? []).filter((f) => f.required || needed.has(f.name)).map((f) => [f.name, sampleOf(f.type)]));
  const call = JSON.stringify({ id: command.id, ...(Object.keys(args).length > 0 ? { args } : {}) });
  // On Windows, cadflow is a .cmd file, and PowerShell drops the double quotes it hands one unless escaped.
  return `cadflow call commands.run '${platform === 'win32' ? call.replaceAll('"', '\\"') : call}'`;
}
