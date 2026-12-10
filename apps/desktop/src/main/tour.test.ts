import { describe, expect, it } from 'vitest';
import { Tour } from './tour.ts';

describe('Tour', () => {
  it('opens on the welcome, which waits for the person to begin', () => {
    const tour = new Tour(() => {});
    expect(tour.step).toBe(null);
    tour.start();
    expect(tour.step).toBe('welcome');
    tour.see({ tabs: [1, 2], screen: 'palette' });
    expect(tour.step).toBe('welcome');
  });

  it('moves on as the person does each step, however they do it', () => {
    const tour = new Tour(() => {});
    tour.start();
    tour.see({ tabs: [1], screen: null });
    tour.next();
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

    // The last step stays until the person closes it.
    tour.see({ tabs: [3], screen: null });
    expect(tour.step).toBe('done');
    tour.next();
    expect(tour.step).toBe(null);
  });

  it('counts a tab opened since the step began, even after one closed', () => {
    const tour = new Tour(() => {});
    tour.start();
    tour.see({ tabs: [1, 2], screen: null });
    tour.next();
    tour.see({ tabs: [2], screen: null });
    expect(tour.step).toBe('tabs');
    tour.see({ tabs: [2, 3], screen: null });
    expect(tour.step).toBe('palette');
  });

  it('goes back a step without the step counting as done again', () => {
    const tour = new Tour(() => {});
    tour.start();
    tour.see({ tabs: [1], screen: null });
    tour.next();
    tour.see({ tabs: [1, 2], screen: null });
    tour.see({ tabs: [1, 2], screen: 'palette' });
    expect(tour.step).toBe('keys');

    // The palette is still open: going back to its step waits for it to open again.
    tour.back();
    tour.see({ tabs: [1, 2], screen: 'palette' });
    expect(tour.step).toBe('palette');
    tour.back();
    tour.see({ tabs: [1, 2], screen: null });
    expect(tour.step).toBe('tabs');
    tour.see({ tabs: [1, 2, 4], screen: null });
    expect(tour.step).toBe('palette');

    tour.back();
    tour.back();
    tour.back();
    expect(tour.step).toBe('welcome');
  });

  it('tells when it changes, and starting again begins at the welcome', () => {
    let changes = 0;
    const tour = new Tour(() => changes++);
    tour.start();
    tour.next();
    tour.back();
    tour.next();
    tour.start();
    expect(tour.step).toBe('welcome');
    tour.end();
    expect(tour.step).toBe(null);
    expect(changes).toBe(6);
  });
});
