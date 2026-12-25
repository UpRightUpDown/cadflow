import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Background } from './background.ts';

const minutes = (count: number) => vi.advanceTimersByTime(count * 60_000);
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('closes once no program has used it for a quarter of an hour, and not while one does', () => {
  const close = vi.fn<() => void>();
  const background = new Background(close);
  minutes(14);
  background.use(true);
  minutes(60);
  background.use(false);
  minutes(14);
  background.use(true);
  background.use(false);
  minutes(14);
  expect(close).not.toHaveBeenCalled();
  minutes(1);
  expect(close).toHaveBeenCalledOnce();
});

it('stays open once a person opened it', () => {
  const close = vi.fn<() => void>();
  const background = new Background(close);
  background.end();
  background.use(true);
  background.use(false);
  minutes(60);
  expect(close).not.toHaveBeenCalled();
});
