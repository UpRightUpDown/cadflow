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
const dynamicImport = /(?<![\w$])import(?:\s|\/\*[\s\S]*?\*\/|(?:\/\/|<!--|-->).*)*\(/;

/**
 * Why host code cannot run, or null. Node answers an import() in a vm context with an error made
 * outside the context, which leads back to `process`, and a utility process cannot be given the
 * flag that would let cadflow answer it instead. The context makes no code from text, so an import()
 * can only be written in the code itself, where this finds it. A text that holds "import(" is
 * refused too, which costs little.
 */
export function hostCodeProblem(code: string): { message: string; line: number; column: number } | null {
  const found = dynamicImport.exec(code);
  if (!found) return null;
  const before = code.slice(0, found.index).split('\n');
  return { message: 'Host code cannot use import(). Bundle what it needs into the one file.', line: before.length, column: before.at(-1)!.length + 1 };
}
