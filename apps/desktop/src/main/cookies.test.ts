import type { Cookie } from 'electron';
import { describe, expect, it } from 'vitest';
import { keepDetails } from './cookies.ts';

const now = Date.UTC(2026, 11, 6);
const base: Cookie = {
  name: 'sid',
  value: 'v',
  domain: 'cad.example.com',
  hostOnly: true,
  path: '/',
  secure: true,
  httpOnly: true,
  session: true,
  sameSite: 'lax',
};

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
