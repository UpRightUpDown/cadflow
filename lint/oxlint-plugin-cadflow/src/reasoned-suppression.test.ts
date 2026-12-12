import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { missingReason } from './reasoned-suppression.ts';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const comments = /\/\/([^\n]*)|\/\*([\s\S]*?)\*\//g;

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
      for (const match of readFileSync(join(root, file), 'utf8').matchAll(comments)) {
        const message = missingReason(match[1] ?? match[2] ?? '');
        if (message !== undefined) found.push(`${file}: ${match[0].slice(0, 80)}: ${message}`);
      }
    }
    expect(found).toEqual([]);
  });
});
