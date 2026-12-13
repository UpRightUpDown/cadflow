import type { Manifest } from '@cadflow/contracts/package';

/**
 * The content security policy of a package's world in a tab: what its page code may reach. Pictures
 * from data: and blob: addresses carry nothing out. Each site is reached by https and wss only, as
 * the page is https; 'self' is Onshape's own site, where requests carry the person's session.
 */
export function worldPolicy(asks: Pick<NonNullable<Manifest['asks']>, 'network' | 'onshape'>): string {
  const any = asks.network.includes('*');
  const pages = any ? ['https:'] : [...(asks.onshape ? ["'self'"] : []), ...asks.network.map((host) => `https://${host}`)];
  const sockets = any ? ['https:', 'wss:'] : [...(asks.onshape ? ["'self'"] : []), ...asks.network.flatMap((host) => [`https://${host}`, `wss://${host}`])];
  const parts = ["default-src 'none'", ['img-src data: blob:', ...pages].join(' '), ['media-src blob:', ...pages].join(' ')];
  if (sockets.length > 0) parts.push(['connect-src', ...sockets].join(' '), ['frame-src', ...pages].join(' '));
  return parts.join('; ');
}
