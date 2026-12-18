import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { brokenLinks } from './check-site.ts';

let dist: string;
const write = (path: string, html: string) => {
  mkdirSync(dirname(join(dist, path)), { recursive: true });
  writeFileSync(join(dist, path), html);
};

beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), 'cadflow-site-'));
  write('index.html', '<h1 id="top">Home</h1><a href="/cadflow/use/">Use</a><img src="/cadflow/_astro/logo.svg">');
  write('use/index.html', '<h2 id="install-it">Install it</h2><a href="#install-it">here</a><a href="../">up</a>');
  write('_astro/logo.svg', '<svg/>');
});
afterEach(() => rmSync(dist, { recursive: true, force: true }));

describe('brokenLinks', () => {
  it('passes a site whose links and assets all lead somewhere', () => {
    expect(brokenLinks(dist, '/cadflow')).toEqual([]);
  });

  it('finds a link to a page that is not there, and one that leaves out the base', () => {
    write('use/more.html', '<a href="/cadflow/gone/">gone</a> <a href="/use/">no base</a>');
    expect(brokenLinks(dist, '/cadflow')).toEqual(['use/more.html: /cadflow/gone/', 'use/more.html: /use/']);
  });

  it('checks a site served at the root of its domain', () => {
    write('index.html', '<h1 id="top">Home</h1><a href="/use/">Use</a><img src="/_astro/logo.svg"><a href="/gone/">gone</a>');
    expect(brokenLinks(dist, '')).toEqual(['index.html: /gone/']);
  });

  it('finds an anchor that no heading on the page has', () => {
    write('use/more.html', '<a href="/cadflow/use/#install-it">ok</a> <a href="/cadflow/use/#nope">bad</a> <a href="#also-nope">bad</a>');
    expect(brokenLinks(dist, '/cadflow')).toEqual(['use/more.html: /cadflow/use/#nope', 'use/more.html: #also-nope']);
  });

  it("checks a meta tag's address on the site, such as a social card's", () => {
    write(
      'use/more.html',
      '<meta property="og:image" content="https://site.test/cadflow/_astro/logo.svg"><meta property="og:image" content="https://site.test/cadflow/og/.png"><meta name="twitter:card" content="summary">',
    );
    expect(brokenLinks(dist, '/cadflow', 'https://site.test')).toEqual(['use/more.html: https://site.test/cadflow/og/.png']);
  });

  it('leaves links off the site alone', () => {
    write('use/more.html', '<a href="https://onshape.com/#x">a</a> <a href="mailto:a@b.c">b</a> <img src="data:image/png;base64,x">');
    expect(brokenLinks(dist, '/cadflow')).toEqual([]);
  });
});
