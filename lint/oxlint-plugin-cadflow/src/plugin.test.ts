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
    expect(found.match(/measureDuringDragCall: null wedges/g)).toHaveLength(6);
    for (const line of [5, 8, 10, 13]) expect(found).not.toContain(`wedges.ts:${line}:`);
  });

  it('passes clean code', () => {
    expect(lines('clean.ts')).toEqual([]);
  });
});
