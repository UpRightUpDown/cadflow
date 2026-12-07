import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The address of cadflow's own shell page: the dev server in development, else the built file. */
export function shellPageUrl(devServer: string | undefined, outDir: string): string {
  return devServer ?? pathToFileURL(join(outDir, '../renderer/index.html')).href;
}

/**
 * Whether a frame shows cadflow's own shell page, ignoring the part after #. Only that page may call
 * operations: the shell's pages carry a bridge with full access, so a page that got into one some
 * other way, such as a link dropped on it, must be refused.
 */
export function isShellPage(url: string, page: string): boolean {
  if (!URL.canParse(url) || !URL.canParse(page)) return false;
  const [a, b] = [new URL(url), new URL(page)];
  if (b.protocol === 'file:') return a.protocol === 'file:' && a.pathname === b.pathname;
  return a.origin === b.origin;
}
