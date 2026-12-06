import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { JsoncFile } from './jsonc-file.ts';

const lockedBy = (folder: string, owner: { pid: number; host: string }) => {
  writeFileSync(join(folder, '.settings.json.lock'), JSON.stringify(owner));
  return new JsoncFile(join(folder, 'settings.json'), '{\n}\n', { lockWait: 50 });
};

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

  it('waits its turn while another cadflow is saving, and says so if it does not finish', () => {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-jsonc-'));
    // The process that started this test is alive, so its lock is never taken over, however old.
    const file = lockedBy(folder, { pid: process.ppid, host: hostname() });
    const old = new Date(Date.now() - 3_600_000);
    utimesSync(join(folder, '.settings.json.lock'), old, old);
    expect(() => file.update(() => ({ path: ['a'], value: 1 }))).toThrow(/Another cadflow is saving settings\.json/);
    expect(existsSync(join(folder, 'settings.json'))).toBe(false);
  });

  it("never takes over another computer's lock", () => {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-jsonc-'));
    const file = lockedBy(folder, { pid: 1, host: `not-${hostname()}` });
    expect(() => file.update(() => ({ path: ['a'], value: 1 }))).toThrow(/Another cadflow is saving settings\.json/);
  });

  it('takes over a lock left by a cadflow on this computer that is no longer running', () => {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-jsonc-'));
    const gone = spawnSync(process.execPath, ['-e', '']).pid!;
    const file = lockedBy(folder, { pid: gone, host: hostname() });
    file.update(() => ({ path: ['a'], value: 1 }));
    expect(JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8'))).toEqual({ a: 1 });
    expect(readdirSync(folder)).toEqual(['settings.json']);
  });
});
