// Lint, types and tests for only what this branch changed against origin/main, committed or not,
// then the whole-repo checks. Agents run this; CI runs everything (npm run check).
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

// These ask about the whole repo, not the changed files: the docs are made from sources across
// packages, a change anywhere can leave an export unused, and the budget weighs AGENTS.md.
const npm = (name: string) => spawnSync('npm', ['run', name], { cwd: root, stdio: 'inherit', shell: true }).status === 0;
const script = (file: string, ...args: string[]) =>
  spawnSync(process.execPath, [join(root, 'scripts', file), ...args], { cwd: root, stdio: 'inherit' }).status === 0;
ok = script('docs.ts', '--check') && ok;
ok = script('check-context-budget.ts') && ok;
ok = npm('check:prose') && ok;
// The site takes a build, so it is checked only when something it is made from changed: its own
// files, the sources of its package reference, the design tokens or the icon.
const siteSources = ['apps/docs/', 'packages/api/cadflow.d.ts', 'packages/contracts/src/', 'scripts/docs.ts', 'scripts/api-', 'packages/ui/src/tokens.css', 'build/icon.png', 'scripts/check-site.ts'];
if (changed.some((file) => siteSources.some((source) => file.startsWith(source)))) ok = npm('check:site') && ok;
ok = runBin('knip', ['--no-progress']) && ok;

process.exit(ok ? 0 : 1);
