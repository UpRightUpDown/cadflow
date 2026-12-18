import { describe, expect, it } from 'vitest';
import { checkedAnswer, startOrder } from './functions.ts';

const order = (list: { id: string; needs: { id: string; optional?: boolean }[] }[]) => startOrder(list).map((p) => p.id);

describe('startOrder', () => {
  it('starts each package after those it needs, optional or not, otherwise in the given order', () => {
    expect(
      order([
        { id: 'b', needs: [{ id: 'a' }] },
        { id: 'c', needs: [] },
        { id: 'a', needs: [] },
      ]),
    ).toEqual(['a', 'b', 'c']);
    expect(
      order([
        { id: 'p', needs: [{ id: 'q', optional: true }] },
        { id: 'q', needs: [{ id: 'r' }] },
        { id: 'r', needs: [] },
      ]),
    ).toEqual(['r', 'q', 'p']);
  });
});

describe('checkedAnswer', () => {
  const declared = { id: 'acme.build', description: 'Builds', errors: { 'no-parts': 'No parts.' } } as never;

  // A refusal is cadflow's, from the person, and an outside caller is told so whatever the package declared.
  it("keeps a declared code and the person's refusal, and calls any other error failed", () => {
    expect(checkedAnswer(declared, 'Acme', { error: { code: 'no-parts', message: 'None.' } })).toEqual({ error: { code: 'no-parts', message: 'None.' } });
    expect(checkedAnswer(declared, 'Acme', { error: { code: 'refused', message: 'You said no.' } })).toEqual({
      error: { code: 'refused', message: 'You said no.' },
    });
    expect(checkedAnswer(declared, 'Acme', { error: { code: 'odd', message: 'Odd.' } })).toEqual({ error: { code: 'failed', message: 'Odd.' } });
  });
});
