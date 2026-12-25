import { z } from 'zod';
import { defineOperation } from './operation.ts';
import { problem } from './operations.ts';

// Paired programs: outside programs the person let in, each with its own token and access level.
// apps/docs/src/content/docs/contribute/internals/control.mdoc explains pairing.

const access = z.enum(['read', 'act', 'full']);
const lasts = z
  .literal('connection')
  .optional()
  .describe(
    'connection pairs it for one JSON-RPC connection only: cadflow unpairs it when that connection closes, and on its next start if it never connected. Left out, it stays paired until the person unpairs it',
  );

/** What a program sends first on `/pair`: who it is and the access it asks for. */
export const pairAsk = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[^\n\r\u2028\u2029]*$/, 'Keep it on one line')
    .describe('The name the person sees, such as "Bill of materials script"'),
  access: access.describe('read only looks, act also runs commands and changes tabs and models, full also installs packages'),
  lasts,
});
export type PairAsk = z.infer<typeof pairAsk>;

/** cadflow's one answer on `/pair`, after which it closes the connection. */
export const pairAnswer = z.union([
  z.object({ approved: z.literal(true), token: z.string(), access }),
  z.object({
    approved: z.literal(false),
    reason: z.string(),
    again: z.literal(true).optional().describe('cadflow could not ask the person yet, so asking again soon is right. Left out, the person said no'),
  }),
]);
export type PairAnswer = z.infer<typeof pairAnswer>;

/**
 * What a program may do to a model: only read it, ask the person before each change, or change it.
 * A program at read access only reads, and one at full access changes freely, as it could install code that does.
 */
const changes = z.enum(['read', 'ask', 'allow']);
export type Changes = z.infer<typeof changes>;

/** An Onshape document by the id in its address, with the name its tab had when the person chose. */
const documentRef = z.object({ id: z.string().regex(/^[0-9a-f]{24}$/), name: z.string().max(200) });

export const programInfo = z.object({
  id: z.string(),
  name: z.string(),
  access,
  changes: changes.describe('What it may do to a model in a document with no choice of its own'),
  documents: z.array(documentRef.extend({ changes })).describe('Documents where the person chose differently'),
  paired: z.string().describe('When the person approved it, as an ISO time'),
  lastActed: z.string().nullable().describe('When it last called an operation, as an ISO time, or null if it never has'),
  lasts,
});
export type ProgramInfo = z.infer<typeof programInfo>;

/** The program waiting for the person to approve it, if one is. */
export const pairingInfo = z.object({ name: z.string(), access, lasts });
export type PairingInfo = z.infer<typeof pairingInfo>;

const nothingWaiting = { 'nothing-waiting': 'No program is waiting to pair.' };

export const programsList = defineOperation({
  name: 'programs.list',
  description: 'List the paired programs, the program waiting to pair if one is, and any mistakes in programs.json.',
  access: 'full',
  args: z.object({}),
  result: z.object({ programs: z.array(programInfo), waiting: pairingInfo.nullable(), problems: z.array(problem) }),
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

export const programsSetChanges = defineOperation({
  name: 'programs.setChanges',
  description:
    'Choose what a program at act access may do to models: read, ask before each change, or allow. With document, only in that document, and null changes forgets the choice there. Only the person can choose, on the Programs screen or the palette.',
  access: 'full',
  args: z.object({ id: z.string(), changes: changes.nullable(), document: documentRef.optional() }),
  result: z.object({ program: programInfo }),
  errors: {
    'program-not-found': 'No paired program has that id.',
    'not-allowed': 'An outside program asked. Only the person can choose.',
    'not-act': 'The program does not have act access: one at read access only reads, one at full access changes freely.',
    'invalid-args': 'null changes needs a document: a program always has a choice of its own.',
    'not-saved': 'programs.json could not be written. Nothing changed.',
  },
});

/** A change outside programs asked for, waiting for the person: who asked, where, and what it does. */
export const approvalInfo = z.object({
  id: z.number().int().describe('Which change this is, so an answer goes to the change the person saw'),
  programs: z.array(z.string()).describe('The names of the programs it is for'),
  document: documentRef.nullable().describe('The document it changes, or null when its tab has none'),
  what: z.array(z.string()).describe('What it does, a line each'),
  more: z.number().int().min(0).describe('How many more wait after it'),
  unsaved: z.string().optional().describe('Why Always allow here could not be saved for it, which leaves it waiting'),
});
export type ApprovalInfo = z.infer<typeof approvalInfo>;

export const programsRevoke = defineOperation({
  name: 'programs.revoke',
  description: 'Unpair a program: its token stops working at once and its open connections close.',
  access: 'full',
  args: z.object({ id: z.string() }),
  result: z.object({}),
  errors: {
    'program-not-found': 'No paired program has that id.',
    'not-saved':
      'programs.json could not be written. The program is unpaired until cadflow closes, and taken out of the file the next time cadflow reads or writes it.',
  },
});
