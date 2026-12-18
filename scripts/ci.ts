import { execFileSync } from 'node:child_process';

interface Job {
  task: 'static' | 'docs' | 'test';
  os: string;
  shard?: string;
  docsOnly?: boolean;
}

export function jobs(files: string[]): Job[] {
  // The desktop app embeds the package guides and API changes. Unknown and mixed inputs
  // get the same checks as main, including when a diff is empty or unavailable.
  const docsOnly = files.length > 0 && files.every((file) => file === 'README.md' || /^apps\/docs\/src\/content\/docs\/(?!packages\/).+\.mdoc$/.test(file));
  const appOnly = files.length > 0 && files.every((file) => /^(apps\/(desktop|station)|packages\/(client|control|toolkit))\/src\//.test(file));
  const plan: Job[] = [];
  if (!appOnly) plan.push({ task: 'docs', os: 'ubuntu-24.04-arm', docsOnly });
  if (!docsOnly) {
    plan.push({ task: 'static', os: 'ubuntu-24.04-arm' });
    for (const os of ['ubuntu-latest', 'windows-latest']) {
      for (const shard of ['1/2', '2/2']) plan.push({ task: 'test', os, shard });
    }
  }
  return plan;
}

if (import.meta.main) {
  let files: string[] = [];
  if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
    try {
      // The first parent of GitHub's test merge is the base. Include both sides of a rename.
      files = execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD'], { encoding: 'utf8' }).split('\0').filter(Boolean);
    } catch {
      console.warn('Could not read the PR diff. Running every check.');
    }
  }
  console.log(`matrix=${JSON.stringify({ include: jobs(files) })}`);
}
