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

// A binding is at most this many presses long (PRD B14: "a short sequence").
const longestSequence = 3;

// Keys are named by where they sit (KeyboardEvent.code), so Shift+1 is "Shift+1" and not "!".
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
  'Space', 'Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown',
  'Left', 'Right', 'Up', 'Down',
  ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`),
];
const aliases: Record<string, string> = { esc: 'Escape', return: 'Enter', del: 'Delete', arrowleft: 'Left', arrowright: 'Right', arrowup: 'Up', arrowdown: 'Down' };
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
export function formatChord(chord: Chord, platform: string): string {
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

/** The chord a key event makes, or null for a modifier pressed alone. */
export function chordFromInput(input: KeyInput): Chord | null {
  if (modifierCodes.test(input.code) || ['Shift', 'Control', 'Alt', 'Meta'].includes(input.key)) return null;
  let key: string | null;
  if (/^Key[A-Z]$/.test(input.code)) key = input.code.slice(3);
  else if (/^Digit[0-9]$/.test(input.code)) key = input.code.slice(5);
  else key = codeNames[input.code] ?? keyName(input.code) ?? keyName(input.key);
  if (key === null) return null;
  return { ctrl: input.ctrl, alt: input.alt, shift: input.shift, meta: input.meta, key };
}

/** Whether a chord would type a character into a text box (PRD B16). */
export function typesText(chord: Chord): boolean {
  if (chord.ctrl || chord.alt || chord.meta) return false;
  return chord.key === 'Space' || chord.key.length === 1;
}

export function sameChord(a: Chord, b: Chord): boolean {
  return a.key === b.key && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift && a.meta === b.meta;
}
