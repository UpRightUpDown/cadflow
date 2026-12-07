import { describe, expect, it } from 'vitest';
import { startOrder } from './functions.ts';

const order = (list: { id: string; needs: { id: string; optional?: boolean }[] }[]) => startOrder(list).map((p) => p.id);

describe('startOrder', () => {
  it('starts each package after those it needs, optional or not, otherwise in the given order', () => {
    expect(order([{ id: 'b', needs: [{ id: 'a' }] }, { id: 'c', needs: [] }, { id: 'a', needs: [] }])).toEqual(['a', 'b', 'c']);
    expect(order([{ id: 'p', needs: [{ id: 'q', optional: true }] }, { id: 'q', needs: [{ id: 'r' }] }, { id: 'r', needs: [] }])).toEqual(['r', 'q', 'p']);
  });

});
