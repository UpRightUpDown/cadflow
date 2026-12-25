import { describe, expect, it } from 'vitest';
import type { Expression } from './ast.ts';
import { parse } from './parse.ts';

const inBody = (statements: string) => `FeatureScript 2960;\nfunction f(context is Context, id is Id)\n{\n${statements}\n}\n`;

/** Each problem as "line:column message". */
const problems = (text: string) => {
  const source = parse(text);
  return source.problems.map(({ start, message }) => `${source.position(start).line}:${source.position(start).column} ${message}`);
};

/** An expression with every pair of parentheses written out, to show how it was read. */
const show = (node: Expression): string => {
  switch (node.kind) {
    case 'literal':
      return JSON.stringify(node.value) ?? 'undefined';
    case 'reference':
      return node.name;
    case 'unary':
      return `(${node.op}${show(node.operand)})`;
    case 'binary':
      return `(${show(node.left)} ${node.op} ${show(node.right)})`;
    case 'ternary':
      return `(${show(node.condition)} ? ${show(node.whenTrue)} : ${show(node.whenFalse)})`;
    case 'is':
    case 'as':
      return `(${show(node.value)} ${node.kind} ${node.type.name})`;
    default:
      return node.kind;
  }
};
const read = (expression: string) => {
  const [declaration] = parse(`const x = ${expression};`).program.declarations;
  return declaration?.kind === 'constant' ? show(declaration.value) : 'nothing';
};

describe('parse', () => {
  it('keeps the version line, imports, annotations and doc comments, each with its place', () => {
    const { program, position } = parse(`FeatureScript 2960;
import(path : "onshape/std/common.fs", version : "2960.0");
Pic::import(path : "abc", version : "def");

/**
 * Cuts a slot.
 */
annotation { "Feature Type Name" : "Slot" }
export const slot = defineFeature(function(context is Context, id is Id, definition is map)
    precondition
    {
        annotation { "Name" : "Width" }
        isLength(definition.width, LENGTH_BOUNDS);
    }
    {
    });
export enum Side { annotation { "Name" : "Left side" } LEFT, RIGHT }`);
    expect(program.version?.number).toBe('2960');
    const [std, picture, slot, side] = program.declarations;
    expect(std).toMatchObject({ kind: 'import', path: 'onshape/std/common.fs', version: '2960.0' });
    expect(picture).toMatchObject({ kind: 'import', namespace: { text: 'Pic' } });
    expect(slot).toMatchObject({ kind: 'constant', exported: true, doc: 'Cuts a slot.', annotation: { entries: [{ value: { value: 'Slot' } }] } });
    expect(position(slot!.start)).toEqual({ line: 9, column: 1 });
    expect(side).toMatchObject({ kind: 'enum', members: [{ name: { text: 'LEFT' }, annotation: { kind: 'map' } }, { name: { text: 'RIGHT' } }] });
  });

  // The order Onshape uses. `parse.ts` says how each is known.
  it.each([
    ['"a" ~ 1 + 2 == "a3"', '("a" ~ ((1 + 2) == "a3"))'],
    ['-2 ^ 2', '(-2 ^ 2)'],
    ['-y ^ 2', '(-(y ^ 2))'],
    ['2 ^ 3 ^ 2', '(2 ^ (3 ^ 2))'],
    ['2 ^ -1', '(2 ^ -1)'],
    ['a - 2', '(a - 2)'],
    ['a ?? b && c', '(a ?? (b && c))'],
    ['a ? b : c ? d : e', '((a ? b : c) ? d : e)'],
    ['m * meter ^ -2 as Matrix', '((m * (meter ^ -2)) as Matrix)'],
    ['p as Vector * meter', '((p as Vector) * meter)'],
    ['a is string == true', '((a is string) == true)'],
  ])('reads %s as Onshape does', (expression, expected) => {
    expect(read(expression)).toBe(expected);
  });

  it.each(['"a" ~ b == c', '-2 ^ 2', 'a ? b : c ? d : e', '!a is string'])('warns that %s reads other than it looks', (expression) => {
    expect(parse(`const x = ${expression};`).problems).toMatchObject([{ rule: 'precedence' }]);
  });

  it.each(['"a" ~ (b == c)', '(-2) ^ 2', '-(2 ^ 2)', 'a ? b : (c ? d : e)', '!(a is string)'])('has nothing to say about %s', (expression) => {
    expect(problems(`const x = ${expression};`)).toEqual([]);
  });

  it('goes on after a mistake, so each one is reported', () => {
    const text = `${inBody('var a = ;\nvar b = foo(1, 2;\nvar c = { "x" : };\nvar d = 1\nreturn d;')}export function g( { }\nexport const y = 2;`;
    expect(problems(text).map((line) => line.split(' ')[0])).toEqual(['4:9', '5:17', '6:17', '7:10', '10:20']);
    expect(parse(text).program.declarations.at(-1)).toMatchObject({ kind: 'constant', name: { text: 'y' } });
  });

  it('reads what follows a version line that does not end', () => {
    const text = 'FeatureScript 2960 export const x = 1;';
    expect(problems(text)).toEqual(['1:19 Add ; after the version line.']);
    expect(parse(text).program.declarations).toMatchObject([{ name: { text: 'x' } }]);
  });

  it('reads what follows a version line or an import that lacks something', () => {
    const text = 'FeatureScript\nimport(path : "onshape/std/common.fs", version : "2960.0");\nimport(version : "1");\nconst x = 2;';
    expect(problems(text)).toEqual([expect.stringMatching(/^1:1 Write the version/), expect.stringMatching(/^3:1 An import needs a path/)]);
    expect(parse(text).program.declarations).toMatchObject([{ kind: 'import' }, { name: { text: 'x' } }]);
  });

  it('reads a variable that is called let', () => {
    expect(problems(inBody('var let = 0; let = 1; for (let = 0; let < 3; let += 1) {} for (let in [1]) {}'))).toEqual([]);
  });

  it('says which { never closes, and still reads what follows', () => {
    const text = 'function f()\n{\n    if (true) {\n        g();\n}\n\nannotation { "Feature Type Name" : "A" }\nexport const a = 1;';
    expect(problems(text)).toEqual(['2:1 This { never closes. Add the } that ends it.']);
    expect(parse(text).program.declarations.at(-1)).toMatchObject({ name: { text: 'a' }, annotation: { kind: 'map' } });
  });

  it.each([
    ['let a = 1;', 'FeatureScript has no let'],
    ['if (a === b) {}', 'Write =='],
    ['if (a and b) {}', 'Write &&'],
    ['if (not a) {}', 'Write !'],
    ['for (var x of xs) {}', 'Write in, not of'],
    ['var a : number = 1;', 'a is number'],
    ['i++;', 'Write += 1'],
    ['var a = 0xFF;', 'decimal'],
    ['var a = 5mm;', '5 * millimeter'],
    ['var a = `x`;', 'Join text with ~'],
    ['if (a = b) {}', 'Compare with =='],
    ['for (let i = 0; i < 3; i += 1) {}', 'no let'],
    ['for (let a in b) {}', 'no let'],
    ['switch (a) { case 1: break; }', 'no case'],
    ['if (a) {} elif (b) {}', 'Write else if'],
    ['var map = {};', 'built-in type'],
    ['var a = "x;', 'closing quote'],
  ])('explains what to write in place of %s', (statement, hint) => {
    const found = problems(inBody(statement));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^4:/);
    expect(found[0]).toContain(hint);
  });

  // The text may come from anywhere, and one file must never hang or crash the app.
  it.each([
    ['nested parentheses', `const x = ${'('.repeat(50_000)}`],
    ['a chain of operators', `const x = 1${' + 1'.repeat(50_000)};`],
    ['a chain of fields', `const x = a${'.b'.repeat(50_000)};`],
    ['unclosed brackets', '(;'.repeat(50_000)],
    ['unclosed strings', '\\"\n'.repeat(50_000)],
    ['nested blocks', `function f() ${'{'.repeat(50_000)}`],
  ])('gives up quickly on %s', (_, text) => {
    const { problems: found } = parse(text);
    expect(found.length).toBeGreaterThan(0);
  });
});
