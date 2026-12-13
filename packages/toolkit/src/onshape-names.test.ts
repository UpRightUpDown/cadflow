import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Each toolkit function runs in the page on its own, so each that takes names holds its own copy of
// the rule that finds one item by id or name. The copies must stay one rule.
const holders = ['onshape-changes.ts', 'onshape-view.ts', 'onshape-page.ts', 'onshape-document.ts'];
const ruleIn = (file: string) => {
  const text = readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const start = text.indexOf('  // One item a package names:');
  const end = text.indexOf('\n  };\n', text.indexOf('const oneNamed', start));
  return start === -1 || end === -1 ? null : text.slice(start, end);
};

describe('the rule that finds what a package names', () => {
  it('is the same in every toolkit function that takes names', () => {
    const [first, ...rest] = holders.map(ruleIn);
    expect(first).toContain('const oneNamed');
    for (const [i, rule] of rest.entries()) expect({ file: holders[i + 1], rule }).toEqual({ file: holders[i + 1], rule: first });
  });
});
