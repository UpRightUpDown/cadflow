export const searchEngines = {
  google: { label: 'Google', url: 'https://www.google.com/search?q=' },
  duckduckgo: { label: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  bing: { label: 'Bing', url: 'https://www.bing.com/search?q=' },
} as const;
export type SearchEngine = keyof typeof searchEngines;

// A host with a dot and letters after it, this computer, or an IPv4 address, with an optional port.
const host = /^(localhost|\d{1,3}(\.\d{1,3}){3}|([a-z0-9-]+\.)+[a-z][a-z0-9-]*)(:\d{1,5})?([/?#]|$)/i;
const local = /^(localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3})(:|\/|$)/i;

/**
 * Where the address bar goes for what was typed: an http or https address as it is, a bare host
 * with https added, and anything else as a search. Tabs only ever show web pages, so `file:` and
 * `javascript:` are searched for, not opened.
 */
export function addressFor(typed: string, engine: SearchEngine): string {
  const text = typed.trim();
  if (/^https?:\/\//i.test(text) && URL.canParse(text)) return text;
  if (!/\s/.test(text) && host.test(text)) {
    const url = `${local.test(text) ? 'http' : 'https'}://${text}`;
    if (URL.canParse(url)) return new URL(url).href;
  }
  return `${searchEngines[engine].url}${encodeURIComponent(text)}`;
}

/**
 * The address of the page a tab shows, for packages and the places they run in. A load that failed
 * shows Chromium's error page under the address it tried, with an opaque origin: no page of that
 * address is there, so a call held for Onshape's document there would wait for one that never opens.
 */
export function pageAddress(contents: { getURL(): string; mainFrame: { origin: string } }): string {
  let origin: string;
  try {
    origin = contents.mainFrame.origin;
  } catch {
    // A crashed tab's frame is disposed until the tab loads again, and its page is still the address's.
    return contents.getURL();
  }
  return origin === 'null' ? '' : contents.getURL();
}
