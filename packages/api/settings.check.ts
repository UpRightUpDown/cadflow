// Checked by tsc with the api's types: page code and host code read a setting at once, and a
// package's own tab awaits it.
import type { Settings, SettingValue } from './cadflow.d.ts';

declare const settings: Settings;
type Is<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

export async function reads(): Promise<boolean[]> {
  const now = settings.get('acme.view');
  const inTab = await settings.read('acme.view');
  const checks: [Is<typeof now, SettingValue>, Is<ReturnType<Settings['read']>, Promise<SettingValue>>, Is<typeof inTab, SettingValue>] = [true, true, true];
  // @ts-expect-error a tab's read answers a promise, not the value
  const unawaited: SettingValue = settings.read('acme.view');
  return [...checks, unawaited !== undefined];
}
