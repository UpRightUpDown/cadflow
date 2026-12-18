import { describe, expect, it } from 'vitest';
import { recorderHold } from './recorder-hold.ts';

const press = () => {
  const key = { prevented: false, stopped: false, preventDefault: () => void (key.prevented = true), stopPropagation: () => void (key.stopped = true) };
  return key;
};

describe('recorderHold', () => {
  it('takes every key while it records, so none reaches the page', () => {
    const hold = recorderHold();
    const esc = press();
    expect(hold.take(esc)).toBe(true);
    expect(esc).toMatchObject({ prevented: true, stopped: true });
  });

  it('lets an Esc pressed after it finished, before its listener is removed, reach the page', () => {
    const hold = recorderHold();
    hold.take(press());
    expect(hold.finish()).toBe(true);
    const esc = press();
    expect(hold.take(esc)).toBe(false);
    expect(esc).toMatchObject({ prevented: false, stopped: false });
  });

  it('finishes once, so a save that resolves after Esc ends nothing again', () => {
    const hold = recorderHold();
    expect(hold.finish()).toBe(true);
    expect(hold.finish()).toBe(false);
  });
});
