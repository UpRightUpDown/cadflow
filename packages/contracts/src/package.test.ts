import { describe, expect, it } from 'vitest';
import { acmeManifest, manifest } from './package.ts';

describe('manifest', () => {
  it('keeps the name and developer on one line, since the generated types put them in comments', () => {
    expect(manifest.safeParse({ ...acmeManifest, name: 'Acme\nViews' }).success).toBe(false);
    expect(manifest.safeParse({ ...acmeManifest, developer: 'Acme\rInc' }).success).toBe(false);
    expect(manifest.safeParse(acmeManifest).success).toBe(true);
  });
});
