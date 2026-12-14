import { getNodeValue } from 'jsonc-parser';
import { z } from 'zod';
import type { Problem } from '@cadflow/contracts/operations';
import type { Binding } from '@cadflow/contracts/shell';
import { KeyDispatcher, resolveBindings, type UserBinding } from './bindings.ts';
import type { Commands } from './commands.ts';
import { JsoncFile, type Edit } from './jsonc-file.ts';
import { formatKeys, parseKeys } from './keys.ts';
import { OperationError } from './operations.ts';

/** One of your bindings as keys.list showed it: its place in keys.json and its text-box choice. */
interface Row {
  entry: number;
  inText: boolean;
}

const header = `// Your keys. Each entry binds keys to a command: { "keys": "Ctrl+Shift+T", "command": "tabs.reopen" }.
// "command": "-tabs.reopen" takes away a binding cadflow suggested. The keys screen writes here too.
[
]
`;

const fileEntry = z.object({ keys: z.string(), command: z.string(), inText: z.boolean().optional() });

/**
 * Every binding: what the commands suggest, changed by the person's `keys.json`,
 * and the dispatcher that turns presses into commands.
 */
export class Keymap {
  readonly #commands: Commands;
  readonly #file: JsoncFile;
  readonly #platform: string;
  readonly dispatcher = new KeyDispatcher();
  // Each readable entry, with its place in the file's list, which counts the entries it skipped.
  #entries: (UserBinding & { index: number })[] = [];
  #fileLength = 0;
  #listeners = new Set<() => void>();
  bindings: Binding[] = [];
  problems: Problem[] = [];

  constructor(commands: Commands, path: string, platform: string) {
    this.#commands = commands;
    this.#file = new JsoncFile(path, header);
    this.#platform = platform;
  }

  /** Reads keys.json again, as after a hand edit. */
  load(text = this.#file.readText()): void {
    const { root, problems, lineOf } = this.#file.parse(text);
    this.#entries = [];
    this.#fileLength = root?.type === 'array' ? (root.children?.length ?? 0) : 0;
    if (root !== undefined && root.type !== 'array') {
      problems.push({ file: this.#file.name, line: 1, message: "The file must hold one list, in [ ]. cadflow's suggested keys are in use." });
    }
    for (const [index, node] of (root?.type === 'array' ? (root.children ?? []) : []).entries()) {
      const parsed = fileEntry.safeParse(getNodeValue(node));
      if (parsed.success) this.#entries.push({ ...parsed.data, line: lineOf(node.offset), index });
      else {
        problems.push({
          file: this.#file.name,
          line: lineOf(node.offset),
          message: 'Each entry needs "keys" and "command", such as { "keys": "Ctrl+T", "command": "tabs.new" }.',
        });
      }
    }
    this.#fileProblems = problems;
    this.refresh();
  }

  #fileProblems: Problem[] = [];

  #off: ReadonlyMap<string, readonly string[]> = new Map();

  /**
   * Works the bindings out again, as when a command is added. `off`: the commands of packages that
   * are off, with the keys each suggests, kept until given again.
   */
  refresh(off = this.#off): void {
    this.#off = off;
    const { bindings, problems } = resolveBindings(this.#commands.suggested(), this.#entries, this.#platform, (id) => this.#commands.has(id), off);
    this.bindings = bindings;
    this.dispatcher.set(bindings);
    this.problems = [...this.#fileProblems, ...problems.map((p) => ({ file: this.#file.name, ...p }))].toSorted(
      (a, b) => (a.line ?? 0) - (b.line ?? 0),
    );
    for (const listener of this.#listeners) listener();
  }

  add(keys: string, command: string, inText?: boolean): void {
    const chords = parseKeys(keys, this.#platform);
    if (!chords) throw new OperationError('invalid-keys', `"${keys}" is not a key cadflow knows.`);
    if (!this.#commands.has(command)) throw new OperationError('command-not-found', `There is no command named ${command}.`);
    const value = { keys: formatKeys(chords, this.#platform), command, ...(inText ? { inText } : {}) };
    this.#save(() => ({ path: [this.#fileLength], value, insertAt: this.#fileLength }));
  }

  /** `source` picks the row when your binding and cadflow's have the same keys; without it, yours. */
  remove(keys: string, command: string, source?: 'you' | 'cadflow', row?: Row): void {
    const chords = parseKeys(keys, this.#platform);
    const text = chords ? formatKeys(chords, this.#platform) : keys;
    const same = (b: { keys: string }) => formatKeys(parseKeys(b.keys, this.#platform) ?? [], this.#platform) === text;
    this.#save(() => {
      const own = source === 'cadflow' ? undefined : this.#own(command, same, row);
      if (own) return { path: [own.index], value: undefined };
      if (source !== 'you' && this.bindings.some((b) => b.source === 'cadflow' && b.command === command && same(b))) {
        return { path: [this.#fileLength], value: { keys: text, command: `-${command}` }, insertAt: this.#fileLength };
      }
      throw new OperationError('binding-not-found', `No binding has the keys ${text} and the command ${command}.`);
    });
  }

  /**
   * Gives a binding new keys in one save, so a failed save leaves the old binding in place. `source`
   * says which row: your own binding has only its keys rewritten, keeping its comments and whether
   * it runs in text boxes; a suggested one is taken away and yours added.
   */
  change(command: string, from: string, to: string, source: 'you' | 'cadflow', row?: Row): void {
    const chords = parseKeys(to, this.#platform);
    if (!chords) throw new OperationError('invalid-keys', `"${to}" is not a key cadflow knows.`);
    const keys = formatKeys(chords, this.#platform);
    const old = parseKeys(from, this.#platform);
    const text = old ? formatKeys(old, this.#platform) : from;
    const same = (b: { keys: string }) => formatKeys(parseKeys(b.keys, this.#platform) ?? [], this.#platform) === text;
    this.#save(() => {
      const own = source === 'you' ? this.#own(command, same, row) : undefined;
      if (own) return { path: [own.index, 'keys'], value: keys };
      if (source === 'cadflow' && this.bindings.some((b) => b.source === 'cadflow' && b.command === command && same(b))) {
        return [
          { path: [this.#fileLength], value: { keys: text, command: `-${command}` }, insertAt: this.#fileLength },
          { path: [this.#fileLength + 1], value: { keys, command }, insertAt: this.#fileLength + 1 },
        ];
      }
      throw new OperationError('binding-not-found', `No binding has the keys ${text} and the command ${command}.`);
    });
  }

  // One of your bindings: the one at `entry` in keys.json when given, and only if it still is that
  // binding, with the same command, keys and text-box choice, so a change made to the file
  // meanwhile is never applied to another entry.
  #own(command: string, same: (b: { keys: string }) => boolean, row: Row | undefined) {
    const matches = (e: UserBinding & { index: number }) => e.command === command && same(e);
    if (!row) return this.#entries.find(matches);
    const at = this.#entries.find((e) => e.index === row.entry);
    if (at && matches(at) && (at.inText ?? false) === row.inText) return at;
    throw new OperationError('binding-not-found', 'keys.json has changed since that binding was listed. Look again.');
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  // `edit` works out where the change goes from the bindings as they are in the file's text now,
  // which the file reads before each try, so a hand edit made meanwhile neither moves nor loses it.
  #save(edit: () => Edit | Edit[]): void {
    let text: string;
    try {
      text = this.#file.update((current) => {
        this.load(current);
        return edit();
      });
    } catch (error) {
      if (error instanceof OperationError) throw error;
      throw new OperationError('not-saved', error instanceof Error ? error.message : String(error));
    }
    this.load(text);
  }
}
