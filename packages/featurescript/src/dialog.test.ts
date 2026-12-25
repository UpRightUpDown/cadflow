import { describe, expect, it } from 'vitest';
import { dialog, type Item } from './dialog.ts';

const std = 'FeatureScript 2960;\nimport(path : "onshape/std/geometry.fs", version : "2960.0");\n';
const feature = (precondition: string, before = '') => `${std}${before}
annotation { "Feature Type Name" : "Slot", "Feature Type Description" : "Cuts a <b>slot</b>.<br>Any size." }
export const slot = defineFeature(function(context is Context, id is Id, definition is map)
    precondition
    {
        ${precondition}
    }
    {
    }, { "through" : true, "side" : Side.RIGHT });
`;
const itemsOf = (precondition: string, before?: string) => dialog(feature(precondition, before)).items;
const find = (items: Item[], id: string): Item | undefined => {
  for (const item of items) {
    const found = item.kind !== 'group' && item.id === id ? item : 'items' in item ? find(item.items, id) : undefined;
    if (found !== undefined) return found;
  }
  return undefined;
};

describe('dialog', () => {
  it('reads each kind of parameter with its label, default, bounds and limits', () => {
    const items = itemsOf(
      `annotation { "Name" : "Width", "UIHint" : [UIHint.SHOW_LABEL, "REMEMBER_PREVIOUS_VALUE"], "Description" : "How <i>wide</i>" }
        isLength(definition.width, { (inch) : [0.1, 0.5, 4], (millimeter) : 12 } as LengthBoundSpec);
        annotation { "Name" : "Depth" }
        isLength(definition.depth, LENGTH_BOUNDS);
        annotation { "Name" : "Side" }
        definition.side is Side;
        annotation { "Name" : "Style", "Default" : BoundingType.THROUGH_ALL }
        definition.style is BoundingType;
        annotation { "Name" : "Open", "Default" : true }
        definition.open is boolean;
        definition.through is boolean;
        annotation { "Name" : "Faces", "Filter" : EntityType.FACE
             && BodyType.SOLID, "MaxNumberOfPicks" : 2 }
        definition.faces is Query;
        annotation { "Name" : "Note", "Default" : "Hi", "MaxLength" : 9 }
        definition.note is string;
        isAnything(definition.value);
        isButton(definition.reset);`,
      'export enum Side { annotation { "Name" : "Left side" } LEFT, RIGHT, annotation { "Hidden" : true } OLD }',
    );
    expect(items).toMatchObject([
      {
        id: 'width',
        label: 'Width',
        description: 'How wide',
        hints: ['SHOW_LABEL', 'REMEMBER_PREVIOUS_VALUE'],
        kind: 'quantity',
        quantity: 'length',
        bounds: { inch: { default: 0.5, min: 0.1, max: 4 }, millimeter: { default: 12 } },
      },
      { id: 'depth', bounds: { inch: { default: 1 }, meter: { default: 0.025, min: -500 } } },
      {
        kind: 'choice',
        options: [
          { value: 'LEFT', label: 'Left side' },
          { value: 'RIGHT', label: 'RIGHT' },
        ],
        default: 'LEFT',
      },
      { kind: 'choice', type: 'BoundingType', default: 'THROUGH_ALL' },
      { kind: 'checkbox', default: true },
      // The map after the lambda is for calls from code, so it does not count here.
      { kind: 'checkbox', default: false },
      { kind: 'query', filter: 'EntityType.FACE && BodyType.SOLID', most: 2 },
      { kind: 'text', default: 'Hi', maxLength: 9 },
      { kind: 'anything', label: 'value' },
      { kind: 'button' },
    ]);
  });

  it('says when a field shows, from the conditions around it', () => {
    const items = itemsOf(
      `definition.a is boolean;
        definition.side is Side;
        if (definition.a && isLeft(definition))
        {
            definition.b is boolean;
            if (definition.side != Side.RIGHT)
                definition.c is boolean;
            else
                definition.d is boolean;
        }
        if (SHOW_OLD) { definition.e is boolean; }`,
      `export enum Side { LEFT, RIGHT }
       const SHOW_OLD = false;
       predicate isLeft(definition is map) { definition.side == Side.LEFT; }`,
    );
    const a = { is: 'equal', id: 'a', value: true };
    const left = { is: 'equal', id: 'side', value: 'LEFT' };
    const right = { is: 'equal', id: 'side', value: 'RIGHT' };
    expect(find(items, 'b')).toMatchObject({ shownWhen: { is: 'all', of: [a, left] } });
    expect(find(items, 'c')).toMatchObject({ shownWhen: { is: 'all', of: [a, left, { is: 'not', of: right }] } });
    expect(find(items, 'd')).toMatchObject({ shownWhen: { is: 'all', of: [a, left, right] } });
    expect(find(items, 'e')).toBeUndefined();
  });

  it('reads groups, the checkbox that turns one on, and the rows of an array', () => {
    const items = itemsOf(`
        definition.draft is boolean;
        annotation { "Group Name" : "Draft", "Driving Parameter" : "draft", "Collapsed By Default" : false }
        {
            if (definition.draft)
                isAngle(definition.angle, ANGLE_360_BOUNDS);
        }
        annotation { "Name" : "Holes", "Item name" : "hole", "Item label template" : "Hole #size" }
        definition.holes is array;
        for (var hole in definition.holes)
        {
            hole.tapped is boolean;
            if (hole.tapped && definition.draft)
                isInteger(hole.size, POSITIVE_COUNT_BOUNDS);
        }`);
    expect(items).toMatchObject([
      { id: 'draft' },
      { kind: 'group', label: 'Draft', drivenBy: 'draft', collapsed: false, items: [{ id: 'angle', shownWhen: { id: 'draft' } }] },
      {
        kind: 'array',
        itemName: 'hole',
        itemLabel: 'Hole #size',
        items: [{ id: 'holes.tapped' }, { id: 'holes.size', shownWhen: { of: [{ id: 'holes.tapped' }, { id: 'draft' }] } }],
      },
    ]);
  });

  it('gives the rows of an array what a loop that stands apart from it holds', () => {
    const items = itemsOf(`
        definition.on is boolean;
        definition.holes is array;
        annotation { "Group Name" : "Rows" }
        {
            if (definition.on)
                for (var hole in definition.holes) { hole.tapped is boolean; }
        }`);
    expect(find(items, 'holes')).toMatchObject({ items: [{ id: 'holes.tapped', shownWhen: { is: 'equal', id: 'on', value: true } }] });
  });

  it('reads a sheet metal feature', () => {
    expect(dialog(feature('definition.on is boolean;').replace('defineFeature', 'defineSheetMetalFeature')).items).toMatchObject([{ id: 'on' }]);
  });

  it('reads a function that is itself annotated as a feature', () => {
    const text = `${std}annotation { "Feature Type Name" : "Slot" }
export function slot(context is Context, id is Id, value is map) precondition { value.on is boolean; } {}`;
    expect(dialog(text)).toMatchObject({ feature: 'slot', title: 'Slot', items: [{ id: 'on' }] });
  });

  it('does not take an enum of the same name for one from a named import', () => {
    const { items, notes } = dialog(feature('definition.size is S::Size;', 'S::import(path : "s", version : "1");\nexport enum Size { WRONG }'));
    expect(items).toMatchObject([{ kind: 'other', type: 'S::Size' }]);
    expect(notes).toEqual([expect.stringContaining('S::Size')]);
  });

  it('reads the parameters that a predicate from std adds', () => {
    const items = itemsOf('booleanStepTypePredicate(definition);\nbooleanStepScopePredicate(definition);');
    expect(find(items, 'operationType')).toMatchObject({ kind: 'choice', type: 'NewBodyOperationType' });
    expect(find(items, 'booleanScope')).toMatchObject({ kind: 'query' });
    // Its file keeps the texts it joins into names to itself.
    const tolerance = dialog(feature('defineLengthTolerance(definition, "width", "Width");'));
    expect(find(tolerance.items, 'widthToleranceType')).toMatchObject({ kind: 'choice', label: 'Tolerance type' });
    expect(tolerance.notes).toEqual([]);
  });

  it('reads what an imported studio adds when it is given one, and says what is missing when it is not', () => {
    const text = feature('sizePredicate(definition, "end");', 'import(path : "sizes", version : "1");');
    const sizes = `${std}export enum Size { S, M }\nexport predicate sizePredicate(definition is map, which is string) { definition[which ~ "Size"] is Size; }`;
    expect(dialog(text, 'slot', new Map([['sizes', sizes]]))).toMatchObject({ items: [{ id: 'endSize', kind: 'choice' }], notes: [] });
    expect(dialog(text).notes).toEqual([expect.stringContaining('sizePredicate is not in this file')]);
  });

  it('reads the levels of a lookup table', () => {
    const table =
      '{ "name" : "size", "displayName" : "Size", "default" : "M3", "entries" : { "M3" : { "name" : "fit", "entries" : { "Close" : 3.2 } }, "M4" : 4 } }';
    expect(itemsOf('annotation { "Lookup Table" : sizes }\ndefinition.size is LookupTablePath;', `const sizes = ${table};`)).toMatchObject([
      { kind: 'lookup', table: { label: 'Size', default: 'M3', options: [{ value: 'M3', next: { label: 'fit' } }, { value: 'M4' }] } },
    ]);
  });

  it('says what reading alone cannot tell', () => {
    const text = feature(`if (size(definition.faces) > 2) { definition.more is boolean; }
        isLength(definition.width, makeBounds(1));
        for (var hole in definition.holes) { hole.on is boolean; }
        definition[nameOf("x")] is boolean;`).replace('"Feature Type Name"', '"Editing Logic Function" : "edit", "Feature Type Name"');
    const { items, notes } = dialog(text);
    expect(items).toMatchObject([
      { id: 'more', shownWhen: { is: 'unknown', text: 'size(definition.faces) > 2' } },
      { id: 'width', bounds: {} },
    ]);
    expect(notes).toEqual([
      expect.stringContaining('size(definition.faces) > 2'),
      expect.stringContaining('makeBounds(1)'),
      expect.stringContaining('definition.holes'),
      expect.stringContaining('nameOf("x")'),
      expect.stringContaining('edit runs in Onshape'),
    ]);
  });

  it('finds a feature by its constant or its title, and names the ones there are', () => {
    const two = feature('') + feature('').replaceAll('slot', 'rib').replace('"Slot"', '"Rib tool"');
    expect(dialog(two, 'Rib tool').feature).toBe('rib');
    expect(dialog(two, 'rib')).toMatchObject({ title: 'Rib tool', description: 'Cuts a rib.\nAny size.' });
    expect(() => dialog(two)).toThrow('Name one: slot, rib.');
    expect(() => dialog(two, 'bolt')).toThrow('no feature called bolt');
    expect(() => dialog(std)).toThrow('holds no feature');
  });

  // Each of these uses the next one twice, so reading it plainly would take 2^60 steps.
  it('stops reading text made to take forever', () => {
    const constants = Array.from({ length: 60 }, (_, i) => `const t${i} = { "name" : "x", "entries" : { "a" : t${i + 1}, "b" : t${i + 1} } };`).join('\n');
    const predicates = Array.from({ length: 60 }, (_, i) => `predicate p${i}(definition is map) { p${i + 1}(definition); p${i + 1}(definition); }`).join('\n');
    const texts = Array.from({ length: 60 }, (_, i) => `const s${i} = s${i + 1} ~ s${i + 1};`).join('\n');
    const read = dialog(
      feature(
        'annotation { "Lookup Table" : t0, "Name" : s0 }\ndefinition.x is LookupTablePath;\np0(definition);',
        `${constants}\nconst t60 = 1;\n${predicates}\npredicate p60(definition is map) { definition.y is boolean; }\n${texts}\nconst s60 = "ab";`,
      ),
    );
    expect(read.notes).toContainEqual(expect.stringContaining('too much work'));
  });

  it('stops reading a chain too long for the stack', () => {
    const chain = Array.from({ length: 3000 }, (_, i) => `predicate p${i}(d is map) { p${i + 1}(d); }`).join('\n');
    const constants = Array.from({ length: 500 }, (_, i) => `const c${i} = ${'-('.repeat(150)}c${i + 1}${')'.repeat(150)};`).join('\n');
    const read = dialog(feature('p0(definition);\nif (p0(definition)) { }\nisLength(definition.x, c0);', `${chain}\n${constants}`));
    expect(read.notes).toContainEqual(expect.stringContaining('too much work'));
  });

  it('keeps a table made of one long text repeated small enough to draw', () => {
    const table = Array.from({ length: 40 }, (_, i) => `const t${i} = { "name" : "${'x'.repeat(5000)}", "entries" : { "a" : t${i + 1}, "b" : t${i + 1} } };`);
    const read = dialog(feature('annotation { "Lookup Table" : t0 }\ndefinition.x is LookupTablePath;', table.join('\n')));
    expect(JSON.stringify(read).length).toBeLessThan(50_000_000);
    expect(read.notes).toContainEqual(expect.stringContaining('too much work'));
  });
});
