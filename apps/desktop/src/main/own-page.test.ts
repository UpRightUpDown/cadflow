import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { isOwnPage, shellFile, shellPageUrl } from './own-page.ts';

const built = shellPageUrl(undefined);

describe('isOwnPage', () => {
  it("accepts cadflow's own page, with or without its role after #", () => {
    expect(isOwnPage(built, built)).toBe(true);
    expect(isOwnPage(`${built}#overlay`, built)).toBe(true);
    expect(isOwnPage('http://localhost:5173/#overlay', 'http://localhost:5173')).toBe(true);
  });

  it('refuses a web page, another page of the scheme, another dev server and an address with no origin', () => {
    expect(isOwnPage('https://attacker.example/x', built)).toBe(false);
    expect(isOwnPage('cadflow-shell://app/other.html', built)).toBe(false);
    expect(isOwnPage('http://localhost:6000/', 'http://localhost:5173')).toBe(false);
    expect(isOwnPage('data:text/html,<p>hi', built)).toBe(false);
    expect(isOwnPage('not a url', built)).toBe(false);
  });
});

describe('shellFile', () => {
  const root = mkdtempSync(join(tmpdir(), 'cadflow-shell-'));
  mkdirSync(join(root, 'assets'));
  for (const file of ['index.html', join('assets', 'index-1.js'), join('assets', 'a b.woff2')]) writeFileSync(join(root, file), '');
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("names a file in the built shell's folder", () => {
    expect(shellFile(root, built)).toBe(join(root, 'index.html'));
    expect(shellFile(root, 'cadflow-shell://app/assets/index-1.js')).toBe(join(root, 'assets', 'index-1.js'));
    expect(shellFile(root, 'cadflow-shell://app/assets/a%20b.woff2?v=1#x')).toBe(join(root, 'assets', 'a b.woff2'));
  });

  it('refuses another scheme or host, the folder itself, and a path that climbs out', () => {
    expect(shellFile(root, 'cadflow-package://acme.views/index.html')).toBeNull();
    expect(shellFile(root, 'cadflow-shell://other/index.html')).toBeNull();
    expect(shellFile(root, 'cadflow-shell://app/')).toBeNull();
    expect(shellFile(root, 'cadflow-shell://app/assets/..%2F..%2Fmain%2Findex.js')).toBeNull();
    expect(shellFile(root, 'cadflow-shell://app/%E0%A4%A')).toBeNull();
  });

  it('refuses a folder inside it, a file that is not there, a file named with a slash after it and a null byte', () => {
    expect(shellFile(root, 'cadflow-shell://app/assets/')).toBeNull();
    expect(shellFile(root, 'cadflow-shell://app/assets')).toBeNull();
    expect(shellFile(root, 'cadflow-shell://app/missing.js')).toBeNull();
    expect(shellFile(root, 'cadflow-shell://app/index.html/')).toBeNull();
    expect(shellFile(root, 'cadflow-shell://app/index.html%5C')).toBeNull();
    expect(shellFile(root, 'cadflow-shell://app/a%00b')).toBeNull();
  });
});
