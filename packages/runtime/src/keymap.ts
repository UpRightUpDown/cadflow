import { getNodeValue } from 'jsonc-parser';
import { z } from 'zod';
import type { Problem } from '@cadflow/contracts/operations';
import type { JsonObject } from '@cadflow/contracts/page';
import { filledArgs, type ValueType } from '@cadflow/contracts/value-type';
import { presetArgs, type Binding } from '@cadflow/contracts/shell';
import { KeyDispatcher, resolveBindings, type UserBinding } from './bindings.ts';
import type { Commands } from './commands.ts';
import { JsoncFile, type Edit } from './jsonc-file.ts';
import { formatKeys, parseKeys } from './keys.ts';
import { OperationError } from './operations.ts';

const header = `// Your keys. Each entry binds keys to a command: { "keys": "Ctrl+Shift+T", "command": "tabs.reopen" }.
// "command": "-tabs.reopen" takes away a binding cadflow suggested. The keys screen writes here too.
[
]
`;

// A preset names its command in an object, so an older cadflow, which reads only a text command,
// skips the line instead of running the command without its arguments.
const preset = z.object({ id: z.string(), args: presetArgs });
const fileEntry = z.object({ keys: z.string(), command: z.union([z.string(), preset]), inText: z.boolean().optional() });
const presetHelp =
  'A preset is written "command": { "id": "shop.short-edges", "args": { "under": "0.5 mm" } }, with at least one argument and at most 4 KB of them.';

const commandValue = (command: string, args: JsonObject | undefined) => (args ? { id: command, args } : command);

/** What a command of a package that is off takes, from its manifest. */
export interface OffCommand {
  title: string;
  args: ValueType;
  defaults?: Readonly<Record<string, string | number | boolean>>;
}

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
      const value: unknown = getNodeValue(node);
      const parsed = fileEntry.safeParse(value);
      if (parsed.success) {
        const { command, ...rest } = parsed.data;
        this.#entries.push({
          ...rest,
          ...(typeof command === 'string' ? { command } : { command: command.id, args: command.args }),
          line: lineOf(node.offset),
          index,
        });
      } else {
        const command = typeof value === 'object' && value !== null ? (value as { command?: unknown }).command : undefined;
        const isPreset = typeof command === 'object' && command !== null && !preset.safeParse(command).success;
        problems.push({
          file: this.#file.name,
          line: lineOf(node.offset),
          message: isPreset ? presetHelp : 'Each entry needs "keys" and "command", such as { "keys": "Ctrl+T", "command": "tabs.new" }.',
        });
      }
    }
    this.#fileProblems = problems;
    this.refresh();
  }

  #fileProblems: Problem[] = [];

  #off: ReadonlyMap<string, readonly string[]> = new Map();
  #offTypes: ReadonlyMap<string, OffCommand> = new Map();

  /**
   * Works the bindings out again, as when a command is added. `off`: the commands of packages that
   * are off, with the keys each suggests, kept until given again. `offTypes`: what those that
   * declare their arguments take, so a preset for one is checked while its package is off too.
   */
  refresh(off = this.#off, offTypes = this.#offTypes): void {
    this.#off = off;
    this.#offTypes = offTypes;
    const { bindings, problems } = resolveBindings(
      this.#commands.suggested(),
      this.#entries,
      this.#platform,
      (id) => this.#commands.has(id),
      off,
      (id) => this.#commands.fromPackage(id),
    );
    this.bindings = bindings;
    this.dispatcher.set(bindings);
    this.problems = [...this.#fileProblems, ...problems.map((p) => ({ file: this.#file.name, ...p }))].toSorted((a, b) => (a.line ?? 0) - (b.line ?? 0));
    for (const listener of this.#listeners) listener();
  }

  add(keys: string, command: string, inText?: boolean, args?: JsonObject): void {
    const chords = parseKeys(keys, this.#platform);
    if (!chords) throw new OperationError('invalid-keys', `"${keys}" is not a key cadflow knows.`);
    if (!this.#commands.has(command)) throw new OperationError('command-not-found', `There is no command named ${command}.`);
    if (args) this.#canHavePreset(command);
    this.#check(command, args ?? {});
    const value = { keys: formatKeys(chords, this.#platform), command: commandValue(command, args), ...(inText ? { inText } : {}) };
    this.#save(() => ({ path: [this.#fileLength], value, insertAt: this.#fileLength }));
  }

  /**
   * `source` picks the binding when yours and cadflow's have the same keys; without it, yours.
   * `entry` picks which of yours, by its place in keys.json as keys.list gave it.
   */
  remove(keys: string, command: string, source?: 'you' | 'cadflow', entry?: number): void {
    const chords = parseKeys(keys, this.#platform);
    const text = chords ? formatKeys(chords, this.#platform) : keys;
    const same = (b: { keys: string }) => formatKeys(parseKeys(b.keys, this.#platform) ?? [], this.#platform) === text;
    this.#save(() => {
      const own = source === 'cadflow' ? undefined : this.#own(command, same, entry);
      if (own) return { path: [own.index], value: undefined };
      if (source !== 'you' && this.bindings.some((b) => b.source === 'cadflow' && b.command === command && same(b))) {
        return { path: [this.#fileLength], value: { keys: text, command: `-${command}` }, insertAt: this.#fileLength };
      }
      throw new OperationError('binding-not-found', `No binding has the keys ${text} and the command ${command}.`);
    });
  }

  /**
   * Gives a binding new keys, a new preset or both in one save, so a failed save leaves the old
   * binding in place. `source` says which binding: your own has only what is given rewritten,
   * keeping its comments and whether it runs in text boxes; a suggested one is taken away and yours
   * added. `args` null takes a preset away. The arguments the key will run with are checked against
   * the command's types, so a key never holds a run that must fail.
   */
  change(command: string, from: string, to: string | undefined, source: 'you' | 'cadflow', entry?: number, args?: JsonObject | null): void {
    if (to === undefined && args === undefined) throw new OperationError('invalid-args', 'Give new keys, a new preset or both.');
    if (source === 'cadflow' && to === undefined && args === null) throw new OperationError('invalid-args', 'A suggested binding has no preset to take away.');
    const chords = to === undefined ? undefined : parseKeys(to, this.#platform);
    if (chords === null) throw new OperationError('invalid-keys', `"${to}" is not a key cadflow knows.`);
    if (args) this.#canHavePreset(command);
    const old = parseKeys(from, this.#platform);
    const text = old ? formatKeys(old, this.#platform) : from;
    const keys = chords ? formatKeys(chords, this.#platform) : text;
    const same = (b: { keys: string }) => formatKeys(parseKeys(b.keys, this.#platform) ?? [], this.#platform) === text;
    this.#save(() => {
      const own = source === 'you' ? this.#own(command, same, entry) : undefined;
      if (own) {
        this.#check(command, (args === undefined ? own.args : args) ?? {});
        return [
          ...(chords ? [{ path: [own.index, 'keys'], value: keys }] : []),
          ...(args === undefined ? [] : [{ path: [own.index, 'command'], value: commandValue(command, args ?? undefined) }]),
        ];
      }
      if (source === 'cadflow' && this.bindings.some((b) => b.source === 'cadflow' && b.command === command && same(b))) {
        this.#check(command, args ?? {});
        return [
          { path: [this.#fileLength], value: { keys: text, command: `-${command}` }, insertAt: this.#fileLength },
          { path: [this.#fileLength + 1], value: { keys, command: commandValue(command, args ?? undefined) }, insertAt: this.#fileLength + 1 },
        ];
      }
      throw new OperationError('binding-not-found', `No binding has the keys ${text} and the command ${command}.`);
    });
  }

  // One of your bindings: the one at `entry` in keys.json when given, and only while it still has
  // that command and those keys, so a line moved since it was listed is refused. Two lines alike
  // are told apart by place alone: delete the first by hand and the second takes its entry.
  #own(command: string, same: (b: { keys: string }) => boolean, entry: number | undefined) {
    const matches = (e: UserBinding & { index: number }) => e.command === command && same(e);
    if (entry === undefined) return this.#entries.find(matches);
    const at = this.#entries.find((e) => e.index === entry);
    if (at && matches(at)) return at;
    throw new OperationError('binding-not-found', 'keys.json has changed since that binding was listed. Look again.');
  }

  // Against the command's types: as registered while its package is on, from its manifest while off.
  // A running package's command wins over an off one's of the same id, as it does when it runs.
  #check(command: string, args: JsonObject): void {
    const declared = this.#commands.has(command) ? undefined : this.#offTypes.get(command);
    if (!declared) return this.#commands.check(command, args);
    const filled = filledArgs(declared.title, declared.args, declared.defaults, args);
    if ('error' in filled) throw new OperationError(filled.error.code, filled.error.message, { fields: filled.error.fields });
  }

  #canHavePreset(command: string): void {
    // A package that is off keeps its preset lines, so they can still be changed.
    if (this.#off.has(command)) return;
    if (!this.#commands.has(command)) throw new OperationError('command-not-found', `There is no command named ${command}.`);
    if (!this.#commands.fromPackage(command)) {
      throw new OperationError('cannot-take-args', `${command} is one of cadflow's own commands, which cannot have a preset.`);
    }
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
