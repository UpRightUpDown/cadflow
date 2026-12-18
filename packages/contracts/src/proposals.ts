import { z } from 'zod';
import { millimetersPer, observation } from './geometry.ts';
import { defineOperation } from './operation.ts';
import { tabId } from './operations.ts';

// Proposals: a change to the model that a package describes as data, for the person or a program to
// look at, check and apply in Onshape themselves. A proposal changes nothing, and cadflow does not
// apply one: apps/docs/src/content/docs/contribute/internals/proposals.mdoc says why.

type LengthUnit = keyof typeof millimetersPer;
/** A length as plain data: a number finite in millimeters too, as `cadflow.lengths` needs, and one of the units a length can be given in. */
const length = z
  .object({ value: z.number().finite(), unit: z.enum(Object.keys(millimetersPer) as [LengthUnit, ...LengthUnit[]]) })
  .strict()
  .refine((l) => Number.isFinite(l.value * millimetersPer[l.unit]), 'Give a length that is a finite number in millimeters too');

/** The kinds of change a package can propose, which its manifest's `proposes` names. */
export const proposalKind = z.enum(['fillet']);
export type ProposalKind = z.infer<typeof proposalKind>;

const radius = length.refine((l) => l.value > 0, 'Give a radius above zero, such as { value: 2, unit: "mm" }');

/** What a package's page code gives `propose.fillet`, checked again in the main process. */
export const filletAsked = z.strictObject({
  edges: z
    .array(z.string().min(1).max(200))
    .min(1, 'Give at least one edge')
    .max(500, 'Give at most 500 edges')
    .refine((edges) => new Set(edges).size === edges.length, 'Give each edge once'),
  radius,
  // The model the edges were named in, when a caller named them: the proposal is kept only against it.
  observation: observation.optional(),
});
export type FilletAsked = z.infer<typeof filletAsked>;

/** Where a proposal was made: the model cadflow read in the tab when the package proposed, and that tab. */
const target = observation.extend({ tab: tabId.describe('The tab it was proposed in, from tabs.list') });

/**
 * Where a proposal stands. `proposed`: it matched the model when cadflow last checked. `stale`: the
 * model changed, its tab closed or its package went off or changed, so it no longer says what it
 * would do. `discarded`: someone discarded it. No state says a proposal was applied, because cadflow
 * does not apply one.
 */
const proposalState = z.enum(['proposed', 'stale', 'discarded']);

const proposal = z.object({
  id: z.string().describe("The proposal's id, which cadflow gave it"),
  kind: proposalKind,
  title: z.string().describe('What it would do, in words, such as Fillet 3 edges at 2 mm'),
  package: z.object({ id: z.string(), name: z.string(), version: z.string() }).describe('The package that proposed it, as it was then'),
  target,
  fillet: z.object({ edges: z.array(z.string()), radius: length }).describe('The edges to round and the radius, for a fillet'),
  state: proposalState,
  reason: z.string().optional().describe('Why it is stale or discarded'),
  made: z.string().describe('When it was proposed, as an ISO time'),
  checked: z.string().describe('When cadflow last checked it against the model, as an ISO time'),
});
export type Proposal = z.infer<typeof proposal>;

const notFound = {
  'proposal-not-found':
    'No proposal you can see has that id. cadflow keeps the latest proposals only, and a program sees only the ones made for its own calls.',
};
const unread = {
  'not-available':
    "cadflow could not read the proposal's model in its tab, as when the tab shows another document, tab of the document or configuration. The message says which. While Onshape is still opening the document, the check waits for it instead. The proposal is left as it was: show its Part Studio in that tab and check it again.",
  failed: "The proposal's tab closed, loaded again or stopped working during the check. The proposal is left as it was: check it again.",
  canceled: 'The person ran Stop what is running before the check finished. The proposal is left as it was.',
};

export const proposalsList = defineOperation({
  name: 'proposals.list',
  description:
    'List the proposals you can see, newest first, as cadflow last checked them. A program sees the ones made while its own calls ran; the person sees all. cadflow keeps the latest proposals only.',
  access: 'read',
  args: z.object({}),
  result: z.object({ proposals: z.array(proposal) }),
  errors: {},
});

export const proposalsGet = defineOperation({
  name: 'proposals.get',
  description: 'Answer one proposal, as cadflow last checked it. proposals.check reads the model again.',
  access: 'read',
  args: z.object({ id: z.string().max(100) }),
  result: z.object({ proposal }),
  errors: notFound,
});

export const proposalsCheck = defineOperation({
  name: 'proposals.check',
  description:
    'Check a proposal against the model in its tab, on screen or not, and answer it. It goes stale, for good, once anything in its document changed, in any tab, its tab closed, or its package went off or changed. While the tab shows something else, it answers not-available and the proposal stays as it was. It only reads.',
  access: 'read',
  args: z.object({ id: z.string().max(100) }),
  result: z.object({ proposal }),
  errors: { ...notFound, ...unread },
});

export const proposalsDiscard = defineOperation({
  name: 'proposals.discard',
  description: 'Discard a proposal, so no one acts on it, whether it is current or stale. Discarding it again changes nothing.',
  access: 'act',
  args: z.object({ id: z.string().max(100) }),
  result: z.object({ proposal }),
  errors: notFound,
});

export const proposalsApply = defineOperation({
  name: 'proposals.apply',
  description:
    'Ask cadflow to apply a proposal. It checks the proposal as proposals.check does, then refuses: stale when it no longer matches, and unsupported when it does, since cadflow does not change the model for a proposal. Nothing is sent to Onshape. Apply it in Onshape yourself.',
  access: 'act',
  args: z.object({ id: z.string().max(100) }),
  // It refuses every proposal for now, so it never answers.
  result: z.object({}),
  errors: {
    ...notFound,
    ...unread,
    stale: 'The model changed, the tab closed or the package went off or changed since it was proposed, or someone discarded it. Propose it again.',
    unsupported:
      'cadflow cannot yet apply a proposal: it cannot prove that Onshape would refuse it after another change to the model, which feature it made, or what one undo takes back. Nothing was sent.',
  },
});
