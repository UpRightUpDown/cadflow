import { describe, expect, it } from 'vitest';
import { keepAwake } from './awake.ts';

const tab = () => {
  const throttled: boolean[] = [];
  return { throttled, contents: { isDestroyed: () => false, setBackgroundThrottling: (on: boolean) => throttled.push(on) } };
};

describe('keepAwake', () => {
  it('throttles a tab again only once nothing needs it awake', () => {
    const { throttled, contents } = tab();
    keepAwake(contents, 'step', true);
    keepAwake(contents, 'command 1', true);
    // The step is done while a command aimed at the tab still runs: the tab stays awake.
    keepAwake(contents, 'step', false);
    expect(throttled.at(-1)).toBe(false);
    keepAwake(contents, 'command 2', true);
    keepAwake(contents, 'command 1', false);
    expect(throttled.at(-1)).toBe(false);
    keepAwake(contents, 'command 2', false);
    expect(throttled.at(-1)).toBe(true);
  });
});
