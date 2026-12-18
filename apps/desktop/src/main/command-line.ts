import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { OperationError } from '@cadflow/runtime/operations';

const run = promisify(execFile);

interface Options {
  /** The `cadflow` launcher an installed cadflow carries in resources/bin; null in a run from source. */
  launcher: string | null;
  platform: NodeJS.Platform;
  /** Whether cadflow runs from an AppImage, whose files are only there while it runs. */
  appImage: boolean;
  /** On macOS and Linux, the folders to link the launcher into, best first. The last is made if need be. */
  folders: string[];
  /** The PATH cadflow started with, to tell whether a terminal will look in the folder in the home folder. */
  path: string;
  /** On Windows, the key under HKEY_CURRENT_USER that holds the person's Path. */
  key: string;
}

/**
 * Puts the `cadflow` command line on the person's PATH, or takes it off, and answers what it did in
 * a sentence for them. On Windows the launcher's folder goes on the account's own Path; on macOS
 * and Linux a link to the launcher goes in a folder a terminal looks in.
 */
export function commandLine(options: Options): { add: () => Promise<string>; remove: () => Promise<string> } {
  // A refusal is `failed`, which says why wherever the person asked; `not-available` from a command
  // of cadflow's own would go unsaid (sayFailures).
  const launcher = (): string => {
    if (options.launcher === null)
      throw new OperationError(
        'failed',
        'A cadflow run from source has no command line of its own to put on your PATH. Run npx cadflow in the repository instead.',
      );
    if (options.appImage) {
      throw new OperationError(
        'failed',
        "An AppImage has its files only while it runs, so it puts no cadflow command on your PATH. On Linux, run npx cadflow in a clone of cadflow's repository instead.",
      );
    }
    // macOS runs a downloaded app from a temporary copy until it is moved, and the copy goes when it quits.
    if (options.launcher.includes('/AppTranslocation/')) {
      throw new OperationError(
        'failed',
        'macOS runs this cadflow from a temporary copy, which goes when it quits. Move cadflow to your Applications folder, start it from there, then try again.',
      );
    }
    return options.launcher;
  };
  if (options.platform === 'win32') {
    return {
      add: async () => {
        const folder = dirname(launcher());
        const path = await readPath(options.key);
        const value = withEntry(path.value, folder);
        if (value === path.value) return `The cadflow command line is already on your PATH, from ${folder}.`;
        await writePath(options.key, { ...path, value });
        // Windows tells running programs of a new PATH only by a message Node cannot send, so a terminal
        // started by one, such as File Explorer, may not see it until the person signs in again.
        return `The cadflow command line is on your PATH. Open a new terminal, or sign out and back in, to use it. It is in ${folder}.`;
      },
      remove: async () => {
        const folder = dirname(launcher());
        const path = await readPath(options.key);
        const value = withoutEntry(path.value, folder);
        if (value === path.value) return 'The cadflow command line was not on your PATH.';
        await writePath(options.key, { ...path, value });
        return 'The cadflow command line is off your PATH.';
      },
    };
  }
  return {
    add: async () => {
      const target = launcher();
      const folder = await writable(options.folders);
      const link = join(folder, 'cadflow');
      // A terminal looks in /usr/local/bin already. The folder in the home folder it may not, and an app
      // started from the Dock has too short a PATH to tell.
      const told =
        folder === options.folders.at(-1) && !options.path.split(delimiter).includes(folder)
          ? ` Add ${folder} to your PATH if your terminal does not find it.`
          : '';
      const found = await readlink(link).catch(() => null);
      if (found === target) return `The cadflow command line is already on your PATH, as ${link}.${told}`;
      // Another cadflow's link, or one to nothing, gives way; anything else, such as an npm link, stays.
      const replaceable = found !== null && (launcherLink(found) || !(await exists(link)));
      if (!replaceable && (await lstat(link).catch(() => null))) {
        throw new OperationError('failed', `${link} is already there and is not a link of cadflow's, so cadflow left it alone. Delete it, then try again.`);
      }
      if (replaceable) await onDisk(`replace ${link}`, () => rm(link));
      await onDisk(`make ${link}`, () => symlink(target, link));
      return `The cadflow command line is on your PATH, as ${link}.${told}`;
    },
    remove: async () => {
      launcher();
      const links = options.folders.map((folder) => join(folder, 'cadflow'));
      const ours = (await Promise.all(links.map(async (link) => (launcherLink((await readlink(link).catch(() => null)) ?? '') ? link : null)))).filter(
        (link) => link !== null,
      );
      if (ours.length === 0) return 'The cadflow command line was not on your PATH.';
      await Promise.all(ours.map((link) => onDisk(`remove ${link}`, () => rm(link))));
      return `The cadflow command line is off your PATH: ${ours.join(' and ')} ${ours.length === 1 ? 'is' : 'are'} gone.`;
    },
  };
}

/** `path` with `folder` on it once; a PATH ending in a separator keeps one after it, so taking the folder off again gives the value back. */
export function withEntry(path: string, folder: string): string {
  if (path.split(';').some((entry) => same(entry, folder))) return path;
  if (!path) return folder;
  return path.endsWith(';') ? `${path}${folder};` : `${path};${folder}`;
}

/** `path` without `folder`, and the rest as it was. */
export function withoutEntry(path: string, folder: string): string {
  const entries = path.split(';');
  const kept = entries.filter((entry) => !same(entry, folder));
  return kept.length === entries.length ? path : kept.join(';');
}

// Windows paths are the same whatever their case, and with or without a closing backslash.
function same(entry: string, folder: string): boolean {
  return plain(entry) === plain(folder);
}

function plain(path: string): string {
  return path.replace(/\\+$/, '').toLowerCase();
}

async function writable(folders: string[]): Promise<string> {
  for (const folder of folders) {
    if (
      await access(folder, constants.W_OK).then(
        () => true,
        () => false,
      )
    )
      return folder;
  }
  const last = folders.at(-1)!;
  await onDisk(`make ${last}`, () => mkdir(last, { recursive: true }));
  return last;
}

// A refusal of the system's, such as a folder cadflow may not write, said as the person's answer.
async function onDisk(what: string, act: () => Promise<unknown>): Promise<void> {
  try {
    await act();
  } catch (error) {
    throw new OperationError('failed', `cadflow could not ${what}: ${(error as Error).message}`, { cause: error });
  }
}

// A cadflow launcher, this one or one of a cadflow that has moved.
function launcherLink(target: string): boolean {
  return /\/[Rr]esources\/bin\/cadflow$/.test(target);
}

// Through a link, from the link's own folder, as a terminal would.
async function exists(path: string): Promise<boolean> {
  return await access(path).then(
    () => true,
    () => false,
  );
}

// Node has no registry API, so reg.exe reads and writes Path. Its export and import carry a value's
// type and every character as UTF-16, where its query and add would pass the value through the
// console's code page or the command line's length. The export holds every variable of the key, so
// it goes in a folder of its own in the account's temp folder, deleted as soon as Path is read.
type PathValue = { name: string; type: 'hex(1)' | 'hex(2)'; value: string };

async function readPath(key: string): Promise<PathValue> {
  return parsePath(
    await withFile(async (file) => {
      await reg(['export', `HKCU\\${key}`, file, '/y'], dirname(file));
      return (await readFile(file)).toString('utf16le');
    }),
    key,
  );
}

/** Sets Path to its value as the type it had, or deletes it when the value is empty; the key's other values stay as they are. */
async function writePath(key: string, path: PathValue): Promise<void> {
  await withFile(async (file) => {
    await writeFile(file, pathFile(key, path), 'utf16le');
    await reg(['import', file], dirname(file));
  });
}

/** Path as the export of `key` under HKEY_CURRENT_USER gives it, as REG_SZ (`hex(1)`) or REG_EXPAND_SZ (`hex(2)`); an empty REG_EXPAND_SZ when there is none. */
export function parsePath(text: string, key: string): PathValue {
  // A long value goes on over lines that end in a backslash, and the key's subkeys follow its values. A
  // REG_SZ with a line break is written out as it is, so only a key's own heading ends the key.
  const heading = /^\[HKEY_/;
  const lines = text.replace(/\\\r?\n\s*/g, '').split(/\r?\n/);
  const start = lines.findIndex((each) => heading.test(each));
  // reg export names the key as it was asked for. An export of another key, or an empty one, read as
  // this key's would put that key's Path, or none, in place of the person's.
  if (lines[start]?.toLowerCase() !== `[hkey_current_user\\${key}]`.toLowerCase())
    throw new OperationError('failed', 'cadflow could not read your PATH, so it left it alone.');
  for (const line of lines.slice(start + 1)) {
    if (heading.test(line)) break;
    const found = /^"((?:[^"\\]|\\.)*)"=(.*)$/.exec(line);
    if (!found || unescape(found[1]!).toLowerCase() !== 'path') continue;
    const name = unescape(found[1]!);
    const data = found[2]!;
    if (data.startsWith('"')) return { name, type: 'hex(1)', value: unescape(data.slice(1, -1)) };
    const hex = /^hex\(([12])\):(.*)$/.exec(data);
    if (!hex) throw new OperationError('failed', 'Your PATH is stored as a kind of value cadflow does not change, so it left it alone.');
    const bytes = Buffer.from(
      hex[2]!
        .split(',')
        .filter(Boolean)
        .map((byte) => Number.parseInt(byte, 16)),
    );
    return { name, type: `hex(${hex[1]})` as PathValue['type'], value: bytes.toString('utf16le').replace(/\0+$/, '') };
  }
  return { name: 'Path', type: 'hex(2)', value: '' };
}

/** A file for reg import that sets Path, or deletes it when its value is empty. */
export function pathFile(key: string, { name, type, value }: PathValue): string {
  const data = value ? `${type}:${[...Buffer.from(`${value}\0`, 'utf16le')].map((byte) => byte.toString(16).padStart(2, '0')).join(',')}` : '-';
  return `\uFEFFWindows Registry Editor Version 5.00\r\n\r\n[HKEY_CURRENT_USER\\${key}]\r\n"${name.replace(/[\\"]/g, '\\$&')}"=${data}\r\n`;
}

function unescape(text: string): string {
  return text.replace(/\\(.)/g, '$1');
}

async function withFile<T>(use: (file: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), 'cadflow-path-'));
  try {
    return await use(join(folder, 'path.reg'));
  } finally {
    // A scanner may hold the file a moment after reg.exe is done with it.
    await rm(folder, { recursive: true, force: true, maxRetries: 3 });
  }
}

// reg export writes a scratch file in the temp folder, named from the clock, so two exports started in
// the same tick, by any program, share it: one fails, or ends well with the other's key or nothing in
// its file. With `folder`, cadflow's own, as its temp folder, it shares nothing.
async function reg(args: string[], folder: string): Promise<void> {
  try {
    // By its full path: Windows would look for a bare name in the folder cadflow runs in first.
    await run(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'), args, {
      windowsHide: true,
      env: { ...process.env, TEMP: folder, TMP: folder },
    });
  } catch (error) {
    const said = String((error as { stderr?: unknown }).stderr ?? '').trim();
    throw new OperationError('failed', `cadflow could not change your PATH${said ? `: ${said}` : '.'}`, { cause: error });
  }
}
