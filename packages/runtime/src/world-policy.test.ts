import { describe, expect, it } from 'vitest';
import { styleRefusal, worldPolicy } from './world-policy.ts';

describe('worldPolicy', () => {
  it('allows only data: and blob: pictures when a package asks for nothing', () => {
    expect(worldPolicy({ network: [], onshape: false })).toBe("default-src 'none'; img-src data: blob:");
  });

  it('lets page code reach the sites it names, over HTTPS and WSS only', () => {
    expect(worldPolicy({ network: ['api.acme.example'], onshape: false })).toBe(
      "default-src 'none'; img-src data: blob: https://api.acme.example; connect-src https://api.acme.example wss://api.acme.example",
    );
  });

  it("reaches Onshape's own site as 'self', and any site for *", () => {
    expect(worldPolicy({ network: [], onshape: true })).toBe("default-src 'none'; img-src data: blob: 'self'; connect-src 'self'");
    expect(worldPolicy({ network: ['*'], onshape: false })).toBe("default-src 'none'; img-src data: blob: https:; connect-src https: wss:");
  });
});

describe('styleRefusal', () => {
  const page = 'https://cad.onshape.com';
  const none = { network: [], onshape: false };
  const refused = (css: string, asks: { network: string[]; onshape: boolean } = none) => styleRefusal(asks, css, page);

  it('refuses every way a style names an address to load', () => {
    for (const css of [
      '.a { background: url(https://example.com/a.png) }',
      '.a { background: URL( "https://example.com/a.png" ) }',
      ".a { background-image: url('https://example.com/a.png') }",
      '.a { background: image-set("https://example.com/a.png" 1x, url(b.png) 2x) }',
      '.a { background: -webkit-image-set("https://example.com/a.png" 1x) }',
      '@font-face { font-family: f; src: src("https://example.com/a.png") }',
      '@import "https://example.com/a.png";',
      '@import url(https://example.com/a.png) screen;',
      '--x: url(https://example.com/a.png)',
    ])
      expect({ css, refused: refused(css) }).toMatchObject({ refused: expect.stringContaining('https://example.com/a.png') });
  });

  it('reads escapes as the browser does', () => {
    expect(refused('.a { background: \\75 rl(https://example.com/a.png) }')).toContain('https://example.com/a.png');
    expect(refused('.a { background: u\\72l(https\\3a //example.com/a.png) }')).toContain('https://example.com/a.png');
    expect(refused('.a { background: url("https://exa\\\nmple.com/a.png") }')).toContain('https://example.com/a.png');
  });

  it('leaves out what loads nothing: comments, strings, local references and pictures in the text', () => {
    expect(refused('/* url(https://example.com/a.png) */ .a { color: red }')).toBeNull();
    expect(refused('.a::before { content: "url(https://example.com/a.png)" } [title="@import"] { color: red }')).toBeNull();
    expect(refused('.a { filter: url(#blur); mask: url("data:image/svg+xml,<svg/>"); background: url(blob:https://cad.onshape.com/1) }')).toBeNull();
    expect(refused('.a { background-image: linear-gradient(red, blue); font-family: "image-set" }')).toBeNull();
    expect(refused('@namespace svg url(http://www.w3.org/2000/svg); svg|a { color: red }')).toBeNull();
  });

  it('lets a style load what its world may load as a picture', () => {
    expect(refused('.a { background: url(https://example.com/a.png) }', { network: ['example.com'], onshape: false })).toBeNull();
    expect(refused('.a { background: url(https://api.example.com/a.png) }', { network: ['example.com'], onshape: false })).toContain('api.example.com');
    expect(refused('.a { background: url(https://elsewhere.example/a.png) }', { network: ['*'], onshape: false })).toBeNull();
    expect(refused('.a { background: url(/api/thumbnail.png) }', { network: [], onshape: true })).toBeNull();
    expect(refused('.a { background: url(https://cad.onshape.com/a.png) }', { network: [], onshape: true })).toBeNull();
  });

  it("says what to ask for: the site, Onshape's own site, or https", () => {
    expect(refused('.a { background: url(https://example.com/a.png) }')).toBe(
      "This style loads https://example.com/a.png, and your manifest's asks.network does not name example.com.",
    );
    expect(refused('.a { background: url(/api/thumbnail.png) }')).toBe(
      "This style loads https://cad.onshape.com/api/thumbnail.png from Onshape's site, and your manifest does not ask for onshape.",
    );
    expect(refused('.a { background: url(http://example.com/a.png) }', { network: ['*'], onshape: false })).toBe(
      'This style loads http://example.com/a.png, and page code loads only over HTTPS.',
    );
    expect(refused('.a { background: url(https://example.com:8443/a.png) }', { network: ['example.com'], onshape: false })).toBe(
      "This style loads https://example.com:8443/a.png, and page code reaches a site only on https's usual port.",
    );
  });
});
