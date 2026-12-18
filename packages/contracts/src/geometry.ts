import { z } from 'zod';
import type { ValueType } from './value-type.ts';

// The model a read of it was made against. A read is made against one observation of one tab of a
// document, and a caller that names an observation gets that model or an error, never the model of
// whatever tab shows by then.

/** Millimeters in one of each unit a length can be given in, exactly. */
export const millimetersPer = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, yd: 914.4 } as const;

/** A length written as text: a number, then its unit, such as `2 mm`, `2mm` or `0.08 in`. */
// Each digit can match one way only, so a long text fails in time linear in its length.
export const lengthText = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*([a-z]+)\s*$/i;

/** What is wrong with a length more than zero given as text, in the words `cadflow.lengths.parse` uses, or null when it fits. */
export function positiveLengthProblem(text: string): string | null {
  const found = lengthText.exec(text);
  if (!found) return `Give a length as a number and its unit, such as "2 mm", not ${JSON.stringify(text.slice(0, 40))}.`;
  if (!Object.hasOwn(millimetersPer, found[2]!)) return `A length is in one of ${Object.keys(millimetersPer).join(', ')}, not ${found[2]}.`;
  const value = Number(found[1]);
  // Lengths compare in millimeters, so it must be finite there too: 1e308 m is not.
  if (!Number.isFinite(value * millimetersPer[found[2] as keyof typeof millimetersPer])) return 'A length is a finite number, in millimeters too.';
  return value > 0 ? null : 'This length must be more than zero.';
}

const id = z.string().min(1).max(200);

/**
 * One tab of one document, in one workspace and configuration, at one microversion of the
 * document. Every change anywhere in the workspace moves the document's microversion, by anyone
 * and in any tab, which a tab that uses another, as an Assembly uses its Part Studios, needs; a
 * configuration switch does not. The configuration is the value of each of the tab's inputs,
 * defaults included, as JSON sorted by input id, or '' for a tab without inputs. The toolkit
 * checks an observation it is given to the same shape, by hand, as Zod has no place in Onshape's world.
 */
export const observation = z
  .object({
    documentId: id,
    workspaceId: id,
    elementId: id,
    place: z.enum(['partStudio', 'assembly']),
    configuration: z.string(),
    microversion: id,
  })
  .strict();
export type Observation = z.infer<typeof observation>;

/** A face, edge or vertex by Onshape's id for it, with the path of its instance from the top of an Assembly. */
export const edgeRef = z.object({ id, path: z.array(id).min(1).max(50).optional() });
export type EdgeRef = z.infer<typeof edgeRef>;

// The same edges and observation as value types, for a command's arguments in a manifest, where a
// command picks edges. A ref takes no other field, so a caller names edges and never gives a length.
const text: ValueType = { type: 'string' };

/** A list of edges by id, with the path of each one's instance in an Assembly: what a command's pick of edges takes. */
export const edgeRefsType: ValueType = {
  type: 'array',
  items: { type: 'object', properties: { id: text, path: { type: 'array', items: text } }, required: ['id'] },
};

/** An observation as a value type: what a command that picks takes beside its edges. */
export const observationType: ValueType = {
  type: 'object',
  properties: {
    documentId: text,
    workspaceId: text,
    elementId: text,
    place: { type: 'string', enum: ['partStudio', 'assembly'] },
    configuration: text,
    microversion: text,
  },
  required: ['documentId', 'workspaceId', 'elementId', 'place', 'configuration', 'microversion'],
};
