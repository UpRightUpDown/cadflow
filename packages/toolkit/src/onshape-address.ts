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

/** The saved version's id in an Onshape document's address, or null where it shows a workspace or is not a document. */
export function versionIdOf(url: string): string | null {
  return isOnshapeDocument(url) ? (/\/documents\/[0-9a-f]{24}\/v\/([0-9a-f]{24})(?:[/?#]|$)/.exec(url)?.[1] ?? null) : null;
}

// A tab's address: the document, then a workspace (w), version (v) or microversion (m), then the tab.
// An address built from it ends at the tab: a query such as a configuration belongs to one tab.
const tab = /^(https:\/\/[^/]+\/documents\/[0-9a-f]{24}\/)([wvm])\/([0-9a-f]{24})\/e\/([0-9a-f]{24})(?:[/?#].*)?$/;

/** The id of the tab an Onshape document's address shows, or null where it shows no tab or is not a document. */
export function elementIdOf(url: string): string | null {
  return isOnshapeDocument(url) ? (tab.exec(url)?.[4] ?? null) : null;
}

/** The address of the tab `elementId` beside the one `url` shows, or null where `url` shows no tab. */
export function elementAddress(url: string, elementId: string): string | null {
  return elementIdOf(url) === null ? null : url.replace(tab, `$1$2/$3/e/${elementId}`);
}

/** The address of the tab `url` shows, in the workspace `workspaceId`, or null where `url` shows no tab. */
export function inWorkspace(url: string, workspaceId: string): string | null {
  return elementIdOf(url) === null ? null : url.replace(tab, `$1w/${workspaceId}/e/$4`);
}
