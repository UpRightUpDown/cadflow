import type { WebContents } from 'electron';

// A tab out of sight is throttled: its page reads Onshape's socket seconds late and its timers
// stretch. Signing in and a step waiting on Onshape each keep a tab awake, and it is throttled
// again only once neither does.
const needs = new WeakMap<object, Set<string>>();

/** Keeps `contents` awake for `reason`, or lets it go for that reason. */
export function keepAwake(contents: Pick<WebContents, 'isDestroyed' | 'setBackgroundThrottling'>, reason: 'sign-in' | 'step', on: boolean): void {
  if (contents.isDestroyed()) return;
  const set = needs.get(contents) ?? new Set<string>();
  needs.set(contents, set);
  if (on) set.add(reason);
  else set.delete(reason);
  contents.setBackgroundThrottling(set.size === 0);
}
