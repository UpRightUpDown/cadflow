import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { JsoncFile } from './jsonc-file.ts';

describe('JsoncFile.update', () => {
  it('keeps a save made by someone else after it read the file, and makes its own change on top', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'cadflow-jsonc-')), 'settings.json');
    writeFileSync(path, '{\n  "a": 1\n}\n');
    const file = new JsoncFile(path, '{\n}\n');
    let saved = false;
    file.update(() => {
      // Another save lands after this change was worked out from the file.
      if (!saved) writeFileSync(path, '{\n  "a": 1,\n  "b": 2\n}\n');
      saved = true;
      return { path: ['c'], value: 3 };
    });
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ a: 1, b: 2, c: 3 });
  });
});
