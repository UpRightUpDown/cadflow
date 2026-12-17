import { z } from 'zod';

/**
 * The address scheme of a package's own tab: `cadflow-package://<package id>/<file>`. Each package is
 * an origin of its own, so its tabs share nothing with another package's or with Onshape's pages.
 */
export const packageTabScheme = 'cadflow-package';

export function packageTabUrl(id: string, page: string): string {
  return `${packageTabScheme}://${id}/${page}`;
}

/** The package and file an address of a package's tab names, or null for any other address. */
export function readPackageTabUrl(url: string): { id: string; path: string } | null {
  if (!URL.canParse(url)) return null;
  const parsed = new URL(url);
  if (parsed.protocol !== `${packageTabScheme}:` || !parsed.hostname) return null;
  // A link with a stray %, such as 50%off.html, names no file the package can have.
  try {
    return { id: parsed.hostname, path: decodeURIComponent(parsed.pathname.replace(/^\//, '')) };
  } catch {
    return { id: parsed.hostname, path: '' };
  }
}

const json = z.json();

/** What a package's tab asks of cadflow, always as the package whose address it shows. */
export const packageTabCall = z.discriminatedUnion('type', [
  z.object({ type: z.literal('setting'), id: z.string().max(200) }).strict(),
  z.object({ type: z.literal('call'), function: z.string().max(200), args: z.record(z.string(), json) }).strict(),
  z.object({ type: z.literal('command'), id: z.string().max(200), args: z.record(z.string(), json), tab: z.number().int().positive().optional() }).strict(),
  z.object({ type: z.literal('notify'), text: z.string().max(10_000) }).strict(),
  z.object({ type: z.literal('log'), level: z.enum(['info', 'warn', 'error']), text: z.string().max(100_000) }).strict(),
]);
export type PackageTabCall = z.infer<typeof packageTabCall>;

/** The answer: a value, or an error with a code the tab's code can act on. */
export type PackageTabAnswer = { value?: unknown } | { error: { code: string; message: string } };
