/**
 * Host code as its host runs it: the body of a function, so its own directives apply, guarded, with
 * its first line still its first line.
 */
export function guardHostCode(code: string): string {
  return `try{(function(){${code}\n}).call(globalThis)}catch(error){__cadflowFailed(error)}`;
}
