import type { ApprovalInfo, Changes } from '@cadflow/contracts/programs';
import type { Programs } from './programs.ts';

/** A change outside programs asked for in a tab, by the programs' ids, and the document it is in. */
export interface ApprovalRequest {
  page: number;
  document: string | null;
  programs: string[];
  what: string[];
}

export type ApprovalAnswer = { allowed: boolean; reason?: string };

interface Waiting {
  request: ApprovalRequest;
  answer: (answer: ApprovalAnswer) => void;
  timer: ReturnType<typeof setTimeout>;
  // The document's name, once the tab has said it.
  name?: string;
}

// How long a change waits for the person before cadflow refuses it for them.
const answerWithin = 5 * 60_000;

/**
 * Changes outside programs asked for, each decided by what the person chose for the programs in its
 * document: refused at once for a program that only reads, made at once when every program may
 * change it, and otherwise held, in the order asked, for the person to allow or refuse. Anything
 * that ends the wait but the person's allowing it refuses it: the time running out, the tab
 * closing or loading again, a program unpaired or set to read.
 */
export class Approvals {
  readonly #programs: Programs;
  readonly #documentName: (page: number) => Promise<string>;
  readonly #onChange: () => void;
  #waiting: Waiting[] = [];

  constructor(options: { programs: Programs; documentName: (page: number) => Promise<string>; onChange: () => void }) {
    this.#programs = options.programs;
    this.#documentName = options.documentName;
    this.#onChange = options.onChange;
    // A choice the person makes meanwhile decides what waits, as it would decide a new change.
    this.#programs.subscribe(() => this.#recheck());
  }

  /** The first change waiting for the person, as the shell shows it. */
  get waiting(): ApprovalInfo | null {
    const first = this.#waiting[0];
    if (!first) return null;
    const { request } = first;
    const names = request.programs.map((id) => this.#programs.list().find((p) => p.id === id)?.name ?? 'A program no longer paired');
    return {
      programs: [...new Set(names)],
      document: request.document === null ? null : { id: request.document, name: first.name ?? 'this document' },
      what: request.what,
      more: this.#waiting.length - 1,
    };
  }

  ask(request: ApprovalRequest, ended?: AbortSignal): Promise<ApprovalAnswer> {
    const decided = this.#decide(request);
    if (decided) return Promise.resolve(decided);
    return new Promise((resolve) => {
      const entry: Waiting = {
        request,
        answer: resolve,
        timer: setTimeout(() => this.#end(entry, { allowed: false, reason: `You did not answer within ${answerWithin / 60_000} minutes, so cadflow refused this change.` }), answerWithin),
      };
      this.#waiting.push(entry);
      if (request.document !== null) {
        void this.#documentName(request.page).then((name) => {
          entry.name = name;
          if (this.#waiting.includes(entry)) this.#onChange();
        });
      }
      ended?.addEventListener('abort', () => this.#end(entry, { allowed: false, reason: 'The tab closed or loaded again before you answered.' }));
      this.#onChange();
    });
  }

  /** The person's answer to the first change waiting. */
  answer(allowed: boolean): void {
    const first = this.#waiting[0];
    if (first) this.#end(first, allowed ? { allowed: true } : { allowed: false, reason: 'You refused this change.' });
  }

  /** Lets every program the first change waiting is for change its document from now on, which allows it. */
  async allowHere(): Promise<void> {
    const first = this.#waiting[0];
    if (!first) return;
    const { document, programs } = first.request;
    if (document === null) return this.answer(true);
    await this.setHere(document, first.request.page, 'allow', programs);
  }

  /** Chooses what programs at act access may do in a document, every one or the ones given. */
  async setHere(document: string, page: number, changes: Changes, only?: readonly string[]): Promise<void> {
    const name = await this.#documentName(page);
    for (const program of this.#programs.list()) {
      if (program.access !== 'act' || (only && !only.includes(program.id))) continue;
      this.#programs.setChanges(program.id, changes, { id: document, name });
    }
  }

  #decide({ document, programs }: ApprovalRequest): ApprovalAnswer | null {
    const listed = this.#programs.list();
    const choices = programs.map((id) => [id, this.#programs.changesFor(id, document)] as const);
    const gone = choices.find(([, changes]) => changes === null);
    if (gone) return { allowed: false, reason: 'A program that is no longer paired asked for this change.' };
    const reads = choices.find(([, changes]) => changes === 'read');
    if (reads) {
      const name = listed.find((p) => p.id === reads[0])?.name ?? 'The program';
      return { allowed: false, reason: `${name} may only read this document. The person can let it ask or change it, on the Programs screen or the palette.` };
    }
    return choices.every(([, changes]) => changes === 'allow') ? { allowed: true } : null;
  }

  #recheck(): void {
    // Ending one takes it out of the list, so the list is copied first.
    for (const entry of this.#waiting.slice()) {
      const decided = this.#decide(entry.request);
      if (decided) this.#end(entry, decided);
    }
  }

  #end(entry: Waiting, answer: ApprovalAnswer): void {
    const at = this.#waiting.indexOf(entry);
    if (at === -1) return;
    this.#waiting.splice(at, 1);
    clearTimeout(entry.timer);
    entry.answer(answer);
    this.#onChange();
  }
}
