// Lint, types and tests for only what this branch changed against origin/main, committed or not.
// Agents run this; CI runs everything (npm run check).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { planChecks } from './plan-checks.ts';
import { root, runBin, typecheck } from './run.ts';
import { allProjects, listWorkspaces } from './workspaces.ts';

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);

let base: string;
try {
  base = git('merge-base', 'origin/main', 'HEAD')[0] ?? 'origin/main';
} catch {
  console.error('No origin/main to compare with. Run `git fetch origin main` first.');
  process.exit(1);
}

const changed = [
  ...new Set([
    ...git('diff', '--name-only', '--no-renames', base),
    ...git('ls-files', '--others', '--exclude-standard'),
  ]),
];

if (changed.length === 0) {
  console.log('Nothing changed against origin/main.');
  process.exit(0);
}

const deleted = changed.filter((file) => !existsSync(join(root, file)));
const plan = planChecks(changed, listWorkspaces(root), deleted);
let ok = true;

if (plan.everything) {
  console.log('Shared config or lint rules changed: checking everything.');
  ok = runBin('oxlint', []) && ok;
  ok = typecheck(allProjects(root)) && ok;
  ok = runBin('vitest', ['run']) && ok;
} else {
  if (plan.lint.length > 0) ok = runBin('oxlint', plan.lint) && ok;
  ok = typecheck(plan.projects) && ok;
  if (plan.tests.length > 0) ok = runBin('vitest', ['related', '--run', '--passWithNoTests', ...plan.tests]) && ok;
}

if (plan.everything || plan.docs) {
  ok = spawnSync(process.execPath, [join(root, 'scripts/docs.ts'), '--check'], { cwd: root, stdio: 'inherit' }).status === 0 && ok;
}

// Unused code is a whole-project question: a change in one file can leave an export elsewhere unused.
ok = runBin('knip', ['--no-progress']) && ok;

process.exit(ok ? 0 : 1);
