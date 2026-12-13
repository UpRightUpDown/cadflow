import { describe, expect, it } from 'vitest';
import { keepAwake } from './awake.ts';

const tab = () => {
  const throttled: boolean[] = [];
  return { throttled, contents: { isDestroyed: () => false, setBackgroundThrottling: (on: boolean) => throttled.push(on) } };
};

describe('keepAwake', () => {
  it('throttles a tab again only once nothing needs it awake', () => {
    const { throttled, contents } = tab();
    keepAwake(contents, 'sign-in', true);
    keepAwake(contents, 'step', true);
    // Sign-in is done while a step still waits on Onshape: the tab stays awake.
    keepAwake(contents, 'sign-in', false);
    expect(throttled.at(-1)).toBe(false);
    keepAwake(contents, 'step', false);
    expect(throttled.at(-1)).toBe(true);
  });
});
