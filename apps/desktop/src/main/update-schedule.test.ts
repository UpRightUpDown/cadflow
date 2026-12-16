import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateSchedule } from './update-schedule.ts';
import type { CheckResult } from './updates.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function schedule(on: boolean, result: CheckResult = 'current') {
  const check = vi.fn<() => Promise<CheckResult>>(async () => result);
  const updates = new UpdateSchedule(check);
  updates.turn(on);
  return { check, updates };
}

describe('UpdateSchedule', () => {
  it('checks 15 seconds after start and every hour after that', () => {
    const { check } = schedule(true);
    vi.advanceTimersByTime(14_999);
    expect(check).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(1);
    expect(check).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3_600_000);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('never checks by itself when off', () => {
    const { check, updates } = schedule(false);
    updates.woke();
    vi.advanceTimersByTime(10 * 3_600_000);
    expect(check).toHaveBeenCalledTimes(0);
  });

  it('stops checking at once when turned off, and does not check again at start when turned back on', () => {
    const { check, updates } = schedule(true);
    vi.advanceTimersByTime(15_000);
    updates.turn(false);
    vi.advanceTimersByTime(10 * 3_600_000);
    expect(check).toHaveBeenCalledTimes(1);
    updates.turn(true);
    vi.advanceTimersByTime(3_599_999);
    expect(check).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('checks 15 seconds after the computer wakes', () => {
    const { check, updates } = schedule(true);
    vi.advanceTimersByTime(15_000);
    updates.woke();
    vi.advanceTimersByTime(15_000);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('tries a failed check once more two minutes later', async () => {
    const { check } = schedule(true, 'failed');
    await vi.advanceTimersByTimeAsync(15_000);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(check).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(check).toHaveBeenCalledTimes(2);
  });
});
