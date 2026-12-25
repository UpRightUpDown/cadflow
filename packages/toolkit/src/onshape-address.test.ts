import { describe, expect, it } from 'vitest';
import { documentIdOf, elementAddress, elementIdOf, inWorkspace, isOnshapeDocument, placeOf, versionIdOf, workspaceIdOf } from './onshape-address.ts';

const id = '0123456789abcdef01234567';
const w = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const e = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const other = 'cccccccccccccccccccccccc';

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
    expect(documentIdOf(`https://cad.onshape.com/documents/${id}/w/${w}/e/${e}`)).toBe(id);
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
    expect(workspaceIdOf(`https://cad.onshape.com/documents/${id}/w/${w}/e/${e}`)).toBe(w);
    expect(workspaceIdOf(`https://cad.onshape.com/documents/${id}/v/${w}/e/${e}`)).toBeNull();
    expect(workspaceIdOf(`https://example.org/documents/${id}/w/${w}`)).toBeNull();
  });

  it("names the saved version's id, or null where the address shows a workspace or is not a document", () => {
    expect(versionIdOf(`https://cad.onshape.com/documents/${id}/v/${w}/e/${e}`)).toBe(w);
    expect(versionIdOf(`https://cad.onshape.com/documents/${id}/w/${w}/e/${e}`)).toBeNull();
    expect(versionIdOf(`https://example.org/documents/${id}/v/${w}`)).toBeNull();
  });

  it("names the tab's id, or null where the address shows no tab or is not a document", () => {
    expect(elementIdOf(`https://acme.onshape.com/documents/${id}/w/${w}/e/${e}`)).toBe(e);
    expect(elementIdOf(`https://cad.onshape.com/documents/${id}/v/${w}/e/${e}?configuration=default`)).toBe(e);
    expect(elementIdOf(`https://cad.onshape.com/documents/${id}/w/${w}`)).toBeNull();
    expect(elementIdOf(`https://example.org/documents/${id}/w/${w}/e/${e}`)).toBeNull();
  });

  it('opens another tab of the same document and workspace, on the same site, with no query of its own', () => {
    expect(elementAddress(`https://acme.onshape.com/documents/${id}/w/${w}/e/${e}`, other)).toBe(`https://acme.onshape.com/documents/${id}/w/${w}/e/${other}`);
    expect(elementAddress(`https://cad.onshape.com/documents/${id}/w/${w}/e/${e}?configuration=Large#top`, other)).toBe(
      `https://cad.onshape.com/documents/${id}/w/${w}/e/${other}`,
    );
    expect(elementAddress(`https://cad.onshape.com/documents/${id}/w/${w}`, other)).toBeNull();
  });

  it('opens the same tab in another workspace, on the same site, with no query of its own', () => {
    expect(inWorkspace(`https://acme.onshape.com/documents/${id}/w/${w}/e/${e}`, other)).toBe(`https://acme.onshape.com/documents/${id}/w/${other}/e/${e}`);
    expect(inWorkspace(`https://cad.onshape.com/documents/${id}/v/${w}/e/${e}`, other)).toBe(`https://cad.onshape.com/documents/${id}/w/${other}/e/${e}`);
    expect(inWorkspace(`https://cad.onshape.com/documents/${id}/w/${w}/e/${e}?configuration=Large`, other)).toBe(
      `https://cad.onshape.com/documents/${id}/w/${other}/e/${e}`,
    );
    expect(inWorkspace(`https://cad.onshape.com/documents/${id}/w/${w}`, other)).toBeNull();
    expect(inWorkspace(`https://example.org/documents/${id}/w/${w}/e/${e}`, other)).toBeNull();
  });
});
