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
