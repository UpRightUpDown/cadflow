import { isAccountPage, isOnshapePage, isSignIn, isSignInPage, isSignOut, onshapeHome, readSignInForm, sessionRequests, watchSignInForm, type Point, type SignInForm, type WatchedPage } from '@cadflow/toolkit/onshape-sign-in';

// cadflow keeps the person signed in to Onshape as a browser's password manager would. The
// login the person last signed in with by hand is saved; when a tab lands on Onshape's sign-in
// page because the session ended, cadflow types it in. Signing out stops that until the person
// signs in by hand again, and so does Onshape refusing the saved login.
//
// The sign-in page is the only trigger. Onshape checks an open page's session only after the
// person acts in it, so an idle tab can keep its page after the session ends, and moves to the
// sign-in page once an action finds it ended. Signing in before then would keep an account
// signed in that no one is using.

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
  /** Whether a login is kept, without reading it. */
  saved(): boolean;
  /** Deletes the login and pauses, until a login is saved again. */
  forget(): void;
}

interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

// Onshape answered the login with a refusal: trying again could get the account locked.
class Refused extends Error {}
// The tab closed, left the sign-in page, or the person signed out: nothing more to do in it.
class Gone extends Error {}
// Onshape did not take the login for a reason that may pass: the person takes it from here.
class Stuck extends Error {}

const realClock: Clock = { now: () => Date.now(), sleep: (ms) => new Promise((done) => setTimeout(done, ms)) };

interface TabState {
  tab: SignInTab;
  /** The address the tab is at. */
  at?: string;
  /** Where the tab was before the sign-in page, to go back to once signed in. */
  back?: string;
  /** What was last sent on the sign-in page, saved once Onshape takes it. */
  typed?: Login;
  /** Sent away from the sign-in page after another tab signed in; not signed in again. */
  sent?: boolean;
  /** cadflow gave up here and left it to the person; not tried again until the tab leaves the page. */
  left?: boolean;
  /** cadflow is signing in here, so what the page hears sent is cadflow's own. */
  driven?: boolean;
  /** When cadflow last sent the form here, until Onshape answers it; that answer is not the person's. */
  ours?: number;
  /** The status Onshape answered the last sign-in request in this tab with. */
  answer?: number;
  closed?: boolean;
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
    const state = this.#tabs.get(id);
    if (state) state.closed = true;
    this.#tabs.delete(id);
  }

  /** The person sent the sign-in form in tab `id` by hand. */
  typed(id: number, login: Login): void {
    const state = this.#tabs.get(id);
    if (!state || state.driven) return;
    // The page reports cadflow's own press a moment after it; a send after that is the person's.
    if (state.ours !== undefined && this.#clock.now() - state.ours < 1_000) return;
    state.ours = undefined;
    state.typed = login;
  }

  /** The person signed out: nothing signs in on its own until they sign in by hand. */
  signedOut(): void {
    this.#store.pause();
    for (const state of this.#tabs.values()) state.typed = undefined;
  }

  /** Whether a login is saved to sign in with. */
  get saved(): boolean {
    return this.#store.saved();
  }

  /** The person had the saved login deleted: nothing signs in on its own until they sign in by hand. */
  forget(): void {
    for (const state of this.#tabs.values()) state.typed = undefined;
    this.#store.forget();
  }

  /** The requests `requested` needs to hear about, as Electron's web request filter takes them. */
  static readonly requests = sessionRequests;

  /**
   * Tab `id` had an answer to a request. Onshape's Sign out counts as signing out; its sign-in
   * answered with success is when what was sent in that tab is kept, as only then is it known good.
   */
  requested(method: string, url: string, status: number, id?: number): void {
    if (isSignOut(method, url)) return this.signedOut();
    const state = id === undefined ? undefined : this.#tabs.get(id);
    if (!state || !isSignIn(method, url)) return;
    state.answer = status;
    const ok = status >= 200 && status < 300;
    if (ok && state.typed && !state.driven) this.#store.save(state.typed);
    state.typed = undefined;
    state.ours = undefined;
    // The page can move on before this answer is heard; it still counts as signing in there.
    if (ok && state.at && isOnshapePage(state.at)) this.#signedIn(state, state.at);
  }

  /** Tab `id` is at `url` now. Answers once any sign-in it starts has finished. */
  navigated(id: number, url: string): Promise<void> {
    const state = this.#tabs.get(id);
    if (!state) return Promise.resolve();
    const from = state.at;
    state.at = url;
    state.sent = false;
    if (!isSignInPage(url)) [state.left, state.ours] = [false, undefined];
    if (isSignInPage(url)) {
      if (from && !isSignInPage(from)) state.answer = undefined;
      // Back from a page such as Forgot password, the tab still goes to the document it had.
      if (from && isOnshapePage(from) && !isAccountPage(from)) state.back = from;
      return this.#start();
    }
    if (from && isSignInPage(from)) {
      // Only Onshape taking a login signs the tab in; a link off the page is the person's choice.
      const answer = state.answer;
      if (answer !== undefined && answer >= 200 && answer < 300 && isOnshapePage(url)) this.#signedIn(state, url);
    }
    return this.#running ?? Promise.resolve();
  }

  // The tab got past the sign-in page: it goes back where it was, and so does every other tab there.
  // A tab that left the sign-in page by a link stays where it is.
  #signedIn(state: TabState, url: string): void {
    const back = state.back;
    state.back = undefined;
    if (back && back !== url) state.tab.load(back);
    for (const other of this.#tabs.values()) {
      if (other === state || other.sent || !other.at || !isSignInPage(other.at)) continue;
      other.sent = true;
      other.typed = undefined;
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
      const waiting = [...this.#tabs.values()].find((state) => !state.sent && !state.left && state.at && isSignInPage(state.at));
      if (!login || this.#store.paused() || !waiting) return;
      try {
        waiting.typed = undefined;
        waiting.driven = true;
        await this.#signIn(waiting, login);
      } catch (error) {
        // A tab that closed under an input fails it with an error of its own.
        if (error instanceof Gone || waiting.closed || !waiting.at || !isSignInPage(waiting.at)) continue;
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof Refused) {
          // Trying again could get the account locked; the person signs in by hand instead.
          this.#store.pause();
          this.#warn(`Onshape refused the saved login, so cadflow stops signing in on its own until you sign in: ${message}`);
        } else {
          this.#warn(`cadflow could not sign in to Onshape this time, and leaves it to you: ${message}`);
        }
        // Its own sign-in went unanswered, so the person's next one here is theirs.
        [waiting.left, waiting.ours] = [true, undefined];
        return;
      } finally {
        waiting.driven = false;
      }
    }
  }

  // Stops a sign-in whose tab closed or left the sign-in page, or after the person signed out.
  #stayed(state: TabState): void {
    if (state.closed || !state.at || !isSignInPage(state.at) || this.#store.paused()) throw new Gone();
  }

  /** Asks `check` until it answers, `stay` throwing to stop early. */
  async #until<T>(what: string, check: () => Promise<T | null | false | undefined>, within: number, stay: () => void): Promise<T> {
    const end = this.#clock.now() + within;
    for (;;) {
      // A page between two addresses cannot be read for a moment; that counts as not yet.
      const found = await check().catch((error: unknown) => {
        if (error instanceof Refused || error instanceof Gone || error instanceof Stuck) throw error;
        return undefined;
      });
      if (found) return found;
      stay();
      if (this.#clock.now() >= end) throw new Error(`${what} never came.`);
      await this.#clock.sleep(250);
    }
  }

  async #signIn(state: TabState, login: Login): Promise<void> {
    const { tab } = state;
    const stay = () => this.#stayed(state);
    const read = async () => (await tab.run(readSignInForm).catch(() => null)) as SignInForm | null;
    // The form shows before the page is ready for it, and a Continue pressed then is lost, so this
    // waits until the page's text has stayed the same between two reads.
    let last = '';
    let form = await this.#until('The sign-in form', async () => {
      const now = await read();
      const lines = JSON.stringify(now?.lines);
      const settled = lines === last;
      last = lines;
      return now && (now.email || now.password) && settled ? now : null;
    }, 20_000, stay);
    // What Onshape said since `before`, for the log; a line that shows the email is left out.
    const email = login.email.toLowerCase();
    const said = (before: SignInForm, now: SignInForm | null) =>
      now?.lines.filter((line) => !before.lines.includes(line) && !line.toLowerCase().includes(email)).join(' ') ?? '';
    // A press reaches the page a moment after it is sent, so the text goes in once the field has
    // the focus, and again if it did not all arrive. The page can also empty a field as it settles.
    const fill = async (field: 'email' | 'password', at: Point, text: string) => {
      for (let tries = 0; tries < 3; tries++) {
        await tab.click(at);
        const focused = await this.#until('The focus', async () => (await read())?.focus === field, 5_000, stay).catch((error: unknown) => {
          if (error instanceof Gone) throw error;
          return false;
        });
        if (!focused) continue;
        stay();
        await tab.type(text);
        if (await this.#until('The text', async () => (await read())?.filled[field] === text.length, 3_000, stay).catch((error: unknown) => {
          if (error instanceof Gone) throw error;
          return false;
        })) return;
      }
      throw new Error(`The ${field} field did not take the text.`);
    };
    if (form.email) await fill('email', form.email, login.email);
    if (!form.password) {
      const before = (await read()) ?? form;
      // A Continue pressed straight after typing is sometimes lost, so it is pressed again while
      // Onshape has said nothing. What it says counts as a refusal once it has stayed a while, as
      // text that shows while it works, such as "Checking…", soon goes.
      let presses = 0;
      let pressedAt = -Infinity;
      let refills = 0;
      let heard = '';
      let heardAt = 0;
      const asked = await this.#until('The password field', async () => {
        const now = await read();
        if (now?.password) return now;
        const answer = said(before, now);
        if (answer !== heard) [heard, heardAt] = [answer, this.#clock.now()];
        // Not a refusal: what it says here may be a check that passes, so the person decides.
        if (answer && this.#clock.now() - heardAt >= 3_000) throw new Stuck(`Onshape said "${answer}" after the email.`);
        if (answer) return null;
        if (now?.email && now.filled.email !== login.email.length && refills < 3) {
          refills++;
          await fill('email', now.email, login.email);
          pressedAt = -Infinity;
          return null;
        }
        if (now?.next && presses < 3 && this.#clock.now() - pressedAt >= 6_000) {
          presses++;
          pressedAt = this.#clock.now();
          // Enter in the email field, as a person would; the button if that was lost.
          if (presses % 2 === 1 && now.focus === 'email') await tab.enter();
          else await tab.click(now.next);
        }
        return null;
      }, 20_000, stay).catch(async (error: unknown) => {
        if (error instanceof Stuck || error instanceof Gone) throw error;
        // What the page showed at the end, for the log: lengths and states, never the text.
        const end = await read();
        throw new Error(`${error instanceof Error ? error.message : String(error)} (Continue pressed ${presses} times; at the end the email field held ${end?.filled.email ?? '?'} of ${login.email.length} characters, Continue was ${end?.next ? 'enabled' : 'not enabled'}, the focus was on ${end?.focus ?? 'nothing'})`);
      });
      form = asked;
    }
    await fill('password', form.password!, login.password);
    const before = (await read()) ?? form;
    // Onshape's answer to the sign-in request says whether it took the password. Only a client
    // error is a refusal; a server error or too many requests may pass.
    const left = async () => {
      const status = state.answer;
      if (state.at !== undefined && !isSignInPage(state.at)) return true;
      if (status === undefined || (status >= 200 && status < 300)) return false;
      const answer = said(before, await read());
      const message = `Onshape answered the password with ${status}${answer ? `, saying "${answer}"` : ''}.`;
      throw status >= 400 && status < 500 && status !== 429 ? new Refused(message) : new Stuck(message);
    };
    // From here leaving the sign-in page is the sign-in working; a closed tab or a sign-out stops it.
    const going = () => {
      if (state.closed || this.#store.paused()) throw new Gone();
    };
    stay();
    state.answer = undefined;
    state.ours = this.#clock.now();
    await tab.enter();
    const past = (within: number) => this.#until('A page past the sign-in page', left, within, going);
    // The Sign in button, if Enter was lost and Onshape did not answer.
    if (!(await past(8_000).catch((error: unknown) => {
      if (error instanceof Refused || error instanceof Gone || error instanceof Stuck) throw error;
      return false;
    }))) {
      const now = await read();
      going();
      if (now?.submit && state.answer === undefined) {
        state.ours = this.#clock.now();
        await tab.click(now.submit);
      }
    }
    await past(30_000);
  }
}

/** Reports the login the person sends on Onshape's sign-in page by hand, in the tab's own world. */
export function watchSignIn(page: WatchedPage, sent: (login: Login) => void): void {
  // Onshape can move to its sign-in page without loading a new page, so every page of its own listens.
  if (isSignInPage(page.URL) || isOnshapePage(page.URL)) watchSignInForm(page, (login) => isSignInPage(page.URL) && sent(login));
}
