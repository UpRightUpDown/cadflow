import type { Binding } from '@cadflow/contracts/shell';
import { formatKeys, parseKeys, sameChord, typesText, type Chord } from './keys.ts';

/** A binding a command suggests. The person's own bindings always win over it (PRD P5). */
export interface SuggestedBinding {
  command: string;
  keys: string;
}

/** One entry of keys.json. A command written as `-id` takes away a suggested binding of those keys. */
export interface UserBinding {
  keys: string;
  command: string;
  inText?: boolean;
  line?: number;
  /** Its place in keys.json's list. */
  index?: number;
}

export interface BindingProblem {
  line?: number;
  message: string;
}

interface Entry extends Omit<Binding, 'runs' | 'clashesWith'> {
  chords: Chord[];
}

const rank = (e: Entry) => (e.source === 'you' ? 1 : 0);

function startsWith(long: Chord[], short: Chord[]): boolean {
  return short.length <= long.length && short.every((chord, i) => sameChord(chord, long[i]!));
}

/**
 * Every binding, from the commands' suggestions and the person's keys.json, with the clashes
 * between them (PRD B12 to B15). Bindings that clash share a place and either the same keys, or
 * one starts the other. Of the same keys, the person's runs over a suggestion and a later one
 * over an earlier; a key that starts a longer sequence waits for it, so the sequence runs.
 */
export function resolveBindings(
  suggested: readonly SuggestedBinding[],
  user: readonly UserBinding[],
  platform: string,
  isCommand: (id: string) => boolean,
): { bindings: Binding[]; problems: BindingProblem[] } {
  const problems: BindingProblem[] = [];
  const entries: Entry[] = [];
  for (const { command, keys } of suggested) {
    const chords = parseKeys(keys, platform);
    if (chords) entries.push({ keys: formatKeys(chords, platform), chords, command, place: 'app', source: 'cadflow', inText: false });
  }
  for (const { keys, command, inText, line, index } of user) {
    const chords = parseKeys(keys, platform);
    if (!chords) {
      problems.push({ line, message: `"${keys}" is not a key cadflow knows.` });
      continue;
    }
    const removes = command.startsWith('-');
    const id = removes ? command.slice(1) : command;
    if (!isCommand(id)) {
      problems.push({ line, message: `There is no command named ${id}.` });
      continue;
    }
    const text = formatKeys(chords, platform);
    if (removes) {
      for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i]!.source === 'cadflow' && entries[i]!.command === id && entries[i]!.keys === text) entries.splice(i, 1);
      }
    } else {
      entries.push({ keys: text, chords, command: id, place: 'app', source: 'you', inText: inText ?? false, ...(index === undefined ? {} : { entry: index }) });
    }
  }

  return {
    problems,
    bindings: entries.map((entry, index) => {
      const clashes = entries.filter(
        (other) => other !== entry && other.place === entry.place && (startsWith(other.chords, entry.chords) || startsWith(entry.chords, other.chords)),
      );
      const beaten = clashes.some((other) => {
        if (other.chords.length !== entry.chords.length) return other.chords.length > entry.chords.length;
        return rank(other) > rank(entry) || (rank(other) === rank(entry) && entries.indexOf(other) > index);
      });
      const { chords: _chords, ...binding } = entry;
      return { ...binding, runs: !beaten, clashesWith: clashes.map((other) => other.command) };
    }),
  };
}

export type Dispatch = { kind: 'run'; command: string } | { kind: 'wait' } | { kind: 'pass' };

// How long the start of a sequence waits for the rest.
const sequencePause = 2000;

/**
 * Turns key presses into commands. A key no binding uses passes through to the page untouched, so
 * Onshape's own keys keep working (PRD B5).
 */
export class KeyDispatcher {
  #bindings: { chords: Chord[]; command: string; inText: boolean }[] = [];
  #pending: Chord[] = [];
  #pendingSince = 0;

  set(bindings: readonly Binding[]): void {
    // A binding's keys are written without Mod, so they read the same on every platform. All are
    // kept, in the order resolveBindings gives, where a later one wins: the winner is picked at each
    // press among those that may run there, so one that applies in text boxes runs in one even
    // when another of the same keys wins elsewhere.
    this.#bindings = bindings.map((b) => ({ chords: parseKeys(b.keys, '') ?? [], command: b.command, inText: b.inText }));
    this.#pending = [];
  }

  /** `inText`: the focus is in a text box, where a key that types text types it (PRD B16). */
  press(chord: Chord, inText: boolean, now = Date.now()): Dispatch {
    // The start of a sequence left this long is forgotten, so a key much later starts afresh.
    if (now - this.#pendingSince > sequencePause) this.#pending = [];
    const sequence = [...this.#pending, chord];
    // In a text box, a binding whose keys so far include one that types text is not a candidate,
    // so the text is typed, even partway through a sequence.
    const candidates = this.#bindings.filter(
      (b) => startsWith(b.chords, sequence) && !(inText && !b.inText && sequence.some(typesText)),
    );
    if (candidates.length === 0) {
      if (this.#pending.length === 0) return { kind: 'pass' };
      // A key that does not continue the sequence gives it up and counts on its own.
      this.#pending = [];
      return this.press(chord, inText, now);
    }
    if (candidates.some((b) => b.chords.length > sequence.length)) {
      this.#pending = sequence;
      this.#pendingSince = now;
      return { kind: 'wait' };
    }
    this.#pending = [];
    return { kind: 'run', command: candidates.at(-1)!.command };
  }
}
