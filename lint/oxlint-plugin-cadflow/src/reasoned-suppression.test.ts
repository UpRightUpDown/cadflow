import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSync } from 'oxc-parser';
import { describe, expect, it } from 'vitest';
import { missingReason } from './reasoned-suppression.ts';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();

describe('reasoned-suppression', () => {
  it('flags a bare disable comment, which lint itself cannot see', () => {
    expect(missingReason(' eslint-disable ')).toBeDefined();
    expect(missingReason(' oxlint-disable-line')).toBeDefined();
    expect(missingReason(' oxlint-disable-line no-debugger -- a fixture')).toBeUndefined();
    expect(missingReason(' mail me@pending.dev')).toBeUndefined();
  });

  it('finds no suppression or @pending tag without a reason in the project', () => {
    const files = execFileSync('git', ['ls-files', '*.ts', '*.tsx', '*.js', '*.cjs', '*.mjs'], { cwd: root, encoding: 'utf8' })
      .split('\n')
      .filter((file) => file !== '' && !file.startsWith('lint/oxlint-plugin-cadflow/fixtures/'));
    const found: string[] = [];
    for (const file of files) {
      // A parser, so text inside a string is never read as a comment.
      for (const comment of parseSync(file, readFileSync(join(root, file), 'utf8')).comments) {
        const message = missingReason(comment.value);
        if (message !== undefined) found.push(`${file}:${comment.start}: ${comment.value.slice(0, 80)}: ${message}`);
      }
    }
    expect(found).toEqual([]);
  });
});
