import { describe, expect, it } from 'vitest';
import { resultShape } from './result-shape.ts';

describe('resultShape', () => {
  it('says when a run gave nothing back, and shows one value as text', () => {
    expect(resultShape(undefined)).toEqual({ kind: 'nothing' });
    expect(resultShape(0)).toEqual({ kind: 'text', text: '0' });
    expect(resultShape(null)).toEqual({ kind: 'text', text: 'null' });
  });

  it('lists plain values and puts rows of plain values in a table, a blank where a row has no value', () => {
    expect(resultShape(['e1', 'e2'])).toEqual({ kind: 'list', items: ['e1', 'e2'] });
    expect(
      resultShape([
        { edge: 'e1', length: 0.31 },
        { edge: 'e2', unit: 'mm' },
      ]),
    ).toEqual({
      kind: 'table',
      columns: ['edge', 'length', 'unit'],
      rows: [
        ['e1', 0.31, null],
        ['e2', null, 'mm'],
      ],
    });
  });

  it('shows rows with no values as JSON, and a column named constructor blank where a row lacks it', () => {
    expect(resultShape([{}, {}])).toEqual({ kind: 'json', text: JSON.stringify([{}, {}], null, 2) });
    expect(resultShape([{ constructor: 1 }, { a: 2 }])).toEqual({
      kind: 'table',
      columns: ['constructor', 'a'],
      rows: [
        [1, null],
        [null, 2],
      ],
    });
  });

  it('keeps an empty list a list, and shows anything deeper as JSON', () => {
    expect(resultShape([])).toEqual({ kind: 'list', items: [] });
    expect(resultShape([{ edge: { id: 'e1' } }]).kind).toBe('json');
    expect(resultShape({ count: 3 })).toEqual({ kind: 'json', text: '{\n  "count": 3\n}' });
  });
});
