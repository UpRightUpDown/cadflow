import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Cookie, CookiesSetDetails, Session } from 'electron';
import { describe, expect, it } from 'vitest';
import { encryptStoredCookies, keepDetails } from './cookies.ts';

const now = Date.UTC(2026, 11, 6);
const base: Cookie = { name: 'sid', value: 'v', domain: 'cad.example.com', hostOnly: true, path: '/', secure: true, httpOnly: true, session: true, sameSite: 'lax' };

describe('keepDetails', () => {
  it('gives a session cookie an end date, keeping everything else', () => {
    expect(keepDetails(base, now)).toEqual({
      url: 'https://cad.example.com/',
      name: 'sid',
      value: 'v',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      expirationDate: now / 1000 + 400 * 86_400,
    });
  });

  it('keeps the domain of a cookie set for a whole domain', () => {
    expect(keepDetails({ ...base, domain: '.example.com', hostOnly: false }, now)).toMatchObject({ url: 'https://example.com/', domain: '.example.com' });
  });

  it('leaves a cookie that already has an end date alone', () => {
    expect(keepDetails({ ...base, session: false, expirationDate: now / 1000 + 60 }, now)).toBeNull();
  });
});

// A session's cookie store as encryptStoredCookies uses it: what it holds, and what was set again.
function store(cookies: Cookie[], fail: { get?: boolean; set?: string } = {}) {
  const set: CookiesSetDetails[] = [];
  let flushed = 0;
  const session = {
    cookies: {
      get: async () => {
        if (fail.get) throw new Error('The store is not ready.');
        return cookies;
      },
      set: async (details: CookiesSetDetails) => {
        if (details.name === fail.set) throw new Error('Refused.');
        set.push(details);
      },
      flushStore: async () => void flushed++,
    },
  } as unknown as Session;
  return { session, set, flushed: () => flushed };
}

describe('encryptStoredCookies', () => {
  const session: Cookie = { name: 'on-session-id', value: 'token-value', domain: 'cad.onshape.com', hostOnly: true, path: '/', secure: true, httpOnly: true, session: false, expirationDate: 1_800_000_000.5, sameSite: 'no_restriction' };
  const shared: Cookie = { name: 'pref', value: 'p', domain: '.onshape.com', hostOnly: false, path: '/app', secure: false, httpOnly: false, session: false, expirationDate: 1_900_000_000, sameSite: 'unspecified' };

  it('sets every stored cookie again as it is, its end date, flags, path and host-only kept, so it is written encrypted', async () => {
    const profile = mkdtempSync(join(tmpdir(), 'cadflow-profile-'));
    const s = store([session, shared]);
    await encryptStoredCookies(s.session, profile, true, () => {});
    expect(s.set).toEqual([
      { url: 'https://cad.onshape.com/', name: 'on-session-id', value: 'token-value', path: '/', secure: true, httpOnly: true, expirationDate: 1_800_000_000.5, sameSite: 'no_restriction' },
      { url: 'http://onshape.com/app', name: 'pref', value: 'p', domain: '.onshape.com', path: '/app', secure: false, httpOnly: false, expirationDate: 1_900_000_000, sameSite: 'unspecified' },
    ]);
    // On disk before it counts as done.
    expect(s.flushed()).toBe(1);
  });

  it('does it once per profile, and records that in the profile', async () => {
    const profile = mkdtempSync(join(tmpdir(), 'cadflow-profile-'));
    await encryptStoredCookies(store([session]).session, profile, true, () => {});
    expect(readdirSync(profile)).toHaveLength(1);
    const again = store([session]);
    await encryptStoredCookies(again.session, profile, true, () => {});
    expect(again.set).toEqual([]);
  });

  it('does nothing in a build that does not encrypt cookies, so a later encrypting build still does it', async () => {
    const profile = mkdtempSync(join(tmpdir(), 'cadflow-profile-'));
    const s = store([session]);
    await encryptStoredCookies(s.session, profile, false, () => {});
    expect(s.set).toEqual([]);
    expect(readdirSync(profile)).toEqual([]);
  });

  it('names a cookie it cannot set again and goes on with the rest, and tries again next start when the store cannot be read', async () => {
    const profile = mkdtempSync(join(tmpdir(), 'cadflow-profile-'));
    const warned: string[] = [];
    const s = store([session, shared], { set: 'on-session-id' });
    await encryptStoredCookies(s.session, profile, true, (message) => warned.push(message));
    expect(s.set.map((d) => d.name)).toEqual(['pref']);
    expect(warned).toEqual([expect.stringContaining('on-session-id for cad.onshape.com')]);
    expect(warned[0]).not.toContain('token-value');

    const unread = mkdtempSync(join(tmpdir(), 'cadflow-profile-'));
    await encryptStoredCookies(store([], { get: true }).session, unread, true, (message) => warned.push(message));
    expect(warned.at(-1)).toContain('next start');
    expect(readdirSync(unread)).toEqual([]);
  });
});
