/** One press: a key and the modifiers held with it. */
export interface Chord {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  key: string;
}

/** A key event as Electron's `before-input-event` and the DOM both describe it. */
export interface KeyInput {
  code: string;
  key: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

// A binding is at most this many presses long.
const longestSequence = 3;

// The names of keys by where they sit on a US keyboard (KeyboardEvent.code). The punctuation among
// them is also every mark cadflow names when a key types it.
const codeNames: Record<string, string> = {
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
};
const namedKeys = [
  'Space',
  'Enter',
  'Escape',
  'Tab',
  'Backspace',
  'Delete',
  'Insert',
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Left',
  'Right',
  'Up',
  'Down',
  ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`),
];
const aliases: Record<string, string> = {
  esc: 'Escape',
  return: 'Enter',
  del: 'Delete',
  arrowleft: 'Left',
  arrowright: 'Right',
  arrowup: 'Up',
  arrowdown: 'Down',
};
const byLowerName = new Map(namedKeys.map((name) => [name.toLowerCase(), name]));
const modifierCodes = /^(Shift|Control|Alt|Meta|OS)(Left|Right)?$|^(CapsLock|NumLock|ScrollLock|Fn|FnLock|Hyper|Super)$/;

function keyName(text: string): string | null {
  if (/^[a-z0-9]$/i.test(text)) return text.toUpperCase();
  if (Object.values(codeNames).includes(text)) return text;
  const lower = text.toLowerCase();
  return aliases[lower] ?? byLowerName.get(lower) ?? null;
}

function chordOf(text: string, platform: string): Chord | null {
  const parts = text.split('+');
  const name = parts.pop();
  if (name === undefined || name === '') return null;
  const chord: Chord = { ctrl: false, alt: false, shift: false, meta: false, key: '' };
  for (const part of parts) {
    switch (part.toLowerCase()) {
      case 'ctrl':
      case 'control':
        chord.ctrl = true;
        break;
      case 'alt':
      case 'option':
        chord.alt = true;
        break;
      case 'shift':
        chord.shift = true;
        break;
      case 'cmd':
      case 'command':
      case 'meta':
      case 'win':
      case 'super':
        chord.meta = true;
        break;
      case 'mod':
        if (platform === 'darwin') chord.meta = true;
        else chord.ctrl = true;
        break;
      default:
        return null;
    }
  }
  const key = keyName(name);
  if (key === null) return null;
  chord.key = key;
  return chord;
}

/** Reads keys such as `Ctrl+Shift+T` or the sequence `Ctrl+K Ctrl+S`, or answers null. */
export function parseKeys(text: string, platform: string): Chord[] | null {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > longestSequence) return null;
  const chords = words.map((word) => chordOf(word, platform));
  return chords.every((chord) => chord !== null) ? chords : null;
}

/** The one way cadflow writes a chord, on screen and in keys.json. */
function formatChord(chord: Chord, platform: string): string {
  const parts: string[] = [];
  if (chord.ctrl) parts.push('Ctrl');
  if (chord.alt) parts.push(platform === 'darwin' ? 'Option' : 'Alt');
  if (chord.shift) parts.push('Shift');
  if (chord.meta) parts.push(platform === 'darwin' ? 'Cmd' : 'Meta');
  parts.push(chord.key);
  return parts.join('+');
}

export function formatKeys(chords: readonly Chord[], platform: string): string {
  return chords.map((chord) => formatChord(chord, platform)).join(' ');
}

/** What each key types with nothing held, by its `code`, as `navigator.keyboard.getLayoutMap()` gives it. */
export type KeyboardLayout = Readonly<Record<string, string>>;

// The letter or punctuation mark a key types in the person's layout, if cadflow names it. The
// press says, unless Shift or Alt (Option on macOS, AltGr on Windows) changed the character; then
// the layout does.
function typedName(input: KeyInput, layout: KeyboardLayout | undefined): string | null {
  const plain = input.key.length === 1 && !input.alt && (!input.shift || /^[a-z]$/i.test(input.key));
  const typed = plain ? input.key : (layout?.[input.code] ?? '');
  if (/^[a-z]$/i.test(typed)) return typed.toUpperCase();
  return Object.values(codeNames).includes(typed) ? typed : null;
}

/**
 * The chord a key event makes, or null for a modifier pressed alone. A key that types a letter or
 * punctuation mark is named by it, as browsers do; digits, and keys that type something cadflow
 * has no name for (a Cyrillic letter, say), are named by where they sit on a US keyboard.
 */
export function chordFromInput(input: KeyInput, layout?: KeyboardLayout): Chord | null {
  if (modifierCodes.test(input.code) || ['Shift', 'Control', 'Alt', 'Meta'].includes(input.key)) return null;
  let key: string | null;
  if (/^Digit[0-9]$/.test(input.code)) key = input.code.slice(5);
  else
    key =
      typedName(input, layout) ??
      codeNames[input.code] ??
      (/^Key[A-Z]$/.test(input.code) ? input.code.slice(3) : null) ??
      keyName(input.code) ??
      keyName(input.key);
  if (key === null) return null;
  return { ctrl: input.ctrl, alt: input.alt, shift: input.shift, meta: input.meta, key };
}

/** Whether a chord would type a character into a text box. */
export function typesText(chord: Chord): boolean {
  if (chord.ctrl || chord.alt || chord.meta) return false;
  return chord.key === 'Space' || chord.key.length === 1;
}

/** Whether the focus is where a key is the element's own: a text box, or a box a package opened, which keeps more of them. */
export type InText = boolean | 'box';

/** Whether a key pressed with the focus there stays there: in a text box one that types, in a box any but a function key, unless Ctrl, Alt or Cmd is held. */
export function staysIn(inText: InText, chord: Chord): boolean {
  if (inText !== 'box') return inText && typesText(chord);
  return !(chord.ctrl || chord.alt || chord.meta || /^F\d+$/.test(chord.key));
}

export function sameChord(a: Chord, b: Chord): boolean {
  return a.key === b.key && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift && a.meta === b.meta;
}
