import { closeSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Frame } from '@cadflow/contracts/page';

/** A place in the developer's own source, or in the page or host file when it has no source map. */
interface SourcePlace {
  /** Relative to the package folder, with forward slashes, such as src/page.ts; a full path when it is outside. */
  file: string;
  line: number;
  column: number;
}

// Page code larger than this is refused already; a map that size is not read either.
const largestMap = 20 * 1024 * 1024;
const scheme = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Maps places in a package's page or host file to the developer's source through the source map the
 * file names: inline as a data address, or a file inside the package folder. A map that is missing,
 * outside the folder or broken leaves the places in the file itself. A map is read again when the
 * code or the map's file changes, as a build can rewrite the map alone.
 */
export class SourceMaps {
  readonly #read = new Map<string, { code: string; stamp: string; map: { map: SourceMap; dir: string } | null }>();

  places(folder: string, page: string, code: string, frames: readonly Frame[]): SourcePlace[] {
    const key = `${folder}\0${page}`;
    let cached = this.#read.get(key);
    const stamp = stampOf(mapFile(folder, page, code));
    if (cached?.code !== code || cached.stamp !== stamp) {
      cached = { code, stamp, map: readMap(folder, page, code) };
      this.#read.set(key, cached);
    }
    const map = cached.map;
    const pageFile = page.replaceAll('\\', '/');
    return frames.map((frame) => {
      const found = map?.map.findEntry(frame.line - 1, frame.column - 1);
      if (!map || !found || !('originalSource' in found) || typeof found.originalSource !== 'string') return { file: pageFile, ...frame };
      return { file: shown(folder, sourcePath(map.dir, found.originalSource)), line: found.originalLine + 1, column: found.originalColumn + 1 };
    });
  }
}

// The last sourceMappingURL comment is the one that counts, as in a browser.
const addressIn = (code: string) => [...code.matchAll(/^\s*\/\/[#@]\s*sourceMappingURL=(\S+)\s*$/gm)].at(-1)?.[1];

// The map's file, when the page code names one inside the package folder: a page file must not make
// cadflow read others.
function mapFile(folder: string, page: string, code: string): string | null {
  const address = addressIn(code);
  if (!address || scheme.test(address)) return null;
  try {
    const file = resolve(dirname(resolve(folder, page)), decodeURIComponent(address));
    return file.startsWith(resolve(folder) + sep) ? file : null;
  } catch {
    return null;
  }
}

// The map's text, when its real path is inside the package folder's real path, so a link or
// junction in the folder cannot lead out of it. One that is not a plain file, or is too large, is
// not read at all.
function readInside(folder: string, file: string): string | null {
  const real = realpathSync.native(file);
  if (!real.startsWith(realpathSync.native(folder) + sep)) return null;
  // Checked before opening: opening a named pipe would wait for a writer.
  const stats = statSync(real);
  if (!stats.isFile() || stats.size > largestMap) return null;
  // The read itself stops past the limit too, as the file can grow after the check.
  const fd = openSync(real, 'r');
  try {
    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const chunk = Buffer.allocUnsafe(Math.min(1 << 20, largestMap + 1 - total));
      const got = readSync(fd, chunk, 0, chunk.length, null);
      if (got === 0) return Buffer.concat(chunks).toString('utf8');
      total += got;
      if (total > largestMap) return null;
      chunks.push(chunk.subarray(0, got));
    }
  } finally {
    closeSync(fd);
  }
}

/** What a file is now, so a changed one is read again; a copy can keep the time and size it had, so ctime and the inode count too. */
export function stampOf(file: string | null): string {
  if (file === null) return '';
  try {
    // A map swapped for another of the same size and time still has another file or change time.
    const { ino, ctimeMs, mtimeMs, size } = statSync(file);
    return `${ino} ${ctimeMs} ${mtimeMs} ${size}`;
  } catch {
    return 'missing';
  }
}

function readMap(folder: string, page: string, code: string): { map: SourceMap; dir: string } | null {
  const address = addressIn(code);
  if (!address) return null;
  try {
    let text: string;
    let dir: string;
    const inline = /^data:application\/json[^,]*?(;base64)?,(.*)$/s.exec(address);
    if (inline) {
      text = inline[1] ? Buffer.from(inline[2]!, 'base64').toString('utf8') : decodeURIComponent(inline[2]!);
      dir = dirname(resolve(folder, page));
    } else {
      const file = mapFile(folder, page, code);
      if (file === null) return null;
      const read = readInside(folder, file);
      if (read === null) return null;
      text = read;
      dir = dirname(file);
    }
    if (text.length > largestMap) return null;
    const payload = JSON.parse(text) as { sourceRoot?: unknown };
    const root = typeof payload.sourceRoot === 'string' ? payload.sourceRoot : '';
    return { map: new SourceMap(payload as never), dir: root && !scheme.test(root) ? resolve(dir, root) : dir };
  } catch {
    return null;
  }
}

// A source as the map names it: a path from the map's folder, a file address, or another address,
// such as webpack://, kept as written.
function sourcePath(dir: string, source: string): string {
  if (source.startsWith('file:')) {
    try {
      return fileURLToPath(source);
    } catch {
      return source;
    }
  }
  if (scheme.test(source) && !/^[a-z]:[\\/]/i.test(source)) return source;
  return isAbsolute(source) ? source : join(dir, source);
}

function shown(folder: string, path: string): string {
  if (!isAbsolute(path)) return path;
  const inside = relative(resolve(folder), path);
  return inside && !inside.startsWith('..') && !isAbsolute(inside) ? inside.replaceAll('\\', '/') : path;
}
