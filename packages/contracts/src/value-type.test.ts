import { describe, expect, it } from 'vitest';
import { problemsWith, problemWith, typeScriptOf, valueType, type ValueType } from './value-type.ts';

const count: ValueType = {
  type: 'object',
  properties: {
    view: { type: 'string', enum: ['top', 'front'], description: 'The view to turn to' },
    times: { type: 'integer', minimum: 1, maximum: 3 },
    tags: { type: 'array', items: { type: 'string' } },
  },
  required: ['view'],
};

describe('value types', () => {
  it('reads a manifest value type, and refuses a field JSON Schema has but cadflow does not', () => {
    expect(valueType.safeParse(count).success).toBe(true);
    const wrong = valueType.safeParse({ type: 'object', properties: { view: { type: 'string', pattern: '^a' } } });
    expect(wrong.success).toBe(false);
    expect(JSON.stringify(wrong.error?.issues)).toContain('pattern');
    // An enum fits its type, or the check and the types would disagree.
    expect(valueType.safeParse({ type: 'boolean', enum: ['yes'] }).success).toBe(false);
    expect(valueType.safeParse({ type: 'number', enum: ['one'] }).success).toBe(false);
    expect(valueType.safeParse({ type: 'integer', enum: [1, 2] }).success).toBe(true);
    expect(valueType.safeParse({ type: 'integer', enum: [1, 1.5] }).success).toBe(false);
  });

  it('checks a value, naming each field that is wrong', () => {
    expect(problemWith(count, { view: 'top', times: 2, tags: ['a'] })).toBeNull();
    expect(problemWith(count, { view: 'side' })).toMatch(/^view: /);
    expect(problemWith(count, { view: 'top', times: 1.5 })).toMatch(/^times: /);
    expect(problemWith(count, { view: 'top', times: 9 })).toMatch(/^times: /);
    expect(problemWith(count, {})).toMatch(/^view: /);
    // An object takes only the fields it lists.
    expect(problemsWith(count, { view: 'top', extra: 1, undr: 2 })).toEqual([
      { path: 'extra', message: 'It takes no field of this name' },
      { path: 'undr', message: 'It takes no field of this name' },
    ]);
    expect(
      problemsWith({ type: 'object', properties: { box: { type: 'object', properties: { a: { type: 'number' } } } } }, { box: { a: 1, b: 2 } }),
    ).toMatchObject([{ path: 'box.b' }]);
    expect(problemWith({ type: 'number', enum: [1, 2] }, 3)).toContain('1, 2');
  });

  it('checks a length more than zero given as text, in any unit', () => {
    const under: ValueType = { type: 'string', format: 'positive-length' };
    expect(valueType.safeParse(under).success).toBe(true);
    expect(valueType.safeParse({ type: 'number', format: 'positive-length' }).success).toBe(false);
    for (const fits of ['2 mm', '2mm', '0.08 in', ' 1.5e-1 cm ']) expect(problemWith(under, fits)).toBeNull();
    expect(problemWith(under, '0 mm')).toBe('the value: This length must be more than zero.');
    expect(problemWith(under, '-1 in')).toBe('the value: This length must be more than zero.');
    expect(problemWith(under, '2 parsecs')).toContain('mm, cm, m, in, ft, yd');
    expect(problemWith(under, 'two mm')).toContain('such as "2 mm"');
    // Lengths compare in millimeters, so a length finite only in its own unit is refused here, as cadflow.lengths.parse refuses it.
    expect(problemWith(under, '1e308 m')).toBe('the value: A length is a finite number, in millimeters too.');
    expect(typeScriptOf(under)).toBe('string');
    // An outside program's text is read in the main process: a long one is refused at once.
    const began = performance.now();
    expect(problemWith(under, `${'1'.repeat(200_000)}!`)).toContain('such as "2 mm"');
    expect(performance.now() - began).toBeLessThan(500);
  });

  it('writes the TypeScript type, with each field described', () => {
    expect(typeScriptOf(count)).toBe(
      ['{', '  /** The view to turn to */', '  view: "top" | "front";', '  times?: number;', '  tags?: string[];', '}'].join('\n'),
    );
    expect(typeScriptOf({ type: 'object' })).toBe('Record<string, never>');
    expect(typeScriptOf({ type: 'array', items: { type: 'string', enum: ['a', 'b'] } })).toBe('Array<"a" | "b">');
    // Any string is a valid literal, quotes, backslashes and line breaks too.
    expect(typeScriptOf({ type: 'string', enum: ["it's", 'a\\b', 'two\nlines'] })).toBe(String.raw`"it's" | "a\\b" | "two\nlines"`);
  });
});

describe('valueType', () => {
  it('refuses a required field that is not one of the properties, so a misspelling is caught', () => {
    expect(valueType.safeParse({ type: 'object', properties: { view: { type: 'string' } }, required: ['veiw'] }).success).toBe(false);
    // A name every object has through its prototype is not one of the properties either.
    expect(valueType.safeParse({ type: 'object', properties: { view: { type: 'string' } }, required: ['toString'] }).success).toBe(false);
    expect(valueType.safeParse({ type: 'object', properties: { view: { type: 'string' } }, required: ['view'] }).success).toBe(true);
  });
});
