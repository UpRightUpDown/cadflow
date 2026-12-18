import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { starlightPalette } from './palette.ts';

const tokens = readFileSync(new URL('../../../../packages/ui/src/tokens.css', import.meta.url), 'utf8');

// The block a selector opens, up to its closing brace.
const block = (css: string, selector: string) => new RegExp(`${selector.replaceAll(/[[\]'()]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('starlightPalette', () => {
  const css = starlightPalette(tokens);

  it("gives Starlight's dark default the app's dark tokens", () => {
    expect(block(css, ':root')).toMatch(/--sl-color-accent: #5b93f0;/);
    expect(block(css, ':root')).toMatch(/--sl-color-black: #1a1c1f;/);
  });

  it("gives the light theme the app's light tokens", () => {
    const light = block(css, ":root[data-theme='light']");
    expect(light).toMatch(/--sl-color-accent: #2f6fdf;/);
    expect(light).toMatch(/--sl-color-white: #1b1f24;/);
    expect(light).toMatch(/--sl-color-black: #ffffff;/);
  });

  it('sets every color Starlight reads, in both themes', () => {
    for (const selector of [':root', ":root[data-theme='light']"]) {
      const declared = [...block(css, selector).matchAll(/--sl-color-([\w-]+):/g)].map((m) => m[1]);
      expect(declared.toSorted()).toEqual(
        [
          'accent-low',
          'accent',
          'accent-high',
          'text-invert',
          'white',
          'black',
          'gray-1',
          'gray-2',
          'gray-3',
          'gray-4',
          'gray-5',
          'gray-6',
          'gray-7',
          ...['blue', 'purple', 'green', 'orange', 'red'].flatMap((hue) => [`${hue}-low`, hue, `${hue}-high`]),
        ].toSorted(),
      );
    }
  });

  it('fails when the app drops a token the docs use', () => {
    expect(() => starlightPalette(tokens.replace(/--primary:[^;]*;/g, ''))).toThrow(/--primary/);
  });
});
