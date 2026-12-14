import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const root = join(import.meta.dirname, '..');

// Runs a tool from node_modules/.bin in the repo root and reports whether it passed.
export function runBin(bin: string, args: string[]): boolean {
  const command = process.platform === 'win32' ? `${bin}.cmd` : bin;
  const result = spawnSync(join(root, 'node_modules', '.bin', command), args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  return result.status === 0;
}

export function typecheck(projects: string[]): boolean {
  let ok = true;
  for (const project of projects) {
    console.log(`types: ${project}`);
    // Astro writes a site's types into .astro/, which git ignores, so a fresh checkout makes them first.
    const site = dirname(project);
    if (existsSync(join(root, site, 'astro.config.ts')) && !runBin('astro', ['sync', '--root', site])) ok = false;
    ok = runBin('tsc', ['-p', project]) && ok;
  }
  return ok;
}
