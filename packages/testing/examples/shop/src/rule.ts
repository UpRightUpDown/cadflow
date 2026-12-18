import { edgeList, type Edge, type Length } from 'cadflow';

/** Edges, each with the length Onshape's Measure tool gives it. */
export const measured = edgeList('length');

/** The limit Find short edges starts with, which the panel uses too. */
export const limit = '2 mm';

/** The rule: an edge is short when it is strictly shorter than the limit. */
export function findShort(edges: Edge<'length'>[], under: Length): Edge<'length'>[] {
  return edges.filter((edge) => edge.length.lt(under));
}
