import { describe, expect, it } from 'vitest';
import { pickRules, placesOf, same } from './items.ts';

describe('pickRules', () => {
  it('takes one kind or several, and without a count picks one item', () => {
    expect(pickRules({ kind: 'face', prompt: 'Pick' })).toEqual({ kinds: ['face'], min: 1, max: 1, many: false });
    expect(pickRules({ kind: ['face', 'edge'], prompt: 'Pick' })).toEqual({ kinds: ['face', 'edge'], min: 1, max: 1, many: false });
  });

  it('reads a count as exactly that many, and a range as at least and at most', () => {
    expect(pickRules({ kind: 'edge', prompt: 'Pick', count: 3 })).toMatchObject({ min: 3, max: 3, many: true });
    expect(pickRules({ kind: 'edge', prompt: 'Pick', count: { min: 2 } })).toMatchObject({ min: 2, max: Infinity, many: true });
    expect(pickRules({ kind: 'edge', prompt: 'Pick', count: { max: 4 } })).toMatchObject({ min: 1, max: 4, many: true });
  });

  it('names what is wrong with a kind, prompt, filter or count', () => {
    expect(() => pickRules({ kind: 'part', prompt: 'Pick' })).toThrow(/kind must be/);
    expect(() => pickRules({ kind: [], prompt: 'Pick' })).toThrow(/kind must be/);
    expect(() => pickRules({ kind: 'face', prompt: ' ' })).toThrow(/prompt/);
    expect(() => pickRules({ kind: 'face', prompt: 'Pick', filter: 1 })).toThrow(/filter/);
    for (const count of [0, 1.5, { min: 3, max: 2 }, { min: 0 }, 'two']) {
      expect(() => pickRules({ kind: 'face', prompt: 'Pick', count })).toThrow(/count/);
    }
  });
});

describe('placesOf', () => {
  it('takes points and the points that bound a selected thing, round things by their rims', () => {
    expect(placesOf([1, 2, 3])).toEqual([[1, 2, 3]]);
    expect(placesOf([[1, 2, 3], { kind: 'vertex', id: 'a', point: [4, 5, 6] }])).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ]);
    expect(placesOf({ kind: 'edge', id: 'a', curve: 'line', from: [0, 0, 0], to: [0, 0, 9] })).toEqual([
      [0, 0, 0],
      [0, 0, 9],
    ]);
    const rim = placesOf({ kind: 'edge', id: 'a', curve: 'circle', center: [10, 0, 5], axis: [0, 0, 1], radius: 2 })!;
    for (const place of rim) expect([Math.hypot(place[0] - 10, place[1]), place[2]]).toEqual([expect.closeTo(2), 5]);
    expect(Math.max(...rim.map((place) => place[0]))).toBeCloseTo(12);
    expect(Math.min(...rim.map((place) => place[1]))).toBeCloseTo(-2);
    const hole = placesOf({
      kind: 'face',
      id: 'a',
      surface: 'cylinder',
      origin: [0, 0, 0],
      axis: [1, 0, 0],
      radius: 3,
      ends: [
        [0, 0, 0],
        [20, 0, 0],
      ],
    })!;
    expect(new Set(hole.map((place) => place[0]))).toEqual(new Set([0, 20]));
  });

  it('gives none for the pointer, a flat face, whose origin may lie off it, and a thing with no place', () => {
    for (const at of [
      'pointer',
      [],
      { kind: 'face', id: 'a', surface: 'plane', origin: [0, 0, 0], normal: [0, 0, 1] },
      [{ kind: 'part', id: 'a', name: 'Part 1' }],
    ])
      expect(placesOf(at)).toEqual([]);
  });

  it('answers null for anything else', () => {
    for (const at of [undefined, null, 'mouse', 5, [1, 2], [1, 2, Number.NaN], [[1, 2, 3], 'pointer'], { id: 'a' }]) expect(placesOf(at)).toBeNull();
  });
});

describe('same', () => {
  it('tells the same face on two instances of a part apart', () => {
    const face = { kind: 'face', id: 'JIC', surface: 'plane' } as const;
    expect(same({ ...face, path: ['Ma'] }, { ...face, path: ['Ma'] })).toBe(true);
    expect(same({ ...face, path: ['Ma'] }, { ...face, path: ['Mb'] })).toBe(false);
    expect(same(face, face)).toBe(true);
  });
});
