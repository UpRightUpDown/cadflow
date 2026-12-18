import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Comments are dropped so a rule's own explanation can name the properties it avoids.
const theme = readFileSync(new URL('./theme.css', import.meta.url), 'utf8').replaceAll(/\/\*[\s\S]*?\*\//g, '');

describe('theme.css scrollbars', () => {
  // Chromium draws Windows' classic scrollbar, arrow buttons and all, for any element that sets
  // either standard property, and then ignores the ::-webkit-scrollbar rules.
  it('never sets the standard scrollbar properties', () => {
    expect(theme).not.toMatch(/scrollbar-(color|width)\s*:/);
  });

  it('draws a thin thumb with no arrow buttons', () => {
    expect(theme).toMatch(/::-webkit-scrollbar-thumb\s*\{[^}]*var\(--scrollbar\)/);
    expect(theme).toMatch(/::-webkit-scrollbar-button[^{]*\{[^}]*display:\s*none/);
  });
});

const durations = (block: string) =>
  /transition-duration:\s*([^;]+);/
    .exec(block)?.[1]
    ?.split(',')
    .map((d) => d.trim());

describe('theme.css hover-fade', () => {
  const rule = /@utility hover-fade\s*\{([\s\S]*?)\n\}/.exec(theme)?.[1] ?? '';

  // Tailwind v4's active:scale-[0.97] sets the scale property, not transform, so scale is what must transition.
  it('fades colors out over 150 ms and animates the press on scale', () => {
    const button = readFileSync(new URL('components/button.tsx', import.meta.url), 'utf8');
    expect(button).toMatch(/\bhover-fade\b/);
    expect(button).toMatch(/\bactive:scale-/);
    expect(rule).toMatch(/transition-property:\s*background-color,\s*border-color,\s*color,\s*opacity,\s*scale;/);
    expect(durations(rule)).toEqual(['150ms', '150ms', '150ms', '150ms', 'var(--duration-press)']);
  });

  it('shows a hover background and color at once', () => {
    const hover = /&:hover\s*\{([^}]*)\}/.exec(rule)?.[1] ?? '';
    expect(durations(hover)).toEqual(['0s', '0s', '0s', '150ms', 'var(--duration-press)']);
  });
});

describe('theme.css raised', () => {
  // A shadow alone cannot be seen on a dark page, so a raised layer always has its edge too.
  it('gives a raised layer an edge, a surface and the overlay shadow', () => {
    const rule = /@utility raised\s*\{([^}]*)\}/.exec(theme)?.[1] ?? '';
    expect(rule).toMatch(/border:\s*1px solid var\(--border\)/);
    expect(rule).toMatch(/background-color:\s*var\(--surface\)/);
    expect(rule).toMatch(/box-shadow:\s*var\(--shadow-overlay\)/);
  });

  it('gives the overlay shadow no class of its own, so nothing raises a layer without its edge', () => {
    expect(theme).not.toMatch(/--shadow-overlay:/);
  });
});
