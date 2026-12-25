import type { Page } from './devtools.ts';
import { poll } from './poll.ts';

// A person's pointer and keys, sent to a page of a launchApp app as real input through DevTools.
// Outside control sends neither, so this is how a scenario checks hover, clicks, keys and focus.

interface Point {
  x: number;
  y: number;
}

/**
 * A point of the page, or a CSS selector or XPath, found through every shadow root, closed ones
 * too, which only DevTools can see into. A selector means the middle of the first element it finds.
 */
export type Target = Point | string;

/** An XPath for the button whose text is `text`. */
export const button = (text: string) => `//button[normalize-space()=${JSON.stringify(text)}]`;

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The box, borders and all, of the first element a CSS selector or XPath finds as `Target` does, or null while none does. */
export async function find(page: Page, selector: string): Promise<Rect | null> {
  await page.send('DOM.getDocument', { depth: -1, pierce: true });
  const { searchId, resultCount } = (await page.send('DOM.performSearch', { query: selector, includeUserAgentShadowDOM: false })) as {
    searchId: string;
    resultCount: number;
  };
  const { nodeIds } =
    resultCount === 0 ? { nodeIds: [] } : ((await page.send('DOM.getSearchResults', { searchId, fromIndex: 0, toIndex: 1 })) as { nodeIds: number[] });
  await page.send('DOM.discardSearchResults', { searchId });
  if (nodeIds.length === 0) return null;
  const { model } = (await page.send('DOM.getBoxModel', { nodeId: nodeIds[0] })) as { model: { border: number[] } };
  const [x1, y1, , , x3, y3] = model.border as [number, number, number, number, number, number];
  return { left: x1, top: y1, width: x3 - x1, height: y3 - y1 };
}

/** Where `target` is on the page, once it is there. */
async function locate(page: Page, target: Target): Promise<Point> {
  if (typeof target !== 'string') return target;
  const { left, top, width, height } = await poll(`${target} on the page`, () => find(page, target));
  return { x: left + width / 2, y: top + height / 2 };
}

const mouse = (page: Page, type: string, at: Point, held: boolean, clickCount = 1) =>
  page.send('Input.dispatchMouseEvent', { type, ...at, button: held || type !== 'mouseMoved' ? 'left' : 'none', buttons: held ? 1 : 0, clickCount });

/** Moves the pointer onto `target`, and answers where that is. */
export async function move(page: Page, target: Target): Promise<Point> {
  const at = await locate(page, target);
  await mouse(page, 'mouseMoved', at, false);
  return at;
}

/** Clicks `target`, or with `clicks: 2` double-clicks it, and answers where. */
export async function press(page: Page, target: Target, options: { clicks?: number } = {}): Promise<Point> {
  const at = await move(page, target);
  for (let count = 1; count <= (options.clicks ?? 1); count++) {
    await mouse(page, 'mousePressed', at, true, count);
    await mouse(page, 'mouseReleased', at, false, count);
  }
  return at;
}

/** Holds the button down on `from` and moves `by` that far, in ten steps, then lets go. */
export async function drag(page: Page, from: Target, by: Point): Promise<void> {
  const at = await move(page, from);
  await mouse(page, 'mousePressed', at, true);
  for (let step = 1; step <= 10; step++) await mouse(page, 'mouseMoved', { x: at.x + (by.x * step) / 10, y: at.y + (by.y * step) / 10 }, true);
  await mouse(page, 'mouseReleased', { x: at.x + by.x, y: at.y + by.y }, false);
}

const named: Record<string, { code: number; text?: string }> = {
  Enter: { code: 13, text: '\r' },
  Escape: { code: 27 },
  Tab: { code: 9 },
  Backspace: { code: 8 },
  ArrowLeft: { code: 37 },
  ArrowUp: { code: 38 },
  ArrowRight: { code: 39 },
  ArrowDown: { code: 40 },
};

/** Presses one key: a name such as `Enter` or `ArrowLeft`, or a character, which it types, with Shift for a capital. */
export async function key(page: Page, name: string, options: { shift?: boolean } = {}): Promise<void> {
  const special = named[name];
  if (!special && [...name].length !== 1) throw new Error(`No key named ${name}.`);
  const text = special ? special.text : name;
  const code = special ? name : name === ' ' ? 'Space' : /\d/.test(name) ? `Digit${name}` : /[a-z]/i.test(name) ? `Key${name.toUpperCase()}` : '';
  const pressed = {
    key: name,
    code,
    windowsVirtualKeyCode: special?.code ?? (/^[a-z\d ]$/i.test(name) ? name.toUpperCase().charCodeAt(0) : 0),
    modifiers: options.shift || /^[A-Z]$/.test(name) ? 8 : 0,
  };
  await page.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...pressed, ...(text ? { text } : {}) });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...pressed });
}

/** Types `text` key by key, a line break as Enter. */
export async function typeText(page: Page, text: string): Promise<void> {
  for (const character of text) await key(page, character === '\n' ? 'Enter' : character);
}
