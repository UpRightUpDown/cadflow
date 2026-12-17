// Lint, types and the tests this branch's changes reach, then the checks that look at the whole
// repo. Agents run this before each commit; CI runs everything (npm run check).
import { execFileSync, spawnSync } from 'node:child_process';
import { root } from './run.ts';

const npm = (...args: string[]) => spawnSync('npm', args, { cwd: root, stdio: 'inherit', shell: true }).status === 0;
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);

let changed: string[];
try {
  const [base] = git('merge-base', 'origin/main', 'HEAD');
  changed = [...git('diff', '--name-only', base!), ...git('ls-files', '--others', '--exclude-standard')];
} catch {
  console.error('No origin/main to compare with. Run `git fetch origin main` first.');
  process.exit(1);
}

let ok = npm('run', 'lint');
ok = npm('run', 'typecheck') && ok;
ok = npm('exec', '--', 'vitest', 'run', '--changed', 'origin/main', '--passWithNoTests') && ok;
ok = npm('run', 'check:docs') && ok;
ok = npm('run', 'check:budget') && ok;
ok = npm('run', 'check:prose') && ok;
// The site takes a build, so it is checked only when something it is made from changed: its own
// files, the sources of its package reference, the design tokens or the icon.
const siteSources = ['apps/docs/', 'packages/api/cadflow.d.ts', 'packages/contracts/src/', 'scripts/docs.ts', 'scripts/api-', 'packages/ui/src/tokens.css', 'build/icon.png', 'scripts/check-site.ts'];
if (changed.some((file) => siteSources.some((source) => file.startsWith(source)))) ok = npm('run', 'check:site') && ok;
ok = npm('run', 'check:unused') && ok;

process.exit(ok ? 0 : 1);
