import { describe, expect, it } from 'vitest';
import { Tour } from './tour.ts';

describe('Tour', () => {
  it('moves on as the person does each step, however they do it', () => {
    const tour = new Tour(() => {});
    expect(tour.step).toBe(null);
    tour.start([1]);
    expect(tour.step).toBe('tabs');

    // Switching to a tab that was already open is not opening one.
    tour.see({ tabs: [1], screen: null });
    expect(tour.step).toBe('tabs');
    tour.see({ tabs: [1, 2], screen: null });
    expect(tour.step).toBe('palette');

    // A screen that is not this step's does not count.
    tour.see({ tabs: [1, 2], screen: 'keys' });
    expect(tour.step).toBe('palette');
    tour.see({ tabs: [1, 2], screen: 'palette' });
    expect(tour.step).toBe('keys');
    tour.see({ tabs: [1, 2], screen: 'keys' });
    expect(tour.step).toBe('packages');
    tour.see({ tabs: [1, 2], screen: 'packages' });
    expect(tour.step).toBe('done');

    // The last row stays until the person closes it.
    tour.see({ tabs: [3], screen: null });
    expect(tour.step).toBe('done');
    tour.end();
    expect(tour.step).toBe(null);
  });

  it('counts a tab opened since the step began, even after one closed', () => {
    const tour = new Tour(() => {});
    tour.start([1, 2]);
    tour.see({ tabs: [2], screen: null });
    expect(tour.step).toBe('tabs');
    tour.see({ tabs: [2, 3], screen: null });
    expect(tour.step).toBe('palette');
  });

  it('takes several steps at once when they are already done', () => {
    const tour = new Tour(() => {});
    tour.start([]);
    tour.see({ tabs: [1], screen: 'palette' });
    expect(tour.step).toBe('keys');
  });

  it('tells when it starts and ends, and starting again begins at the first step', () => {
    let changes = 0;
    const tour = new Tour(() => changes++);
    tour.start([1]);
    tour.see({ tabs: [1, 2], screen: 'palette' });
    tour.start([1, 2]);
    expect(tour.step).toBe('tabs');
    tour.end();
    expect(changes).toBe(3);
  });
});
