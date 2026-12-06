import { readFileSync } from 'node:fs';
import { z } from 'zod';

const rect = z.object({
  x: z.number().int(),
  y: z.number().int(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
type Rect = z.infer<typeof rect>;

const session = z.object({
  window: z.object({ bounds: rect, maximized: z.boolean() }).optional(),
  tabs: z.array(z.object({ url: z.string(), title: z.string() })),
  active: z.number().int().min(0),
});
export type Session = z.infer<typeof session>;

const web = (tab: { url: string }) => /^https?:\/\//.test(tab.url);

// Some of the window's top edge is on a screen, so it can be grabbed and moved.
function onScreen(bounds: Rect, screens: readonly Rect[]): boolean {
  return screens.some(
    (s) => bounds.x + bounds.width - 100 > s.x && bounds.x + 100 < s.x + s.width && bounds.y >= s.y - 8 && bounds.y < s.y + s.height - 40,
  );
}

/**
 * The tabs and window cadflow had when it last closed (PRD B4), from `session.json` in the profile.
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
  return { ...(window ? { window } : {}), tabs, active: Math.min(active, Math.max(0, tabs.length - 1)) };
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
