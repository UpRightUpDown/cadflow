import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

// Each git command starts a process, which is slow on Windows.
const slow = 60_000;

let dir: string;
const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], { cwd: dir, encoding: 'utf8' });
const write = (file: string, text: string) => writeFileSync(join(dir, file), text);
const read = (file: string) => readFileSync(join(dir, file), 'utf8');

// Two files npm run docs makes, and the api changes.
const made = ['apps/docs/src/content/docs/packages/reference/types.mdoc', 'packages/api/llms.txt'];
const changes = 'apps/docs/src/content/docs/packages/changes.mdoc';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cadflow-merge-'));
  git('init', '-q', '-b', 'main');
  copyFileSync(join(import.meta.dirname, '..', '.gitattributes'), join(dir, '.gitattributes'));
  for (const file of [...made, changes]) mkdirSync(join(dir, file, '..'), { recursive: true });
  for (const file of made) write(file, '# Made\n\n- one\n');
  write(changes, '# Api changes\n\n## Unreleased\n\n- New: one.\n');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  const setup = spawnSync(process.execPath, [join(import.meta.dirname, 'merge-drivers.ts')], { cwd: dir, encoding: 'utf8' });
  if (setup.status !== 0) throw new Error(`merge-drivers.ts failed: ${setup.stderr}`);
}, slow);

afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Two branches that each add a line to every file, where the other adds its own. */
function branches() {
  git('checkout', '-q', '-b', 'other');
  for (const file of made) write(file, '# Made\n\n- one\n- theirs\n');
  write(changes, '# Api changes\n\n## Unreleased\n\n- New: one.\n- New: theirs.\n');
  git('commit', '-q', '-am', 'theirs');
  git('checkout', '-q', 'main');
  for (const file of made) write(file, '# Made\n\n- one\n- ours\n');
  write(changes, '# Api changes\n\n## Unreleased\n\n- New: one.\n- New: ours.\n');
  git('commit', '-q', '-am', 'ours');
}

it('merges the files npm run docs makes without a conflict, keeping this branch’s copy', () => {
  branches();
  const merge = git('merge', '-q', '--no-edit', 'other');
  expect([merge.status, merge.stdout + merge.stderr]).toEqual([0, expect.stringContaining('npm run docs')]);
  for (const file of made) expect(read(file)).toBe('# Made\n\n- one\n- ours\n');
}, slow);

it('keeps both branches’ lines in the api changes', () => {
  branches();
  expect(git('merge', '-q', '--no-edit', 'other').status).toBe(0);
  expect(read(changes)).toBe('# Api changes\n\n## Unreleased\n\n- New: one.\n- New: ours.\n- New: theirs.\n');
}, slow);
