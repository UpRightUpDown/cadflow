import type { Frame } from '@cadflow/contracts/page';

// A package's code as cadflow runs it, in a tab or in its host: wrapped in a guard that keeps its
// first line its first line, and the places its errors' stacks name, read back as the file counts
// them. The main process checks code in the same form before it runs anywhere.

const guardStarts = { page: 'try{(function(){', host: '(() => {try{(function(){' };

/**
 * The page code as a tab runs it: the body of a function, so its own directives such as "use strict"
 * apply, guarded, with its first line still its first line.
 */
export function guardCode(code: string): string {
  return `${guardStarts.page}${code}\n}).call(globalThis)}catch(error){__cadflowRaw.failed(String(error && error.message || error), String(error && error.stack || ''))}`;
}

/**
 * Host code as its host runs it: a function that runs the code as the body of a function, so its own
 * directives apply, guarded, with its first line still its first line.
 */
export function guardHostCode(code: string): string {
  return `${guardStarts.host}${code}\n}).call(globalThis)}catch(error){__cadflowFailed(error)}})`;
}

/** The address a tab runs a package's page code under, which its errors' stacks name. */
export const codeUrl = (pkg: { id: string; file: string }) => `cadflow-package://${pkg.id}/${encodeURIComponent(pkg.file.split(/[\\/]/).at(-1) ?? 'page.js')}`;

/**
 * The places in a package's code file that a stack names, top first, as the file counts them: the
 * guard put before its first line is taken off again, and so are its own lines after the code's.
 * `file` is the name the code ran under. A place with no column, as a syntax error names it, is
 * read as column 1.
 */
export function framesOf(stack: string, file: string, code?: string, guard: keyof typeof guardStarts = 'page'): Frame[] {
  const escaped = file.replaceAll(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const last = code === undefined ? Infinity : code.split('\n').length;
  const start = guardStarts[guard].length;
  return [...stack.matchAll(new RegExp(`${escaped}:(\\d+)(?::(\\d+))?`, 'g'))]
    .map((found) => ({ line: Number(found[1]), column: Number(found[2] ?? 1) }))
    .filter((frame) => frame.line >= 1 && frame.line <= last)
    .slice(0, 20)
    .map(({ line, column }) => ({ line, column: line === 1 ? Math.max(1, column - start) : Math.max(1, column) }));
}

// The word import, then anything a script may put before its "(": spaces, line breaks and
// comments, including the <!-- and --> ones. Only a longer name, such as reimport, does not count:
// a dot before it may be a spread, as in ...import(x).
const importWord = /(?<![\w$])import/g;
const lineCommentStarts = ['//', '<!--', '-->'];

// Where the code holds an import(), or -1. Every import is read, even one in a string or a comment,
// so text that opens a comment cannot hide the import() after it. A place that one import's search
// passed without reaching a "(" leads nowhere for the next either, so each place is passed once and
// a package cannot make the search slow. Where comments end is found only once a comment needs it.
function importCallAt(code: string): number {
  let passed: Uint8Array | undefined;
  let blockEnds: Int32Array | undefined;
  let lineEnds: Int32Array | undefined;
  for (const word of code.matchAll(importWord)) {
    passed ??= new Uint8Array(code.length);
    let at = word.index + 'import'.length;
    while (at < code.length && !passed[at]) {
      passed[at] = 1;
      if (code.startsWith('/*', at)) {
        blockEnds ??= placesWhere(code, (place) => code.startsWith('*/', place));
        const end = firstFrom(blockEnds, at + 2);
        at = end === undefined ? code.length : end + 2;
      } else if (lineCommentStarts.some((start) => code.startsWith(start, at))) {
        lineEnds ??= placesWhere(code, (place) => '\n\r\u2028\u2029'.includes(code[place]!));
        at = firstFrom(lineEnds, at) ?? code.length;
      } else if (/\s/.test(code[at]!)) at += 1;
      else break;
    }
    if (code[at] === '(') return word.index;
  }
  return -1;
}

// The places in the code where `holds` is true, in order.
function placesWhere(code: string, holds: (place: number) => boolean): Int32Array {
  let count = 0;
  for (let place = 0; place < code.length; place++) if (holds(place)) count++;
  const places = new Int32Array(count);
  for (let place = 0, next = 0; place < code.length; place++) if (holds(place)) places[next++] = place;
  return places;
}

// The first of the sorted places at or after `from`.
function firstFrom(places: Int32Array, from: number): number | undefined {
  let low = 0;
  let high = places.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (places[middle]! < from) low = middle + 1;
    else high = middle;
  }
  return places[low];
}

/**
 * Why host code cannot run, or null. Node answers an import() in a vm context with an error made
 * outside the context, which leads back to `process`, and a utility process cannot be given the
 * flag that would let cadflow answer it instead. The context makes no code from text, so an import()
 * can only be written in the code itself, where this finds it. A text that holds "import(" is
 * refused too, which costs little.
 */
export function hostCodeProblem(code: string): { message: string; line: number; column: number } | null {
  const at = importCallAt(code);
  if (at < 0) return null;
  const before = code.slice(0, at).split('\n');
  return { message: 'Host code cannot use import(). Bundle what it needs into the one file.', line: before.length, column: before.at(-1)!.length + 1 };
}
