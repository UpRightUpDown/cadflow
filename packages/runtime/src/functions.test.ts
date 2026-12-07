import { describe, expect, it } from 'vitest';
import { startOrder } from './functions.ts';

const order = (list: { id: string; needs: { id: string; optional?: boolean }[] }[]) => startOrder(list).map((p) => p.id);

describe('startOrder', () => {
  it('starts each package after those it needs, otherwise in the given order', () => {
    expect(order([{ id: 'b', needs: [{ id: 'a' }] }, { id: 'c', needs: [] }, { id: 'a', needs: [] }])).toEqual(['c', 'a', 'b']);
  });

  it('starts a required package first even when it lists its dependent as optional', () => {
    expect(order([{ id: 'a', needs: [{ id: 'b', optional: true }] }, { id: 'b', needs: [{ id: 'a' }] }])).toEqual(['a', 'b']);
  });

  it('breaks a loop of optional needs inside the loop, so a package outside it starts after it', () => {
    const p = { id: 'p', needs: [{ id: 'q', optional: true }] };
    const q = { id: 'q', needs: [{ id: 'r', optional: true }] };
    const r = { id: 'r', needs: [{ id: 'q', optional: true }] };
    expect(order([p, q, r])).toEqual(['q', 'p', 'r']);
  });
});
