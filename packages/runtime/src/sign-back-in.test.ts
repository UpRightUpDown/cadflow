import { describe, expect, it } from 'vitest';
import type { Point, SignInForm } from '@cadflow/toolkit/onshape-sign-in';
import { SignBackIn, type Login, type LoginStore, type SignInTab } from './sign-back-in.ts';

const signin = 'https://cad.onshape.com/signin';
const home = 'https://cad.onshape.com/documents';
const doc = 'https://cad.onshape.com/documents/1/w/2/e/3';
// Where the sign-in page's "Forgot password?" goes: an Onshape page that is not the sign-in page.
const forgot = 'https://cad.onshape.com/signup/forgotpassword';
const session = 'https://cad.onshape.com/api/v14/users/session';
const login: Login = { email: 'a@example.com', password: 'pw' };

const at = (x: number): Point => ({ x, y: 0 });
const [EMAIL, PASSWORD, NEXT, SUBMIT] = [1, 2, 3, 4];

/** A tab that answers like Onshape's two-step sign-in. `drop` presses of Continue are lost. */
function fakeOnshape(options: { drop?: number; refuse?: string; password?: string; lose?: number; empty?: number; status?: number } = {}) {
  const events: string[] = [];
  let step: 'email' | 'password' | 'gone' = 'email';
  let field = '';
  const values = { email: '', password: '' };
  let dropped = 0;
  let lost = 0;
  let emptied = 0;
  const lines = ['Sign in'];
  let onLeave: (url: string) => void = () => {};
  let onAnswer: (status: number) => void = () => {};
  const tab: SignInTab = {
    run: async (): Promise<SignInForm | null> => {
      if (step === 'gone') return null;
      const shown = { lines: [...lines], focus: (field || null) as 'email' | 'password' | null, filled: { email: values.email.length, password: values.password.length } };
      return step === 'email'
        ? { email: at(EMAIL), password: null, next: at(NEXT), submit: null, ...shown }
        : { email: null, password: at(PASSWORD), next: null, submit: at(SUBMIT), ...shown };
    },
    click: async (point) => {
      events.push(`click ${point.x}`);
      if (point.x === EMAIL) field = 'email';
      if (point.x === PASSWORD) field = 'password';
      if (point.x === NEXT) {
        if (emptied < (options.empty ?? 0)) return void ((values.email = ''), emptied++);
        if (!values.email) return;
        if (dropped < (options.drop ?? 0)) return void dropped++;
        if (options.refuse) return void lines.push(options.refuse);
        step = 'password';
      }
      if (point.x === SUBMIT) {
        if (values.password !== (options.password ?? login.password)) {
          lines.push('Incorrect password');
          return onAnswer(options.status ?? 401);
        }
        onAnswer(200);
        step = 'gone';
        onLeave(home);
      }
    },
    type: async (text) => {
      events.push(`type ${field}`);
      if (lost < (options.lose ?? 0)) return void lost++;
      values[field as 'email' | 'password'] = text;
    },
    load: (url) => {
      events.push(`load ${url}`);
    },
    // Enter in a field does what that step's button does.
    enter: async () => {
      events.push(`enter ${field}`);
      await tab.click(at(step === 'email' ? NEXT : SUBMIT));
    },
  };
  return {
    tab,
    events,
    values,
    leave: (listener: (url: string) => void) => (onLeave = listener),
    answer: (listener: (status: number) => void) => (onAnswer = listener),
  };
}

function memoryStore(saved: Login | null = login): LoginStore & { state: { login: Login | null; paused: boolean } } {
  const state = { login: saved, paused: false };
  return {
    state,
    read: () => state.login,
    save: (value) => Object.assign(state, { login: value, paused: false }),
    pause: () => void (state.paused = true),
    paused: () => state.paused,
    saved: () => state.login !== null,
    forget: () => Object.assign(state, { login: null, paused: true }),
  };
}

// Time passes only as the code waits, so a 20-second wait takes no real time.
function fakeClock() {
  let now = 0;
  return { now: () => now, sleep: async (ms: number) => void (now += ms) };
}

function setUp(options: Parameters<typeof fakeOnshape>[0] = {}, saved: Login | null = login) {
  const onshape = fakeOnshape(options);
  const store = memoryStore(saved);
  const warnings: string[] = [];
  const clock = fakeClock();
  const signer = new SignBackIn(store, { warn: (message) => warnings.push(message), clock });
  signer.attach(1, onshape.tab);
  onshape.leave((url) => signer.navigated(1, url));
  onshape.answer((status) => signer.requested('POST', session, status, 1));
  return { onshape, store, warnings, signer, clock };
}

describe('SignBackIn', () => {
  it('signs a tab that lands on the sign-in page back in with the saved login, and takes it back to its document', async () => {
    const { onshape, signer } = setUp();
    signer.navigated(1, doc);
    await signer.navigated(1, signin);
    expect(onshape.values).toEqual(login);
    expect(onshape.events.at(-1)).toBe(`load ${doc}`);
  });

  it('presses Continue again when Onshape drops the press, but never after Onshape has answered', async () => {
    const dropped = setUp({ drop: 1 });
    await dropped.signer.navigated(1, signin);
    expect(dropped.onshape.values.password).toBe('pw');
    expect(dropped.onshape.events.filter((event) => event === `click ${NEXT}`)).toHaveLength(2);

    const refused = setUp({ refuse: 'Email not recognized.' });
    await refused.signer.navigated(1, signin);
    expect(refused.onshape.events.filter((event) => event === `click ${NEXT}`)).toHaveLength(1);
    expect(refused.warnings.join()).toContain('Email not recognized.');
    // Text after the email may be a check that passes, so it never stops signing in on its own.
    expect(refused.store.state.paused).toBe(false);
  });

  it('leaves a server error on the password to the person without stopping signing in on its own', async () => {
    const { store, warnings, signer } = setUp({ password: 'changed', status: 503 });
    await signer.navigated(1, signin);
    expect(warnings.join()).toContain('503');
    expect(store.state.paused).toBe(false);
  });

  it('never presses Sign in again once Onshape has answered, even when the page stays', async () => {
    const { onshape, signer } = setUp();
    const click = onshape.tab.click;
    onshape.tab.click = async (point) => {
      if (point.x !== SUBMIT) return click(point);
      onshape.events.push(`click ${point.x}`);
      signer.requested('POST', session, 200, 1);
    };
    await signer.navigated(1, signin);
    expect(onshape.events.filter((event) => event === `click ${SUBMIT}`)).toHaveLength(1);
  });

  it('presses nothing more when the person signs out while it looks for the Sign in button', async () => {
    const { onshape, signer } = setUp();
    const click = onshape.tab.click;
    onshape.tab.click = async (point) => {
      if (point.x !== SUBMIT) return click(point);
      onshape.events.push(`click ${point.x}`);
    };
    let pressed = false;
    onshape.tab.enter = async () => {
      if (onshape.values.password) pressed = true;
      else await click(at(NEXT));
    };
    const run = onshape.tab.run;
    onshape.tab.run = async (script) => {
      // The Enter was lost; the person signs out as cadflow reads the page to press Sign in.
      if (pressed) signer.signedOut();
      return run(script);
    };
    await signer.navigated(1, signin);
    expect(onshape.events).not.toContain(`click ${SUBMIT}`);
  });

  it('types again when the text did not reach the field', async () => {
    const { onshape, signer } = setUp({ lose: 1 });
    await signer.navigated(1, signin);
    expect(onshape.values).toEqual(login);
    expect(onshape.events.filter((event) => event === 'type email')).toHaveLength(2);
  });

  it('types the email again when the page empties the field', async () => {
    const { onshape, signer } = setUp({ empty: 1 });
    await signer.navigated(1, signin);
    expect(onshape.values).toEqual(login);
    expect(onshape.events.filter((event) => event === 'type email')).toHaveLength(2);
  });

  it('stops signing in on its own after Onshape refuses, until the person signs in by hand', async () => {
    const { onshape, store, signer } = setUp({ password: 'changed' });
    await signer.navigated(1, signin);
    expect(store.state.paused).toBe(true);
    onshape.events.length = 0;
    await signer.navigated(1, signin);
    expect(onshape.events).toEqual([]);

    signer.typed(1, { email: 'a@example.com', password: 'changed' });
    signer.requested('POST', session, 200, 1);
    expect(store.state).toEqual({ login: { email: 'a@example.com', password: 'changed' }, paused: false });
  });

  it('forgets the saved login and signs in on its own again only after the person signs in by hand', async () => {
    const { onshape, store, signer } = setUp();
    expect(signer.saved).toBe(true);
    signer.forget();
    expect(signer.saved).toBe(false);
    expect(store.state.login).toBeNull();
    await signer.navigated(1, signin);
    expect(onshape.events).toEqual([]);

    signer.typed(1, { email: 'b@example.com', password: 'new' });
    signer.requested('POST', session, 200, 1);
    expect(store.state).toEqual({ login: { email: 'b@example.com', password: 'new' }, paused: false });
  });

  it('never saves a login sent before it was forgotten', async () => {
    const { store, signer } = setUp({}, null);
    await signer.navigated(1, signin);
    signer.typed(1, { email: 'b@example.com', password: 'pw' });
    signer.forget();
    signer.requested('POST', session, 200, 1);
    expect(store.state.login).toBeNull();
  });

  it('stops a sign-in under way when the login is forgotten', async () => {
    const { onshape, warnings, signer } = setUp();
    const type = onshape.tab.type;
    onshape.tab.type = async (text) => {
      await type(text);
      signer.forget();
    };
    await signer.navigated(1, signin);
    expect(onshape.values.password).toBe('');
    expect(onshape.events).not.toContain(`click ${SUBMIT}`);
    // Stopped as the person asked, not given up on.
    expect(warnings).toEqual([]);
  });

  it('saves the login the person signs in with by hand, and only once Onshape took it', async () => {
    const { store, signer } = setUp({}, null);
    await signer.navigated(1, signin);
    signer.typed(1, { email: 'b@example.com', password: 'wrong' });
    signer.requested('POST', session, 401, 1);
    // Leaving the sign-in page is not Onshape taking the login.
    await signer.navigated(1, home);
    expect(store.state.login).toBeNull();
    await signer.navigated(1, signin);
    signer.typed(1, { email: 'b@example.com', password: 'right' });
    signer.requested('POST', session, 200, 1);
    expect(store.state.login).toEqual({ email: 'b@example.com', password: 'right' });
  });

  it('never saves a login another tab sent before the one Onshape took', async () => {
    const { store, signer } = setUp();
    const other = fakeOnshape();
    signer.attach(2, other.tab);
    signer.signedOut();
    await signer.navigated(1, signin);
    await signer.navigated(2, signin);
    signer.typed(1, { email: 'a@example.com', password: 'old' });
    signer.requested('POST', session, 401, 1);
    signer.typed(1, { email: 'a@example.com', password: 'old' });
    signer.typed(2, { email: 'a@example.com', password: 'new' });
    signer.requested('POST', session, 200, 2);
    await signer.navigated(2, home);
    // Tab 1 is sent back once tab 2 is in, and arrives signed in.
    await signer.navigated(1, home);
    signer.requested('POST', session, 200, 1);
    expect(store.state).toEqual({ login: { email: 'a@example.com', password: 'new' }, paused: false });
  });

  it('goes on with the next tab, and keeps signing in on its own, when the tab it signs in closes', async () => {
    const { onshape, store, signer } = setUp();
    const other = fakeOnshape();
    signer.attach(2, other.tab);
    other.leave((url) => signer.navigated(2, url));
    const run = onshape.tab.run;
    onshape.tab.run = async (script) => {
      signer.detach(1);
      return run(script);
    };
    const running = signer.navigated(1, signin);
    void signer.navigated(2, signin);
    await running;
    expect(other.values).toEqual(login);
    expect(store.state.paused).toBe(false);
  });

  it('goes on with the next tab when the tab it types into closes under it', async () => {
    const { onshape, store, signer } = setUp();
    const other = fakeOnshape();
    signer.attach(2, other.tab);
    other.leave((url) => signer.navigated(2, url));
    onshape.tab.type = async () => {
      signer.detach(1);
      throw new Error('Target closed');
    };
    const running = signer.navigated(1, signin);
    void signer.navigated(2, signin);
    await running;
    expect(other.values).toEqual(login);
    expect(store.state.paused).toBe(false);
  });

  it('presses nothing more once the person signs out after the password went in', async () => {
    const { onshape, signer } = setUp({ password: 'ignored' });
    const enter = onshape.tab.enter;
    onshape.tab.enter = async () => {
      if (onshape.values.password) signer.signedOut();
      else await enter();
    };
    await signer.navigated(1, signin);
    expect(onshape.events).not.toContain(`click ${SUBMIT}`);
  });

  it('stops before the password when the person signs out during a sign-in', async () => {
    const { onshape, signer } = setUp();
    const type = onshape.tab.type;
    onshape.tab.type = async (text) => {
      await type(text);
      signer.requested('DELETE', session, 200, 2);
    };
    await signer.navigated(1, signin);
    expect(onshape.events).not.toContain('type password');
    expect(onshape.values.password).toBe('');
  });

  it('leaves a page that never shows its form to the person, and signs in on its own the next time a tab lands there', async () => {
    const { onshape, store, warnings, signer } = setUp();
    const run = onshape.tab.run;
    onshape.tab.run = async () => null;
    await signer.navigated(1, signin);
    expect(warnings.join()).toContain('The sign-in form never came');
    expect(store.state.paused).toBe(false);
    onshape.tab.run = run;
    // Not while the person may be typing on the page it gave up on.
    await signer.navigated(1, `${signin}?step=2`);
    expect(onshape.values.email).toBe('');
    await signer.navigated(1, home);
    await signer.navigated(1, signin);
    expect(onshape.values).toEqual(login);
  });

  it('takes text that shows only while Onshape works for no refusal', async () => {
    const { onshape, store, signer } = setUp();
    const run = onshape.tab.run;
    let reads = 0;
    onshape.tab.run = async (script) => {
      const form = (await run(script)) as SignInForm | null;
      // After Continue, Onshape shows "Checking…" for two reads.
      if (form?.filled.email && !form.password && [3, 4].includes(++reads)) return { ...form, lines: [...form.lines, 'Checking…'] };
      return form;
    };
    await signer.navigated(1, signin);
    expect(onshape.values).toEqual(login);
    expect(store.state.paused).toBe(false);
  });

  it('ignores what the page hears sent while cadflow signs in, so it cannot undo a sign-out', async () => {
    const { onshape, store, signer } = setUp();
    const enter = onshape.tab.enter;
    onshape.tab.enter = async () => {
      // The page hears cadflow's own Enter as the form being sent.
      signer.typed(1, { email: 'a@example.com', password: 'pw' });
      if (onshape.values.password) signer.signedOut();
      await enter();
    };
    await signer.navigated(1, signin);
    expect(store.state.paused).toBe(true);
  });

  it('never takes its own sign-in, heard late, as the person signing in after a sign-out', async () => {
    const { onshape, store, signer } = setUp();
    const enter = onshape.tab.enter;
    let late = () => {};
    onshape.tab.enter = async () => {
      if (!onshape.values.password) return enter();
      signer.signedOut();
      // The page's report of cadflow's own Enter, and Onshape's answer, arrive after it stopped.
      late = () => {
        signer.typed(1, login);
        signer.requested('POST', session, 200, 1);
      };
    };
    await signer.navigated(1, signin);
    late();
    expect(store.state.paused).toBe(true);
  });

  it('saves the person signing in by hand after a sign-out stopped a sign-in Onshape never answered', async () => {
    const { onshape, store, signer, clock } = setUp();
    const enter = onshape.tab.enter;
    onshape.tab.enter = async () => {
      if (!onshape.values.password) return enter();
      // cadflow's Enter is lost, and the person signs out.
      signer.signedOut();
    };
    await signer.navigated(1, signin);
    await clock.sleep(5_000);
    signer.typed(1, { email: 'a@example.com', password: 'new' });
    signer.requested('POST', session, 200, 1);
    expect(store.state).toEqual({ login: { email: 'a@example.com', password: 'new' }, paused: false });
  });

  it('does not sign back in after the person signs out', async () => {
    const { onshape, signer } = setUp();
    signer.signedOut();
    await signer.navigated(1, signin);
    expect(onshape.events).toEqual([]);
  });

  it('leaves a tab where the person went when they follow a link off the sign-in page', async () => {
    const { onshape, signer } = setUp({}, null);
    const other = fakeOnshape();
    signer.attach(2, other.tab);
    await signer.navigated(1, doc);
    await signer.navigated(1, signin);
    await signer.navigated(2, signin);
    await signer.navigated(1, forgot);
    expect(onshape.events).toEqual([]);
    expect(other.events).toEqual([]);
    // Back on the sign-in page from there, signing in goes to the document, not the page in between.
    await signer.navigated(1, signin);
    signer.typed(1, login);
    signer.requested('POST', session, 200, 1);
    await signer.navigated(1, home);
    expect(onshape.events).toEqual([`load ${doc}`]);
    expect(other.events).toEqual([`load ${home}`]);
  });

  it('takes a tab back to its document when Onshape is heard answering after the tab left the sign-in page', async () => {
    const { onshape, signer } = setUp({}, null);
    const other = fakeOnshape();
    signer.attach(2, other.tab);
    await signer.navigated(1, doc);
    await signer.navigated(1, signin);
    await signer.navigated(2, signin);
    signer.typed(1, login);
    await signer.navigated(1, home);
    signer.requested('POST', session, 200, 1);
    expect(onshape.events).toEqual([`load ${doc}`]);
    expect(other.events).toEqual([`load ${home}`]);
  });

  it('sends a tab that came back to the sign-in page from a link to its document when another tab signs in', async () => {
    const { onshape, signer } = setUp({}, null);
    const other = fakeOnshape();
    signer.attach(2, other.tab);
    await signer.navigated(1, doc);
    await signer.navigated(1, signin);
    await signer.navigated(1, forgot);
    await signer.navigated(1, signin);
    await signer.navigated(2, signin);
    signer.typed(2, login);
    signer.requested('POST', session, 200, 2);
    await signer.navigated(2, home);
    expect(onshape.events).toEqual([`load ${doc}`]);
  });

  it('takes a tab to the document it was last on, not one it was on before it left the sign-in page by a link', async () => {
    const { onshape, signer } = setUp({}, null);
    const doc2 = 'https://cad.onshape.com/documents/4/w/5/e/6';
    await signer.navigated(1, doc);
    await signer.navigated(1, signin);
    await signer.navigated(1, forgot);
    // Still signed out, the person opens another document, and Onshape shows the sign-in page.
    await signer.navigated(1, doc2);
    await signer.navigated(1, signin);
    signer.typed(1, login);
    signer.requested('POST', session, 200, 1);
    await signer.navigated(1, home);
    expect(onshape.events).toEqual([`load ${doc2}`]);
  });

  it('sends the other tabs back when a tab with no document of its own is heard signing in after it moved on', async () => {
    const { signer } = setUp({}, null);
    const other = fakeOnshape();
    signer.attach(2, other.tab);
    await signer.navigated(2, doc);
    await signer.navigated(2, signin);
    await signer.navigated(1, signin);
    signer.typed(1, login);
    await signer.navigated(1, home);
    signer.requested('POST', session, 200, 1);
    expect(other.events).toEqual([`load ${doc}`]);
  });

  it('takes a tab that once left the sign-in page by a link back to its document the next time the session ends', async () => {
    const { onshape, signer } = setUp({}, null);
    const other = fakeOnshape();
    signer.attach(2, other.tab);
    await signer.navigated(1, doc);
    await signer.navigated(1, signin);
    await signer.navigated(1, forgot);
    // The person signs in in another tab, and goes back to work in this one.
    await signer.navigated(2, signin);
    signer.typed(2, login);
    signer.requested('POST', session, 200, 2);
    await signer.navigated(2, home);
    await signer.navigated(1, doc);
    signer.signedOut();
    await signer.navigated(1, signin);
    signer.typed(1, login);
    signer.requested('POST', session, 200, 1);
    await signer.navigated(1, home);
    expect(onshape.events).toEqual([`load ${doc}`]);
  });

  it('leaves a tab that signed in before where the person went when they follow a link off the sign-in page', async () => {
    const { onshape, signer } = setUp({}, null);
    await signer.navigated(1, doc);
    await signer.navigated(1, signin);
    signer.typed(1, login);
    signer.requested('POST', session, 200, 1);
    await signer.navigated(1, home);
    await signer.navigated(1, doc);
    signer.signedOut();
    onshape.events.length = 0;
    // The answer to the earlier sign-in does not count for this visit to the sign-in page.
    await signer.navigated(1, signin);
    await signer.navigated(1, forgot);
    expect(onshape.events).toEqual([]);
  });

  it('takes a tab that went to Forgot password while another tab signed in to its document when it signs in itself', async () => {
    const { onshape, signer } = setUp({}, null);
    const other = fakeOnshape();
    signer.attach(2, other.tab);
    await signer.navigated(1, doc);
    await signer.navigated(1, signin);
    await signer.navigated(1, forgot);
    await signer.navigated(2, signin);
    signer.typed(2, login);
    signer.requested('POST', session, 200, 2);
    await signer.navigated(2, home);
    // Back on the sign-in page, the person signs this tab in by hand.
    signer.signedOut();
    await signer.navigated(1, signin);
    signer.typed(1, login);
    signer.requested('POST', session, 200, 1);
    await signer.navigated(1, home);
    expect(onshape.events).toEqual([`load ${doc}`]);
  });

  it('takes a tab sent back after another tab signed in to its document again next time', async () => {
    const { signer } = setUp({}, null);
    const other = fakeOnshape();
    signer.attach(2, other.tab);
    await signer.navigated(2, doc);
    await signer.navigated(2, signin);
    await signer.navigated(1, signin);
    signer.typed(1, login);
    signer.requested('POST', session, 200, 1);
    await signer.navigated(1, home);
    await signer.navigated(2, doc);
    // Signed out this time, so the person signs in by hand again.
    signer.signedOut();
    await signer.navigated(2, signin);
    signer.typed(2, login);
    signer.requested('POST', session, 200, 2);
    await signer.navigated(2, home);
    expect(other.events).toEqual([`load ${doc}`, `load ${doc}`]);
  });

  it('takes a tab back to its document when the person signs in by hand', async () => {
    const { onshape, signer } = setUp({}, null);
    await signer.navigated(1, doc);
    await signer.navigated(1, signin);
    signer.typed(1, login);
    signer.requested('POST', session, 200, 1);
    await signer.navigated(1, home);
    expect(onshape.events).toEqual([`load ${doc}`]);
  });

  it('signs in once for every tab on the sign-in page, and sends the others back where they were', async () => {
    const { onshape, signer } = setUp();
    const other = fakeOnshape();
    signer.attach(2, other.tab);
    other.leave((url) => signer.navigated(2, url));
    other.answer((status) => signer.requested('POST', session, status, 2));
    signer.navigated(2, doc);
    void signer.navigated(2, signin);
    await signer.navigated(1, signin);
    // Tab 2 started the sign-in; tab 1 waited and was sent home once it worked.
    expect(other.values).toEqual(login);
    expect(onshape.events).toEqual([`load ${home}`]);
  });
});
