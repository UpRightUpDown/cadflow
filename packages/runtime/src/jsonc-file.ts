import { linkSync, readFileSync, renameSync, rmSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { hostname } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { applyEdits, modify, parseTree, type JSONPath, type Node, type ParseError, type ParseErrorCode } from 'jsonc-parser';
import type { Problem } from '@cadflow/contracts/shell';

// What each JSON mistake means, in words a person can act on.
const mistakes: Partial<Record<ParseErrorCode, string>> = {
  1: 'there is a character JSON does not allow',
  2: 'a number is not written right',
  3: 'a property name is missing',
  4: 'a value is missing',
  5: 'a colon is missing after a property name',
  6: 'a comma is missing',
  7: 'a closing } is missing',
  8: 'a closing ] is missing',
  9: 'there is text after the end',
  10: 'a comment does not end',
  11: 'a string does not end',
  12: 'a number does not end',
  13: 'a string has a \\ that JSON does not allow',
  14: 'a string holds a character that must be escaped',
  15: 'a string holds a line break',
  16: 'a string holds a character that must be escaped',
};

/**
 * One of the person's files in the user folder, written as JSON with comments (PRD B21). Reading
 * never throws: a mistake becomes a problem with its line, and as much of the file as can be read
 * is used (B23). Writes are whole or not at all (Q5).
 */
export class JsoncFile {
  readonly path: string;
  readonly name: string;
  readonly #header: string;
  readonly #lockWait: number;

  constructor(path: string, header: string, options: { lockWait?: number } = {}) {
    this.path = path;
    this.name = basename(path);
    this.#header = header;
    this.#lockWait = options.lockWait ?? 500;
  }

  /** The file's text, or null when there is none. */
  readText(): string | null {
    try {
      return readFileSync(this.path, 'utf8');
    } catch {
      return null;
    }
  }

  parse(text: string | null): { root: Node | undefined; problems: Problem[]; lineOf: (offset: number) => number } {
    const lineOf = (offset: number) => (text ?? '').slice(0, offset).split('\n').length;
    if (text === null) return { root: undefined, problems: [], lineOf };
    const errors: ParseError[] = [];
    const root = parseTree(text, errors, { allowTrailingComma: true, disallowComments: false });
    const problems = errors.map(({ error, offset }) => ({
      file: this.name,
      line: lineOf(offset),
      message: `On this line ${mistakes[error] ?? 'the JSON cannot be read'}. The rest of the file is in use.`,
    }));
    return { root, problems, lineOf };
  }

  /**
   * Changes the file, keeping the person's comments and layout (Q6). `change` works out the edits
   * from the file's text as it is now, and they are saved together or not at all. cadflows sharing
   * the folder take turns through a lock file. A save from elsewhere, such as an editor, does not
   * take the lock; the new text replaces the file only if it still holds the text read, and is
   * worked out again on top of a newer one, so a save that lands first is kept. Answers the new text.
   */
  update(change: (text: string) => Edit | Edit[]): string {
    return this.#locked(() => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const current = this.readText();
        const before = current ?? this.#header;
        const syntax = this.parse(before).problems[0];
        if (syntax) throw new Error(`${this.name} has a mistake on line ${syntax.line}. Fix it first.`);
        const changes = change(before);
        let after = before;
        for (const { path, value, insertAt } of Array.isArray(changes) ? changes : [changes]) {
          const edits = modify(after, path, value, {
            formattingOptions: { insertSpaces: true, tabSize: 2, eol: '\n' },
            isArrayInsertion: insertAt !== undefined,
          });
          after = applyEdits(after, edits);
        }
        if (writeWhole(this.path, after, () => this.readText() === current)) return after;
      }
      throw new Error(`${this.name} kept changing while cadflow saved it. Try again.`);
    });
  }

  #locked<T>(save: () => T): T {
    const lock = join(dirname(this.path), `.${this.name}.lock`);
    const owner = JSON.stringify({ pid: process.pid, host: hostname() });
    const until = Date.now() + this.#lockWait;
    for (;;) {
      try {
        writeFileSync(lock, owner, { flag: 'wx' });
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      const left = abandoned(lock);
      if (left !== null) {
        takeOver(lock, left);
        continue;
      }
      if (Date.now() > until) throw new Error(`Another cadflow is saving ${this.name}. Try again.`);
      // A save takes a few milliseconds. The wait blocks the main process, so it is kept short.
      Atomics.wait(pause, 0, 0, 10);
    }
    try {
      return save();
    } finally {
      rmSync(lock, { force: true });
    }
  }
}

/**
 * The lock's text when it was left by a cadflow on this computer that is no longer running, else
 * null. A lock from another computer sharing the folder is never judged: its owner cannot be seen.
 */
function abandoned(lock: string): string | null {
  let text: string;
  let owner: { pid?: unknown; host?: unknown };
  try {
    text = readFileSync(lock, 'utf8');
    owner = JSON.parse(text) as typeof owner;
  } catch {
    // Gone, or still being written.
    return null;
  }
  if (owner.host !== hostname() || typeof owner.pid !== 'number') return null;
  // This process saves synchronously, so a lock naming it was left by an earlier process with its id.
  if (owner.pid === process.pid) return text;
  try {
    process.kill(owner.pid, 0);
    return null;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH' ? text : null;
  }
}

// Moves an abandoned lock aside, so only one cadflow takes it over. If the lock moved aside turns
// out to be a newer one, taken meanwhile by another cadflow, it is put back.
function takeOver(lock: string, left: string): void {
  const aside = `${lock}.${process.pid}.abandoned`;
  try {
    renameSync(lock, aside);
  } catch {
    return;
  }
  try {
    if (readFileSync(aside, 'utf8') !== left) linkSync(aside, lock);
  } catch {
    // Someone holds the lock again; either way, the next try sees it.
  }
  rmSync(aside, { force: true });
}

export interface Edit {
  path: JSONPath;
  value: unknown;
  /** For a list, puts a new entry at this place instead of replacing one. */
  insertAt?: number;
}

const pause = new Int32Array(new SharedArrayBuffer(4));

/**
 * Writes a file whole or not at all: to a file beside it, then renamed over it. With `still`, the
 * rename happens only if `still()` holds once the new text is on disk; answers whether it did.
 */
export function writeWhole(path: string, text: string, still?: () => boolean): boolean {
  const partial = join(dirname(path), `.${basename(path)}.${process.pid}.partial`);
  try {
    writeFileSync(partial, text);
    if (still && !still()) {
      rmSync(partial, { force: true });
      return false;
    }
    renameSync(partial, path);
    return true;
  } catch (error) {
    rmSync(partial, { force: true });
    throw error;
  }
}

/**
 * Calls `onChange` with a file's name when the operating system says it changed, so a hand edit
 * applies at once and nothing is read while the files sit unchanged (PRD B21). The folder is
 * watched, not the files, because a whole write replaces the file.
 */
export function watchFiles(folder: string, names: readonly string[], onChange: (name: string) => void): FSWatcher | null {
  try {
    const watcher = watch(folder, (_event, name) => {
      // Some systems give no name; then every file is checked.
      for (const each of names) if (name === null || name === each) onChange(each);
    });
    watcher.on('error', () => watcher.close());
    return watcher;
  } catch {
    return null;
  }
}
