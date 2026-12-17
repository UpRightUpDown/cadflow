import { statSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { shellPage, shellScheme } from '@cadflow/contracts/shell-page';

/** The session the shell's pages live in. Only it serves `shellScheme`, so no tab's page can load them. */
export const shellPartition = 'cadflow-shell';

/** The address of cadflow's own shell page: the dev server in development, else the built page. */
export function shellPageUrl(devServer: string | undefined): string {
  return devServer ?? shellPage;
}

/**
 * The file under `root`, the built shell's folder, that a `shellScheme` address names, or null for
 * any other address, including one that climbs out of `root` or names a folder or a missing file.
 */
export function shellFile(root: string, url: string): string | null {
  if (!URL.canParse(url)) return null;
  const { protocol, host, pathname } = new URL(url);
  if (protocol !== `${shellScheme}:` || host !== new URL(shellPage).host) return null;
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  // A file name ends without a slash, and a null byte is no path at all: statSync would throw on it.
  if (path.endsWith('/') || path.endsWith('\\') || path.includes('\0')) return null;
  const file = join(root, path);
  const inside = relative(root, file);
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) return null;
  return statSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
}

/**
 * Whether a frame shows cadflow's own shell page, ignoring the part after #. Only that page may call
 * operations: the shell's pages carry a bridge with full access, so a page that got into one some
 * other way, such as a link dropped on it, must be refused.
 */
export function isOwnPage(url: string, page: string): boolean {
  if (!URL.canParse(url) || !URL.canParse(page)) return false;
  const [a, b] = [new URL(url), new URL(page)];
  // Whole addresses, not origins: a scheme such as cadflow-shell or data has the origin "null".
  a.hash = '';
  b.hash = '';
  return a.href === b.href;
}
