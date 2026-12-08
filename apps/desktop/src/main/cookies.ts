import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Cookie, CookiesSetDetails, Session } from 'electron';

// The longest a browser lets a cookie last.
const keepDays = 400;
// In the profile, not the user folder: the profile, and so its cookies, belong to this computer.
const encryptedMark = 'cadflow-cookies-encrypted';

/** The details that set a cookie again as it is: its value, place, end date and flags. */
function againDetails(cookie: Cookie): CookiesSetDetails | null {
  if (!cookie.domain) return null;
  const host = cookie.domain.replace(/^\./, '');
  const details: CookiesSetDetails = {
    url: `${cookie.secure ? 'https' : 'http'}://${host}${cookie.path ?? '/'}`,
    name: cookie.name,
    value: cookie.value,
    path: cookie.path ?? '/',
    secure: cookie.secure ?? false,
    httpOnly: cookie.httpOnly ?? false,
  };
  if (cookie.expirationDate !== undefined) details.expirationDate = cookie.expirationDate;
  if (cookie.sameSite) details.sameSite = cookie.sameSite;
  // A cookie set for one host stays that way; __Host- cookies are refused with a domain.
  if (!cookie.hostOnly) details.domain = cookie.domain;
  return details;
}

/**
 * The details that keep a session cookie, one with no end date, across a restart, or null for a
 * cookie that needs nothing. Chromium drops session cookies when the app quits, and sign-ins
 * such as Onshape's are session cookies, so without this every start asks to sign in again.
 * Browsers that reopen your tabs keep them the same way.
 */
export function keepDetails(cookie: Cookie, now: number): CookiesSetDetails | null {
  if (!cookie.session || cookie.expirationDate !== undefined) return null;
  const details = againDetails(cookie);
  return details && { ...details, expirationDate: Math.floor(now / 1000) + keepDays * 86_400 };
}

/** Keeps every session cookie across restarts, so a sign-in survives one as in any browser. */
export function keepSessionCookies(session: Session, warn: (message: string) => void): void {
  const keep = (cookie: Cookie) => {
    const details = keepDetails(cookie, Date.now());
    if (details) session.cookies.set(details).catch((error: unknown) => warn(`A cookie for ${cookie.domain} could not be kept: ${String(error)}`));
  };
  session.cookies.on('changed', (_event, cookie, _cause, removed) => {
    if (!removed) keep(cookie);
  });
}

const keyOf = (domain: string, name: string, path: string) => JSON.stringify([domain, name, path]);
const plainPath = /^(\/|(\/[\w.~-]+)+\/?)$/;

/**
 * What encryptStoredCookies needs, read before Chromium opens the cookie store, or null when there
 * is nothing to do: the build does not encrypt, it was done for this profile, or the store cannot
 * be read now, which the next start tries again.
 *
 * It names the cookies a site keeps apart for each site it is embedded in (partitioned). Electron's
 * cookie API hides the partition, so setting one again would make an unpartitioned copy, or
 * overwrite the site's own cookie of the same name. Those, and any cookie that shares their name,
 * domain and path, are left as they are.
 */
export function cookiesToEncrypt(profile: string, encrypting: boolean, warn: (message: string) => void): { skip: Set<string> } | null {
  if (!encrypting || existsSync(join(profile, encryptedMark))) return null;
  const file = join(profile, 'Network', 'Cookies');
  if (!existsSync(file)) return { skip: new Set() };
  try {
    // Loaded here, so an Electron without node:sqlite turns this off, not the app.
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const rows = db.prepare("SELECT DISTINCT host_key, name, path FROM cookies WHERE top_frame_site_key != ''").all() as { host_key: string; name: string; path: string }[];
      return { skip: new Set(rows.map((row) => keyOf(row.host_key, row.name, row.path))) };
    } finally {
      db.close();
    }
  } catch (error) {
    warn(`Stored cookies could not be read to encrypt them; cadflow tries again at the next start: ${String(error)}`);
    return null;
  }
}

/**
 * Sets every stored cookie again, once per profile, in a build that encrypts cookies. Chromium
 * reads a cookie stored in plain text before encryption was on, but encrypts it only when it is
 * written again, and a site may not set it again for months. Runs before any page opens, so no
 * page changes a cookie between its read and its write. It counts as done only when every cookie
 * was set again; otherwise the next start tries again.
 */
export async function encryptStoredCookies(session: Session, profile: string, plan: { skip: Set<string> }, warn: (message: string) => void): Promise<void> {
  let cookies: Cookie[];
  try {
    cookies = await session.cookies.get({});
  } catch (error) {
    return warn(`Stored cookies could not be read to encrypt them; cadflow tries again at the next start: ${String(error)}`);
  }
  let failed = false;
  await Promise.all(
    cookies.map(async (cookie) => {
      const details = againDetails(cookie);
      if (!details || plan.skip.has(keyOf(cookie.domain ?? '', cookie.name, details.path!))) return;
      // A site can store a path such as /app/../ or /a|b, which Electron would write as another
      // path, over the cookie there. Only plain paths, which nothing rewrites, are set again.
      if (!plainPath.test(details.path!) || /\/\.\.?(\/|$)/.test(details.path!)) return;
      // Named, never its value.
      await session.cookies.set(details).catch((error: unknown) => {
        failed = true;
        warn(`The cookie ${cookie.name} for ${cookie.domain} could not be stored encrypted; cadflow tries again at the next start: ${String(error)}`);
      });
    }),
  );
  await session.cookies.flushStore();
  if (!failed) writeFileSync(join(profile, encryptedMark), '');
}
