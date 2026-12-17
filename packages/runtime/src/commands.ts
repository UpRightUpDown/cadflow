import type { CommandEvent, CommandSource, JsonObject } from '@cadflow/contracts/page';
import type { Access } from '@cadflow/contracts/operation';
import type { Binding, CommandInfo } from '@cadflow/contracts/shell';
import type { SuggestedBinding } from './bindings.ts';
import type { Outcome } from './chain.ts';
import { forTheSameCaller, onBehalfOf } from './on-behalf.ts';
import { failureOf, OperationError } from './operations.ts';

interface Asked {
  args: JsonObject;
}

/** A named action. Packages add theirs the same way. */
interface CommandSpec {
  id: string;
  title: string;
  /** The package it came from; none for cadflow's own. */
  package?: string;
  /** Suggested keys, such as `Mod+T`, where Mod is Cmd on macOS and Ctrl elsewhere. */
  keys?: string[];
  /** Whether it can run now. A command that cannot is hidden from the palette. */
  available?: (asked: Asked) => boolean;
  /**
   * What it acts on, taken when it is asked for, such as the tab on screen. Its chain may take a
   * while, and the person may switch tabs meanwhile; the command still acts on what they meant.
   */
  capture?: (asked: Asked) => unknown;
  /**
   * Only the person runs it, from a key or the shell: outside control is refused, as for approving
   * its own changes. It runs without packages' handlers, so none can stop, change or hold what the person chose.
   */
  person?: boolean;
  /**
   * Runs with no command.running chain, so no package can stop it or change what it acts on: a
   * package must not keep itself on or turn another on. Packages still hear command.finished.
   */
  unchained?: boolean;
  /** What it must be given, which the palette and keys cannot give, so they do not offer it. */
  takes?: string;
  /** What it may also be given, without which it acts on what is on screen. The palette still offers it. */
  accepts?: string;
  /** The access an outside program needs to run it. Act when not given. */
  access?: Access;
  /** Runs it with the arguments its caller gave, or a package in its chain passed on, and what `capture` took. */
  run: (args: JsonObject, captured: unknown) => unknown;
}

/**
 * Runs a command's event through its chain, ending with `final`, which runs the command.
 * Packages set it; without one a command just runs.
 */
type CommandChain = (event: CommandEvent, final: (event: CommandEvent) => Promise<unknown>, unchained: boolean) => Promise<Outcome>;

/** A command that ran, was stopped or failed: who asked, without what it was given or gave back. */
export interface CommandFinished {
  command: string;
  source: CommandSource;
  stoppedBy?: string;
  error?: { code: string; message: string };
}

/** Hears each command that finished, and what a failed one threw, for cadflow's own log only. */
type FinishedListener = (event: CommandFinished, error?: unknown) => void;

/** The one command system: the palette, keys, packages and outside control run through it. */
export class Commands {
  readonly #specs = new Map<string, CommandSpec>();
  #chain: CommandChain = async (event, final) => ({ value: await final(event) });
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

  list(bindings: readonly Binding[]): CommandInfo[] {
    return [...this.#specs.values()].map((spec) => ({
      id: spec.id,
      title: spec.title,
      // A preset's keys run the command with other arguments than the palette gives it.
      keys: bindings.filter((b) => b.command === spec.id && b.runs && !b.args).map((b) => b.keys),
      available: spec.available?.({ args: {} }) ?? true,
      ...(spec.package ? { package: spec.package } : {}),
      ...(spec.takes ? { takes: spec.takes } : {}),
      ...(spec.accepts ? { accepts: spec.accepts } : {}),
    }));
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
  run(id: string, options: { args?: JsonObject; source: CommandSource }): Promise<Outcome> {
    // A key or the shell is the person, whatever a program's call left behind where it reached cadflow.
    return options.source === 'outside' ? this.#run(id, options) : onBehalfOf([], () => this.#run(id, options));
  }

  async #run(id: string, options: { args?: JsonObject; source: CommandSource }): Promise<Outcome> {
    const spec = this.#specs.get(id);
    if (!spec) throw new OperationError('command-not-found', `There is no command named ${id}.`);
    if (spec.person && options.source === 'outside') throw new OperationError('not-allowed', `Only you can ${spec.title.charAt(0).toLowerCase()}${spec.title.slice(1)}, from a key or the palette.`);
    const done = { command: id, source: options.source };
    const asked = { args: options.args ?? {} };
    if (!(spec.available?.(asked) ?? true)) {
      // Not offered to the chain, but a button that asked for it hears why.
      const error = new OperationError('not-available', `${spec.title} cannot run now.`);
      this.#tell({ ...done, error: { code: error.code, message: error.message } }, error);
      throw error;
    }
    const event: CommandEvent = { command: id, args: asked.args, source: options.source };
    const captured = spec.capture?.(asked);
    // The command may have gone while the chain ran, as when a handler turned its package off. A
    // tab's answer ends the chain, so the command runs for whoever asked for it, not for that answer.
    const final = forTheSameCaller(async (passed: CommandEvent) => {
      const now = this.#specs.get(id);
      if (!now) throw new OperationError('command-not-found', `There is no command named ${id}.`);
      return await now.run(passed.args, captured);
    });
    try {
      // No package's handler stands between the person and a command only they run, as Allow; nor
      // between anyone and one that manages packages, which a package must not stop or redirect.
      const outcome = spec.person ? { value: await final(event) } : await this.#chain(event, final, spec.unchained === true);
      this.#tell(outcome.stoppedBy ? { ...done, stoppedBy: outcome.stoppedBy } : done);
      return outcome;
    } catch (error) {
      this.#tell({ ...done, error: failureOf(error, id) }, error);
      throw error;
    }
  }

  #tell(event: CommandFinished, error?: unknown): void {
    for (const listener of this.#finished) listener(event, error);
  }
}
