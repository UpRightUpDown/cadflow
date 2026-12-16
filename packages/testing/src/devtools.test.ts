import { describe, expect, it } from 'vitest';
import { judge } from './devtools.ts';

const page = { onshape: true, path: '/documents', ready: true };

describe('judge', () => {
  it('counts a page that stays on /documents signed out when Onshape says its session has ended', () => {
    expect(judge({ ...page, session: 'signed-out' }, false)).toBe('signed-out');
    expect(judge({ ...page, session: 'signed-in' }, false)).toBe('signed-in');
  });

  it('knows nothing yet before Onshape has answered or the page has loaded', () => {
    expect(judge({ ...page, session: null }, false)).toBeUndefined();
    expect(judge({ ...page, ready: false, session: 'signed-in' }, false)).toBeUndefined();
  });

  it('counts the sign-in page signed out, and waits there while a person signs in', () => {
    expect(judge({ ...page, path: '/signin', session: null }, false)).toBe('signed-out');
    expect(judge({ ...page, path: '/signin', session: null }, true)).toBeUndefined();
    expect(judge({ ...page, session: 'signed-out' }, true)).toBeUndefined();
    expect(judge({ ...page, session: 'signed-in' }, true)).toBe('signed-in');
  });
});
