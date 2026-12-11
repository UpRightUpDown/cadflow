import { isOnshapePage, isSignInPage, isSignOut, onshapeHome, readSignInForm, signOutFilter, watchSignInForm, type Point, type SignInForm, type WatchedPage } from '@cadflow/toolkit/onshape-sign-in';

// cadflow keeps the person signed in to Onshape as a browser's password manager would. The
// login the person last signed in with by hand is saved; when a tab lands on Onshape's sign-in
// page because the session ended, cadflow types it in. Signing out stops that until the person
// signs in by hand again, and so does Onshape refusing the saved login.

export interface Login {
  email: string;
  password: string;
}

/** A tab, as signing in needs it. */
export interface SignInTab {
  /** Runs `script` in the page and answers its value. */
  run(script: string): Promise<unknown>;
  /** Presses at a point of the page, as the mouse would. */
  click(at: Point): Promise<void>;
  /** Types `text` into the field that has the focus, in place of what it held. */
  type(text: string): Promise<void>;
  /** Presses Enter in the field that has the focus. */
  enter(): Promise<void>;
  load(url: string): void;
}

/** Where the login is kept, encrypted, and whether signing in on its own is paused. */
export interface LoginStore {
  read(): Login | null;
  /** Keeps `login` as the one to sign in with, and ends a pause. */
  save(login: Login): void;
  pause(): void;
  paused(): boolean;
}

interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((done) => setTimeout(done, ms)) };

interface TabState {
  tab: SignInTab;
  /** The address the tab is at. */
  at?: string;
  /** Where the tab was before the sign-in page, to go back to once signed in. */
  back?: string;
  /** What the person sent on the sign-in page, saved once the sign-in works. */
  typed?: Login;
  /** Sent away from the sign-in page after another tab signed in; not signed in again. */
  sent?: boolean;
}

export class SignBackIn {
  readonly #tabs = new Map<number, TabState>();
  readonly #store: LoginStore;
  readonly #warn: (message: string) => void;
  readonly #clock: Clock;
  #running: Promise<void> | null = null;

  constructor(store: LoginStore, options: { warn: (message: string) => void; clock?: Clock }) {
    this.#store = store;
    this.#warn = options.warn;
    this.#clock = options.clock ?? realClock;
  }

  attach(id: number, tab: SignInTab): void {
    this.#tabs.set(id, { tab });
  }

  detach(id: number): void {
    this.#tabs.delete(id);
  }

  /** The person sent the sign-in form in tab `id` by hand. */
  typed(id: number, login: Login): void {
    const state = this.#tabs.get(id);
    if (state) state.typed = login;
  }

  /** The person signed out: nothing signs in on its own until they sign in by hand. */
  signedOut(): void {
    this.#store.pause();
  }

  /** The requests `requested` needs to hear about, as Electron's web request filter takes them. */
  static readonly requests = signOutFilter;

  /** The page sent a request; the one Onshape's Sign out sends counts as signing out. */
  requested(method: string, url: string): void {
    if (isSignOut(method, url)) this.signedOut();
  }

  /** Tab `id` is at `url` now. Answers once any sign-in it starts has finished. */
  navigated(id: number, url: string): Promise<void> {
    const state = this.#tabs.get(id);
    if (!state) return Promise.resolve();
    const from = state.at;
    state.at = url;
    state.sent = false;
    if (isSignInPage(url)) {
      if (from && isOnshapePage(from)) state.back = from;
      return this.#start();
    }
    if (from && isSignInPage(from) && isOnshapePage(url)) this.#signedIn(state, url);
    return this.#running ?? Promise.resolve();
  }

  // The tab got past the sign-in page: keep what the person typed, and go back where it was.
  #signedIn(state: TabState, url: string): void {
    if (state.typed) this.#store.save(state.typed);
    state.typed = undefined;
    const back = state.back;
    state.back = undefined;
    if (back && back !== url) state.tab.load(back);
    for (const other of this.#tabs.values()) {
      if (other === state || other.sent || !other.at || !isSignInPage(other.at)) continue;
      other.sent = true;
      other.tab.load(other.back ?? onshapeHome);
      other.back = undefined;
    }
  }

  // One sign-in at a time: the session it makes serves every tab.
  #start(): Promise<void> {
    this.#running ??= this.#run().finally(() => (this.#running = null));
    return this.#running;
  }

  async #run(): Promise<void> {
    for (;;) {
      const login = this.#store.read();
      const waiting = [...this.#tabs.values()].find((state) => !state.sent && state.at && isSignInPage(state.at));
      if (!login || this.#store.paused() || !waiting) return;
      try {
        await this.#signIn(waiting, login);
      } catch (error) {
        // Trying again could get the account locked; the person signs in by hand instead.
        this.#store.pause();
        this.#warn(`cadflow could not sign in to Onshape with the saved login, and leaves it to you: ${error instanceof Error ? error.message : String(error)}`);
        return;
      }
    }
  }

  async #until<T>(what: string, check: () => Promise<T | null | false | undefined>, within: number): Promise<T> {
    const end = this.#clock.now() + within;
    for (;;) {
      // A page between two addresses cannot be read for a moment; that counts as not yet.
      const found = await check().catch(() => undefined);
      if (found) return found;
      if (this.#clock.now() >= end) throw new Error(`${what} never came.`);
      await this.#clock.sleep(250);
    }
  }

  async #signIn(state: TabState, login: Login): Promise<void> {
    const tab = {
      ...state.tab,
      read: async () => (await state.tab.run(readSignInForm)) as SignInForm | null,
      click: (at: Point) => state.tab.click(at),
      type: (text: string) => state.tab.type(text),
      enter: () => state.tab.enter(),
    };
    // The form shows before the page is ready for it, and a Continue pressed then is lost, so this
    // waits until the page's text has stayed the same between two reads.
    let last = '';
    const form = await this.#until('The sign-in form', async () => {
      const read = await tab.read();
      const now = JSON.stringify(read?.lines);
      const settled = now === last;
      last = now;
      return read && (read.email || read.password) && settled ? read : null;
    }, 20_000);
    // What Onshape said since `before`, for the log; a line that shows the email is left out.
    const said = (before: SignInForm, now: SignInForm | null) =>
      now?.lines.filter((line) => !before.lines.includes(line) && !line.includes(login.email)).join(' ') ?? '';
    // A press reaches the page a moment after it is sent, so the text goes in once the field has
    // the focus, and again if it did not all arrive. The page can also empty a field as it settles.
    const fill = async (field: 'email' | 'password', at: Point, text: string) => {
      for (let tries = 0; tries < 3; tries++) {
        await tab.click(at);
        const focused = await this.#until('The focus', async () => (await tab.read())?.focus === field, 5_000).catch(() => false);
        if (!focused) continue;
        await tab.type(text);
        if (await this.#until('The text', async () => (await tab.read())?.filled[field] === text.length, 3_000).catch(() => false)) return;
      }
      throw new Error(`The ${field} field did not take the text.`);
    };
    if (form.email) await fill('email', form.email, login.email);
    if (!form.password) {
      const before = (await tab.read()) ?? form;
      // A Continue pressed straight after typing is sometimes lost, so it is pressed again while
      // Onshape has said nothing. Once it has said anything, it is not pressed again.
      let quiet = true;
      let presses = 0;
      let pressedAt = -Infinity;
      let refills = 0;
      const asked = await this.#until('The password field', async () => {
        const now = await tab.read();
        if (now?.password) return now;
        if (now?.email && now.filled.email !== login.email.length && refills < 3) {
          refills++;
          await fill('email', now.email, login.email);
          pressedAt = -Infinity;
          return null;
        }
        quiet &&= !!now && !said(before, now);
        if (quiet && now?.next && presses < 3 && this.#clock.now() - pressedAt >= 6_000) {
          presses++;
          pressedAt = this.#clock.now();
          // Enter in the email field, as a person would; the button if that was lost.
          if (presses % 2 === 1 && now.focus === 'email') await tab.enter();
          else await tab.click(now.next);
        }
        return null;
      }, 20_000).catch(async (error: unknown) => {
        const answer = said(before, await tab.read().catch(() => null));
        if (answer) throw new Error(`Onshape said "${answer}" after the email.`);
        // What the page showed at the end, for the log: lengths and states, never the text.
        const last = await tab.read().catch(() => null);
        throw new Error(`${error instanceof Error ? error.message : String(error)} (Continue pressed ${presses} times; at the end the email field held ${last?.filled.email ?? '?'} of ${login.email.length} characters, Continue was ${last?.next ? 'enabled' : 'not enabled'}, the focus was on ${last?.focus ?? 'nothing'})`);
      });
      form.password = asked.password;
    }
    await fill('password', form.password!, login.password);
    const before = (await tab.read()) ?? form;
    const left = async () => state.at !== undefined && !isSignInPage(state.at);
    await tab.enter();
    // The Sign in button, if Enter was lost and Onshape said nothing.
    if (!(await this.#until('A page past the sign-in page', left, 8_000).catch(() => false))) {
      const now = await tab.read();
      if (now?.submit && !said(before, now)) await tab.click(now.submit);
    }
    await this.#until('A page past the sign-in page', left, 30_000).catch(async (error: unknown) => {
      const answer = said(before, await tab.read().catch(() => null));
      throw answer ? new Error(`Onshape said "${answer}" after the password.`) : error;
    });
  }
}

/** Reports the login the person sends on Onshape's sign-in page by hand, in the tab's own world. */
export function watchSignIn(page: WatchedPage, sent: (login: Login) => void): void {
  // Onshape can move to its sign-in page without loading a new page, so every page of its own listens.
  if (isSignInPage(page.URL) || isOnshapePage(page.URL)) watchSignInForm(page, (login) => isSignInPage(page.URL) && sent(login));
}
