import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findNodeAtLocation, getNodeValue } from 'jsonc-parser';
import { z } from 'zod';
import type { Access } from '@cadflow/contracts/operation';
import { allows } from '@cadflow/contracts/operation';
import type { Problem } from '@cadflow/contracts/operations';
import type { Changes, PairAnswer, PairAsk, PairingInfo, ProgramInfo } from '@cadflow/contracts/programs';
import { JsoncFile, writeWhole } from '@cadflow/runtime/jsonc-file';
import { OperationError } from '@cadflow/runtime/operations';

const fileName = 'programs.json';

// A token is 32 random bytes, so its SHA-256 alone keeps it: nobody can guess one from it.
const saved = z.object({
  id: z.string(),
  name: z.string(),
  access: z.enum(['read', 'act', 'full']),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  paired: z.string(),
  lastActed: z.string().nullable(),
  // A program paired before it could be asked about asks, as a new one does.
  changes: z.enum(['read', 'ask', 'allow']).default('ask'),
  documents: z.array(z.object({ id: z.string(), name: z.string(), changes: z.enum(['read', 'ask', 'allow']) })).default([]),
  lasts: z.literal('connection').optional(),
});
type Saved = z.infer<typeof saved>;

// After the person turns a program away it waits this long before it can ask again, so a program
// cannot keep its request on screen.
const pause = 10_000;
// When a program last acted is kept to the minute on disk; between saves it is in memory only.
const actedSaveEvery = 60_000;

const digest = (token: string) => createHash('sha256').update(token).digest();

/**
 * The programs the person paired with cadflow, kept in the user folder's programs.json, and the one
 * waiting to pair. Only a digest of each token is kept.
 *
 * A mistake in the file fails closed: broken JSON pairs no one, and an entry that cannot be read
 * pairs nobody while the rest stay paired. While the file has a mistake cadflow never writes it,
 * so fixing it brings every pairing back.
 */
export class Programs {
  readonly #path: string;
  readonly #file: JsoncFile;
  readonly #now: () => Date;
  readonly #listeners = new Set<() => void>();
  #programs: Saved[] = [];
  #problems: Problem[] = [];
  // The file's text as last read or written, so cadflow writes only over what it read.
  #text: string | null | Error = null;
  // Unpaired, but not yet taken out of the file: the token must stay stopped.
  readonly #revoked = new Set<string>();
  #lastSaved = new Map<string, number>();
  #choices = 0;
  #waiting: { ask: PairAsk; answer: (answer: PairAnswer) => void } | null = null;
  #pausedUntil = 0;

  constructor(userFolder: string, options: { now?: () => Date } = {}) {
    this.#path = join(userFolder, fileName);
    this.#file = new JsoncFile(this.#path, '');
    this.#now = options.now ?? (() => new Date());
    this.#read(readText(this.#path));
  }

  /** Mistakes in programs.json, each with its line. */
  get problems(): Problem[] {
    return this.#problems;
  }

  /** Reads programs.json again if it changed, as after the person edits it. */
  load(): void {
    const text = readText(this.#path);
    if (text !== this.#text && !(text instanceof Error && this.#text instanceof Error && text.message === this.#text.message)) {
      this.#read(text);
      // The person changed what programs may do, which must win over what they chose before.
      this.#choices++;
      this.#changed();
    }
    // An unpair that could not be saved is saved once the file can be written.
    if (this.#revoked.size > 0 && this.#problems.length === 0) {
      try {
        this.#write(this.#programs);
      } catch {
        // It stays unpaired in memory, and the next load or write tries again.
      }
    }
  }

  #read(text: string | null | Error): void {
    const { programs, problems } = parse(this.#file, text);
    this.#text = text;
    this.#programs = programs.filter((p) => !this.#revoked.has(p.id));
    this.#problems = problems;
  }

  get waiting(): PairingInfo | null {
    return this.#waiting ? { ...this.#waiting.ask } : null;
  }

  list(): ProgramInfo[] {
    return this.#programs.map(info);
  }

  /**
   * What a program may do to a model in a document: what the person chose there, or for it. A
   * program at read access only reads, and one at full access changes freely, as it could install
   * code that does. Null is a program that is not paired.
   */
  changesFor(id: string, document: string | null): Changes | null {
    const program = this.#programs.find((p) => p.id === id);
    if (!program) return null;
    if (program.access !== 'act') return program.access === 'read' ? 'read' : 'allow';
    return program.documents.find((d) => d.id === document)?.changes ?? program.changes;
  }

  /**
   * Goes up with every choice the person makes about the programs, even one that repeats what was
   * chosen, and never as a program acts: what the person said last must win over what they said before.
   */
  get choices(): number {
    return this.#choices;
  }

  /** Chooses what a program at act access may do to models, or in one document; null there forgets the choice. */
  setChanges(id: string, changes: Changes | null, document?: { id: string; name: string }): ProgramInfo {
    const program = this.#programs.find((p) => p.id === id);
    if (!program) throw new OperationError('program-not-found', 'No paired program has that id.');
    if (program.access !== 'act')
      throw new OperationError(
        'not-act',
        `${program.name} has ${program.access} access, so it ${program.access === 'read' ? 'only reads' : 'changes freely'}.`,
      );
    if (changes === null && !document)
      throw new OperationError('invalid-args', 'A program always has a choice of its own: give a document to forget the choice there.');
    const next = choosing(program, changes, document);
    this.#saveChoices(this.#programs.map((p) => (p === program ? next : p)));
    return info(next);
  }

  /**
   * Chooses what every program at act access, or those named, may do in one document, as one
   * choice: saved for all of them or, when programs.json cannot be written, for none.
   */
  setChangesIn(document: { id: string; name: string }, changes: Changes, only?: readonly string[]): void {
    this.#saveChoices(this.#programs.map((p) => (p.access === 'act' && (!only || only.includes(p.id)) ? choosing(p, changes, document) : p)));
  }

  #saveChoices(programs: Saved[]): void {
    try {
      this.#save(programs);
    } catch (error) {
      throw new OperationError('not-saved', `programs.json could not be written: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.#choices++;
    this.#changed();
  }

  /** Whether a program is still paired with at least this access. */
  allows(id: string, access: Access): boolean {
    const program = this.#programs.find((p) => p.id === id);
    return program !== undefined && allows(program.access, access);
  }

  /** The paired program that holds this token, or null. */
  find(token: string): { id: string; name: string; access: Access } | null {
    const given = digest(token);
    const found = this.#programs.find((p) => timingSafeEqual(Buffer.from(p.digest, 'hex'), given));
    return found ? { id: found.id, name: found.name, access: found.access } : null;
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Puts a program's request in front of the person and answers once they approve or decline it,
   * or at once when another is waiting. Aborting the signal, as when the program goes away, drops it.
   */
  ask(ask: PairAsk, signal?: AbortSignal): Promise<PairAnswer> {
    if (this.#waiting) return Promise.resolve({ approved: false, reason: 'Another program is already waiting to pair. Try again later.', again: true });
    if (this.#now().getTime() < this.#pausedUntil) {
      return Promise.resolve({ approved: false, reason: 'A program was just turned away. Ask again in a few seconds.', again: true });
    }
    return new Promise((resolve) => {
      const entry = { ask, answer: resolve };
      this.#waiting = entry;
      signal?.addEventListener('abort', () => {
        if (this.#waiting !== entry) return;
        this.#waiting = null;
        this.#changed();
      });
      this.#changed();
    });
  }

  approve(access?: Access): ProgramInfo {
    // It stays waiting until it is paired, so the person can try again after a failure.
    const waiting = this.#waiting;
    if (!waiting) throw new OperationError('nothing-waiting', 'No program is waiting to pair.');
    const given = access ?? waiting.ask.access;
    if (!allows(waiting.ask.access, given)) throw new OperationError('too-much', `It asked for ${waiting.ask.access} access, so it cannot have ${given}.`);
    const token = randomBytes(32).toString('base64url');
    const program: Saved = {
      id: randomUUID(),
      name: waiting.ask.name,
      access: given,
      digest: digest(token).toString('hex'),
      paired: this.#now().toISOString(),
      lastActed: null,
      changes: 'ask',
      documents: [],
      ...(waiting.ask.lasts ? { lasts: waiting.ask.lasts } : {}),
    };
    try {
      this.#save([...this.#programs, program]);
    } catch (error) {
      throw new OperationError('not-saved', `programs.json could not be written: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.#waiting = null;
    waiting.answer({ approved: true, token, access: given });
    this.#choices++;
    this.#changed();
    return info(program);
  }

  decline(): void {
    this.#take().answer({ approved: false, reason: 'The person turned it away.' });
    this.#pausedUntil = this.#now().getTime() + pause;
    this.#changed();
  }

  revoke(id: string): void {
    const rest = this.#programs.filter((p) => p.id !== id);
    if (rest.length === this.#programs.length) throw new OperationError('program-not-found', 'No paired program has that id.');
    this.#revoked.add(id);
    try {
      this.#save(rest);
    } catch (error) {
      // Unpaired in memory either way: the token must stop working now.
      this.#programs = this.#programs.filter((p) => p.id !== id);
      this.#choices++;
      this.#changed();
      throw new OperationError('not-saved', `programs.json could not be written: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.#choices++;
    this.#changed();
  }

  acted(id: string): void {
    const program = this.#programs.find((p) => p.id === id);
    if (!program) return;
    const now = this.#now();
    program.lastActed = now.toISOString();
    // Saved, and shown, at most once a minute: a program that calls often must not redraw the shell each time.
    if (now.getTime() - (this.#lastSaved.get(id) ?? -Infinity) < actedSaveEvery) return;
    this.#lastSaved.set(id, now.getTime());
    try {
      this.#save(this.#programs);
    } catch {
      // Only the time is lost.
    }
    this.#changed();
  }

  #take() {
    const waiting = this.#waiting;
    if (!waiting) throw new OperationError('nothing-waiting', 'No program is waiting to pair.');
    this.#waiting = null;
    return waiting;
  }

  #save(programs: Saved[]): void {
    const mistake = this.#problems[0];
    if (mistake) throw new Error(`it has a mistake${mistake.line ? ` on line ${mistake.line}` : ''}. Fix it first.`);
    if (!this.#write(programs)) {
      this.load();
      throw new Error('it changed while cadflow saved it. Try again.');
    }
  }

  // Writes the file only if it still holds the text cadflow last read, so a change made since, such
  // as the person's, is read instead of written over. Answers whether it wrote.
  #write(programs: Saved[]): boolean {
    mkdirSync(join(this.#path, '..'), { recursive: true });
    const text = JSON.stringify({ programs }, null, 2);
    if (!writeWhole(this.#path, text, { mode: 0o600, still: () => readText(this.#path) === this.#text })) return false;
    this.#programs = programs;
    this.#text = text;
    // The file now holds every unpair, so a program the person puts back by hand is theirs to pair.
    this.#revoked.clear();
    return true;
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }
}

// A program with a choice made, for every document or one; null in one forgets the choice there.
function choosing(program: Saved, changes: Changes | null, document?: { id: string; name: string }): Saved {
  const others = program.documents.filter((d) => d.id !== document?.id);
  return document
    ? { ...program, documents: changes === null ? others : [...others, { id: document.id, name: document.name, changes }] }
    : { ...program, changes: changes! };
}

// What the person and programs see of a program: never its token's digest, and what it may do to
// models as its access makes it.
function info({ digest: _, ...program }: Saved): ProgramInfo {
  if (program.access === 'act') return program;
  return { ...program, changes: program.access === 'read' ? 'read' : 'allow', documents: [] };
}

// The file's text, null when there is none, or what kept it from being read.
function readText(path: string): string | null | Error {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    return error instanceof Error ? error : new Error(String(error));
  }
}

// What the file pairs, and its mistakes. A missing file pairs no one and is no mistake.
function parse(file: JsoncFile, text: string | null | Error): { programs: Saved[]; problems: Problem[] } {
  const none = 'No program is paired until you fix it.';
  if (text === null) return { programs: [], problems: [] };
  if (text instanceof Error) return { programs: [], problems: [{ file: fileName, message: `cadflow cannot open it: ${text.message}. ${none}` }] };
  const { root, problems, lineOf } = file.parse(text, none);
  if (problems.length > 0) return { programs: [], problems };
  const list = root?.type === 'object' ? findNodeAtLocation(root, ['programs']) : undefined;
  if (list?.type !== 'array') return { programs: [], problems: [{ file: fileName, line: 1, message: `The file must hold { "programs": [ ... ] }. ${none}` }] };
  const programs: Saved[] = [];
  for (const node of list.children ?? []) {
    const entry = saved.safeParse(getNodeValue(node));
    if (entry.success) programs.push(entry.data);
    else {
      const issue = entry.error.issues[0];
      problems.push({
        file: fileName,
        line: lineOf(node.offset),
        message: `${issue?.path.join('.') || 'The entry'}: ${issue?.message ?? 'it cannot be read'}. This program is not paired until you fix it.`,
      });
    }
  }
  return { programs, problems };
}
