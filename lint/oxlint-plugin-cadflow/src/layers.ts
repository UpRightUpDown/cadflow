import { dirname, resolve } from 'node:path';

// The layers (PRD Q8). Each workspace may import only the ones listed: the layer below it and the
// shared packages. apps/desktop calls the runtime directly; outside control calls the runtime,
// never the toolkit. docs/internals/01_architecture.md explains why.
const allowed: Record<string, readonly string[]> = {
  desktop: ['control', 'runtime', 'contracts', 'ui'],
  control: ['runtime', 'contracts', 'ui'],
  runtime: ['toolkit', 'contracts', 'ui'],
  toolkit: ['contracts', 'ui'],
  testing: ['control', 'contracts'],
  ui: ['contracts'],
  contracts: [],
};

const workspacePattern = /[\\/](?:apps|packages)[\\/]([^\\/]+)[\\/]/g;

function workspaceOf(file: string): string | null {
  let name: string | null = null;
  for (const match of file.matchAll(workspacePattern)) name = match[1] ?? null;
  return name !== null && name in allowed ? name : null;
}

export function importProblem(file: string, source: string): string | null {
  const from = workspaceOf(file);
  if (from === null) return null;

  if (source.startsWith('.')) {
    const target = workspaceOf(resolve(dirname(file), source) + '/');
    if (target === null || target === from) return null;
    return `import ${target} by its package name (@cadflow/${target}/...), not by a relative path`;
  }

  const match = /^@cadflow\/([^/]+)/.exec(source);
  const target = match?.[1];
  if (target === undefined || target === from) return null;
  if (allowed[from]?.includes(target)) return null;
  return `${from} may not import from ${target}: a layer imports only the layer below it and the shared packages`;
}
