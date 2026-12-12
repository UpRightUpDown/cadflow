import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateSchedule } from './update-schedule.ts';
import type { CheckResult } from './updates.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function schedule(mode: Parameters<UpdateSchedule['setMode']>[0], result: CheckResult = 'current') {
  const check = vi.fn<() => Promise<CheckResult>>(async () => result);
  const updates = new UpdateSchedule(check);
  updates.setMode(mode);
  return { check, updates };
}

describe('UpdateSchedule', () => {
  it('checks 30 seconds after start and every hour after that when automatic', () => {
    const { check } = schedule('automatic');
    vi.advanceTimersByTime(29_999);
    expect(check).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(1);
    expect(check).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3_600_000);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('checks once, 30 seconds after start, when set to check only at start', () => {
    const { check } = schedule('start');
    vi.advanceTimersByTime(10 * 3_600_000);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('never checks by itself when set to check only when asked, or off', () => {
    for (const mode of ['manual', 'off'] as const) {
      const { check } = schedule(mode);
      vi.advanceTimersByTime(10 * 3_600_000);
      expect(check).toHaveBeenCalledTimes(0);
    }
  });

  it('stops checking at once when turned off, and does not check again at start when turned back on', () => {
    const { check, updates } = schedule('automatic');
    vi.advanceTimersByTime(30_000);
    updates.setMode('off');
    vi.advanceTimersByTime(10 * 3_600_000);
    expect(check).toHaveBeenCalledTimes(1);
    updates.setMode('start');
    vi.advanceTimersByTime(10 * 3_600_000);
    expect(check).toHaveBeenCalledTimes(1);
    updates.setMode('automatic');
    vi.advanceTimersByTime(3_600_000);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('checks 15 seconds after the computer wakes when automatic, and not otherwise', () => {
    const { check, updates } = schedule('automatic');
    vi.advanceTimersByTime(30_000);
    updates.woke();
    vi.advanceTimersByTime(15_000);
    expect(check).toHaveBeenCalledTimes(2);
    updates.setMode('start');
    updates.woke();
    vi.advanceTimersByTime(3_600_000);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('tries a failed check once more two minutes later', async () => {
    const { check } = schedule('automatic', 'failed');
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(check).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(check).toHaveBeenCalledTimes(2);
  });
});
