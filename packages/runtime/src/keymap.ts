import { getNodeValue } from 'jsonc-parser';
import { z } from 'zod';
import type { Binding, Problem } from '@cadflow/contracts/shell';
import { KeyDispatcher, resolveBindings, type UserBinding } from './bindings.ts';
import type { Commands } from './commands.ts';
import { JsoncFile } from './jsonc-file.ts';
import { formatKeys, parseKeys } from './keys.ts';
import { OperationError } from './operations.ts';

const header = `// Your keys. Each entry binds keys to a command: { "keys": "Ctrl+Shift+T", "command": "tabs.reopen" }.
// "command": "-tabs.reopen" takes away a binding cadflow suggested. The keys screen writes here too.
[
]
`;

const entry = z.object({ keys: z.string(), command: z.string(), inText: z.boolean().optional() });

/**
 * Every binding: what the commands suggest, changed by the person's `keys.json` (PRD B12 to B16),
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
      const parsed = entry.safeParse(getNodeValue(node));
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

  /** Works the bindings out again, as when a command is added. */
  refresh(): void {
    const { bindings, problems } = resolveBindings(this.#commands.suggested(), this.#entries, this.#platform, (id) =>
      this.#commands.has(id),
    );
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
    const from = this.#fresh();
    const value = { keys: formatKeys(chords, this.#platform), command, ...(inText ? { inText } : {}) };
    this.#save([this.#fileLength], value, true, from);
  }

  remove(keys: string, command: string): void {
    const from = this.#fresh();
    const chords = parseKeys(keys, this.#platform);
    const text = chords ? formatKeys(chords, this.#platform) : keys;
    const same = (b: { keys: string }) => formatKeys(parseKeys(b.keys, this.#platform) ?? [], this.#platform) === text;
    const own = this.#entries.find((e) => e.command === command && same(e));
    if (own) return this.#save([own.index], undefined, false, from);
    if (this.bindings.some((b) => b.source === 'cadflow' && b.command === command && same(b))) {
      return this.#save([this.#fileLength], { keys: text, command: `-${command}` }, true, from);
    }
    throw new OperationError('binding-not-found', `No binding has the keys ${text} and the command ${command}.`);
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  // The file as it is now, read once: the place an edit goes is worked out from this text and
  // the edit is made to this same text, so a hand edit the watcher has not passed on yet cannot
  // move the entry in between.
  #fresh(): string | null {
    const text = this.#file.readText();
    this.load(text);
    return text;
  }

  #save(path: number[], value: unknown, insert: boolean, from: string | null): void {
    let text: string;
    try {
      text = this.#file.edit(path, value, { from, ...(insert ? { insertAt: path[0] } : {}) });
    } catch (error) {
      throw new OperationError('not-saved', error instanceof Error ? error.message : String(error));
    }
    this.load(text);
  }
}
