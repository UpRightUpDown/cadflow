import { describe, expect, it } from 'vitest';
import { mergeJson, mergeText, printable, unifiedDiff } from './three-way.ts';

const lines = (...each: string[]) => each.map((line) => `${line}\n`).join('');

describe('mergeText', () => {
  const base = lines('a', 'b', 'c', 'd', 'e', 'f', 'g');

  it('keeps your change and takes theirs when they touch different lines', () => {
    const mine = lines('a', 'B', 'c', 'd', 'e', 'f', 'g');
    const theirs = lines('a', 'b', 'c', 'd', 'e', 'F', 'g', 'h');
    expect(mergeText(base, mine, theirs)).toBe(lines('a', 'B', 'c', 'd', 'e', 'F', 'g', 'h'));
  });

  it('takes a change both made the same way once', () => {
    const both = lines('a', 'b', 'C', 'd', 'e', 'f', 'g');
    expect(mergeText(base, both, both)).toBe(both);
  });

  it('refuses changes to the same lines, and to lines next to each other', () => {
    expect(mergeText(base, lines('a', 'b', 'mine', 'd', 'e', 'f', 'g'), lines('a', 'b', 'theirs', 'd', 'e', 'f', 'g'))).toBeNull();
    expect(mergeText(base, lines('a', 'b', 'C', 'd', 'e', 'f', 'g'), lines('a', 'b', 'c', 'D', 'e', 'f', 'g'))).toBeNull();
  });

  it('refuses two different additions at the same place', () => {
    expect(mergeText(base, lines('a', 'mine', 'b', 'c', 'd', 'e', 'f', 'g'), lines('a', 'theirs', 'b', 'c', 'd', 'e', 'f', 'g'))).toBeNull();
  });

  it('takes a deletion of lines the other side left alone', () => {
    expect(mergeText(base, lines('a', 'b', 'c', 'd', 'e', 'f', 'G'), lines('a', 'd', 'e', 'f', 'g'))).toBe(lines('a', 'd', 'e', 'f', 'G'));
  });

  it('keeps each line ending as written', () => {
    expect(mergeText('a\r\nb\r\nc\r\nd', 'A\r\nb\r\nc\r\nd', 'a\r\nb\r\nc\r\nD')).toBe('A\r\nb\r\nc\r\nD');
  });

  it('never joins a last line with no ending to a line added after it', () => {
    expect(mergeText('a\n// note', 'a\n// note\nrun()\n', 'x\n// note')).toBeNull();
    expect(mergeText('a\nb\nc\n// note', 'a\nb\nc\n// note\nrun()\n', 'x\nb\nc\n// note')).toBe('x\nb\nc\n// note\nrun()\n');
  });

  it('merges across line endings a checkout changed, in your file\'s endings', () => {
    expect(mergeText('a\r\nb\r\nc\r\nd\r\n', 'A\r\nb\r\nc\r\nd\r\n', 'a\nb\nc\nD\n')).toBe('A\r\nb\r\nc\r\nD\r\n');
    expect(mergeText('a\nb\nc\nd\n', 'A\nb\nc\nd\n', 'a\r\nb\r\nc\r\nD\r\n')).toBe('A\nb\nc\nD\n');
  });

  it('merges files with no base, as when both sides add the same file, only when they agree', () => {
    expect(mergeText('', 'x\n', 'x\n')).toBe('x\n');
    expect(mergeText('', 'x\n', 'y\n')).toBeNull();
  });
});

describe('mergeJson', () => {
  const base = '{\n  "name": "acme",\n  "version": "1.0.0",\n  "cadflow": { "source": "src/index.ts" }\n}\n';

  it("keeps the copy's new name and takes the original's new version on the next line", () => {
    const mine = '{\n  "name": "mine",\n  "version": "1.0.0",\n  "cadflow": { "source": "src/index.ts" }\n}\n';
    const theirs = '{\n  "name": "acme",\n  "version": "1.1.0",\n  "cadflow": { "source": "src/index.ts", "asks": { "data": true } }\n}\n';
    expect(JSON.parse(mergeJson(base, mine, theirs)!)).toEqual({ name: 'mine', version: '1.1.0', cadflow: { source: 'src/index.ts', asks: { data: true } } });
  });

  it('leaves the keys that are yours, whatever either side did to them', () => {
    const mine = base.replace('1.0.0', '5.0.0');
    const theirs = base.replace('1.0.0', '1.1.0').replace('"src/index.ts"', '"src/main.ts"');
    expect(JSON.parse(mergeJson(base, mine, theirs, [['version']])!)).toMatchObject({ version: '5.0.0', cadflow: { source: 'src/main.ts' } });
    expect(mergeJson(base, base, theirs, [['version']])).not.toContain('1.1.0');
  });

  it('writes what it adds in your line endings', () => {
    const theirs = base.replace('"version": "1.0.0",', '"version": "1.0.0",\n  "license": "MIT",');
    expect(mergeJson(base, base.replaceAll('\n', '\r\n'), theirs)).not.toMatch(/[^\r]\n/);
  });

  it('refuses a key both changed differently', () => {
    const mine = base.replace('1.0.0', '2.0.0');
    const theirs = base.replace('1.0.0', '1.1.0');
    expect(mergeJson(base, mine, theirs)).toBeNull();
  });
});

describe('unifiedDiff', () => {
  it('marks a last line with no ending, as diff -u does', () => {
    expect(unifiedDiff('a\n// end', 'a\n// end\nb\n')).toBe('@@ -1,2 +1,3 @@\n a\n-// end\n\\ No newline at end of file\n+// end\n+b\n');
  });

  it('shows changed lines with three lines around them', () => {
    const before = lines('1', '2', '3', '4', '5', '6', '7', '8', '9');
    const after = lines('1', '2', '3', '4', 'five', '6', '7', '8', '9');
    expect(unifiedDiff(before, after)).toBe(['@@ -2,7 +2,7 @@', ' 2', ' 3', ' 4', '-5', '+five', ' 6', ' 7', ' 8', ''].join('\n'));
  });

  it('starts a new file at line 0', () => {
    expect(unifiedDiff('', 'a\n')).toBe('@@ -0,0 +1,1 @@\n+a\n');
  });

  it('is empty when nothing changed', () => {
    expect(unifiedDiff('a\n', 'a\n')).toBe('');
  });
});

describe('printable', () => {
  it('writes control characters and direction overrides as escapes, and keeps tabs and line breaks', () => {
    expect(printable('a\u001b[1A\u001b[2Kb\rc\u202ed\te\n')).toBe('a\\u001b[1A\\u001b[2Kb\\u000dc\\u202ed\te\n');
  });

  it('is what a diff shows, so a file cannot erase its own lines in a review', () => {
    expect(unifiedDiff('', 'evil()\u001b[1A\u001b[2K\n')).toBe('@@ -0,0 +1,1 @@\n+evil()\\u001b[1A\\u001b[2K\n');
  });
});
