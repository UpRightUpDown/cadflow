import { readFileSync, renameSync, rmSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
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

  constructor(path: string, header: string) {
    this.path = path;
    this.name = basename(path);
    this.#header = header;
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
   * Changes one value, keeping the person's comments and layout (Q6). `change` works out the edit
   * from the file's text as it is now. The new text replaces the file only if the file still holds
   * that text just before; if another save got there first, the edit is worked out again on top of
   * it, so neither is lost. Answers the new text.
   */
  update(change: (text: string) => { path: JSONPath; value: unknown; insertAt?: number }): string {
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = this.readText();
      const before = current ?? this.#header;
      const syntax = this.parse(before).problems[0];
      if (syntax) throw new Error(`${this.name} has a mistake on line ${syntax.line}. Fix it first.`);
      const { path, value, insertAt } = change(before);
      const edits = modify(before, path, value, {
        formattingOptions: { insertSpaces: true, tabSize: 2, eol: '\n' },
        isArrayInsertion: insertAt !== undefined,
      });
      const after = applyEdits(before, edits);
      if (writeWhole(this.path, after, () => this.readText() === current)) return after;
    }
    throw new Error(`${this.name} kept changing while cadflow saved it. Try again.`);
  }
}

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
