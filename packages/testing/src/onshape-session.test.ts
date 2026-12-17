import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { session } from './onshape-session.ts';

// Runs the page code on a page at `url`, whose request for the current user Onshape answers with `status`.
function judge(url: string, status: number, readyState = 'complete'): Promise<unknown> {
  const { origin, pathname } = new URL(url);
  const fetch = () => Promise.resolve({ status });
  return runInNewContext(session, { location: { origin, pathname }, document: { readyState }, fetch, AbortSignal });
}

it('counts a page as signed in only once Onshape answers it with a user', async () => {
  expect(await judge('https://cad.onshape.com/documents', 200)).toBe('signed-in');
  // A page can sit on /documents after its session has ended: Onshape answers it with no one.
  expect(await judge('https://cad.onshape.com/documents?resourceType=resourcecompanyowner', 204)).toBe('signed-out');
  expect(await judge('https://cad.onshape.com/signin', 200)).toBe('signed-out');
});

it('cannot tell yet while the page loads, off Onshape, or on an answer it does not know', async () => {
  expect(await judge('https://cad.onshape.com/documents', 200, 'loading')).toBe(null);
  expect(await judge('https://example.com/', 200)).toBe(null);
  expect(await judge('https://cad.onshape.com/documents', 500)).toBe(null);
});
