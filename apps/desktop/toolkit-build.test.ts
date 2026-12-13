import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { pageToolkit } from './toolkit-build.ts';

describe('the toolkit a tab starts', () => {
  // executeInMainWorld copies the function as text into the page's world, so it must work with
  // nothing but what the page has: here, a world with nothing in it.
  it('runs on its own in a world of its own', async () => {
    const load = pageToolkit().load as (this: unknown, id: string) => Promise<string>;
    const module = await load.call({ addWatchFile: () => {} }, '\0virtual:cadflow-toolkit');
    const toolkitWorld = module.replace('export default function', 'function');
    const made = runInNewContext(`(${toolkitWorld})({ fail: [] })`, {}) as { toolkit: { place(): string; selfTest(): { ok: boolean }[]; call(name: string, args: unknown): unknown } };
    expect(made.toolkit.place()).toBe('none');
    const checks = made.toolkit.selfTest();
    expect(checks.length).toBeGreaterThan(50);
    expect(checks.every((check) => !check.ok)).toBe(true);
    expect(made.toolkit.call('partStudio.features', {})).toMatchObject({ error: { code: 'not-available' } });
    expect(made.toolkit.call('nothing.here', {})).toMatchObject({ error: { code: 'unknown-function' } });
  }, 60_000);
});
