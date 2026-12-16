import type { WebContents } from 'electron';

// A tab out of sight is throttled: its page reads Onshape's socket seconds late and its timers
// stretch. A step waiting on Onshape and each command a caller aimed at the tab keep it awake, and
// it is throttled again only once none does.
const needs = new WeakMap<object, Set<string>>();

/** Keeps `contents` awake for `reason`, or lets it go for that reason. */
export function keepAwake(contents: Pick<WebContents, 'isDestroyed' | 'setBackgroundThrottling'>, reason: 'step' | `command ${number}`, on: boolean): void {
  if (contents.isDestroyed()) return;
  const set = needs.get(contents) ?? new Set<string>();
  needs.set(contents, set);
  if (on) set.add(reason);
  else set.delete(reason);
  contents.setBackgroundThrottling(set.size === 0);
}
