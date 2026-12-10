import { describe, expect, it } from 'vitest';
import { shownAddress } from './address.ts';

describe('shownAddress', () => {
  it('leaves out https:// and the slash of a bare site', () => {
    expect(shownAddress('https://cad.onshape.com/')).toBe('cad.onshape.com');
  });

  it('keeps the path, query and fragment', () => {
    expect(shownAddress('https://cad.onshape.com/documents/abc/w/def?x=1#y')).toBe('cad.onshape.com/documents/abc/w/def?x=1#y');
  });

  it('keeps a slash that ends a longer path', () => {
    expect(shownAddress('https://cad.onshape.com/documents/')).toBe('cad.onshape.com/documents/');
  });

  // An address that isn't https keeps its scheme, so a page that isn't secure never looks like one that is.
  it('shows any other scheme in full', () => {
    expect(shownAddress('http://example.com/')).toBe('http://example.com/');
    expect(shownAddress('about:blank')).toBe('about:blank');
  });
});
