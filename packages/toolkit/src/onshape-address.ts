// The address of an Onshape document, as cadflow reads it outside the page. Enterprise accounts
// have their own subdomain of onshape.com.

/** Whether `url` is an Onshape document, where package code runs, rather than the sign-in page or another site. */
export function isOnshapeDocument(url: string): boolean {
  return /^https:\/\/([a-z0-9-]+\.)?onshape\.com\/documents\/[0-9a-f]{24}(\/|$)/.test(url);
}

/** The document's id in an Onshape document's address, or null. */
export function documentIdOf(url: string): string | null {
  return isOnshapeDocument(url) ? (/\/documents\/([0-9a-f]{24})/.exec(url)?.[1] ?? null) : null;
}

/**
 * Where in Onshape an address is: its document, its workspace, version or microversion, and its
 * element, without the query or fragment; null where the address is not a document. Two addresses
 * with the same place show the same element, though not always the same configuration or model.
 */
export function placeOf(url: string): string | null {
  if (!isOnshapeDocument(url)) return null;
  const { host, pathname } = new URL(url);
  return `${host}${/^\/documents\/[0-9a-f]{24}(\/[wvm]\/[0-9a-f]{24}(\/e\/[0-9a-f]{24})?)?/.exec(pathname)?.[0] ?? pathname}`;
}

/** The workspace's id in an Onshape document's address, or null where it shows a version or is not a document. */
export function workspaceIdOf(url: string): string | null {
  return isOnshapeDocument(url) ? (/\/documents\/[0-9a-f]{24}\/w\/([0-9a-f]{24})(?:[/?#]|$)/.exec(url)?.[1] ?? null) : null;
}
