import { describe, expect, it } from 'vitest';
import { onshapeScreen } from './onshape-screen.ts';

// A document area as Onshape keeps one: its width set inline.
function area(width: number) {
  const style: Record<string, string> = { width: `${width}px` };
  return {
    style,
    getAttribute: (name: string) => (name === 'style' ? `width: ${style.width};` : null),
    getBoundingClientRect: () => ({ left: 0, top: 40, width: Number.parseFloat(style.width ?? '0'), height: 600 }),
  };
}

describe('onshapeScreen.makeRoom', () => {
  it('gives the room back to the area it took it from, when Onshape made a new one meanwhile', () => {
    let current = area(1000);
    const first = current;
    const root = {
      document: { querySelector: (selector: string) => (selector.includes('document-content-container') ? current : null), querySelectorAll: () => [], createElement: () => ({}), body: null, documentElement: {} },
      MutationObserver: class {
        observe() {}
        disconnect() {}
      },
    };
    const screen = onshapeScreen({ fail: [] }, root);
    expect(screen.makeRoom(320)).toBe(true);
    expect(first.style.width).toBe('680px');
    // Onshape replaces the area while the panel is open: the new one is narrowed, the old one restored.
    current = area(1000);
    screen.makeRoom(320);
    expect(current.style.width).toBe('680px');
    expect(first.style.width).toBe('1000px');
    screen.makeRoom(0);
    expect(current.style.width).toBe('1000px');
  });
});
