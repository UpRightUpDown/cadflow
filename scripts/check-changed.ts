// Formatting, lint, types and the tests this branch's changes reach, then the checks that look at
// the whole repo. Agents run this before each commit. CI selects whole jobs for a PR.
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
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

// Formatting of the changed files. A new formatter setting or version can reformat files the branch
// never touched, and paths past Windows' 32,767-character command line do not fit, so either checks
// the whole repo. oxfmt skips the files it ignores or cannot format.
const oxfmt = join(root, 'node_modules', 'oxfmt', 'bin', 'oxfmt');
const formatter = ['.oxfmtrc.jsonc', 'package.json', 'package-lock.json'];
const paths = changed.some((file) => formatter.includes(file)) || changed.join(' ').length >= 30_000 ? [] : changed;
let ok = spawnSync(process.execPath, [oxfmt, '--check', '--no-error-on-unmatched-pattern', ...paths], { cwd: root, stdio: 'inherit' }).status === 0;
ok = npm('run', 'lint') && ok;
ok = npm('run', 'typecheck') && ok;
ok = npm('exec', '--', 'vitest', 'run', '--changed', 'origin/main', '--passWithNoTests') && ok;
ok = npm('run', 'check:docs') && ok;
ok = npm('run', 'check:budget') && ok;
ok = npm('run', 'check:prose') && ok;
// The site takes a build, so it is checked only when something it is made from changed: its own
// files, the sources of its package reference, the design tokens or the icon.
const siteSources = [
  'apps/docs/',
  'packages/api/',
  'packages/contracts/src/',
  'scripts/docs.ts',
  'scripts/api-',
  'packages/ui/src/tokens.css',
  'build/icon.png',
  'scripts/check-site.ts',
];
if (changed.some((file) => siteSources.some((source) => file.startsWith(source)))) ok = npm('run', 'check:site') && ok;
ok = npm('run', 'check:unused') && ok;

process.exit(ok ? 0 : 1);
