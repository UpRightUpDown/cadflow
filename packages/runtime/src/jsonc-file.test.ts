import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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

  it('removes a list entry with its comma, keeping every comment and leaving no empty line', () => {
    const cases: [string, number, string][] = [
      ['[{"a":1},]', 0, '[]'],
      ['[\n  {"a":1},\n]\n', 0, '[\n]\n'],
      ['[\n  {"a":1},\n  // about b\n  {"b":2}\n]\n', 0, '[\n  // about b\n  {"b":2}\n]\n'],
      ['[\n  {"a":1}, // about a\n  {"b":2} // about b\n]\n', 1, '[\n  {"a":1} // about a\n  // about b\n]\n'],
      ['[\n  {"a":1},\n  {"b":2},\n  {"c":3}\n]\n', 1, '[\n  {"a":1},\n  {"c":3}\n]\n'],
      ['[{"a":1}]', 0, '[]'],
      // Line endings of a lone carriage return, as old Mac editors write.
      ['[\r  {"a":1} // about a\r  ,\r]\r', 0, '[\r  // about a\r]\r'],
    ];
    for (const [before, index, after] of cases) {
      const path = join(mkdtempSync(join(tmpdir(), 'cadflow-jsonc-')), 'keys.json');
      writeFileSync(path, before);
      new JsoncFile(path, '[\n]\n').update(() => ({ path: [index], value: undefined }));
      expect(readFileSync(path, 'utf8')).toBe(after);
    }
  });

  it('leaves nothing beside the file after a save', () => {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-jsonc-'));
    new JsoncFile(join(folder, 'settings.json'), '{\n}\n').update(() => ({ path: ['a'], value: 1 }));
    expect(readdirSync(folder)).toEqual(['settings.json']);
  });

  it('waits a short while for another cadflow saving the file, then names the lock to delete if none is', () => {
    // Whatever the lock holds, even nothing, as a crash between creating and filling it would leave.
    for (const held of ['', JSON.stringify({ pid: 1, host: 'elsewhere' })]) {
      const folder = mkdtempSync(join(tmpdir(), 'cadflow-jsonc-'));
      const lock = join(folder, '.settings.json.lock');
      writeFileSync(lock, held);
      const file = new JsoncFile(join(folder, 'settings.json'), '{\n}\n', { lockWait: 50 });
      const started = Date.now();
      expect(() => file.update(() => ({ path: ['a'], value: 1 }))).toThrow(
        `Another cadflow is saving settings.json. If no other cadflow is open, delete ${lock}.`,
      );
      expect(Date.now() - started).toBeLessThan(1000);
      expect(readdirSync(folder)).toEqual(['.settings.json.lock']);
    }
  });
});
