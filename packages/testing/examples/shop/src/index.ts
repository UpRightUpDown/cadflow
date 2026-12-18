// Shop, an example package written in TypeScript. Each export joins the package: a command that
// finds short edges, a panel that shows them live by the same rule, and a command that proposes
// rounding edges and changes nothing. None runs until a person or a program asks.
import { command, edgeList, object, panel, pick, positiveLength, text } from 'cadflow';
import { draw, read } from './panel.ts';
import { findShort, limit, measured } from './rule.ts';

// A key or the palette picks the selected edges; a program names edges with the observation it
// read them in. Either way cadflow measures them before run sees them.
export default command({
  id: 'short-edges',
  title: 'Find short edges',
  input: { edges: pick(measured), under: positiveLength(limit, { description: 'An edge must be shorter than this' }) },
  output: measured,
  run: ({ edges, under }) => findShort(edges, under),
});

/** The selected edges shorter than the limit, read again as the selection or the model changes, while the panel shows. */
export const shortEdges = panel({ id: 'short-edges', title: 'Short edges', place: 'side', read, draw });

// Proposes a fillet of the picked edges, as data. cadflow keeps the proposal against the model the
// edges were read in, for the person or a program to check; nothing is sent to Onshape, and the
// person applies it with Onshape's own Fillet.
export const roundEdges = command({
  id: 'round-edges',
  title: 'Propose rounding the edges',
  places: ['partStudio'],
  proposes: ['fillet'],
  input: { edges: pick(edgeList()), radius: positiveLength('1 mm', { description: 'The fillet radius' }) },
  output: object({ proposal: text(), title: text() }),
  async run({ edges, radius }, { propose }) {
    const proposal = await propose.fillet({ edges, radius });
    cadflow.notify(`Proposed: ${proposal.title}. Nothing changed: apply it with Onshape's Fillet.`);
    return { proposal: proposal.id, title: proposal.title };
  },
});
