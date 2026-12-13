import { describe, expect, it } from 'vitest';
import { documentIdOf, isOnshapeDocument } from './onshape-address.ts';

const id = '0123456789abcdef01234567';

describe('an Onshape document address', () => {
  it('is a document on Onshape or an enterprise subdomain, and nothing else', () => {
    expect(isOnshapeDocument(`https://cad.onshape.com/documents/${id}/w/${id}/e/${id}`)).toBe(true);
    expect(isOnshapeDocument(`https://acme.onshape.com/documents/${id}`)).toBe(true);
    expect(isOnshapeDocument('https://cad.onshape.com/documents')).toBe(false);
    expect(isOnshapeDocument('https://cad.onshape.com/signin')).toBe(false);
    expect(isOnshapeDocument(`http://cad.onshape.com/documents/${id}`)).toBe(false);
    expect(isOnshapeDocument(`https://onshape.com.example.org/documents/${id}`)).toBe(false);
    expect(isOnshapeDocument(`https://cad.onshape.com/documents/${id}0`)).toBe(false);
  });

  it("names the document's id, or null where the address is not a document", () => {
    expect(documentIdOf(`https://cad.onshape.com/documents/${id}/w/aaaaaaaaaaaaaaaaaaaaaaaa/e/bbbbbbbbbbbbbbbbbbbbbbbb`)).toBe(id);
    expect(documentIdOf(`https://example.org/documents/${id}`)).toBeNull();
  });
});
