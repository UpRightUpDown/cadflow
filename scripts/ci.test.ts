import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { jobs } from './ci.ts';
import { root } from './run.ts';

it('runs both halves of the tests on each platform and checks the site for shared or unknown changes', () => {
  for (const files of [
    [],
    ['package-lock.json'],
    ['new-input'],
    ['apps/docs/src/content/docs/packages/guides/start.mdoc'],
    ['apps/docs/src/content/docs/packages/changes.mdoc'],
    ['packages/contracts/src/package.ts'],
  ]) {
    const plan = jobs(files);
    expect(plan).toContainEqual({ task: 'docs', os: 'ubuntu-24.04-arm', docsOnly: false });
    expect(plan.map((job) => job.task)).toContain('static');
    for (const os of ['ubuntu-latest', 'windows-latest']) {
      expect(plan.filter((job) => job.os === os).map((job) => job.shard)).toEqual(['1/2', '2/2']);
    }
  }
});

it('skips only the work unrelated to the entire diff', () => {
  const code = 'apps/desktop/src/main/tabs.ts';
  const guide = 'apps/docs/src/content/docs/use/tabs.mdoc';
  expect(jobs([code])).toEqual(jobs([]).filter((job) => job.task !== 'docs'));
  for (const docs of [[guide], ['README.md']]) {
    expect(jobs(docs)).toEqual([{ task: 'docs', os: 'ubuntu-24.04-arm', docsOnly: true }]);
  }
  expect(jobs([code, guide])).toEqual(jobs([]));
});

// CI runs the parts of npm run check as separate jobs, so a check added to it alone would never run there.
it('runs every part of npm run check in CI', () => {
  const scripts = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
  expect(scripts.check).toBe('npm run check:static && npm test && npm run check:content');
  const workflow = readFileSync(join(root, '.github/workflows/check.yml'), 'utf8');
  for (const step of ['npm run check:static', 'npm test -- --shard=', 'npm run check:content']) expect(workflow).toContain(step);
});
