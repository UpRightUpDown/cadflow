// Onshape's sign-in page as cadflow sees it: where it is, what a sign-out sends, and its form.
// Onshape asks for the email first and, after Continue, for the password.

const origin = 'https://cad.onshape.com';

/** Onshape's list of documents, where it goes once signed in. */
export const onshapeHome = `${origin}/documents`;

/** Whether `url` is Onshape's sign-in page, where a tab lands when the session has ended. */
export function isSignInPage(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.origin === origin && /^\/signin(\/|$)/.test(parsed.pathname);
  } catch {
    return false;
  }
}

/** Whether `url` is a page of Onshape's own, other than the sign-in page. */
export function isOnshapePage(url: string): boolean {
  try {
    return new URL(url).origin === origin && !isSignInPage(url);
  } catch {
    return false;
  }
}

/**
 * Whether `url` is one of Onshape's account pages, such as the one the sign-in page's "Forgot
 * password?" opens: a step on the way to signing in, not a page someone was working on.
 */
export function isAccountPage(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.origin === origin && /^\/signup(\/|$)/.test(parsed.pathname);
  } catch {
    return false;
  }
}

/** The requests to watch for a sign-out, as Electron's web request filter takes them. */
export const sessionRequests = { urls: [`${origin}/api/*`] };

const session = /^https:\/\/cad\.onshape\.com\/api\/(v\d+\/)?users\/session(\?|$)/;

/** Whether a request is the one Onshape's Sign out sends: it deletes the session. */
export function isSignOut(method: string, url: string): boolean {
  return method === 'DELETE' && session.test(url);
}

/** Whether a request is the one Onshape's sign-in page sends with the password: it makes the session. */
export function isSignIn(method: string, url: string): boolean {
  return method === 'POST' && session.test(url);
}

/** A point on the page, in the page's own pixels. */
export interface Point {
  x: number;
  y: number;
}

/** The sign-in form as it shows now. A part that is not on screen is null. */
export interface SignInForm {
  email: Point | null;
  password: Point | null;
  /** The Continue button of the email step. */
  next: Point | null;
  /** The Sign in button of the password step. */
  submit: Point | null;
  /** The page's visible text, a line each: a line that was not there before is Onshape answering. */
  lines: string[];
  /** The field that has the focus. */
  focus: 'email' | 'password' | null;
  /** How many characters each field holds; never what they are. */
  filled: { email: number; password: number };
}

/** Reads the sign-in form, run as a script in the page. Answers null off the sign-in page, and while it loads. */
export const readSignInForm = `(() => {
  if (location.origin !== '${origin}' || !/^\\/signin(\\/|$)/.test(location.pathname) || document.readyState !== 'complete') return null;
  const at = (el) => {
    if (!el) return null;
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return null;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  // A button counts once Onshape has enabled it: a press before then is lost.
  const buttons = [...document.querySelectorAll('button')].filter((b) => at(b) && !b.disabled);
  return {
    email: at(document.querySelector('input[name=username]')),
    password: at(document.querySelector('input[name=password]')),
    next: at(buttons.find((b) => /^(continue|next)$/i.test(b.innerText.trim()))),
    submit: at(buttons.find((b) => b.type === 'submit' && !/^(continue|next)$/i.test(b.innerText.trim()))),
    lines: (document.body?.innerText ?? '').split('\\n').map((line) => line.trim()).filter(Boolean),
    focus: { username: 'email', password: 'password' }[document.activeElement?.name] ?? null,
    filled: {
      email: document.querySelector('input[name=username]')?.value.length ?? 0,
      password: document.querySelector('input[name=password]')?.value.length ?? 0,
    },
  };
})()`;

// The little of a page that watching the form needs, so this builds without the DOM's types.
interface Target {
  name?: string;
  value?: string;
  closest?(selector: string): { type?: string } | null;
}
/** The page's document, as far as watching the sign-in form needs it. */
export interface WatchedPage {
  URL: string;
  querySelector(selector: string): Target | null;
  addEventListener(type: string, listener: (event: { key?: string; target: unknown }) => void, capture: boolean): void;
}

/**
 * Calls `sent` with the email and password when the person sends the sign-in form by hand: the
 * Sign in button pressed, or Enter in the password field. It only listens.
 */
export function watchSignInForm(page: WatchedPage, sent: (login: { email: string; password: string }) => void): void {
  let email = '';
  const field = (name: string) => page.querySelector(`input[name=${name}]`);
  const target = (event: { target: unknown }) => (event.target ?? {}) as Target;
  const send = () => {
    const password = field('password')?.value ?? '';
    // The password step shows the email the first step took, in a field of its own.
    const shown = field('email')?.value || field('username')?.value || email;
    if (shown && password) sent({ email: shown.trim(), password });
  };
  page.addEventListener('input', (event) => {
    if (target(event).name === 'username') email = target(event).value ?? '';
  }, true);
  page.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && target(event).name === 'password') send();
  }, true);
  page.addEventListener('click', (event) => {
    if (target(event).closest?.('button')?.type === 'submit' && field('password')) send();
  }, true);
}
