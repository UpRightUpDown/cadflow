import { z } from 'zod';

// The model a read of it was made against. A read is made against one observation of one tab of a
// document, and a caller that names an observation gets that model or an error, never the model of
// whatever tab shows by then.

/** Millimeters in one of each unit a length can be given in, exactly. */
export const millimetersPer = { mm: 1, cm: 10, m: 1000, in: 25.4, ft: 304.8, yd: 914.4 } as const;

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
