import { describe, expect, it } from 'vitest';
import { documentIdOf, isOnshapeDocument, placeOf, workspaceIdOf } from './onshape-address.ts';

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

  it('places an address by its document, workspace and element, whatever its query or fragment', () => {
    const element = `https://cad.onshape.com/documents/${id}/w/${'a'.repeat(24)}/e/${'b'.repeat(24)}`;
    expect(placeOf(`${element}?configuration=default#view`)).toBe(placeOf(element));
    expect(placeOf(element)).not.toBe(placeOf(element.replace('/e/bbb', '/e/ccc')));
    expect(placeOf(element)).not.toBe(placeOf(element.replace('/w/', '/v/')));
    expect(placeOf(element.replace('cad.', 'acme.'))).not.toBe(placeOf(element));
    expect(placeOf('https://cad.onshape.com/signin')).toBeNull();
  });

  it("names the workspace's id, or null where the address shows a version or is not a document", () => {
    expect(workspaceIdOf(`https://cad.onshape.com/documents/${id}/w/aaaaaaaaaaaaaaaaaaaaaaaa/e/bbbbbbbbbbbbbbbbbbbbbbbb`)).toBe('aaaaaaaaaaaaaaaaaaaaaaaa');
    expect(workspaceIdOf(`https://cad.onshape.com/documents/${id}/v/aaaaaaaaaaaaaaaaaaaaaaaa/e/bbbbbbbbbbbbbbbbbbbbbbbb`)).toBeNull();
    expect(workspaceIdOf(`https://example.org/documents/${id}/w/aaaaaaaaaaaaaaaaaaaaaaaa`)).toBeNull();
  });
});
