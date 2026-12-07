import { z } from 'zod';
import { toolkitCheck } from './package.ts';
import type { SettingValue } from './shell.ts';

// The messages between the main process and the page runtime in each tab (channels.page). The page
// trusts the main process, so what it sends has types only; what a page sends is checked here,
// because a page is where Onshape's code and every package's code run.

/** Where the tab on screen is: `none` for a page that is not an Onshape document. */
export const pagePlace = z.enum(['none', 'onshape', 'partStudio', 'assembly']);
export type PagePlace = z.infer<typeof pagePlace>;

/** A package that is on, as a page gets it. */
export interface PagePackage {
  id: string;
  name: string;
  /** Counts up each time the package is read again, so a page knows to restart it. */
  revision: number;
  code: string;
  /** The page code's file inside the user folder, for errors: packages/views/page.js. */
  file: string;
  /** The package's own settings and nothing else's. */
  settings: Record<string, SettingValue>;
}

export type MainToPage =
  | { type: 'packages'; packages: PagePackage[]; onshape: boolean; toolkit: { fail: string[] } }
  | { type: 'settings'; package: string; values: Record<string, SettingValue> }
  | { type: 'run'; call: number; package: string; command: string }
  | { type: 'navigated' };

const packageId = z.string().max(60);
const text = (max: number) => z.string().transform((s) => s.slice(0, max));

export const pageMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello') }),
  z.object({ type: z.literal('place'), place: pagePlace }),
  z.object({ type: z.literal('checks'), checks: z.array(toolkitCheck).max(50) }),
  z.object({ type: z.literal('started'), package: packageId, revision: z.number().int() }),
  z.object({
    type: z.literal('failed'),
    package: packageId,
    revision: z.number().int(),
    message: text(2000),
    line: z.number().int().positive().optional(),
  }),
  z.object({ type: z.literal('result'), call: z.number().int(), value: z.json().optional() }),
  z.object({ type: z.literal('error'), call: z.number().int(), code: text(40), message: text(2000) }),
  z.object({ type: z.literal('log'), package: packageId, level: z.enum(['info', 'warn', 'error']), message: text(10_000) }),
  z.object({ type: z.literal('notice'), package: packageId, text: text(300) }),
]);
export type PageMessage = z.infer<typeof pageMessage>;
