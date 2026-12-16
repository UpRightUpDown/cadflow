import type { PagePackage } from '@cadflow/contracts/page';

/**
 * The content security policy of a package's world in a tab: where its page code may fetch, open
 * WebSockets and load pictures. Pictures from data: and blob: addresses carry nothing out. Each site
 * is reached over HTTPS and WSS only, as the page is HTTPS; 'self' is Onshape's own site, where requests
 * carry the person's session. It does not govern frames, media, links, new tabs or inline handlers
 * set on the page, so it names none of them, and it binds only code that keeps to it.
 */
export function worldPolicy(asks: Pick<PagePackage['asks'], 'network' | 'onshape'>): string {
  const any = asks.network.includes('*');
  const pictures = any ? ['https:'] : [...(asks.onshape ? ["'self'"] : []), ...asks.network.map((host) => `https://${host}`)];
  const sockets = any ? ['https:', 'wss:'] : [...(asks.onshape ? ["'self'"] : []), ...asks.network.flatMap((host) => [`https://${host}`, `wss://${host}`])];
  const parts = ["default-src 'none'", ['img-src data: blob:', ...pictures].join(' ')];
  if (sockets.length > 0) parts.push(['connect-src', ...sockets].join(' '));
  return parts.join('; ');
}

/**
 * Why a style a package writes may not go in Onshape's page, or null when it may. A style loads
 * under the page's own policy, not its world's, so it is checked here against the same asks: it may
 * load what its world may load as a picture. `origin` is the page's, which a relative address names.
 */
export function styleRefusal(asks: Pick<PagePackage['asks'], 'network' | 'onshape'>, css: string, origin: string): string | null {
  for (const address of styleAddresses(css)) {
    const trimmed = address.trim();
    // An empty address or a #fragment names the page itself, and loads nothing.
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    let url: URL;
    try {
      url = new URL(trimmed, origin);
    } catch {
      continue;
    }
    if (url.protocol === 'data:' || url.protocol === 'blob:') continue;
    if (url.protocol !== 'https:') return `This style loads ${url.href}, and page code loads only over HTTPS.`;
    if (asks.network.includes('*')) continue;
    if (url.origin === new URL(origin).origin) {
      if (asks.onshape) continue;
      return `This style loads ${url.href} from Onshape's site, and your manifest does not ask for onshape.`;
    }
    if (!asks.network.includes(url.hostname)) return `This style loads ${url.href}, and your manifest's asks.network does not name ${url.hostname}.`;
    if (url.port !== '') return `This style loads ${url.href}, and page code reaches a site only on https's usual port.`;
  }
  return null;
}

const newline = (c: string | undefined) => c === '\n' || c === '\r' || c === '\f';
const space = (c: string | undefined) => c === ' ' || c === '\t' || newline(c);
const nameChar = (c: string | undefined) => c !== undefined && (/[\w-]/.test(c) || c >= '\u0080');

// Functions whose quoted strings are addresses. url() with an unquoted address is a token of its own.
const addressFunctions = new Set(['url', 'src', 'image', 'image-set', '-webkit-image-set']);

/**
 * The addresses CSS names for the page to load: url(), src(), the strings in image() and
 * image-set(), and @import's string. It reads comments, strings and escapes as the browser does
 * (CSS Syntax 3), so an escaped name such as `\75 rl(` is still url().
 */
function styleAddresses(css: string): string[] {
  const found: string[] = [];
  const open: string[] = [];
  let importing = false;
  // @namespace names a namespace with a url(), which loads nothing.
  let naming = false;
  let i = 0;
  const escaped = (at: number) => css[at] === '\\' && !newline(css[at + 1]);
  // At a backslash: its character, and past it.
  const escape = () => {
    i++;
    if (i >= css.length) return '�';
    let hex = '';
    while (hex.length < 6 && /[0-9a-f]/i.test(css[i] ?? '')) hex += css[i++];
    if (hex === '') return css[i++]!;
    if (css[i] === '\r' && css[i + 1] === '\n') i += 2;
    else if (space(css[i])) i++;
    const point = parseInt(hex, 16);
    return point === 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff) ? '�' : String.fromCodePoint(point);
  };
  const name = () => {
    let text = '';
    while (i < css.length && (nameChar(css[i]) || escaped(i))) text += css[i] === '\\' ? escape() : css[i++];
    return text;
  };
  const string = (quote: string) => {
    let text = '';
    i++;
    while (i < css.length && css[i] !== quote && !newline(css[i])) {
      if (css[i] !== '\\') text += css[i++];
      else if (newline(css[i + 1])) i += css[i + 1] === '\r' && css[i + 2] === '\n' ? 3 : 2;
      else text += escape();
    }
    if (css[i] === quote) i++;
    return text;
  };
  // An unquoted url( to its ), as one address.
  const urlToken = () => {
    let text = '';
    while (i < css.length && css[i] !== ')') text += escaped(i) ? escape() : css[i++];
    i++;
    return text;
  };
  while (i < css.length) {
    const c = css[i]!;
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end < 0 ? css.length : end + 2;
    } else if (c === '"' || c === "'") {
      const text = string(c);
      const within = open.at(-1);
      if ((within !== undefined && addressFunctions.has(within)) || (importing && open.length === 0)) found.push(text);
    } else if (nameChar(c) || escaped(i)) {
      const word = name().toLowerCase();
      if (css[i] !== '(') continue;
      i++;
      if (word !== 'url') {
        open.push(word);
        continue;
      }
      while (space(css[i])) i++;
      if (css[i] === '"' || css[i] === "'") open.push(naming ? '' : 'url');
      else {
        const address = urlToken();
        if (!naming) found.push(address);
      }
    } else if (c === '@') {
      i++;
      const rule = name().toLowerCase();
      importing = rule === 'import';
      naming = rule === 'namespace';
    } else {
      if (c === '(') open.push('');
      else if (c === ')') open.pop();
      else if (c === ';' || c === '{' || c === '}') {
        importing = false;
        naming = false;
        open.length = 0;
      }
      i++;
    }
  }
  return found;
}
