import { mkdirSync, mkdtempSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { holdUserFolder, isNew, samePath, userFolder } from './user-folder.ts';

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

  it('sees through links to an existing folder', () => {
    const root = mkdtempSync(join(tmpdir(), 'cadflow-path-'));
    const real = join(root, 'real');
    mkdirSync(real);
    symlinkSync(real, join(root, 'link'), 'junction');
    expect(samePath(join(root, 'link'), real)).toBe(true);
  });
});

describe('holdUserFolder', () => {
  it('lets one holder at a time have a user folder, under any spelling, and tells it of each other start', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cadflow-hold-'));
    const folder = join(root, 'user');
    let told = 0;
    const first = await holdUserFolder(folder, () => told++);
    expect(first).not.toBeNull();
    symlinkSync(folder, join(root, 'link'), 'junction');
    expect(await holdUserFolder(join(root, 'link'), () => {})).toBeNull();
    await vi.waitFor(() => expect(told).toBe(1));
    const other = await holdUserFolder(join(root, 'other'), () => {});
    expect(other).not.toBeNull();
    expect(told).toBe(1);
    await new Promise((done) => first!.close(done));
    const again = await holdUserFolder(folder, () => {});
    expect(again).not.toBeNull();
    await Promise.all([again, other].map((held) => new Promise((done) => held!.close(done))));
  });

  it('learns a folder is held without telling the holder when asked only to look', async () => {
    const folder = join(mkdtempSync(join(tmpdir(), 'cadflow-hold-')), 'user');
    let told = 0;
    const first = await holdUserFolder(folder, () => told++);
    expect(await holdUserFolder(folder, () => {}, false)).toBeNull();
    await new Promise((done) => setTimeout(done, 100));
    expect(told).toBe(0);
    // The holder still hears a start that tells it.
    expect(await holdUserFolder(folder, () => {})).toBeNull();
    await vi.waitFor(() => expect(told).toBe(1));
    await new Promise((done) => first!.close(done));
  });

  it('takes the folder when its holder closes as this start begins', async () => {
    const folder = join(mkdtempSync(join(tmpdir(), 'cadflow-hold-')), 'user');
    const first = await holdUserFolder(folder, () => {});
    const second = holdUserFolder(folder, () => {});
    first!.close();
    const held = await second;
    expect(held).not.toBeNull();
    await new Promise((done) => held!.close(done));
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
