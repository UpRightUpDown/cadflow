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

const press = (code: string, key: string, held: Partial<Record<'ctrl' | 'alt' | 'shift' | 'meta', boolean>> = {}) => ({ code, key, ctrl: false, alt: false, shift: false, meta: false, ...held });
const named = (input: ReturnType<typeof press>, layout?: ReadonlyMap<string, string>) => formatKeys([chordFromInput(input, layout)!], 'win32');
// What each key types with nothing held, as navigator.keyboard.getLayoutMap() gives it.
const azerty = new Map([['KeyQ', 'a'], ['KeyA', 'q'], ['KeyW', 'z'], ['KeyZ', 'w'], ['KeyE', 'e'], ['Semicolon', 'm'], ['KeyM', ','], ['Comma', ';'], ['Slash', '!'], ['Digit1', '&']]);
const cyrillic = new Map([['KeyW', 'ц'], ['KeyZ', 'я'], ['Slash', '.'], ['Period', 'ю']]);

describe('chordFromInput', () => {
  it('names a key by the letter it types, so Ctrl+Z on AZERTY is Ctrl+Z wherever the key sits', () => {
    expect(named(press('KeyW', 'z', { ctrl: true }))).toBe('Ctrl+Z');
    expect(named(press('KeyZ', 'w', { ctrl: true }))).toBe('Ctrl+W');
    expect(named(press('Semicolon', 'm', { ctrl: true }))).toBe('Ctrl+M');
    // QWERTZ swaps Y and Z.
    expect(named(press('KeyY', 'Z', { ctrl: true, shift: true }))).toBe('Ctrl+Shift+Z');
    expect(named(press('KeyZ', 'y'))).toBe('Y');
  });

  it('asks the layout when Shift or Alt changed what the key types', () => {
    // Option on macOS and AltGr on Windows type another character.
    expect(named(press('KeyW', 'Ω', { alt: true }), azerty)).toBe('Alt+Z');
    expect(named(press('KeyE', '€', { ctrl: true, alt: true }), azerty)).toBe('Ctrl+Alt+E');
    expect(named(press('KeyM', '?', { shift: true }), azerty)).toBe('Shift+,');
  });

  it('names a key by where it sits on a US keyboard when it types no letter cadflow names, or the layout is not known', () => {
    expect(named(press('KeyW', 'ц', { ctrl: true }), cyrillic)).toBe('Ctrl+W');
    expect(named(press('KeyZ', 'Я', { ctrl: true, shift: true }), cyrillic)).toBe('Ctrl+Shift+Z');
    expect(named(press('Period', 'ю'), cyrillic)).toBe('.');
    expect(named(press('KeyW', 'Ω', { alt: true }))).toBe('Alt+W');
  });

  it('names punctuation by the mark it types, and by where it sits when cadflow has no name for the mark', () => {
    expect(named(press('KeyM', ',', { ctrl: true }))).toBe('Ctrl+,');
    expect(named(press('Comma', ';'))).toBe(';');
    expect(named(press('Slash', '!'), azerty)).toBe('/');
    expect(named(press('Slash', '?', { shift: true }))).toBe('Shift+/');
  });

  it('names a digit key by where it sits, so Shift does not change it', () => {
    expect(named(press('Digit1', '!', { ctrl: true, shift: true }))).toBe('Ctrl+Shift+1');
    expect(named(press('Digit1', '&'), azerty)).toBe('1');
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
