import { describe, expect, it } from 'vitest';
import { readPackageTabUrl } from './package-tab.ts';

describe('readPackageTabUrl', () => {
  it('reads the package and file of a package tab, and nothing of another address', () => {
    expect(readPackageTabUrl('cadflow-package://acme/tabs/parts%20list.html#top')).toEqual({ id: 'acme', path: 'tabs/parts list.html' });
    expect(readPackageTabUrl('https://acme/tabs/parts.html')).toBeNull();
  });

  it('reads an address whose path cannot be decoded as a package tab with no file, rather than throw', () => {
    expect(readPackageTabUrl('cadflow-package://acme/50%off.html')).toEqual({ id: 'acme', path: '' });
  });
});
