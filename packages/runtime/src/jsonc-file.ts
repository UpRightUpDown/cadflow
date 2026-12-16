import { readFileSync, renameSync, rmSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { hostname } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { applyEdits, findNodeAtLocation, modify, parseTree, type JSONPath, type Node, type ParseError, type ParseErrorCode } from 'jsonc-parser';
import type { Problem } from '@cadflow/contracts/operations';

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
 * One of the person's files in the user folder, written as JSON with comments. Reading
 * never throws: a mistake becomes a problem with its line, and as much of the file as can be read
 * is used. Writes are whole or not at all.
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

  /** Parses the file's text. `then` says, after each mistake, what cadflow does about it. */
  parse(text: string | null, then = 'The rest of the file is in use.'): { root: Node | undefined; problems: Problem[]; lineOf: (offset: number) => number } {
    const lineOf = (offset: number) => (text ?? '').slice(0, offset).split(/\r\n|\r|\n/).length;
    if (text === null) return { root: undefined, problems: [], lineOf };
    const errors: ParseError[] = [];
    const root = parseTree(text, errors, { allowTrailingComma: true, disallowComments: false });
    const problems = errors.map(({ error, offset }) => ({
      file: this.name,
      line: lineOf(offset),
      message: `On this line ${mistakes[error] ?? 'the JSON cannot be read'}. ${then}`,
    }));
    return { root, problems, lineOf };
  }

  /**
   * Changes the file, keeping the person's comments and layout. `change` works out the edits from
   * the file's text as it is now, and they are saved together or not at all. cadflows sharing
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
          if (value === undefined) {
            after = remove(after, path);
            continue;
          }
          const edits = modify(after, path, value, {
            formattingOptions: { insertSpaces: true, tabSize: 2, eol: '\n' },
            isArrayInsertion: insertAt !== undefined,
          });
          after = applyEdits(after, edits);
        }
        // Whatever the edit, the person's file is never replaced with one that cannot be read.
        if (this.parse(after).problems.length > 0) throw new Error(`cadflow could not change ${this.name} without breaking it. Nothing was saved.`);
        if (writeWhole(this.path, after, { still: () => this.readText() === current })) return after;
      }
      throw new Error(`${this.name} kept changing while cadflow saved it. Try again.`);
    });
  }

  #locked<T>(save: () => T): T {
    const lock = join(dirname(this.path), `.${this.name}.lock`);
    const owner = JSON.stringify({ pid: process.pid, host: hostname(), since: new Date().toISOString() });
    // A lock is never taken from its holder: whether a holder is gone cannot be known for sure,
    // and guessing wrong loses a save. A cadflow that stops in the moment it holds one leaves it
    // for a person to delete, and the next save says which file.
    const until = Date.now() + this.#lockWait;
    while (!take(lock, owner)) {
      if (Date.now() >= until) throw new Error(`Another cadflow is saving ${this.name}. If no other cadflow is open, delete ${lock}.`);
      // A save takes a few milliseconds. The wait blocks the main process, so it is kept short.
      Atomics.wait(pause, 0, 0, 10);
    }
    try {
      return save();
    } finally {
      // Retried, because Windows refuses to delete a file another program has open for a moment.
      rmSync(lock, { force: true, maxRetries: 5, retryDelay: 20 });
    }
  }
}

// Creates the lock if no one holds it, and answers whether this process now does.
function take(lock: string, owner: string): boolean {
  try {
    writeFileSync(lock, owner, { flag: 'wx' });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
}

// Takes one entry out of a list, or one property out of an object, with the comma between it and
// its neighbor. jsonc-parser's own removal leaves a stray character, or a lone comma, behind in
// some layouts. Only the entry and one comma go: its own, or for a last entry without one, the
// comma before it. Every comment stays, and a line left holding nothing is taken out.
function remove(text: string, path: JSONPath): string {
  const root = parseTree(text, [], { allowTrailingComma: true });
  const parent = root && (path.length > 1 ? findNodeAtLocation(root, path.slice(0, -1)) : root);
  const siblings = parent?.children ?? [];
  const key = path.at(-1);
  const index =
    parent?.type === 'array' ? (key as number) : siblings.findIndex((property) => property.children?.[0]?.value === key);
  const item = siblings[index];
  if (!item) return text;
  const previous = siblings[index - 1];
  let end = item.offset + item.length;
  const after = significant(text, end);
  let comma: number | null = text[after] === ',' ? after : null;
  if (comma === null && previous) {
    const before = significant(text, previous.offset + previous.length);
    if (text[before] === ',') comma = before;
  }
  // A comma right after the entry goes with it. An entry alone at the start of its line also takes
  // the spaces after it, so a comment there keeps its place.
  if (comma === end) {
    end++;
    comma = null;
  }
  if (text.slice(lineStart(text, item.offset), item.offset).trim() === '') while (text[end] === ' ' || text[end] === '\t') end++;
  const cuts: [number, number][] = [[item.offset, end]];
  if (comma !== null) cuts.push([comma, comma + 1]);
  let result = text;
  for (const [start, stop] of cuts.toSorted((a, b) => b[0] - a[0])) {
    result = result.slice(0, start) + result.slice(stop);
    result = withoutEmptyLine(result, start);
  }
  return result;
}

// The offset of the first character from `from` on that is not a space, a line break or a comment.
function significant(text: string, from: number): number {
  let i = from;
  for (;;) {
    while (i < text.length && /\s/.test(text[i]!)) i++;
    if (text.startsWith('//', i)) {
      i = lineEnd(text, i);
    } else if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      return i;
    }
  }
}

// Lines end at \n, \r\n or a lone \r, as JSONC allows.
function lineStart(text: string, at: number): number {
  return Math.max(text.lastIndexOf('\n', at - 1), text.lastIndexOf('\r', at - 1)) + 1;
}

function lineEnd(text: string, at: number): number {
  const found = /[\r\n]/.exec(text.slice(at));
  return found ? at + found.index : text.length;
}

// Takes out the line holding `at` when only spaces are left on it.
function withoutEmptyLine(text: string, at: number): string {
  const start = lineStart(text, at);
  const end = lineEnd(text, at);
  if (start === 0 || end === text.length || text.slice(start, end).trim() !== '') return text;
  const breakLength = text.startsWith('\r\n', end) ? 2 : 1;
  return text.slice(0, start) + text.slice(end + breakLength);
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
 * `mode` sets the new file's permissions where the system has them.
 */
export function writeWhole(path: string, text: string, options: { still?: () => boolean; mode?: number } = {}): boolean {
  const { still, mode } = options;
  const partial = join(dirname(path), `.${basename(path)}.${process.pid}.partial`);
  try {
    writeFileSync(partial, text, mode === undefined ? undefined : { mode });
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
 * applies at once and nothing is read while the files sit unchanged. The folder is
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
