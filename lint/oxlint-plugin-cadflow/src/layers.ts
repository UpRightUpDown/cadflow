import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

// The layers. Each workspace may import only the ones listed: the layer below it and the
// shared packages. apps/desktop calls the runtime directly; outside control calls the runtime,
// never the toolkit. apps/docs/src/content/docs/contribute/internals/architecture/index.mdoc explains why. api is the types developers
// use, which `cadflow build` writes beside a package's source, and which the build scripts and the
// scenarios read for its examples. docs is the site, which only the build scripts read.
// client is what a paired program uses, and station is one: they reach cadflow only through the
// wire contracts, never its insides. agent is one too: the CAD tools an AI agent works with, which
// `cadflow mcp` only starts. featurescript turns text into data and HTML, which `cadflow featurescript`
// prints.
const allowed: Record<string, readonly string[]> = {
  desktop: ['control', 'runtime', 'contracts', 'ui'],
  docs: ['ui'],
  station: ['client', 'contracts', 'ui'],
  agent: ['client', 'contracts', 'api'],
  client: ['contracts'],
  control: ['agent', 'featurescript', 'runtime', 'contracts', 'ui', 'api'],
  runtime: ['toolkit', 'contracts', 'ui'],
  toolkit: ['contracts', 'ui'],
  testing: ['control', 'contracts', 'api'],
  ui: ['contracts'],
  contracts: [],
  api: [],
  featurescript: ['ui'],
};

// Single modules a workspace may import from a layer it may not otherwise reach. The scenarios
// read and build Onshape addresses with the toolkit's own reading of them, so there is one.
const allowedModules: Record<string, readonly string[]> = {
  testing: ['@cadflow/toolkit/onshape-address'],
};

// The workspace a file belongs to, from its path relative to the repo root, so a folder named
// "packages" deep inside a workspace is not mistaken for another workspace.
export function workspaceOf(file: string, root: string): string | null {
  const path = relative(root, file).replaceAll('\\', '/');
  const name = /^(?:apps|packages)\/([^/]+)(?:\/|$)/.exec(path)?.[1];
  return name !== undefined && name in allowed ? name : null;
}

const roots = new Map<string, string | null>();

// The nearest folder above a file whose package.json declares workspaces: the repo root.
export function repoRootOf(file: string): string | null {
  const dir = dirname(file);
  if (roots.has(dir)) return roots.get(dir) ?? null;
  let root: string | null = null;
  const manifest = resolve(dir, 'package.json');
  if (existsSync(manifest) && 'workspaces' in (JSON.parse(readFileSync(manifest, 'utf8')) as object)) {
    root = dir;
  } else if (dirname(dir) !== dir) {
    root = repoRootOf(dir);
  }
  roots.set(dir, root);
  return root;
}

export function importProblem(file: string, source: string, root: string): string | null {
  const from = workspaceOf(file, root);
  if (from === null) return null;

  if (source.startsWith('.')) {
    const target = workspaceOf(resolve(dirname(file), source), root);
    if (target === null || target === from) return null;
    return `import ${target} by its package name (@cadflow/${target}/...), not by a relative path`;
  }

  const target = /^@cadflow\/([^/]+)/.exec(source)?.[1];
  if (target === undefined || target === from) return null;
  if (allowed[from]?.includes(target) || allowedModules[from]?.includes(source)) return null;
  return `${from} may not import from ${target}: a layer imports only the layer below it and the shared packages`;
}
