import type { JsonObject } from '@cadflow/contracts/page';
import type { Binding } from '@cadflow/contracts/shell';
import { formatKeys, parseKeys, sameChord, staysIn, type Chord, type InText } from './keys.ts';

/** A binding a command suggests. The person's own bindings always win over it. */
export interface SuggestedBinding {
  command: string;
  keys: string;
  package?: string;
}

/** One entry of keys.json. A command written as `-id` takes away a suggested binding of those keys. */
export interface UserBinding {
  keys: string;
  command: string;
  inText?: boolean;
  /** Its preset: the arguments its key runs the command with. */
  args?: JsonObject;
  line?: number;
  /** Its place in keys.json's list. */
  index?: number;
}

interface BindingProblem {
  line?: number;
  message: string;
}

interface Entry extends Omit<Binding, 'runs' | 'runsInText' | 'clashesWith'> {
  chords: Chord[];
}

function startsWith(long: Chord[], short: Chord[]): boolean {
  return short.length <= long.length && short.every((chord, i) => sameChord(chord, long[i]!));
}

/**
 * Every binding, from the commands' suggestions and the person's keys.json, with the clashes
 * between them. Bindings that clash share a place and either the same keys, or
 * one starts the other. The list is in the order that settles them: suggestions first, then the
 * person's, so of the same keys a later one wins; a key that starts a longer sequence waits for
 * it. Whether each one runs, outside and inside text boxes, is worked out by dispatching its keys.
 *
 * `off` holds the commands of packages that are off, with the keys each suggests. A line that takes
 * away one of those suggestions waits for its package without a warning. Only a command
 * `fromPackage` can have a preset: cadflow's own run as their key or the palette gives them, so a
 * saved value never retargets one, such as which package to turn off.
 */
export function resolveBindings(
  suggested: readonly SuggestedBinding[],
  user: readonly UserBinding[],
  platform: string,
  isCommand: (id: string) => boolean,
  off: ReadonlyMap<string, readonly string[]> = new Map(),
  fromPackage: (id: string) => boolean = () => false,
): { bindings: Binding[]; problems: BindingProblem[] } {
  const problems: BindingProblem[] = [];
  const entries: Entry[] = [];
  for (const { command, keys, package: from } of suggested) {
    const chords = parseKeys(keys, platform);
    if (chords) entries.push({ keys: formatKeys(chords, platform), chords, command, source: 'cadflow', inText: false, ...(from ? { package: from } : {}) });
  }
  for (const { keys, command, inText, args, line, index } of user) {
    const chords = parseKeys(keys, platform);
    if (!chords) {
      problems.push({ line, message: `"${keys}" is not a key cadflow knows.` });
      continue;
    }
    const removes = command.startsWith('-');
    const id = removes ? command.slice(1) : command;
    const known = isCommand(id);
    if (removes && args) {
      problems.push({ line, message: 'A line that takes a binding away cannot have a preset.' });
      continue;
    }
    if (!known && !removes) {
      problems.push({
        line,
        message: off.has(id) ? `${id} belongs to a package that is off. Its keys work again when it is on.` : `There is no command named ${id}.`,
      });
      continue;
    }
    if (!known && !off.has(id)) {
      problems.push({ line, message: `There is no command named ${id}.` });
      continue;
    }
    if (args && !fromPackage(id)) {
      problems.push({ line, message: `${id} is one of cadflow's own commands, which cannot have a preset.` });
      continue;
    }
    const text = formatKeys(chords, platform);
    if (removes) {
      const offered = (known ? suggested.filter((s) => s.command === id).map((s) => s.keys) : off.get(id)!).flatMap((offer) => {
        const parsed = parseKeys(offer, platform);
        return parsed ? [formatKeys(parsed, platform)] : [];
      });
      if (!offered.includes(text)) {
        const has = offered.length > 0 ? `is suggested on ${new Intl.ListFormat('en').format(offered)}` : 'has no suggested keys';
        problems.push({ line, message: `${text} takes nothing away: ${id} ${has}.` });
      }
      for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i]!.source === 'cadflow' && entries[i]!.command === id && entries[i]!.keys === text) entries.splice(i, 1);
      }
    } else {
      entries.push({
        keys: text,
        chords,
        command: id,
        source: 'you',
        inText: inText ?? false,
        ...(index === undefined ? {} : { entry: index }),
        ...(args ? { args } : {}),
      });
    }
  }

  // It runs if pressing its keys one by one waits until the last and then picks it.
  const runsWhen = (index: number, inText: boolean) => {
    const { chords } = entries[index]!;
    return chords.every((_, i) => {
      const decision = decide(entries, chords.slice(0, i + 1), inText);
      return i < chords.length - 1 ? decision.kind === 'wait' : decision.kind === 'run' && decision.index === index;
    });
  };
  return {
    problems,
    bindings: entries.map((entry, index) => {
      const clashes = entries.filter((other) => other !== entry && (startsWith(other.chords, entry.chords) || startsWith(entry.chords, other.chords)));
      const { chords: _chords, ...binding } = entry;
      return { ...binding, runs: runsWhen(index, false), runsInText: runsWhen(index, true), clashesWith: clashes.map((other) => other.command) };
    }),
  };
}

type Dispatch = { kind: 'run'; command: string; args?: JsonObject } | { kind: 'wait' } | { kind: 'pass' };

interface Dispatchable {
  chords: Chord[];
  command: string;
  args?: JsonObject;
  inText: boolean;
  source: Binding['source'];
  package?: string;
}

/**
 * What a sequence of presses does: runs the last binding of exactly those keys, waits for a longer
 * one, or matches none. In a text box or a package's box, a binding whose keys so far include one that
 * stays there is left out unless it applies there, so the text is typed, even partway through a sequence.
 */
function decide(
  bindings: readonly Dispatchable[],
  sequence: Chord[],
  inText: InText,
): { kind: 'run'; index: number } | { kind: 'wait'; longer: Dispatchable[] } | { kind: 'none' } {
  let candidates = bindings
    .map((binding, index) => ({ binding, index }))
    .filter(({ binding }) => startsWith(binding.chords, sequence) && (binding.inText || !sequence.some((chord) => staysIn(inText, chord))));
  if (candidates.length === 0) return { kind: 'none' };
  // The person's own bindings always win over suggestions, even where a suggested
  // sequence starts with the person's key.
  const own = candidates.filter(({ binding }) => binding.source === 'you');
  if (own.length > 0) candidates = own;
  const longer = candidates.filter(({ binding }) => binding.chords.length > sequence.length).map(({ binding }) => binding);
  if (longer.length > 0) return { kind: 'wait', longer };
  return { kind: 'run', index: candidates.at(-1)!.index };
}

// How long the start of a sequence waits for the rest.
const sequencePause = 2000;

/**
 * Turns key presses into commands. A key no binding uses passes through to the page untouched, so
 * Onshape's own keys keep working.
 */
export class KeyDispatcher {
  #bindings: Dispatchable[] = [];
  #pending: Chord[] = [];
  #pendingSince = 0;

  set(bindings: readonly Binding[]): void {
    // A binding's keys are written without Mod, so they read the same on every platform. All are
    // kept, in the order resolveBindings gives, where a later one wins: the winner is picked at each
    // press among those that may run there, so one that applies in text boxes runs in one even
    // when another of the same keys wins elsewhere.
    this.#bindings = bindings.map((b) => ({
      chords: parseKeys(b.keys, '') ?? [],
      command: b.command,
      inText: b.inText,
      source: b.source,
      ...(b.args ? { args: b.args } : {}),
      ...(b.package ? { package: b.package } : {}),
    }));
    this.#pending = [];
  }

  /**
   * `inText`: the focus is in a text box, where a key that types text types it, or in a package's box, where Enter and Esc are its own too.
   *
   * `usable` leaves out bindings whose command cannot run now, such as a package's outside its
   * place, so their keys fall back to the next binding or reach the page.
   *
   * `held`: a package holds the keyboard, and only a command it admits runs. Every other key reaches
   * the page, the winner being picked as ever, so the person's own key still beats a suggestion,
   * but a package's suggested key does not count: it must not stand on a key `held` admits.
   */
  press(chord: Chord, inText: InText, now = Date.now(), usable: (command: string) => boolean = () => true, held?: (command: string) => boolean): Dispatch {
    // The start of a sequence left this long is forgotten, so a key much later starts afresh.
    if (now - this.#pendingSince > sequencePause) this.#pending = [];
    const sequence = [...this.#pending, chord];
    const bindings = this.#bindings.filter((b) => usable(b.command) && !(held && b.package && !held(b.command)));
    const decision = decide(bindings, sequence, inText);
    if (decision.kind === 'none') {
      if (this.#pending.length === 0) return { kind: 'pass' };
      // A key that does not continue the sequence gives it up and counts on its own.
      this.#pending = [];
      return this.press(chord, inText, now, usable, held);
    }
    const kept = decision.kind === 'wait' ? decision.longer.some((b) => held?.(b.command) ?? true) : (held?.(bindings[decision.index]!.command) ?? true);
    if (!kept) {
      this.#pending = [];
      return { kind: 'pass' };
    }
    if (decision.kind === 'wait') {
      this.#pending = sequence;
      this.#pendingSince = now;
      return { kind: 'wait' };
    }
    this.#pending = [];
    const { command, args } = bindings[decision.index]!;
    return args ? { kind: 'run', command, args } : { kind: 'run', command };
  }
}
