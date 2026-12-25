import type { CommandEvent, CommandSource, JsonObject } from '@cadflow/contracts/page';
import type { Access } from '@cadflow/contracts/operation';
import type { Binding, CommandInfo, MenuPlace } from '@cadflow/contracts/shell';
import { fieldsText, filledArgs, problemsWith, type FieldProblem, type ValueType } from '@cadflow/contracts/value-type';
import type { SuggestedBinding } from './bindings.ts';
import type { Outcome } from './chain.ts';
import { forTheSameCaller, onBehalfOf } from './on-behalf.ts';
import { failureOf, OperationError } from './operations.ts';

/** A named action. Packages add theirs the same way. */
interface CommandSpec {
  id: string;
  title: string;
  /** The package it came from; none for cadflow's own. */
  package?: string;
  /** Suggested keys, such as `Mod+T`, where Mod is Cmd on macOS and Ctrl elsewhere. */
  keys?: string[];
  /** Whether it can run now, as asked: in the tab named, or else the tab on screen. A command that cannot is hidden from the palette. */
  available?: (asked: Asked) => boolean;
  /** Why it cannot run now, asked only when it cannot. Without it, the reason is not-available. */
  unavailable?: (asked: Asked) => Unavailable | undefined;
  /**
   * What an outside program's run waits for, however long that takes, as a package's command waits
   * for its package to start in the tab it was asked for, which may have just opened. Null when
   * nothing is under way. The person sees the tab, and a key they press there runs now or says it cannot.
   */
  ready?: (asked: Asked) => Promise<void> | null;
  /**
   * What it acts on, taken when it is asked for, such as the tab on screen or the tab named. Its
   * chain may take a while, and the person may switch tabs meanwhile; the command still acts on what they meant.
   */
  capture?: (asked: Asked) => unknown;
  /** It acts in a tab, so a caller may name the tab instead of the one on screen. One without it refuses a named tab. */
  inTab?: boolean;
  /**
   * Only the person runs it, from a key or the shell: outside control is refused, as for approving
   * its own changes. It runs without packages' handlers, so none can stop, change or hold what the person chose.
   */
  person?: boolean;
  /**
   * Runs with no command.running chain, so no package can stop it or change what it acts on, as a
   * package must not keep itself on, hold Stop what is running, or stand between the person and
   * their way back, closing a tab, reopening one or quitting. Packages still hear command.finished.
   */
  unchained?: boolean;
  /** What it must be given. The palette and keys do not offer one of cadflow's own commands that takes something; for a package's, the palette asks and a key needs a preset. */
  takes?: string;
  /** What it may also be given, without which it acts on what is on screen. The palette still offers it. */
  accepts?: string;
  /** The access an outside program needs to run it. Act when not given. */
  access?: Access;
  /** The arguments it takes. Without them, any object, unchecked. */
  args?: ValueType;
  /** A value for each field of args a caller may leave out. */
  defaults?: Readonly<Record<string, string | number | boolean>>;
  /** What it answers. Without it, any JSON, unchecked. */
  result?: ValueType;
  /** Fields of args a key or the palette leaves out for its code to fill from the selection. Others must give them, with an observation. */
  picks?: readonly string[];
  /** The palette leaves it out even while it can run: its own control is then on screen and has the keyboard, as a tour card does. */
  unlisted?: boolean;
  /** Where it sits in macOS's menu bar, for one of cadflow's own. */
  menu?: MenuPlace;
  /** Runs it with the arguments its caller gave, or a package in its chain passed on, what `capture` took, and the package whose code ran it. */
  run: (args: JsonObject, captured: unknown, from: string | undefined) => unknown;
}

/** Why a command cannot run now: its code, such as wrong-place, and words for the person. */
interface Unavailable {
  code: string;
  message: string;
}

/**
 * Runs a command's event through its chain, ending with `final`, which runs the command.
 * Packages set it; without one a command just runs. `settle` checks what the chain ended with, and
 * throws for an answer the command may not give, so a chain tells its packages only a checked answer.
 */
type CommandChain = (
  event: CommandEvent,
  final: (event: CommandEvent) => Promise<unknown>,
  options: { unchained: boolean; settle: (outcome: Outcome) => Outcome; tab?: number },
) => Promise<Outcome>;

/** How a command was asked for, before its chain: its arguments, and the tab a caller named, never one taken from what is on screen. */
export interface Asked {
  args: JsonObject;
  tab?: number;
}

/** How a command is asked for. */
interface RunOptions {
  args?: JsonObject;
  source: CommandSource;
  /** The tab it runs in, and its chain with it, instead of the tab on screen. */
  tab?: number;
  /** Called just before the command's own code starts, after its chain; throwing stops it there. */
  starting?: () => void;
  /** Whoever asked shows the answer, a failure included, so cadflow need not say it anywhere else. */
  shown?: boolean;
  /** The package whose code runs it, for whoever `source` names. */
  package?: string;
}

/** What commands.describe tells of a registered command, before the owner's own details. */
interface CommandDescription {
  id: string;
  title: string;
  keys: string[];
  available: boolean;
  unavailable?: Unavailable;
  package?: string;
  takes?: string;
  accepts?: string;
  args?: ValueType;
  defaults?: Record<string, string | number | boolean>;
  result?: ValueType;
  access: Access;
  person: boolean;
  chained: boolean;
}

/** A command that ran, was stopped or failed: who asked, without what it was given or gave back. */
export interface CommandFinished {
  command: string;
  source: CommandSource;
  package?: string;
  stoppedBy?: string;
  error?: { code: string; message: string };
}

/**
 * Hears each command that finished, and what a failed one threw, for cadflow's own log only, and
 * whether whoever asked shows its answer, a failure included, as a command's page in the palette does.
 */
type FinishedListener = (event: CommandFinished, error: unknown, shown: boolean) => void;

/** The one command system: the palette, keys, packages and outside control run through it. */
export class Commands {
  readonly #specs = new Map<string, CommandSpec>();
  #chain: CommandChain = async (event, final, { settle }) => settle({ value: await final(event) });
  readonly #finished = new Set<FinishedListener>();

  setChain(chain: CommandChain): void {
    this.#chain = chain;
  }

  onFinished(listener: FinishedListener): () => void {
    this.#finished.add(listener);
    return () => this.#finished.delete(listener);
  }

  register(spec: CommandSpec): () => void {
    if (this.#specs.has(spec.id)) throw new Error(`There is already a command named ${spec.id}.`);
    this.#specs.set(spec.id, spec);
    return () => this.#specs.delete(spec.id);
  }

  has(id: string): boolean {
    return this.#specs.has(id);
  }

  /** What the command must be given, if anything. */
  takes(id: string): string | undefined {
    return this.#specs.get(id)?.takes;
  }

  /** Whether the command acts in a tab, so a caller may name the tab. */
  inTab(id: string): boolean {
    return this.#specs.get(id)?.inTab === true;
  }

  /** Whether only the person may run the command, so only they may bind a key to it. */
  forPerson(id: string): boolean {
    return this.#specs.get(id)?.person === true;
  }

  /** Whether a package added the command, so a binding can give it a preset. */
  fromPackage(id: string): boolean {
    return this.#specs.get(id)?.package !== undefined;
  }

  suggested(): SuggestedBinding[] {
    return [...this.#specs.values()].flatMap((spec) =>
      (spec.keys ?? []).map((keys) => ({ command: spec.id, keys, ...(spec.package ? { package: spec.package } : {}) })),
    );
  }

  /** Every command, and whether it can run now: in the tab named, which only a command that acts in a tab can, or else the tab on screen. */
  list(bindings: readonly Binding[], tab?: number): CommandInfo[] {
    return [...this.#specs.values()].map((spec) => ({
      id: spec.id,
      title: spec.title,
      // A preset's keys run the command with other arguments than the palette gives it.
      keys: bindings.filter((b) => b.command === spec.id && b.runs && !b.args).map((b) => b.keys),
      available: tab === undefined || spec.inTab === true ? (spec.available?.({ args: {}, ...(tab === undefined ? {} : { tab }) }) ?? true) : false,
      ...(spec.package ? { package: spec.package } : {}),
      ...(spec.takes ? { takes: spec.takes } : {}),
      ...(spec.accepts ? { accepts: spec.accepts } : {}),
      ...(spec.unlisted ? { unlisted: true } : {}),
      ...(spec.menu ? { menu: spec.menu } : {}),
    }));
  }

  /** A command by id, as commands.describe tells it, without running anything. */
  describe(id: string, bindings: readonly Binding[]): CommandDescription | undefined {
    const spec = this.#specs.get(id);
    if (!spec) return undefined;
    const available = spec.available?.({ args: {} }) ?? true;
    return {
      id,
      title: spec.title,
      // A preset's keys run the command with other arguments, as in list.
      keys: bindings.filter((b) => b.command === id && b.runs && !b.args).map((b) => b.keys),
      available,
      ...(available ? {} : { unavailable: whyNot(spec, { args: {} }) }),
      ...(spec.package ? { package: spec.package } : {}),
      ...(spec.takes ? { takes: spec.takes } : {}),
      ...(spec.accepts ? { accepts: spec.accepts } : {}),
      ...(spec.args ? { args: spec.args } : {}),
      ...(spec.defaults ? { defaults: { ...spec.defaults } } : {}),
      ...(spec.result ? { result: spec.result } : {}),
      access: spec.access ?? 'act',
      person: spec.person === true,
      chained: !spec.person && !spec.unchained,
    };
  }

  /**
   * Checks arguments a key will run a command with, as running it would: missing-args or
   * invalid-args naming each field. An untyped command, or one not registered, takes anything.
   */
  check(id: string, args: JsonObject): void {
    const spec = this.#specs.get(id);
    if (spec) checkedArgs(spec, args, false, 'key');
  }

  /** The access an outside program needs to run a command. */
  access(id: string): Access {
    return this.#specs.get(id)?.access ?? 'act';
  }

  /** Whether a command exists and can run now. */
  available(id: string): boolean {
    const spec = this.#specs.get(id);
    return spec !== undefined && (spec.available?.({ args: {} }) ?? true);
  }

  /**
   * Runs a command, whoever asked, through its chain, so a package can act before it, change its
   * arguments or stop it; one only the person runs goes straight to its code. Answers what it gave
   * back, and the package that stopped it if one did.
   */
  run(id: string, options: RunOptions): Promise<Outcome> {
    // A key or the shell is the person, whatever a program's call left behind where it reached cadflow.
    return options.source === 'outside' ? this.#run(id, options) : onBehalfOf([], () => this.#run(id, options));
  }

  async #run(id: string, options: RunOptions): Promise<Outcome> {
    const spec = this.#specs.get(id);
    if (!spec) throw new OperationError('command-not-found', `There is no command named ${id}.`);
    if (spec.person && options.source === 'outside')
      throw new OperationError('not-allowed', `Only you can ${spec.title.charAt(0).toLowerCase()}${spec.title.slice(1)}, from a key or the palette.`);
    const by = options.package === undefined ? {} : { package: options.package };
    const done = { command: id, source: options.source, ...by };
    const refuse = (error: OperationError) => {
      // Not offered to the chain, but a button that asked for it hears why.
      this.#tell({ ...done, error: { code: error.code, message: error.message } }, error, options.shown);
      return error;
    };
    // A command that does not act in a tab is refused one, rather than run somewhere else.
    if (options.tab !== undefined && !spec.inTab)
      throw refuse(new OperationError('not-in-tab', `${spec.title} does not run in a tab, so it cannot be given one.`));
    const tab = options.tab === undefined ? {} : { tab: options.tab };
    const asked: Asked = { args: options.args ?? {}, ...tab };
    const ready = options.source === 'outside' ? spec.ready?.(asked) : null;
    if (ready) {
      try {
        await ready;
      } catch (error) {
        this.#tell({ ...done, error: failureOf(error, id) }, error);
        throw error;
      }
      // Its package may have reloaded or stopped during that wait: the call starts over with what
      // the command is now.
      return this.#run(id, options);
    }
    if (!(spec.available?.(asked) ?? true)) {
      const { code, message } = whyNot(spec, asked);
      throw refuse(new OperationError(code, message));
    }
    let args: JsonObject;
    try {
      args = checkedArgs(spec, asked.args, false, options.source);
    } catch (error) {
      throw refuse(error as OperationError);
    }
    const event: CommandEvent = { command: id, args, source: options.source, ...by };
    const captured = spec.capture?.({ args, ...tab });
    // The command may have gone while the chain ran, as when a handler turned its package off, or
    // come back as another version, as when its package reloaded: then it does not run, since the
    // caller asked for this one. A tab's answer ends the chain, so the command runs for whoever
    // asked for it, not for that answer.
    const final = forTheSameCaller(async (passed: CommandEvent) => {
      const now = this.#specs.get(id);
      if (!now) throw new OperationError('command-not-found', `There is no command named ${id}.`);
      if (now !== spec)
        throw new OperationError(
          'command-changed',
          `${spec.title} changed while it waited to run, as when its package reloads, so it did not run. Run it again.`,
        );
      const checked = checkedArgs(spec, passed.args, true, options.source);
      options.starting?.();
      const value = await spec.run(checked, captured, options.package);
      return checkedResult(spec, value, spec.package ?? 'cadflow');
    });
    // A handler can stop the command and answer for it, or answer for it once it ran.
    const settle = (outcome: Outcome): Outcome => {
      if (outcome.stoppedBy !== undefined && outcome.value === undefined) return outcome;
      return { ...outcome, value: checkedResult(spec, outcome.value, outcome.stoppedBy ?? 'A package in its chain') };
    };
    try {
      // No package's handler stands between the person and a command only they run, as Allow; nor
      // between anyone and an unchained one, which a package must not stop or redirect.
      // The answer is checked again here, whatever the chain did with it.
      const outcome = settle(
        spec.person ? { value: await final(event) } : await this.#chain(event, final, { unchained: spec.unchained === true, settle, ...tab }),
      );
      this.#tell(outcome.stoppedBy ? { ...done, stoppedBy: outcome.stoppedBy } : done, undefined, options.shown);
      return outcome;
    } catch (error) {
      this.#tell({ ...done, error: failureOf(error, id) }, error, options.shown);
      throw error;
    }
  }

  #tell(event: CommandFinished, error: unknown, shown = false): void {
    for (const listener of this.#finished) listener(event, error, shown);
  }
}

/** The codes a command's own code can end with that reach its caller as they are; any other is failed. */
// stale, wrong-target and incomplete are a read's own refusals, which a caller acts on: read again or
// give other edges. missing-args is a pick that found nothing selected.
export const keptCommandCodes: readonly string[] = ['refused', 'canceled', 'stale', 'wrong-target', 'incomplete', 'missing-args'];

const whyNot = (spec: CommandSpec, asked: Asked): Unavailable =>
  spec.unavailable?.(asked) ?? { code: 'not-available', message: `${spec.title} cannot run ${asked.tab === undefined ? 'now' : 'in that tab now'}.` };

/**
 * A typed command's arguments with its defaults filled in, or the error that names each field that
 * is missing or does not fit. An untyped command's arguments pass as they are.
 */
function checkedArgs(spec: CommandSpec, given: JsonObject, chained: boolean, source: CommandSource): JsonObject {
  if (!spec.args) return given;
  // Who asked comes from the dispatcher, never from the arguments. Only the person's key or palette
  // leaves a pick to the selection; edges anyone names need the model they were read against.
  const left = (name: string) => (!Object.hasOwn(given, name) || given[name] === undefined) && !Object.hasOwn(spec.defaults ?? {}, name);
  const picks = spec.picks ?? [];
  const unpicked: FieldProblem[] = [];
  if (source === 'outside') {
    for (const name of picks.filter(left))
      unpicked.push({ path: name, message: 'An outside program names the edges, with the observation they were read against: cadflow opens no picker for it' });
  }
  if (picks.some((name) => !left(name)) && left('observation'))
    unpicked.push({ path: 'observation', message: 'Give the observation the edges were read against, as model.observation or an earlier read answered it' });
  const filled = filledArgs(spec.title, spec.args, spec.defaults, given, chained);
  if (unpicked.length > 0) {
    // The caller hears what is missing first, as for any field; a package in its chain hears all that does not fit.
    const more = 'error' in filled && (chained || filled.error.code === 'missing-args') ? filled.error.fields : [];
    const fields = [...unpicked, ...more.filter((f) => !unpicked.some((u) => u.path === f.path))];
    // As for any field: only the caller leaves one out, and a package in its chain that drops one passed on arguments that do not fit.
    if (chained)
      throw new OperationError('invalid-args', `${spec.title} cannot take the arguments a package in its chain passed on: ${fieldsText(fields)}.`, { fields });
    throw new OperationError('missing-args', `${spec.title} needs ${fields.map((m) => m.path).join(', ')}.`, { fields });
  }
  if ('error' in filled) throw new OperationError(filled.error.code, filled.error.message, { fields: filled.error.fields });
  return filled.args as JsonObject;
}

/** A typed command's answer as checked, with an answer of nothing as null; who gave it is named if it does not fit. */
function checkedResult(spec: CommandSpec, value: unknown, who: string): unknown {
  if (!spec.result) return value;
  const checked = value === undefined ? null : value;
  const wrong = problemsWith(spec.result, checked);
  if (wrong.length > 0)
    throw new OperationError('invalid-result', `${who} answered ${spec.id} with something its manifest does not allow: ${fieldsText(wrong)}.`, {
      fields: wrong,
    });
  return checked;
}
