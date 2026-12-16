import { z } from 'zod';

// What a read of the model answers, and the model it was read against. A read is made against one
// observation of one tab of a document, and a caller that names an observation gets that model or
// an error, never the model of whatever tab shows by then.

/** Millimeters in one of each unit a length can be given in, exactly. */
export const millimetersPer = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, yd: 914.4 } as const;
type LengthUnit = keyof typeof millimetersPer;
/** The units a length can be given in, as its text writes them: `2 mm`, `0.08 in`. */
const lengthUnit = z.enum(Object.keys(millimetersPer) as [LengthUnit, ...LengthUnit[]]);

/**
 * A length as plain data: a finite number and its unit. Lengths compare in millimeters rounded to
 * 12 significant figures, the precision the toolkit reads Onshape's meters to.
 */
const length = z.object({ value: z.number().finite(), unit: lengthUnit }).strict();

const id = z.string().min(1).max(200);

/**
 * The model a read was made against: one tab of one document, in one workspace and configuration,
 * at one microversion. Onshape moves the microversion with every edit and undo, by anyone, but not
 * when the configuration changes; the configuration is the value of each of the tab's inputs, as
 * JSON sorted by input id, or '' for a tab without inputs.
 */
export const observation = z
  .object({
    documentId: id,
    workspaceId: id,
    elementId: id,
    place: z.enum(['partStudio', 'assembly']),
    configuration: z.string().max(10_000),
    microversion: id,
  })
  .strict();
export type Observation = z.infer<typeof observation>;

/** A face, edge or vertex by Onshape's id for it, with the path of its instance from the top of an Assembly. */
const edgeRef = z.object({ id, path: z.array(id).min(1).max(50).optional() });
export type EdgeRef = z.infer<typeof edgeRef>;

/** Why an edge has no length: not an edge, not in the model, past the read's bounds, or Onshape did not answer. */
const edgeFailure = z.object({ code: z.enum(['not-an-edge', 'not-found', 'limit', 'failed']), message: z.string() }).strict();

/** One length per edge asked for, in order. `complete` is true only when every edge has its length. */
export const edgeLengths = z
  .object({
    observation,
    edges: z.array(z.union([z.object({ edge: edgeRef, length }).strict(), z.object({ edge: edgeRef, error: edgeFailure }).strict()])),
    complete: z.boolean(),
    // What was selected that is not an edge, for a read of the selection.
    skipped: z.array(z.object({ id, kind: z.string() }).strict()).optional(),
  })
  .strict()
  .refine((read) => read.complete === read.edges.every((entry) => 'length' in entry), { message: 'complete must say whether every edge has its length' });

/**
 * What a package passes to `model.edgeLengths`, checked before the toolkit sees it. An edge keeps
 * only its id and path, so a picked item passes as it is and a length it carries is never read.
 */
export const edgeLengthsArgs = z.object({ edges: z.array(edgeRef).max(10_000), observation: observation.optional() }).strict();
