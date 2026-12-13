import type { ApprovalInfo, Changes } from '@cadflow/contracts/programs';
import type { Programs } from './programs.ts';

/** A change outside programs asked for in a tab, by the programs' ids, and the document it is in. */
export interface ApprovalRequest {
  page: number;
  document: string | null;
  /** The document's name, when its tab could say it. */
  name?: string;
  programs: string[];
  what: string[];
}

export type ApprovalAnswer = { allowed: boolean; reason?: string };

interface Waiting {
  id: number;
  request: ApprovalRequest;
  answer: (answer: ApprovalAnswer) => void;
  timer: ReturnType<typeof setTimeout>;
  // The document's name, once the tab has said it.
  name?: string;
  // Takes away what ends it when its tab closes.
  forget?: () => void;
  // Why Always allow here could not be saved for it.
  unsaved?: string;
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
  readonly #documentName: (page: number, document: string) => Promise<string>;
  readonly #onChange: () => void;
  #waiting: Waiting[] = [];
  #nextId = 1;

  constructor(options: { programs: Programs; documentName: (page: number, document: string) => Promise<string>; onChange: () => void }) {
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
      id: first.id,
      programs: [...new Set(names)],
      document: request.document === null ? null : { id: request.document, name: first.name ?? 'this document' },
      what: request.what,
      more: this.#waiting.length - 1,
      ...(first.unsaved ? { unsaved: first.unsaved } : {}),
    };
  }

  ask(request: ApprovalRequest, ended?: AbortSignal): Promise<ApprovalAnswer> {
    const decided = this.#decide(request);
    if (decided) return Promise.resolve(decided);
    return new Promise((resolve) => {
      const entry: Waiting = {
        id: this.#nextId++,
        request,
        ...(request.name ? { name: request.name } : {}),
        answer: resolve,
        timer: setTimeout(() => this.#end(entry, { allowed: false, reason: `You did not answer within ${answerWithin / 60_000} minutes, so cadflow refused this change.` }), answerWithin),
      };
      this.#waiting.push(entry);
      if (request.document !== null && !request.name) {
        void this.#documentName(request.page, request.document).then((name) => {
          entry.name = name;
          if (this.#waiting.includes(entry)) this.#onChange();
        });
      }
      // Asks in one tab share its signal, so each takes its listener away when it ends.
      const closed = () => this.#end(entry, { allowed: false, reason: typeof ended?.reason === 'string' ? ended.reason : 'The tab closed or loaded again before you answered.' });
      ended?.addEventListener('abort', closed, { once: true });
      entry.forget = () => ended?.removeEventListener('abort', closed);
      this.#onChange();
    });
  }

  /**
   * The person's answer to the change they saw, by its id, or to the first one waiting. A change
   * that has ended meanwhile gets no answer, and neither does the one after it.
   */
  answer(allowed: boolean, id?: number): void {
    const entry = this.#find(id);
    if (entry) this.#end(entry, allowed ? { allowed: true } : { allowed: false, reason: 'You refused this change.' });
  }

  /** Lets every program a change waiting is for change its document from now on, which allows it. */
  async allowHere(id?: number): Promise<void> {
    const entry = this.#find(id);
    if (!entry) return;
    const { document, programs, page } = entry.request;
    if (document === null) return this.#end(entry, { allowed: true });
    const choices = this.#choicesIn(document);
    const name = entry.name ?? (await this.#documentName(page, document));
    // The change may have ended, or the person chosen otherwise, while its document's name was
    // read: then their later choice stands, and the change, if it still waits, waits for them.
    if (!this.#waiting.includes(entry) || this.#choicesIn(document) !== choices) return;
    try {
      this.#programs.setChangesIn({ id: document, name }, 'allow', programs);
    } catch (error) {
      // Said on the change itself, as its bar shows even where a notice does not.
      entry.unsaved = `Always allow here could not be saved, so nothing changed. ${error instanceof Error ? error.message : String(error)}`;
      this.#onChange();
      throw error;
    }
  }

  /** Chooses what programs at act access may do in the document in a tab, every one. */
  async setHere(document: string, page: number, changes: Changes): Promise<void> {
    const choices = this.#choicesIn(document);
    const name = await this.#documentName(page, document);
    // A choice the person made while the name was read is their later word, and stands.
    if (this.#choicesIn(document) !== choices) return;
    this.#programs.setChangesIn({ id: document, name }, changes);
  }

  // What the person chose for a document, for every paired program. A program acting is no choice.
  #choicesIn(document: string): string {
    return JSON.stringify(this.#programs.list().map((p) => [p.id, p.access, p.changes, p.documents.find((d) => d.id === document)?.changes ?? null]));
  }

  #find(id: number | undefined): Waiting | undefined {
    return id === undefined ? this.#waiting[0] : this.#waiting.find((entry) => entry.id === id);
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
    entry.forget?.();
    entry.answer(answer);
    this.#onChange();
  }
}
