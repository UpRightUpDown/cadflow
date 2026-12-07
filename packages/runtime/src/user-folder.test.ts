import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isNew, samePath, userFolder } from './user-folder.ts';

describe('userFolder', () => {
  it('is .cadflow in the home folder by default', () => {
    expect(userFolder({}, '/home/me')).toBe(join('/home/me', '.cadflow'));
  });

  it('uses the folder a run asks for', () => {
    expect(userFolder({ CADFLOW_USER_FOLDER: 'run' }, '/home/me')).toBe(resolve('run'));
  });
});

describe('samePath', () => {
  it('ignores case where the file system does', () => {
    expect(samePath('/a/B', '/a/b')).toBe(process.platform === 'win32' || process.platform === 'darwin');
    expect(samePath('/a/b', '/a/b')).toBe(true);
  });

  it.runIf(process.platform === 'win32')('sees through Windows spellings of a folder that does not exist yet', () => {
    expect(samePath('\\\\?\\C:\\Users\\me\\.cadflow', 'C:\\Users\\me\\.cadflow')).toBe(true);
    expect(samePath('C:\\Users\\me\\.cadflow. ', 'C:\\Users\\me\\.cadflow')).toBe(true);
    expect(samePath('\\\\.\\C:\\Users\\me\\.cadflow', 'C:\\Users\\me\\.cadflow')).toBe(true);
  });

  it.runIf(process.platform === 'win32')('keeps a folder named with a trailing dot apart', () => {
    // A \\?\ path is taken literally, so `cadflow.` there is its own folder.
    const root = mkdtempSync(join(tmpdir(), 'cadflow-path-'));
    mkdirSync(join(root, 'cadflow'));
    mkdirSync(`\\\\?\\${join(root, 'cadflow.')}`);
    expect(samePath(`\\\\?\\${join(root, 'cadflow.')}`, join(root, 'cadflow'))).toBe(false);
    expect(samePath(`\\\\?\\${join(root, 'absent.')}`, join(root, 'absent'))).toBe(false);
  });

  it('sees through links to an existing folder', () => {
    const root = mkdtempSync(join(tmpdir(), 'cadflow-path-'));
    const real = join(root, 'real');
    mkdirSync(real);
    symlinkSync(real, join(root, 'link'), 'junction');
    expect(samePath(join(root, 'link'), real)).toBe(true);
  });
});

describe('isNew', () => {
  it('is new when the folder is missing or empty, and not once anything is in it', () => {
    const folder = join(mkdtempSync(join(tmpdir(), 'cadflow-new-')), 'user');
    expect(isNew(folder)).toBe(true);
    mkdirSync(folder);
    expect(isNew(folder)).toBe(true);
    mkdirSync(join(folder, 'logs'));
    expect(isNew(folder)).toBe(false);
  });
});
