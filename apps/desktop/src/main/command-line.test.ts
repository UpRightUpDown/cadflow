import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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
    expect(parsePath(exported, 'Environment')).toEqual({ name: 'PATH', type: 'hex(2)', value: '%USERPROFILE%\\bin;C:\\José\\tools;' });
  });

  it('reads a REG_SZ value', () => {
    expect(parsePath(exported.replace(/"PATH"=hex[^]*?00,00,00/, '"Path"="C:\\\\Tools;C:\\\\\\"odd\\""'), 'Environment')).toEqual({
      name: 'Path',
      type: 'hex(1)',
      value: 'C:\\Tools;C:\\"odd"',
    });
  });

  it('reads past a value whose text has a line that starts like a heading', () => {
    expect(parsePath(exported.replace('"Other"="a\\"b\\\\c"', '"Other"="{\r\n[1,2]\r\n}"'), 'Environment')).toEqual(parsePath(exported, 'Environment'));
  });

  it("reads none when the key has no Path of its own, not a subkey's", () => {
    expect(parsePath(exported.replace(/"PATH"=hex[^]*?00,00,00\r\n/, ''), 'Environment')).toEqual({ name: 'Path', type: 'hex(2)', value: '' });
  });

  it("refuses an export that is not the key's, so another key's Path never stands in for yours", () => {
    expect(() => parsePath(exported, 'Software\\Other')).toThrow(/left it alone/);
    expect(() => parsePath('', 'Environment')).toThrow(/left it alone/);
  });

  it('takes the key whatever its case, as Windows names keys', () => {
    expect(parsePath(exported.replace('\\Environment]', '\\environment]'), 'Environment')).toEqual(parsePath(exported, 'Environment'));
  });

  it('writes what it reads', () => {
    const path = parsePath(exported, 'Environment');
    expect(parsePath(pathFile('Environment', path), 'Environment')).toEqual(path);
    expect(parsePath(pathFile('Environment', { ...path, type: 'hex(1)' }), 'Environment')).toEqual({ ...path, type: 'hex(1)' });
    expect(pathFile('Environment', { ...path, value: '' })).toMatch(/"PATH"=-\r\n$/);
  });
});

// reg.exe itself, against a scratch key under HKEY_CURRENT_USER, never the real Environment key. A
// PATH cut short, re-typed or re-encoded would break the person's other programs, so the test holds
// the key, as reg export gives it, to the byte.
describe.runIf(process.platform === 'win32')('on Windows', () => {
  const key = `Software\\cadflow-test-${process.pid}`;
  const line = commandLine({ launcher: join(folder, 'cadflow.cmd'), platform: 'win32', appImage: false, folders: [], path: '', key });

  // reg export's scratch file goes in the temp folder Windows gives it, which is TMP before TEMP. One it
  // cannot write stands in for another export's scratch file of the same name, so these tests fail if
  // reg export runs with the temp folder every program shares. Node's own tmpdir() reads TEMP.
  beforeAll(() => {
    vi.stubEnv('TMP', join(tmpdir(), 'cadflow-no-such-folder'));
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });

  function exported(): string {
    const scratch = mkdtempSync(join(tmpdir(), 'cadflow-reg-'));
    try {
      execFileSync(reg, ['export', `HKCU\\${key}`, join(scratch, 'key.reg'), '/y'], { stdio: 'ignore', env: { ...process.env, TEMP: scratch, TMP: scratch } });
      return readFileSync(join(scratch, 'key.reg'), 'utf16le');
    } finally {
      rmSync(scratch, { recursive: true });
    }
  }

  // Vitest stops waiting for a test at its timeout but leaves it running, so the key goes only once the
  // test's last reg.exe call is done. Deleted sooner, a late call would write into the next test's key
  // or bring the key back after the run.
  let running: Promise<unknown> = Promise.resolve();
  const tracked = (test: () => Promise<void>) => () => (running = test());

  afterEach(async () => {
    await running.catch(() => {});
    execFileSync(reg, ['delete', `HKCU\\${key}`, '/f'], { stdio: 'ignore' });
  });

  it(
    'puts the folder on a long PATH and takes it off, keeping the rest as it was',
    tracked(async () => {
      const before = `%USERPROFILE%\\bin;C:\\Users\\José\\Tools;${Array.from({ length: 60 }, (_, i) => `C:\\Tools\\tool-${i}\\bin`).join(';')}`;
      expect(before.length).toBeGreaterThan(1024);
      execFileSync(reg, ['add', `HKCU\\${key}`, '/v', 'Path', '/t', 'REG_EXPAND_SZ', '/d', before, '/f'], { stdio: 'ignore' });
      const original = exported();
      expect(await line.add()).toContain(folder);
      expect(await line.remove()).toMatch(/is off/);
      expect(exported()).toBe(original);
    }),
  );

  it(
    'makes a PATH when there is none, and removes it again',
    tracked(async () => {
      execFileSync(reg, ['add', `HKCU\\${key}`, '/f'], { stdio: 'ignore' });
      await line.add();
      expect(await line.remove()).toMatch(/is off/);
      expect(exported()).not.toMatch(/"Path"/i);
    }),
  );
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
    const said = await line.add();
    expect(said).toContain(join(system, 'cadflow'));
    expect(said).not.toMatch(/Add .* to your PATH/);
    expect(readlinkSync(join(system, 'cadflow'))).toBe(launcher);
    expect(await line.add()).toMatch(/already/);
    await line.remove();
    expect(existsSync(join(system, 'cadflow'))).toBe(false);
    expect(await line.remove()).toMatch(/was not/);
  });

  it('makes the folder in your home when it can write no other, and says to put it on your PATH', async () => {
    const { launcher, home, options } = setUp();
    const line = commandLine(options);
    expect(await line.add()).toContain(`Add ${home} to your PATH`);
    expect(readlinkSync(join(home, 'cadflow'))).toBe(launcher);
    expect(await line.add()).toMatch(new RegExp(`already.*Add ${home} to your PATH`));
  });

  it("leaves a file, or a link to another program such as an npm link, that is not cadflow's alone", async () => {
    const { root, system, options } = setUp();
    mkdirSync(system);
    writeFileSync(join(system, 'cadflow'), 'mine');
    await expect(commandLine(options).add()).rejects.toMatchObject({ code: 'failed' });
    expect(lstatSync(join(system, 'cadflow')).isSymbolicLink()).toBe(false);
    await commandLine(options).remove();
    expect(existsSync(join(system, 'cadflow'))).toBe(true);
    rmSync(join(system, 'cadflow'));
    const npm = join(root, 'npm/lib/node_modules/@cadflow/control/bin/cadflow.ts');
    mkdirSync(join(npm, '..'), { recursive: true });
    writeFileSync(npm, '');
    // npm makes its links relative to their own folder.
    symlinkSync(relative(system, npm), join(system, 'cadflow'));
    await expect(commandLine(options).add()).rejects.toMatchObject({ code: 'failed' });
    await commandLine(options).remove();
    expect(readlinkSync(join(system, 'cadflow'))).toBe(relative(system, npm));
  });

  it('replaces the link of a cadflow that has moved, and takes it off', async () => {
    const { root, launcher, system, options } = setUp();
    mkdirSync(system);
    const moved = join(root, 'Downloads/cadflow.app/Contents/Resources/bin/cadflow');
    symlinkSync(moved, join(system, 'cadflow'));
    await commandLine(options).add();
    expect(readlinkSync(join(system, 'cadflow'))).toBe(launcher);
    rmSync(join(system, 'cadflow'));
    symlinkSync(moved, join(system, 'cadflow'));
    await commandLine(options).remove();
    expect(existsSync(join(system, 'cadflow'))).toBe(false);
  });

  it('refuses from an AppImage, whose files go when it quits', async () => {
    const { system, options } = setUp();
    mkdirSync(system);
    await expect(commandLine({ ...options, platform: 'linux', appImage: true }).add()).rejects.toMatchObject({
      code: 'failed',
      message: expect.stringMatching(/AppImage/),
    });
    expect(existsSync(join(system, 'cadflow'))).toBe(false);
  });

  it('refuses from the temporary copy macOS runs a downloaded app from', async () => {
    const { options } = setUp();
    const launcher = '/private/var/folders/x/AppTranslocation/1234/d/cadflow.app/Contents/Resources/bin/cadflow';
    await expect(commandLine({ ...options, launcher }).add()).rejects.toMatchObject({ code: 'failed', message: expect.stringMatching(/Applications folder/) });
  });
});

it('says why when it cannot make the folder to link into', async () => {
  const { root, options } = setUp();
  writeFileSync(join(root, 'home'), 'a file where the home folder would be');
  await expect(commandLine({ ...options, folders: [join(root, 'home/.local/bin')] }).add()).rejects.toMatchObject({
    code: 'failed',
    message: expect.stringMatching(/could not make/),
  });
});

it('refuses in a cadflow run from source, which has no launcher', async () => {
  const line = commandLine({ launcher: null, platform: process.platform, appImage: false, folders: [], path: '', key: '' });
  await expect(line.add()).rejects.toMatchObject({ code: 'failed', message: expect.stringMatching(/npx cadflow/) });
});
