import { describe, expect, it } from 'vitest';
import { isAccountPage, isOnshapePage, isSignIn, isSignInPage, isSignOut, watchSignInForm, type WatchedPage } from './onshape-sign-in.ts';

type Listener = (event: { key?: string; target: unknown }) => void;

// A sign-in page with the fields Onshape shows, and a way to act on it as a person would.
function fakePage(fields: Record<string, string>) {
  const listeners = new Map<string, Listener>();
  const input = (name: string) => ({ name, value: fields[name] ?? '', closest: () => null });
  const page: WatchedPage = {
    URL: 'https://cad.onshape.com/signin',
    querySelector: (selector) => {
      const name = /input\[name=(\w+)\]/.exec(selector)?.[1];
      return name && name in fields ? input(name) : null;
    },
    addEventListener: (type, listener) => listeners.set(type, listener),
  };
  const fire = (type: string, event: { key?: string; target: unknown }) => listeners.get(type)?.(event);
  return { page, fire, input };
}

describe("Onshape's sign-in page", () => {
  it('tells the sign-in page, its other pages and a sign-out apart', () => {
    expect(isSignInPage('https://cad.onshape.com/signin')).toBe(true);
    expect(isSignInPage('https://cad.onshape.com/signin?x=1')).toBe(true);
    expect(isSignInPage('https://cad.onshape.com/signinfo')).toBe(false);
    expect(isSignInPage('https://evil.example/signin')).toBe(false);
    expect(isOnshapePage('https://cad.onshape.com/documents/1')).toBe(true);
    expect(isOnshapePage('https://cad.onshape.com/signin')).toBe(false);
    expect(isAccountPage('https://cad.onshape.com/signup/forgotpassword?email=a')).toBe(true);
    expect(isAccountPage('https://cad.onshape.com/signup/resetpassword')).toBe(true);
    expect(isAccountPage('https://cad.onshape.com/documents/1')).toBe(false);
    expect(isAccountPage('https://evil.example/signup/forgotpassword')).toBe(false);
    expect(isSignOut('DELETE', 'https://cad.onshape.com/api/v14/users/session')).toBe(true);
    expect(isSignOut('GET', 'https://cad.onshape.com/api/v14/users/session')).toBe(false);
    expect(isSignOut('DELETE', 'https://cad.onshape.com/api/v14/users/sessions/other')).toBe(false);
    expect(isSignIn('POST', 'https://cad.onshape.com/api/v14/users/session')).toBe(true);
    expect(isSignIn('DELETE', 'https://cad.onshape.com/api/v14/users/session')).toBe(false);
    expect(isSignIn('POST', 'https://cad.onshape.com/api/v14/users/logininfo')).toBe(false);
  });

  it('hears the login the person sends with the Sign in button or Enter, and nothing before', () => {
    const sent: unknown[] = [];
    const { page, fire, input } = fakePage({ email: 'a@example.com', password: 'pw' });
    watchSignInForm(page, (login) => sent.push(login));
    fire('keydown', { key: 'a', target: input('password') });
    expect(sent).toEqual([]);
    fire('keydown', { key: 'Enter', target: input('password') });
    fire('click', { target: { closest: () => ({ type: 'submit' }) } });
    expect(sent).toEqual([
      { email: 'a@example.com', password: 'pw' },
      { email: 'a@example.com', password: 'pw' },
    ]);
  });

  it('takes the email from the first step when the password step does not show it', () => {
    const sent: unknown[] = [];
    const { page, fire, input } = fakePage({ password: 'pw' });
    watchSignInForm(page, (login) => sent.push(login));
    fire('input', { target: { name: 'username', value: ' b@example.com ' } });
    fire('keydown', { key: 'Enter', target: input('password') });
    expect(sent).toEqual([{ email: 'b@example.com', password: 'pw' }]);
  });
});
