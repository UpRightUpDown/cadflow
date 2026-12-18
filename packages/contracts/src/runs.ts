import { z } from 'zod';
import { defineOperation } from './operation.ts';
import { tabId } from './operations.ts';
import { fieldProblems } from './value-type.ts';

// Runs: a command asked for now and followed later, so a program can let go of a long command,
// come back for it after losing its connection, and ask for it again without running it twice.

/** How many finished runs cadflow keeps for each caller, and for how long, how many may run at once, and how long runs.get waits. */
export const runLimits = { kept: 50, keptMinutes: 15, running: 20, requestIds: 1000, waitSeconds: 25 } as const;

const runId = z.string().min(1).max(100).describe("The run's id, from runs.start");

const runStatus = z
  .enum(['starting', 'running', 'done', 'stopped', 'failed', 'canceled'])
  .describe(
    "starting: its chain runs and the command's own code has not started. running: its code runs. done: it finished, with result. stopped: a package's handler stopped it before it ran, with stoppedBy. failed: it failed or was refused, with error. canceled: canceled before its own code started, so that code never ran",
  );

const runError = z.object({
  code: z.string().describe("One of commands.run's errors, or internal. not-allowed also when you lost the access before its code started"),
  message: z.string(),
  fields: fieldProblems.optional().describe('For missing-args, invalid-args and invalid-result, what is wrong with each field'),
});

/** A run as its owner reads it. */
const runInfo = z.object({
  id: runId,
  command: z.string(),
  args: z.record(z.string(), z.json()).optional(),
  tab: tabId.optional().describe('The tab it was asked to run in'),
  requestId: z.string().optional(),
  status: runStatus,
  started: z.string().describe('When it was asked for'),
  finished: z.string().optional(),
  cancelRequested: z.literal(true).optional().describe('runs.cancel was asked once its code had started, too late to stop it'),
  result: z.json().optional().describe('What the command gave back, when done; or what the package that stopped it answered'),
  stoppedBy: z.string().optional(),
  error: runError.optional(),
});
export type RunInfo = z.infer<typeof runInfo>;

const notFound = {
  'run-not-found':
    "You have no run with that id. Another caller's runs are never yours to read, a finished run is kept only for a while, and runs last until cadflow closes. A run that is gone may have changed models: check before asking again.",
};

export const runsStart = defineOperation({
  name: 'runs.start',
  description: `Run a command as commands.run does, but answer at once with a run to follow with runs.get. Give a request id, with the start of cadflow it is for, to ask again after losing the answer: the same id with the same command, arguments and tab answers the run it started, and after cadflow starts again it is refused. cadflow remembers your latest ${runLimits.requestIds} request ids; an older one is forgotten, and asking with it runs the command again. Runs and request ids belong to this pairing: a program paired again starts with none. At most ${runLimits.running} of your runs can be starting or running at once.`,
  access: 'act',
  args: z
    .object({
      id: z.string().describe("The command's id"),
      args: z.record(z.string(), z.json()).optional().describe('Arguments for the command, as for commands.run'),
      tab: tabId
        .optional()
        .describe("The tab to run it in, instead of the tab on screen. Only a command that acts in a tab, such as a package's command in Onshape, takes one"),
      requestId: z.string().min(1).max(200).optional().describe('Your own id for this request, to ask again without running it twice. It needs start'),
      start: z
        .string()
        .optional()
        .describe(
          'The start of cadflow you mean, as runs.list answered it. If cadflow has started again since, it refuses rather than run what that start may already have run',
        ),
    })
    // A request id names the start it was made in, so a retry after a restart never runs again.
    .refine((asked) => asked.requestId === undefined || asked.start !== undefined, {
      path: ['start'],
      message: 'A requestId needs the start it was made in, as runs.list answers it',
    }),
  result: z.object({ run: runInfo, joined: z.boolean().describe('Whether the run is one the same request started before') }),
  errors: {
    'command-not-found': 'There is no command with that id.',
    'package-off': "The command's package is installed but turned off, or cannot be used because its manifest has a mistake.",
    'tab-not-found': 'No open tab has that id.',
    'not-in-tab': 'The command does not run in a tab, so it cannot be given one.',
    'not-allowed': 'The command needs more access than you have, or only the person can run it.',
    'request-conflict': 'You used that request id for a different command, arguments or tab.',
    'request-expired': 'You used that request id for a run cadflow no longer keeps. What it did is not known: check before asking again with a new request id.',
    restarted:
      'cadflow has started again since the start you named, and keeps nothing from before. What an earlier request did is not known: check before asking again.',
    'too-many-runs': `You have ${runLimits.running} runs starting or running. Wait for one to finish.`,
  },
});

export const runsGet = defineOperation({
  name: 'runs.get',
  description: `Read one of your runs, with what it was given and what it gave back. A finished run is kept for ${runLimits.keptMinutes} minutes, and only your latest ${runLimits.kept}.`,
  access: 'read',
  args: z.object({
    id: runId,
    wait: z.boolean().default(false).describe(`If it is still starting or running, wait for it to finish, for up to ${runLimits.waitSeconds} seconds`),
  }),
  result: z.object({ run: runInfo }),
  errors: { ...notFound, 'not-allowed': 'The run needs more access than you have now.' },
});

export const runsList = defineOperation({
  name: 'runs.list',
  description: 'List your runs that cadflow keeps and your access can still read, newest first, without what they were given or gave back.',
  access: 'read',
  args: z.object({}),
  result: z.object({
    start: z.string().describe('Which start of cadflow answers. It changes each time cadflow starts, and runs and request ids do not outlive it'),
    runs: z.array(runInfo.omit({ args: true, result: true })),
  }),
  errors: {},
});

export const runsCancel = defineOperation({
  name: 'runs.cancel',
  description:
    "Cancel one of your runs. One still starting is canceled at once, and its command's own code never runs, though packages' handlers in its chain may already have acted. One whose code runs cannot be stopped: it answers canceled false and goes on to its real outcome. That includes waiting for Onshape to open the tab's document, which closing the tab ends.",
  access: 'act',
  args: z.object({ id: runId }),
  result: z.object({ run: runInfo, canceled: z.boolean() }),
  errors: { ...notFound, 'not-allowed': 'The run needs more access than you have now.' },
});
