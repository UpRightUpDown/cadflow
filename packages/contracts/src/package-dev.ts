import { z } from 'zod';
import { defineOperation } from './operation.ts';
import { tabId, tabNotFound } from './operations.ts';
import { callFailure, packageNotFound } from './package.ts';

// What a developer, or their agent, uses to see a package at work.

/** What one entry of a package's log is about. */
const packageLogKind = z.enum(['started', 'event', 'command', 'function', 'call', 'sent', 'screen']);

const packageLogEntry = z.object({
  seq: z.number().int().nonnegative().describe("Counts up from 0 each time cadflow starts, across every package's log"),
  time: z.string(),
  package: z.string(),
  kind: packageLogKind.describe(
    "started: its code started in a tab or its host, or failed to. event: one of its handlers ran. command: one of its commands ran. function: one of its functions answered a call. call: it called a toolkit function, as cadflow.<name>, or another package's function. sent: it sent one of its own events. screen: its interface failed in a tab and was turned off there",
  ),
  name: z
    .string()
    .describe(
      'The event, command, function or call, such as selection.changed or cadflow.view.turnTo; for started, the package in a tab, or host for its host',
    ),
  ms: z
    .number()
    .nonnegative()
    .optional()
    .describe('How long it took, in milliseconds. A handler of a before-event counts only its own time, not the rest of the chain it waited on'),
  error: z
    .object({
      code: z.string().optional(),
      message: z.string(),
      at: z.string().optional().describe('Where it was thrown, in your own source through the source map of the page or host file, such as src/page.ts:12:5'),
      stack: z.array(z.string()).optional().describe('Each place in the stack, in your own source where the source map says'),
    })
    .optional()
    .describe('What failed, if it did. For a call, the error the package got back'),
  values: z
    .json()
    .optional()
    .describe('On a failure: the event, or the arguments, it was handling. Long values are cut short. Only a caller with full access gets it'),
});
export type PackageLogEntry = z.infer<typeof packageLogEntry>;

export const packagesLog = defineOperation({
  name: 'packages.log',
  description:
    "Read a package's log since cadflow started: each event it handled, command it ran and function it answered, how long each took, what it called, and what failed, with the place in your source. Kept in memory, the latest few hundred entries per package. Failures also go to cadflow's log.",
  access: 'read',
  args: z.object({
    id: z.string(),
    after: z.number().int().min(-1).optional().describe('Only entries after this seq. Without it, the latest entries'),
    limit: z.number().int().min(1).max(1000).default(200),
    wait: z.boolean().default(false).describe('If no entry is there yet, wait for one, for up to 25 seconds'),
  }),
  result: z.object({
    entries: z.array(packageLogEntry),
    next: z.number().int().describe('Pass as `after` to read on from here'),
  }),
  errors: packageNotFound,
});

export const packagesEval = defineOperation({
  name: 'packages.eval',
  description:
    "Run code in a tab as the package's page code, and answer what it returns. The code is the body of an async function: it reaches the package's `cadflow`, can await, and answers with `return`, such as `return await cadflow.partStudio.features()`. The answer must turn into JSON. Without a tab, the tab on screen. The code runs once the package has started in the tab.",
  access: 'full',
  args: z.object({
    id: z.string().describe('The package the code runs as'),
    code: z.string().min(1).max(100_000),
    tab: tabId.optional(),
  }),
  result: z.object({
    result: z.json().optional().describe('What the code returned, if anything'),
    error: callFailure
      .optional()
      .describe("What the code threw, if it threw: its code, such as a toolkit error's, or failed when it has none, and its message"),
  }),
  errors: {
    ...packageNotFound,
    ...tabNotFound,
    'package-off': 'The package is off, did not start in the tab, or stopped before the code finished.',
    'not-available': 'No tab is open, or the tab has no page yet or is not an Onshape document.',
    'invalid-args': 'The code does not parse. The message says where.',
    failed: 'Its answer could not be turned into JSON, or the tab closed, loaded again or stopped working first.',
    canceled: 'The person ran Stop what is running before it finished.',
  },
});
/** What code run by `packages.eval` gave: what it returned, or what it threw. */
export type Evaluation = z.infer<typeof packagesEval.result>;
