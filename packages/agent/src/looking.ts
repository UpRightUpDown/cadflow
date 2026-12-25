import type { DocumentInfo, InstanceRef, Item, Point, SectionPlane } from '@cadflow/api/cadflow.d.ts';
import type { Hands } from './reading.ts';

type Way = [number, number, number];
/** A direction by its parts, as long as 1. */
const way = (x: number, y: number, z: number): Way => [x, y, z].map((each) => each / Math.hypot(x, y, z)) as Way;
/** Where each view looks and which way is up in it, as Onshape's own views have them, with its caption. */
const views = {
  front: { direction: [0, 1, 0], up: [0, 0, 1], says: 'from the front: +X is right, +Z is up, +Y points away from you' },
  back: { direction: [0, -1, 0], up: [0, 0, 1], says: 'from the back: -X is right, +Z is up, +Y points at you' },
  right: { direction: [-1, 0, 0], up: [0, 0, 1], says: 'from the right: +Y is right, +Z is up, +X points at you' },
  left: { direction: [1, 0, 0], up: [0, 0, 1], says: 'from the left: -Y is right, +Z is up, +X points away from you' },
  top: { direction: [0, 0, -1], up: [0, 1, 0], says: 'from the top: +X is right, +Y is up, +Z points at you' },
  bottom: { direction: [0, 0, 1], up: [0, -1, 0], says: 'from the bottom: +X is right, -Y is up, +Z points away from you' },
  isometric: {
    direction: way(-1, 1, -1),
    up: way(-1, 1, 2),
    says: 'from the front, right and above: +X runs down to the right, +Y up to the right, +Z up',
  },
  'isometric-below': {
    direction: way(1, -1, 1),
    up: way(-1, 1, 2),
    says: 'from the back, left and below: the faces the isometric view hides, +Z up',
  },
} satisfies Record<string, { direction: Way; up: Way; says: string }>;
export type View = keyof typeof views;
export const viewNames = Object.keys(views) as [View, ...View[]];

// Strong and far apart in hue, for the few things a picture points out.
const colors: [string, string][] = [
  ['orange', '#ff7a00'],
  ['magenta', '#e0119d'],
  ['green', '#14a44d'],
  ['blue', '#1769ff'],
  ['purple', '#8a3ffc'],
];
export const mostHighlights = colors.length;

export interface Picture {
  caption: string;
  png: string;
}

/** Puts back the planes a cut for a picture replaced, unless the person has cut the view another way since. */
async function uncut(hands: Hands, { documentId }: DocumentInfo): Promise<void> {
  const { session, cut } = hands;
  if (cut?.documentId !== documentId) return;
  const now = await session.call('cadflow.view.section', {});
  if (JSON.stringify(now) === JSON.stringify(cut.planes)) await session.call('cadflow.view.setSection', { planes: cut.before });
  hands.cut = undefined;
}

/**
 * Takes pictures from cameras of their own, so the view stays where the person has it. What the
 * pictures point out or cut shows in the person's view while they are taken, and is put back after.
 */
export async function pictures(
  hands: Hands,
  info: DocumentInfo,
  options: {
    views: View[];
    /** The only parts or instances to show. */
    parts: InstanceRef[] | undefined;
    highlight: Map<string, Item>;
    closeUp: { at: Point; size: number } | undefined;
    section: SectionPlane | undefined;
  },
): Promise<Picture[]> {
  const { session } = hands;
  const { parts, highlight, closeUp, section } = options;
  const shown = [...highlight].map(([name, item], i) => ({ name, item, color: colors[i % colors.length]! }));
  // One that could not come off earlier, as in a tab with no view.
  await uncut(hands, info);
  const before = section ? await session.call('cadflow.view.section', {}) : [];
  const putBack = async () => {
    try {
      if (shown.length > 0) await session.call('cadflow.view.highlight', { items: [] });
    } finally {
      // All the tabs of a document share one cut, so it comes off in whichever the person went to.
      if (hands.cut && (await session.stillThere())) await uncut(hands, info);
    }
  };
  const taken: Picture[] = [];
  try {
    if (section) {
      hands.cut = { documentId: info.documentId, planes: [section], before };
      hands.cut.planes = await session.call('cadflow.view.setSection', { planes: [section] });
    }
    if (shown.length > 0)
      await session.call('cadflow.view.highlight', {
        items: shown.map(({ item, color }) => ({ items: [info.place === 'assembly' ? item : item.id], color: color[1] })),
      });
    for (const view of options.views) {
      const { direction, up, says } = views[view];
      const eye = closeUp ? (closeUp.at.map((at, i) => at - direction[i]! * closeUp.size * 20) as Point) : undefined;
      const picture = await session.call('cadflow.view.picture', {
        camera: { direction, up, ...(closeUp ? { eye: eye!, height: closeUp.size } : {}) },
        ...(parts ? { items: parts } : {}),
      });
      taken.push({ caption: `${says}.${closeUp ? ` ${closeUp.size} mm from top to bottom.` : ''}`, png: picture.data });
    }
    const pointed = shown.map(({ name, color }) => `${name} is ${color[0]}`);
    if (pointed.length > 0 && taken[0]) taken[0].caption += ` ${pointed.join(', ')}.`;
  } catch (error) {
    // What went wrong first is what the agent has to know.
    await session.putBack(putBack).catch(() => {});
    throw error;
  }
  await session.putBack(putBack);
  return taken;
}
