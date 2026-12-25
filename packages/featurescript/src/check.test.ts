import { expect, test } from 'vitest';
import { check } from './check.ts';
import { stdVersion } from './std.ts';

const head = `FeatureScript 2960;
import(path : "onshape/std/common.fs", version : "2960.0");
`;

/** A whole feature, whose parts a test may replace. */
const feature = ({
  before = '',
  annotation = '',
  precondition = '',
  body = 'opPoint(context, id + "point", { "point" : WORLD_ORIGIN });',
  after = '',
} = {}) => `${head}${before}
annotation { "Feature Type Name" : "Bracket"${annotation} }
export const bracket = defineFeature(function(context is Context, id is Id, definition is map)
    precondition
    {
        annotation { "Name" : "Depth" }
        isLength(definition.depth, LENGTH_BOUNDS);
        ${precondition}
    }
    {
        ${body}
    });
${after}`;

const lines = (count: number, line: (index: number) => string) => Array.from({ length: count }, (_, i) => line(i)).join('\n');
const body = (text: string) => feature({ body: text });
const precondition = (text: string, more = {}) => feature({ precondition: text, ...more });
/** Editing logic named in the feature's annotation. */
const logic = (text: string, more = {}) =>
  feature({
    annotation: ', "Editing Logic Function" : "bracketLogic"',
    after: `export function bracketLogic(context is Context, id is Id, oldDefinition is map, definition is map,
    isCreating is boolean, specifiedParameters is map, hiddenBodies is Query, clickedButton is string) returns map
{
    ${text}
    return definition;
}`,
    ...more,
  });

/** Each finding as its rule and the text it marks. */
function found(text: string, studios?: ReadonlyMap<string, string>): string[] {
  const lines = text.split('\n');
  return check(text, studios).map(({ rule, line, column, endLine, endColumn }) => {
    const marked = lines.slice(line - 1, endLine);
    marked[marked.length - 1] = marked.at(-1)!.slice(0, endColumn - 1);
    return `${rule}: ${marked.join('\n').slice(column - 1)}`;
  });
}

test('a sound feature gives no findings', () => {
  const text = logic('definition.depth = 2 * inch;', {
    before: `export enum Side { annotation { "Name" : "Left" } LEFT, RIGHT }
predicate isLeft(definition is map) { definition.side == Side.LEFT; }`,
    precondition: `annotation { "Name" : "Side" }
        definition.side is Side;
        if (isLeft(definition) || definition.side != Side.RIGHT)
        {
            annotation { "Name" : "Holes", "Item name" : "hole" }
            definition.holes is array;
            for (var hole in definition.holes)
            {
                annotation { "Name" : "Center", "Filter" : EntityType.VERTEX }
                hole.center is Query;
            }
        }`,
    body: `const sketch = newSketchOnPlane(context, id + "sketch", { "sketchPlane" : XY_PLANE });
        for (var i, hole in definition.holes)
        {
            skCircle(sketch, "circle" ~ i, { "center" : vector(i, 0) * inch, "radius" : definition.depth / 2 });
        }
        skSolve(sketch);
        opExtrude(context, id + "extrude", {
                "entities" : qSketchRegion(id + "sketch"),
                "direction" : XY_PLANE.normal,
                "endBound" : BoundingType.BLIND,
                "endDepth" : definition.depth
            });
        if (definition.side == Side.LEFT)
            opDeleteBodies(context, id + "delete", { "entities" : qCreatedBy(id + "sketch", EntityType.BODY) });`,
  });
  expect(check(text)).toEqual([]);
});

test('a finding says where it is, how bad it is and what to do', () => {
  expect(check(body('opFillet(context, id + "fillet", { "entities" : qNothing(), "radius" : 5 });'))).toEqual([
    {
      rule: 'bare-number',
      level: 'error',
      line: 13,
      column: 80,
      endLine: 13,
      endColumn: 81,
      message: `opFillet's "radius" needs a unit. Write 5 * millimeter, or the unit you mean.`,
    },
  ]);
});

test.each([
  // Names
  [body('opPiont(context, id + "a", {});'), 'undefined: opPiont'],
  [body('println(null);'), 'undefined: null'],
  [body('println(constructor);'), 'undefined: constructor'],
  [body('println(definition.depth is Lenght);'), 'undefined: Lenght'],
  [body('println(Tool::SIZE);'), 'undefined: Tool::SIZE'],
  ['FeatureScript 2960;\nimport(path : "onshape/std/units.fs", version : "2960.0");\nexport const a = qNothing();', 'not-imported: qNothing'],
  [
    'FeatureScript 2960;\nimport(path : "onshape/std/extrusion.fs", version : "2960.0");',
    'unknown-import: import(path : "onshape/std/extrusion.fs", version : "2960.0");',
  ],
  [body('println(BoundingType.THROUGH);'), 'enum-value: THROUGH'],
  [body('const a = 1; println(a); const a = 2; println(a);'), 'redeclared: a'],
  [body('const definition = {}; println(definition);'), 'redeclared: definition'],
  [body('var a = 1; a = a + 1;'), 'unused-variable: a'],
  [feature({ before: 'const inch = 1;' }), 'duplicate-symbol: inch'],
  [feature({ before: 'function f(a is Query) {}\nfunction f(b is Query) {}' }), 'duplicate-overload: f'],
  [feature({ before: 'function double(n) { return n * 2; }', body: 'println(mapArray([1], double));' }), 'function-value: double'],
  [body('println(definition.type);'), 'keyword-field: type'],
  [body('println({ inch : 1 });'), 'bare-key: inch'],
  [body('println(qUnion());'), 'argument-count: qUnion'],
  ['export const a = 1;', 'version-line: '],
  // Calls
  [body('opDeleteBodies(context, id + "a", { "entities" : qNothing(), "bodies" : qNothing() });'), 'map-key: "bodies"'],
  [
    body('const given = { "bodys" : qNothing(), "transform" : identityTransform() }; opTransform(context, id + "a", given);'),
    'map-key: "bodys"',
    'missing-key: opTransform',
  ],
  [body('opFillet(context, id + "a", { "entities" : qNothing() });'), 'missing-key: opFillet'],
  [body('println(rotationAround(line(WORLD_ORIGIN, X_DIRECTION), 45));'), 'bare-number: 45'],
  [body('println(1 * inch + 2);'), 'bare-number: 2'],
  [
    body(
      'const size = 3; const sketch = newSketch(context, id + "s", { "sketchPlane" : qNothing() }); skCircle(sketch, "c", { "center" : vector(0, 0), "radius" : size }); skSolve(sketch);',
    ),
    'bare-number: vector(0, 0)',
    'bare-number: size',
  ],
  // Ids
  [body('opPoint(context, id + "a", {}); opPlane(context, id + "a", { "plane" : XY_PLANE });'), 'repeated-id: id + "a"'],
  [body('opPoint(context, id, {}); opPoint(context, id, {});'), 'repeated-id: id'],
  [body('for (var i = 0; i < 3; i += 1) { opPoint(context, id + "a", {}); }'), 'repeated-id: id + "a"'],
  [body('for (var i in [1, 2]) { for (var j in [i]) { if (j == 1) break; } opPoint(context, id + "a", {}); }'), 'repeated-id: id + "a"'],
  [
    feature({
      before: 'function make(context is Context, id is Id) { opPoint(context, id + "p", {}); }',
      body: 'make(context, id + "a"); make(context, id + "a");',
    }),
    'repeated-id: id + "a"',
  ],
  [body('opPoint(context, id + "a" + "1", {}); opPoint(context, id + "b", {}); opPoint(context, id + "a" + "2", {});'), 'split-id: id + "a" + "2"'],
  // Features
  [precondition('annotation { "Name" : "Width", "Filters" : 4 } definition.width is boolean;'), 'annotation-key: "Filters"'],
  [precondition('annotation { "Name" : "Angle °" } definition.angle is boolean;'), 'annotation-ascii: "Angle °"'],
  [feature({ before: 'annotation { "Feature Type Name" : "Bracket" }\nenum Side { LEFT }' }), 'feature-annotation: "Bracket"'],
  [feature().replace('export const bracket', 'const bracket'), 'feature-annotation: bracket'],
  [feature({ annotation: ', "Editing Logic Function" : "bracketLogc"' }), 'annotation-function: "bracketLogc"'],
  [precondition('isAngle(definition.depth, ANGLE_360_BOUNDS);'), 'duplicate-parameter: isAngle(definition.depth, ANGLE_360_BOUNDS)'],
  [precondition('definition.side is Side;', { before: 'enum Side { LEFT }' }), 'unexported-enum: definition.side is Side'],
  [precondition('if (definition.on) { definition.width is boolean; } definition.on is boolean;'), 'parameter-order: definition.on'],
  [precondition('if (definition.depth > LIMIT) { definition.width is boolean; }', { before: 'const LIMIT = 1 * inch;' }), 'dialog-condition: LIMIT'],
  [precondition('if (definition.path.size == "M3") { definition.width is boolean; }'), 'parameter-field: definition.path.size'],
  [
    precondition('if (outer(definition)) { definition.width is boolean; }', {
      before: 'predicate inner(d is map) { d.depth > 0 * inch; }\npredicate outer(d is map) { inner(d); }',
    }),
    'nested-predicate: outer',
  ],
  [
    precondition('definition.items is array; for (var item in definition.items) { annotation { "Group Name" : "More" } { item.on is boolean; } }'),
    'group-in-array: "More"',
  ],
  [body('println(definition.dept);'), 'unknown-key: dept'],
  [logic('definition.dept = 1 * inch;'), 'unknown-parameter: dept'],
  [logic('println(mapArray([1], function(x) { return x; })); definition.dept = 1 * inch;'), 'unknown-parameter: dept'],
  [precondition('isButton(definition.press);'), 'button: isButton(definition.press)'],
  [logic('if (clickedButton == "pres") println(1);', { precondition: 'isButton(definition.press);' }), 'button: "pres"'],
])('%#. finds the mistake', (text, ...expected) => {
  expect(found(text)).toEqual(expected);
});

test.each([
  ['an operation in each branch', body('if (definition.depth > 1 * inch) { opPoint(context, id + "a", {}); } else { opPoint(context, id + "a", {}); }')],
  [
    'one that follows a branch that may not run',
    body('if (definition.depth > 1 * inch) { opPoint(context, id + "a", {}); } if (definition.depth < 1 * inch) { opPoint(context, id + "a", {}); }'),
  ],
  ['an id that changes in a loop', body('for (var i = 0; i < 3; i += 1) { opPoint(context, id + "a" + i, {}); }')],
  ['a loop that ends after its operation', body('for (var i = 0; i < 3; i += 1) { opPoint(context, id + "a", {}); break; }')],
  ['the whole id beside a part of it', body('opPoint(context, id, {}); opPoint(context, id + "a", {});')],
  ['ids that are free again', body('opPoint(context, id + "a", {}); abortFeature(context, id + "a"); opPoint(context, id + "a", {});')],
  ['a map with keys it works out', body('opFillet(context, id + "a", mergeMaps({ "entities" : qNothing() }, definition));')],
  ['a name that every JavaScript object has', body('const constructor = 1; println(constructor); println(toString(definition));')],
  ['a key read after it was checked for being there', body('if (definition.old != undefined) println(definition.old);')],
  [
    'editing logic that two features share',
    `${logic('if (definition.width != undefined) { definition.width = 1 * inch; } definition.depth = 1 * inch;')}
annotation { "Feature Type Name" : "Plate", "Editing Logic Function" : "bracketLogic" }
export const plate = defineFeature(function(context is Context, id is Id, definition is map)
    precondition { isLength(definition.width, LENGTH_BOUNDS); } {});`,
  ],
  [
    'the same id in another model',
    body(`opPoint(context, id + "a", {});
        for (var i = 0; i < 3; i += 1) { const other = newContextWithDefaults(); opPoint(other, id + "a", {}); println(other); }`),
  ],
  [
    'a function that may return before its operation',
    feature({
      before: 'function make(context is Context, id is Id, on is boolean) { if (!on) { return; } opPoint(context, id + "p", {}); }',
      body: 'make(context, id + "a", true); make(context, id + "a", false);',
    }),
  ],
  [
    "what a feature's precondition takes from a predicate",
    body('extrude(context, id + "e", { "entities" : qNothing(), "symmetric" : true });').replace('common.fs', 'geometry.fs'),
  ],
  ['an annotation that another tool reads', precondition('annotation { "Name" : "Width", "Set By" : "size" } definition.width is boolean;')],
  [
    'the same id in two models',
    feature({ before: 'function make(a is Context, b is Context, id is Id) { opPoint(a, id + "p", {}); opPoint(b, id + "p", {}); }' }),
  ],
  ['a loop over one thing', body('for (var i in [1]) { opPoint(context, id + "a", {}); println(i); }')],
  [
    'a loop over a constant set to another',
    feature({ before: 'const FIRST = [1];\nconst ALL = FIRST;', body: 'for (var i in ALL) { opPoint(context, id + "a", {}); println(i); }' }),
  ],
  ['a loop that may skip its operation', body('for (var i in [1, 2]) { if (i == 1) continue; opPoint(context, id + "a", {}); }')],
  ['a loop that counts to one', feature({ before: 'const ONE = 1;', body: 'for (var i = 0; i < ONE; i += 1) { opPoint(context, id + "a", {}); }' })],
  ['a loop that counts to one in full', body('for (var i = 0; i < 1; i = i + 1) { opPoint(context, id + "a", {}); }')],
  ['a loop that never runs', body('for (var i = 5; i < 3; i -= 4) { opPoint(context, id + "a", {}); }')],
  ['a loop that counts down once', body('for (var i = 1; i > 0; i -= 1) { opPoint(context, id + "a", {}); }')],
  [
    'a loop over one entity',
    body('for (var each in evaluateQuery(context, qNthElement(qEverything(), 0))) { println(each); opPoint(context, id + "a", {}); }'),
  ],
  [
    'a loop over one entity of a query with a name',
    body('const first = qNthElement(qEverything(), 0); for (var each in evaluateQuery(context, first)) { println(each); opPoint(context, id + "a", {}); }'),
  ],
  [
    'sketch geometry left for the solver to place',
    body(
      'const sketch = newSketch(context, id + "s", { "sketchPlane" : qNothing() }); skLineSegment(sketch, "a", {}); skCircle(sketch, "b", {}); skSolve(sketch);',
    ),
  ],
  ['a loop over a constant that holds one thing', body('const items = [1]; for (var i in items) { opPoint(context, id + "a", {}); println(i); }')],
  [
    'an id that may be below the one around it',
    body('const x = "a"; opPoint(context, id + "a" + "1", {}); opPoint(context, id + x + "2", {}); opPoint(context, id + "a" + "3", {});'),
  ],
  ['a key set in brackets', body('definition["extra"] = 5; println(definition.extra);')],
  ['keys worked out as the code runs', body('for (var key in ["a", "b"]) { definition[key] = 1; } println(definition.a);')],
  ['a definition set to something else', body('definition = mergeMaps(definition, { "x" ~ 1 : 1 }); println(definition.extra);')],
  ['a variable that a loop sets', body('var x = 0; for (x in [1 * inch]) { println(x + 1 * inch); }')],
  ['a key named like the value it is given', feature({ before: 'const width = 1;', body: 'println({ width : width });' })],
  [
    'a precondition that no dialog shows',
    `${head}enum Side { LEFT }
export const inner = defineFeature(function(context is Context, id is Id, definition is map)
    precondition { definition.side is Side; if (definition.on) { definition.r is number; } else { definition.r is map; } } {});`,
  ],
  [
    'buttons of two features with one editing logic',
    logic('if (clickedButton == "press" || clickedButton == "pull") println(1);', { precondition: 'isButton(definition.press);' }) +
      `\nannotation { "Feature Type Name" : "Plate", "Editing Logic Function" : "bracketLogic" }
export const plate = defineFeature(function(context is Context, id is Id, definition is map) precondition { isButton(definition.pull); } {});`,
  ],
  ['a description on two lines', feature({ annotation: ', "Feature Type Description" : "One\ntwo"' })],
  ['editing logic that takes the key off again', logic('definition.dept = 1; println(definition.dept); definition.dept = undefined;')],
  ['a key whose type is asked first', body('if (definition.dept is number) println(definition.dept);')],
  ['a key that brackets take off again', logic('definition.dept = 1; definition["dept"] = undefined;')],
])('stays silent about %s', (_, text) => {
  expect(found(text)).toEqual([]);
});

// What a mistake hides may hold what the rest of the text seems to lack.
test.each([
  ['a constant', body('const width = max(1 2) * inch; println(width);').replace('1 2', '1 {'), 'this has {'],
  ['an import', feature().replace('path :', 'path ='), 'Expected : after path'],
  ['the parameters of a function', feature({ before: 'function make(Context context, id) {}', body: 'make(context, id);' }), 'context is Context'],
  ['a list of arguments', body('println(1 2);'), 'Add ,'],
  ['a unit', body('opFillet(context, id + "a", { "entities" : qNothing(), "radius" : 5mm });'), '5 * millimeter'],
  ['what a stray } cuts off', body('const width = 1; } println(width);'), 'closes nothing'],
  ['what follows a comment that never closes', `${body('println(late);')} /* const late = 1;`, 'Add */'],
])('a mistake in %s brings no false ones after it', (_, text, message) => {
  const findings = check(text);
  expect(findings.map(({ rule }) => rule)).toEqual(findings.map(() => 'syntax'));
  expect(findings.map((each) => each.message)).toContainEqual(expect.stringContaining(message));
});

test('a constant from another studio is followed there', () => {
  const text = body('for (var i in ALL) { opPoint(context, id + "a", {}); println(i); }').replace(head, `${head}import(path : "one", version : "1");\n`);
  expect(found(text, new Map([['one', `${head}const FIRST = [1];\nexport const ALL = FIRST;`]]))).toEqual([]);
});

test('a studio imported many times is read once', () => {
  const text = body('println(wall0);').replace(head, `${head}${lines(1500, () => 'import(path : "wall", version : "1");')}\n`);
  const start = performance.now();
  expect(found(text, new Map([['wall', `${head}${lines(1500, (i) => `export const wall${i} = 1;`)}`]]))).toEqual([]);
  expect(performance.now() - start).toBeLessThan(10_000);
}, 20_000);

test('a studio with a mistake may bring any name', () => {
  const text = body('println(wall);').replace(head, `${head}import(path : "wall", version : "1");\n`);
  expect(found(text, new Map([['wall', `${head}export const wall = 1 * ;`]]))).toEqual([]);
});

test("a constant from another studio is measured with that studio's names", () => {
  const text = feature({
    before: 'import(path : "sizes", version : "1");\nconst SCALE = 2;',
    body: 'println(SCALE); opFillet(context, id + "a", { "entities" : qNothing(), "radius" : GAP });',
  });
  expect(found(text, new Map([['sizes', `${head}const SCALE = 1 * inch;\nexport const GAP = 2 * SCALE;`]]))).toEqual([]);
});

test('names from studios that are not at hand are not mistakes, and are checked once they are', () => {
  const text = body('println(wall(1)); println(Kind.B);').replace(head, `${head}import(path : "wall", version : "1");\n`);
  expect(found(text)).toEqual([]);
  const wall = 'FeatureScript 2960;\nexport function wall(a, b) {}\nexport enum Kind { A }\nfunction hidden() {}';
  expect(found(text, new Map([['wall', wall]]))).toEqual(['argument-count: wall', 'enum-value: B']);
});

test('what a newer std may have is only a warning', () => {
  const text = body('println(BoundingType.NEWEST);');
  expect(check(text)[0]!.level).toBe('error');
  // The version of another studio is an id, which says nothing about std.
  const wall = 'import(path : "wall", version : "62653f0a1b2c3d4e5f607182");';
  expect(check(text.replace(head, `${head}${wall}\n`), new Map([['wall', head]]))[0]!.level).toBe('error');
  const [finding] = check(text.replaceAll('2960', '9999'));
  expect(finding).toMatchObject({ rule: 'enum-value', level: 'warning' });
  expect(finding!.message).toContain(`std ${stdVersion}`);
});

test('a name that an older std may not have had is only a warning', () => {
  const text = feature({ before: 'const inch = 1;' });
  expect(check(text)[0]).toMatchObject({ rule: 'duplicate-symbol', level: 'error' });
  expect(check(text.replaceAll('2960', '1200'))[0]).toMatchObject({ rule: 'duplicate-symbol', level: 'warning' });
});

test('an id repeated in a loop that may go round once is only a warning', () => {
  const loop = (head: string) => check(body(`${head} { opPoint(context, id + "a", {}); }`)).map(({ rule, level }) => [rule, level]);
  expect(loop('for (var i = 2; i > 0; i -= 1)')).toEqual([['repeated-id', 'error']]);
  expect(loop('for (var i = 0; i < 3; i = i + 1)')).toEqual([['repeated-id', 'error']]);
  expect(loop('for (var i = 0; i < size(evaluateQuery(context, qEverything())); i += 1)')).toEqual([['repeated-id', 'warning']]);
  expect(loop('while (definition.depth > 1 * inch)')).toEqual([['repeated-id', 'warning']]);
  // The first round alone holds this mistake.
  expect(check(body('while (definition.depth > 1 * inch) { opPoint(context, id + "a", {}); opPoint(context, id + "a", {}); }'))).toContainEqual(
    expect.objectContaining({ rule: 'repeated-id', level: 'error' }),
  );
});

test('studios that pass each other on, and set their constants from each other, may be thousands deep', () => {
  const studio = (i: number) => `FeatureScript 2960;\nexport import(path : "s${i + 1}", version : "1");\nexport const C${i} = C${i + 1};`;
  const studios = new Map(Array.from({ length: 5000 }, (_, i) => [`s${i}`, studio(i)]));
  studios.set('s5000', 'FeatureScript 2960;\nexport const DEEP = 1;');
  const text = body('println(DEEP); println(DEEPER); println(C0 + 1 * inch);').replace(head, `${head}import(path : "s0", version : "1");\n`);
  const before = process.memoryUsage().heapUsed;
  expect(found(text, studios)).toEqual(['undefined: DEEPER']);
  // Read in full from each studio, the constants alone would fill hundreds of megabytes.
  expect(process.memoryUsage().heapUsed - before).toBeLessThan(200_000_000);
});

// Read plainly, each of these takes from half a minute to longer than anyone would wait.
test.each([
  ['loops in loops', body(`${'for (var a in [1, 2]) {'.repeat(90)} opPoint(context, id + "a", {}); ${'}'.repeat(90)}`), 'repeated-id'],
  [
    'loops around many statements',
    body(`${'for (var a = 0; a < 2; a += 1) {'.repeat(180)} opPoint(context, id + "a", {}); ${lines(20_000, () => 'println(1);')} ${'}'.repeat(180)}`),
  ],
  ['branches', body(lines(3000, () => 'if (definition.depth > 1 * inch) { opPoint(context, id + "x", {}); } opPoint(context, id + "p", {});'))],
  [
    'constants made from each other',
    feature({ before: lines(20_000, (i) => `const c${i} = c${i + 1} + c${i + 1};`), precondition: 'isLength(definition.width, c0);' }),
  ],
  [
    'many features that share slow predicates',
    `${head}${lines(60, (i) => `predicate p${i}(d is map) { p${i + 1}(d); p${i + 1}(d); }`)}\npredicate p60(d is map) { d.x is boolean; }\n${lines(
      300,
      (i) =>
        `annotation { "Feature Type Name" : "F" }\nexport const f${i} = defineFeature(function(context is Context, id is Id, d is map) precondition { p0(d); } {});`,
    )}`,
  ],
  ['many ids and many branches', body(lines(990, (i) => `opPoint(context, id + "p${i}", {});`) + lines(3000, () => 'if (definition.depth > 1 * inch) { }'))],
  ['misspelled names', body(lines(4000, (i) => `opExtrud${i}();`))],
  [
    'calls of a long predicate',
    feature({
      before: `predicate p(d is map) { ${lines(3000, (i) => `d.a${i} is boolean;`)} }`,
      precondition: lines(3000, () => 'if (p(definition)) { }'),
    }),
  ],
])(
  'hostile text is checked in reasonable time: %s',
  (_, text, ...expected) => {
    const start = performance.now();
    const rules = check(text).map((finding) => finding.rule);
    // Alone, each takes two seconds at most. The room is for a busy machine.
    expect(performance.now() - start).toBeLessThan(10_000);
    expect(rules).not.toContain('syntax');
    expect(rules).toEqual(expect.arrayContaining(expected));
  },
  20_000,
);
