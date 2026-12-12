import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Runs the real oxlint with this plugin over the fixtures, so the rules are proven wired up, not
// only their logic.
const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, '..', 'fixtures');
const oxlint = join(here, '..', '..', '..', 'node_modules', 'oxlint', 'bin', 'oxlint');

function lint(): string {
  try {
    return execFileSync(
      process.execPath,
      [oxlint, '-c', join(fixtures, 'oxlintrc.json'), '--disable-nested-config', '--format', 'unix', fixtures],
      { encoding: 'utf8' },
    );
  } catch (error) {
    return (error as { stdout: string }).stdout;
  }
}

describe('oxlint-plugin-cadflow', () => {
  const output = lint();
  const lines = (file: string) => output.split('\n').filter((line) => line.includes(file));

  it('reports a layer reaching up', () => {
    expect(lines('reaches-up.ts').join('\n')).toMatch(/layer-imports/);
  });

  it('reports a type-only import that reaches up', () => {
    expect(lines('reaches-up-type.ts').join('\n')).toMatch(/layer-imports/);
  });

  it('reports an Onshape name outside the toolkit', () => {
    const names = lines('names-onshape.ts').join('\n');
    for (const name of ['webpackChunkNewton', 'CustomKeyboardShortcutsService', 'getActiveFeatureController']) {
      expect(names).toContain(`${name} is internal to Onshape`);
    }
  });

  it('lets the toolkit name Onshape and call nothing above it', () => {
    expect(lines('toolkit/src/page.ts')).toEqual([]);
  });

  it('reports a message that wedges an element, even in the toolkit', () => {
    const found = lines('toolkit/src/wedges.ts').join('\n');
    expect(found).toContain('GBTUniqueMatrixTransformOccurrences wedges');
    const flagged = [...found.matchAll(/wedges\.ts:(\d+):/g)].map((match) => Number(match[1]));
    expect(flagged).toEqual([1, 2, 3, 6, 9, 11, 12, 14, 15, 16]);
  });

  it('reports a suppression or @pending tag with no reason', () => {
    const found = lines('suppressions.ts').join('\n');
    const flagged = [...found.matchAll(/suppressions\.ts:(\d+):.*reasoned-suppression/g)].map((match) => Number(match[1])).toSorted((a, b) => a - b);
    expect(flagged).toEqual([1, 3, 5, 8, 14]);
  });

  it('reports a disable comment that names no rule, though it turns reasoned-suppression off', () => {
    expect(lines('unlimited-disable.ts').join('\n')).toMatch(/no-abusive-eslint-disable/);
  });

  it('passes clean code', () => {
    expect(lines('clean.ts')).toEqual([]);
  });
});
