import type { Binding, CommandInfo } from '@cadflow/contracts/shell';
import type { SuggestedBinding } from './bindings.ts';
import { OperationError } from './operations.ts';

/** A named action (PRD "Every action has a name"). Packages will add theirs the same way. */
export interface CommandSpec {
  id: string;
  title: string;
  /** Suggested keys, such as `Mod+T`, where Mod is Cmd on macOS and Ctrl elsewhere. */
  keys?: string[];
  /** Whether it can run now. A command that cannot is hidden from the palette (PRD B11). */
  available?: () => boolean;
  run: () => unknown;
}

/** The one command system (PRD Q9): the palette, keys, packages and outside control run through it. */
export class Commands {
  readonly #specs = new Map<string, CommandSpec>();

  register(spec: CommandSpec): () => void {
    if (this.#specs.has(spec.id)) throw new Error(`There is already a command named ${spec.id}.`);
    this.#specs.set(spec.id, spec);
    return () => this.#specs.delete(spec.id);
  }

  has(id: string): boolean {
    return this.#specs.has(id);
  }

  suggested(): SuggestedBinding[] {
    return [...this.#specs.values()].flatMap((spec) => (spec.keys ?? []).map((keys) => ({ command: spec.id, keys })));
  }

  list(bindings: readonly Binding[]): CommandInfo[] {
    return [...this.#specs.values()].map((spec) => ({
      id: spec.id,
      title: spec.title,
      keys: bindings.filter((b) => b.command === spec.id && b.runs).map((b) => b.keys),
      available: spec.available?.() ?? true,
    }));
  }

  async run(id: string): Promise<void> {
    const spec = this.#specs.get(id);
    if (!spec) throw new OperationError('command-not-found', `There is no command named ${id}.`);
    if (!(spec.available?.() ?? true)) throw new OperationError('not-available', `${spec.title} cannot run now.`);
    await spec.run();
  }
}
