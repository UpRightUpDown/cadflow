import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IdleWatch } from './idle.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('IdleWatch', () => {
  it('says the person became idle after the set time with no input, and active once input comes again', async () => {
    let idleFor = 0;
    const said: string[] = [];
    const watch = new IdleWatch({ idleSeconds: () => idleFor, after: 300, every: 5000, emit: (name) => said.push(name) });
    watch.update(true);
    idleFor = 299;
    await vi.advanceTimersByTimeAsync(5000);
    idleFor = 300;
    await vi.advanceTimersByTimeAsync(5000);
    idleFor = 320;
    await vi.advanceTimersByTimeAsync(5000);
    idleFor = 2;
    await vi.advanceTimersByTimeAsync(5000);
    expect(said).toEqual(['person.idle', 'person.active']);
  });

  it('looks only while a package listens', async () => {
    let looks = 0;
    const watch = new IdleWatch({ idleSeconds: () => (looks++, 0), after: 300, every: 5000, emit: () => {} });
    await vi.advanceTimersByTimeAsync(20_000);
    watch.update(true);
    watch.update(true);
    await vi.advanceTimersByTimeAsync(10_000);
    watch.update(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(looks).toBe(2);
  });
});
