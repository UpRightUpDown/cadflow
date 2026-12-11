// The agent context budget: AGENTS.md may not grow unless a maintainer accepts it. The api's
// llms.txt is left out: it is made from doc comments and grows with every api a package gets.
// CI sets CONTEXT_BUDGET_ACCEPTED when the PR has the "accepted-context-increase" label. Sizes are
// compared with the same file where this branch left origin/main, so a change that lands on main
// later is never counted against the branch.
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './run.ts';

const budgeted = ['AGENTS.md'];

function git(args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

const base = git(['merge-base', 'HEAD', 'origin/main']);

function sizeAtBase(file: string): number | null {
  try {
    return Number(git(['cat-file', '-s', `${base}:${file}`]));
  } catch {
    return null;
  }
}

let grew = false;
for (const file of budgeted) {
  const path = join(root, file);
  if (!existsSync(path)) continue;
  const now = statSync(path).size;
  const before = sizeAtBase(file);
  if (before === null) {
    console.log(`${file}: ${now} bytes (new)`);
  } else if (now > before) {
    console.log(`${file}: ${before} -> ${now} bytes (+${now - before})`);
    grew = true;
  } else {
    console.log(`${file}: ${before} -> ${now} bytes`);
  }
}

if (grew && !process.env.CONTEXT_BUDGET_ACCEPTED) {
  console.error('The agent context grew. Shrink it, or have a maintainer add the "accepted-context-increase" label.');
  process.exit(1);
}
