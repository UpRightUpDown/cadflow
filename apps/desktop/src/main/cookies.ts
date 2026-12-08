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

/**
 * Sets every stored cookie again, once per profile, in a build that encrypts cookies. Chromium
 * reads a cookie stored in plain text before encryption was on, but encrypts it only when it is
 * written again, and a site may not set it again for months. Runs before any page opens, so no
 * page changes a cookie between its read and its write.
 */
export async function encryptStoredCookies(session: Session, profile: string, encrypting: boolean, warn: (message: string) => void): Promise<void> {
  const mark = join(profile, encryptedMark);
  if (!encrypting || existsSync(mark)) return;
  let cookies: Cookie[];
  try {
    cookies = await session.cookies.get({});
  } catch (error) {
    return warn(`Stored cookies could not be read to encrypt them; cadflow tries again at the next start: ${String(error)}`);
  }
  await Promise.all(
    cookies.map(async (cookie) => {
      // Electron gives no partition key, so a partitioned cookie, if a site set one, gains an
      // unpartitioned copy. Onshape sets none.
      const details = againDetails(cookie);
      if (!details) return;
      // Named, never its value. A cookie Chromium will not set again stays as it was.
      await session.cookies.set(details).catch((error: unknown) => warn(`The cookie ${cookie.name} for ${cookie.domain} could not be stored encrypted: ${String(error)}`));
    }),
  );
  await session.cookies.flushStore();
  writeFileSync(mark, '');
}
