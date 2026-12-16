import type { Cookie, CookiesSetDetails, Session } from 'electron';

// The longest a browser lets a cookie last.
const keepDays = 400;

/**
 * The details that keep a session cookie, one with no end date, across a restart, or null for a
 * cookie that needs nothing. Chromium drops session cookies when the app quits, and sign-ins
 * such as Onshape's are session cookies, so without this every start asks to sign in again.
 * Browsers that reopen your tabs keep them the same way.
 */
export function keepDetails(cookie: Cookie, now: number): CookiesSetDetails | null {
  if (!cookie.session || cookie.expirationDate !== undefined || !cookie.domain) return null;
  const host = cookie.domain.replace(/^\./, '');
  const details: CookiesSetDetails = {
    url: `${cookie.secure ? 'https' : 'http'}://${host}${cookie.path ?? '/'}`,
    name: cookie.name,
    value: cookie.value,
    path: cookie.path ?? '/',
    secure: cookie.secure ?? false,
    httpOnly: cookie.httpOnly ?? false,
    expirationDate: Math.floor(now / 1000) + keepDays * 86_400,
  };
  if (cookie.sameSite) details.sameSite = cookie.sameSite;
  // A cookie set for one host stays that way; __Host- cookies are refused with a domain.
  if (!cookie.hostOnly) details.domain = cookie.domain;
  return details;
}

/**
 * Keeps every session cookie across restarts, so a sign-in survives one as in any browser.
 * Electron's cookie API hides a cookie's partition, so setting a partitioned cookie again makes
 * an unpartitioned copy.
 */
export function keepSessionCookies(session: Session, warn: (message: string) => void): void {
  const keep = (cookie: Cookie) => {
    const details = keepDetails(cookie, Date.now());
    if (details) session.cookies.set(details).catch((error: unknown) => warn(`A cookie for ${cookie.domain} could not be kept: ${String(error)}`));
  };
  session.cookies.on('changed', (_event, cookie, _cause, removed) => {
    if (!removed) keep(cookie);
  });
}
