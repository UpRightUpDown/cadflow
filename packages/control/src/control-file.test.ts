import { mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { controlFilePath, writeControlFile } from './control-file.ts';

describe('writeControlFile', () => {
  it('leaves nothing behind when the file cannot be replaced', () => {
    const folder = mkdtempSync(join(tmpdir(), 'cadflow-control-'));
    mkdirSync(controlFilePath(folder));
    expect(() => writeControlFile(folder, { port: 4321, token: 'a'.repeat(64) })).toThrow(/rename/);
    expect(readdirSync(folder)).toEqual(['control.json']);
  });
});
