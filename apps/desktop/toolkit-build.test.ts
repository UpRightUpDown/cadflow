import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { pageToolkit } from './toolkit-build.ts';

describe('the toolkit a tab starts', () => {
  // executeInMainWorld copies the function as text into the page's world, so it must work with
  // nothing but what the page has: here, a world with only the page's addEventListener.
  it('runs on its own in a world of its own', async () => {
    const load = pageToolkit().load as (this: unknown, id: string) => Promise<string>;
    const module = await load.call({ addWatchFile: () => {} }, '\0virtual:cadflow-toolkit');
    const toolkitWorld = module.replace('export default function', 'function');
    const world = { addEventListener: () => {} };
    const made = runInNewContext(`(${toolkitWorld})()`, world) as {
      toolkit: { place(): string; ready(): boolean; call(name: string, args: unknown): unknown };
    };
    expect([made.toolkit.place(), made.toolkit.ready()]).toEqual(['none', false]);
    expect(made.toolkit.call('partStudio.features', {})).toMatchObject({
      error: { code: 'not-available', message: expect.stringContaining('needs the document open with its tab on screen') },
    });
    // A call that needs no open document looks for its piece, and says it is missing.
    expect(await made.toolkit.call('documents.find', {})).toMatchObject({
      error: { code: 'not-available', message: expect.stringContaining('documentServices') },
    });
    expect(made.toolkit.call('nothing.here', {})).toMatchObject({ error: { code: 'unknown-function' } });
    // Onshape's code sees the page's window, so the toolkit leaves nothing on it.
    expect(Object.keys(world)).toEqual(['addEventListener']);
  }, 60_000);
});
