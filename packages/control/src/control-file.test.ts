import { mkdirSync, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { controlFilePath, readControlFile, writeControlFile } from './control-file.ts';

const data = { port: 4321, token: 'a'.repeat(64) };

describe('writeControlFile', () => {
  it('leaves nothing behind when the file cannot be replaced', () => {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-control-'));
    mkdirSync(controlFilePath(folder));
    expect(() => writeControlFile(folder, data)).toThrow();
    expect(readdirSync(folder)).toEqual(['control.json']);
  });

  it.skipIf(process.platform === 'win32')('writes a file only its owner can read', () => {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-control-'));
    writeControlFile(folder, data);
    expect(statSync(controlFilePath(folder)).mode & 0o777).toBe(0o600);
    expect(readControlFile(folder)).toEqual(data);
  });
});
