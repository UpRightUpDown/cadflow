import { expect, test } from 'vitest';
import type { Dialog, Field } from './dialog.ts';
import { besideWhich, holds, problemWith, rowLabel, startIn, startOf } from './mockup-page.js';
import { mockup } from './mockup.ts';

const dialogWith = (text: string): Dialog => ({
  feature: text,
  title: text,
  description: text,
  notes: [text],
  items: [
    { kind: 'group', label: text, collapsed: false, items: [{ kind: 'text', id: text, label: text, description: text, hints: [text], default: text }] },
    { kind: 'choice', id: 'side', label: text, hints: [], type: text, options: [{ value: text, label: text }], default: text },
    { kind: 'query', id: 'face', label: text, hints: [], filter: text },
  ],
});

test('text from the FeatureScript cannot leave the block of data it is in', () => {
  const plain = mockup(dialogWith('Depth'));
  for (const hostile of ['</script><script>alert(1)</script>', '<!--<script>', '"><img src=x onerror=alert(1)>', '</style>', '${alert(1)}', "'+alert(1)+'"]) {
    const page = mockup(dialogWith(hostile));
    const block = /<script type="application\/json" id="dialog">([^<]*)<\/script>/.exec(page)!;
    expect(JSON.parse(block[1]!)).toEqual(dialogWith(hostile));
    // Everything around the data is the same whatever the text says.
    expect(page.replace(block[1]!, () => '')).toBe(plain.replace(JSON.stringify(dialogWith('Depth')), ''));
  }
});

test('the page may run only its own script and load nothing', () => {
  const page = mockup(dialogWith('Depth'));
  expect(page).toMatch(/http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-[^']+'; style-src 'sha256-[^']+'; /);
  expect(page.match(/https?:\/\/[^\s'"]+/g)).toEqual(['http://www.w3.org/2000/svg']);
});

test('a condition reads the row it is in, then what the row is in, and says when it cannot tell', () => {
  const outer = { values: new Map<string, unknown>([['on', true]]) };
  const row = { values: new Map<string, unknown>([['holes.count', '3']]), outer };
  const on = { is: 'equal', id: 'on', value: true } as const;
  const unsure = { is: 'unknown', text: 'f()' } as const;
  expect(holds({ is: 'all', of: [on, { is: 'equal', id: 'holes.count', value: 3 }] }, row)).toBe(true);
  expect(holds({ is: 'not', of: on }, row)).toBe(false);
  expect(holds({ is: 'not', of: unsure }, row)).toBeUndefined();
  expect(holds({ is: 'all', of: [unsure, { is: 'not', of: on }] }, row)).toBe(false);
  expect(holds({ is: 'any', of: [unsure, on] }, row)).toBe(true);
  expect(holds({ is: 'equal', id: 'elsewhere', value: true }, row)).toBeUndefined();
});

const length: Field & { kind: 'quantity' } = {
  kind: 'quantity',
  quantity: 'length',
  id: 'depth',
  label: 'Depth',
  hints: [],
  bounds: { meter: { default: 0.025, min: 0, max: 0.254 }, inch: { default: 1 } },
};

test('a length starts at the default for the unit shown, with limits given in any unit', () => {
  expect(startOf(length, 'inch')).toEqual({ start: '1 in', min: 0, max: 10 });
  expect(startOf(length, 'millimeter')).toEqual({ start: '25 mm', min: 0, max: 254 });
});

test('a value outside the limits says what fits, and an expression is let through', () => {
  expect(problemWith(length, '10 in', 'inch')).toBeUndefined();
  // A tenth of a millimeter, whose inches are rounded as they are written.
  const small: typeof length = { ...length, bounds: { meter: { default: 0.0001, min: 0.0001 } } };
  expect(problemWith(small, startOf(small, 'inch').start, 'inch')).toBeUndefined();
  expect(problemWith(length, '11', 'inch')).toBe('Enter 10 in or less.');
  expect(problemWith(length, '-1 mm', 'inch')).toBe('Enter 0 in or more.');
  expect(problemWith(length, '#width / 2', 'inch')).toBeUndefined();
  expect(problemWith(length, '100 IN', 'inch')).toBe('Enter 10 in or less.');
  expect(problemWith(length, '1 rad', 'inch')).toBe('Enter a length, such as 1 in.');
  const count = { ...length, quantity: 'integer', bounds: { unitless: { default: 2, min: 1 } } } as const;
  expect(problemWith(count, '1.5', 'inch')).toBe('Enter a whole number.');
  expect(problemWith(count, '5000 mm', 'inch')).toBe('Enter a number without a unit.');
});

const rowThat = (hidden: boolean) => ({ hidden }) as HTMLElement;

// std's Plane has an offset or an angle, then the arrow for whichever shows.
test('an arrow goes beside the last row that shows, or in a row of its own', () => {
  const [offset, angle, box] = [rowThat(false), rowThat(true), rowThat(false)];
  const rows = [
    { row: offset, takes: true },
    { row: angle, takes: true },
  ];
  expect(besideWhich(rows)).toBe(offset);
  expect(besideWhich([{ row: angle, takes: true }])).toBeUndefined();
  expect(besideWhich([...rows, { row: box, takes: false }])).toBeUndefined();
});

test('a field of a new row starts as the row before is set, when its hint says so', () => {
  const place = { values: new Map(), last: { values: new Map([['depth', '3 in']]) } };
  expect(startIn(length, place, '1 in')).toBe('1 in');
  expect(startIn({ ...length, hints: ['MATCH_LAST_ARRAY_ITEM'] }, place, '1 in')).toBe('3 in');
});

test("a row is named by the feature's own template, without what is empty", () => {
  const holes: Field & { kind: 'array' } = {
    kind: 'array',
    id: 'holes',
    label: 'Holes',
    hints: [],
    itemName: 'hole',
    itemLabel: '#size hole [#center]',
    items: [{ kind: 'choice', id: 'holes.size', label: 'Size', hints: [], type: 'Size', options: [{ value: 'NO_10', label: '#10' }] }],
  };
  expect(rowLabel(holes, { values: new Map([['holes.size', 'NO_10']]) }, 1)).toBe('#10 hole');
  expect(rowLabel({ ...holes, itemLabel: undefined }, { values: new Map() }, 2)).toBe('Hole 2');
});
