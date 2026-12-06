// The agent context budget: AGENTS.md and the plain-text api file for agents may not grow unless a
// maintainer accepts it. CI sets CONTEXT_BUDGET_ACCEPTED when the PR has the
// "accepted-context-increase" label. Sizes are compared with the same files on origin/main.
import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './run.ts';

const budgeted = ['AGENTS.md', 'docs/api/llms.txt'];

function sizeOnMain(file: string): number | null {
  try {
    const size = execFileSync('git', ['cat-file', '-s', `origin/main:${file}`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return Number(size.trim());
  } catch {
    return null;
  }
}

let grew = false;
for (const file of budgeted) {
  const path = join(root, file);
  if (!existsSync(path)) continue;
  const now = statSync(path).size;
  const before = sizeOnMain(file);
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
