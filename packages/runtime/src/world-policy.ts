import type { Manifest } from '@cadflow/contracts/package';

/**
 * The content security policy of a package's world in a tab: where its page code may fetch, open
 * WebSockets and load pictures. Pictures from data: and blob: addresses carry nothing out. Each site
 * is reached by https and wss only, as the page is https; 'self' is Onshape's own site, where requests
 * carry the person's session. It does not govern frames, media, links, new tabs or inline handlers
 * set on the page, so it names none of them, and it binds only code that keeps to it.
 */
export function worldPolicy(asks: Pick<NonNullable<Manifest['asks']>, 'network' | 'onshape'>): string {
  const any = asks.network.includes('*');
  const pictures = any ? ['https:'] : [...(asks.onshape ? ["'self'"] : []), ...asks.network.map((host) => `https://${host}`)];
  const sockets = any ? ['https:', 'wss:'] : [...(asks.onshape ? ["'self'"] : []), ...asks.network.flatMap((host) => [`https://${host}`, `wss://${host}`])];
  const parts = ["default-src 'none'", ['img-src data: blob:', ...pictures].join(' ')];
  if (sockets.length > 0) parts.push(['connect-src', ...sockets].join(' '));
  return parts.join('; ');
}
