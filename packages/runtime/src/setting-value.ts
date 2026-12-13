import type { SettingValue } from '@cadflow/contracts/shell';

/** Whether two values are the same: a list arrives new each time, so it is compared by what it holds. */
export const sameValue = (a: SettingValue | undefined, b: SettingValue | undefined): boolean =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => v === b[i]) : a === b;
