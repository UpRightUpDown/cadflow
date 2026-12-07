import { describe, expect, it } from 'vitest';
import { isShellPage, shellPageUrl } from './own-page.ts';

const built = shellPageUrl(undefined, '/app/out/main');

describe('isShellPage', () => {
  it("accepts cadflow's own page, with or without its role after #", () => {
    expect(isShellPage(built, built)).toBe(true);
    expect(isShellPage(`${built}#overlay`, built)).toBe(true);
    expect(isShellPage('http://localhost:5173/#overlay', 'http://localhost:5173')).toBe(true);
  });

  it('refuses a web page, another file and another dev server', () => {
    expect(isShellPage('https://attacker.example/x', built)).toBe(false);
    expect(isShellPage(shellPageUrl(undefined, '/elsewhere/main'), built)).toBe(false);
    expect(isShellPage('http://localhost:6000/', 'http://localhost:5173')).toBe(false);
    expect(isShellPage('not a url', built)).toBe(false);
  });
});
