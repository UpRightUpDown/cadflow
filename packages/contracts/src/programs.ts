import { z } from 'zod';
import { defineOperation } from './operation.ts';

// Paired programs: outside programs the person let in, each with its own token and access level.
// docs/internals/04_control.md explains pairing.

const access = z.enum(['read', 'act', 'full']);

/** What a program sends first on `/pair`: who it is and the access it asks for. */
export const pairAsk = z.object({
  name: z.string().trim().min(1).max(60).regex(/^[^\n\r\u2028\u2029]*$/, 'Keep it on one line').describe('The name the person sees, such as "Bill of materials script"'),
  access: access.describe('read only looks, act also runs commands and changes tabs and models, full also installs packages'),
});
export type PairAsk = z.infer<typeof pairAsk>;

/** cadflow's one answer on `/pair`, after which it closes the connection. */
export const pairAnswer = z.union([
  z.object({ approved: z.literal(true), token: z.string(), access }),
  z.object({ approved: z.literal(false), reason: z.string() }),
]);
export type PairAnswer = z.infer<typeof pairAnswer>;

export const programInfo = z.object({
  id: z.string(),
  name: z.string(),
  access,
  paired: z.string().describe('When the person approved it, as an ISO time'),
  lastActed: z.string().nullable().describe('When it last called an operation, as an ISO time, or null if it never has'),
});
export type ProgramInfo = z.infer<typeof programInfo>;

/** The program waiting for the person to approve it, if one is. */
export const pairingInfo = z.object({ name: z.string(), access });
export type PairingInfo = z.infer<typeof pairingInfo>;

const nothingWaiting = { 'nothing-waiting': 'No program is waiting to pair.' };

export const programsList = defineOperation({
  name: 'programs.list',
  description: 'List the paired programs, and the program waiting to pair if one is.',
  access: 'full',
  args: z.object({}),
  result: z.object({ programs: z.array(programInfo), waiting: pairingInfo.nullable() }),
  errors: {},
});

export const programsApprove = defineOperation({
  name: 'programs.approve',
  description: 'Pair the program waiting to pair, at the access it asked for or lower. Only the person can approve, on the Programs screen.',
  access: 'full',
  args: z.object({ access: access.optional().describe('The access to give it, no more than it asked for. Leave it out to give what it asked for') }),
  result: z.object({ program: programInfo }),
  errors: {
    ...nothingWaiting,
    'not-allowed': 'An outside program asked to approve. Only the person can.',
    'too-much': 'The access is more than the program asked for.',
    'not-saved': 'programs.json could not be written. Nothing was paired.',
  },
});

export const programsDecline = defineOperation({
  name: 'programs.decline',
  description: 'Turn away the program waiting to pair.',
  access: 'full',
  args: z.object({}),
  result: z.object({}),
  errors: nothingWaiting,
});

export const programsRevoke = defineOperation({
  name: 'programs.revoke',
  description: "Unpair a program: its token stops working at once and its open connections close.",
  access: 'full',
  args: z.object({ id: z.string() }),
  result: z.object({}),
  errors: {
    'program-not-found': 'No paired program has that id.',
    'not-saved': 'programs.json could not be written. The program is unpaired until cadflow closes.',
  },
});
