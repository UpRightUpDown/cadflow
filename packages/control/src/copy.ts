import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { applyEdits, modify, parse, parseTree, type Node } from 'jsonc-parser';
import { z } from 'zod';
import { manifest as manifestSchema, packageId, type Manifest } from '@cadflow/contracts/package';
import { readPackage, readPackages, releaseRecord } from '@cadflow/runtime/package-folder';
import { BuildError, isSourceProject, readSourceProject, type SourceProject } from './build.ts';
import { mergeJson, mergeText, unifiedDiff } from './three-way.ts';

// Copies a TypeScript source project into a package of the developer's own, under a new id, and
// later brings the original's changes into the copy without losing the copy's. Nothing here runs
// the code it copies: building the copy is a separate step the developer takes.

export class CopyError extends Error {}

/** The copy's own state, beside its source: where the original is, and the original's files as last taken. */
const stateFolder = '.cadflow-copy';

// Folders and files a build, an install or cadflow writes. They are made again, never copied.
const generated = new Set(['node_modules', 'dist', '.cadflow', stateFolder, '.git', releaseRecord]);
// Files beside the source folder that belong to the project, and nothing else at its top.
const projectFiles = /^(package\.json|package-lock\.json|tsconfig\.json|\.gitignore|(readme|license|licence|notice|changelog)(\.[\w.-]+)?)$/i;
// A file that holds a credential stays behind, whatever folder it is in. Code is source, so only
// data and key files are judged by their name or their folder's.
const credentialName = /(^|[._-])(secrets?|credentials?|passwords?|tokens?|api[-_]?keys?|private[-_]?keys?|auth)([._-]|$)/i;
const keyFile = /(\.(pem|key|p12|pfx|jks|keystore|ppk|asc|gpg)$)|^id_(rsa|dsa|ecdsa|ed25519)/i;
const dataFile = /\.(json|jsonc|txt|env|ya?ml|ini|toml|cfg|conf|properties|xml)$|^[^.]+$/i;

// Enough for any package's source; a folder past this is not a package's source.
const mostFiles = 2000;
const mostBytes = 20 * 1024 * 1024;

const copyState = z.object({ from: z.string().min(1) }).strict();

/** Who made a package and under what license, as the copy records it. */
interface Origin {
  id: string;
  name: string;
  version: string;
  developer: string;
  license: string | null;
}

interface Source {
  root: string;
  project: SourceProject;
  text: string;
  origin: Origin;
}

const posixPath = (path: string) => path.split(sep).join('/');

// Whether child is folder itself or inside it. relative() ignores case on Windows, as the disk does.
function inside(folder: string, child: string): boolean {
  const rel = relative(folder, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

// A path with links followed as far as it exists, so a link cannot hide where it points.
function real(path: string): string {
  const full = resolve(path);
  if (existsSync(full)) return realpathSync(full);
  const parent = dirname(full);
  return parent === full ? full : join(real(parent), basename(full));
}

// A package.json that marks a TypeScript source project, read as the build reads it, or null
// when the folder is not one. The license is npm's field, which the build does not read.
function readProject(root: string): { project: SourceProject; text: string; origin: Origin } | null {
  if (!isSourceProject(root)) return null;
  // Links are never copied, so a package.json that is one would leave the copy without it.
  if (lstatSync(join(root, 'package.json')).isSymbolicLink()) throw new CopyError(`${join(root, 'package.json')} is a link. Make it a file, then copy again.`);
  let project: SourceProject;
  try {
    project = readSourceProject(root);
  } catch (error) {
    if (error instanceof BuildError) throw new CopyError(`${join(root, 'package.json')}: ${error.problems.map((p) => p.message).join('; ')}`);
    throw error;
  }
  const text = readFileSync(join(root, 'package.json'), 'utf8');
  // The build reads the last of two same keys and an edit changes the first, so a package.json with
  // both could give a copy an id other than the one asked for.
  const twice = duplicateKey(text);
  if (twice !== null) throw new CopyError(`${join(root, 'package.json')} has the key "${twice}" twice in one object. Keep one.`);
  const license = (JSON.parse(text) as { license?: unknown }).license;
  const { id, name, version, developer } = project;
  return { project, text, origin: { id, name, version, developer, license: typeof license === 'string' ? license : null } };
}

// A key an object in the JSON text has more than once, or null.
function duplicateKey(text: string): string | null {
  const walk = (node: Node | undefined): string | null => {
    if (!node?.children) return null;
    if (node.type === 'object') {
      const keys = node.children.map((property) => property.children?.[0]?.value as string);
      const twice = keys.find((key, index) => keys.indexOf(key) !== index);
      if (twice !== undefined) return twice;
    }
    for (const child of node.children) {
      const found = walk(child);
      if (found !== null) return found;
    }
    return null;
  };
  return walk(parseTree(text));
}

// What a built package's commands take and give, for a developer who wants to write their own.
function contractOf(m: Manifest): string {
  const lines = m.commands.map((c) => `  ${c.id}  ${c.title}${c.args ? `\n    takes ${JSON.stringify(c.args)}` : ''}${c.result ? `\n    gives ${JSON.stringify(c.result)}` : ''}`);
  return lines.length > 0 ? lines.join('\n') : '  (no commands)';
}

/**
 * Checks that a folder is a source project the developer can copy: a folder on this computer with
 * a package.json that marks it, not an installed package. Reads; runs nothing.
 */
function readSource(folder: string, userFolder: string): Source {
  const root = real(folder);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new CopyError(`${folder} is not a folder on this computer. Copy from a folder of source you have.`);
  if (inside(real(userFolder), root)) {
    throw new CopyError(`${root} is inside cadflow's user folder, where installed packages are. An installed package is built code, not source. Copy from the developer's source folder.`);
  }
  if (existsSync(join(root, releaseRecord))) throw new CopyError(`${root} is a package installed from a release: built code, not source. Copy from the developer's source folder.`);
  const read = readProject(root);
  if (read) return { root, ...read };
  const built = readPackage(root, root, root);
  if (built.manifest) {
    throw new CopyError(
      [
        `${root} is a built package, with no source to copy. A package of your own can take and give what its commands do:`,
        contractOf(built.manifest),
        'Start one with: cadflow new <folder> --id <your id>',
      ].join('\n'),
    );
  }
  throw new CopyError(`${root} has no package.json with a "cadflow" field, so it is not a cadflow source project.`);
}

interface Skipped {
  path: string;
  why: string;
}

/**
 * The files of a source project that make up its source: the folder its entry file is in, the
 * project's own files beside it, and what else the build may read, which is every TypeScript file
 * and the tsconfigs the project's tsconfigs extend. Links are never followed, and hidden files and
 * credentials stay.
 */
function sourceFiles(root: string, entry: string): { files: Map<string, Buffer>; skipped: Skipped[] } {
  const normal = posix.normalize(entry.replaceAll('\\', '/'));
  if (isAbsolute(entry) || normal.startsWith('../') || normal === '..') throw new CopyError(`cadflow.source, ${entry}, is outside the project folder.`);
  const top = normal.includes('/') ? normal.split('/')[0]! : null;
  const files = new Map<string, Buffer>();
  const skipped: Skipped[] = [];
  // Files of the project outside its source, which a tsconfig may still extend.
  const outside = new Set<string>();
  let bytes = 0;
  const take = (path: string) => {
    const data = readFileSync(join(root, path));
    bytes += data.length;
    if (files.size >= mostFiles || bytes > mostBytes) throw new CopyError(`${root} holds more than ${mostFiles} files or 20 MB of source. That is more than a package's source; copy a smaller folder.`);
    files.set(path, data);
  };
  const walk = (dir: string, rel: string, secret: boolean) => {
    for (const item of readdirSync(dir, { withFileTypes: true }).toSorted((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = rel ? `${rel}/${item.name}` : item.name;
      if (generated.has(item.name)) continue;
      if (item.isSymbolicLink()) skipped.push({ path, why: 'a link, which is not followed' });
      else if (item.name.startsWith('.') && item.name !== '.gitignore') skipped.push({ path, why: 'hidden' });
      else if (item.isDirectory()) walk(join(dir, item.name), path, secret || credentialName.test(item.name));
      else if (!item.isFile()) continue;
      else if (keyFile.test(item.name) || (dataFile.test(item.name) && (secret || credentialName.test(item.name)))) skipped.push({ path, why: 'looks like a credential' });
      else if (rel === '' ? projectFiles.test(item.name) : top === null || path.startsWith(`${top}/`)) take(path);
      // The build compiles any of the project's TypeScript its tsconfig includes, wherever it is.
      else if (/\.(ts|tsx|mts|cts)$|^tsconfig[^/]*\.json$/i.test(item.name)) take(path);
      else outside.add(path);
    }
  };
  walk(root, '', false);
  const pending = [...files.keys()].filter((path) => /(^|\/)tsconfig[^/]*\.json$/i.test(path));
  while (pending.length > 0) {
    const path = pending.pop()!;
    const extended = (parse(files.get(path)!.toString('utf8')) as { extends?: unknown } | undefined)?.extends;
    for (const name of [extended].flat()) {
      if (typeof name !== 'string' || !name.startsWith('.')) continue;
      const target = posix.normalize(posix.join(posix.dirname(path), name));
      const found = [target, `${target}.json`].find((file) => outside.has(file));
      if (found === undefined) continue;
      outside.delete(found);
      take(found);
      pending.push(found);
    }
  }
  // A folder beside the source with nothing of it is named once, not file by file.
  const left = (path: string) => {
    const folder = path.split('/')[0]!;
    return path.includes('/') && folder !== top && ![...files.keys()].some((file) => file.startsWith(`${folder}/`)) ? `${folder}/` : path;
  };
  const shown = new Map<string, Skipped>();
  for (const s of [...skipped, ...[...outside].map((path) => ({ path, why: 'not part of the source' }))]) {
    const path = top === null ? s.path : left(s.path);
    shown.set(path, path === s.path ? s : { path, why: 'not part of the source' });
  }
  return { files, skipped: [...shown.values()].toSorted((a, b) => (a.path < b.path ? -1 : 1)) };
}

// A copy kept in git may be cloned from anyone's, so its merge state may hold no link at all,
// not even one to nothing: a merge reads and writes there.
function checkState(root: string): void {
  const state = join(root, stateFolder);
  const refuse = (path: string) => new CopyError(`${path} is a link. ${stateFolder} holds only real files and folders; remove the link, then merge again.`);
  if (lstatSync(state, { throwIfNoEntry: false })?.isSymbolicLink()) throw refuse(state);
  const walk = (dir: string) => {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      if (item.isSymbolicLink()) throw refuse(join(dir, item.name));
      if (item.isDirectory()) walk(join(dir, item.name));
    }
  };
  if (existsSync(state)) walk(state);
}

/** Every file under a folder, links left out, by path from it. */
function allFiles(root: string): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  const walk = (dir: string, rel: string) => {
    if (!existsSync(dir)) return;
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const path = rel ? `${rel}/${item.name}` : item.name;
      if (item.isDirectory()) walk(join(dir, item.name), path);
      else if (item.isFile()) files.set(path, readFileSync(join(dir, item.name)));
    }
  };
  walk(root, '');
  return files;
}

// The ids of every package in the user folder, read from manifests without running them.
function installedIds(userFolder: string): { id: string; where: string }[] {
  const found = readPackages(join(userFolder, 'packages')).map((e) => ({ id: e.id ?? e.manifest?.id, where: e.where }));
  let folders: unknown;
  try {
    folders = (parse(readFileSync(join(userFolder, 'packages.json'), 'utf8')) as { folders?: unknown } | undefined)?.folders;
  } catch {
    folders = undefined;
  }
  for (const path of Array.isArray(folders) ? folders : []) {
    if (typeof path !== 'string') continue;
    const entry = readPackage(path, path, path);
    found.push({ id: entry.id ?? entry.manifest?.id, where: path });
  }
  return found.filter((e): e is { id: string; where: string } => e.id !== undefined);
}

const nests = (a: string, b: string) => a.startsWith(`${b}.`) || b.startsWith(`${a}.`);

// What the user folder still keeps for an id no package has now, which a package that took the id
// would get. Removal leaves the person's key bindings and its host's data folder, and a folder
// deleted or moved without a removal leaves its settings and its place in packages.json too.
// Read as text; nothing is decrypted.
function leftFor(id: string, userFolder: string): string | null {
  const read = (file: string): unknown => {
    try {
      return parse(readFileSync(join(userFolder, file), 'utf8'));
    } catch {
      return undefined;
    }
  };
  const owns = (name: unknown) => typeof name === 'string' && (name === id || name.startsWith(`${id}.`));
  const settings = read('settings.json');
  if (typeof settings === 'object' && settings !== null && Object.keys(settings).some(owns)) return 'settings.json has its settings';
  const keys = read('keys.json');
  if (Array.isArray(keys) && keys.some((k: { command?: unknown }) => typeof k?.command === 'string' && owns(k.command.replace(/^-/, '')))) return 'keys.json binds its commands';
  const packages = read('packages.json') as { on?: unknown; outside?: unknown } | undefined;
  const listed = (list: unknown) => Array.isArray(list) && list.some(owns);
  if (listed(packages?.on) || listed(packages?.outside)) return 'packages.json lists it';
  if (existsSync(join(userFolder, 'data', id))) return `data/${id} holds its files`;
  return null;
}

// A new id that is valid and clashes with no package cadflow knows, the original included.
function checkId(id: string, original: string, userFolder: string): void {
  const valid = packageId.safeParse(id);
  if (!valid.success) throw new CopyError(`"${id}" cannot be a package id: ${valid.error.issues[0]!.message}.`);
  if (id === original) throw new CopyError(`${id} is the original's id. A copy needs an id of its own, so the original keeps its commands, keys, settings and access.`);
  const clash = (other: string) => `${id} and ${other} start the same way, and cadflow turns off both packages when their ids do`;
  if (nests(id, original)) throw new CopyError(`${clash(original)}, the original included. Choose an id that does not start with ${original}.`);
  for (const other of installedIds(userFolder)) {
    if (other.id === id) throw new CopyError(`${id} is the id of the package in ${other.where}. Choose another.`);
    if (nests(id, other.id)) throw new CopyError(`${clash(other.id)}: ${other.id} is in ${other.where}. Choose another.`);
  }
  const left = leftFor(id, userFolder);
  if (left) throw new CopyError(`${id} was a package's id in this user folder, and ${left}. A copy with that id would get them. Choose another.`);
}

// Writes a file inside root, refusing a path that a link inside root would take out of it.
function writeInside(root: string, path: string, data: Buffer | null): void {
  const target = join(root, path);
  // Checked before any folder is made, so a link cannot lead even a new folder outside.
  if (!inside(real(root), real(dirname(target)))) throw new CopyError(`${path} would be written outside ${root}, through a link. Nothing past it was written.`);
  mkdirSync(dirname(target), { recursive: true });
  if (data === null) {
    rmSync(target, { force: true });
    return;
  }
  const temp = `${target}.cadflow-${process.pid}`;
  writeFileSync(temp, data);
  renameSync(temp, target);
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
// An edit keeps the file's own line endings.
const edit = (text: string, path: (string | number)[], value: unknown) =>
  applyEdits(text, modify(text, path, value, { formattingOptions: { insertSpaces: true, tabSize: 2, eol: text.includes('\r\n') ? '\r\n' : '\n' } }));

/** The kinds of access a package.json's cadflow.asks asks for, one string each. */
function askKinds(given: unknown): string[] {
  const parsed = manifestSchema.shape.asks.safeParse(given);
  const asks = parsed.success ? parsed.data : undefined;
  if (!asks) return [];
  return [...(asks.data ? ['data'] : []), ...asks.network.map((host) => `network:${host}`), ...(asks.onshape ? ['onshape'] : []), ...asks.programs.map((p) => `program:${p}`)];
}

// Lines of text files that still name the original's id: calls there reach the original, not the copy.
function namesOf(id: string, files: Map<string, Buffer>): { file: string; line: number; text: string }[] {
  const named = new RegExp(`(?<![\\w.-])${id.replaceAll('.', '\\.')}(?=[.'"\`])`);
  const found: { file: string; line: number; text: string }[] = [];
  for (const [file, data] of files) {
    if (file === 'package.json' || file === 'package-lock.json' || !isText(data)) continue;
    for (const [index, line] of data.toString('utf8').split('\n').entries()) {
      // A comment calls nothing.
      if (named.test(line) && !/^\s*(\/\/|\/\*|\*)/.test(line)) found.push({ file, line: index + 1, text: line.trim().slice(0, 120) });
    }
  }
  return found;
}

// A package-lock.json as the package `id`'s, as npm install would write it.
function renameLock(data: Buffer, id: string): Buffer {
  const named = edit(data.toString('utf8'), ['name'], id);
  const top = (parse(named) as { packages?: { ''?: object } } | undefined)?.packages?.[''];
  return Buffer.from(top ? edit(named, ['packages', '', 'name'], id) : named);
}

function isText(data: Buffer): boolean {
  return !data.subarray(0, 8000).includes(0) && Buffer.from(data.toString('utf8'), 'utf8').equals(data);
}

export interface CopyAnswer {
  from: Origin & { folder: string };
  to: { id: string; name: string; folder: string };
  files: string[];
  skipped: Skipped[];
  /** The original's commands and what they are called in the copy, from its last build; null when it has none. */
  commands: { from: string; to: string; title: string }[] | null;
  asks: string[];
  /** Places in the copied source that still name the original's id. */
  names: { file: string; line: number; text: string }[];
}

/**
 * Copies the source project at `from` to a new folder `to`, as a package with the id `id`. The
 * original stays as it was, and nothing in the copy runs: it is not built, installed or turned on.
 * The copy keeps where it came from in package.json, and the original's files as copied, to bring
 * the original's later changes in with merge.
 */
export function copySource(options: { from: string; to: string; id: string; name?: string; userFolder: string }): CopyAnswer {
  const source = readSource(options.from, options.userFolder);
  const target = real(options.to);
  if (inside(source.root, target) || inside(target, source.root)) throw new CopyError(`${target} and ${source.root} are one inside the other. Put the copy in a folder of its own.`);
  if (inside(real(options.userFolder), target)) throw new CopyError(`${target} is inside cadflow's user folder. Keep a copy's source outside it, and load it with cadflow dev.`);
  if (existsSync(target) && (!statSync(target).isDirectory() || readdirSync(target).length > 0)) throw new CopyError(`${target} already exists and is not an empty folder. Nothing was copied.`);
  checkId(options.id, source.origin.id, options.userFolder);

  const { files, skipped } = sourceFiles(source.root, source.project.source);
  const name = options.name ?? `${source.origin.name} (copy)`;
  const { id: originalId, version, developer, license } = source.origin;
  let text = edit(source.text, ['name'], options.id);
  text = edit(text, ['displayName'], name);
  // The copy's developer is whoever changes it; copiedFrom keeps who wrote the original.
  text = edit(text, ['author'], undefined);
  text = edit(text, ['cadflow', 'copiedFrom'], { id: originalId, version, developer, ...(license ? { license } : {}) });
  const renamed = new Map<string, Buffer>([['package.json', Buffer.from(text)]]);
  // The lockfile names the package too; npm install would rename it, but the copy starts right.
  const lock = files.get('package-lock.json');
  if (lock) renamed.set('package-lock.json', renameLock(lock, options.id));

  mkdirSync(dirname(target), { recursive: true });
  // Written beside the target and renamed into place last, so a failure leaves no half copy.
  const temp = mkdtempSync(join(dirname(target), `.${basename(target)}-copying-`));
  try {
    for (const [path, data] of files) writeInside(temp, path, renamed.get(path) ?? data);
    const state = join(temp, stateFolder);
    // Git keeps the baseline, so a clone can still merge, but not the past and incoming versions or
    // where the original is on this computer: a clone names it with --from.
    writeInside(state, '.gitignore', Buffer.from('before/\nincoming/\ncopy.json\n'));
    writeInside(state, 'copy.json', Buffer.from(json({ from: posixPath(relative(target, source.root)) || '.' })));
    for (const [path, data] of files) writeInside(join(state, 'baseline'), path, data);
    if (existsSync(target)) rmdirSync(target);
    renameSync(temp, target);
  } catch (error) {
    rmSync(temp, { recursive: true, force: true });
    throw error;
  }

  const built = readPackage(join(source.root, 'dist'), 'dist', 'dist').manifest;
  return {
    from: { ...source.origin, folder: source.root },
    to: { id: options.id, name, folder: target },
    files: [...files.keys()],
    skipped,
    commands: built ? built.commands.map((c) => ({ from: c.id, to: `${options.id}${c.id.slice(originalId.length)}`, title: c.title })) : null,
    asks: askKinds(source.project.asks),
    names: namesOf(originalId, files),
  };
}

type ChangeKind = 'take' | 'merge' | 'same' | 'conflict';

// What in each JSON file is the copy's own: a merge leaves it, whatever the original does to it.
const ownKeys: Record<string, string[][]> = {
  'package.json': [['name'], ['displayName'], ['version'], ['author'], ['cadflow', 'copiedFrom']],
  'package-lock.json': [['name'], ['version'], ['packages', '', 'name'], ['packages', '', 'version']],
};

interface FileChange {
  path: string;
  /** take: only the original changed it. merge: both did, apart. same: both did, alike. conflict: both did, in the same lines. */
  kind: ChangeKind;
  /** What the original did to the file since the copy. */
  original: 'added' | 'changed' | 'deleted';
  /**
   * Why a conflict is one when it is not that you both changed the same lines: you deleted the file,
   * something that is not your source is at its path, or another file's path differs from it only in
   * case, which is one file on Windows and macOS.
   */
  why?: 'you-deleted' | 'in-the-way' | 'case';
  /** Your change since the copy, and the original's, as unified diffs; null for a file that is not text. */
  yours: string | null;
  theirs: string | null;
}

export interface MergeReview {
  /** Names exactly this review. Pass it to apply, which refuses if anything changed since. */
  review: string;
  from: string;
  version: { copied: string; now: string };
  asks: { added: string[]; removed: string[] };
  changes: FileChange[];
  /** Files only you changed since the copy, which merging leaves as they are. */
  yoursOnly: string[];
}

interface Plan extends MergeReview {
  root: string;
  results: Map<string, Buffer | null>;
  theirs: Map<string, Buffer>;
  source: Source;
}

const hash = (data: Buffer | undefined) => (data === undefined ? '-' : createHash('sha256').update(data).digest('hex'));
const lf = (data: Buffer) => data.toString('utf8').replaceAll('\r\n', '\n');
// Alike, or text that differs only in line endings, as a checkout that turns LF into CRLF leaves it.
// So an original that only changes a file's line endings changes nothing a merge takes.
const same = (a: Buffer | undefined, b: Buffer | undefined) => (a === undefined ? b === undefined : b !== undefined && (a.equals(b) || (isText(a) && isText(b) && lf(a) === lf(b))));

// A JSON file's value without the keys that are the copy's own; undefined when it is not JSON.
function apartFromOwn(own: string[][], data: Buffer): unknown {
  try {
    const value = JSON.parse(data.toString('utf8')) as unknown;
    for (const path of own) {
      let at: unknown = value;
      for (const key of path.slice(0, -1)) at = at && typeof at === 'object' ? (at as Record<string, unknown>)[key] : undefined;
      if (at && typeof at === 'object') delete (at as Record<string, unknown>)[path.at(-1)!];
    }
    return value;
  } catch {
    return undefined;
  }
}

// Alike, as above, or alike apart from the copy's own keys.
function alike(path: string, a: Buffer | undefined, b: Buffer | undefined): boolean {
  if (same(a, b)) return true;
  const own = ownKeys[path];
  if (!own || !a || !b) return false;
  const [x, y] = [apartFromOwn(own, a), apartFromOwn(own, b)];
  return x !== undefined && isDeepStrictEqual(x, y);
}

// The file at path under root, reached through no link and with every name exactly as written,
// since a disk that ignores case would find a file renamed in case; undefined when there is none.
function plainFile(root: string, path: string): Buffer | undefined {
  let at = root;
  try {
    for (const name of path.split('/')) {
      if (!readdirSync(at).includes(name)) return undefined;
      at = join(at, name);
      if (lstatSync(at).isSymbolicLink()) return undefined;
    }
    return lstatSync(at).isFile() ? readFileSync(at) : undefined;
  } catch {
    return undefined;
  }
}

// Whether anything is at a path: a file, a folder, or a link, even one to nothing.
function occupied(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

// Deletions first, so a file named in another case is not deleted after it is written.
const deletionsFirst = <T>(entries: [string, T | null][]) => entries.toSorted(([, a], [, b]) => Number(a !== null) - Number(b !== null));

// A file taken whole is written in the line endings of yours.
function inEndingsOf(mine: Buffer, data: Buffer): Buffer {
  if (!isText(mine) || !isText(data)) return data;
  const text = data.toString('utf8');
  return Buffer.from(mine.includes('\r\n') ? text.replaceAll(/\r?\n/g, '\r\n') : text.replaceAll('\r\n', '\n'));
}

function plan(copy: string, options: { from?: string; userFolder: string }): Plan {
  const root = real(copy);
  checkState(root);
  const read = readProject(root);
  const stateText = (() => {
    try {
      return readFileSync(join(root, stateFolder, 'copy.json'), 'utf8');
    } catch {
      return null;
    }
  })();
  const recorded = read?.project.copiedFrom;
  if (!read || !recorded || !existsSync(join(root, stateFolder, 'baseline'))) throw new CopyError(`${root} is not a copy made by cadflow copy: it has no ${stateFolder}/baseline or no cadflow.copiedFrom in package.json.`);
  const recordedFrom = () => {
    if (stateText === null) throw new CopyError(`${root} does not say where the original is on this computer, as a clone of a copy does not. Name the original with --from.`);
    const state = copyState.safeParse((() => {
      try {
        return JSON.parse(stateText);
      } catch {
        return null;
      }
    })());
    if (!state.success) throw new CopyError(`${join(root, stateFolder, 'copy.json')} is not as cadflow copy wrote it. Name the original with --from.`);
    return resolve(root, state.data.from);
  };
  const from = options.from === undefined ? recordedFrom() : resolve(options.from);
  const source = readSource(from, options.userFolder);
  if (inside(source.root, root) || inside(root, source.root)) throw new CopyError(`${source.root} is the copy itself, or holds it. Name the original with --from.`);
  if (source.origin.id !== recorded.id) throw new CopyError(`${source.root} is ${source.origin.id}, but this is a copy of ${recorded.id}. Name the original with --from.`);

  const base = allFiles(join(root, stateFolder, 'baseline'));
  const mine = sourceFiles(root, read.project.source).files;
  const theirs = sourceFiles(source.root, source.project.source).files;
  const changes: FileChange[] = [];
  const yoursOnly: string[] = [];
  const results = new Map<string, Buffer | null>();
  const parts: string[] = [source.root];
  const paths = [...new Set([...base.keys(), ...mine.keys(), ...theirs.keys()])].toSorted();
  // A file of the baseline the original still has, though no longer as its source, is not one it deleted.
  for (const path of base.keys()) {
    const kept = theirs.has(path) ? undefined : plainFile(source.root, path);
    if (kept) theirs.set(path, kept);
  }
  for (const path of paths) {
    const [b, m, t] = [base.get(path), mine.get(path), theirs.get(path)];
    if (alike(path, t, b)) {
      if (!alike(path, m, b)) yoursOnly.push(path);
      parts.push(`${path}:${hash(b)}:${hash(m)}:${hash(t)}`);
      continue;
    }
    const text = [b, m, t].every((x) => x === undefined || isText(x));
    const diff = (x: Buffer | undefined) => (text ? unifiedDiff(b?.toString('utf8') ?? '', x?.toString('utf8') ?? '') : null);
    let kind: ChangeKind;
    let why: FileChange['why'];
    if (paths.some((other) => other !== path && other.toLowerCase() === path.toLowerCase())) {
      [kind, why] = ['conflict', 'case'];
    } else if (!text && t !== undefined && !same(m, t)) {
      // A file a review cannot show as text is never taken unseen: it may be code, as a .wasm is.
      kind = 'conflict';
    } else if (same(m, b) && m === undefined && t !== undefined && occupied(join(root, path))) {
      // A file outside your source, or a link, that a take would write over with no way back.
      [kind, why] = ['conflict', 'in-the-way'];
    } else if (same(m, b)) {
      kind = 'take';
      // A lockfile the original adds names the original until it is the copy's.
      const taken = path === 'package-lock.json' && t && !b && isText(t) ? renameLock(t, read.project.id) : t;
      results.set(path, taken && m ? inEndingsOf(m, taken) : (taken ?? null));
    } else if (alike(path, m, t)) {
      kind = 'same';
    } else {
      const own = ownKeys[path];
      const merge = own ? (...texts: [string, string, string]) => mergeJson(...texts, own) : mergeText;
      const merged = text && m && t ? merge(b?.toString('utf8') ?? '', m.toString('utf8'), t.toString('utf8')) : null;
      kind = merged === null ? 'conflict' : 'merge';
      if (merged === null && m === undefined) why = occupied(join(root, path)) ? 'in-the-way' : 'you-deleted';
      if (merged !== null && !Buffer.from(merged).equals(m!)) results.set(path, Buffer.from(merged));
    }
    // The kind counts too: what is in the way of a take can change without any file changing.
    parts.push(`${path}:${hash(b)}:${hash(m)}:${hash(t)}:${kind}`);
    const original = b === undefined ? 'added' : t === undefined ? 'deleted' : 'changed';
    changes.push({ path, kind, original, ...(why ? { why } : {}), yours: kind === 'take' ? '' : diff(m), theirs: diff(t) });
  }
  const before = askKinds(asksIn(base.get('package.json')));
  const after = askKinds(source.project.asks);
  return {
    review: createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 12),
    from: source.root,
    version: { copied: recorded.version, now: source.origin.version },
    asks: { added: after.filter((k) => !before.includes(k)), removed: before.filter((k) => !after.includes(k)) },
    changes,
    yoursOnly,
    root,
    results,
    theirs,
    source,
  };
}

// What the baseline's package.json, as the original had it when last taken, asks for.
function asksIn(data: Buffer | undefined): unknown {
  try {
    return data && (JSON.parse(data.toString('utf8')) as { cadflow?: { asks?: unknown } }).cadflow?.asks;
  } catch {
    return undefined;
  }
}

/** What the original changed since the copy, against what the copy changed. Writes nothing. */
export function reviewMerge(copy: string, options: { from?: string; userFolder: string }): MergeReview {
  const { review, from, version, asks, changes, yoursOnly } = plan(copy, options);
  return { review, from, version, asks, changes, yoursOnly };
}

export interface MergeAnswer {
  taken: string[];
  conflicts: string[];
  /** The conflicts the original deleted, which have no version in incoming. */
  deleted: string[];
  /** The conflicts that are not text, which are never taken unseen. */
  notText: string[];
  /** The files named resolved, kept as they are, with the original's change to them counted as taken. */
  resolved: string[];
  /** The original's version, newly recorded in package.json's cadflow.copiedFrom; null when it was already. */
  version: string | null;
  /** Where the files the merge changed are, as they were before it; null when it changed none that you had. */
  before: string | null;
  /** Where the original's version of each conflicting file is; null when there is none. */
  incoming: string | null;
}

/**
 * Takes the original's changes the review `review` showed, refusing if anything changed since.
 * A conflicting file is left as it is, with the original's version put in .cadflow-copy/incoming,
 * until it is named in `resolved`: you have made it as you want it, and the original's change
 * counts as taken. Every file the merge changes is kept as it was in .cadflow-copy/before, until
 * a later merge changes files again.
 */
export function applyMerge(copy: string, review: string, options: { from?: string; userFolder: string; resolved?: string[] }): MergeAnswer {
  const p = plan(copy, options);
  if (p.review !== review) throw new CopyError(`The copy or the original changed since review ${review}. Nothing was written. Review again with: cadflow merge "${p.root}"${options.from === undefined ? '' : ` --from "${options.from}"`}`);
  const conflicts = new Set(p.changes.filter((c) => c.kind === 'conflict').map((c) => c.path));
  const resolved = [...new Set((options.resolved ?? []).map((path) => posix.normalize(path.replaceAll('\\', '/'))))];
  // A conflict you resolved by taking the original's file, or by undoing yours, is no conflict now.
  for (const path of resolved) if (!p.changes.some((c) => c.path === path)) throw new CopyError(`${path} is not a change in review ${review}. Nothing was written.`);
  const open = [...conflicts].filter((path) => !resolved.includes(path));
  // A file you name resolved stays as you made it, whatever the merge would write.
  const writes = new Map([...p.results].filter(([path]) => !resolved.includes(path)));

  // Checked before anything is written, so a link out of the copy stops the whole merge.
  for (const path of writes.keys()) {
    if (!inside(p.root, real(join(p.root, path)))) throw new CopyError(`${path} would be written outside ${p.root}, through a link. Nothing was written.`);
  }
  const state = join(p.root, stateFolder);
  // Kept from the disk, so whatever a merge writes over has a way back. A merge that changes none
  // of your files, such as one that only resolves, keeps the last one's.
  const saved = [...writes.keys()].filter((path) => lstatSync(join(p.root, path), { throwIfNoEntry: false })?.isFile());
  if (saved.length > 0) rmSync(join(state, 'before'), { recursive: true, force: true });
  for (const path of saved) writeInside(p.root, `${stateFolder}/before/${path}`, readFileSync(join(p.root, path)));
  rmSync(join(state, 'incoming'), { recursive: true, force: true });
  const incoming = open.filter((path) => p.theirs.has(path));
  for (const path of incoming) writeInside(p.root, `${stateFolder}/incoming/${path}`, p.theirs.get(path)!);
  // The copy's files first, then the baseline: a failure between them leaves the baseline behind,
  // and the next review finds those files already alike.
  for (const [path, data] of deletionsFirst([...writes])) writeInside(p.root, path, data);
  const baseline = p.changes.filter((c) => !open.includes(c.path)).map((c): [string, Buffer | null] => [c.path, p.theirs.get(c.path) ?? null]);
  for (const [path, data] of deletionsFirst(baseline)) writeInside(p.root, `${stateFolder}/baseline/${path}`, data);
  const recorded = !open.includes('package.json') && p.version.copied !== p.version.now;
  if (recorded) {
    const text = readFileSync(join(p.root, 'package.json'), 'utf8');
    writeInside(p.root, 'package.json', Buffer.from(edit(text, ['cadflow', 'copiedFrom', 'version'], p.version.now)));
    // A release that changes only the version is no change to merge, but the baseline is the original as taken.
    const theirs = p.theirs.get('package.json');
    if (theirs) writeInside(p.root, `${stateFolder}/baseline/package.json`, theirs);
  }
  if (options.from !== undefined) writeInside(p.root, `${stateFolder}/copy.json`, Buffer.from(json({ from: posixPath(relative(p.root, p.source.root)) || '.' })));
  return {
    taken: [...writes.keys()],
    conflicts: open,
    deleted: open.filter((path) => !p.theirs.has(path)),
    notText: open.filter((path) => p.theirs.has(path) && p.changes.find((c) => c.path === path)!.theirs === null),
    resolved,
    version: recorded ? p.version.now : null,
    before: saved.length > 0 ? join(state, 'before') : null,
    incoming: incoming.length > 0 ? join(state, 'incoming') : null,
  };
}

