// Works out which checks a change needs, from the list of files it touched. check-changed.ts runs
// the plan; CI ignores it and runs everything.

export interface Workspace {
  dir: string; // relative to the repo root, '.' for the root
  name: string;
  projects: string[]; // tsconfig files in the workspace
  dependsOn: string[]; // workspace package names it lists in its package.json
}

export interface Plan {
  everything: boolean;
  lint: string[];
  projects: string[];
  tests: string[];
  /** Whether a source of the generated api docs changed, so `npm run check:docs` must run. */
  docs: boolean;
}

const codeFile = /\.(ts|tsx|js|mjs|cjs)$/;
// A workspace's own config changes what its compiler sees, so it counts as touching the workspace.
const workspaceConfig = /(^|\/)(package\.json|tsconfig(\..+)?\.json)$/;
// What docs/api/reference.md, llms.txt and the manifest schema are made from (scripts/docs.ts).
const docsSource = /^(packages\/api\/|packages\/contracts\/src\/|docs\/api\/|scripts\/(api-|docs\.ts))/;
const sharedConfig =
  /^(package\.json|package-lock\.json|tsconfig\.json|tsconfig\.base\.json|\.oxlintrc\.json|vitest\.config\.ts)$/;

function owner(file: string, workspaces: Workspace[]): Workspace | undefined {
  const inWorkspace = workspaces
    .filter((w) => w.dir !== '.' && file.startsWith(`${w.dir}/`))
    .toSorted((a, b) => b.dir.length - a.dir.length)[0];
  return inWorkspace ?? workspaces.find((w) => w.dir === '.');
}

function withDependents(start: Set<Workspace>, workspaces: Workspace[]): Set<Workspace> {
  const result = new Set(start);
  let grew = true;
  while (grew) {
    grew = false;
    for (const w of workspaces) {
      if (result.has(w)) continue;
      if (w.dependsOn.some((name) => [...result].some((r) => r.name === name))) {
        result.add(w);
        grew = true;
      }
    }
  }
  return result;
}

// `deleted` lists changed files that no longer exist: they still decide what to typecheck, but
// there is nothing to lint or test.
export function planChecks(changed: string[], workspaces: Workspace[], deleted: string[] = []): Plan {
  const files = changed.map((f) => f.replaceAll('\\', '/'));
  const everything = files.some((f) => sharedConfig.test(f) || f.startsWith('lint/'));
  const code = files.filter((f) => codeFile.test(f));
  const gone = new Set(deleted.map((f) => f.replaceAll('\\', '/')));
  const present = code.filter((f) => !gone.has(f));

  const touched = new Set<Workspace>();
  for (const file of [...code, ...files.filter((f) => workspaceConfig.test(f))]) {
    const w = owner(file, workspaces);
    if (w) touched.add(w);
  }
  const projects = [...withDependents(touched, workspaces)]
    .toSorted((a, b) => workspaces.indexOf(a) - workspaces.indexOf(b))
    .flatMap((w) => w.projects.map((p) => (w.dir === '.' ? p : `${w.dir}/${p}`)));

  return { everything, lint: present, projects, tests: present, docs: files.some((f) => docsSource.test(f)) };
}
