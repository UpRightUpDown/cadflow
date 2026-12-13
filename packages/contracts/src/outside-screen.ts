import { z } from 'zod';
import { defineOperation } from './operation.ts';
import { tabId, tabNotFound } from './operations.ts';

// What an outside program shows in a tab's Onshape page: a question, a pick, a progress note and
// labels. Each draws in a world cadflow makes for outside programs in the tab, with the same
// screen library packages use, so it looks and behaves as theirs do.

const inTab = tabId.optional().describe('The tab, from tabs.list. Without it, the tab on screen');
const point = z.tuple([z.number(), z.number(), z.number()]).describe('A point in the model: [x, y, z], in millimetres');
const shownId = z.number().int().positive().describe('What screen.progress or screen.label answered');

const noPage = {
  ...tabNotFound,
  'not-available': 'No tab is open, or the tab has no page yet, is not an Onshape document or is still loading, so nothing can show in it.',
  'screen-off': 'What outside programs show was turned off in the tab after it failed. It comes back when the tab reloads.',
};
const holding = { busy: 'A package or another program is already asking the person something, or taking their input, in the tab.' };

export const screenAsk = defineOperation({
  name: 'screen.ask',
  description:
    "Ask the person a question in a tab's Onshape page, with one to four choices as buttons, and answer the one they pressed, or null when they pressed Esc or nobody answered within five minutes. The first choice is the main one. Each choice names its action, such as 'Replace bolts', not 'Yes'.",
  access: 'act',
  args: z.object({
    question: z.string().min(1).max(300),
    choices: z.array(z.string().min(1).max(40)).min(1).max(4).refine((c) => new Set(c).size === c.length, 'Give different choices'),
    tab: inTab,
  }),
  result: z.object({ choice: z.string().nullable() }),
  errors: { ...noPage, ...holding },
});

export const screenPick = defineOperation({
  name: 'screen.pick',
  description:
    "Let the person pick faces, edges or vertices in the 3D view of a tab, with the prompt shown, and answer what they picked, each as cadflow.d.ts's Item with the point they clicked. Enter finishes a pick of several. Fails as cancelled when they press Esc or nobody finishes within five minutes.",
  access: 'act',
  args: z.object({
    kind: z.union([z.enum(['face', 'edge', 'vertex']), z.array(z.enum(['face', 'edge', 'vertex'])).min(1)]).describe('What can be picked'),
    prompt: z.string().min(1).max(200).describe('What to pick, such as "Pick a face to measure"'),
    count: z
      .union([z.number().int().min(1).max(100), z.object({ min: z.number().int().min(1).optional(), max: z.number().int().min(1).max(100).optional() })])
      .optional()
      .describe('How many: exactly a number, or { min, max }. Without it, one'),
    tab: inTab,
  }),
  result: z.object({ picked: z.array(z.record(z.string(), z.json())).describe('What was picked, in order') }),
  errors: {
    ...noPage,
    ...holding,
    'wrong-place': 'The tab is not a Part Studio or an Assembly, where there is a 3D view to pick in.',
    cancelled: 'The person pressed Esc, or nobody finished within five minutes.',
  },
});

export const screenProgress = defineOperation({
  name: 'screen.progress',
  description:
    "Show a progress note at the bottom of a tab's 3D view, and answer its id for screen.update and screen.remove. It stays until it is removed, the program is unpaired, or the tab reloads.",
  access: 'act',
  args: z.object({
    text: z.string().min(1).max(200),
    done: z.number().min(0).max(1).optional().describe('How much is done, from 0 to 1. Without it, no bar shows'),
    tab: inTab,
  }),
  result: z.object({ id: shownId }),
  errors: noPage,
});

export const screenLabel = defineOperation({
  name: 'screen.label',
  description:
    "Pin a short label in a tab's Onshape page: at a point in the model, where it follows the view, or beside the pointer. Answers its id for screen.update and screen.remove. It stays until it is removed, the program is unpaired, or the tab reloads.",
  access: 'act',
  args: z.object({
    text: z.string().min(1).max(200),
    at: z.union([point, z.literal('pointer')]).describe('A point in the model, or "pointer" to follow the pointer'),
    tab: inTab,
  }),
  result: z.object({ id: shownId }),
  errors: noPage,
});

export const screenUpdate = defineOperation({
  name: 'screen.update',
  description: 'Change what a progress note or a label says, how much of a progress note is done, or move a label at a point to another point.',
  access: 'act',
  args: z.object({
    id: shownId,
    text: z.string().min(1).max(200).optional(),
    done: z.number().min(0).max(1).optional().describe("A progress note's part done"),
    at: point.optional().describe("A point label's new point"),
  }),
  result: z.object({}),
  errors: { 'not-found': 'Nothing this program showed has that id: it was removed, or its tab reloaded or closed.', 'invalid-args': 'done is only for a progress note, and at only for a label at a point.' },
});

export const screenRemove = defineOperation({
  name: 'screen.remove',
  description: 'Take away a progress note or a label this program showed. Taking away one that is already gone does nothing.',
  access: 'act',
  args: z.object({ id: shownId }),
  result: z.object({}),
  errors: {},
});
