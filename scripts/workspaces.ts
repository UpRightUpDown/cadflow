import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Workspace } from './plan-checks.ts';

// The repo root and every workspace under apps/, packages/ and lint/, with its tsconfig files.
export function listWorkspaces(root: string): Workspace[] {
  const dirs = ['.'];
  for (const group of ['apps', 'packages', 'lint']) {
    const groupDir = join(root, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir, { withFileTypes: true })) {
      if (entry.isDirectory() && existsSync(join(groupDir, entry.name, 'package.json'))) {
        dirs.push(`${group}/${entry.name}`);
      }
    }
  }
  return dirs.map((dir) => {
    const manifest = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')) as {
      name: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const deps = { ...manifest.dependencies, ...manifest.devDependencies };
    return {
      dir,
      name: manifest.name,
      projects: readdirSync(join(root, dir)).filter((f) => /^tsconfig(\..+)?\.json$/.test(f) && f !== 'tsconfig.base.json'),
      dependsOn: Object.keys(deps).filter((d) => d.startsWith('@cadflow/')),
    };
  });
}

export function allProjects(root: string): string[] {
  return listWorkspaces(root).flatMap((w) => w.projects.map((p) => (w.dir === '.' ? p : `${w.dir}/${p}`)));
}
