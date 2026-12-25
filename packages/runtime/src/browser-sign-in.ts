import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { OperationError } from './operations.ts';

// What a package's host may do with the person's own browser: open a page of a site its manifest
// names, and sign the person in there as RFC 8252 has desktop apps do it, with a redirect to a port on
// this computer that listens for that one answer.

const thisComputer = ['127.0.0.1', 'localhost'];

/** `address` when cadflow may open it in the person's browser for a package that named `hosts`: HTTPS, or HTTP on this computer. */
export function browserAddress(address: string, hosts: readonly string[]): URL {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new OperationError('invalid-args', `${address.slice(0, 200)} is not an address.`);
  }
  const secure = url.protocol === 'https:' || (url.protocol === 'http:' && thisComputer.includes(url.hostname));
  if (!secure)
    throw new OperationError(
      'not-allowed',
      `The person's browser opens HTTPS addresses, and HTTP ones on this computer, not ${url.protocol}//${url.hostname}.`,
    );
  if (url.username || url.password) throw new OperationError('not-allowed', 'An address for the browser holds no name or password.');
  if (!hosts.includes(url.hostname))
    throw new OperationError('not-allowed', `Your manifest does not name ${url.hostname} in asks.browser, so the browser cannot open it.`);
  return url;
}

/** What a sign-in answers: the code, and what the site's token endpoint wants beside it. */
export interface SignedIn {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}

/** How long a person has to sign in. */
const signInLimit = 10 * 60_000;

// What a site sends back on the redirect address: a code or an error, never both (RFC 6749, 4.1.2).
const filled = z.string().min(1);
const answered = z.union([
  z.object({ state: filled, code: filled, error: z.undefined().optional() }),
  z.object({ state: filled, error: filled, code: z.undefined().optional() }),
]);

const secret = () => randomBytes(32).toString('base64url');
const digest = (text: string) => createHash('sha256').update(text).digest();
// By their digests, which are as long as each other whatever a forged one holds.
const sameText = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));
const escaped = (text: string) =>
  text
    .replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
    .replaceAll('&#60;', '&lt;')
    .replaceAll('&#62;', '&gt;');

function show(response: ServerResponse, status: number, title: string, text: string): Promise<void> {
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'cache-control': 'no-store',
    // The page's own address holds the code.
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    connection: 'close',
  });
  const page = `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escaped(title)}</title><style>:root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif}body{margin:20vh auto;max-width:28rem;padding:0 1rem}h1{font-size:1.25rem}</style><h1>${escaped(title)}</h1><p>${escaped(text)}</p></html>`;
  return new Promise((resolve) => {
    response.once('close', resolve);
    response.end(page);
  });
}

/**
 * Signs the person in at `address` in their own browser and answers the code the site gives back.
 * It listens on a port of this computer for that one answer, told by a `state` only the address holds,
 * and stops listening once it has it, `signal` aborts or the person takes too long. `name` is the
 * package's, for the page the browser ends on.
 */
export async function browserSignIn(
  address: URL,
  { name, open, signal, limit = signInLimit }: { name: string; open: (url: string) => Promise<void>; signal: AbortSignal; limit?: number },
): Promise<SignedIn> {
  const canceled = () => new OperationError('canceled', 'The sign-in ended before the person finished it: another one began, or the package stopped.');
  if (signal.aborted) throw canceled();
  const state = secret();
  const codeVerifier = secret();
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const redirectUri = `http://${host}/callback`;
  let timer: NodeJS.Timeout | undefined;
  let stop: (() => void) | undefined;
  try {
    // It may have ended while the server began to listen: then no page opens.
    if (signal.aborted) throw canceled();
    const answer = new Promise<SignedIn>((resolve, reject) => {
      server.on('request', (request, response) => {
        // Null for a path that cannot be read, which any program here may send: a throw would reach the app.
        const url = URL.parse(request.url ?? '/', redirectUri);
        // Only the browser's visit to the redirect address, under that name, can be the answer.
        if (!url || request.method !== 'GET' || request.headers.host !== host || url.pathname !== '/callback')
          return void show(response, 404, 'Nothing here', 'This address only takes the answer to a sign-in from cadflow.');
        // A parameter without a value counts as left out (RFC 6749, 3.1).
        const given = answered.safeParse(Object.fromEntries([...url.searchParams].filter(([, value]) => value !== '')));
        if (!given.success || !sameText(given.data.state, state))
          return void show(response, 400, 'Not the sign-in cadflow asked for', 'Go back to cadflow and start the sign-in again.');
        const { code, error } = given.data;
        if (error !== undefined) {
          const declined = error === 'access_denied';
          const why = declined ? 'The person declined the sign-in.' : `The site could not sign the person in: ${error.replace(/[^\w.-]/g, ' ').slice(0, 100)}.`;
          return void show(response, 200, declined ? 'Sign-in declined' : 'Sign-in failed', `${name} is not connected. You can close this page.`).then(() =>
            reject(new OperationError(declined ? 'declined' : 'failed', why)),
          );
        }
        void show(response, 200, 'Back to cadflow', `${name} has what it needs. You can close this page.`).then(() =>
          resolve({ code, codeVerifier, redirectUri }),
        );
      });
      stop = () => reject(canceled());
      signal.addEventListener('abort', stop, { once: true });
      timer = setTimeout(() => reject(new OperationError('timed-out', 'The person did not finish the sign-in in time.')), limit);
      timer.unref();
    });
    const asked = new URL(address);
    for (const [key, value] of Object.entries({
      response_type: 'code',
      redirect_uri: redirectUri,
      state,
      code_challenge: digest(codeVerifier).toString('base64url'),
      code_challenge_method: 'S256',
    }))
      asked.searchParams.set(key, value);
    // Together, so a browser that is slow to open keeps neither a cancel nor the time limit waiting.
    return await Promise.race([answer, open(asked.href).then(() => answer)]);
  } finally {
    clearTimeout(timer);
    if (stop) signal.removeEventListener('abort', stop);
    server.close();
    server.closeAllConnections();
  }
}
