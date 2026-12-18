import { expect, it } from 'vitest';
import { jobs } from './ci.ts';

it('runs both halves of the tests on each platform and checks the site for shared or unknown changes', () => {
  for (const files of [[], ['package-lock.json'], ['new-input'], ['apps/docs/src/content/docs/packages/guides/start.mdoc'], ['packages/contracts/src/package.ts']]) {
    const plan = jobs(files);
    expect(plan.map(job => job.task)).toContain('docs');
    expect(plan.map(job => job.task)).toContain('static');
    for (const os of ['ubuntu-latest', 'windows-latest']) {
      expect(plan.filter(job => job.os === os).map(job => job.shard)).toEqual(['1/2', '2/2']);
    }
  }
});

it('skips only the work unrelated to the entire diff', () => {
  const code = 'apps/desktop/src/main/tabs.ts';
  const guide = 'apps/docs/src/content/docs/use/tabs.mdoc';
  expect(jobs([code]).map(job => job.task)).not.toContain('docs');
  expect(jobs([guide]).map(job => job.task)).toEqual(['docs']);
  expect(jobs([code, guide])).toEqual(jobs([]));
});
