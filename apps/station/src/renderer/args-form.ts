import type { CommandDescription } from '@cadflow/contracts/shell';
import type { FieldProblem, ValueType } from '@cadflow/contracts/value-type';
import type { Json } from '../shared/state.ts';

/** How the station asks for one argument. `json` is for a type no simpler box can hold. */
type FieldKind = 'choice' | 'number' | 'switch' | 'text' | 'list' | 'json';

export interface Field {
  name: string;
  kind: FieldKind;
  type: ValueType;
  /** Whether the person must fill it: the command requires it and has no default for it. */
  required: boolean;
  fallback: string | number | boolean | undefined;
}

/** What the person has put in each field: text for a box, on or off for a switch. */
export type Entries = Record<string, string | boolean>;

const plain = (type: ValueType | undefined) => type !== undefined && (type.type === 'string' || type.type === 'number' || type.type === 'integer');

function kindOf(type: ValueType): FieldKind {
  if (type.enum) return 'choice';
  if (type.type === 'number' || type.type === 'integer') return 'number';
  if (type.type === 'boolean') return 'switch';
  if (type.type === 'string') return 'text';
  if (type.type === 'array' && plain(type.items) && !type.items?.enum) return 'list';
  return 'json';
}

/** The fields of a command that describes its arguments, or null for one that takes any object. */
export function fieldsOf(command: CommandDescription): Field[] | null {
  const args = command.args;
  if (!args || args.type !== 'object') return null;
  const required = new Set(args.required ?? []);
  // A field with a default may be left empty even when the command requires it: cadflow fills it in.
  return Object.entries(args.properties ?? {}).map(([name, type]) => {
    const fallback = command.defaults && Object.hasOwn(command.defaults, name) ? command.defaults[name] : undefined;
    return { name, kind: kindOf(type), type, required: required.has(name) && fallback === undefined, fallback };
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
      return field.type.type === 'string' ? entry : numberOr(entry);
    case 'list': {
      const items = entry.split(',').map((item) => item.trim()).filter((item) => item !== '');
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
 * The arguments to send. A box left empty is left out, so cadflow fills its default or says it is
 * missing; the station checks nothing itself, so what cadflow refuses is what the person sees.
 */
export function argsOf(fields: readonly Field[], entries: Entries): Record<string, Json> {
  // Built from entries, so every name is an own key, __proto__ included.
  const args: [string, Json][] = [];
  for (const field of fields) {
    const entry = Object.hasOwn(entries, field.name) ? entries[field.name] : undefined;
    if (typeof entry === 'boolean') args.push([field.name, entry]);
    else if (entry !== undefined && entry.trim() !== '') args.push([field.name, valueOf(field, entry)]);
  }
  return Object.fromEntries(args);
}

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
