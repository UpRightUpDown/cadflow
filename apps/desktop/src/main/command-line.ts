import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Puts `folder` on the account's own Path on Windows, once. `key` is the key under HKEY_CURRENT_USER that holds Path. */
export async function addToPath(folder: string, key = 'Environment'): Promise<void> {
  await changePath(key, (value) => withEntry(value, folder));
}

/** Takes `folder` off the account's own Path, and leaves the rest as it was. */
export async function removeFromPath(folder: string, key = 'Environment'): Promise<void> {
  await changePath(key, (value) => withoutEntry(value, folder));
}

async function changePath(key: string, change: (value: string) => string): Promise<void> {
  const path = await readPath(key);
  const value = change(path.value);
  if (value !== path.value) await writePath(key, { ...path, value });
}

/**
 * Links the `cadflow` launcher into the first of `folders` it can write, on macOS, and answers the
 * link. The last folder is made if need be. A link of a cadflow that has moved gives way; a file or
 * link that is not cadflow's, such as an npm link, stays, and it throws.
 */
export async function linkLauncher(launcher: string, folders: string[]): Promise<string> {
  const link = join(await writable(folders), 'cadflow');
  const found = await readlink(link).catch(() => null);
  if (found === launcher) return link;
  const replaceable = found !== null && (launcherLink(found) || !(await exists(link)));
  if (!replaceable && (await lstat(link).catch(() => null))) throw new Error(`${link} is already there and is not a link of cadflow's, so it was left alone.`);
  if (replaceable) await rm(link);
  await symlink(launcher, link);
  return link;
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
  await mkdir(last, { recursive: true });
  return last;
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
  if (lines[start]?.toLowerCase() !== `[hkey_current_user\\${key}]`.toLowerCase()) throw new Error('cadflow could not read your PATH, so it left it alone.');
  for (const line of lines.slice(start + 1)) {
    if (heading.test(line)) break;
    const found = /^"((?:[^"\\]|\\.)*)"=(.*)$/.exec(line);
    if (!found || unescape(found[1]!).toLowerCase() !== 'path') continue;
    const name = unescape(found[1]!);
    const data = found[2]!;
    if (data.startsWith('"')) return { name, type: 'hex(1)', value: unescape(data.slice(1, -1)) };
    const hex = /^hex\(([12])\):(.*)$/.exec(data);
    if (!hex) throw new Error('Your PATH is stored as a kind of value cadflow does not change, so it left it alone.');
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
    throw new Error(`cadflow could not change your PATH${said ? `: ${said}` : '.'}`, { cause: error });
  }
}
