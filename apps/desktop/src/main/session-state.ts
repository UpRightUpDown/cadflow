import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { layout, type Layout } from '@cadflow/contracts/layout';
import { readPackageTabUrl } from '@cadflow/contracts/package-tab';
import { startLayout } from './arrange.ts';

const rect = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
type Rect = z.infer<typeof rect>;

const savedTab = z.object({
  id: z.int().positive().optional(),
  url: z.string(),
  title: z.string(),
  window: z.literal(true).optional(),
  shown: z.string().optional(),
});

const session = z.object({
  window: z.object({ bounds: rect, maximized: z.boolean() }).optional(),
  // Tabs in windows of their own come last.
  tabs: z.array(savedTab),
  // The tab on screen, by its place among the others: all a session from before spaces has.
  active: z.number().int().min(0).default(0),
  // Read apart from the rest, so a damaged layout loses no tab.
  layout: z.unknown().optional(),
  // Each package page that opens in a window of its own, by its address without query or
  // fragment, and where that window was last.
  places: z.array(z.object({ page: z.string(), bounds: rect.optional() })).default([]),
});

interface Session {
  window?: { bounds: Rect; maximized: boolean };
  tabs: (z.infer<typeof savedTab> & { id: number })[];
  layout: Layout;
  places: { page: string; bounds?: Rect }[];
}

// A web page, or a package's own tab, which closes at start if its package no longer runs.
const web = (tab: { url: string }) => /^https?:\/\//.test(tab.url) || readPackageTabUrl(tab.url) !== null;

// Some of the window's top edge is on a screen, so it can be grabbed and moved.
function onScreen(bounds: Rect, screens: readonly Rect[]): boolean {
  return screens.some((s) => bounds.x + bounds.width - 100 > s.x && bounds.x + 100 < s.x + s.width && bounds.y >= s.y - 8 && bounds.y < s.y + s.height - 40);
}

/** The places a person can still reach on these screens. A window whose screen has gone still opens, at a new place. */
export function reachable({ window, places }: Pick<Session, 'window' | 'places'>, screens: readonly Rect[]): Pick<Session, 'window' | 'places'> {
  return {
    ...(window && onScreen(window.bounds, screens) ? { window } : {}),
    places: places.map(({ page, bounds }) => (bounds && onScreen(bounds, screens) ? { page, bounds } : { page })),
  };
}

/**
 * The tabs, layout and window cadflow had when it last closed, from `session.json` in the profile.
 * It sits in the profile, not the user folder, because a window's place belongs to one computer.
 * The layout names tabs that did not come back, such as a page that is not on the web; Tabs.restore
 * makes it fit the tabs that did. A place may be on a screen that is away: `reachable` leaves it out
 * where a window opens, and an unseen run saves it again for when the screen is back.
 */
export function readSession(text: string | null): Session | null {
  if (text === null) return null;
  let parsed: z.infer<typeof session>;
  try {
    parsed = session.parse(JSON.parse(text));
  } catch {
    return null;
  }
  // The layout names tabs by their ids. Tabs without one each, as from before spaces, get new
  // ones, and then no saved layout can name them.
  const ids = parsed.tabs.map((each) => each.id);
  const named = ids.every((id) => id !== undefined) && new Set(ids).size === ids.length;
  const all = parsed.tabs.map((each, index) => ({ ...each, id: named ? each.id! : index + 1 }));
  const tabs = all.filter(web);
  const strip = tabs.filter((each) => !each.window);
  const saved = named ? layout.safeParse(parsed.layout) : undefined;
  // Else the tabs share one pane, showing the tab that was on screen, or the one that takes its
  // place as it is dropped, as when it closes.
  const shown = strip[Math.min(all.slice(0, parsed.active).filter(web).length, strip.length - 1)];
  return {
    ...(parsed.window ? { window: parsed.window } : {}),
    tabs,
    layout: saved?.success
      ? saved.data
      : startLayout(
          strip.map((each) => each.id),
          shown?.id,
        ),
    places: parsed.places,
  };
}

export function readSessionFile(path: string): Session | null {
  let text: string | null = null;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    // The first run has none.
  }
  return readSession(text);
}

/** A place of that size left of every screen, for a window that runs unseen. */
export function offScreenBounds(size: { width: number; height: number }, screens: readonly Rect[]): Rect {
  const left = Math.min(0, ...screens.map((s) => s.x));
  const top = Math.min(0, ...screens.map((s) => s.y));
  return { x: left - size.width - 1000, y: top, ...size };
}
