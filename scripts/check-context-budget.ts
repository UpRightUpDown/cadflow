// The agent context budget: AGENTS.md may not grow unless a maintainer accepts it. CI sets
// CONTEXT_BUDGET_ACCEPTED when the PR has the "accepted-context-increase" label. The size is
// compared with AGENTS.md where this branch left origin/main, so a change that lands on main later
// is never counted against the branch.
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './run.ts';

const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

const before = Number(git('cat-file', '-s', `${git('merge-base', 'HEAD', 'origin/main')}:AGENTS.md`));
const now = statSync(join(root, 'AGENTS.md')).size;
console.log(`AGENTS.md: ${before} -> ${now} bytes${now > before ? ` (+${now - before})` : ''}`);

if (now > before && !process.env.CONTEXT_BUDGET_ACCEPTED) {
  console.error('The agent context grew. Shrink it, or have a maintainer add the "accepted-context-increase" label.');
  process.exit(1);
}
