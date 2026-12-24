import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { propertyDefaults, shadowTokens } from './styles.ts';

// The file as written, not as Tailwind builds it.
const tokens = readFileSync(new URL('../../../../packages/ui/src/tokens.css', import.meta.url), 'utf8');

describe('shadowTokens', () => {
  it('gives the host the light tokens, and the dark ones when Onshape is dark', () => {
    const css = shadowTokens(tokens);
    expect(css).toMatch(/^:host\{[^}]*--background: #f7f8fa;[^}]*color-scheme:light\}/);
    expect(css).toMatch(/:host\(\[data-theme="dark"\]\)\{[^}]*--background: #1a1c1f;[^}]*color-scheme:dark\}$/);
  });

  it('fails the build when tokens.css changes shape', () => {
    expect(() => shadowTokens(':root { --a: 1; }')).toThrow(/tokens\.css/);
  });
});

describe('propertyDefaults', () => {
  it("puts each registered property's initial value on every element, under the classes that set it", () => {
    const css = '@property --tw-scale-x{syntax:"*";inherits:false;initial-value:1}@property --tw-ring-color{syntax:"*";inherits:false}';
    expect(propertyDefaults(css)).toBe('@layer properties{:host,*,::before,::after,::backdrop{--tw-scale-x:1}}');
  });
});
