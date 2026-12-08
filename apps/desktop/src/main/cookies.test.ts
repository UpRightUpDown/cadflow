import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Cookie, CookiesSetDetails, Session } from 'electron';
import { describe, expect, it } from 'vitest';
import { cookiesToEncrypt, encryptStoredCookies, keepDetails } from './cookies.ts';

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

// A profile whose cookie store holds these rows, as Chromium keeps them; a non-empty site key marks a partitioned cookie.
function profileWith(rows: { host: string; name: string; path: string; site?: string }[]): string {
  const profile = mkdtempSync(join(tmpdir(), 'cadflow-profile-'));
  mkdirSync(join(profile, 'Network'));
  const db = new DatabaseSync(join(profile, 'Network', 'Cookies'));
  db.exec("CREATE TABLE cookies (host_key TEXT, top_frame_site_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT)");
  const insert = db.prepare("INSERT INTO cookies VALUES (?, ?, ?, 'v', x'', ?)");
  for (const row of rows) insert.run(row.host, row.site ?? '', row.name, row.path);
  db.close();
  return profile;
}

describe('encryptStoredCookies', () => {
  const session: Cookie = { name: 'on-session-id', value: 'token-value', domain: 'cad.onshape.com', hostOnly: true, path: '/', secure: true, httpOnly: true, session: false, expirationDate: 1_800_000_000.5, sameSite: 'no_restriction' };
  const shared: Cookie = { name: 'pref', value: 'p', domain: '.onshape.com', hostOnly: false, path: '/app', secure: false, httpOnly: false, session: false, expirationDate: 1_900_000_000, sameSite: 'unspecified' };
  const run = async (profile: string, s: ReturnType<typeof store>, warn: (message: string) => void = () => {}) => {
    const plan = cookiesToEncrypt(profile, true, warn);
    if (plan) await encryptStoredCookies(s.session, profile, plan, warn);
    return plan;
  };

  it('sets every stored cookie again as it is, its end date, flags, path and host-only kept, so it is written encrypted', async () => {
    const profile = profileWith([]);
    const s = store([session, shared]);
    await run(profile, s);
    expect(s.set).toEqual([
      { url: 'https://cad.onshape.com/', name: 'on-session-id', value: 'token-value', path: '/', secure: true, httpOnly: true, expirationDate: 1_800_000_000.5, sameSite: 'no_restriction' },
      { url: 'http://onshape.com/app', name: 'pref', value: 'p', domain: '.onshape.com', path: '/app', secure: false, httpOnly: false, expirationDate: 1_900_000_000, sameSite: 'unspecified' },
    ]);
    // On disk before it counts as done.
    expect(s.flushed()).toBe(1);
  });

  it('leaves a partitioned cookie, and any cookie sharing its name, domain and path, as they are', async () => {
    // Electron lists both under one name, without the partition: setting either again could overwrite the sign-in.
    const profile = profileWith([
      { host: 'cad.onshape.com', name: 'on-session-id', path: '/' },
      { host: 'cad.onshape.com', name: 'on-session-id', path: '/', site: 'https://example.com' },
    ]);
    const s = store([session, { ...session, value: 'partitioned-value' }, shared]);
    await run(profile, s);
    expect(s.set.map((d) => d.name)).toEqual(['pref']);
  });

  it('leaves a cookie whose path Electron would write as another path, so it cannot overwrite the cookie there', async () => {
    const profile = profileWith([]);
    const odd = ['/app/../', '/app/./x', '/a|b', '/a%7Cb', '//', '/a b'].map((path) => ({ ...shared, path }));
    const s = store([...odd, shared, { ...shared, path: '/api/v1.2/~me_x-y/' }]);
    await run(profile, s);
    expect(s.set.map((d) => d.path)).toEqual(['/app', '/api/v1.2/~me_x-y/']);
    expect(readdirSync(profile)).toContain('cadflow-cookies-encrypted');
  });

  it('does it once per profile, and records that in the profile', async () => {
    const profile = profileWith([]);
    await run(profile, store([session]));
    expect(readdirSync(profile)).toContain('cadflow-cookies-encrypted');
    expect(cookiesToEncrypt(profile, true, () => {})).toBeNull();
  });

  it('does nothing in a build that does not encrypt cookies, so a later encrypting build still does it', () => {
    const profile = profileWith([]);
    expect(cookiesToEncrypt(profile, false, () => {})).toBeNull();
    expect(readdirSync(profile)).toEqual(['Network']);
  });

  it('names a cookie it cannot set again, goes on with the rest, and tries again at the next start', async () => {
    const profile = profileWith([]);
    const warned: string[] = [];
    const s = store([session, shared], { set: 'on-session-id' });
    await run(profile, s, (message) => warned.push(message));
    expect(s.set.map((d) => d.name)).toEqual(['pref']);
    expect(warned).toEqual([expect.stringContaining('on-session-id for cad.onshape.com')]);
    expect(warned[0]).not.toContain('token-value');
    expect(readdirSync(profile)).toEqual(['Network']);
  });

  it('tries again at the next start when the store cannot be read', async () => {
    const warned: string[] = [];
    const unread = profileWith([]);
    await run(unread, store([], { get: true }), (message) => warned.push(message));
    expect(warned.at(-1)).toContain('next start');
    expect(readdirSync(unread)).toEqual(['Network']);
    // A store Chromium changed the shape of is not guessed at.
    const odd = mkdtempSync(join(tmpdir(), 'cadflow-profile-'));
    mkdirSync(join(odd, 'Network'));
    writeFileSync(join(odd, 'Network', 'Cookies'), 'not a database');
    expect(cookiesToEncrypt(odd, true, (message) => warned.push(message))).toBeNull();
    expect(warned.at(-1)).toContain('next start');
  });
});
