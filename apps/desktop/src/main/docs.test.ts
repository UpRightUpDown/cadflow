import { describe, expect, it } from 'vitest';
import { appLink } from './docs';

describe('appLink', () => {
  it('points links to pages the app serves by their path, and the rest to the site', () => {
    expect(appLink('/packages/guides/first-package/#install-it')).toBe('guides/first-package.md#install-it');
    expect(appLink('/packages/reference/view/')).toBe('reference/view.md');
    expect(appLink('/packages/types/standardview/')).toBe('types/standardview.md');
    expect(appLink('/packages/changes/')).toBe('changes.md');
    expect(appLink('/packages/')).toBe('llms.txt');
    expect(appLink('/use/packages/')).toBe('https://uprightupdown.github.io/cadflow/use/packages/');
  });
});
