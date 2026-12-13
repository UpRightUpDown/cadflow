import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Most toolkit changes add a name to the `cadflow` object in both runtimes. With one entry per
// line, sorted, two changes that add names touch different lines, so they merge without a conflict.

const indent = (line: string) => line.length - line.trimStart().length;

/** Each object in the runtime's `cadflow` object, with its keys as written, and the lines that break the layout. */
function layout(file: string): { keys: Record<string, string[]>; problems: string[] } {
  const lines = readFileSync(new URL(file, import.meta.url), 'utf8').split('\n');
  const start = lines.findIndex((line) => /globalThis\.cadflow = (Object\.)?freeze\(\{$/.test(line));
  if (start === -1) throw new Error(`${file} has no globalThis.cadflow = freeze({ line.`);
  const keys: Record<string, string[]> = { cadflow: [] };
  const problems: string[] = [];
  const open = [{ name: 'cadflow', at: indent(lines[start]!) + 2 }];
  for (let n = start + 1; open.length > 0 && n < lines.length; n++) {
    const line = lines[n]!;
    const block = open.at(-1)!;
    if (indent(line) === block.at - 2 && /^\s*\}\)[,;]?$/.test(line)) {
      open.pop();
      continue;
    }
    if (indent(line) !== block.at) continue;
    const key = /^\s*(\w+)(?::|,$)/.exec(line)?.[1];
    if (!key) continue;
    keys[block.name]!.push(key);
    if (line.endsWith('freeze({')) {
      const name = `${block.name}.${key}`;
      keys[name] = [];
      open.push({ name, at: block.at + 2 });
    } else if (/freeze\(\{/.test(line)) {
      problems.push(`${file}:${n + 1}: put each entry of ${block.name}.${key} on a line of its own.`);
    }
  }
  return { keys, problems };
}

describe.each(['host-runtime.ts', 'page-runtime.ts'])('the cadflow object in %s', (file) => {
  it('has one entry per line', () => {
    expect(layout(file).problems).toEqual([]);
  });

  it('lists each object sorted by name', () => {
    const { keys } = layout(file);
    expect(keys).toEqual(Object.fromEntries(Object.entries(keys).map(([name, list]) => [name, list.toSorted()])));
  });
});
