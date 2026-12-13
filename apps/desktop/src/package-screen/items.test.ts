import { describe, expect, it } from 'vitest';
import { pickRules, same } from './items.ts';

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

describe('same', () => {
  it('tells the same face on two instances of a part apart', () => {
    const face = { kind: 'face', id: 'JIC', surface: 'plane' } as const;
    expect(same({ ...face, path: ['Ma'] }, { ...face, path: ['Ma'] })).toBe(true);
    expect(same({ ...face, path: ['Ma'] }, { ...face, path: ['Mb'] })).toBe(false);
    expect(same(face, face)).toBe(true);
  });
});
