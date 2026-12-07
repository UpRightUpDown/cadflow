import { describe, expect, it } from 'vitest';
import { chordFromInput, formatKeys, parseKeys, typesText } from './keys.ts';

describe('parseKeys', () => {
  it('reads a key with modifiers in any order and case, and writes it one way', () => {
    expect(formatKeys(parseKeys('shift+ctrl+t', 'win32')!, 'win32')).toBe('Ctrl+Shift+T');
    expect(formatKeys(parseKeys('Alt+ArrowLeft', 'linux')!, 'linux')).toBe('Alt+Left');
  });

  it('turns Mod into Cmd on macOS and Ctrl elsewhere', () => {
    expect(formatKeys(parseKeys('Mod+L', 'darwin')!, 'darwin')).toBe('Cmd+L');
    expect(formatKeys(parseKeys('Mod+L', 'win32')!, 'win32')).toBe('Ctrl+L');
  });

  it('reads a sequence of keys', () => {
    expect(formatKeys(parseKeys('ctrl+k  ctrl+s', 'win32')!, 'win32')).toBe('Ctrl+K Ctrl+S');
    expect(formatKeys(parseKeys('g g', 'win32')!, 'win32')).toBe('G G');
  });

  it('refuses what is not a key', () => {
    for (const text of ['', 'Ctrl+', 'Ctrl+Shift', 'Hyper+T', 'Ctrl+Nope', 'A B C D']) {
      expect(parseKeys(text, 'win32')).toBeNull();
    }
  });
});

describe('chordFromInput', () => {
  it('names a key by where it sits, so Shift does not change it', () => {
    const chord = chordFromInput({ code: 'Digit1', key: '!', ctrl: true, shift: true, alt: false, meta: false });
    expect(formatKeys([chord!], 'win32')).toBe('Ctrl+Shift+1');
  });

  it('matches what parseKeys reads', () => {
    const chord = chordFromInput({ code: 'F5', key: 'F5', ctrl: false, shift: false, alt: false, meta: false });
    expect(chord).toEqual(parseKeys('F5', 'win32')![0]);
  });

  it('ignores a modifier pressed alone', () => {
    expect(chordFromInput({ code: 'ShiftLeft', key: 'Shift', ctrl: false, shift: true, alt: false, meta: false })).toBeNull();
  });
});

describe('typesText', () => {
  it('is true for letters, digits and space with at most Shift', () => {
    expect(typesText(parseKeys('G', 'win32')![0]!)).toBe(true);
    expect(typesText(parseKeys('Shift+1', 'win32')![0]!)).toBe(true);
    expect(typesText(parseKeys('Space', 'win32')![0]!)).toBe(true);
  });

  it('is false with Ctrl, Alt or Cmd, and for keys such as F5 and Escape', () => {
    for (const text of ['Ctrl+G', 'Alt+G', 'Cmd+G', 'F5', 'Escape', 'Left']) {
      expect(typesText(parseKeys(text, 'darwin')![0]!)).toBe(false);
    }
  });
});
