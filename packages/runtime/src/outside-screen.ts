import type { JsonObject, OutsideAction } from '@cadflow/contracts/page';
import { OperationError } from './operations.ts';

interface Pages {
  screen(page: number | null, action: OutsideAction, args: JsonObject, wait?: number): Promise<unknown>;
  loadOf(page: number): number | null;
}

// A question or a pick ends in the page after five minutes; the main process waits a little longer.
const personWait = 5 * 60_000 + 10_000;

/**
 * What outside programs show in tabs: questions and picks, which wait for the person, and progress
 * notes and labels, which stay until their program takes them away or is unpaired, or their tab
 * loads again. Each note and label is its program's alone, by the id it was answered.
 */
export class OutsideScreen {
  readonly #pages: Pages;
  #next = 1;
  // The program is undefined for the holder of the control file's token.
  readonly #shown = new Map<number, { page: number; load: number; program: string | undefined }>();

  constructor(pages: Pages) {
    this.#pages = pages;
  }

  ask(page: number | null, action: 'ask' | 'pick', args: JsonObject): Promise<unknown> {
    return this.#pages.screen(page, action, args, personWait);
  }

  async show(page: number | null, action: 'progress' | 'label', args: JsonObject, program: string | undefined): Promise<{ id: number }> {
    this.#forgetGone();
    const id = this.#next++;
    const load = page === null ? null : this.#pages.loadOf(page);
    // Kept before the page answers, so unpairing meanwhile takes it away too.
    if (page !== null && load !== null) this.#shown.set(id, { page, load, program });
    try {
      await this.#pages.screen(page, action, { ...args, id });
    } catch (error) {
      this.#shown.delete(id);
      throw error;
    }
    return { id };
  }

  async update(id: number, args: JsonObject, program: string | undefined): Promise<void> {
    const shown = this.#find(id, program);
    try {
      await this.#pages.screen(shown.page, 'update', { ...args, id });
    } catch (error) {
      if (error instanceof OperationError && error.code === 'not-found') this.#shown.delete(id);
      throw error;
    }
  }

  async remove(id: number, program: string | undefined): Promise<void> {
    const shown = this.#shown.get(id);
    if (!shown || shown.program !== program) return;
    this.#shown.delete(id);
    await this.#pages.screen(shown.page, 'remove', { id }).catch(() => {});
  }

  /** Takes away what each program no longer paired showed. */
  unpaired(paired: ReadonlySet<string>): void {
    this.#forgetGone();
    for (const [id, shown] of this.#shown) if (shown.program !== undefined && !paired.has(shown.program)) void this.remove(id, shown.program);
  }

  #find(id: number, program: string | undefined) {
    this.#forgetGone();
    const shown = this.#shown.get(id);
    if (!shown || shown.program !== program) throw new OperationError('not-found', `Nothing this program showed has the id ${id}: it was removed, or its tab loaded again or closed.`);
    return shown;
  }

  // A tab that loaded again or closed took what was shown in it.
  #forgetGone(): void {
    for (const [id, shown] of this.#shown) if (this.#pages.loadOf(shown.page) !== shown.load) this.#shown.delete(id);
  }
}
