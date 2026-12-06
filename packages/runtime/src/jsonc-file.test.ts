import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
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

  it('waits its turn while another cadflow is saving the same file, and says so if it never ends', () => {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-jsonc-'));
    const path = join(folder, 'settings.json');
    const file = new JsoncFile(path, '{\n}\n', { lockWait: 50 });
    writeFileSync(join(folder, '.settings.json.lock'), '');
    expect(() => file.update(() => ({ path: ['a'], value: 1 }))).toThrow(/Another cadflow is saving settings\.json/);
    expect(existsSync(path)).toBe(false);
  });

  it('takes over a lock left by a cadflow that stopped while saving', () => {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-jsonc-'));
    const path = join(folder, 'settings.json');
    const lock = join(folder, '.settings.json.lock');
    writeFileSync(lock, '');
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    new JsoncFile(path, '{\n}\n', { lockWait: 50 }).update(() => ({ path: ['a'], value: 1 }));
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ a: 1 });
    expect(existsSync(lock)).toBe(false);
  });
});
