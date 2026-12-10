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
