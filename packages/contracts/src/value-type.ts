import { z } from 'zod';
import { positiveLengthProblem } from './geometry.ts';

// The shape of a value one package hands another: a function's arguments and answer, or what an
// event carries. It is a small part of JSON Schema, so an editor understands it,
// cadflow can check a value against it where it crosses between packages, and a package's types and
// docs can be made from it. An object takes only the fields it lists.

type ValueKind = 'string' | 'number' | 'integer' | 'boolean' | 'null' | 'array' | 'object';

export interface ValueType {
  type: ValueKind;
  description?: string | undefined;
  enum?: (string | number)[] | undefined;
  minimum?: number | undefined;
  maximum?: number | undefined;
  items?: ValueType | undefined;
  properties?: Record<string, ValueType> | undefined;
  required?: string[] | undefined;
  format?: 'positive-length' | undefined;
}

export const fieldName = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Name a field with letters, digits and _, such as view or maxLength')
  .max(60);

export const valueType: z.ZodType<ValueType> = z
  .object({
    type: z
      .enum(['string', 'number', 'integer', 'boolean', 'null', 'array', 'object'])
      .describe('What kind of value: string, number, integer, boolean, null, array or object'),
    description: z.string().max(300).optional().describe('What it means, for the docs and the types made from them'),
    enum: z
      .array(z.union([z.string(), z.number()]))
      .min(1)
      .max(100)
      .optional()
      .describe('The only values allowed, for a string or a number'),
    minimum: z.number().optional().describe('The smallest number allowed'),
    maximum: z.number().optional().describe('The largest number allowed'),
    get items() {
      return valueType.optional().describe("For an array: each entry's type");
    },
    get properties() {
      return z.record(fieldName, valueType).optional().describe("For an object: its fields, by name, and each field's type. It takes no other fields");
    },
    required: z.array(fieldName).max(100).optional().describe('For an object: the fields it must have. The rest may be left out'),
    format: z
      .enum(['positive-length'])
      .optional()
      .describe('For a string: positive-length is a length more than zero as text, a number and its unit, such as 2 mm or 0.08 in'),
  })
  .strict()
  .refine(
    (type) =>
      !type.enum ||
      (type.type === 'string'
        ? type.enum.every((v) => typeof v === 'string')
        : (type.type === 'number' || type.type === 'integer') &&
          type.enum.every((v) => typeof v === 'number' && (type.type === 'number' || Number.isInteger(v)))),
    { message: 'Give enum only to a string, with strings, or to a number, with numbers', path: ['enum'] },
  )
  .refine((type) => !type.format || type.type === 'string', { message: 'Give format only to a string', path: ['format'] })
  .refine((type) => (type.required ?? []).every((name) => Object.hasOwn(type.properties ?? {}, name)), {
    message: 'Each name in required must be one of the fields in properties',
    path: ['required'],
  })
  .meta({ id: 'valueType', description: 'A small part of JSON Schema, such as { "type": "object", "properties": { "view": { "type": "string" } } }' });

/** A Zod schema that checks a value against a value type. */
function validatorOf(type: ValueType): z.ZodType {
  let schema: z.ZodType;
  switch (type.type) {
    case 'string': {
      schema = type.enum ? z.enum(type.enum.map(String) as [string, ...string[]]) : z.string();
      if (type.format)
        schema = schema.superRefine((text, context) => {
          const problem = positiveLengthProblem(text as string);
          if (problem) context.addIssue({ code: 'custom', message: problem });
        });
      break;
    }
    case 'number':
    case 'integer': {
      let number = type.type === 'integer' ? z.number().int() : z.number();
      if (type.minimum !== undefined) number = number.min(type.minimum);
      if (type.maximum !== undefined) number = number.max(type.maximum);
      const allowed = type.enum?.filter((value) => typeof value === 'number');
      schema = allowed ? number.refine((value) => allowed.includes(value), `Use one of ${allowed.join(', ')}`) : number;
      break;
    }
    case 'boolean':
      schema = z.boolean();
      break;
    case 'null':
      schema = z.null();
      break;
    case 'array':
      schema = z.array(type.items ? validatorOf(type.items) : z.json());
      break;
    case 'object': {
      const required = new Set(type.required ?? []);
      const shape = Object.fromEntries(
        Object.entries(type.properties ?? {}).map(([name, field]) => [name, required.has(name) ? validatorOf(field) : validatorOf(field).optional()]),
      );
      schema = z.object(shape).strict();
      break;
    }
  }
  return schema;
}

/** What is wrong with each field of a value that does not fit, as an error carries it. */
export const fieldProblems = z
  .array(z.object({ path: z.string().describe('Where the field is, dotted, such as edges.2, or empty for the whole value'), message: z.string() }))
  .describe('What is wrong with each field');
export type FieldProblem = z.infer<typeof fieldProblems>[number];

/** Checks a value against a value type, and answers what is wrong with each field, or nothing. */
export function problemsWith(type: ValueType, value: unknown): FieldProblem[] {
  const checked = validatorOf(type).safeParse(value);
  if (checked.success) return [];
  // A field it does not take is a problem of that field, so a form can point at it.
  return checked.error.issues.flatMap((issue) =>
    issue.code === 'unrecognized_keys'
      ? issue.keys.map((key) => ({ path: [...issue.path, key].join('.'), message: 'It takes no field of this name' }))
      : [{ path: issue.path.join('.'), message: issue.message }],
  );
}

/** Whether two value types take the same values, whatever their descriptions say and in whatever order they list fields, required names or allowed values. */
export function sameShape(a: ValueType, b: ValueType): boolean {
  const sorted = (entries: [string, unknown][]) => entries.toSorted(([x], [y]) => x.localeCompare(y));
  const bare = (type: ValueType): unknown =>
    Object.fromEntries(
      sorted(
        Object.entries(type)
          .filter(([key, value]) => key !== 'description' && value !== undefined)
          .map(([key, value]): [string, unknown] => {
            if (key === 'items') return [key, bare(value as ValueType)];
            if (key === 'properties')
              return [key, Object.fromEntries(sorted(Object.entries(value as Record<string, ValueType>).map(([name, field]) => [name, bare(field)])))];
            // A set of names or values, whatever order a manifest lists them in.
            if (key === 'required' || key === 'enum') return [key, (value as (string | number)[]).map((v) => JSON.stringify(v)).toSorted()];
            return [key, value];
          }),
      ),
    );
  return JSON.stringify(bare(a)) === JSON.stringify(bare(b));
}

/** Words for the problems problemsWith found. */
export const fieldsText = (problems: readonly FieldProblem[]) => problems.map(({ path, message }) => `${path || 'the value'}: ${message}`).join('; ');

/**
 * A command's arguments with its defaults put where nothing was given, or why cadflow refuses them:
 * what is missing, or what does not fit. The palette checks with it before it closes to run one.
 */
export function filledArgs(
  title: string,
  type: ValueType,
  defaults: Readonly<Record<string, unknown>> | undefined,
  given: Readonly<Record<string, unknown>>,
  chained = false,
): { args: Record<string, unknown> } | { error: { code: 'missing-args' | 'invalid-args'; message: string; fields: FieldProblem[] } } {
  const args: Record<string, unknown> = { ...given };
  // Own fields only: a name such as constructor is a field like any other, not Object's.
  const left = (name: string) => !Object.hasOwn(args, name) || args[name] === undefined;
  for (const [name, value] of Object.entries(defaults ?? {})) if (left(name)) args[name] = value;
  const missing: FieldProblem[] = (type.required ?? []).filter(left).map((name) => ({ path: name, message: 'Give a value for it' }));
  // Only the caller leaves a field out; a package in its chain that drops one passed on arguments that do not fit.
  if (missing.length > 0 && !chained)
    return { error: { code: 'missing-args', message: `${title} needs ${missing.map((m) => m.path).join(', ')}.`, fields: missing } };
  const wrong = [...missing, ...problemsWith(type, args).filter((p) => !missing.some((m) => m.path === p.path))];
  const which = chained ? 'the arguments a package in its chain passed on' : 'these arguments';
  if (wrong.length > 0) return { error: { code: 'invalid-args', message: `${title} cannot take ${which}: ${fieldsText(wrong)}.`, fields: wrong } };
  return { args };
}

/** Checks a value against a value type, and answers what is wrong with it in words, or null. */
export function problemWith(type: ValueType, value: unknown): string | null {
  const problems = problemsWith(type, value);
  return problems.length === 0 ? null : fieldsText(problems);
}

const quote = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));

/** The TypeScript type of a value type, such as `{ view: 'top' | 'front'; count?: number }`. */
export function typeScriptOf(type: ValueType, indent = ''): string {
  if (type.enum) return type.enum.map((value) => JSON.stringify(value)).join(' | ');
  switch (type.type) {
    case 'string':
    case 'boolean':
    case 'null':
      return type.type;
    case 'number':
    case 'integer':
      return 'number';
    case 'array': {
      const item = type.items ? typeScriptOf(type.items, indent) : 'unknown';
      return item.includes(' | ') || item.includes('\n') ? `Array<${item}>` : `${item}[]`;
    }
    case 'object': {
      const fields = Object.entries(type.properties ?? {});
      if (fields.length === 0) return 'Record<string, never>';
      const required = new Set(type.required ?? []);
      const inner = `${indent}  `;
      const lines = fields.flatMap(([name, field]) => [
        ...(field.description ? [`${inner}/** ${field.description.replaceAll('*/', '* /')} */`] : []),
        `${inner}${quote(name)}${required.has(name) ? '' : '?'}: ${typeScriptOf(field, inner)};`,
      ]);
      return `{\n${lines.join('\n')}\n${indent}}`;
    }
  }
}
