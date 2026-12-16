import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import plugin from './plugin.ts';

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
  it('switches every rule on for the repo', () => {
    const config = JSON.parse(readFileSync(join(here, '..', '..', '..', '.oxlintrc.json'), 'utf8')) as {
      rules: Record<string, unknown>;
    };
    expect(Object.keys(plugin.rules).filter((rule) => config.rules[`cadflow/${rule}`] !== 'error')).toEqual([]);
  });

  const output = lint();
  const lines = (file: string) => output.split('\n').filter((line) => line.includes(file));
  // The lines of a file one rule reports, in order.
  const flagged = (file: string, rule: string) =>
    lines(file)
      .filter((line) => line.includes(`cadflow(${rule})`))
      .map((line) => Number(/:(\d+):\d+:/.exec(line)?.[1]));

  it('reports a layer reaching up', () => {
    expect(lines('reaches-up.ts').join('\n')).toMatch(/layer-imports/);
  });

  it('reports a type-only import that reaches up', () => {
    expect(lines('reaches-up-type.ts').join('\n')).toMatch(/layer-imports/);
  });

  it('reports an Onshape name outside the toolkit', () => {
    const names = lines('names-onshape.ts').join('\n');
    for (const name of ['webpackChunkNewton', 'CustomKeyboardShortcutsService', 'btTs', 'getXeApplication']) {
      expect(names).toContain(`${name} is internal to Onshape`);
    }
  });

  it('lets the toolkit name Onshape and call nothing above it', () => {
    expect(lines('toolkit/src/page.ts')).toEqual([]);
  });

  it('reports a message that wedges an element, even in the toolkit', () => {
    const found = lines('toolkit/src/wedges.ts').join('\n');
    expect(found).toContain('GBTUniqueMatrixTransformOccurrences wedges');
    const reported = [...found.matchAll(/wedges\.ts:(\d+):/g)].map((match) => Number(match[1]));
    expect(reported).toEqual([1, 2, 3, 6, 9, 11, 12, 14, 15, 16]);
  });

  it('reports a color that does not come from the tokens, in screen code only', () => {
    expect(flagged('desktop/src/colors.tsx', 'tokens-only')).toEqual([1, 2, 3, 4]);
    expect(flagged('ui/src/swatch.tsx', 'tokens-only')).toEqual([1]);
    expect(lines('toolkit/src/part-color.ts')).toEqual([]);
    expect(lines('colors.test.ts')).toEqual([]);
  });

  it("reports the system's title box on an element or a shared component", () => {
    expect(flagged('desktop/src/tooltips.tsx', 'tooltips-from-ui')).toEqual([6, 7]);
  });

  it('reports a Lucide icon drawn at any stroke but 1.75', () => {
    expect(flagged('desktop/src/icons.tsx', 'icon-stroke')).toEqual([5, 6]);
  });

  it('reports a file that passes on what another file defines', () => {
    expect(flagged('runtime/src/barrel.ts', 'no-barrel-files')).toEqual([1, 2, 3]);
  });

  it('reports faked input, except where the scenarios drive the app', () => {
    expect(flagged('desktop/src/fakes-input.ts', 'no-fake-input')).toEqual([3, 4, 5, 7, 8, 9]);
    expect(lines('testing/src/drives.ts')).toEqual([]);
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

  it('reports a fixed sleep in a test or scenario, and not a fake that answers late', () => {
    expect(flagged('waits.test.ts', 'no-wait-in-tests')).toEqual([1, 3, 5]);
    expect(flagged('polls.ts', 'no-wait-in-tests')).toEqual([2]);
    expect(flagged('runtime/src/waits.ts', 'no-wait-in-tests')).toEqual([]);
  });
});
