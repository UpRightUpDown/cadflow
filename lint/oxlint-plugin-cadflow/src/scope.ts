import { repoRootOf, workspaceOf } from './layers.ts';

// The workspace a linted file belongs to, or null outside apps/ and packages/.
export function workspaceOfFile(file: string): string | null {
  const root = repoRootOf(file);
  return root === null ? null : workspaceOf(file, root);
}

export const isTest = (file: string) => /\.test\.tsx?$/.test(file);
