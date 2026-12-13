import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { readPackageTabUrl } from '@cadflow/contracts/package-tab';

const rect = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
type Rect = z.infer<typeof rect>;

const session = z.object({
  window: z.object({ bounds: rect, maximized: z.boolean() }).optional(),
  // Tabs in windows of their own come last, so `active` counts only tabs in the strip.
  tabs: z.array(z.object({ url: z.string(), title: z.string(), window: z.literal(true).optional(), shown: z.string().optional() })),
  active: z.number().int().min(0),
  // Each package page that opens in a window of its own, by its address without query or
  // fragment, and where that window was last.
  places: z.array(z.object({ page: z.string(), bounds: rect.optional() })).default([]),
});
type Session = z.infer<typeof session>;

// A web page, or a package's own tab, which closes at start if its package no longer runs.
const web = (tab: { url: string }) => /^https?:\/\//.test(tab.url) || readPackageTabUrl(tab.url) !== null;

// Some of the window's top edge is on a screen, so it can be grabbed and moved.
function onScreen(bounds: Rect, screens: readonly Rect[]): boolean {
  return screens.some(
    (s) => bounds.x + bounds.width - 100 > s.x && bounds.x + 100 < s.x + s.width && bounds.y >= s.y - 8 && bounds.y < s.y + s.height - 40,
  );
}

/**
 * The tabs and window cadflow had when it last closed, from `session.json` in the profile.
 * It sits in the profile, not the user folder, because a window's place belongs to one computer.
 */
export function readSession(text: string | null, screens: readonly Rect[]): Session | null {
  if (text === null) return null;
  let parsed: Session;
  try {
    parsed = session.parse(JSON.parse(text));
  } catch {
    return null;
  }
  const tabs = parsed.tabs.filter(web);
  // The tab on screen, counted among the tabs that are kept.
  const active = parsed.tabs.slice(0, parsed.active).filter(web).length;
  const window = parsed.window && onScreen(parsed.window.bounds, screens) ? parsed.window : undefined;
  // A package window whose screen has gone still opens in a window, at a new place.
  const places = parsed.places.map(({ page, bounds }) => (bounds && onScreen(bounds, screens) ? { page, bounds } : { page }));
  return { ...(window ? { window } : {}), tabs, active: Math.min(active, Math.max(0, tabs.filter((tab) => !tab.window).length - 1)), places };
}

export function readSessionFile(path: string, screens: readonly Rect[]): Session | null {
  let text: string | null = null;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    // The first run has none.
  }
  return readSession(text, screens);
}

/** A place of that size left of every screen, for a window that runs unseen. */
export function offScreenBounds(size: { width: number; height: number }, screens: readonly Rect[]): Rect {
  const left = Math.min(0, ...screens.map((s) => s.x));
  const top = Math.min(0, ...screens.map((s) => s.y));
  return { x: left - size.width - 1000, y: top, ...size };
}
