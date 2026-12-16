import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { commandLine, parsePath, pathFile, withEntry, withoutEntry } from './command-line.ts';

const folder = 'C:\\Users\\me\\AppData\\Local\\Programs\\cadflow\\resources\\bin';
const reg = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');

describe('the PATH entry', () => {
  it('adds the folder once, and takes only it away', () => {
    const before = `%USERPROFILE%\\bin;${Array.from({ length: 60 }, (_, i) => `C:\\Tools\\tool-${i}\\bin`).join(';')}`;
    const after = withEntry(before, folder);
    expect(after).toBe(`${before};${folder}`);
    expect(withEntry(after, folder)).toBe(after);
    expect(withEntry(after.toUpperCase(), `${folder}\\`)).toBe(after.toUpperCase());
    expect(withoutEntry(after, folder)).toBe(before);
  });

  it('gives back a PATH that ends in a separator as it was', () => {
    expect(withoutEntry(withEntry('C:\\Tools;', folder), folder)).toBe('C:\\Tools;');
  });

  it('makes a PATH when there is none, and leaves none when the folder was all of it', () => {
    expect(withEntry('', folder)).toBe(folder);
    expect(withoutEntry(folder, folder)).toBe('');
  });
});

describe('the Path value in a reg file', () => {
  // As reg export wrote it for REG_EXPAND_SZ `%USERPROFILE%\bin;C:\José\tools;`, beside a REG_SZ.
  const exported = [
    '\uFEFFWindows Registry Editor Version 5.00',
    '',
    '[HKEY_CURRENT_USER\\Environment]',
    '"Other"="a\\"b\\\\c"',
    '"PATH"=hex(2):25,00,55,00,53,00,45,00,52,00,50,00,52,00,4f,00,46,00,49,00,4c,\\',
    '  00,45,00,25,00,5c,00,62,00,69,00,6e,00,3b,00,43,00,3a,00,5c,00,4a,00,6f,00,\\',
    '  73,00,e9,00,5c,00,74,00,6f,00,6f,00,6c,00,73,00,3b,00,00,00',
    '',
    '[HKEY_CURRENT_USER\\Environment\\Below]',
    '"Path"="C:\\\\Other"',
    '',
  ].join('\r\n');

  it('reads the value, its type and its name, unexpanded and with every character', () => {
    expect(parsePath(exported)).toEqual({ name: 'PATH', type: 'hex(2)', value: '%USERPROFILE%\\bin;C:\\José\\tools;' });
  });

  it('reads a REG_SZ value', () => {
    expect(parsePath(exported.replace(/"PATH"=hex[^]*?00,00,00/, '"Path"="C:\\\\Tools;C:\\\\\\"odd\\""'))).toEqual({ name: 'Path', type: 'hex(1)', value: 'C:\\Tools;C:\\"odd"' });
  });

  it("reads none when the key has no Path of its own, not a subkey's", () => {
    expect(parsePath(exported.replace(/"PATH"=hex[^]*?00,00,00\r\n/, ''))).toEqual({ name: 'Path', type: 'hex(2)', value: '' });
  });

  it('writes what it reads', () => {
    const path = parsePath(exported);
    expect(parsePath(pathFile('Environment', path))).toEqual(path);
    expect(parsePath(pathFile('Environment', { ...path, type: 'hex(1)' }))).toEqual({ ...path, type: 'hex(1)' });
    expect(pathFile('Environment', { ...path, value: '' })).toMatch(/"PATH"=-\r\n$/);
  });
});

// reg.exe itself, against a scratch key under HKEY_CURRENT_USER, never the real Environment key. A
// PATH cut short, re-typed or re-encoded would break the person's other programs, so the test holds
// the key, as reg export gives it, to the byte.
describe.runIf(process.platform === 'win32')('on Windows', () => {
  const key = `Software\\cadflow-test-${process.pid}`;
  const line = commandLine({ launcher: join(folder, 'cadflow.cmd'), platform: 'win32', appImage: false, folders: [], path: '', key });

  function exported(): string {
    const file = join(mkdtempSync(join(tmpdir(), 'cadflow-reg-')), 'key.reg');
    execFileSync(reg, ['export', `HKCU\\${key}`, file, '/y'], { stdio: 'ignore' });
    return readFileSync(file, 'utf16le');
  }

  afterEach(() => {
    execFileSync(reg, ['delete', `HKCU\\${key}`, '/f'], { stdio: 'ignore' });
  });

  it('puts the folder on a long PATH once and takes it off, keeping the rest as it was', async () => {
    const before = `%USERPROFILE%\\bin;C:\\Users\\José\\Tools;${Array.from({ length: 60 }, (_, i) => `C:\\Tools\\tool-${i}\\bin`).join(';')}`;
    expect(before.length).toBeGreaterThan(1024);
    execFileSync(reg, ['add', `HKCU\\${key}`, '/v', 'Path', '/t', 'REG_EXPAND_SZ', '/d', before, '/f'], { stdio: 'ignore' });
    const original = exported();
    expect(await line.add()).toContain(folder);
    expect(await line.add()).toMatch(/already/);
    await line.remove();
    expect(exported()).toBe(original);
  });

  it('makes a PATH when there is none, and removes it again', async () => {
    execFileSync(reg, ['add', `HKCU\\${key}`, '/f'], { stdio: 'ignore' });
    const none = exported();
    await line.add();
    expect(parsePath(exported())).toEqual({ name: 'Path', type: 'hex(2)', value: folder });
    await line.remove();
    expect(exported()).toBe(none);
  });
});

/** A cadflow.app with its launcher, and the two folders to link it into, neither made yet. */
function setUp() {
  const root = mkdtempSync(join(tmpdir(), 'cadflow-command-line-'));
  const launcher = join(root, 'cadflow.app/Contents/Resources/bin/cadflow');
  mkdirSync(join(launcher, '..'), { recursive: true });
  writeFileSync(launcher, '#!/bin/sh\n', { mode: 0o755 });
  const system = join(root, 'usr-local-bin');
  const home = join(root, 'home/.local/bin');
  const options = { launcher, platform: 'darwin' as const, appImage: false, folders: [system, home], path: `/usr/bin:${system}`, key: '' };
  return { root, launcher, system, home, options };
}

// Windows lets only an administrator or developer mode make a link, so these run on the other systems.
describe.skipIf(process.platform === 'win32')('on macOS and Linux', () => {
  it('links the launcher into the first folder it can write, and takes the link away', async () => {
    const { launcher, system, options } = setUp();
    mkdirSync(system);
    const line = commandLine(options);
    expect(await line.add()).toContain(join(system, 'cadflow'));
    expect(readlinkSync(join(system, 'cadflow'))).toBe(launcher);
    expect(await line.add()).toMatch(/already/);
    await line.remove();
    expect(existsSync(join(system, 'cadflow'))).toBe(false);
    expect(await line.remove()).toMatch(/was not/);
  });

  it('makes the folder in your home when it can write no other, and says to put it on your PATH', async () => {
    const { launcher, home, options } = setUp();
    const said = await commandLine(options).add();
    expect(readlinkSync(join(home, 'cadflow'))).toBe(launcher);
    expect(said).toContain(`Add ${home} to your PATH`);
  });

  it("leaves a file that is not cadflow's link alone", async () => {
    const { system, options } = setUp();
    mkdirSync(system);
    writeFileSync(join(system, 'cadflow'), 'mine');
    await expect(commandLine(options).add()).rejects.toMatchObject({ code: 'not-available' });
    expect(lstatSync(join(system, 'cadflow')).isSymbolicLink()).toBe(false);
    await commandLine(options).remove();
    expect(existsSync(join(system, 'cadflow'))).toBe(true);
  });

  it('replaces a link to a cadflow that has moved', async () => {
    const { root, launcher, system, options } = setUp();
    mkdirSync(system);
    symlinkSync(join(root, 'gone/cadflow'), join(system, 'cadflow'));
    await commandLine(options).add();
    expect(readlinkSync(join(system, 'cadflow'))).toBe(launcher);
  });

  it('refuses from an AppImage, whose files go when it quits', async () => {
    const { system, options } = setUp();
    mkdirSync(system);
    await expect(commandLine({ ...options, platform: 'linux', appImage: true }).add()).rejects.toMatchObject({ code: 'not-available', message: expect.stringMatching(/AppImage/) });
    expect(existsSync(join(system, 'cadflow'))).toBe(false);
  });
});

it('refuses in a cadflow run from source, which has no launcher', async () => {
  const line = commandLine({ launcher: null, platform: process.platform, appImage: false, folders: [], path: '', key: '' });
  await expect(line.add()).rejects.toMatchObject({ code: 'not-available', message: expect.stringMatching(/npx cadflow/) });
});
